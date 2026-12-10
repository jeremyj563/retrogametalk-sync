import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-queue-manager-test-'));
const tempDataDir = path.join(tempRoot, 'data');
const tempDownloadDir = path.join(tempRoot, 'downloads');
fs.mkdirSync(tempDataDir, { recursive: true });
fs.mkdirSync(tempDownloadDir, { recursive: true });

process.env.DATA_DIR = tempDataDir;
process.env.DOWNLOAD_DIR = tempDownloadDir;
process.env.SCRAPER_MIN_FREE_DISK_GB = '0';

after(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('setCatalogItemsQueuePriority persists priority order for paused queue resume and clears on completion/cancel', async () => {
  const {
    initDb,
    getDbInstance,
    upsertCatalogRelease,
    setCatalogItemsQueuePriority,
    listPausedQueuedReleaseIds,
    cancelCatalogItemsDownloadState,
    recomputeReleaseRollup,
  } = await import('../src/server/db.ts');
  initDb();

  const seedSize = (id: number, bytes: number) => {
    getDbInstance().prepare('UPDATE catalog_releases SET file_size_bytes = ? WHERE id = ?').run(bytes, id);
  };

  const items = [
    upsertCatalogRelease({
      remoteUrl: 'https://retrogametalk.com/repository/psx-iso/alpha/',
      remotePath: 'psx-iso/alpha/alpha.7z',
      localPath: path.join(tempDownloadDir, 'psx-iso', 'alpha', 'alpha.7z'),
      systemName: 'psx-iso',
      title: 'Alpha Game',
      status: 'queued',
    }),
    upsertCatalogRelease({
      remoteUrl: 'https://retrogametalk.com/repository/ps2-iso/beta/',
      remotePath: 'ps2-iso/beta/beta.7z',
      localPath: path.join(tempDownloadDir, 'ps2-iso', 'beta', 'beta.7z'),
      systemName: 'ps2-iso',
      title: 'Beta Huge ISO',
      status: 'queued',
    }),
    upsertCatalogRelease({
      remoteUrl: 'https://retrogametalk.com/repository/snes-roms/gamma/',
      remotePath: 'snes-roms/gamma/gamma.zip',
      localPath: path.join(tempDownloadDir, 'snes-roms', 'gamma', 'gamma.zip'),
      systemName: 'snes-roms',
      title: 'Gamma Classic',
      status: 'queued',
    }),
    upsertCatalogRelease({
      remoteUrl: 'https://retrogametalk.com/repository/psx-iso/delta-active/',
      remotePath: 'psx-iso/delta-active/delta.7z',
      localPath: path.join(tempDownloadDir, 'psx-iso', 'delta-active', 'delta.7z'),
      systemName: 'psx-iso',
      title: 'Delta Active',
      status: 'downloading',
    }),
  ];
  seedSize(items[0].id, 100_000_000);
  seedSize(items[1].id, 4_200_000_000);
  seedSize(items[2].id, 2_500_000);
  seedSize(items[3].id, 500_000_000);

  const [alpha, beta, gamma, deltaActive] = items;

  // Promote gamma first, then beta, and include active delta to verify active is skipped
  const promoteRes = setCatalogItemsQueuePriority([gamma.id, beta.id, deltaActive.id, 999999]);
  assert.deepEqual(promoteRes.promotedIds, [gamma.id, beta.id]);
  assert.deepEqual(promoteRes.skippedActiveIds, [deltaActive.id]);
  assert.deepEqual(promoteRes.skippedNotQueuedIds, [999999]);

  // Paused queue resume order must put gamma #1, beta #2, alpha #3
  const pausedOrder = listPausedQueuedReleaseIds();
  assert.deepEqual(pausedOrder, [gamma.id, beta.id, alpha.id]);

  // Canceling beta removes it from queue and clears its priority timestamp
  const cancelRes = cancelCatalogItemsDownloadState([beta.id], { ignoreInSync: true });
  assert.deepEqual(cancelRes.canceledIds, [beta.id]);
  assert.equal(cancelRes.ignoredCount, 1);
  assert.equal(cancelRes.items[0]?.status, 'available');
  assert.equal(cancelRes.items[0]?.syncOverride, 'ignore');

  // Recomputing rollup on a non-queued item stays clean
  recomputeReleaseRollup(beta.id);
  assert.deepEqual(listPausedQueuedReleaseIds(), [gamma.id, alpha.id]);

  // Clean up test rows from queue
  cancelCatalogItemsDownloadState([alpha.id, gamma.id, deltaActive.id], { ignoreInSync: false });
});

test('queryDownloadQueueReleases filters by system/keyword, sorts by largest size while keeping queuePosition, and paginates cleanly', async () => {
  const {
    getDbInstance,
    upsertCatalogRelease,
    queryDownloadQueueReleases,
    listDownloadQueueMatchingIds,
    cancelCatalogItemsDownloadState,
  } = await import('../src/server/db.ts');

  const seedSize = (id: number, bytes: number) => {
    getDbInstance().prepare('UPDATE catalog_releases SET file_size_bytes = ? WHERE id = ?').run(bytes, id);
  };

  const r1 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/ps2-iso/qm-small/',
    remotePath: 'ps2-iso/qm-small/small.7z',
    localPath: path.join(tempDownloadDir, 'ps2-iso', 'qm-small', 'small.7z'),
    systemName: 'ps2-iso',
    title: 'Small RPG',
    status: 'queued',
  });
  const r2 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/ps2-iso/qm-giant/',
    remotePath: 'ps2-iso/qm-giant/giant.7z',
    localPath: path.join(tempDownloadDir, 'ps2-iso', 'qm-giant', 'giant.7z'),
    systemName: 'ps2-iso',
    title: 'Giant RPG Collection',
    status: 'queued',
  });
  const r3 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/gba-roms/qm-handheld/',
    remotePath: 'gba-roms/qm-handheld/handheld.zip',
    localPath: path.join(tempDownloadDir, 'gba-roms', 'qm-handheld', 'handheld.zip'),
    systemName: 'gba-roms',
    title: 'Handheld Adventure',
    status: 'downloading',
  });
  seedSize(r1.id, 50_000_000);
  seedSize(r2.id, 4_500_000_000);
  seedSize(r3.id, 12_000_000);

  const liveCtx = {
    isQueueActive: true,
    activeIds: [r3.id],
    priorityIds: [r1.id],
    pendingIds: [r2.id],
    liveTransferByItemId: new Map([
      [r3.id, { bytesReceived: 6_000_000, totalBytes: 12_000_000, bytesPerSec: 1_200_000 }],
    ]),
  };

  // Default queue_order: active r3 (#1) -> priority r1 (#2) -> pending r2 (#3)
  const defaultPage = queryDownloadQueueReleases({ sort: 'queue_order', page: 1, pageSize: 50 }, liveCtx);
  assert.equal(defaultPage.total, 3);
  assert.equal(defaultPage.activeCount, 1);
  assert.equal(defaultPage.waitingCount, 2);
  assert.equal(defaultPage.priorityCount, 1);
  assert.deepEqual(
    defaultPage.items.map((i) => ({ id: i.id, pos: i.queuePosition, prio: i.isPriority, pct: i.liveProgressPct })),
    [
      { id: r3.id, pos: 1, prio: false, pct: 50 },
      { id: r1.id, pos: 2, prio: true, pct: null },
      { id: r2.id, pos: 3, prio: false, pct: null },
    ],
  );
  assert.deepEqual(
    defaultPage.systems.map((s) => ({ sys: s.systemName, count: s.count })),
    [
      { sys: 'ps2-iso', count: 2 },
      { sys: 'gba-roms', count: 1 },
    ],
  );

  // Largest Size First: r2 (4.5 GB) comes first, while still reporting its true queuePosition (#3)!
  const bySize = queryDownloadQueueReleases({ sort: 'size_desc', page: 1, pageSize: 50 }, liveCtx);
  assert.deepEqual(
    bySize.items.map((i) => ({ id: i.id, pos: i.queuePosition })),
    [
      { id: r2.id, pos: 3 },
      { id: r1.id, pos: 2 },
      { id: r3.id, pos: 1 },
    ],
  );

  // System + keyword filter + matching IDs lookup
  const filteredIds = listDownloadQueueMatchingIds(
    { system: 'ps2-iso', search: 'giant', sort: 'queue_order' },
    liveCtx,
  );
  assert.deepEqual(filteredIds.ids, [r2.id]);
  assert.equal(filteredIds.filteredTotal, 1);
  assert.equal(filteredIds.estimatedBytes, 4_500_000_000);

  cancelCatalogItemsDownloadState([r1.id, r2.id, r3.id], { ignoreInSync: false });
});

test('orchestrator.promoteQueuedItems and cancelCatalogItemDownloads update live queues, abort active workers, and respect opt-in ignoreInSync', async () => {
  const { getDbInstance, upsertCatalogRelease, getRepositoryItemById } = await import('../src/server/db.ts');
  const { ScraperOrchestrator } = await import('../src/server/orchestrator.ts');

  const orch = new ScraperOrchestrator();

  const seedSize = (id: number, bytes: number) => {
    getDbInstance().prepare('UPDATE catalog_releases SET file_size_bytes = ? WHERE id = ?').run(bytes, id);
  };

  const activeItem = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/bulk-active/',
    remotePath: 'psx-iso/bulk-active/bulk-active.7z',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'bulk-active', 'bulk-active.7z'),
    systemName: 'psx-iso',
    title: 'Bulk Active Game',
    status: 'downloading',
  });
  const q1 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/bulk-q1/',
    remotePath: 'psx-iso/bulk-q1/bulk-q1.7z',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'bulk-q1', 'bulk-q1.7z'),
    systemName: 'psx-iso',
    title: 'Bulk Queued One',
    status: 'queued',
  });
  const q2 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/bulk-q2/',
    remotePath: 'psx-iso/bulk-q2/bulk-q2.7z',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'bulk-q2', 'bulk-q2.7z'),
    systemName: 'psx-iso',
    title: 'Bulk Queued Two',
    status: 'queued',
  });
  seedSize(activeItem.id, 250_000_000);
  seedSize(q1.id, 150_000_000);
  seedSize(q2.id, 350_000_000);

  // Simulate live orchestrator queue & an active transfer with .part sidecars on disk
  fs.mkdirSync(path.dirname(activeItem.localPath), { recursive: true });
  const partPath = `${activeItem.localPath}.part`;
  const metaPath = `${activeItem.localPath}.part.meta.json`;
  fs.writeFileSync(partPath, 'partial-bytes');
  fs.writeFileSync(metaPath, '{}');

  const controller = new AbortController();
  let aborted = false;
  controller.signal.addEventListener('abort', () => {
    aborted = true;
  });

  const internal = orch as unknown as {
    inFlightDownloadIds: Set<number>;
    priorityDownloadQueueIds: number[];
    priorityDownloadQueueSet: Set<number>;
    pendingDownloadQueueIds: number[];
    pendingDownloadQueueSet: Set<number>;
    activeDownloadQueueTotal: number;
    activeRunProgress: { processed: number; total: number; scope: 'queue' | 'system'; systemName: string | null } | null;
    itemAbortControllers: Map<number, Set<AbortController>>;
    activeTransfers: Map<string, { itemId: number; localPath: string; bytesReceived: number; totalBytes: number; bytesPerSec: number }>;
  };

  internal.inFlightDownloadIds.add(activeItem.id);
  internal.pendingDownloadQueueIds = [q1.id, q2.id];
  internal.pendingDownloadQueueSet = new Set([q1.id, q2.id]);
  internal.activeDownloadQueueTotal = 3;
  internal.activeRunProgress = { processed: 0, total: 3, scope: 'queue', systemName: null };
  internal.itemAbortControllers.set(activeItem.id, new Set([controller]));
  internal.activeTransfers.set(`worker-${activeItem.id}`, {
    itemId: activeItem.id,
    localPath: activeItem.localPath,
    bytesReceived: 1000,
    totalBytes: 250_000_000,
    bytesPerSec: 500_000,
  });

  // Promote q2 ahead of q1 in live memory
  const promoted = orch.promoteQueuedItems([q2.id]);
  assert.deepEqual(promoted.promotedIds, [q2.id]);
  assert.deepEqual(internal.priorityDownloadQueueIds, [q2.id]);
  assert.deepEqual(internal.pendingDownloadQueueIds, [q1.id]);

  // Bulk remove activeItem + q1 with ignoreInSync: false (opt-in default)
  const bulkRes = await orch.cancelCatalogItemDownloads([activeItem.id, q1.id], {
    ignoreInSync: false,
  });
  assert.equal(aborted, true);
  assert.equal(bulkRes.canceledCount, 2);
  assert.equal(bulkRes.activeCanceledCount, 1);
  assert.equal(bulkRes.removedPartialFiles, 1);
  assert.equal(bulkRes.ignoredInSyncCount, 0);
  // Both canceled active and canceled pending items drop out of activeDownloadQueueTotal (3 -> 1)
  assert.equal(internal.activeDownloadQueueTotal, 1);
  assert.equal(internal.activeRunProgress?.total, 1);
  assert.equal(internal.activeRunProgress?.processed, 0);
  assert.equal(fs.existsSync(partPath), false);
  assert.equal(fs.existsSync(metaPath), false);
  assert.equal(getRepositoryItemById(activeItem.id)?.status, 'available');
  assert.equal(getRepositoryItemById(activeItem.id)?.syncOverride, 'default');
  assert.equal(getRepositoryItemById(q1.id)?.status, 'available');
  // q2 remains queued and prioritized
  assert.deepEqual(internal.priorityDownloadQueueIds, [q2.id]);
  assert.equal(getRepositoryItemById(q2.id)?.status, 'queued');

  // Remove q2 with ignoreInSync: true
  const ignoreRes = await orch.cancelCatalogItemDownloads([q2.id], { ignoreInSync: true });
  assert.equal(ignoreRes.canceledCount, 1);
  assert.equal(ignoreRes.ignoredInSyncCount, 1);
  assert.equal(getRepositoryItemById(q2.id)?.syncOverride, 'ignore');
  assert.equal(internal.priorityDownloadQueueIds.length, 0);
  assert.equal(internal.activeDownloadQueueTotal, 0);
});

test('catalogSelection tracks queuedOrDownloadingIds and queuedOnlyIds across active and paused queue states', async () => {
  const { deriveStatusMapFromIdsPayload, summarizeCatalogSelection } = await import(
    '../src/shared/catalogSelection.ts'
  );

  const statusMap = deriveStatusMapFromIdsPayload({
    ids: [1, 2, 3, 4],
    queueableIds: [1, 2],
    downloadableIds: [3],
    alreadyQueuedIds: [],
    queuedOrDownloadingIds: [2],
  });
  // Item 2 was paused queued -> stays 'queued' in statusMap so both Queue Downloads (Resume) AND Remove from Queue work!
  assert.equal(statusMap.get(2), 'queued');
  statusMap.set(4, 'downloading');

  const pausedSummary = summarizeCatalogSelection([1, 2, 3, 4], statusMap, {
    includePausedQueued: true,
  });
  assert.deepEqual(pausedSummary.queueableIds, [1, 2]);
  assert.deepEqual(pausedSummary.queuedOrDownloadingIds, [2, 4]);
  assert.deepEqual(pausedSummary.queuedOnlyIds, [2]);

  const activeSummary = summarizeCatalogSelection([1, 2, 3, 4], statusMap, {
    includePausedQueued: false,
  });
  assert.deepEqual(activeSummary.queueableIds, [1]);
  assert.deepEqual(activeSummary.queuedOrDownloadingIds, [2, 4]);
  assert.deepEqual(activeSummary.queuedOnlyIds, [2]);
});

test('orchestrator.queueCatalogDownloads with priority: true queues directly to Up Next and promotes already-waiting items', async () => {
  const {
    upsertCatalogRelease,
    getRepositoryItemById,
    listPausedQueuedReleaseIds,
    cancelCatalogItemsDownloadState,
    createSyncRun,
    updateConfig,
    recordSuccessfulLogin,
  } = await import('../src/server/db.ts');
  const { ScraperOrchestrator } = await import('../src/server/orchestrator.ts');

  // Ensure auth/config preconditions pass for queueCatalogDownloads
  updateConfig({ username: 'tester', password: 'secret' });
  recordSuccessfulLogin();

  const orch = new ScraperOrchestrator();
  const activeRun = createSyncRun('download', 'incremental', false);

  const regular1 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-roms/upnext-reg1/',
    remotePath: 'snes-roms/upnext-reg1/reg1.zip',
    localPath: path.join(tempDownloadDir, 'snes-roms', 'upnext-reg1', 'reg1.zip'),
    systemName: 'snes-roms',
    title: 'Regular Queued 1',
    status: 'queued',
  });
  const regular2 = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-roms/upnext-reg2/',
    remotePath: 'snes-roms/upnext-reg2/reg2.zip',
    localPath: path.join(tempDownloadDir, 'snes-roms', 'upnext-reg2', 'reg2.zip'),
    systemName: 'snes-roms',
    title: 'Regular Queued 2',
    status: 'queued',
  });
  const freshA = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-roms/upnext-freshA/',
    remotePath: 'snes-roms/upnext-freshA/freshA.zip',
    localPath: path.join(tempDownloadDir, 'snes-roms', 'upnext-freshA', 'freshA.zip'),
    systemName: 'snes-roms',
    title: 'Fresh Priority A',
    status: 'available',
  });
  const freshB = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-roms/upnext-freshB/',
    remotePath: 'snes-roms/upnext-freshB/freshB.zip',
    localPath: path.join(tempDownloadDir, 'snes-roms', 'upnext-freshB', 'freshB.zip'),
    systemName: 'snes-roms',
    title: 'Fresh Priority B',
    status: 'available',
  });

  const internal = orch as unknown as {
    activeRun: typeof activeRun | null;
    inFlightDownloadIds: Set<number>;
    priorityDownloadQueueIds: number[];
    priorityDownloadQueueSet: Set<number>;
    pendingDownloadQueueIds: number[];
    pendingDownloadQueueSet: Set<number>;
    activeDownloadQueueTotal: number;
    activeRunProgress: { processed: number; total: number; scope: 'queue' | 'system'; systemName: string | null } | null;
  };

  internal.activeRun = activeRun;
  internal.pendingDownloadQueueIds = [regular1.id, regular2.id];
  internal.pendingDownloadQueueSet = new Set([regular1.id, regular2.id]);
  internal.priorityDownloadQueueIds = [];
  internal.priorityDownloadQueueSet = new Set();
  internal.activeDownloadQueueTotal = 2;
  internal.activeRunProgress = { processed: 0, total: 2, scope: 'queue', systemName: null };

  // 1. Single-step Queue Up Next for an available release
  const res1 = await orch.queueCatalogDownloads({ ids: [freshA.id], priority: true });
  assert.equal(res1.queuedCount, 1);
  assert.equal(res1.promotedCount, 0);
  assert.equal(res1.alreadyQueuedCount, 0);
  assert.deepEqual(internal.priorityDownloadQueueIds, [freshA.id]);
  assert.deepEqual(internal.pendingDownloadQueueIds, [regular1.id, regular2.id]);
  assert.equal(internal.priorityDownloadQueueSet.has(freshA.id), true);
  assert.equal(internal.pendingDownloadQueueSet.has(freshA.id), true);
  assert.equal(internal.activeDownloadQueueTotal, 3);
  assert.equal(getRepositoryItemById(freshA.id)?.status, 'queued');

  // Persisted DB queue order also puts freshA first if queue pauses/resumes
  assert.equal(listPausedQueuedReleaseIds()[0], freshA.id);

  // 2. Mixed batch: new available release (freshB) + already-waiting queued release (regular2) with priority: true
  const res2 = await orch.queueCatalogDownloads({
    ids: [freshB.id, regular2.id],
    priority: true,
  });
  assert.equal(res2.queuedCount, 1);
  assert.equal(res2.promotedCount, 1);
  assert.equal(res2.alreadyQueuedCount, 0);
  assert.deepEqual(internal.priorityDownloadQueueIds, [freshB.id, regular2.id, freshA.id]);
  assert.deepEqual(internal.pendingDownloadQueueIds, [regular1.id]);
  // activeDownloadQueueTotal only increments for the newly added item (3 -> 4), not the promoted existing one
  assert.equal(internal.activeDownloadQueueTotal, 4);

  // 3. Priority call on an already-waiting release promotes it cleanly without duplicating
  const res3 = await orch.queueCatalogDownloads({ ids: [regular1.id], priority: true });
  assert.equal(res3.queuedCount, 0);
  assert.equal(res3.promotedCount, 1);
  assert.equal(res3.alreadyQueuedCount, 0);
  assert.deepEqual(internal.priorityDownloadQueueIds, [
    regular1.id,
    freshB.id,
    regular2.id,
    freshA.id,
  ]);
  assert.deepEqual(internal.pendingDownloadQueueIds, []);
  assert.equal(internal.activeDownloadQueueTotal, 4);

  // Clean up
  internal.activeRun = null;
  cancelCatalogItemsDownloadState([regular1.id, regular2.id, freshA.id, freshB.id], {
    ignoreInSync: false,
  });
});

