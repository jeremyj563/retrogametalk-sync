import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildRsyncHelperCommand,
  canonicalizePeerRemoteUrl,
  validateAndNormalizePeerUrl,
  type PeerManifestResponse,
} from '../src/shared/peerSync.ts';

test('validateAndNormalizePeerUrl accepts LAN/Tailscale/localhost and blocks cloud metadata or unsafe URLs', () => {
  const validCases: Array<[string, string]> = [
    ['http://192.168.1.42:3000/', 'http://192.168.1.42:3000'],
    ['laptop.local:3000', 'http://laptop.local:3000'],
    ['http://laptop.local:3000/rgt/', 'http://laptop.local:3000/rgt'],
    ['https://rgt.tail1234.ts.net/', 'https://rgt.tail1234.ts.net'],
    ['http://100.64.10.2:3000', 'http://100.64.10.2:3000'],
    ['http://127.0.0.1:4123/', 'http://127.0.0.1:4123'],
  ];
  for (const [input, expected] of validCases) {
    const res = validateAndNormalizePeerUrl(input);
    assert.equal(res.ok, true, `Expected valid URL for ${input}`);
    if (res.ok) assert.equal(res.url, expected);
  }

  const blockedCases = [
    '',
    'ftp://192.168.1.42:21',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://user:pass@192.168.1.42:3000',
    'http://169.254.169.254/latest/meta-data/',
    'http://169.254.170.2',
    'http://metadata.google.internal',
    'http://metadata.goog',
    'http://[fe80::1]:3000',
    'http://0.0.0.0:3000',
  ];
  for (const input of blockedCases) {
    const res = validateAndNormalizePeerUrl(input);
    assert.equal(res.ok, false, `Expected blocked URL for ${input}`);
  }

  assert.equal(
    canonicalizePeerRemoteUrl('https://retrogametalk.com/repository/nes/zelda/?ref=1#dl'),
    'https://retrogametalk.com/repository/nes/zelda',
  );

  const cmd = buildRsyncHelperCommand('/mnt/roms', 'http://nas.local:3000');
  assert.match(cmd, /rsync -avh --progress/);
  assert.match(cmd, /--exclude='\*\.part\*'/);
  assert.match(cmd, /http:\/\/nas\.local:3000\/api\/storage\/reconcile/);
});

test('SQLite disk reconciliation upgrades available releases, imports new folders, handles opt-in detectMissing, and additive curation merge + peer pull work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-peer-sync-'));
  const downloadDir = path.join(tmpDir, 'repository');
  fs.mkdirSync(downloadDir, { recursive: true });

  const prevDataDir = process.env.DATA_DIR;
  const prevDownloadDir = process.env.DOWNLOAD_DIR;
  const prevPeerToken = process.env.PEER_SYNC_TOKEN;
  delete process.env.PEER_SYNC_TOKEN;
  process.env.DATA_DIR = tmpDir;
  process.env.DOWNLOAD_DIR = downloadDir;

  try {
    const db = await import('../src/server/db.ts');
    const peerSync = await import('../src/server/peerSync.ts');
    const { ScraperOrchestrator } = await import('../src/server/orchestrator.ts');

    const sqlite = db.initDb();
    assert.ok(db.getSchemaMigrationReport().currentVersion >= 38);

    // --- 1. Peer token auth gate tests ---
    assert.equal(db.getPeerSyncTokenState().hasToken, false);
    assert.deepEqual(peerSync.verifyPeerRequestAuth({}, { requireToken: false }), {
      ok: true,
      tokenAuthenticated: false,
    });
    const unauthEvict = peerSync.verifyPeerRequestAuth({}, { requireToken: true });
    assert.equal(unauthEvict.ok, false);
    if (!unauthEvict.ok) assert.equal(unauthEvict.status, 403);

    db.setPeerSyncToken('super-secret-peer-token-123');
    assert.equal(db.getPeerSyncTokenState().hasToken, true);
    assert.equal(db.getPublicConfig().hasPeerSyncToken, true);

    const wrongToken = peerSync.verifyPeerRequestAuth(
      { authorization: 'Bearer wrong-token' },
      { requireToken: false },
    );
    assert.equal(wrongToken.ok, false);
    if (!wrongToken.ok) assert.equal(wrongToken.status, 401);

    const goodToken = peerSync.verifyPeerRequestAuth(
      { authorization: 'Bearer super-secret-peer-token-123' },
      { requireToken: true },
    );
    assert.deepEqual(goodToken, { ok: true, tokenAuthenticated: true });
    assert.equal(
      peerSync.hasValidPeerBearerToken({ authorization: 'Bearer super-secret-peer-token-123' }),
      true,
    );
    db.setPeerSyncToken(null);

    // --- 2. Upgraded local disk reconciliation tests ---
    const orchestrator = new ScraperOrchestrator();
    await orchestrator.waitForDiskReconciliation();

    // Seed an already-indexed 'available' release (simulating WP REST indexer before rsync)
    const availDir = path.join(downloadDir, 'snes', 'chrono-trigger');
    const availUrl = 'https://retrogametalk.com/repository/snes/chrono-trigger/';
    const indexedRel = db.upsertCatalogRelease({
      remoteUrl: availUrl,
      remotePath: 'snes/chrono-trigger',
      localPath: availDir,
      systemName: 'snes',
      title: 'Chrono Trigger',
      status: 'available',
      metadata: null,
    });
    assert.equal(indexedRel.status, 'available');

    // Simulate user copying archive into the already-indexed release's folder via rsync
    fs.mkdirSync(availDir, { recursive: true });
    fs.writeFileSync(path.join(availDir, 'Chrono Trigger (USA).zip'), Buffer.from('PK-chrono-rom-bytes'));

    // Also add a brand-new unindexed release folder on disk
    const brandNewDir = path.join(downloadDir, 'nes', 'metroid-hack');
    fs.mkdirSync(brandNewDir, { recursive: true });
    fs.writeFileSync(
      path.join(brandNewDir, 'metadata.json'),
      JSON.stringify({
        title: 'Metroid Rogue Dawn',
        sourcePageUrl: 'https://retrogametalk.com/repository/nes/metroid-hack/',
      }),
    );
    fs.writeFileSync(path.join(brandNewDir, 'Metroid Rogue Dawn.zip'), Buffer.from('PK-metroid-rom-bytes'));

    const scan1 = await orchestrator.reconcileLocalStorageAsync({ detectMissing: false });
    assert.equal(scan1.releasesUpgraded, 1, 'Already-indexed available release should upgrade to downloaded');
    assert.equal(scan1.releasesImported, 1, 'Brand-new folder should be imported');
    assert.equal(scan1.filesImported, 2);

    const upgraded = db.getRepositoryItemById(indexedRel.id);
    assert.equal(upgraded?.status, 'downloaded');
    assert.equal(upgraded?.files.length, 1);

    // Mark favorite + collection on upgraded release, then delete its file on disk
    db.setCatalogItemsFavorite({ ids: [indexedRel.id], favorite: true });
    const favCol = db.createUserCollection({ name: 'Top Picks', description: 'Server picks' });
    db.addItemsToUserCollection(favCol.id, [indexedRel.id]);
    fs.rmSync(path.join(availDir, 'Chrono Trigger (USA).zip'));

    // Additive default scan MUST NOT flip missing file back to available
    const scanAdditive = await orchestrator.reconcileLocalStorageAsync({ detectMissing: false });
    assert.equal(scanAdditive.releasesOffloaded, 0);
    assert.equal(db.getRepositoryItemById(indexedRel.id)?.status, 'downloaded');

    // Opt-in detectMissing scan SHOULD flip deleted file back to available while preserving curation
    const scanDetectMissing = await orchestrator.reconcileLocalStorageAsync({ detectMissing: true });
    assert.equal(scanDetectMissing.releasesOffloaded, 1);
    assert.equal(scanDetectMissing.filesOffloaded, 1);
    const offloadedItem = db.getRepositoryItemById(indexedRel.id);
    assert.equal(offloadedItem?.status, 'available');
    assert.equal(offloadedItem?.isFavorite, true);

    // --- 3. Additive curation merge tests ---
    const metroidItem = db.getRepositoryItemByRemoteUrl(
      'https://retrogametalk.com/repository/nes/metroid-hack/',
    );
    assert.ok(metroidItem);
    // Give Chrono Trigger an existing rating & ignore override; leave Metroid unrated & default
    sqlite
      .prepare('UPDATE catalog_releases SET user_rating = ?, user_rating_votes = ?, sync_override = ? WHERE id = ?')
      .run(4.9, 120, 'ignore', indexedRel.id);

    const incomingCuration = {
      favorites: [
        'https://retrogametalk.com/repository/nes/metroid-hack/',
        'https://retrogametalk.com/repository/snes/chrono-trigger/',
      ],
      collections: [
        {
          name: 'top picks', // case-insensitive match with existing "Top Picks"
          description: 'Laptop description',
          remoteUrls: ['https://retrogametalk.com/repository/nes/metroid-hack/'],
        },
        {
          name: 'Travel Pack', // brand-new collection
          description: 'Flight favorites',
          remoteUrls: ['https://retrogametalk.com/repository/nes/metroid-hack/'],
        },
      ],
      ratings: [
        {
          // Should NOT overwrite Chrono Trigger's existing 4.9 rating
          remoteUrl: 'https://retrogametalk.com/repository/snes/chrono-trigger/',
          userRating: 2.1,
          userRatingVotes: 5,
        },
        {
          // Should fill Metroid's empty rating
          remoteUrl: 'https://retrogametalk.com/repository/nes/metroid-hack/',
          userRating: 4.7,
          userRatingVotes: 42,
        },
      ],
      syncOverrides: [
        {
          // Should NOT overwrite Chrono Trigger's explicit 'ignore'
          remoteUrl: 'https://retrogametalk.com/repository/snes/chrono-trigger/',
          syncOverride: 'pin' as const,
        },
        {
          // Should fill Metroid's 'default' with 'pin'
          remoteUrl: 'https://retrogametalk.com/repository/nes/metroid-hack/',
          syncOverride: 'pin' as const,
        },
      ],
    };

    const curationPreview = db.previewAdditiveCurationMerge(incomingCuration);
    assert.equal(curationPreview.newFavorites, 1);
    assert.equal(curationPreview.newCollections, 1);
    assert.equal(curationPreview.newCollectionMemberships, 2);
    assert.equal(curationPreview.newRatings, 1);
    assert.equal(curationPreview.newSyncOverrides, 1);

    const curationApplied = db.applyAdditiveCurationMerge(incomingCuration);
    assert.equal(curationApplied.newFavorites, 1);
    assert.equal(curationApplied.newCollections, 1);
    assert.equal(curationApplied.newCollectionMemberships, 2);
    assert.equal(curationApplied.newRatings, 1);
    assert.equal(curationApplied.newSyncOverrides, 1);

    const chronoAfter = db.getRepositoryItemById(indexedRel.id)!;
    const metroidAfter = db.getRepositoryItemById(metroidItem.id)!;
    assert.equal(chronoAfter.userRating, 4.9, 'Existing local rating must be preserved');
    assert.equal(chronoAfter.syncOverride, 'ignore', 'Existing local sync override must be preserved');
    assert.equal(metroidAfter.isFavorite, true, 'Missing favorite should be added');
    assert.equal(metroidAfter.userRating, 4.7, 'Missing rating should be filled');
    assert.equal(metroidAfter.syncOverride, 'pin', 'Default override should be filled');
    const allCols = db.listUserCollections();
    assert.equal(allCols.length, 2, 'Case-insensitive Top Picks matched + Travel Pack created');

    // --- 4. End-to-end Peer Pull over real HTTP with SHA-256 verification & remote eviction ---
    const peerArchiveBytes = Buffer.from('PK-valid-gba-rom-archive-payload-for-peer-sync-test');
    const peerArchiveSha256 = crypto.createHash('sha256').update(peerArchiveBytes).digest('hex');
    const peerCoverBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
    const peerSecretToken = 'laptop-peer-token-xyz987';
    let tamperSha256 = false;
    const evictedOnSource: number[] = [];

    const mockManifest: PeerManifestResponse = {
      protocol: 'rgt-sync-peer-v1',
      instanceName: 'travel-laptop',
      appVersion: '1.69.0',
      generatedAt: new Date().toISOString(),
      tokenProtected: true,
      canRemoteEvict: true,
      totalDownloadedReleases: 2,
      totalBytes: peerArchiveBytes.length + 20,
      releases: [
        {
          id: 501,
          remoteUrl: 'https://retrogametalk.com/repository/gba/mother-3-en/',
          remotePath: 'gba/mother-3-en',
          systemName: 'gba',
          title: 'Mother 3 (English)',
          releaseType: 'Translation',
          releaseTags: ['Translation'],
          publishedAt: '2026-01-01T00:00:00Z',
          remoteUpdatedAt: '2026-01-01T00:00:00Z',
          metadata: {
            title: 'Mother 3 (English)',
            sourcePageUrl: 'https://retrogametalk.com/repository/gba/mother-3-en/',
            genres: ['RPG'],
          },
          hasCover: true,
          coverFilename: 'cover.png',
          screenshotNames: [],
          totalBytes: peerArchiveBytes.length,
          files: [
            {
              id: 9001,
              filename: 'Mother 3 (T-En).zip',
              displayLabel: 'Mother 3 (T-En).zip',
              fileRole: 'Translation',
              fileSizeBytes: peerArchiveBytes.length,
              remoteUrl: 'https://retrogametalk.com/repository/gba/mother-3-en/#Mother%203.zip',
              remotePath: 'gba/mother-3-en/Mother 3 (T-En).zip',
              downloadedAt: '2026-01-01T00:00:00Z',
            },
          ],
        },
        {
          // Already present locally on destination (Metroid Rogue Dawn) -> should be skipped!
          id: 502,
          remoteUrl: 'https://retrogametalk.com/repository/nes/metroid-hack/',
          remotePath: 'nes/metroid-hack',
          systemName: 'nes',
          title: 'Metroid Rogue Dawn',
          releaseType: 'Hack',
          releaseTags: ['Hack'],
          publishedAt: null,
          remoteUpdatedAt: null,
          metadata: null,
          hasCover: false,
          coverFilename: null,
          screenshotNames: [],
          totalBytes: 20,
          files: [
            {
              id: 9002,
              filename: 'Metroid Rogue Dawn.zip',
              displayLabel: 'Metroid Rogue Dawn.zip',
              fileRole: 'Hack',
              fileSizeBytes: 20,
              remoteUrl: 'https://retrogametalk.com/repository/nes/metroid-hack/#Metroid.zip',
              remotePath: 'nes/metroid-hack/Metroid Rogue Dawn.zip',
              downloadedAt: '2026-01-01T00:00:00Z',
            },
          ],
        },
      ],
      curation: {
        favorites: ['https://retrogametalk.com/repository/gba/mother-3-en/'],
        collections: [
          {
            name: 'GBA Gems',
            description: 'From laptop',
            remoteUrls: ['https://retrogametalk.com/repository/gba/mother-3-en/'],
          },
        ],
        ratings: [
          {
            remoteUrl: 'https://retrogametalk.com/repository/gba/mother-3-en/',
            userRating: 4.8,
            userRatingVotes: 300,
          },
        ],
        syncOverrides: [],
      },
    };

    const peerServer = http.createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${peerSecretToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid token' }));
        return;
      }

      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/api/peer/manifest') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockManifest));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/peer/files/9001') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(peerArchiveBytes.length),
        });
        res.end(peerArchiveBytes);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/peer/files/9001/sha256') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            fileId: 9001,
            sha256: tamperSha256 ? '0'.repeat(64) : peerArchiveSha256,
            sizeBytes: peerArchiveBytes.length,
          }),
        );
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/peer/assets/501') {
        const kind = url.searchParams.get('kind');
        if (kind === 'metadata') {
          const payload = Buffer.from(JSON.stringify(mockManifest.releases[0].metadata));
          res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) });
          res.end(payload);
          return;
        }
        if (kind === 'cover') {
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(peerCoverBytes.length) });
          res.end(peerCoverBytes);
          return;
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/peer/evict') {
        let raw = '';
        req.on('data', (c) => {
          raw += c;
        });
        req.on('end', () => {
          const parsed = JSON.parse(raw || '{}') as { releaseIds?: number[] };
          for (const id of parsed.releaseIds || []) {
            evictedOnSource.push(id);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, evictedItemsCount: evictedOnSource.length, freedBytes: peerArchiveBytes.length }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => peerServer.listen(0, '127.0.0.1', resolve));
    const addr = peerServer.address();
    assert.ok(addr && typeof addr === 'object');
    const peerUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // Preview diff should identify 1 missing (Mother 3) and 1 already local (Metroid)
      const preview = await orchestrator.previewPeer(peerUrl, peerSecretToken);
      assert.equal(preview.instanceName, 'travel-laptop');
      assert.equal(preview.missingReleases, 1);
      assert.equal(preview.alreadyPresentReleases, 1);
      assert.equal(preview.canRemoteEvict, true);
      assert.equal(preview.systems.length, 1);
      assert.equal(preview.systems[0].systemName, 'gba');
      assert.equal(preview.curation.newFavorites, 1);
      assert.equal(preview.curation.newCollections, 1);

      // Tampered SHA-256 must fail transfer cleanly and NOT evict source!
      tamperSha256 = true;
      await orchestrator.startPeerPull({
        peerUrl,
        peerToken: peerSecretToken,
        systems: ['gba'],
        mergeCuration: false,
        freeSourceSpace: true,
      });
      await waitForPeerPullSettled(() => orchestrator.getPeerPullStatus());
      const failedSnap = orchestrator.getPeerPullStatus();
      assert.equal(failedSnap.completedReleases, 0);
      assert.equal(failedSnap.failedReleases, 1);
      assert.equal(evictedOnSource.length, 0, 'Tampered transfer must NEVER evict source');
      assert.equal(
        fs.existsSync(path.join(downloadDir, 'gba', 'mother-3-en', 'Mother 3 (T-En).zip.part')),
        false,
        'Failed .part file should be cleaned up',
      );

      // Valid SHA-256 transfer should verify, write archive + cover + metadata, merge curation, and evict source
      tamperSha256 = false;
      await orchestrator.startPeerPull({
        peerUrl,
        peerToken: peerSecretToken,
        systems: ['gba'],
        mergeCuration: true,
        freeSourceSpace: true,
      });
      await waitForPeerPullSettled(() => orchestrator.getPeerPullStatus());
      const doneSnap = orchestrator.getPeerPullStatus();
      assert.equal(doneSnap.phase, 'completed');
      assert.equal(doneSnap.completedReleases, 1);
      assert.equal(doneSnap.failedReleases, 0);
      assert.equal(doneSnap.sourceEvictedReleases, 1);
      assert.deepEqual(evictedOnSource, [501]);

      const pulledFile = path.join(downloadDir, 'gba', 'mother-3-en', 'Mother 3 (T-En).zip');
      assert.equal(fs.existsSync(pulledFile), true);
      assert.deepEqual(fs.readFileSync(pulledFile), peerArchiveBytes);
      assert.equal(fs.existsSync(path.join(downloadDir, 'gba', 'mother-3-en', 'cover.png')), true);
      assert.equal(fs.existsSync(path.join(downloadDir, 'gba', 'mother-3-en', 'metadata.json')), true);

      const motherItem = db.getRepositoryItemByRemoteUrl(
        'https://retrogametalk.com/repository/gba/mother-3-en/',
      );
      assert.ok(motherItem);
      assert.equal(motherItem.status, 'downloaded');
      assert.equal(motherItem.isFavorite, true);
      assert.equal(motherItem.userRating, 4.8);
    } finally {
      await new Promise<void>((resolve) => peerServer.close(() => resolve()));
      await orchestrator.shutdown();
      sqlite.close();
    }
  } finally {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevDownloadDir === undefined) delete process.env.DOWNLOAD_DIR;
    else process.env.DOWNLOAD_DIR = prevDownloadDir;
    if (prevPeerToken === undefined) delete process.env.PEER_SYNC_TOKEN;
    else process.env.PEER_SYNC_TOKEN = prevPeerToken;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

async function waitForPeerPullSettled(
  getStatus: () => { phase: string },
  timeoutMs = 5000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const phase = getStatus().phase;
    if (phase === 'completed' || phase === 'failed' || phase === 'canceled') {
      return;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for peer pull to settle (last phase=${getStatus().phase})`);
}
