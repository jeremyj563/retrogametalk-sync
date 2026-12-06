import type { ActiveTransferState, ReleaseFileRecord } from '../types';
import { formatBytes } from './format';

export type TransferProgressMode = 'idle' | 'preparing' | 'determinate' | 'indeterminate';

export interface OverallItemProgress {
  show: boolean;
  completedFiles: number;
  totalFiles: number;
  percent: number;
}

export interface ResolvedTransferProgress {
  active: boolean;
  mode: TransferProgressMode;
  percent: number | null;
  bytesReceived: number;
  totalBytes: number | null;
  bytesPerSec: number;
  bytesLabel: string;
  speedLabel: string;
  filename: string;
  fileSequenceLabel: string | null;
  overall: OverallItemProgress;
  /** Individual live file progress entries when 2+ files of the same release download concurrently. */
  parallelFiles?: ResolvedTransferProgress[];
}

const DEFAULT_OVERALL: OverallItemProgress = {
  show: false,
  completedFiles: 0,
  totalFiles: 1,
  percent: 0,
};

const IDLE_PROGRESS: ResolvedTransferProgress = {
  active: false,
  mode: 'idle',
  percent: null,
  bytesReceived: 0,
  totalBytes: null,
  bytesPerSec: 0,
  bytesLabel: '',
  speedLabel: '',
  filename: '',
  fileSequenceLabel: null,
  overall: DEFAULT_OVERALL,
};

/**
 * Normalizes singular `activeTransfer` + optional `activeTransfers` list into the
 * full deduplicated set of active transfers belonging to `itemId`.
 */
export function collectItemActiveTransfers(
  itemId: number,
  activeTransfer: ActiveTransferState | null,
  activeTransfers?: readonly ActiveTransferState[] | null,
): ActiveTransferState[] {
  const source: ActiveTransferState[] =
    activeTransfers && activeTransfers.length > 0
      ? [...activeTransfers]
      : activeTransfer?.parallelTransfers && activeTransfer.parallelTransfers.length > 0
        ? [...activeTransfer.parallelTransfers]
        : activeTransfer
          ? [activeTransfer]
          : [];

  if (source.length === 0) {
    return [];
  }

  const matched: ActiveTransferState[] = [];
  const seenKeys = new Set<string>();
  for (const entry of source) {
    if (!entry || entry.itemId !== itemId) continue;
    const key =
      entry.fileId != null ? `id:${entry.fileId}` : `name:${(entry.filename || '').toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    matched.push(entry);
  }
  return matched;
}

function resolveOverallProgress(
  matchingTransfers: readonly ActiveTransferState[],
  itemFiles?: readonly Pick<ReleaseFileRecord, 'id' | 'status'>[],
): OverallItemProgress {
  const dbTotal = itemFiles?.length ?? 0;
  let maxTransferTotalFiles = 0;
  let maxTransferCompletedFiles: number | null = null;
  const activeFileIds = new Set<number>();

  for (const t of matchingTransfers) {
    if (typeof t.totalFiles === 'number' && t.totalFiles > maxTransferTotalFiles) {
      maxTransferTotalFiles = t.totalFiles;
    }
    if (typeof t.completedFiles === 'number') {
      maxTransferCompletedFiles =
        maxTransferCompletedFiles === null
          ? t.completedFiles
          : Math.max(maxTransferCompletedFiles, t.completedFiles);
    }
    if (t.fileId != null) {
      activeFileIds.add(t.fileId);
    }
  }

  const totalFiles = Math.max(maxTransferTotalFiles, dbTotal, matchingTransfers.length, 1);

  if (totalFiles <= 1) {
    return DEFAULT_OVERALL;
  }

  const dbCompleted = itemFiles
    ? itemFiles.filter(
        (f) =>
          !activeFileIds.has(f.id) &&
          (f.status === 'downloaded' || f.status === 'skipped'),
      ).length
    : 0;

  const rawCompleted =
    maxTransferCompletedFiles !== null
      ? Math.max(maxTransferCompletedFiles, dbCompleted)
      : dbCompleted;
  // Never exceed totalFiles - active matching count when multiple files are actively transferring
  const completedFiles = Math.min(
    Math.max(0, totalFiles - matchingTransfers.length),
    Math.max(0, rawCompleted),
  );

  let activeFractionSum = 0;
  for (const t of matchingTransfers) {
    const received = Math.max(0, t.bytesReceived || 0);
    const total = t.totalBytes !== null && t.totalBytes > 0 ? t.totalBytes : null;
    if (total !== null) {
      activeFractionSum += Math.min(1, Math.max(0, received / total));
    }
  }

  const percent = Math.min(
    100,
    Math.round(((completedFiles + activeFractionSum) / totalFiles) * 100),
  );

  return {
    show: true,
    completedFiles,
    totalFiles,
    percent,
  };
}

function buildSingleActiveProgress(
  transfer: ActiveTransferState,
  fallbackFilename?: string,
  itemFiles?: readonly Pick<ReleaseFileRecord, 'id' | 'status'>[],
  includeOverall = true,
): ResolvedTransferProgress {
  const bytesReceived = Math.max(0, transfer.bytesReceived || 0);
  const totalBytes =
    transfer.totalBytes !== null && transfer.totalBytes > 0 ? transfer.totalBytes : null;
  const bytesPerSec = Math.max(0, transfer.bytesPerSec || 0);
  const filename = transfer.filename || fallbackFilename || '';
  const totalFilesCount = Math.max(transfer.totalFiles ?? 0, itemFiles?.length ?? 0);
  const fileSequenceLabel =
    totalFilesCount > 1 && transfer.fileIndex
      ? `File ${transfer.fileIndex}/${totalFilesCount}`
      : null;
  const overall = includeOverall ? resolveOverallProgress([transfer], itemFiles) : DEFAULT_OVERALL;

  if (totalBytes !== null) {
    const percent = Math.min(100, Math.round((bytesReceived / totalBytes) * 100));
    return {
      active: true,
      mode: 'determinate',
      percent,
      bytesReceived,
      totalBytes,
      bytesPerSec,
      bytesLabel: `${formatBytes(bytesReceived)} / ${formatBytes(totalBytes)}`,
      speedLabel: bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : 'Starting…',
      filename,
      fileSequenceLabel,
      overall,
    };
  }

  if (bytesReceived > 0 || bytesPerSec > 0) {
    return {
      active: true,
      mode: 'indeterminate',
      percent: null,
      bytesReceived,
      totalBytes: null,
      bytesPerSec,
      bytesLabel: formatBytes(bytesReceived),
      speedLabel: bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : '',
      filename,
      fileSequenceLabel,
      overall,
    };
  }

  return {
    active: true,
    mode: 'preparing',
    percent: null,
    bytesReceived: 0,
    totalBytes: null,
    bytesPerSec: 0,
    bytesLabel: transfer.statusLabel || 'Connecting to mirror…',
    speedLabel: '',
    filename,
    fileSequenceLabel,
    overall,
  };
}

function buildMultiActiveProgress(
  matchingTransfers: readonly ActiveTransferState[],
  itemFiles?: readonly Pick<ReleaseFileRecord, 'id' | 'status'>[],
): ResolvedTransferProgress {
  const parallelFiles = matchingTransfers.map((t) =>
    buildSingleActiveProgress(t, t.filename, itemFiles, false),
  );
  const overall = resolveOverallProgress(matchingTransfers, itemFiles);

  let bytesReceived = 0;
  let totalBytesSum = 0;
  let allHaveTotal = true;
  let bytesPerSec = 0;

  for (const pf of parallelFiles) {
    bytesReceived += pf.bytesReceived;
    bytesPerSec += pf.bytesPerSec;
    if (pf.totalBytes !== null && pf.totalBytes > 0) {
      totalBytesSum += pf.totalBytes;
    } else {
      allHaveTotal = false;
    }
  }

  const totalBytes = allHaveTotal && totalBytesSum > 0 ? totalBytesSum : null;
  const filename = `${matchingTransfers.length} files downloading in parallel`;

  if (totalBytes !== null) {
    const percent = Math.min(100, Math.round((bytesReceived / totalBytes) * 100));
    return {
      active: true,
      mode: 'determinate',
      percent,
      bytesReceived,
      totalBytes,
      bytesPerSec,
      bytesLabel: `${formatBytes(bytesReceived)} / ${formatBytes(totalBytes)}`,
      speedLabel: bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : 'Starting…',
      filename,
      fileSequenceLabel: `${matchingTransfers.length} active`,
      overall,
      parallelFiles,
    };
  }

  if (bytesReceived > 0 || bytesPerSec > 0) {
    return {
      active: true,
      mode: 'indeterminate',
      percent: null,
      bytesReceived,
      totalBytes: null,
      bytesPerSec,
      bytesLabel: formatBytes(bytesReceived),
      speedLabel: bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : '',
      filename,
      fileSequenceLabel: `${matchingTransfers.length} active`,
      overall,
      parallelFiles,
    };
  }

  return {
    active: true,
    mode: 'preparing',
    percent: null,
    bytesReceived: 0,
    totalBytes: null,
    bytesPerSec: 0,
    bytesLabel: 'Connecting to mirror…',
    speedLabel: '',
    filename,
    fileSequenceLabel: `${matchingTransfers.length} active`,
    overall,
    parallelFiles,
  };
}

function buildPreparingProgress(
  filename = '',
  itemFiles?: readonly Pick<ReleaseFileRecord, 'id' | 'status'>[],
): ResolvedTransferProgress {
  return {
    active: true,
    mode: 'preparing',
    percent: null,
    bytesReceived: 0,
    totalBytes: null,
    bytesPerSec: 0,
    bytesLabel: 'Preparing transfer…',
    speedLabel: '',
    filename,
    fileSequenceLabel: null,
    overall: resolveOverallProgress([], itemFiles),
  };
}

export function resolveItemTransferProgress(
  itemStatus: string,
  itemId: number,
  activeTransfer: ActiveTransferState | null,
  itemFiles?: readonly Pick<ReleaseFileRecord, 'id' | 'status'>[],
  activeTransfers?: readonly ActiveTransferState[] | null,
): ResolvedTransferProgress {
  const matching = collectItemActiveTransfers(itemId, activeTransfer, activeTransfers);
  if (matching.length > 1) {
    return buildMultiActiveProgress(matching, itemFiles);
  }
  if (matching.length === 1) {
    return buildSingleActiveProgress(matching[0]!, undefined, itemFiles, true);
  }
  if (itemStatus === 'downloading') {
    return buildPreparingProgress('', itemFiles);
  }
  return IDLE_PROGRESS;
}

export function resolveFileTransferProgress(
  file: Pick<ReleaseFileRecord, 'id' | 'filename' | 'status'>,
  itemId: number,
  activeTransfer: ActiveTransferState | null,
  activeTransfers?: readonly ActiveTransferState[] | null,
): ResolvedTransferProgress {
  const matching = collectItemActiveTransfers(itemId, activeTransfer, activeTransfers);
  const matchedFile = matching.find((t) =>
    t.fileId != null ? t.fileId === file.id : t.filename === file.filename,
  );

  if (matchedFile) {
    return buildSingleActiveProgress(matchedFile, file.filename, undefined, false);
  }
  if (file.status === 'downloading') {
    return buildPreparingProgress(file.filename);
  }
  return IDLE_PROGRESS;
}
