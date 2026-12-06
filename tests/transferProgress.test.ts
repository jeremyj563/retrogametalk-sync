import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectItemActiveTransfers,
  resolveFileTransferProgress,
  resolveItemTransferProgress,
} from '../src/utils/transferProgress.ts';
import type { ActiveTransferState } from '../src/types.ts';

function makeTransfer(overrides: Partial<ActiveTransferState>): ActiveTransferState {
  return {
    filename: 'Game.7z',
    systemName: 'psx-iso',
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/game.7z',
    localPath: '/mnt/roms/psx-iso/Game.7z',
    bytesReceived: 0,
    totalBytes: 384 * 1024 * 1024,
    bytesPerSec: 500 * 1024,
    itemId: 42,
    fileId: 101,
    fileIndex: 1,
    totalFiles: 2,
    completedFiles: 0,
    ...overrides,
  };
}

test('resolveFileTransferProgress and resolveItemTransferProgress track all parallel files of the same release', () => {
  const fileA = {
    id: 101,
    filename: 'Tokyo Dungeon (English v1.0) [gothgirllover67].7z',
    status: 'downloading' as const,
  };
  const fileB = {
    id: 102,
    filename: 'Tokyo Dungeon (English v1.0)[Easy Mode] [gothgirllover67].7z',
    status: 'downloading' as const,
  };

  const transferA = makeTransfer({
    itemId: 42,
    fileId: 101,
    filename: fileA.filename,
    bytesReceived: 365 * 1024 * 1024,
    totalBytes: 384 * 1024 * 1024,
    bytesPerSec: 503 * 1024,
    fileIndex: 1,
    totalFiles: 2,
    completedFiles: 0,
  });
  const transferB = makeTransfer({
    itemId: 42,
    fileId: 102,
    filename: fileB.filename,
    bytesReceived: 369 * 1024 * 1024,
    totalBytes: 384 * 1024 * 1024,
    bytesPerSec: 501 * 1024,
    fileIndex: 2,
    totalFiles: 2,
    completedFiles: 0,
  });
  const otherReleaseTransfer = makeTransfer({
    itemId: 99,
    fileId: 201,
    filename: 'Doki Doki Poyatchio!! (English v1.0) [suddenlythis].7z',
    bytesReceived: 257 * 1024 * 1024,
    totalBytes: 258 * 1024 * 1024,
    bytesPerSec: 497 * 1024,
    fileIndex: 1,
    totalFiles: 1,
    completedFiles: 0,
  });

  const allTransfers = [transferA, transferB, otherReleaseTransfer];

  // Both files of Tokyo Dungeon must resolve to live determinate progress (never "Preparing")
  const progA = resolveFileTransferProgress(fileA, 42, transferA, allTransfers);
  const progB = resolveFileTransferProgress(fileB, 42, transferA, allTransfers);

  assert.equal(progA.active, true);
  assert.equal(progA.mode, 'determinate');
  assert.equal(progA.percent, 95);
  assert.equal(progA.bytesPerSec, 503 * 1024);

  assert.equal(progB.active, true);
  assert.equal(progB.mode, 'determinate');
  assert.equal(progB.percent, 96);
  assert.equal(progB.bytesPerSec, 501 * 1024);

  // Overall release progress must combine BOTH active files (~96%, NOT 47%)
  const itemProg = resolveItemTransferProgress('downloading', 42, transferA, [fileA, fileB], allTransfers);
  assert.equal(itemProg.active, true);
  assert.equal(itemProg.mode, 'determinate');
  assert.equal(itemProg.overall.show, true);
  assert.equal(itemProg.overall.completedFiles, 0);
  assert.equal(itemProg.overall.totalFiles, 2);
  assert.equal(itemProg.overall.percent, 96);
  assert.equal(itemProg.percent, 96);
  assert.equal(itemProg.bytesPerSec, (503 + 501) * 1024);
  assert.equal(itemProg.parallelFiles?.length, 2);
  assert.equal(itemProg.parallelFiles?.[0]?.percent, 95);
  assert.equal(itemProg.parallelFiles?.[1]?.percent, 96);

  // Secondary parallel release (itemId 99) also resolves cleanly even when primary activeTransfer is itemId 42
  const otherProg = resolveItemTransferProgress('downloading', 99, transferA, [{ id: 201, status: 'downloading' }], allTransfers);
  assert.equal(otherProg.active, true);
  assert.equal(otherProg.mode, 'determinate');
  assert.equal(otherProg.percent, 100);
  assert.equal(otherProg.filename, otherReleaseTransfer.filename);
});

test('collectItemActiveTransfers falls back to activeTransfer.parallelTransfers when activeTransfers array is omitted', () => {
  const transferA = makeTransfer({ itemId: 42, fileId: 101, filename: 'A.7z' });
  const transferB = makeTransfer({ itemId: 42, fileId: 102, filename: 'B.7z' });
  const combined: ActiveTransferState = {
    ...transferA,
    parallelTransfers: [transferA, transferB],
  };

  const matched = collectItemActiveTransfers(42, combined);
  assert.equal(matched.length, 2);
  assert.deepEqual(
    matched.map((t) => t.fileId),
    [101, 102],
  );
});
