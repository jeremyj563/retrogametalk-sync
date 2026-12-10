import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  collectRemainingSelectedIdsForIgnore,
  deriveStatusMapFromIdsPayload,
  formatDownloadFilteredTooltip,
  formatInstallSelectedTooltip,
  formatQueueSelectedTooltip,
  isCatalogStatusAlreadyDownloaded,
  isCatalogStatusAlreadyQueued,
  isCatalogStatusInstallable,
  isCatalogStatusQueueable,
  summarizeCatalogSelection,
} from '../src/shared/catalogSelection.ts';
import type { ItemStatus } from '../src/types.ts';

test('classifies every catalog item status consistently for queue and storage install eligibility', () => {
  // Queueable: available, failed, partial
  assert.equal(isCatalogStatusQueueable('available'), true);
  assert.equal(isCatalogStatusQueueable('failed'), true);
  assert.equal(isCatalogStatusQueueable('partial'), true);
  assert.equal(isCatalogStatusQueueable('downloaded'), false);
  assert.equal(isCatalogStatusQueueable('skipped'), false);
  assert.equal(isCatalogStatusQueueable('queued'), false);
  assert.equal(isCatalogStatusQueueable('downloading'), false);

  // Installable on disk: downloaded, skipped, partial
  assert.equal(isCatalogStatusInstallable('downloaded'), true);
  assert.equal(isCatalogStatusInstallable('skipped'), true);
  assert.equal(isCatalogStatusInstallable('partial'), true);
  assert.equal(isCatalogStatusInstallable('available'), false);
  assert.equal(isCatalogStatusInstallable('failed'), false);
  assert.equal(isCatalogStatusInstallable('queued'), false);
  assert.equal(isCatalogStatusInstallable('downloading'), false);

  assert.equal(isCatalogStatusAlreadyDownloaded('downloaded'), true);
  assert.equal(isCatalogStatusAlreadyDownloaded('skipped'), true);
  assert.equal(isCatalogStatusAlreadyDownloaded('partial'), false);

  assert.equal(isCatalogStatusAlreadyQueued('queued'), true);
  assert.equal(isCatalogStatusAlreadyQueued('downloading'), true);
  assert.equal(isCatalogStatusAlreadyQueued('available'), false);
});

test('all-downloaded selection produces zero queueableIds and full installableIds', () => {
  const statusMap = new Map<number, ItemStatus>();
  const selectedIds: number[] = [];
  for (let id = 1; id <= 41; id++) {
    selectedIds.push(id);
    statusMap.set(id, id === 41 ? 'skipped' : 'downloaded');
  }

  const summary = summarizeCatalogSelection(selectedIds, statusMap);
  assert.equal(summary.totalSelected, 41);
  assert.deepEqual(summary.queueableIds, []);
  assert.equal(summary.installableIds.length, 41);
  assert.equal(summary.alreadyDownloadedCount, 41);
  assert.equal(summary.alreadyQueuedCount, 0);
  assert.equal(summary.notYetDownloadedCount, 0);
});

test('mixed selection partitions queueable, installable, partial, and queued items with accurate tooltips', () => {
  const statusMap = new Map<number, ItemStatus>([
    [1, 'available'],
    [2, 'failed'],
    [3, 'partial'],
    [4, 'downloaded'],
    [5, 'skipped'],
    [6, 'queued'],
    [7, 'downloading'],
  ]);

  const summary = summarizeCatalogSelection([1, 2, 3, 4, 5, 6, 7], statusMap);
  assert.equal(summary.totalSelected, 7);
  assert.deepEqual(summary.queueableIds, [1, 2, 3]);
  assert.deepEqual(summary.installableIds, [3, 4, 5]);
  assert.equal(summary.alreadyDownloadedCount, 2);
  assert.equal(summary.alreadyQueuedCount, 2);
  assert.equal(summary.notYetDownloadedCount, 4); // available + failed + queued + downloading

  assert.equal(
    formatQueueSelectedTooltip(summary, true),
    'Queue 3 un-downloaded releases for background download (2 already downloaded, 2 already queued skipped)',
  );
  assert.equal(
    formatQueueSelectedTooltip(summary, false),
    'Verify login in System Settings before queueing downloads',
  );
  assert.equal(
    formatInstallSelectedTooltip('express', summary, false),
    'Mount a storage device and install the latest primary ROM for 3 downloaded games (4 not yet downloaded skipped)',
  );
  assert.equal(
    formatInstallSelectedTooltip('express', summary, false, 'Roms'),
    'Install the latest primary ROM for 3 downloaded games directly to Roms (4 not yet downloaded skipped)',
  );
  assert.equal(
    formatInstallSelectedTooltip('review', summary, false),
    'Choose versions, rename ROMs, or preview destination folders for 3 downloaded games before installing (4 not yet downloaded skipped)',
  );
  assert.equal(
    formatInstallSelectedTooltip('express', summary, true),
    'Another storage device install is currently in progress',
  );
  assert.equal(
    formatDownloadFilteredTooltip({
      hasCompletedLogin: true,
      hasActiveFilters: true,
      queueableCount: 310,
      totalMatching: 351,
    }),
    'Preview and queue 310 un-downloaded releases matching your active filters (41 already downloaded or queued skipped)',
  );
  assert.equal(
    formatDownloadFilteredTooltip({
      hasCompletedLogin: true,
      hasActiveFilters: false,
      queueableCount: 1,
      totalMatching: 1,
    }),
    'Preview and queue 1 un-downloaded release in the catalog',
  );
});

test('reconstructs cross-page status map from /api/items/ids buckets accurately after unchecking items', () => {
  const statusMap = deriveStatusMapFromIdsPayload({
    ids: [10, 11, 12, 13, 14],
    queueableIds: [10, 12],
    downloadableIds: [11, 12, 14],
    alreadyQueuedIds: [13],
  });

  assert.equal(statusMap.get(10), 'available');
  assert.equal(statusMap.get(11), 'downloaded');
  assert.equal(statusMap.get(12), 'partial');
  assert.equal(statusMap.get(13), 'queued');
  assert.equal(statusMap.get(14), 'downloaded');

  // Simulate user unchecking downloaded #14 and available #10 after Select All Filtered
  const remainingSelection = [11, 12, 13];
  const summary = summarizeCatalogSelection(remainingSelection, statusMap);
  assert.deepEqual(summary.queueableIds, [12]);
  assert.deepEqual(summary.installableIds, [11, 12]);
  assert.equal(summary.alreadyDownloadedCount, 1);
  assert.equal(summary.alreadyQueuedCount, 1);
});

test('queryRepositoryItems returns exact queueableFiltered count and queryRepositoryItemIds returns alreadyQueuedIds', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-catalog-selection-test-'));
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = tmpDir;
  try {
    const db = await import('../src/server/db.ts');
    const sqlite = db.initDb();

    const insertStmt = sqlite.prepare(`
      INSERT INTO catalog_releases (
        remote_url, remote_path, local_path, system_name, title, status, file_size_bytes, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = '2026-11-20T18:00:00Z';
    const seedRows: Array<[string, string, string]> = [
      ['Game Gear Downloaded 1', 'game-gear', 'downloaded'],
      ['Game Gear Downloaded 2', 'game-gear', 'skipped'],
      ['Game Gear Available 1', 'game-gear', 'available'],
      ['Game Gear Failed 1', 'game-gear', 'failed'],
      ['Game Gear Partial 1', 'game-gear', 'partial'],
      ['Game Gear Queued 1', 'game-gear', 'queued'],
      ['Game Gear Downloading 1', 'game-gear', 'downloading'],
    ];

    seedRows.forEach(([title, sys, status], idx) => {
      insertStmt.run(
        `https://example.invalid/${sys}/item-${idx}`,
        `${sys}/item-${idx}`,
        path.join(tmpDir, 'repository', sys, `item-${idx}.zip`),
        sys,
        title,
        status,
        1024 * (idx + 1),
        now,
      );
    });

    // All Game Gear releases: 7 total, 3 queueable (available, failed, partial)
    const allRes = db.queryRepositoryItems({ system: 'game-gear' });
    assert.equal(allRes.total, 7);
    assert.equal(allRes.facets.counts?.queueableFiltered, 3);

    // Filtered to Downloaded only: 2 total, 0 queueable
    const dlOnlyRes = db.queryRepositoryItems({ system: 'game-gear', downloaded: 'only' });
    assert.equal(dlOnlyRes.total, 2);
    assert.equal(dlOnlyRes.facets.counts?.queueableFiltered, 0);

    // Filtered to Not Downloaded: 5 total (available, failed, partial, queued, downloading), 3 queueable
    const notDlRes = db.queryRepositoryItems({ system: 'game-gear', downloaded: 'exclude' });
    assert.equal(notDlRes.total, 5);
    assert.equal(notDlRes.facets.counts?.queueableFiltered, 3);

    // Filtered IDs payload includes alreadyQueuedIds matching queued + downloading
    const idsRes = db.queryRepositoryItemIds({ system: 'game-gear' });
    assert.equal(idsRes.total, 7);
    assert.equal(idsRes.queueableIds.length, 3);
    assert.equal(idsRes.downloadableIds.length, 3); // downloaded, skipped, partial
    assert.equal(idsRes.alreadyQueuedIds.length, 2); // queued, downloading
    assert.equal(idsRes.alreadyQueuedCount, 2);
    assert.equal(idsRes.alreadyDownloadedCount, 2);

    // Status facet exposes ready_to_queue count matching queueableFiltered 1-to-1
    assert.equal(allRes.facets.counts?.statuses?.ready_to_queue, 3);

    // Filtering by status=ready_to_queue isolates ONLY the 3 unqueued queueable games (available, failed, partial)
    const readyRes = db.queryRepositoryItems({ system: 'game-gear', status: ['ready_to_queue'] });
    assert.equal(readyRes.total, 3);
    assert.equal(readyRes.facets.counts?.queueableFiltered, 3);
    assert.equal(readyRes.facets.counts?.statuses?.ready_to_queue, 3);
    assert.deepEqual(
      readyRes.items.map((item) => item.status).sort(),
      ['available', 'failed', 'partial'],
    );
    const readyIdsRes = db.queryRepositoryItemIds({ system: 'game-gear', status: ['ready_to_queue'] });
    assert.equal(readyIdsRes.total, 3);
    assert.deepEqual(
      [...readyIdsRes.ids].sort((a, b) => a - b),
      [...idsRes.queueableIds].sort((a, b) => a - b),
    );

    // When download worker is idle (includePausedQueued: true), paused queued item is also included in ready_to_queue
    const pausedReadyRes = db.queryRepositoryItems({
      system: 'game-gear',
      status: ['ready_to_queue'],
      includePausedQueued: true,
    });
    assert.equal(pausedReadyRes.total, 4);
    assert.equal(pausedReadyRes.facets.counts?.queueableFiltered, 4);
    assert.equal(pausedReadyRes.facets.counts?.statuses?.ready_to_queue, 4);
    assert.deepEqual(
      pausedReadyRes.items.map((item) => item.status).sort(),
      ['available', 'failed', 'partial', 'queued'],
    );
    const pausedReadyIds = db.queryRepositoryItemIds({
      system: 'game-gear',
      status: ['ready_to_queue'],
      includePausedQueued: true,
    });
    assert.equal(pausedReadyIds.total, 4);
    assert.equal(pausedReadyIds.queueableIds.length, 4);

    // Disjunctive status facet preserves ready_to_queue count even when viewing another status (e.g. queued)
    const queuedOnlyRes = db.queryRepositoryItems({ system: 'game-gear', status: ['queued'] });
    assert.equal(queuedOnlyRes.total, 1);
    assert.equal(queuedOnlyRes.facets.counts?.queueableFiltered, 0);
    assert.equal(queuedOnlyRes.facets.counts?.statuses?.ready_to_queue, 3);

    // Under Sync Rules, a downloaded release with unmirrored eligible sibling files is also included in ready_to_queue
    db.updateConfig({
      systemFilter: 'game-gear',
      allowedReleaseTypes: ['retail', 'hack'],
    });
    const downloadedRow = sqlite
      .prepare("SELECT id FROM catalog_releases WHERE title = 'Game Gear Downloaded 1'")
      .get() as { id: number };
    db.upsertReleaseFile({
      releaseId: downloadedRow.id,
      remoteUrl: 'https://example.invalid/game-gear/item-0#rom',
      downloadUrl: 'https://cdn.example.invalid/gg-rom.zip',
      remotePath: 'game-gear/item-0',
      localPath: path.join(tmpDir, 'repository', 'game-gear', 'gg-rom.zip'),
      filename: 'gg-rom.zip',
      fileRole: 'Retail ROM',
      fileSizeBytes: 2048,
      status: 'downloaded',
      downloadedAt: now,
    });
    db.upsertReleaseFile({
      releaseId: downloadedRow.id,
      remoteUrl: 'https://example.invalid/game-gear/item-0#hack',
      downloadUrl: 'https://cdn.example.invalid/gg-hack.zip',
      remotePath: 'game-gear/item-0',
      localPath: path.join(tmpDir, 'repository', 'game-gear', 'gg-hack.zip'),
      filename: 'gg-hack.zip',
      fileRole: 'Hack',
      fileSizeBytes: 512,
      status: 'available',
    });
    // Simulate a legacy/prior-policy downloaded release whose status remained 'downloaded' after enabling Hacks
    sqlite
      .prepare("UPDATE catalog_releases SET status = 'downloaded' WHERE id = ?")
      .run(downloadedRow.id);

    const syncRulesAll = db.queryRepositoryItems({ system: 'game-gear', syncRules: true });
    assert.equal(syncRulesAll.facets.counts?.queueableFiltered, 4); // available, failed, partial + partially-mirrored downloaded
    assert.equal(syncRulesAll.facets.counts?.statuses?.ready_to_queue, 4);

    const syncRulesReady = db.queryRepositoryItems({
      system: 'game-gear',
      syncRules: true,
      status: ['ready_to_queue'],
    });
    assert.equal(syncRulesReady.total, 4);
    assert.equal(syncRulesReady.facets.counts?.queueableFiltered, 4);
    assert.ok(syncRulesReady.items.some((item) => item.id === downloadedRow.id));

    const syncRulesReadyIds = db.queryRepositoryItemIds({
      system: 'game-gear',
      syncRules: true,
      status: ['ready_to_queue'],
    });
    assert.equal(syncRulesReadyIds.total, 4);
    assert.equal(syncRulesReadyIds.queueableIds.length, 4);
    assert.ok(syncRulesReadyIds.ids.includes(downloadedRow.id));
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectRemainingSelectedIdsForIgnore captures non-evictable and skipped-active selected items for full-selection Ignore in Auto-Sync', () => {
  // Mixed selection: 1,2,3 are downloaded (evictable); 4 is available, 5 is queued, 6 is failed, 7 is downloading
  const selectedIds = new Set([1, 2, 3, 4, 5, 6, 7]);
  const evictableIds = [1, 2, 3];

  // Before eviction: remaining non-evictable selected IDs
  const extraBeforeEvict = collectRemainingSelectedIdsForIgnore(selectedIds, evictableIds);
  assert.deepEqual(extraBeforeEvict, [4, 5, 6, 7]);

  // After eviction where item #3 started downloading mid-request and came back in skippedActiveIds:
  const finalToIgnore = collectRemainingSelectedIdsForIgnore(extraBeforeEvict, evictableIds, [3]);
  assert.deepEqual(finalToIgnore, [4, 5, 6, 7, 3]);

  // All-evictable selection with no skipped IDs needs no extra override call
  assert.deepEqual(collectRemainingSelectedIdsForIgnore([1, 2, 3], [1, 2, 3], []), []);

  // All-evictable selection where #2 was actively downloading still marks #2 ignored
  assert.deepEqual(collectRemainingSelectedIdsForIgnore([1, 2, 3], [1, 2, 3], [2]), [2]);
});
