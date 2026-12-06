import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('ScraperOrchestrator runs disk catalog reconciliation asynchronously after startup and preserves migrated file URLs', async () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-bg-reconcile-'));
  const dataDir = path.join(tmpBase, 'data');
  const downloadDir = path.join(tmpBase, 'mnt-roms');
  fs.mkdirSync(dataDir, { recursive: true });

  // Seed two on-disk releases under DOWNLOAD_DIR (simulating an existing SMB/NAS library)
  const relADir = path.join(downloadDir, 'sega_saturn_isos', 'lunar-silver-star');
  const relAShots = path.join(relADir, 'screenshots');
  fs.mkdirSync(relAShots, { recursive: true });
  fs.writeFileSync(
    path.join(relADir, 'metadata.json'),
    JSON.stringify({
      title: 'Lunar: Silver Star Story',
      sourcePageUrl: 'https://retrogametalk.com/repo/sega_saturn_isos/lunar-silver-star/',
    }),
  );
  fs.writeFileSync(path.join(relADir, 'cover.jpg'), Buffer.from('fake-jpg'));
  fs.writeFileSync(path.join(relAShots, '01.png'), Buffer.from('fake-png'));
  fs.writeFileSync(path.join(relADir, 'Lunar.7z'), Buffer.from('rom-bytes-12345'));

  const relBDir = path.join(downloadDir, 'snes-rom', 'chrono-trigger-msu1');
  fs.mkdirSync(relBDir, { recursive: true });
  fs.writeFileSync(path.join(relBDir, 'Chrono Trigger.7z'), Buffer.from('snes-rom'));

  process.env.DATA_DIR = dataDir;
  process.env.DOWNLOAD_DIR = downloadDir;

  const dbMod = await import('../src/server/db.ts');
  dbMod.initDb();

  // Pre-seed release A as previously synced at an older local_path (/run/repo/...) with a real download URL
  const existingParent = dbMod.upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repo/sega_saturn_isos/lunar-silver-star/',
    remotePath: 'sega_saturn_isos/lunar-silver-star',
    localPath: '/run/repo/sega_saturn_isos/lunar-silver-star',
    systemName: 'sega_saturn_isos',
    title: 'Lunar: Silver Star Story',
    status: 'downloaded',
  });
  dbMod.upsertReleaseFile({
    releaseId: existingParent.id,
    remoteUrl: 'https://retrogametalk.com/repo/download/9991',
    downloadUrl: 'https://retrogametalk.com/repo/download/9991',
    remotePath: 'sega_saturn_isos/lunar-silver-star/Lunar.7z',
    localPath: '/run/repo/sega_saturn_isos/lunar-silver-star/Lunar.7z',
    filename: 'Lunar.7z',
    fileSizeBytes: 15,
    status: 'downloaded',
    downloadedAt: '2026-11-01T00:00:00.000Z',
  });

  const { ScraperOrchestrator } = await import('../src/server/orchestrator.ts');

  const orchestrator = new ScraperOrchestrator();
  try {
    // Constructor must return before background disk reconciliation imports relBDir
    const beforeItemB = dbMod.getCatalogReleaseByRemoteUrl(
      'https://retrogametalk.com/repo/snes-rom/chrono-trigger-msu1/',
    );
    assert.equal(beforeItemB, null, 'Disk reconciliation should not run synchronously inside constructor');

    const result = await orchestrator.waitForDiskReconciliation();
    assert.equal(result.releasesImported, 2);
    assert.equal(result.filesImported, 2);

    // Release A should now point to the new SMB mount path while keeping its original RGT download URL
    const migratedA = dbMod.getCatalogReleaseByRemoteUrl(
      'https://retrogametalk.com/repo/sega_saturn_isos/lunar-silver-star/',
    );
    assert.ok(migratedA, 'Migrated release A should exist');
    assert.equal(migratedA.localPath, path.resolve(relADir));
    assert.equal(migratedA.coverLocalPath, path.join(path.resolve(relADir), 'cover.jpg'));
    assert.equal(migratedA.screenshotsCount, 1);
    assert.equal(migratedA.files.length, 1);
    assert.equal(migratedA.files[0].localPath, path.join(path.resolve(relADir), 'Lunar.7z'));
    assert.equal(migratedA.files[0].downloadUrl, 'https://retrogametalk.com/repo/download/9991');
    assert.equal(migratedA.files[0].downloadedAt, '2026-11-01T00:00:00.000Z');

    // Release B should be newly imported from disk
    const importedB = dbMod.getCatalogReleaseByRemoteUrl(
      'https://retrogametalk.com/repo/snes-rom/chrono-trigger-msu1/',
    );
    assert.ok(importedB, 'New on-disk release B should be imported in background');
    assert.equal(importedB.status, 'downloaded');
    assert.equal(importedB.files.length, 1);
    assert.equal(importedB.files[0].filename, 'Chrono Trigger.7z');
  } finally {
    await orchestrator.shutdown('TEST');
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
