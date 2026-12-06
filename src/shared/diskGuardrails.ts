export const DEFAULT_MIN_FREE_DISK_GB = 2;
export const MAX_MIN_FREE_DISK_GB = 10_000;
export const GIB_BYTES = 1024 * 1024 * 1024;

export function normalizeMinFreeDiskGb(
  raw: unknown,
  fallback: number = DEFAULT_MIN_FREE_DISK_GB,
): number {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const parsed = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  const clamped = Math.min(MAX_MIN_FREE_DISK_GB, Math.max(0, parsed));
  return Math.round(clamped * 10) / 10;
}

export function minFreeDiskGbToBytes(gb: number): number {
  const normalized = normalizeMinFreeDiskGb(gb, 0);
  return Math.max(0, Math.round(normalized * GIB_BYTES));
}

export function formatReserveGbLabel(gb: number): string {
  const normalized = normalizeMinFreeDiskGb(gb, 0);
  if (normalized <= 0) return '0 GB';
  return Number.isInteger(normalized) ? `${normalized} GB` : `${normalized.toFixed(1)} GB`;
}

function formatByteSizeCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const precision = idx === 0 ? 0 : value >= 100 ? 0 : 1;
  return `${value.toFixed(precision)} ${units[idx]}`;
}

export interface DiskSpaceEvaluation {
  checked: boolean;
  diskFreeBytes: number | null;
  reserveGb: number;
  reserveBytes: number;
  usableBytes: number | null;
  estimatedBytes: number;
  shortfallBytes: number;
  belowReserveNow: boolean;
  exceedsUsable: boolean;
  warningMessage: string | null;
}

export function evaluateDiskSpaceGuardrail(input: {
  diskFreeBytes: number | null | undefined;
  estimatedBytes?: number | null;
  minFreeDiskGb?: number | null;
}): DiskSpaceEvaluation {
  const reserveGb = normalizeMinFreeDiskGb(input.minFreeDiskGb, DEFAULT_MIN_FREE_DISK_GB);
  const reserveBytes = minFreeDiskGbToBytes(reserveGb);
  const estimatedBytes =
    typeof input.estimatedBytes === 'number' && Number.isFinite(input.estimatedBytes) && input.estimatedBytes > 0
      ? Math.round(input.estimatedBytes)
      : 0;
  const diskFreeBytes =
    typeof input.diskFreeBytes === 'number' && Number.isFinite(input.diskFreeBytes) && input.diskFreeBytes >= 0
      ? Math.round(input.diskFreeBytes)
      : null;

  if (diskFreeBytes === null) {
    return {
      checked: false,
      diskFreeBytes: null,
      reserveGb,
      reserveBytes,
      usableBytes: null,
      estimatedBytes,
      shortfallBytes: 0,
      belowReserveNow: false,
      exceedsUsable: false,
      warningMessage: null,
    };
  }

  const usableBytes = Math.max(0, diskFreeBytes - reserveBytes);
  const belowReserveNow = reserveBytes > 0 && diskFreeBytes < reserveBytes;
  const exceedsEstimated = estimatedBytes > 0 && estimatedBytes > usableBytes;
  const exceedsUsable = belowReserveNow || exceedsEstimated;
  const shortfallBytes = belowReserveNow
    ? Math.max(reserveBytes - diskFreeBytes, estimatedBytes)
    : exceedsEstimated
      ? estimatedBytes - usableBytes
      : 0;

  let warningMessage: string | null = null;
  if (belowReserveNow) {
    const reserveText = formatReserveGbLabel(reserveGb);
    warningMessage =
      estimatedBytes > 0
        ? `Estimated download (~${formatByteSizeCompact(estimatedBytes)}) exceeds available disk space (${formatByteSizeCompact(diskFreeBytes)} free on volume; below ${reserveText} safety reserve).`
        : `Free disk space (${formatByteSizeCompact(diskFreeBytes)}) is below the ${reserveText} safety reserve.`;
  } else if (exceedsEstimated) {
    const reserveSuffix = reserveBytes > 0 ? ` after ${formatReserveGbLabel(reserveGb)} safety reserve` : '';
    warningMessage = `Estimated download (~${formatByteSizeCompact(estimatedBytes)}) exceeds available disk space (${formatByteSizeCompact(usableBytes)} free${reserveSuffix}).`;
  }

  return {
    checked: true,
    diskFreeBytes,
    reserveGb,
    reserveBytes,
    usableBytes,
    estimatedBytes,
    shortfallBytes,
    belowReserveNow,
    exceedsUsable,
    warningMessage,
  };
}

export class DiskSpaceGuardrailError extends Error {
  readonly evaluation: DiskSpaceEvaluation;

  constructor(evaluation: DiskSpaceEvaluation, message?: string) {
    super(message || evaluation.warningMessage || 'Insufficient free disk space to safely continue downloads.');
    this.name = 'DiskSpaceGuardrailError';
    this.evaluation = evaluation;
  }
}

export interface QueuedReleaseByteEntry {
  itemId: number;
  remainingBytes: number;
  sized: boolean;
}

export interface ActiveTransferByteSnapshot {
  itemId: number | null;
  bytesReceived: number;
  totalBytes: number | null;
}

export interface AdjustedQueueBytesSummary {
  queuedEstimatedBytes: number;
  queuedSizedItems: number;
  queuedUnsizedItems: number;
}

/**
 * Adjusts static SQLite queued-release byte estimates using live in-flight transfer progress
 * so bytes already streamed to `.part` files aren't double-counted and previously unsized
 * active releases contribute their newly discovered `Content-Length` immediately.
 */
export function adjustQueuedBytesForActiveTransfers(
  entries: readonly QueuedReleaseByteEntry[],
  activeTransfers: readonly ActiveTransferByteSnapshot[] = [],
): AdjustedQueueBytesSummary {
  const liveByItemId = new Map<number, { received: number; total: number; hasKnownTotal: boolean }>();
  for (const transfer of activeTransfers) {
    if (typeof transfer.itemId !== 'number' || !Number.isFinite(transfer.itemId)) continue;
    const received =
      typeof transfer.bytesReceived === 'number' && Number.isFinite(transfer.bytesReceived) && transfer.bytesReceived > 0
        ? Math.round(transfer.bytesReceived)
        : 0;
    const total =
      typeof transfer.totalBytes === 'number' && Number.isFinite(transfer.totalBytes) && transfer.totalBytes > 0
        ? Math.round(transfer.totalBytes)
        : 0;
    const prev = liveByItemId.get(transfer.itemId);
    if (prev) {
      prev.received += received;
      prev.total += total;
      prev.hasKnownTotal = prev.hasKnownTotal || total > 0;
    } else {
      liveByItemId.set(transfer.itemId, {
        received,
        total,
        hasKnownTotal: total > 0,
      });
    }
  }

  let queuedEstimatedBytes = 0;
  let queuedSizedItems = 0;
  let queuedUnsizedItems = 0;

  for (const entry of entries) {
    const baseBytes =
      typeof entry.remainingBytes === 'number' && Number.isFinite(entry.remainingBytes) && entry.remainingBytes > 0
        ? Math.round(entry.remainingBytes)
        : 0;
    const live = liveByItemId.get(entry.itemId);

    if (live) {
      if (baseBytes > 0) {
        const effectiveTotal = live.hasKnownTotal ? Math.max(baseBytes, live.total) : baseBytes;
        const remaining = Math.max(0, effectiveTotal - live.received);
        queuedEstimatedBytes += remaining;
        queuedSizedItems += 1;
      } else if (live.hasKnownTotal) {
        queuedEstimatedBytes += Math.max(0, live.total - live.received);
        queuedSizedItems += 1;
      } else {
        queuedUnsizedItems += 1;
      }
      continue;
    }

    if (entry.sized && baseBytes > 0) {
      queuedEstimatedBytes += baseBytes;
      queuedSizedItems += 1;
    } else if (baseBytes > 0) {
      queuedEstimatedBytes += baseBytes;
      queuedSizedItems += 1;
    } else {
      queuedUnsizedItems += 1;
    }
  }

  return {
    queuedEstimatedBytes,
    queuedSizedItems,
    queuedUnsizedItems,
  };
}

export type QueueDiskSeverity = 'ok' | 'tight' | 'exceeds';

export interface QueueDiskProjection {
  hasQueue: boolean;
  hasEstimate: boolean;
  queuedItems: number;
  queuedSizedItems: number;
  queuedUnsizedItems: number;
  queuedRemainingBytes: number;
  projectedArchiveBytes: number;
  usedVolumeBytes: number | null;
  projectedVolumeUsedBytes: number | null;
  projectedFreeBytes: number | null;
  projectedVolumePct: number | null;
  currentVolumePermille: number | null;
  queuedVolumePermille: number | null;
  shortfallBytes: number;
  severity: QueueDiskSeverity;
  guardrail: DiskSpaceEvaluation;
}

/**
 * Projects future archive footprint and remaining volume capacity after completing
 * all currently queued/downloading releases, incorporating the configured safety reserve.
 */
export function projectQueueDiskUsage(input: {
  totalBytesOnDisk: number;
  diskFreeBytes: number | null | undefined;
  diskTotalBytes: number | null | undefined;
  queuedItems: number;
  queuedEstimatedBytes?: number | null;
  queuedSizedItems?: number | null;
  queuedUnsizedItems?: number | null;
  minFreeDiskGb?: number | null;
}): QueueDiskProjection {
  const totalBytesOnDisk =
    typeof input.totalBytesOnDisk === 'number' && Number.isFinite(input.totalBytesOnDisk) && input.totalBytesOnDisk > 0
      ? Math.round(input.totalBytesOnDisk)
      : 0;
  const queuedItems =
    typeof input.queuedItems === 'number' && Number.isFinite(input.queuedItems) && input.queuedItems > 0
      ? Math.round(input.queuedItems)
      : 0;
  const queuedRemainingBytes =
    queuedItems > 0 &&
    typeof input.queuedEstimatedBytes === 'number' &&
    Number.isFinite(input.queuedEstimatedBytes) &&
    input.queuedEstimatedBytes > 0
      ? Math.round(input.queuedEstimatedBytes)
      : 0;
  const queuedSizedItems =
    typeof input.queuedSizedItems === 'number' && Number.isFinite(input.queuedSizedItems) && input.queuedSizedItems > 0
      ? Math.min(queuedItems, Math.round(input.queuedSizedItems))
      : queuedRemainingBytes > 0
        ? queuedItems
        : 0;
  const queuedUnsizedItems =
    typeof input.queuedUnsizedItems === 'number' &&
    Number.isFinite(input.queuedUnsizedItems) &&
    input.queuedUnsizedItems >= 0
      ? Math.min(queuedItems, Math.round(input.queuedUnsizedItems))
      : Math.max(0, queuedItems - queuedSizedItems);

  const diskFreeBytes =
    typeof input.diskFreeBytes === 'number' && Number.isFinite(input.diskFreeBytes) && input.diskFreeBytes >= 0
      ? Math.round(input.diskFreeBytes)
      : null;
  const diskTotalBytes =
    typeof input.diskTotalBytes === 'number' && Number.isFinite(input.diskTotalBytes) && input.diskTotalBytes > 0
      ? Math.round(input.diskTotalBytes)
      : null;

  const guardrail = evaluateDiskSpaceGuardrail({
    diskFreeBytes,
    estimatedBytes: queuedRemainingBytes,
    minFreeDiskGb: input.minFreeDiskGb,
  });

  const projectedArchiveBytes = totalBytesOnDisk + queuedRemainingBytes;
  const usedVolumeBytes =
    diskTotalBytes !== null && diskFreeBytes !== null
      ? Math.max(totalBytesOnDisk, Math.max(0, diskTotalBytes - diskFreeBytes))
      : null;
  const projectedVolumeUsedBytes =
    usedVolumeBytes !== null ? usedVolumeBytes + queuedRemainingBytes : null;
  const projectedFreeBytes =
    diskFreeBytes !== null ? diskFreeBytes - queuedRemainingBytes : null;
  const projectedVolumePct =
    diskTotalBytes !== null && projectedVolumeUsedBytes !== null
      ? (projectedVolumeUsedBytes / diskTotalBytes) * 100
      : null;

  const currentVolumePermille =
    diskTotalBytes !== null && usedVolumeBytes !== null
      ? Math.min(1000, Math.max(0, Math.round((usedVolumeBytes / diskTotalBytes) * 1000)))
      : null;
  const queuedVolumePermille =
    diskTotalBytes !== null && currentVolumePermille !== null && queuedRemainingBytes > 0
      ? Math.min(
          1000 - currentVolumePermille,
          Math.max(10, Math.round((queuedRemainingBytes / diskTotalBytes) * 1000)),
        )
      : 0;

  const shortfallBytes =
    diskFreeBytes !== null && queuedRemainingBytes > diskFreeBytes
      ? queuedRemainingBytes - diskFreeBytes
      : 0;

  let severity: QueueDiskSeverity = 'ok';
  if (shortfallBytes > 0 || guardrail.belowReserveNow) {
    severity = 'exceeds';
  } else if (
    guardrail.exceedsUsable ||
    (projectedVolumePct !== null && queuedRemainingBytes > 0 && projectedVolumePct >= 90)
  ) {
    severity = 'tight';
  }

  return {
    hasQueue: queuedItems > 0,
    hasEstimate: queuedItems > 0 && queuedRemainingBytes > 0,
    queuedItems,
    queuedSizedItems,
    queuedUnsizedItems,
    queuedRemainingBytes,
    projectedArchiveBytes,
    usedVolumeBytes,
    projectedVolumeUsedBytes,
    projectedFreeBytes,
    projectedVolumePct,
    currentVolumePermille,
    queuedVolumePermille: currentVolumePermille !== null ? queuedVolumePermille : null,
    shortfallBytes,
    severity,
    guardrail,
  };
}

