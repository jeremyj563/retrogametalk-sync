import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('retrying a partial release with failed or missing-archive files transitions parent status to queued and removes it from Failed Queue', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-partial-retry-rollup-'));
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = tmpDir;
  try {
    const db = await import('../src/server/db.ts');
    const sqlite = db.initDb();
    const now = '2026-12-05T11:05:00Z';

    const existingArchivePath = path.join(tmpDir, 'repository', 'sega_saturn_isos', 'bulk-slash-disc1.7z');
    fs.mkdirSync(path.dirname(existingArchivePath), { recursive: true });
    fs.writeFileSync(existingArchivePath, 'ok-archive');
    const missingArchivePath = path.join(tmpDir, 'repository', 'sega_saturn_isos', 'lunar-2-missing.7z');

    const insertRelease = sqlite.prepare(`
      INSERT INTO catalog_releases (
        remote_url, remote_path, local_path, system_name, title, status, file_size_bytes, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertFile = sqlite.prepare(`
      INSERT INTO catalog_release_files (
        release_id, remote_url, download_url, remote_path, local_path, filename, display_label, status, file_size_bytes, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Case 1: partial release with 1 downloaded file on disk + 1 failed file
    const partialFailedId = Number(
      insertRelease.run(
        'https://example.invalid/sega_saturn_isos/bulk-slash-japan',
        'sega_saturn_isos/bulk-slash-japan',
        path.dirname(existingArchivePath),
        'sega_saturn_isos',
        'Bulk Slash',
        'partial',
        2048,
        now,
      ).lastInsertRowid,
    );
    insertFile.run(
      partialFailedId,
      'https://example.invalid/sega_saturn_isos/bulk-slash-japan#f1',
      'https://example.invalid/dl/bulk-slash-1.7z',
      'sega_saturn_isos/bulk-slash-disc1.7z',
      existingArchivePath,
      'bulk-slash-disc1.7z',
      'Disc 1',
      'downloaded',
      1024,
      now,
    );
    insertFile.run(
      partialFailedId,
      'https://example.invalid/sega_saturn_isos/bulk-slash-japan#f2',
      'https://example.invalid/dl/bulk-slash-2.7z',
      'sega_saturn_isos/bulk-slash-disc2.7z',
      path.join(tmpDir, 'repository', 'sega_saturn_isos', 'bulk-slash-disc2.7z'),
      'bulk-slash-disc2.7z',
      'Disc 2',
      'failed',
      1024,
      now,
    );

    // Case 2: partial release whose downloaded file is missing on disk (triggers "Missing local archive")
    const partialMissingId = Number(
      insertRelease.run(
        'https://example.invalid/sega_saturn_isos/lunar-2-eternal-blue-japan',
        'sega_saturn_isos/lunar-2-eternal-blue-japan',
        missingArchivePath,
        'sega_saturn_isos',
        'Lunar 2: Eternal Blue',
        'partial',
        4096,
        now,
      ).lastInsertRowid,
    );
    insertFile.run(
      partialMissingId,
      'https://example.invalid/sega_saturn_isos/lunar-2-eternal-blue-japan#f1',
      'https://example.invalid/dl/lunar-2.7z',
      'sega_saturn_isos/lunar-2-missing.7z',
      missingArchivePath,
      'lunar-2-missing.7z',
      'Disc 1',
      'downloaded',
      4096,
      now,
    );

    // Both appear in Failed Queue initially
    assert.deepEqual(
      db.listReleasesNeedingRetry().map((r) => r.id),
      [partialFailedId, partialMissingId],
    );

    // Queueing both for retry transitions parent status cleanly to 'queued'
    const run = db.createSyncRun('download', 'incremental', false);
    const marked = db.markCatalogItemsQueuedDetailed([partialFailedId, partialMissingId], run.id);
    assert.deepEqual(marked.queuedIds, [partialFailedId, partialMissingId]);
    assert.deepEqual(marked.alreadyDownloadedIds, []);

    const afterFailed = db.getRepositoryItemById(partialFailedId);
    const afterMissing = db.getRepositoryItemById(partialMissingId);
    assert.equal(afterFailed?.status, 'queued');
    assert.equal(
      afterFailed?.files.find((f) => f.filename === 'bulk-slash-disc1.7z')?.status,
      'downloaded',
    );
    assert.equal(
      afterFailed?.files.find((f) => f.filename === 'bulk-slash-disc2.7z')?.status,
      'queued',
    );

    assert.equal(afterMissing?.status, 'queued');
    assert.equal(
      afterMissing?.files.find((f) => f.filename === 'lunar-2-missing.7z')?.status,
      'queued',
    );

    // Neither remains stuck in Failed Queue drawer
    assert.deepEqual(db.listReleasesNeedingRetry(), []);

    // If paused queue is later cleared, multi-file release with 1 downloaded file reverts cleanly to 'partial'
    db.clearPausedQueuedReleases();
    assert.equal(db.getRepositoryItemById(partialFailedId)?.status, 'partial');
    assert.equal(db.getRepositoryItemById(partialMissingId)?.status, 'available');
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runDynamicQueueWithConcurrency drains mid-run priority retries ahead of remaining regular queue items', async () => {
  const { runDynamicQueueWithConcurrency } = await import('../src/server/orchestrator.ts');
  const priorityQueue: string[] = [];
  const regularQueue: string[] = ['regular-1', 'regular-2', 'regular-3', 'regular-4'];
  const startedOrder: string[] = [];
  const wakeListeners = new Set<() => void>();

  const hasMore = () => priorityQueue.length > 0 || regularQueue.length > 0;
  const takeNext = () => {
    if (priorityQueue.length > 0) return priorityQueue.shift();
    return regularQueue.shift();
  };
  const subscribeWake = (listener: () => void) => {
    wakeListeners.add(listener);
    return () => wakeListeners.delete(listener);
  };
  const notifyWake = () => {
    for (const listener of wakeListeners) listener();
  };

  let injectedRetry = false;
  const controller = new AbortController();

  await runDynamicQueueWithConcurrency(
    hasMore,
    takeNext,
    1, // single concurrency slot makes exact next-transfer ordering deterministic
    controller.signal,
    async (item) => {
      startedOrder.push(item);
      if (!injectedRetry && item === 'regular-1') {
        injectedRetry = true;
        // Simulate clicking Retry while regular-1 is in flight and regular-2..4 are waiting
        priorityQueue.push('retry-A', 'retry-B');
        notifyWake();
      }
      await new Promise((r) => setTimeout(r, 5));
    },
    subscribeWake,
  );

  assert.deepEqual(startedOrder, [
    'regular-1',
    'retry-A',
    'retry-B',
    'regular-2',
    'regular-3',
    'regular-4',
  ]);
});

test('runDynamicQueueWithConcurrency wakes idle concurrency slots immediately when priority retries are pushed', async () => {
  const { runDynamicQueueWithConcurrency } = await import('../src/server/orchestrator.ts');
  const priorityQueue: string[] = [];
  const regularQueue: string[] = ['regular-1'];
  const activeAtOnce: number[] = [];
  let inFlight = 0;
  const wakeListeners = new Set<() => void>();

  const hasMore = () => priorityQueue.length > 0 || regularQueue.length > 0;
  const takeNext = () => (priorityQueue.length > 0 ? priorityQueue.shift() : regularQueue.shift());
  const subscribeWake = (listener: () => void) => {
    wakeListeners.add(listener);
    return () => wakeListeners.delete(listener);
  };

  const controller = new AbortController();
  const completed: string[] = [];

  await runDynamicQueueWithConcurrency(
    hasMore,
    takeNext,
    2,
    controller.signal,
    async (item) => {
      inFlight += 1;
      activeAtOnce.push(inFlight);
      if (item === 'regular-1') {
        // Push a retry while the second worker slot is idle
        priorityQueue.push('retry-urgent');
        for (const listener of wakeListeners) listener();
      }
      await new Promise((r) => setTimeout(r, 20));
      completed.push(item);
      inFlight -= 1;
    },
    subscribeWake,
  );

  assert.equal(Math.max(...activeAtOnce), 2);
  assert.deepEqual(completed.sort(), ['regular-1', 'retry-urgent']);
});

test('markCatalogItemsQueuedDetailedAsync pre-checks missing partial files asynchronously and queues bulk releases cleanly', async () => {
  const prevDataDir = process.env.DATA_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-async-queue-test-'));
  process.env.DATA_DIR = tmpDir;

  try {
    const db = await import('../src/server/db.ts');
    const sqlite = db.initDb();
    const now = new Date().toISOString();

    const presentPath = path.join(tmpDir, 'present.7z');
    fs.writeFileSync(presentPath, 'ok');
    const missingPath = path.join(tmpDir, 'missing.7z');

    const insertRelease = sqlite.prepare(`
      INSERT INTO catalog_releases (
        remote_url, remote_path, local_path, system_name, title,
        release_type, release_tags_json, file_size_bytes, status, discovered_at
      ) VALUES (?, ?, ?, ?, ?, 'Retail ROM', '["Retail ROM"]', 1024, ?, ?)
    `);
    const insertFile = sqlite.prepare(`
      INSERT INTO catalog_release_files (
        release_id, remote_url, download_url, remote_path, local_path,
        filename, display_label, file_role, status, file_size_bytes, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'rom', ?, 1024, ?)
    `);

    const partialId = Number(
      insertRelease.run(
        'https://example.invalid/psx/partial-async',
        'psx/partial-async',
        path.join(tmpDir, 'partial-async'),
        'psx-iso',
        'Partial Async',
        'partial',
        now,
      ).lastInsertRowid,
    );
    insertFile.run(
      partialId,
      'https://example.invalid/psx/partial-async#f1',
      'https://example.invalid/dl/present.7z',
      'psx/present.7z',
      presentPath,
      'present.7z',
      'Disc 1',
      'downloaded',
      now,
    );
    insertFile.run(
      partialId,
      'https://example.invalid/psx/partial-async#f2',
      'https://example.invalid/dl/missing.7z',
      'psx/missing.7z',
      missingPath,
      'missing.7z',
      'Disc 2',
      'downloaded',
      now,
    );

    const bulkIds: number[] = [partialId];
    for (let i = 0; i < 40; i += 1) {
      const id = Number(
        insertRelease.run(
          `https://example.invalid/psx/game-${i}`,
          `psx/game-${i}`,
          path.join(tmpDir, `game-${i}`),
          'psx-iso',
          `Game ${i}`,
          'available',
          now,
        ).lastInsertRowid,
      );
      bulkIds.push(id);
    }

    const run = db.createSyncRun('download', 'incremental', false);
    const result = await db.markCatalogItemsQueuedDetailedAsync(bulkIds, run.id);
    assert.equal(result.queuedIds.length, 41);
    assert.deepEqual(result.alreadyDownloadedIds, []);

    const partialAfter = db.getRepositoryItemById(partialId);
    assert.equal(partialAfter?.status, 'queued');
    assert.equal(
      partialAfter?.files.find((f) => f.filename === 'present.7z')?.status,
      'downloaded',
    );
    assert.equal(
      partialAfter?.files.find((f) => f.filename === 'missing.7z')?.status,
      'queued',
    );
  } finally {
    if (prevDataDir === undefined) {
      delete process.env.DATA_DIR;
    } else {
      process.env.DATA_DIR = prevDataDir;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

