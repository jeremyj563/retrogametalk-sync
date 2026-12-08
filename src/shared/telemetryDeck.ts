import type {
  AdaptiveBurstHistorySample,
  AdaptiveBurstHourlyProfile,
  AdaptiveBurstTelemetry,
  SyncRunRecord,
} from '../types';

export type TelemetrySlideId =
  | 'pacing'
  | 'bandwidth'
  | 'threads'
  | 'outcomes'
  | 'consoles'
  | 'types'
  | 'index'
  | 'health';

export type PacingSubView = 'aimd' | 'percentiles';
export type ThreadsSubView = 'timeline' | 'hourly';

export interface TelemetryDeckPrefs {
  activeSlide: TelemetrySlideId;
  autoCycle: boolean;
  pacingView: PacingSubView;
  threadsView: ThreadsSubView;
}

export const TELEMETRY_SLIDE_ORDER: TelemetrySlideId[] = [
  'pacing',
  'bandwidth',
  'threads',
  'health',
  'outcomes',
  'index',
  'consoles',
  'types',
];

export function isValidTelemetrySlideId(val: unknown): val is TelemetrySlideId {
  return typeof val === 'string' && (TELEMETRY_SLIDE_ORDER as string[]).includes(val);
}

export function migrateTelemetryDeckPrefs(raw: unknown): TelemetryDeckPrefs {
  const fallback: TelemetryDeckPrefs = {
    activeSlide: 'pacing',
    autoCycle: false,
    pacingView: 'aimd',
    threadsView: 'timeline',
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fallback;
  }
  const obj = raw as Record<string, unknown>;
  const autoCycle = typeof obj.autoCycle === 'boolean' ? obj.autoCycle : false;
  const threadsView: ThreadsSubView = obj.threadsView === 'hourly' ? 'hourly' : 'timeline';

  // Gracefully migrate retired standalone 'percentiles' slide into Pacing -> Percentiles sub-view
  if (obj.activeSlide === 'percentiles') {
    return {
      activeSlide: 'pacing',
      autoCycle,
      pacingView: 'percentiles',
      threadsView,
    };
  }

  return {
    activeSlide: isValidTelemetrySlideId(obj.activeSlide) ? obj.activeSlide : 'pacing',
    autoCycle,
    pacingView: obj.pacingView === 'percentiles' ? 'percentiles' : 'aimd',
    threadsView,
  };
}

export interface LocalHourlyBurstSlot {
  localHour: number;
  utcHour: number;
  label: string;
  rangeLabel: string;
  successProbes: number;
  throttleHits: number;
  peakWorkers: number;
  bonusPeak: number;
  hasData: boolean;
  health: 'empty' | 'bonus' | 'mixed' | 'throttled';
  pacingWindowSec: 60 | 90 | 150;
}

/**
 * Converts the persisted UTC 24-hour burst profile into the browser's local 24-hour clock
 * so users can see at a glance which hours of their day RGT grants bonus download slots.
 */
export function buildLocalHourlyBurstProfile(
  hourlyProfile: AdaptiveBurstHourlyProfile | undefined,
  baseWorkers: number,
  timezoneOffsetMinutes: number = new Date().getTimezoneOffset(),
): LocalHourlyBurstSlot[] {
  const safeBase = Math.max(1, Math.round(baseWorkers || 1));
  const offsetHours = Math.round(timezoneOffsetMinutes / 60);
  const profile = hourlyProfile || {};
  const slots: LocalHourlyBurstSlot[] = [];

  for (let localHour = 0; localHour < 24; localHour += 1) {
    const utcHour = (((localHour + offsetHours) % 24) + 24) % 24;
    const bucket = profile[String(utcHour)];
    const successProbes = bucket ? Math.max(0, bucket.successProbes || 0) : 0;
    const throttleHits = bucket ? Math.max(0, bucket.throttleHits || 0) : 0;
    const hasData = successProbes > 0 || throttleHits > 0;
    const peakWorkers = hasData
      ? Math.max(safeBase, Math.round(bucket?.peakWorkers || safeBase))
      : 0;
    const bonusPeak = hasData ? Math.max(0, peakWorkers - safeBase) : 0;

    let health: LocalHourlyBurstSlot['health'] = 'empty';
    if (hasData) {
      if (throttleHits > 0 && successProbes === 0) {
        health = 'throttled';
      } else if (throttleHits > 0 && successProbes > 0) {
        health = 'mixed';
      } else {
        health = 'bonus';
      }
    }

    let pacingWindowSec: 60 | 90 | 150 = 90;
    if (throttleHits >= 3 && throttleHits > successProbes) {
      pacingWindowSec = 150;
    } else if (successProbes >= 3 && throttleHits === 0) {
      pacingWindowSec = 60;
    }

    const hh = String(localHour).padStart(2, '0');
    const nextHh = String((localHour + 1) % 24).padStart(2, '0');
    slots.push({
      localHour,
      utcHour,
      label: hh,
      rangeLabel: `${hh}:00–${nextHh}:00`,
      successProbes,
      throttleHits,
      peakWorkers,
      bonusPeak,
      hasData,
      health,
      pacingWindowSec,
    });
  }

  return slots;
}

export interface ThreadHistorySummary {
  sampleCount: number;
  peakActiveWorkers: number;
  peakTargetWorkers: number;
  peakBonusWorkers: number;
  avgActiveWorkers: number;
  boostedSamples: number;
  boostedPct: number;
  confirmedProbes: number;
  saturations: number;
  throttles: number;
  hourlyPeakWorkers: number;
  hourlyObservedHours: number;
}

export function summarizeThreadHistory(
  history: AdaptiveBurstHistorySample[],
  telemetry: AdaptiveBurstTelemetry | undefined,
): ThreadHistorySummary {
  const hourlyEntries = Object.values(telemetry?.hourlyProfile || {});
  const hourlyObservedHours = hourlyEntries.filter(
    (b) => (b.successProbes || 0) > 0 || (b.throttleHits || 0) > 0,
  ).length;
  const hourlyPeakWorkers = hourlyEntries.reduce(
    (max, b) => Math.max(max, b.peakWorkers || 0),
    0,
  );

  if (history.length === 0) {
    const base = telemetry?.baseWorkers ?? 0;
    const currentTarget = telemetry?.currentTargetWorkers ?? base;
    return {
      sampleCount: 0,
      peakActiveWorkers: 0,
      peakTargetWorkers: Math.max(currentTarget, hourlyPeakWorkers),
      peakBonusWorkers: Math.max(0, Math.max(currentTarget, hourlyPeakWorkers) - base),
      avgActiveWorkers: 0,
      boostedSamples: 0,
      boostedPct: 0,
      confirmedProbes: 0,
      saturations: 0,
      throttles: 0,
      hourlyPeakWorkers,
      hourlyObservedHours,
    };
  }

  let peakActiveWorkers = 0;
  let peakTargetWorkers = 0;
  let peakBonusWorkers = 0;
  let activeSum = 0;
  let boostedSamples = 0;
  let confirmedProbes = 0;
  let saturations = 0;
  let throttles = 0;

  for (const s of history) {
    if (s.activeWorkers > peakActiveWorkers) peakActiveWorkers = s.activeWorkers;
    if (s.targetWorkers > peakTargetWorkers) peakTargetWorkers = s.targetWorkers;
    if (s.bonusWorkers > peakBonusWorkers) peakBonusWorkers = s.bonusWorkers;
    activeSum += s.activeWorkers;
    if (s.bonusWorkers > 0 || s.activeWorkers > s.baseWorkers) {
      boostedSamples += 1;
    }
    if (s.event === 'confirmed') confirmedProbes += 1;
    else if (s.event === 'saturated') saturations += 1;
    else if (s.event === 'throttle') throttles += 1;
  }

  return {
    sampleCount: history.length,
    peakActiveWorkers,
    peakTargetWorkers: Math.max(peakTargetWorkers, hourlyPeakWorkers),
    peakBonusWorkers: Math.max(
      peakBonusWorkers,
      telemetry ? Math.max(0, hourlyPeakWorkers - telemetry.baseWorkers) : 0,
    ),
    avgActiveWorkers: activeSum / history.length,
    boostedSamples,
    boostedPct: Math.round((boostedSamples / history.length) * 100),
    confirmedProbes,
    saturations,
    throttles,
    hourlyPeakWorkers,
    hourlyObservedHours,
  };
}

export interface TelemetryRunPresentation {
  scopeLabel: string;
  isDry: boolean;
  wouldDownloadCount: number;
  alreadyOnDiskCount: number;
  estimatedBytes: number;
  totalBarCount: number;
}

export function describeSyncRunForTelemetry(run: SyncRunRecord): TelemetryRunPresentation {
  const isDry = Boolean(run.dryRun) || run.mode === 'dry_run';
  let scopeLabel: string;
  if (run.triggerType === 'download') {
    scopeLabel = 'queue';
  } else if (run.triggerType === 'retry') {
    scopeLabel = 'retry';
  } else if (run.triggerType === 'scheduled') {
    scopeLabel = run.mode === 'full' ? 'sched full' : 'sched sync';
  } else if (run.mode === 'dry_run') {
    scopeLabel = 'incremental';
  } else {
    scopeLabel = run.mode;
  }

  const wouldDownloadCount = isDry
    ? typeof run.summary?.wouldDownloadCount === 'number'
      ? Math.max(0, run.summary.wouldDownloadCount)
      : Math.max(0, run.newFound - run.skippedCount - run.failedCount)
    : 0;
  const alreadyOnDiskCount = isDry
    ? typeof run.summary?.alreadyOnDiskCount === 'number'
      ? Math.max(0, run.summary.alreadyOnDiskCount)
      : Math.max(0, run.skippedCount)
    : Math.max(0, run.skippedCount);
  const estimatedBytes = isDry
    ? Math.max(0, run.summary?.estimatedDownloadBytes ?? 0)
    : Math.max(0, run.bytesDownloaded);

  const totalBarCount = isDry
    ? Math.max(wouldDownloadCount + alreadyOnDiskCount + run.failedCount, run.newFound || 0)
    : Math.max(run.downloadedCount + run.skippedCount + run.failedCount, run.newFound || 0);

  return {
    scopeLabel,
    isDry,
    wouldDownloadCount,
    alreadyOnDiskCount,
    estimatedBytes,
    totalBarCount,
  };
}
