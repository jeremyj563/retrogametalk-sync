import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adjustQueuedBytesForActiveTransfers,
  GIB_BYTES,
  projectQueueDiskUsage,
} from '../src/shared/diskGuardrails.ts';

test('adjustQueuedBytesForActiveTransfers subtracts already-streamed bytes and adopts newly discovered Content-Length', () => {
  const entries = [
    // Two-file release actively downloading (DB estimated 768 MB)
    { itemId: 42, remainingBytes: 768 * 1024 * 1024, sized: true },
    // Queued release not yet started (500 MB)
    { itemId: 43, remainingBytes: 500 * 1024 * 1024, sized: true },
    // Previously unsized release now actively streaming with known Content-Length (200 MB total, 50 MB received)
    { itemId: 44, remainingBytes: 0, sized: false },
    // Unsized queued release still waiting
    { itemId: 45, remainingBytes: 0, sized: false },
  ];

  const activeTransfers = [
    { itemId: 42, bytesReceived: 365 * 1024 * 1024, totalBytes: 384 * 1024 * 1024 },
    { itemId: 42, bytesReceived: 369 * 1024 * 1024, totalBytes: 384 * 1024 * 1024 },
    { itemId: 44, bytesReceived: 50 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 },
  ];

  const summary = adjustQueuedBytesForActiveTransfers(entries, activeTransfers);
  // Item 42: 768 - (365 + 369) = 34 MB remaining
  // Item 43: 500 MB remaining
  // Item 44: 200 - 50 = 150 MB remaining (upgraded from unsized to sized!)
  // Item 45: 0 MB (still unsized)
  assert.equal(summary.queuedEstimatedBytes, (34 + 500 + 150) * 1024 * 1024);
  assert.equal(summary.queuedSizedItems, 3);
  assert.equal(summary.queuedUnsizedItems, 1);
});

test('projectQueueDiskUsage computes healthy projected archive and free space when plenty of room exists', () => {
  const projection = projectQueueDiskUsage({
    totalBytesOnDisk: 168 * GIB_BYTES,
    diskFreeBytes: 3400 * GIB_BYTES,
    diskTotalBytes: 4000 * GIB_BYTES,
    queuedItems: 454,
    queuedEstimatedBytes: 142 * GIB_BYTES,
    queuedSizedItems: 440,
    queuedUnsizedItems: 14,
    minFreeDiskGb: 10,
  });

  assert.equal(projection.hasQueue, true);
  assert.equal(projection.hasEstimate, true);
  assert.equal(projection.projectedArchiveBytes, 310 * GIB_BYTES);
  assert.equal(projection.projectedFreeBytes, 3258 * GIB_BYTES);
  assert.equal(projection.shortfallBytes, 0);
  assert.equal(projection.severity, 'ok');
  assert.equal(projection.queuedSizedItems, 440);
  assert.equal(projection.queuedUnsizedItems, 14);
});

test('projectQueueDiskUsage flags tight severity when queue dips below safety reserve or >= 90% full', () => {
  // Dips into 10 GB safety reserve (20 GB free, 15 GB queued -> 5 GB left < 10 GB reserve)
  const belowReserve = projectQueueDiskUsage({
    totalBytesOnDisk: 100 * GIB_BYTES,
    diskFreeBytes: 20 * GIB_BYTES,
    diskTotalBytes: 500 * GIB_BYTES,
    queuedItems: 12,
    queuedEstimatedBytes: 15 * GIB_BYTES,
    minFreeDiskGb: 10,
  });

  assert.equal(belowReserve.severity, 'tight');
  assert.equal(belowReserve.shortfallBytes, 0);
  assert.equal(belowReserve.projectedFreeBytes, 5 * GIB_BYTES);
  assert.equal(belowReserve.guardrail.exceedsUsable, true);

  // Above 90% volume usage even though reserve is 2 GB (500 GB total, 80 GB free, 40 GB queued -> 460/500 = 92%)
  const highUtil = projectQueueDiskUsage({
    totalBytesOnDisk: 400 * GIB_BYTES,
    diskFreeBytes: 80 * GIB_BYTES,
    diskTotalBytes: 500 * GIB_BYTES,
    queuedItems: 25,
    queuedEstimatedBytes: 40 * GIB_BYTES,
    minFreeDiskGb: 2,
  });

  assert.equal(highUtil.severity, 'tight');
  assert.equal(Math.round(highUtil.projectedVolumePct ?? 0), 92);
});

test('projectQueueDiskUsage flags exceeds severity with exact shortfall when queue exceeds free volume space', () => {
  const exceeds = projectQueueDiskUsage({
    totalBytesOnDisk: 200 * GIB_BYTES,
    diskFreeBytes: 50 * GIB_BYTES,
    diskTotalBytes: 250 * GIB_BYTES,
    queuedItems: 100,
    queuedEstimatedBytes: 74 * GIB_BYTES,
    minFreeDiskGb: 5,
  });

  assert.equal(exceeds.severity, 'exceeds');
  assert.equal(exceeds.shortfallBytes, 24 * GIB_BYTES);
  assert.equal(exceeds.projectedFreeBytes, -24 * GIB_BYTES);
  assert.ok((exceeds.projectedVolumePct ?? 0) > 100);
});
