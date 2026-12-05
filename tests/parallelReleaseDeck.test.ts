import assert from 'node:assert/strict';
import test from 'node:test';
import type { ActiveTransferState } from '../src/types.ts';
import {
  MAX_VISIBLE_FAN_BACK_CARDS,
  buildActiveDownloadDrawerNavigation,
  computeFannedDeckLayout,
  groupActiveTransfersByRelease,
  orderDeckFromFocus,
  resolveFocusedReleaseKey,
} from '../src/utils/parallelReleaseDeck.ts';

function makeTransfer(overrides: Partial<ActiveTransferState> = {}): ActiveTransferState {
  return {
    workerKey: '101:1',
    itemId: 101,
    itemTitle: 'Lunar: Silver Star Story',
    hasCover: true,
    fileId: 1,
    fileIndex: 1,
    totalFiles: 1,
    completedFiles: 0,
    filename: 'Lunar - Silver Star Story (Japan).7z',
    systemName: 'sega_saturn_isos',
    remoteUrl: 'https://example.invalid/sega_saturn_isos/lunar',
    localPath: '/data/sega_saturn_isos/lunar.7z',
    bytesReceived: 100_000_000,
    totalBytes: 400_000_000,
    bytesPerSec: 500_000,
    activeChunks: 2,
    activeWorkers: 2,
    resumed: false,
    ...overrides,
  };
}

test('groupActiveTransfersByRelease separates distinct releases and aggregates multi-disc workers of the same release', () => {
  const transfers: ActiveTransferState[] = [
    makeTransfer({
      workerKey: '101:1',
      itemId: 101,
      itemTitle: 'Lunar: Silver Star Story',
      filename: 'Lunar Disc 1.7z',
      bytesReceived: 200_000_000,
      totalBytes: 400_000_000,
      bytesPerSec: 400_000,
      activeChunks: 2,
    }),
    makeTransfer({
      workerKey: '202:5',
      itemId: 202,
      itemTitle: 'Zanma Chou Ougi - Valhollian',
      filename: 'Zanma Chou Ougi - Valhollian (English v1.3).7z',
      bytesReceived: 150_000_000,
      totalBytes: 300_000_000,
      bytesPerSec: 500_000,
      activeChunks: 1,
      hasCover: false,
    }),
    makeTransfer({
      workerKey: '101:2',
      itemId: 101,
      itemTitle: 'Lunar: Silver Star Story',
      filename: 'Lunar Disc 2.7z',
      bytesReceived: 100_000_000,
      totalBytes: 400_000_000,
      bytesPerSec: 300_000,
      activeChunks: 2,
      resumed: true,
    }),
  ];

  const cards = groupActiveTransfersByRelease(transfers);
  assert.equal(cards.length, 2);

  const lunar = cards[0]!;
  assert.equal(lunar.releaseKey, 'item:101');
  assert.equal(lunar.itemId, 101);
  assert.equal(lunar.activeFilesCount, 2);
  assert.equal(lunar.totalChunks, 4);
  assert.equal(lunar.bytesReceived, 300_000_000);
  assert.equal(lunar.totalBytes, 800_000_000);
  assert.equal(lunar.bytesPerSec, 700_000);
  assert.equal(lunar.pct, 38);
  assert.equal(lunar.resumed, true);
  assert.equal(lunar.coverUrl, '/api/items/101/asset?kind=cover&lazy=1&cv=1');

  const valhollian = cards[1]!;
  assert.equal(valhollian.releaseKey, 'item:202');
  assert.equal(valhollian.activeFilesCount, 1);
  assert.equal(valhollian.pct, 50);
  assert.equal(valhollian.coverUrl, '/api/items/202/asset?kind=cover&lazy=1');
});

test('stable arrival ordering and focus resolution keep focused card steady and promote next release on completion', () => {
  const tA = makeTransfer({ workerKey: '1:1', itemId: 1, itemTitle: 'Game A' });
  const tB = makeTransfer({ workerKey: '2:1', itemId: 2, itemTitle: 'Game B' });
  const tC = makeTransfer({ workerKey: '3:1', itemId: 3, itemTitle: 'Game C' });

  // Initial order: A, B, C
  const initialCards = groupActiveTransfersByRelease([tA, tB, tC]);
  const prevOrder = initialCards.map((c) => c.releaseKey);
  assert.deepEqual(prevOrder, ['item:1', 'item:2', 'item:3']);

  // User clicks Game B to bring it to front
  let focused = resolveFocusedReleaseKey({
    cards: initialCards,
    currentFocusedKey: 'item:2',
    previousOrder: prevOrder,
  });
  assert.equal(focused, 'item:2');

  // Even if server status tick reorders array to [C, A, B], arrival order and focus stay steady!
  const reorderedTick = groupActiveTransfersByRelease([tC, tA, tB], prevOrder);
  assert.deepEqual(
    reorderedTick.map((c) => c.releaseKey),
    ['item:1', 'item:2', 'item:3'],
  );
  focused = resolveFocusedReleaseKey({
    cards: reorderedTick,
    currentFocusedKey: focused,
    previousOrder: prevOrder,
  });
  assert.equal(focused, 'item:2');

  // Circular ordering puts focused card B at front, followed by C, then A
  assert.deepEqual(
    orderDeckFromFocus(reorderedTick, focused).map((c) => c.releaseKey),
    ['item:2', 'item:3', 'item:1'],
  );

  // When Game B finishes and leaves activeTransfers, focus smoothly promotes Game C (next behind B)
  const afterBFinishes = groupActiveTransfersByRelease([tA, tC], prevOrder);
  focused = resolveFocusedReleaseKey({
    cards: afterBFinishes,
    currentFocusedKey: 'item:2',
    previousOrder: prevOrder,
  });
  assert.equal(focused, 'item:3');
});

test('computeFannedDeckLayout aligns right-edge peeks flush to container and caps visual fan depth cleanly', () => {
  for (const total of [2, 3, 4, 6]) {
    const layout = computeFannedDeckLayout(total);
    assert.equal(layout.visibleCount, Math.min(total, 1 + MAX_VISIBLE_FAN_BACK_CARDS));
    assert.equal(layout.hiddenOverflowCount, Math.max(0, total - (1 + MAX_VISIBLE_FAN_BACK_CARDS)));
    assert.equal(layout.slots.length, layout.visibleCount);

    // Front card sits at 0% with highest zIndex and scale 1
    const front = layout.slots[0]!;
    assert.equal(front.isFront, true);
    assert.equal(front.translateXPct, 0);
    assert.equal(front.scale, 1);

    // Last visible peeking card's right edge reaches 100% of container cleanly
    const last = layout.slots[layout.slots.length - 1]!;
    const leftPctOfContainer = (last.translateXPct / 100) * last.cardWidthPct;
    const rightPctOfContainer = leftPctOfContainer + last.cardWidthPct;
    assert.ok(
      Math.abs(rightPctOfContainer - 100) < 0.05,
      `Expected last card right edge ~100% for total=${total}, got ${rightPctOfContainer}`,
    );

    // Strict monotonic z-index descent from front to back
    for (let i = 1; i < layout.slots.length; i++) {
      assert.ok(layout.slots[i]!.zIndex < layout.slots[i - 1]!.zIndex);
      assert.ok(layout.slots[i]!.scale < layout.slots[i - 1]!.scale);
    }
  }
});

test('buildActiveDownloadDrawerNavigation cycles circularly across downloading releases and disables arrows for a single release', () => {
  const cards = groupActiveTransfersByRelease([
    makeTransfer({ workerKey: '10:1', itemId: 10, itemTitle: 'Shining Force III' }),
    makeTransfer({ workerKey: '20:1', itemId: 20, itemTitle: 'Bulk Slash' }),
    makeTransfer({ workerKey: '30:1', itemId: 30, itemTitle: 'Lunar 2' }),
  ]);

  const selected: number[] = [];
  const navFirst = buildActiveDownloadDrawerNavigation({
    cards,
    activeItemId: 10,
    onSelectCard: (c) => selected.push(c.itemId!),
  });
  assert.ok(navFirst);
  assert.equal(navFirst.currentIndex, 1);
  assert.equal(navFirst.totalCount, 3);
  assert.equal(navFirst.canPrev, true);
  assert.equal(navFirst.canNext, true);
  assert.equal(navFirst.prevTitle, 'Lunar 2');
  assert.equal(navFirst.nextTitle, 'Bulk Slash');
  assert.equal(navFirst.orderLabel, 'Currently Downloading');

  navFirst.onPrev();
  navFirst.onNext();
  assert.deepEqual(selected, [30, 20]);

  // Single active download shows 1 / 1 with disabled prev/next
  const singleNav = buildActiveDownloadDrawerNavigation({
    cards: cards.slice(0, 1),
    activeItemId: 10,
    onSelectCard: () => {},
  });
  assert.ok(singleNav);
  assert.equal(singleNav.currentIndex, 1);
  assert.equal(singleNav.totalCount, 1);
  assert.equal(singleNav.canPrev, false);
  assert.equal(singleNav.canNext, false);

  // Non-downloading item returns null
  const missingNav = buildActiveDownloadDrawerNavigation({
    cards,
    activeItemId: 999,
    onSelectCard: () => {},
  });
  assert.equal(missingNav, null);
});
