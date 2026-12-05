import type { ActiveTransferState } from '../types';

export interface ActiveParallelReleaseCard {
  releaseKey: string;
  itemId: number | null;
  title: string;
  systemName: string;
  hasCoverHint: boolean;
  coverUrl: string | null;
  workerCount: number;
  totalChunks: number;
  activeFilesCount: number;
  primaryFilename: string;
  fileIndex: number | null;
  totalFiles: number | null;
  bytesReceived: number;
  totalBytes: number | null;
  bytesPerSec: number;
  pct: number | null;
  resumed: boolean;
  statusLabel: string | null;
  statusDetail: string | null;
  transfers: ActiveTransferState[];
}

export interface FannedDeckCardSlot {
  stackIndex: number;
  isFront: boolean;
  cardWidthPct: number;
  translateXPct: number;
  visibleStripPctOfCard: number;
  scale: number;
  opacity: number;
  zIndex: number;
}

export const MAX_VISIBLE_FAN_BACK_CARDS = 3;

function normalizePositiveItemId(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

export function deriveTransferReleaseKey(transfer: Pick<ActiveTransferState, 'itemId' | 'itemTitle' | 'filename' | 'systemName'>): string {
  const itemId = normalizePositiveItemId(transfer.itemId);
  if (itemId !== null) {
    return `item:${itemId}`;
  }
  const sys = (transfer.systemName || '').trim().toLowerCase();
  const title = (transfer.itemTitle || transfer.filename || '').trim().toLowerCase();
  return `title:${sys}:${title}`;
}

/**
 * Groups concurrent ActiveTransferState workers by distinct catalog release so multi-disc
 * downloads of the same game aggregate cleanly onto one card, while distinct games each
 * receive their own card in stable arrival order.
 */
export function groupActiveTransfersByRelease(
  transfers: ActiveTransferState[],
  previousOrder: readonly string[] = [],
): ActiveParallelReleaseCard[] {
  if (!transfers || transfers.length === 0) return [];

  const buckets = new Map<string, ActiveTransferState[]>();
  const arrivalKeys: string[] = [];

  for (const transfer of transfers) {
    const key = deriveTransferReleaseKey(transfer);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
      arrivalKeys.push(key);
    }
    list.push(transfer);
  }

  // Preserve previous visual order for keys still active; append newly arrived releases at the end.
  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const prevKey of previousOrder) {
    if (buckets.has(prevKey) && !seen.has(prevKey)) {
      orderedKeys.push(prevKey);
      seen.add(prevKey);
    }
  }
  for (const key of arrivalKeys) {
    if (!seen.has(key)) {
      orderedKeys.push(key);
      seen.add(key);
    }
  }

  return orderedKeys.map((releaseKey) => {
    const group = buckets.get(releaseKey)!;
    const primary = group[0]!;
    const itemId = normalizePositiveItemId(
      group.find((t) => normalizePositiveItemId(t.itemId) !== null)?.itemId,
    );
    const title =
      (group.find((t) => (t.itemTitle || '').trim().length > 0)?.itemTitle || '').trim() ||
      primary.filename;
    const systemName = primary.systemName || '';
    const hasCoverHint = group.some((t) => Boolean(t.hasCover));
    const coverUrl =
      itemId !== null
        ? `/api/items/${itemId}/asset?kind=cover&lazy=1${hasCoverHint ? '&cv=1' : ''}`
        : null;

    let bytesReceived = 0;
    let bytesPerSec = 0;
    let knownTotalBytes = 0;
    let allHaveTotals = true;
    let totalChunks = 0;
    let resumed = false;

    for (const entry of group) {
      bytesReceived += Math.max(0, entry.bytesReceived || 0);
      bytesPerSec += Math.max(0, entry.bytesPerSec || 0);
      totalChunks += Math.max(1, entry.activeChunks ?? 1);
      if (entry.resumed) resumed = true;
      if (entry.totalBytes !== null && entry.totalBytes > 0) {
        knownTotalBytes += entry.totalBytes;
      } else {
        allHaveTotals = false;
      }
    }

    const totalBytes = allHaveTotals && knownTotalBytes > 0 ? knownTotalBytes : null;
    const pct =
      totalBytes !== null && totalBytes > 0
        ? Math.min(100, Math.round((bytesReceived / totalBytes) * 100))
        : null;

    const statusEntry = group.find((e) => Boolean(e.statusLabel));
    const fileIndex = group.length === 1 ? (primary.fileIndex ?? null) : null;
    const totalFiles = group.reduce<number | null>((acc, e) => {
      if (typeof e.totalFiles === 'number' && e.totalFiles > 0) {
        return acc === null ? e.totalFiles : Math.max(acc, e.totalFiles);
      }
      return acc;
    }, null);

    return {
      releaseKey,
      itemId,
      title,
      systemName,
      hasCoverHint,
      coverUrl,
      workerCount: group.length,
      totalChunks,
      activeFilesCount: group.length,
      primaryFilename: primary.filename,
      fileIndex,
      totalFiles,
      bytesReceived,
      totalBytes,
      bytesPerSec,
      pct,
      resumed,
      statusLabel: statusEntry?.statusLabel ?? null,
      statusDetail: statusEntry?.statusDetail ?? null,
      transfers: group,
    };
  });
}

/**
 * Keeps the focused release steady while active; if the focused release completes and exits,
 * smoothly promotes the next active release that sat behind it in deck order.
 */
export function resolveFocusedReleaseKey(params: {
  cards: readonly ActiveParallelReleaseCard[];
  currentFocusedKey: string | null;
  previousOrder: readonly string[];
}): string | null {
  const { cards, currentFocusedKey, previousOrder } = params;
  if (cards.length === 0) return null;

  const activeSet = new Set(cards.map((c) => c.releaseKey));
  if (currentFocusedKey && activeSet.has(currentFocusedKey)) {
    return currentFocusedKey;
  }

  if (currentFocusedKey && previousOrder.length > 0) {
    const prevIdx = previousOrder.indexOf(currentFocusedKey);
    if (prevIdx >= 0) {
      for (let offset = 1; offset < previousOrder.length; offset++) {
        const candidate = previousOrder[(prevIdx + offset) % previousOrder.length]!;
        if (activeSet.has(candidate)) {
          return candidate;
        }
      }
    }
  }

  return cards[0]!.releaseKey;
}

/**
 * Rotates the ordered release cards circularly so the focused card sits at index 0 (front)
 * and remaining cards fan behind it in natural flip sequence.
 */
export function orderDeckFromFocus(
  cards: readonly ActiveParallelReleaseCard[],
  focusedKey: string | null,
): ActiveParallelReleaseCard[] {
  if (cards.length <= 1 || !focusedKey) {
    return [...cards];
  }
  const focusIdx = cards.findIndex((c) => c.releaseKey === focusedKey);
  if (focusIdx <= 0) {
    return [...cards];
  }
  return [...cards.slice(focusIdx), ...cards.slice(0, focusIdx)];
}

/**
 * Computes GPU-composited fanned deck geometry (percentages relative to container/card)
 * for up to 1 front card + MAX_VISIBLE_FAN_BACK_CARDS peeking cards behind it.
 */
export function computeFannedDeckLayout(totalCards: number): {
  visibleCount: number;
  hiddenOverflowCount: number;
  cardWidthPct: number;
  stepPctOfContainer: number;
  slots: FannedDeckCardSlot[];
} {
  const clampedTotal = Math.max(0, Math.floor(totalCards));
  if (clampedTotal === 0) {
    return {
      visibleCount: 0,
      hiddenOverflowCount: 0,
      cardWidthPct: 100,
      stepPctOfContainer: 0,
      slots: [],
    };
  }
  if (clampedTotal === 1) {
    return {
      visibleCount: 1,
      hiddenOverflowCount: 0,
      cardWidthPct: 100,
      stepPctOfContainer: 0,
      slots: [
        {
          stackIndex: 0,
          isFront: true,
          cardWidthPct: 100,
          translateXPct: 0,
          visibleStripPctOfCard: 100,
          scale: 1,
          opacity: 1,
          zIndex: 10,
        },
      ],
    };
  }

  const visibleBackCount = Math.min(clampedTotal - 1, MAX_VISIBLE_FAN_BACK_CARDS);
  const visibleCount = 1 + visibleBackCount;
  const hiddenOverflowCount = Math.max(0, clampedTotal - visibleCount);

  // Tuned widths so every peeking card displays its boxart thumbnail, title, and live progress cleanly
  const cardWidthPct =
    visibleBackCount === 1 ? 73 : visibleBackCount === 2 ? 65 : 58;
  const stepPctOfContainer = (100 - cardWidthPct) / visibleBackCount;
  const visibleStripPctOfCard = (stepPctOfContainer / cardWidthPct) * 100;

  const slots: FannedDeckCardSlot[] = [];
  for (let i = 0; i < visibleCount; i++) {
    const leftPct = i * stepPctOfContainer;
    const translateXPct = Number(((leftPct / cardWidthPct) * 100).toFixed(3));
    const scale = i === 0 ? 1 : Number(Math.max(0.88, 1 - i * 0.042).toFixed(3));
    const opacity = i === 0 ? 1 : Number(Math.max(0.76, 1 - i * 0.075).toFixed(3));
    slots.push({
      stackIndex: i,
      isFront: i === 0,
      cardWidthPct,
      translateXPct,
      visibleStripPctOfCard: i === 0 ? 100 : Number(visibleStripPctOfCard.toFixed(3)),
      scale,
      opacity,
      zIndex: 30 - i * 5,
    });
  }

  return {
    visibleCount,
    hiddenOverflowCount,
    cardWidthPct,
    stepPctOfContainer,
    slots,
  };
}

export interface ActiveDownloadDrawerNavigation {
  currentIndex: number;
  totalCount: number;
  canPrev: boolean;
  canNext: boolean;
  loading: boolean;
  prevTitle: string | null;
  nextTitle: string | null;
  orderLabel: string;
  onPrev: () => void;
  onNext: () => void;
}

/**
 * Builds GameDetailDrawer Prev/Next navigation across currently downloading catalog releases
 * (wrapping circularly when 2+ releases are active, matching the fanned deck stepper).
 */
export function buildActiveDownloadDrawerNavigation(params: {
  cards: readonly ActiveParallelReleaseCard[];
  activeItemId: number | null;
  loading?: boolean;
  onSelectCard: (card: ActiveParallelReleaseCard) => void;
}): ActiveDownloadDrawerNavigation | null {
  const { cards, activeItemId, loading = false, onSelectCard } = params;
  if (activeItemId === null || !Number.isInteger(activeItemId) || activeItemId <= 0) {
    return null;
  }

  const navigable = cards.filter((c) => c.itemId !== null && c.itemId > 0);
  if (navigable.length === 0) {
    return null;
  }

  const currentIdx = navigable.findIndex((c) => c.itemId === activeItemId);
  if (currentIdx < 0) {
    return null;
  }

  const totalCount = navigable.length;
  const canCycle = totalCount > 1;
  const prevCard = canCycle
    ? navigable[(currentIdx - 1 + totalCount) % totalCount]!
    : null;
  const nextCard = canCycle
    ? navigable[(currentIdx + 1) % totalCount]!
    : null;

  return {
    currentIndex: currentIdx + 1,
    totalCount,
    canPrev: canCycle,
    canNext: canCycle,
    loading,
    prevTitle: prevCard?.title ?? null,
    nextTitle: nextCard?.title ?? null,
    orderLabel: 'Currently Downloading',
    onPrev: () => {
      if (prevCard) onSelectCard(prevCard);
    },
    onNext: () => {
      if (nextCard) onSelectCard(nextCard);
    },
  };
}
