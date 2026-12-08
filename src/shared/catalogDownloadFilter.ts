import type { CatalogDownloadedFilter } from '../types';

export const GRANULAR_STATUS_VALUES = new Set([
  'ready_to_queue',
  'needs_retry',
  'partial',
  'failed',
  'queued',
  'downloading',
]);

export function sanitizeStoredDownloadedFilter(raw: unknown): CatalogDownloadedFilter {
  if (raw === 'only' || raw === 'exclude') return raw;
  return 'all';
}

export function toggleCatalogDownloadedFilter(
  current: CatalogDownloadedFilter,
  target: 'only' | 'exclude',
): CatalogDownloadedFilter {
  return current === target ? 'all' : target;
}

export function migrateLegacyCatalogDownloadPrefs(
  rawStatuses: readonly string[],
  rawDownloadedFilter: unknown,
): {
  downloadedFilter: CatalogDownloadedFilter;
  statuses: string[];
} {
  if (rawDownloadedFilter === 'only' || rawDownloadedFilter === 'exclude' || rawDownloadedFilter === 'all') {
    return {
      downloadedFilter: rawDownloadedFilter,
      statuses: rawStatuses.filter((st) => GRANULAR_STATUS_VALUES.has(st)),
    };
  }

  // Migrate 1.5.2/1.5.3 status-array presets stored in localStorage
  if (rawStatuses.length === 1 && rawStatuses[0] === 'downloaded') {
    return { downloadedFilter: 'only', statuses: [] };
  }

  const hasNotDownloadedPreset =
    !rawStatuses.includes('downloaded') &&
    rawStatuses.includes('available') &&
    (rawStatuses.includes('needs_retry') ||
      (rawStatuses.includes('partial') && rawStatuses.includes('failed'))) &&
    rawStatuses.includes('queued') &&
    rawStatuses.includes('downloading');

  if (hasNotDownloadedPreset) {
    return { downloadedFilter: 'exclude', statuses: [] };
  }

  if (rawStatuses.includes('available') && !rawStatuses.includes('downloaded')) {
    return {
      downloadedFilter: 'exclude',
      statuses: rawStatuses.filter((st) => GRANULAR_STATUS_VALUES.has(st)),
    };
  }

  return {
    downloadedFilter: 'all',
    statuses: rawStatuses.filter((st) => GRANULAR_STATUS_VALUES.has(st)),
  };
}

/**
 * Computes the effective temporary status & downloaded query filters when previewing
 * the exact "ready to queue" subset inside the Download Filtered confirmation bar,
 * without mutating the user's saved Catalog filter state.
 */
export function resolveReadyToQueuePreviewFilters(
  statuses: readonly string[],
  downloadedFilter: CatalogDownloadedFilter,
  options: { includePausedQueued?: boolean; syncRulesOnly?: boolean } = {},
): {
  statuses: string[];
  downloadedFilter: CatalogDownloadedFilter;
} {
  if (statuses.length > 0) {
    const queueableExplicit = statuses.filter((st) => {
      if (st === 'ready_to_queue' || st === 'needs_retry' || st === 'partial' || st === 'failed') {
        return true;
      }
      if (st === 'queued' && options.includePausedQueued) {
        return true;
      }
      return false;
    });
    if (queueableExplicit.length > 0) {
      return {
        statuses: queueableExplicit,
        downloadedFilter: downloadedFilter === 'only' ? 'all' : downloadedFilter,
      };
    }
  }

  return {
    statuses: ['ready_to_queue'],
    downloadedFilter:
      downloadedFilter === 'only' && !options.syncRulesOnly ? 'all' : downloadedFilter,
  };
}

/**
 * When a user manually filters Status strictly to `ready_to_queue` and then queues
 * all matching releases via Download Filtered, clear `ready_to_queue` automatically
 * so they return to their filtered catalog instead of staring at a 0-item empty list.
 */
export function shouldClearReadyToQueueStatusAfterQueueAll(
  statuses: readonly string[],
  queuedCount: number,
): boolean {
  return queuedCount > 0 && statuses.length === 1 && statuses[0] === 'ready_to_queue';
}

