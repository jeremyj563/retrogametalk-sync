import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import {
  DEFAULT_INDEX_STALE_MS,
  classifySystemIndexFreshness,
  diffSyncRules,
  doesCatalogReleaseMatchSyncRules,
  formatSyncRuleScopeSummary,
  isConsoleAllowedBySyncRules,
  isSyncRunEligibleForLiveRuleReload,
  normalizeTargetConsoleSlugs,
  resolveTargetConsoleScope,
} from '../src/shared/syncRuleMatcher.ts';
import type { ReleaseMetadata, SyncRunSummarySnapshot } from '../src/server/types.ts';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-unified-sync-'));
const tempDataDir = path.join(tempRoot, 'data');
const tempDownloadDir = path.join(tempRoot, 'downloads');

process.env.DATA_DIR = tempDataDir;
process.env.DOWNLOAD_DIR = tempDownloadDir;

type DbModule = typeof import('../src/server/db.ts');
let dbMod: DbModule;

function makeMetadata(
  title: string,
  consoleName: string,
  releaseTags: string[],
  overrides: Partial<ReleaseMetadata> = {},
): ReleaseMetadata {
  return {
    wpPostId: 3001,
    wpPostType: 'post',
    title,
    subtitle: null,
    consoleName,
    publisher: 'Nintendo',
    developer: 'Nintendo',
    releaseYear: '1995',
    genres: ['Action'],
    regions: ['USA'],
    languages: ['English'],
    sources: ['No-Intro'],
    formats: ['.sfc'],
    releaseTags,
    downloadsCount: null,
    releasedAgo: null,
    updatedDate: null,
    publishedAt: '2026-11-18T12:00:00Z',
    remoteUpdatedAt: '2026-11-18T12:00:00Z',
    specs: [],
    descriptionHtml: '',
    descriptionText: '',
    coverUrl: 'https://example.com/cover.jpg',
    coverLocalRelPath: null,
    screenshotUrls: [],
    screenshotLocalRelPaths: [],
    downloadHints: [{ filename: `${title}.zip`, fileSize: '64 MB' }],
    sourcePageUrl: `https://retrogametalk.com/repository/${consoleName}/${encodeURIComponent(title.toLowerCase().replace(/\s+/g, '-'))}/`,
    fetchedAt: '2026-11-18T12:00:00Z',
    ...overrides,
  };
}

before(async () => {
  fs.mkdirSync(tempDataDir, { recursive: true });
  fs.mkdirSync(tempDownloadDir, { recursive: true });
  dbMod = await import('../src/server/db.ts');
  dbMod.initDb();
});

after(() => {
  try {
    dbMod.initDb().close();
  } catch {
    // ignore close errors during test teardown
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('syncRuleMatcher normalizes console aliases, release types, child file roles, and index freshness', () => {
  assert.deepEqual(normalizeTargetConsoleSlugs('snes, gba, gb-roms, '), ['gameboy-roms', 'gba', 'snes']);
  assert.deepEqual(resolveTargetConsoleScope('', ['gba', 'psx', 'snes']), ['gba', 'psx', 'snes']);
  assert.deepEqual(resolveTargetConsoleScope('snes', ['gba', 'psx', 'snes']), ['snes']);

  const nowMs = Date.parse('2026-11-19T18:00:00Z');
  const freshAt = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
  const staleAt = new Date(nowMs - DEFAULT_INDEX_STALE_MS - 60_000).toISOString();

  const freshness = classifySystemIndexFreshness(
    ['snes', 'gba', 'psx', 'n64'],
    {
      snes: { lastIndexedAt: freshAt, fullyIndexed: true },
      gba: { lastIndexedAt: staleAt, fullyIndexed: true },
      psx: { lastIndexedAt: freshAt, fullyIndexed: false },
    },
    nowMs,
  );
  assert.deepEqual(freshness.fresh, ['snes']);
  assert.deepEqual(freshness.stale, ['gba']);
  assert.deepEqual(freshness.unindexed, ['psx', 'n64']);
  assert.equal(freshness.oldestIndexedAt, staleAt);

  // Release matching: console + release type + child file role fallback
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      { systemName: 'snes', releaseType: 'Retail ROM', releaseTags: ['Retail ROM'] },
      { systemFilter: 'snes,gba', allowedReleaseTypes: ['retail'] },
    ),
    true,
  );
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      { systemName: 'snes', releaseType: 'Hack', releaseTags: ['Hack'] },
      { systemFilter: 'snes,gba', allowedReleaseTypes: ['retail'] },
    ),
    false,
  );
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      {
        systemName: 'gba',
        releaseType: 'Other',
        releaseTags: ['Other'],
        fileRoles: ['Translation'],
      },
      { systemFilter: 'snes,gba', allowedReleaseTypes: ['translation'] },
    ),
    true,
  );
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      { systemName: 'psx', releaseType: 'Retail ROM', releaseTags: ['Retail ROM'] },
      { systemFilter: 'snes,gba', allowedReleaseTypes: ['retail'] },
    ),
    false,
  );

  const label = formatSyncRuleScopeSummary('snes,gba', ['retail']);
  assert.ok(label.includes('gba, snes'));
  assert.ok(label.includes('Retail Only'));
});

test('migration v20 persists structured SyncRunSummarySnapshot on sync_runs', () => {
  const report = dbMod.getSchemaMigrationReport();
  assert.ok(report.currentVersion >= 20, `expected schema version >= 20, got ${report.currentVersion}`);

  const run = dbMod.createSyncRun('manual', 'full', true);
  const snapshot: SyncRunSummarySnapshot = {
    strategy: 'index_first',
    ruleScopeLabel: 'snes, gba · Retail ROMs',
    totalRuleMatched: 12,
    wouldDownloadCount: 4,
    alreadyOnDiskCount: 8,
    excludedByRulesCount: 3,
    estimatedDownloadBytes: 256 * 1024 * 1024,
    refreshedConsoles: ['gba'],
    newDeltaDiscoveredCount: 1,
    consoleBreakdown: [
      { systemName: 'snes', pendingCount: 2, estimatedBytes: 128 * 1024 * 1024 },
      { systemName: 'gba', pendingCount: 2, estimatedBytes: 128 * 1024 * 1024 },
    ],
    sampleReleases: [
      {
        id: 1,
        title: 'Super Metroid',
        systemName: 'snes',
        releaseType: 'Retail ROM',
        fileSizeBytes: 64 * 1024 * 1024,
        status: 'available',
      },
    ],
  };

  dbMod.updateSyncRun(run.id, {
    status: 'completed',
    finishedAt: '2026-11-19T18:05:00Z',
    downloadedCount: 0,
    skippedCount: 8,
    summary: snapshot,
  });

  const stored = dbMod.getSyncRunById(run.id);
  assert.ok(stored);
  assert.deepEqual(stored.summary, snapshot);
  const recent = dbMod.listSyncRuns(5).find((r) => r.id === run.id);
  assert.deepEqual(recent?.summary, snapshot);
});

test('Catalog syncRules query, facets, listCatalogReleasesForRuleSync, and computeSyncPreflightSummary share 100% rule parity', () => {
  dbMod.saveDiscoveredSystems(['snes', 'gba', 'psx']);
  dbMod.updateConfig({
    systemFilter: 'snes,gba',
    allowedReleaseTypes: ['retail'],
    autoDownloadNewReleases: true,
  });

  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - DEFAULT_INDEX_STALE_MS - 3600_000).toISOString();
  dbMod.updateSystemIndexCursor('snes', {
    lastIndexedAt: nowIso,
    totalWpPosts: 2,
    totalPages: 1,
    pagesIndexed: 1,
    fullyIndexed: true,
    scope: 'filtered',
  });
  dbMod.updateSystemIndexCursor('gba', {
    lastIndexedAt: staleIso,
    totalWpPosts: 1,
    totalPages: 1,
    pagesIndexed: 1,
    fullyIndexed: true,
    scope: 'filtered',
  });

  // 1. SNES Retail Available (rule match, pending)
  const snesRetailAvail = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/yoshis-island/',
    remotePath: '/repository/snes/yoshis-island/',
    localPath: path.join(tempDownloadDir, 'snes', 'yoshis-island'),
    systemName: 'snes',
    title: "Yoshi's Island",
    estimatedBytes: 4 * 1024 * 1024,
    metadata: makeMetadata("Yoshi's Island", 'snes', ['Retail ROM'], { wpPostId: 4001 }),
  });

  // 2. SNES Retail Downloaded (rule match, on disk)
  const snesRetailDone = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/super-metroid/',
    remotePath: '/repository/snes/super-metroid/',
    localPath: path.join(tempDownloadDir, 'snes', 'super-metroid'),
    systemName: 'snes',
    title: 'Super Metroid',
    estimatedBytes: 3 * 1024 * 1024,
    metadata: makeMetadata('Super Metroid', 'snes', ['Retail ROM'], { wpPostId: 4002 }),
  });
  dbMod.upsertReleaseFile({
    releaseId: snesRetailDone.id,
    remoteUrl: 'https://retrogametalk.com/repository/snes/super-metroid/#rom',
    downloadUrl: 'https://cdn.example.com/sm.zip',
    remotePath: '/repository/snes/super-metroid/',
    localPath: path.join(tempDownloadDir, 'snes', 'super-metroid', 'Super Metroid.zip'),
    filename: 'Super Metroid.zip',
    fileSizeBytes: 3_145_728,
    status: 'downloaded',
    downloadedAt: nowIso,
  });

  // 3. GBA Retail Failed (rule match, retryable pending)
  const gbaRetailFailed = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/gba/golden-sun/',
    remotePath: '/repository/gba/golden-sun/',
    localPath: path.join(tempDownloadDir, 'gba', 'golden-sun'),
    systemName: 'gba',
    title: 'Golden Sun',
    estimatedBytes: 8 * 1024 * 1024,
    metadata: makeMetadata('Golden Sun', 'gba', ['Retail ROM'], { wpPostId: 4003 }),
  });
  dbMod.upsertReleaseFile({
    releaseId: gbaRetailFailed.id,
    remoteUrl: 'https://retrogametalk.com/repository/gba/golden-sun/#rom',
    downloadUrl: 'https://cdn.example.com/gs.zip',
    remotePath: '/repository/gba/golden-sun/',
    localPath: path.join(tempDownloadDir, 'gba', 'golden-sun', 'Golden Sun.zip'),
    filename: 'Golden Sun.zip',
    fileSizeBytes: 8 * 1024 * 1024,
    status: 'failed',
    errorMessage: 'timeout',
  });

  // 4. SNES ROM Hack (excluded by release type rule)
  dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/kaizo-mario/',
    remotePath: '/repository/snes/kaizo-mario/',
    localPath: path.join(tempDownloadDir, 'snes', 'kaizo-mario'),
    systemName: 'snes',
    title: 'Kaizo Mario World',
    estimatedBytes: 2 * 1024 * 1024,
    metadata: makeMetadata('Kaizo Mario World', 'snes', ['Hack'], { wpPostId: 4004 }),
  });

  // 5. PSX Retail (excluded by target console filter)
  dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx/ridge-racer/',
    remotePath: '/repository/psx/ridge-racer/',
    localPath: path.join(tempDownloadDir, 'psx', 'ridge-racer'),
    systemName: 'psx',
    title: 'Ridge Racer',
    estimatedBytes: 300 * 1024 * 1024,
    metadata: makeMetadata('Ridge Racer', 'psx', ['Retail ROM'], { wpPostId: 4005 }),
  });

  // Catalog queries with syncRules=true must match exact 3 items (Yoshi's Island, Super Metroid, Golden Sun)
  const itemsPage = dbMod.queryRepositoryItems({ syncRules: true, limit: 50, offset: 0 });
  assert.equal(itemsPage.total, 3);
  assert.equal(itemsPage.facets.counts?.syncRulesMatched, 3);

  // When combined with downloaded: 'exclude', only the 2 pending rule matches appear
  const pendingIds = dbMod.queryRepositoryItemIds({ syncRules: true, downloaded: 'exclude' });
  assert.equal(pendingIds.total, 2);
  assert.deepEqual(new Set(pendingIds.queueableIds), new Set([snesRetailAvail.id, gbaRetailFailed.id]));

  // Rule sync list returns exact same 3 items
  const forRuleSync = dbMod.listCatalogReleasesForRuleSync();
  assert.equal(forRuleSync.totalCataloged, 5);
  assert.equal(forRuleSync.excludedByRulesCount, 2);
  assert.equal(forRuleSync.matched.length, 3);

  // Pre-flight summary matches catalog + indexer freshness state
  const preflight = dbMod.computeSyncPreflightSummary();
  assert.equal(preflight.totalCataloged, 5);
  assert.equal(preflight.totalRuleMatched, 3);
  assert.equal(preflight.pendingDownloadCount, 2);
  assert.equal(preflight.availablePendingCount, 1);
  assert.equal(preflight.retryablePendingCount, 1);
  assert.equal(preflight.alreadyDownloadedCount, 1);
  assert.equal(preflight.excludedByRulesCount, 2);
  assert.equal(preflight.estimatedPendingBytes, 4 * 1024 * 1024 + 8 * 1024 * 1024);
  assert.deepEqual(preflight.freshConsoles, ['snes']);
  assert.deepEqual(preflight.staleConsoles, ['gba']);
  assert.deepEqual(preflight.unindexedConsoles, []);
  assert.equal(preflight.topPendingConsoles.length, 2);
  assert.equal(preflight.samplePendingReleases.length, 2);
});

test('live mid-run sync rule helpers diff console additions/removals, release type widening/narrowing, aliases, and run eligibility', () => {
  const discovered = ['gameboy-roms', 'gba', 'psx', 'snes'];

  // Console allow check with alias normalization
  assert.equal(
    isConsoleAllowedBySyncRules('gb-roms', { systemFilter: 'gameboy-roms,snes', allowedReleaseTypes: [] }),
    true,
  );
  assert.equal(
    isConsoleAllowedBySyncRules('psx', { systemFilter: 'gameboy-roms,snes', allowedReleaseTypes: [] }),
    false,
  );
  assert.equal(
    isConsoleAllowedBySyncRules('psx', { systemFilter: '', allowedReleaseTypes: [] }),
    true,
  );

  // Run eligibility: Full and Incremental (manual & scheduled, live & dry-run) reload; manual download & retry do not
  assert.equal(isSyncRunEligibleForLiveRuleReload({ triggerType: 'manual', mode: 'full' }), true);
  assert.equal(isSyncRunEligibleForLiveRuleReload({ triggerType: 'scheduled', mode: 'incremental' }), true);
  assert.equal(isSyncRunEligibleForLiveRuleReload({ triggerType: 'download', mode: 'full' }), false);
  assert.equal(isSyncRunEligibleForLiveRuleReload({ triggerType: 'retry', mode: 'incremental' }), false);
  assert.equal(isSyncRunEligibleForLiveRuleReload(null), false);

  // Adding a console + removing a console simultaneously
  const consoleDiff = diffSyncRules(
    { systemFilter: 'snes,psx', allowedReleaseTypes: ['retail'] },
    { systemFilter: 'snes,gba', allowedReleaseTypes: ['retail'] },
    discovered,
  );
  assert.equal(consoleDiff.changed, true);
  assert.equal(consoleDiff.consolesChanged, true);
  assert.equal(consoleDiff.releaseTypesChanged, false);
  assert.equal(consoleDiff.releaseTypesWidened, false);
  assert.deepEqual(consoleDiff.addedConsoles, ['gba']);
  assert.deepEqual(consoleDiff.removedConsoles, ['psx']);
  assert.ok(consoleDiff.changeSummary.includes('+gba'));
  assert.ok(consoleDiff.changeSummary.includes('-psx'));

  // Alias-only rewrite produces no diff
  const aliasNoOp = diffSyncRules(
    { systemFilter: 'gb-roms, snes', allowedReleaseTypes: ['retail'] },
    { systemFilter: 'snes,gameboy-roms', allowedReleaseTypes: ['retail'] },
    discovered,
  );
  assert.equal(aliasNoOp.changed, false);

  // Switching from explicit list to All Consoles adds remaining discovered consoles
  const expandToAll = diffSyncRules(
    { systemFilter: 'snes', allowedReleaseTypes: [] },
    { systemFilter: '', allowedReleaseTypes: [] },
    discovered,
  );
  assert.equal(expandToAll.changed, true);
  assert.equal(expandToAll.consolesChanged, true);
  assert.deepEqual(expandToAll.addedConsoles, ['gameboy-roms', 'gba', 'psx']);
  assert.deepEqual(expandToAll.removedConsoles, []);

  // Narrowing release types (All -> Retail only) is NOT widened
  const narrowTypes = diffSyncRules(
    { systemFilter: 'snes', allowedReleaseTypes: [] },
    { systemFilter: 'snes', allowedReleaseTypes: ['retail'] },
    discovered,
  );
  assert.equal(narrowTypes.changed, true);
  assert.equal(narrowTypes.releaseTypesChanged, true);
  assert.equal(narrowTypes.releaseTypesWidened, false);

  // Widening release types (Retail -> Retail + Hack) triggers releaseTypesWidened so earlier type-skipped items re-evaluate
  const widenCustom = diffSyncRules(
    { systemFilter: 'snes', allowedReleaseTypes: ['retail'] },
    { systemFilter: 'snes', allowedReleaseTypes: ['retail', 'hack'] },
    discovered,
  );
  assert.equal(widenCustom.changed, true);
  assert.equal(widenCustom.releaseTypesChanged, true);
  assert.equal(widenCustom.releaseTypesWidened, true);

  // Widening from custom allowlist back to All Release Types ([]) also triggers releaseTypesWidened
  const widenToAll = diffSyncRules(
    { systemFilter: 'snes', allowedReleaseTypes: ['retail'] },
    { systemFilter: 'snes', allowedReleaseTypes: [] },
    discovered,
  );
  assert.equal(widenToAll.changed, true);
  assert.equal(widenToAll.releaseTypesChanged, true);
  assert.equal(widenToAll.releaseTypesWidened, true);
});

test('Sync Rule Readiness, Catalog syncRules queries, and rule queueing detect unmirrored policy-eligible sibling hints on downloaded releases', async () => {
  const nowIso = new Date().toISOString();
  dbMod.saveDiscoveredSystems(['snes', 'gba', 'psx', 'nds-roms']);

  // Seed a multi-archive release with 1 downloaded English Translation file + 2 unmirrored sibling hints
  const multiRel = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/nds-roms/traverse-starlight-prairie/',
    remotePath: '/repository/nds-roms/traverse-starlight-prairie/',
    localPath: path.join(tempDownloadDir, 'nds-roms', 'traverse-starlight-prairie'),
    systemName: 'nds-roms',
    title: 'Traverse - Starlight & Prairie',
    estimatedBytes: 100 * 1024 * 1024,
    metadata: makeMetadata(
      'Traverse - Starlight & Prairie',
      'nds-roms',
      ['English Translation', 'Portuguese Translation'],
      {
        wpPostId: 5001,
        languages: ['English Patched', 'Japanese', 'Portuguese Patched'],
        sources: ['Romhacking.net'],
        downloadHints: [
          { filename: 'Traverse Starlight and Praire (English v1.0.0).zip', fileSize: '50 MB' },
          { filename: 'Traverse Starlight and Praire (Brazilian Portuguese v1.0.0).zip', fileSize: '12 MB' },
          { filename: 'Traverse - Starlight & Prairie (Japan).zip', fileSize: '40 MB' },
        ],
      },
    ),
  });
  dbMod.upsertReleaseFile({
    releaseId: multiRel.id,
    remoteUrl: 'https://retrogametalk.com/repository/nds-roms/traverse-starlight-prairie/#en',
    downloadUrl: 'https://cdn.example.com/traverse-en.zip',
    remotePath: '/repository/nds-roms/traverse-starlight-prairie/Traverse Starlight and Praire (English v1.0.0).zip',
    localPath: path.join(
      tempDownloadDir,
      'nds-roms',
      'traverse-starlight-prairie',
      'Traverse Starlight and Praire (English v1.0.0).zip',
    ),
    filename: 'Traverse Starlight and Praire (English v1.0.0).zip',
    fileSizeBytes: 50 * 1024 * 1024,
    status: 'downloaded',
    downloadedAt: nowIso,
  });

  assert.equal(dbMod.getCatalogReleaseById(multiRel.id)?.status, 'downloaded');

  // 1) Under English Translation only: English file is mirrored, PT & Japan hints are excluded -> 0 pending, 1 on disk
  dbMod.updateConfig({
    systemFilter: 'nds-roms',
    allowedReleaseTypes: ['translation:english'],
  });

  const narrowPreflight = dbMod.computeSyncPreflightSummary();
  assert.equal(narrowPreflight.totalRuleMatched, 1);
  assert.equal(narrowPreflight.pendingDownloadCount, 0);
  assert.equal(narrowPreflight.alreadyDownloadedCount, 1);

  const narrowPendingView = dbMod.queryRepositoryItems({
    syncRules: true,
    downloaded: 'exclude',
    limit: 50,
    offset: 0,
  });
  assert.equal(narrowPendingView.total, 0);
  assert.equal(narrowPendingView.facets.counts?.downloaded?.downloaded, 1);
  assert.equal(narrowPendingView.facets.counts?.downloaded?.notDownloaded, 0);

  const narrowQueueIds = dbMod.queryRepositoryItemIds({ syncRules: true, downloaded: 'exclude' });
  assert.equal(narrowQueueIds.total, 0);
  assert.deepEqual(narrowQueueIds.queueableIds, []);

  // 2) Widen Sync Rules to include Portuguese Translation -> unmirrored PT hint makes release pending (~12 MB)
  dbMod.updateConfig({
    systemFilter: 'nds-roms',
    allowedReleaseTypes: ['translation:english', 'translation:portuguese'],
  });

  const widenedPreflight = dbMod.computeSyncPreflightSummary();
  assert.equal(widenedPreflight.totalRuleMatched, 1);
  assert.equal(widenedPreflight.pendingDownloadCount, 1);
  assert.equal(widenedPreflight.availablePendingCount, 1);
  assert.equal(widenedPreflight.alreadyDownloadedCount, 0);
  assert.equal(widenedPreflight.estimatedPendingBytes, 12 * 1024 * 1024);

  const widenedPendingView = dbMod.queryRepositoryItems({
    syncRules: true,
    downloaded: 'exclude',
    limit: 50,
    offset: 0,
  });
  assert.equal(widenedPendingView.total, 1);
  assert.equal(widenedPendingView.items[0].id, multiRel.id);
  assert.equal(widenedPendingView.facets.counts?.downloaded?.downloaded, 0);
  assert.equal(widenedPendingView.facets.counts?.downloaded?.notDownloaded, 1);
  assert.equal(widenedPendingView.facets.counts?.queueableFiltered, 1);
  assert.deepEqual(widenedPendingView.incompleteRuleCoverageIds, [multiRel.id]);

  const widenedQueueIds = dbMod.queryRepositoryItemIds({ syncRules: true, downloaded: 'exclude' });
  assert.equal(widenedQueueIds.total, 1);
  assert.deepEqual(widenedQueueIds.queueableIds, [multiRel.id]);
  assert.equal(widenedQueueIds.estimatedQueueBytes, 12 * 1024 * 1024);

  // Without allowIncompleteRuleDownloads, standard queue call still treats downloaded status as already downloaded
  const standardMark = dbMod.markCatalogItemsQueuedDetailed([multiRel.id], null);
  assert.deepEqual(standardMark.queuedIds, []);
  assert.deepEqual(standardMark.alreadyDownloadedIds, [multiRel.id]);

  // With allowIncompleteRuleDownloads (used by Queue Downloads with Sync Rules ON / Download Filtered), it transitions cleanly to queued
  const ruleMark = await dbMod.markCatalogItemsQueuedDetailedAsync([multiRel.id], null, {
    allowIncompleteRuleDownloads: true,
  });
  assert.deepEqual(ruleMark.queuedIds, [multiRel.id]);
  assert.deepEqual(ruleMark.alreadyDownloadedIds, []);
  assert.equal(dbMod.getCatalogReleaseById(multiRel.id)?.status, 'queued');

  // 3) Once the Portuguese file is downloaded, release returns to fully mirrored under widened rules
  dbMod.upsertReleaseFile({
    releaseId: multiRel.id,
    remoteUrl: 'https://retrogametalk.com/repository/nds-roms/traverse-starlight-prairie/#pt',
    downloadUrl: 'https://cdn.example.com/traverse-pt.zip',
    remotePath:
      '/repository/nds-roms/traverse-starlight-prairie/Traverse Starlight and Praire (Brazilian Portuguese v1.0.0).zip',
    localPath: path.join(
      tempDownloadDir,
      'nds-roms',
      'traverse-starlight-prairie',
      'Traverse Starlight and Praire (Brazilian Portuguese v1.0.0).zip',
    ),
    filename: 'Traverse Starlight and Praire (Brazilian Portuguese v1.0.0).zip',
    fileSizeBytes: 12 * 1024 * 1024,
    status: 'downloaded',
    downloadedAt: nowIso,
  });

  const completePreflight = dbMod.computeSyncPreflightSummary();
  assert.equal(completePreflight.pendingDownloadCount, 0);
  assert.equal(completePreflight.alreadyDownloadedCount, 1);
  assert.equal(
    dbMod.queryRepositoryItems({ syncRules: true, downloaded: 'exclude', limit: 50, offset: 0 }).total,
    0,
  );
});

test('deleteRepositoryItemsByIds invalidates console index cursor and metadata upserts preserve existing English Patched taxonomies', () => {
  const nowIso = new Date().toISOString();
  dbMod.saveDiscoveredSystems(['snes']);
  dbMod.updateConfig({
    systemFilter: 'snes',
    allowedReleaseTypes: ['translation_en'],
  });

  const transRel = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repo/snes-rom/bahamut-lagoon-en/',
    remotePath: 'snes/bahamut-lagoon-en',
    localPath: path.join(tempDownloadDir, 'snes', 'bahamut-lagoon-en'),
    systemName: 'snes',
    title: 'Bahamut Lagoon',
    estimatedBytes: 3 * 1024 * 1024,
    metadata: {
      ...makeMetadata('Bahamut Lagoon', 'snes', ['English Translation'], { wpPostId: 9001 }),
      languages: ['English Patched'],
      genres: ['Role-Playing'],
      regions: ['Japan'],
    },
  });
  assert.ok(transRel.languages.includes('English Patched'));
  assert.ok(transRel.releaseTags.includes('English Translation'));

  // Subsequent HTML-only/disk-reconcile upsert with empty taxonomy arrays MUST preserve existing WP taxonomies
  const afterUpsert = dbMod.upsertCatalogRelease({
    remoteUrl: transRel.remoteUrl,
    remotePath: transRel.remotePath,
    localPath: transRel.localPath,
    systemName: 'snes',
    title: 'Bahamut Lagoon',
    status: 'downloaded',
    metadata: {
      ...makeMetadata('Bahamut Lagoon', 'snes', ['Retail ROM'], { wpPostId: 9001 }),
      languages: [],
      genres: [],
      regions: [],
      sources: [],
    },
  });
  assert.deepEqual(afterUpsert.languages, ['English Patched']);
  assert.ok(afterUpsert.releaseTags.includes('English Translation'));

  // updateCatalogReleaseMetadata with empty taxonomy arrays also preserves existing taxonomies
  const afterMetaUpdate = dbMod.updateCatalogReleaseMetadata(
    transRel.id,
    {
      ...makeMetadata('Bahamut Lagoon', 'snes', ['Retail ROM'], { wpPostId: 9001 }),
      languages: [],
      genres: [],
      regions: [],
      sources: [],
    },
    null,
    [],
  );
  assert.ok(afterMetaUpdate);
  assert.deepEqual(afterMetaUpdate.languages, ['English Patched']);
  assert.ok(afterMetaUpdate.releaseTags.includes('English Translation'));

  // Mark SNES cursor fresh matching current DB row count
  const snesCount = dbMod.getCatalogReleaseCountsBySystem().snes ?? 0;
  dbMod.updateSystemIndexCursor('snes', {
    lastIndexedAt: nowIso,
    totalWpPosts: snesCount,
    totalPages: 1,
    pagesIndexed: 1,
    fullyIndexed: true,
    scope: 'filtered',
  });
  assert.equal(dbMod.getSystemIndexState().snes?.fullyIndexed, true);

  // Deleting a catalog entry must invalidate the SNES cursor so next update backfills instead of delta-only skipping
  dbMod.deleteRepositoryItemsByIds([transRel.id]);
  assert.equal(dbMod.getSystemIndexState().snes?.fullyIndexed, false);
  const preflightAfterDelete = dbMod.computeSyncPreflightSummary();
  assert.ok(preflightAfterDelete.unindexedConsoles.includes('snes'));
});

test('computeSyncPreflightSummary drops pendingDownloadCount only when rule-matched releases are queued or downloading', () => {
  const existingIds = dbMod.queryRepositoryItemIds({}).ids;
  if (existingIds.length > 0) {
    dbMod.deleteRepositoryItemsByIds(existingIds);
  }

  dbMod.saveDiscoveredSystems(['snes', 'gba', 'psx']);
  dbMod.updateConfig({
    systemFilter: 'snes,gba',
    allowedReleaseTypes: ['retail'],
  });

  // 3 rule-matched pending releases (2 SNES retail available, 1 GBA retail failed) + 1 already downloaded
  const snesPendingA = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/pending-a/',
    remotePath: '/repository/snes/pending-a/',
    localPath: path.join(tempDownloadDir, 'snes', 'pending-a'),
    systemName: 'snes',
    title: 'SNES Pending A',
    estimatedBytes: 10 * 1024 * 1024,
    metadata: makeMetadata('SNES Pending A', 'snes', ['Retail ROM'], { wpPostId: 9101 }),
  });
  const snesPendingB = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/pending-b/',
    remotePath: '/repository/snes/pending-b/',
    localPath: path.join(tempDownloadDir, 'snes', 'pending-b'),
    systemName: 'snes',
    title: 'SNES Pending B',
    estimatedBytes: 20 * 1024 * 1024,
    metadata: makeMetadata('SNES Pending B', 'snes', ['Retail ROM'], { wpPostId: 9102 }),
  });
  const gbaFailed = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/gba/pending-failed/',
    remotePath: '/repository/gba/pending-failed/',
    localPath: path.join(tempDownloadDir, 'gba', 'pending-failed'),
    systemName: 'gba',
    title: 'GBA Failed Retail',
    estimatedBytes: 30 * 1024 * 1024,
    metadata: makeMetadata('GBA Failed Retail', 'gba', ['Retail ROM'], { wpPostId: 9103 }),
  });
  dbMod.upsertReleaseFile({
    releaseId: gbaFailed.id,
    remoteUrl: 'https://retrogametalk.com/repository/gba/pending-failed/#rom',
    downloadUrl: 'https://cdn.example.com/gba-failed.zip',
    remotePath: '/repository/gba/pending-failed/',
    localPath: path.join(tempDownloadDir, 'gba', 'pending-failed', 'GBA Failed Retail.zip'),
    filename: 'GBA Failed Retail.zip',
    fileSizeBytes: 30 * 1024 * 1024,
    status: 'failed',
    errorMessage: 'Transient timeout',
  });
  const snesOnDisk = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/on-disk/',
    remotePath: '/repository/snes/on-disk/',
    localPath: path.join(tempDownloadDir, 'snes', 'on-disk'),
    systemName: 'snes',
    title: 'SNES Already Downloaded',
    estimatedBytes: 5 * 1024 * 1024,
    metadata: makeMetadata('SNES Already Downloaded', 'snes', ['Retail ROM'], { wpPostId: 9104 }),
  });
  dbMod.upsertReleaseFile({
    releaseId: snesOnDisk.id,
    remoteUrl: 'https://retrogametalk.com/repository/snes/on-disk/#rom',
    downloadUrl: 'https://cdn.example.com/on-disk.zip',
    remotePath: '/repository/snes/on-disk/',
    localPath: path.join(tempDownloadDir, 'snes', 'on-disk', 'SNES Already Downloaded.zip'),
    filename: 'SNES Already Downloaded.zip',
    fileSizeBytes: 5 * 1024 * 1024,
    status: 'downloaded',
    downloadedAt: new Date().toISOString(),
  });

  // 2 out-of-scope (excluded) releases: excluded console (PSX retail) + excluded type (SNES hack)
  const excludedPsx = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx/excluded-psx/',
    remotePath: '/repository/psx/excluded-psx/',
    localPath: path.join(tempDownloadDir, 'psx', 'excluded-psx'),
    systemName: 'psx',
    title: 'PSX Excluded Console',
    estimatedBytes: 500 * 1024 * 1024,
    metadata: makeMetadata('PSX Excluded Console', 'psx', ['Retail ROM'], { wpPostId: 9105 }),
  });
  const excludedHack = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes/excluded-hack/',
    remotePath: '/repository/snes/excluded-hack/',
    localPath: path.join(tempDownloadDir, 'snes', 'excluded-hack'),
    systemName: 'snes',
    title: 'SNES Excluded Hack',
    estimatedBytes: 15 * 1024 * 1024,
    metadata: makeMetadata('SNES Excluded Hack', 'snes', ['Hack'], { wpPostId: 9106 }),
  });

  // Baseline: 3 pending (60 MiB), 0 queued, 1 on disk, 2 excluded
  const baseline = dbMod.computeSyncPreflightSummary();
  assert.equal(baseline.totalCataloged, 6);
  assert.equal(baseline.totalRuleMatched, 4);
  assert.equal(baseline.pendingDownloadCount, 3);
  assert.equal(baseline.availablePendingCount, 2);
  assert.equal(baseline.retryablePendingCount, 1);
  assert.equal(baseline.queuedCount, 0);
  assert.equal(baseline.alreadyDownloadedCount, 1);
  assert.equal(baseline.excludedByRulesCount, 2);
  assert.equal(baseline.estimatedPendingBytes, 60 * 1024 * 1024);
  assert.equal(baseline.samplePendingReleases.length, 3);

  // Queue 1 rule-matched pending release and mark another rule-matched pending release as downloading
  dbMod.markCatalogItemsQueuedDetailed([snesPendingA.id], null);
  dbMod.upsertReleaseFile({
    releaseId: gbaFailed.id,
    remoteUrl: 'https://retrogametalk.com/repository/gba/pending-failed/#rom',
    downloadUrl: 'https://cdn.example.com/gba-failed.zip',
    remotePath: '/repository/gba/pending-failed/',
    localPath: path.join(tempDownloadDir, 'gba', 'pending-failed', 'GBA Failed Retail.zip'),
    filename: 'GBA Failed Retail.zip',
    fileSizeBytes: 30 * 1024 * 1024,
    status: 'downloading',
  });

  const afterRuleQueued = dbMod.computeSyncPreflightSummary();
  assert.equal(afterRuleQueued.totalRuleMatched, 4);
  assert.equal(afterRuleQueued.pendingDownloadCount, 1);
  assert.equal(afterRuleQueued.availablePendingCount, 1);
  assert.equal(afterRuleQueued.retryablePendingCount, 0);
  assert.equal(afterRuleQueued.queuedCount, 2);
  assert.equal(afterRuleQueued.alreadyDownloadedCount, 1);
  assert.equal(afterRuleQueued.excludedByRulesCount, 2);
  assert.equal(afterRuleQueued.estimatedPendingBytes, 20 * 1024 * 1024);
  assert.deepEqual(
    afterRuleQueued.samplePendingReleases.map((r) => r.id),
    [snesPendingB.id],
  );
  assert.deepEqual(
    afterRuleQueued.topPendingConsoles.map((c) => ({ systemName: c.systemName, pendingCount: c.pendingCount })),
    [{ systemName: 'snes', pendingCount: 1 }],
  );

  // Queueing releases OUTSIDE Sync Rules must NOT change pendingDownloadCount, queuedCount, or estimatedPendingBytes
  dbMod.markCatalogItemsQueuedDetailed([excludedPsx.id], null);
  dbMod.upsertReleaseFile({
    releaseId: excludedHack.id,
    remoteUrl: 'https://retrogametalk.com/repository/snes/excluded-hack/#rom',
    downloadUrl: 'https://cdn.example.com/excluded-hack.zip',
    remotePath: '/repository/snes/excluded-hack/',
    localPath: path.join(tempDownloadDir, 'snes', 'excluded-hack', 'SNES Excluded Hack.zip'),
    filename: 'SNES Excluded Hack.zip',
    fileSizeBytes: 15 * 1024 * 1024,
    status: 'downloading',
  });

  const afterExcludedQueued = dbMod.computeSyncPreflightSummary();
  assert.equal(afterExcludedQueued.pendingDownloadCount, 1);
  assert.equal(afterExcludedQueued.availablePendingCount, 1);
  assert.equal(afterExcludedQueued.retryablePendingCount, 0);
  assert.equal(afterExcludedQueued.queuedCount, 2);
  assert.equal(afterExcludedQueued.excludedByRulesCount, 2);
  assert.equal(afterExcludedQueued.estimatedPendingBytes, 20 * 1024 * 1024);

  // Queueing the last remaining rule-matched release drops pendingDownloadCount to 0
  dbMod.markCatalogItemsQueuedDetailed([snesPendingB.id], null);

  const afterAllRuleQueued = dbMod.computeSyncPreflightSummary();
  assert.equal(afterAllRuleQueued.pendingDownloadCount, 0);
  assert.equal(afterAllRuleQueued.queuedCount, 3);
  assert.equal(afterAllRuleQueued.estimatedPendingBytes, 0);
  assert.equal(afterAllRuleQueued.topPendingConsoles.length, 0);
  assert.equal(afterAllRuleQueued.samplePendingReleases.length, 0);

  // Clearing paused queued items returns queued rule-matched releases back to pendingDownloadCount
  dbMod.clearPausedQueuedReleases();
  const afterClearQueue = dbMod.computeSyncPreflightSummary();
  // snesPendingA and snesPendingB were 'queued' (now 'available'); gbaFailed is still 'downloading'
  assert.equal(afterClearQueue.pendingDownloadCount, 2);
  assert.equal(afterClearQueue.queuedCount, 1);
  assert.equal(afterClearQueue.estimatedPendingBytes, 30 * 1024 * 1024);
});

