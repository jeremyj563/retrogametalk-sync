import type { SyncRunRecord } from '../types';

export interface ActiveRunLike {
  id?: number | null;
  triggerType?: SyncRunRecord['triggerType'] | null;
  dryRun?: boolean | null;
}

export interface RetryAvailability {
  /** Whether invoking a retry action is currently permitted (excluding transient button-loading state). */
  allowed: boolean;
  /** True when the retry will be appended live into an already-running download or retry run. */
  willAppendToActiveRun: boolean;
  /** Exact user-facing explanation when retries are blocked, or `null` when allowed. */
  blockedReason: string | null;
  /** Short badge/notice context describing the active run if appending or blocked. */
  activeRunLabel: string | null;
}

function formatRunKindLabel(triggerType: SyncRunRecord['triggerType'] | null | undefined, dryRun: boolean): string {
  if (dryRun) {
    return triggerType === 'retry' ? 'Retry dry run' : 'Dry run';
  }
  switch (triggerType) {
    case 'download':
      return 'Download queue';
    case 'retry':
      return 'Retry run';
    case 'scheduled':
      return 'Scheduled sync';
    case 'manual':
      return 'Manual sync';
    default:
      return 'Sync run';
  }
}

/**
 * Computes whether a failed/partial download retry action is enabled, whether it will
 * append live into an active download/retry queue, and the exact reason whenever disabled.
 */
export function evaluateRetryAvailability(params: {
  activeRun: ActiveRunLike | null | undefined;
  hasCompletedLogin: boolean;
  isDryRun?: boolean;
}): RetryAvailability {
  const { activeRun, hasCompletedLogin, isDryRun = false } = params;

  if (!hasCompletedLogin) {
    return {
      allowed: false,
      willAppendToActiveRun: false,
      blockedReason: 'Verify your RetroGameTalk login in System Settings before retrying failed downloads.',
      activeRunLabel: null,
    };
  }

  if (!activeRun) {
    return {
      allowed: true,
      willAppendToActiveRun: false,
      blockedReason: null,
      activeRunLabel: null,
    };
  }

  const runDry = Boolean(activeRun.dryRun);
  const runKind = formatRunKindLabel(activeRun.triggerType, runDry);
  const runIdSuffix = typeof activeRun.id === 'number' && activeRun.id > 0 ? ` #${activeRun.id}` : '';
  const activeRunLabel = `${runKind}${runIdSuffix}`;

  // Dry-run retries always require an idle engine (they do not append into live download/retry queues).
  if (isDryRun) {
    return {
      allowed: false,
      willAppendToActiveRun: false,
      blockedReason: `Dry-run retry is unavailable while ${activeRunLabel} is in progress — wait for it to finish or stop it first.`,
      activeRunLabel,
    };
  }

  // Non-dry-run retries can append live into any active non-dry-run download, retry, manual, or scheduled sync run.
  if (
    !runDry &&
    (activeRun.triggerType === 'download' ||
      activeRun.triggerType === 'retry' ||
      activeRun.triggerType === 'manual' ||
      activeRun.triggerType === 'scheduled')
  ) {
    return {
      allowed: true,
      willAppendToActiveRun: true,
      blockedReason: null,
      activeRunLabel,
    };
  }

  return {
    allowed: false,
    willAppendToActiveRun: false,
    blockedReason: `${activeRunLabel} is currently in progress — wait for it to finish or stop it before retrying failed downloads.`,
    activeRunLabel,
  };
}
