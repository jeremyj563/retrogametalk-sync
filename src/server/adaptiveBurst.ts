export type AdaptiveBurstPhase = 'disabled' | 'steady' | 'probing' | 'saturated' | 'cooldown';

export type AdaptiveBurstHistoryEvent =
  | 'probe'
  | 'confirmed'
  | 'saturated'
  | 'throttle'
  | 'error'
  | 'reset';

export interface AdaptiveBurstHistorySample {
  timestamp: string;
  activeWorkers: number;
  targetWorkers: number;
  baseWorkers: number;
  bonusWorkers: number;
  maxBurstWorkers: number;
  effectiveChunks: number;
  bytesPerSec: number;
  phase: AdaptiveBurstPhase;
  event?: AdaptiveBurstHistoryEvent | null;
}

export interface AdaptiveBurstHourlyBucket {
  successProbes: number;
  throttleHits: number;
  peakWorkers: number;
}

export type AdaptiveBurstHourlyProfile = Record<string, AdaptiveBurstHourlyBucket>;

export interface AdaptiveBurstTelemetry {
  enabled: boolean;
  baseWorkers: number;
  maxBurstWorkers: number;
  currentTargetWorkers: number;
  bonusWorkers: number;
  effectiveChunks: number;
  streamBudget: number;
  phase: AdaptiveBurstPhase;
  cooldownRemainingMs: number;
  probeElapsedMs: number | null;
  probeTargetMs: number | null;
  lastDecisionReason: string | null;
  throttledHosts: string[];
  history: AdaptiveBurstHistorySample[];
  hourlyProfile: AdaptiveBurstHourlyProfile;
}

export interface AdaptiveBurstConfigInput {
  enabled: boolean;
  baseWorkers: number;
  maxBurstWorkers: number;
  configuredChunks: number;
}

export interface AdaptiveBurstOptions {
  now?: () => number;
  random?: () => number;
  stabilityWindowMs?: number;
  quietHourStabilityWindowMs?: number;
  busyHourStabilityWindowMs?: number;
  probeEvaluationMs?: number;
  movingAverageWindowMs?: number;
  minThroughputGainRatio?: number;
  smallFileAvgBytesThreshold?: number;
  saturationCooldownMs?: number;
  throttleCooldownStepsMs?: readonly number[];
  throttleBurstCoalesceMs?: number;
  backoffResetCleanMs?: number;
  hostCooldownMs?: number;
  historySampleIntervalMs?: number;
  historyMaxSamples?: number;
  historyPersistIntervalMs?: number;
  onTargetChange?: (prevTarget: number, nextTarget: number, reason: string) => void;
  onLog?: (level: 'info' | 'warn' | 'debug', message: string, detail?: string) => void;
  onProfileChange?: (profile: AdaptiveBurstHourlyProfile) => void;
  onHistoryChange?: (history: AdaptiveBurstHistorySample[]) => void;
}

interface ThroughputSample {
  atMs: number;
  bps: number;
  activeWorkers: number;
}

interface CompletionSample {
  atMs: number;
  bytes: number;
  durationMs: number;
}

interface HostThrottleEntry {
  hits: number;
  cooldownUntilMs: number;
}

const DEFAULT_THROTTLE_COOLDOWN_STEPS_MS: readonly number[] = [
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  60 * 60_000,
];

function formatSpeedMb(bps: number): string {
  const mbps = bps / (1024 * 1024);
  return mbps >= 10 ? `${mbps.toFixed(1)} MB/s` : `${mbps.toFixed(2)} MB/s`;
}

function formatDurationShort(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.round(secs / 60);
  return `${mins}m`;
}

export function sanitizeAdaptiveBurstHourlyProfile(raw: unknown): AdaptiveBurstHourlyProfile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const clean: AdaptiveBurstHourlyProfile = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const hour = Number(key);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const successProbes = Math.max(0, Math.min(10_000, Math.round(Number(obj.successProbes || 0) || 0)));
    const throttleHits = Math.max(0, Math.min(10_000, Math.round(Number(obj.throttleHits || 0) || 0)));
    const peakWorkers = Math.max(1, Math.min(8, Math.round(Number(obj.peakWorkers || 1) || 1)));
    clean[String(hour)] = { successProbes, throttleHits, peakWorkers };
  }
  return clean;
}

const VALID_BURST_PHASES = new Set<AdaptiveBurstPhase>([
  'disabled',
  'steady',
  'probing',
  'saturated',
  'cooldown',
]);

const VALID_BURST_EVENTS = new Set<AdaptiveBurstHistoryEvent>([
  'probe',
  'confirmed',
  'saturated',
  'throttle',
  'error',
  'reset',
]);

export function sanitizeAdaptiveBurstHistory(
  raw: unknown,
  maxSamples = 240,
): AdaptiveBurstHistorySample[] {
  if (!Array.isArray(raw)) return [];
  const cap = Math.max(10, Math.min(1000, Math.round(maxSamples || 240)));
  const clean: AdaptiveBurstHistorySample[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    if (typeof obj.timestamp !== 'string' || !Number.isFinite(Date.parse(obj.timestamp))) continue;
    const baseWorkers = Math.max(1, Math.min(4, Math.round(Number(obj.baseWorkers) || 1)));
    const maxBurstWorkers = Math.max(
      baseWorkers,
      Math.min(8, Math.round(Number(obj.maxBurstWorkers) || baseWorkers)),
    );
    const targetWorkers = Math.max(
      baseWorkers,
      Math.min(8, Math.round(Number(obj.targetWorkers) || baseWorkers)),
    );
    const activeWorkers = Math.max(0, Math.min(16, Math.round(Number(obj.activeWorkers) || 0)));
    const bonusWorkers = Math.max(0, Math.min(8, targetWorkers - baseWorkers));
    const effectiveChunks = Math.max(1, Math.min(4, Math.round(Number(obj.effectiveChunks) || 1)));
    const bytesPerSec = Math.max(0, Math.round(Number(obj.bytesPerSec) || 0));
    const phaseRaw = typeof obj.phase === 'string' ? (obj.phase as AdaptiveBurstPhase) : 'steady';
    const phase: AdaptiveBurstPhase = VALID_BURST_PHASES.has(phaseRaw) ? phaseRaw : 'steady';
    const eventRaw =
      typeof obj.event === 'string' && VALID_BURST_EVENTS.has(obj.event as AdaptiveBurstHistoryEvent)
        ? (obj.event as AdaptiveBurstHistoryEvent)
        : null;
    clean.push({
      timestamp: obj.timestamp,
      activeWorkers,
      targetWorkers,
      baseWorkers,
      bonusWorkers,
      maxBurstWorkers,
      effectiveChunks,
      bytesPerSec,
      phase,
      event: eventRaw,
    });
  }
  return clean.length > cap ? clean.slice(clean.length - cap) : clean;
}

/**
 * Computes the combined HTTP stream ceiling (`workers * chunks`) so bursting up to
 * 6-8 parallel games gracefully trims per-file Range chunks (3 -> 2 -> 1) instead
 * of opening 18-24 simultaneous connections to RGT mirrors.
 */
export function computeAdaptiveStreamBudget(
  baseWorkers: number,
  maxBurstWorkers: number,
  configuredChunks: number,
): number {
  const safeBase = Math.max(1, Math.min(4, Math.round(baseWorkers || 1)));
  const safeMax = Math.max(safeBase, Math.min(8, Math.round(maxBurstWorkers || safeBase)));
  const safeChunks = Math.max(1, Math.min(4, Math.round(configuredChunks || 1)));
  const baselineStreams = safeBase * safeChunks;
  return Math.max(baselineStreams, Math.min(12, Math.max(safeMax, baselineStreams + 3)));
}

/**
 * AIMD (Additive Increase, Multiplicative Decrease) bonus-thread concurrency controller
 * for binary ROM transfers. Strictly decoupled from WordPress API / metadata pacing.
 */
export class AdaptiveConcurrencyController {
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly stabilityWindowMs: number;
  private readonly quietHourStabilityWindowMs: number;
  private readonly busyHourStabilityWindowMs: number;
  private readonly probeEvaluationMs: number;
  private readonly movingAverageWindowMs: number;
  private readonly minThroughputGainRatio: number;
  private readonly smallFileAvgBytesThreshold: number;
  private readonly saturationCooldownMs: number;
  private readonly throttleCooldownStepsMs: readonly number[];
  private readonly throttleBurstCoalesceMs: number;
  private readonly backoffResetCleanMs: number;
  private readonly hostCooldownMs: number;
  private readonly historySampleIntervalMs: number;
  private readonly historyMaxSamples: number;
  private readonly historyPersistIntervalMs: number;
  private readonly onTargetChange?: (prevTarget: number, nextTarget: number, reason: string) => void;
  private readonly onLog?: (level: 'info' | 'warn' | 'debug', message: string, detail?: string) => void;
  private readonly onProfileChange?: (profile: AdaptiveBurstHourlyProfile) => void;
  private readonly onHistoryChange?: (history: AdaptiveBurstHistorySample[]) => void;

  private enabled = false;
  private baseWorkers = 2;
  private maxBurstWorkers = 6;
  private configuredChunks = 1;
  private currentTargetWorkers = 2;
  private phase: AdaptiveBurstPhase = 'disabled';

  private fullUtilizationSinceMs: number | null = null;
  private probeStartedAtMs: number | null = null;
  private probeBaselineBps = 0;
  private probeBaselineCpm = 0;

  private cooldownUntilMs: number | null = null;
  private backoffLevel = -1;
  private lastThrottleAtMs = 0;
  private lastCleanAnchorMs = 0;
  private lastDecisionReason: string | null = null;

  private speedSamples: ThroughputSample[] = [];
  private completionSamples: CompletionSample[] = [];
  private perHostThrottles = new Map<string, HostThrottleEntry>();
  private hourlyProfile: AdaptiveBurstHourlyProfile = {};
  private history: AdaptiveBurstHistorySample[] = [];
  private lastHistorySampleMs = 0;
  private lastHistoryPersistMs = 0;
  private historyDirty = false;
  private lastObservedActiveWorkers = 0;
  private lastObservedBps = 0;

  constructor(initialConfig: AdaptiveBurstConfigInput, opts: AdaptiveBurstOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? (() => Math.random());
    this.stabilityWindowMs = opts.stabilityWindowMs ?? 90_000;
    this.quietHourStabilityWindowMs = opts.quietHourStabilityWindowMs ?? 60_000;
    this.busyHourStabilityWindowMs = opts.busyHourStabilityWindowMs ?? 150_000;
    this.probeEvaluationMs = opts.probeEvaluationMs ?? 30_000;
    this.movingAverageWindowMs = opts.movingAverageWindowMs ?? 15_000;
    this.minThroughputGainRatio = opts.minThroughputGainRatio ?? 0.15;
    this.smallFileAvgBytesThreshold = opts.smallFileAvgBytesThreshold ?? 5 * 1024 * 1024;
    this.saturationCooldownMs = opts.saturationCooldownMs ?? 10 * 60_000;
    this.throttleCooldownStepsMs =
      opts.throttleCooldownStepsMs && opts.throttleCooldownStepsMs.length > 0
        ? opts.throttleCooldownStepsMs
        : DEFAULT_THROTTLE_COOLDOWN_STEPS_MS;
    this.throttleBurstCoalesceMs = opts.throttleBurstCoalesceMs ?? 3_000;
    this.backoffResetCleanMs = opts.backoffResetCleanMs ?? 30 * 60_000;
    this.hostCooldownMs = opts.hostCooldownMs ?? 5 * 60_000;
    this.historySampleIntervalMs = opts.historySampleIntervalMs ?? 20_000;
    this.historyMaxSamples = Math.max(20, Math.min(1000, opts.historyMaxSamples ?? 240));
    this.historyPersistIntervalMs = opts.historyPersistIntervalMs ?? 30_000;
    this.onTargetChange = opts.onTargetChange;
    this.onLog = opts.onLog;
    this.onProfileChange = opts.onProfileChange;
    this.onHistoryChange = opts.onHistoryChange;

    this.lastCleanAnchorMs = this.now();
    this.updateConfig(initialConfig, { silent: true });
  }

  loadHourlyProfile(raw: unknown): void {
    this.hourlyProfile = sanitizeAdaptiveBurstHourlyProfile(raw);
  }

  exportHourlyProfile(): AdaptiveBurstHourlyProfile {
    return sanitizeAdaptiveBurstHourlyProfile(this.hourlyProfile);
  }

  loadHistory(raw: unknown): void {
    this.history = sanitizeAdaptiveBurstHistory(raw, this.historyMaxSamples);
    this.historyDirty = false;
    const last = this.history[this.history.length - 1];
    if (last) {
      const parsed = Date.parse(last.timestamp);
      if (Number.isFinite(parsed)) {
        this.lastHistorySampleMs = parsed;
      }
    }
  }

  exportHistory(): AdaptiveBurstHistorySample[] {
    return this.history.map((s) => ({ ...s }));
  }

  recordIdle(): void {
    this.lastObservedActiveWorkers = 0;
    this.lastObservedBps = 0;
    if (this.historyDirty) {
      this.flushHistoryPersistence(this.now(), true);
    }
  }

  updateConfig(
    input: AdaptiveBurstConfigInput,
    options: { silent?: boolean } = {},
  ): void {
    const prevTarget = this.getEffectiveWorkerLimit();
    const prevEnabled = this.enabled;

    this.baseWorkers = Math.max(1, Math.min(4, Math.round(Number(input.baseWorkers) || 1)));
    this.maxBurstWorkers = Math.max(
      this.baseWorkers,
      Math.min(8, Math.round(Number(input.maxBurstWorkers) || this.baseWorkers)),
    );
    this.configuredChunks = Math.max(1, Math.min(4, Math.round(Number(input.configuredChunks) || 1)));
    this.enabled = Boolean(input.enabled) && this.maxBurstWorkers > this.baseWorkers;

    const nowMs = this.now();
    if (!this.enabled) {
      this.currentTargetWorkers = this.baseWorkers;
      this.phase = 'disabled';
      this.probeStartedAtMs = null;
      this.fullUtilizationSinceMs = null;
    } else {
      if (!prevEnabled) {
        this.currentTargetWorkers = this.baseWorkers;
        this.probeStartedAtMs = null;
        this.fullUtilizationSinceMs = null;
        if (this.cooldownUntilMs !== null && this.cooldownUntilMs > nowMs) {
          this.phase = 'cooldown';
        } else {
          this.cooldownUntilMs = null;
          this.phase = 'steady';
        }
      } else {
        this.currentTargetWorkers = Math.max(
          this.baseWorkers,
          Math.min(this.maxBurstWorkers, this.currentTargetWorkers),
        );
        if (this.phase === 'probing' && this.currentTargetWorkers <= this.baseWorkers) {
          this.phase = 'steady';
          this.probeStartedAtMs = null;
        }
      }
    }

    const nextTarget = this.getEffectiveWorkerLimit();
    if (!options.silent && nextTarget !== prevTarget) {
      const reason = `Config updated (${prevTarget} -> ${nextTarget} workers)`;
      this.lastDecisionReason = reason;
      this.onTargetChange?.(prevTarget, nextTarget, reason);
    }
  }

  resetForRunStart(): void {
    const nowMs = this.now();
    const prevTarget = this.getEffectiveWorkerLimit();
    this.speedSamples = [];
    this.completionSamples = [];
    this.probeStartedAtMs = null;
    this.fullUtilizationSinceMs = null;
    this.currentTargetWorkers = this.baseWorkers;

    if (!this.enabled) {
      this.phase = 'disabled';
    } else if (this.cooldownUntilMs !== null && this.cooldownUntilMs > nowMs) {
      this.phase = 'cooldown';
    } else {
      this.cooldownUntilMs = null;
      this.phase = 'steady';
    }

    const nextTarget = this.getEffectiveWorkerLimit();
    if (nextTarget !== prevTarget) {
      this.onTargetChange?.(prevTarget, nextTarget, 'Reset to baseline at run start');
    }
  }

  getEffectiveWorkerLimit(): number {
    if (!this.enabled) return this.baseWorkers;
    return Math.max(this.baseWorkers, Math.min(this.maxBurstWorkers, this.currentTargetWorkers));
  }

  getEffectiveChunkCount(configuredChunksOverride?: number): number {
    const chunks = Math.max(
      1,
      Math.min(4, Math.round(Number(configuredChunksOverride ?? this.configuredChunks) || 1)),
    );
    const effectiveWorkers = this.getEffectiveWorkerLimit();
    if (!this.enabled || effectiveWorkers <= this.baseWorkers || chunks <= 1) {
      return chunks;
    }
    const budget = computeAdaptiveStreamBudget(this.baseWorkers, this.maxBurstWorkers, chunks);
    return Math.max(1, Math.min(chunks, Math.floor(budget / effectiveWorkers)));
  }

  getNextBonusStaggerMs(): number {
    if (!this.enabled || this.currentTargetWorkers <= this.baseWorkers) {
      return 0;
    }
    return 1000 + Math.floor(this.random() * 1000);
  }

  isHostInCooldown(host: string): boolean {
    const norm = host.trim().toLowerCase();
    if (!norm) return false;
    const entry = this.perHostThrottles.get(norm);
    if (!entry) return false;
    if (entry.cooldownUntilMs <= this.now()) {
      this.perHostThrottles.delete(norm);
      return false;
    }
    return true;
  }

  recordTransferComplete(host: string, bytes: number, durationMs: number): void {
    const nowMs = this.now();
    this.completionSamples.push({
      atMs: nowMs,
      bytes: Math.max(0, bytes),
      durationMs: Math.max(1, durationMs),
    });
    this.pruneSamples(nowMs);

    const norm = host.trim().toLowerCase();
    if (norm) {
      const entry = this.perHostThrottles.get(norm);
      if (entry && entry.cooldownUntilMs <= nowMs) {
        this.perHostThrottles.delete(norm);
      }
    }
  }

  sampleThroughput(sample: {
    totalActiveBps: number;
    activeWorkers: number;
    queuedRemaining: number;
  }): void {
    const nowMs = this.now();
    const bps = Math.max(0, Number(sample.totalActiveBps) || 0);
    const activeWorkers = Math.max(0, Math.floor(Number(sample.activeWorkers) || 0));
    const queuedRemaining = Math.max(0, Math.floor(Number(sample.queuedRemaining) || 0));

    this.speedSamples.push({ atMs: nowMs, bps, activeWorkers });
    this.pruneSamples(nowMs);
    this.lastObservedActiveWorkers = activeWorkers;
    this.lastObservedBps = bps;

    this.maybeRecordPeriodicHistory(nowMs, activeWorkers, bps);

    if (!this.enabled) {
      return;
    }

    // Reset exponential throttle backoff level after a long clean streak
    if (
      this.backoffLevel >= 0 &&
      this.lastThrottleAtMs > 0 &&
      nowMs - Math.max(this.lastThrottleAtMs, this.lastCleanAnchorMs) >= this.backoffResetCleanMs
    ) {
      this.backoffLevel = -1;
    }

    // Transition out of cooldown / saturated once cooldown expires
    if (this.phase === 'cooldown' || this.phase === 'saturated') {
      if (this.cooldownUntilMs !== null && nowMs < this.cooldownUntilMs) {
        return;
      }
      this.cooldownUntilMs = null;
      this.phase = 'steady';
      this.fullUtilizationSinceMs = null;
    }

    if (this.phase === 'steady') {
      if (this.currentTargetWorkers >= this.maxBurstWorkers) {
        this.fullUtilizationSinceMs = null;
        return;
      }

      const hasActiveWork =
        activeWorkers >= this.currentTargetWorkers &&
        queuedRemaining > 0 &&
        (bps > 0 || this.computeCompletionsPerMin(nowMs, 30_000) > 0);

      if (!hasActiveWork) {
        this.fullUtilizationSinceMs = null;
        return;
      }

      if (this.fullUtilizationSinceMs === null) {
        this.fullUtilizationSinceMs = nowMs;
        return;
      }

      const requiredStabilityMs = this.getStabilityWindowForHour(nowMs);
      if (nowMs - this.fullUtilizationSinceMs < requiredStabilityMs) {
        return;
      }

      // Probe +1 bonus worker
      this.probeBaselineBps = this.computeMovingAvgBps(nowMs, this.movingAverageWindowMs);
      this.probeBaselineCpm = this.computeCompletionsPerMin(nowMs, 30_000);
      const prevTarget = this.currentTargetWorkers;
      this.currentTargetWorkers = Math.min(this.maxBurstWorkers, prevTarget + 1);
      this.phase = 'probing';
      this.probeStartedAtMs = nowMs;
      this.fullUtilizationSinceMs = null;

      const reason = `Probing +1 bonus slot (${prevTarget} -> ${this.currentTargetWorkers})`;
      this.lastDecisionReason = reason;
      this.appendHistorySample(nowMs, activeWorkers, bps, 'probe');
      this.onLog?.(
        'debug',
        `[AdaptiveBurst] ${reason}`,
        `baseline=${formatSpeedMb(this.probeBaselineBps)}, queued=${queuedRemaining}, chunks=${this.getEffectiveChunkCount()}x`,
      );
      this.onTargetChange?.(prevTarget, this.currentTargetWorkers, reason);
      return;
    }

    if (this.phase === 'probing' && this.probeStartedAtMs !== null) {
      if (nowMs - this.probeStartedAtMs < this.probeEvaluationMs) {
        return;
      }

      const resultBps = this.computeMovingAvgBps(nowMs, this.movingAverageWindowMs);
      const resultCpm = this.computeCompletionsPerMin(nowMs, this.probeEvaluationMs);
      const avgRecentBytes = this.computeAvgRecentCompletionBytes(nowMs, 60_000);
      const isSmallFileWorkload =
        avgRecentBytes > 0 &&
        avgRecentBytes < this.smallFileAvgBytesThreshold &&
        this.probeBaselineCpm > 0;

      const bpsGainRatio =
        this.probeBaselineBps > 0
          ? (resultBps - this.probeBaselineBps) / this.probeBaselineBps
          : resultBps > 0
            ? 1
            : 0;
      const cpmGainRatio =
        this.probeBaselineCpm > 0
          ? (resultCpm - this.probeBaselineCpm) / this.probeBaselineCpm
          : 0;

      const passed =
        bpsGainRatio >= this.minThroughputGainRatio ||
        (isSmallFileWorkload && cpmGainRatio >= this.minThroughputGainRatio);

      this.probeStartedAtMs = null;

      if (passed) {
        this.phase = 'steady';
        this.fullUtilizationSinceMs = nowMs;
        this.backoffLevel = -1;
        this.lastCleanAnchorMs = nowMs;
        this.recordHourlyOutcome(nowMs, 'success', this.currentTargetWorkers);

        const gainPct = Math.round(
          (isSmallFileWorkload && bpsGainRatio < this.minThroughputGainRatio
            ? cpmGainRatio
            : bpsGainRatio) * 100,
        );
        const metricDetail =
          isSmallFileWorkload && bpsGainRatio < this.minThroughputGainRatio
            ? `completions +${gainPct}% (${this.probeBaselineCpm.toFixed(1)} -> ${resultCpm.toFixed(1)}/min)`
            : `throughput +${gainPct}% (${formatSpeedMb(this.probeBaselineBps)} -> ${formatSpeedMb(resultBps)})`;
        const reason = `Kept ${this.currentTargetWorkers} workers (${metricDetail})`;
        this.lastDecisionReason = reason;
        this.appendHistorySample(nowMs, activeWorkers, resultBps || bps, 'confirmed');
        this.onLog?.(
          'info',
          `[AdaptiveBurst] +1 bonus slot confirmed (${this.currentTargetWorkers - 1} -> ${this.currentTargetWorkers}): ${metricDetail}`,
          `effectiveChunks=${this.getEffectiveChunkCount()}x`,
        );
      } else {
        const prevTarget = this.currentTargetWorkers;
        this.currentTargetWorkers = Math.max(this.baseWorkers, prevTarget - 1);
        this.phase = 'saturated';
        this.cooldownUntilMs = nowMs + this.saturationCooldownMs;
        this.fullUtilizationSinceMs = null;

        const gainPct = Math.round(bpsGainRatio * 100);
        const reason = `Bandwidth flat (${gainPct >= 0 ? '+' : ''}${gainPct}%); stepping back ${prevTarget} -> ${this.currentTargetWorkers} (cooldown ${formatDurationShort(this.saturationCooldownMs)})`;
        this.lastDecisionReason = reason;
        this.appendHistorySample(nowMs, activeWorkers, resultBps || bps, 'saturated');
        this.onLog?.(
          'info',
          `[AdaptiveBurst] ${reason}`,
          `${formatSpeedMb(this.probeBaselineBps)} -> ${formatSpeedMb(resultBps)}`,
        );
        if (this.currentTargetWorkers !== prevTarget) {
          this.onTargetChange?.(prevTarget, this.currentTargetWorkers, reason);
        }
      }
    }
  }

  recordMirrorThrottle(host: string, statusCode: number, retryAfterSec?: number): void {
    const nowMs = this.now();
    const normHost = (host || 'mirror').trim().toLowerCase();
    const retryMs = retryAfterSec && retryAfterSec > 0 ? Math.round(retryAfterSec * 1000) : 0;

    const prevHostEntry = this.perHostThrottles.get(normHost);
    this.perHostThrottles.set(normHost, {
      hits: (prevHostEntry?.hits ?? 0) + 1,
      cooldownUntilMs: Math.max(
        prevHostEntry?.cooldownUntilMs ?? 0,
        nowMs + Math.max(this.hostCooldownMs, retryMs),
      ),
    });

    if (!this.enabled) {
      return;
    }

    // Coalesce concurrent throttle rejections from sibling workers within a short burst window
    if (this.lastThrottleAtMs > 0 && nowMs - this.lastThrottleAtMs < this.throttleBurstCoalesceMs) {
      if (retryMs > 0) {
        this.cooldownUntilMs = Math.max(this.cooldownUntilMs ?? 0, nowMs + retryMs);
      }
      return;
    }

    this.lastThrottleAtMs = nowMs;
    this.lastCleanAnchorMs = nowMs;
    this.probeStartedAtMs = null;
    this.fullUtilizationSinceMs = null;

    const prevTarget = this.currentTargetWorkers;
    if (prevTarget > this.baseWorkers) {
      const halved = Math.floor(prevTarget / 2);
      const nextTarget = Math.max(this.baseWorkers, Math.min(prevTarget - 1, halved));
      this.currentTargetWorkers = nextTarget;
    }

    this.backoffLevel = Math.min(this.throttleCooldownStepsMs.length - 1, this.backoffLevel + 1);
    const stepCooldownMs = this.throttleCooldownStepsMs[Math.max(0, this.backoffLevel)]!;
    const cooldownMs = Math.max(stepCooldownMs, retryMs);
    this.cooldownUntilMs = nowMs + cooldownMs;
    this.phase = 'cooldown';
    this.recordHourlyOutcome(nowMs, 'throttle', this.currentTargetWorkers);

    const reason = `Mirror ${statusCode} on ${normHost}: target ${prevTarget} -> ${this.currentTargetWorkers} (cooldown ${formatDurationShort(cooldownMs)})`;
    this.lastDecisionReason = reason;
    this.appendHistorySample(nowMs, this.lastObservedActiveWorkers, this.lastObservedBps, 'throttle');
    this.onLog?.(
      'warn',
      `[AdaptiveBurst] ${reason}`,
      `retryAfter=${retryAfterSec ?? 'none'}s, backoffLevel=${this.backoffLevel + 1}`,
    );

    if (this.currentTargetWorkers !== prevTarget) {
      this.onTargetChange?.(prevTarget, this.currentTargetWorkers, reason);
    }
  }

  recordTransferError(host: string, reasonText: string): void {
    if (!this.enabled) return;
    if (!/econnreset|etimedout|socket|stall|502|504|closed|aborted by server/i.test(reasonText)) {
      return;
    }
    const nowMs = this.now();
    if (this.lastThrottleAtMs > 0 && nowMs - this.lastThrottleAtMs < this.throttleBurstCoalesceMs) {
      return;
    }
    if (this.currentTargetWorkers <= this.baseWorkers && this.phase !== 'probing') {
      return;
    }

    this.lastThrottleAtMs = nowMs;
    this.probeStartedAtMs = null;
    this.fullUtilizationSinceMs = null;

    const prevTarget = this.currentTargetWorkers;
    this.currentTargetWorkers = Math.max(this.baseWorkers, prevTarget - 1);
    const cooldownMs = this.throttleCooldownStepsMs[0] ?? 5 * 60_000;
    this.cooldownUntilMs = Math.max(this.cooldownUntilMs ?? 0, nowMs + cooldownMs);
    this.phase = 'cooldown';

    const normHost = (host || 'mirror').trim().toLowerCase();
    const reason = `Transfer reset on ${normHost}: target ${prevTarget} -> ${this.currentTargetWorkers} (cooldown ${formatDurationShort(cooldownMs)})`;
    this.lastDecisionReason = reason;
    this.appendHistorySample(nowMs, this.lastObservedActiveWorkers, this.lastObservedBps, 'error');
    this.onLog?.('debug', `[AdaptiveBurst] ${reason}`, reasonText.slice(0, 140));

    if (this.currentTargetWorkers !== prevTarget) {
      this.onTargetChange?.(prevTarget, this.currentTargetWorkers, reason);
    }
  }

  getTelemetry(): AdaptiveBurstTelemetry {
    const nowMs = this.now();
    const effectiveWorkers = this.getEffectiveWorkerLimit();
    const throttledHosts: string[] = [];
    for (const [host, entry] of this.perHostThrottles.entries()) {
      if (entry.cooldownUntilMs > nowMs) {
        throttledHosts.push(host);
      } else {
        this.perHostThrottles.delete(host);
      }
    }

    const cooldownRemainingMs =
      this.cooldownUntilMs !== null && this.cooldownUntilMs > nowMs
        ? this.cooldownUntilMs - nowMs
        : 0;

    return {
      enabled: this.enabled,
      baseWorkers: this.baseWorkers,
      maxBurstWorkers: this.maxBurstWorkers,
      currentTargetWorkers: effectiveWorkers,
      bonusWorkers: Math.max(0, effectiveWorkers - this.baseWorkers),
      effectiveChunks: this.getEffectiveChunkCount(),
      streamBudget: computeAdaptiveStreamBudget(
        this.baseWorkers,
        this.maxBurstWorkers,
        this.configuredChunks,
      ),
      phase: this.phase,
      cooldownRemainingMs,
      probeElapsedMs:
        this.phase === 'probing' && this.probeStartedAtMs !== null
          ? Math.max(0, nowMs - this.probeStartedAtMs)
          : null,
      probeTargetMs: this.phase === 'probing' ? this.probeEvaluationMs : null,
      lastDecisionReason: this.lastDecisionReason,
      throttledHosts,
      history: this.history.map((s) => ({ ...s })),
      hourlyProfile: this.exportHourlyProfile(),
    };
  }

  private maybeRecordPeriodicHistory(
    nowMs: number,
    activeWorkers: number,
    bps: number,
  ): void {
    if (activeWorkers <= 0) return;
    const last = this.history[this.history.length - 1];
    const effectiveWorkers = this.getEffectiveWorkerLimit();
    const workerCountChanged =
      !last ||
      last.activeWorkers !== activeWorkers ||
      last.targetWorkers !== effectiveWorkers ||
      last.phase !== this.phase;
    const elapsed = nowMs - this.lastHistorySampleMs;
    if (
      this.history.length === 0 ||
      elapsed >= this.historySampleIntervalMs ||
      (workerCountChanged && elapsed >= 2_000)
    ) {
      this.appendHistorySample(nowMs, activeWorkers, bps, null);
    }
  }

  private appendHistorySample(
    nowMs: number,
    activeWorkers: number,
    bps: number,
    event: AdaptiveBurstHistoryEvent | null,
  ): void {
    const targetWorkers = this.getEffectiveWorkerLimit();
    const sample: AdaptiveBurstHistorySample = {
      timestamp: new Date(nowMs).toISOString(),
      activeWorkers: Math.max(0, Math.round(activeWorkers)),
      targetWorkers,
      baseWorkers: this.baseWorkers,
      bonusWorkers: Math.max(0, targetWorkers - this.baseWorkers),
      maxBurstWorkers: this.maxBurstWorkers,
      effectiveChunks: this.getEffectiveChunkCount(),
      bytesPerSec: Math.max(0, Math.round(bps)),
      phase: this.phase,
      event,
    };

    // If a discrete event fires within the same second as a periodic sample, upgrade that point
    // rather than stacking duplicate timestamps
    const prev = this.history[this.history.length - 1];
    if (
      event !== null &&
      prev &&
      !prev.event &&
      Math.abs(nowMs - this.lastHistorySampleMs) < 1_000
    ) {
      this.history[this.history.length - 1] = sample;
    } else {
      this.history.push(sample);
      if (this.history.length > this.historyMaxSamples) {
        this.history.splice(0, this.history.length - this.historyMaxSamples);
      }
    }

    this.lastHistorySampleMs = nowMs;
    this.historyDirty = true;
    this.flushHistoryPersistence(nowMs, event !== null);
  }

  private flushHistoryPersistence(nowMs: number, force: boolean): void {
    if (!this.onHistoryChange || !this.historyDirty) return;
    if (!force && nowMs - this.lastHistoryPersistMs < this.historyPersistIntervalMs) {
      return;
    }
    this.lastHistoryPersistMs = nowMs;
    this.historyDirty = false;
    this.onHistoryChange(this.exportHistory());
  }

  private getStabilityWindowForHour(nowMs: number): number {
    const hourKey = String(new Date(nowMs).getUTCHours());
    const bucket = this.hourlyProfile[hourKey];
    if (!bucket) return this.stabilityWindowMs;
    if (bucket.throttleHits >= 3 && bucket.throttleHits > bucket.successProbes) {
      return this.busyHourStabilityWindowMs;
    }
    if (bucket.successProbes >= 3 && bucket.throttleHits === 0) {
      return this.quietHourStabilityWindowMs;
    }
    return this.stabilityWindowMs;
  }

  private recordHourlyOutcome(nowMs: number, kind: 'success' | 'throttle', workers: number): void {
    const hourKey = String(new Date(nowMs).getUTCHours());
    const prev = this.hourlyProfile[hourKey] ?? {
      successProbes: 0,
      throttleHits: 0,
      peakWorkers: this.baseWorkers,
    };
    const next: AdaptiveBurstHourlyBucket = {
      successProbes: prev.successProbes + (kind === 'success' ? 1 : 0),
      throttleHits: prev.throttleHits + (kind === 'throttle' ? 1 : 0),
      peakWorkers: kind === 'success' ? Math.max(prev.peakWorkers, workers) : prev.peakWorkers,
    };
    this.hourlyProfile[hourKey] = next;
    this.onProfileChange?.(this.exportHourlyProfile());
  }

  private pruneSamples(nowMs: number): void {
    const speedCutoff = nowMs - 60_000;
    while (this.speedSamples.length > 0 && this.speedSamples[0]!.atMs < speedCutoff) {
      this.speedSamples.shift();
    }
    const compCutoff = nowMs - 120_000;
    while (this.completionSamples.length > 0 && this.completionSamples[0]!.atMs < compCutoff) {
      this.completionSamples.shift();
    }
  }

  private computeMovingAvgBps(nowMs: number, windowMs: number): number {
    const cutoff = nowMs - windowMs;
    let sum = 0;
    let count = 0;
    for (let i = this.speedSamples.length - 1; i >= 0; i -= 1) {
      const s = this.speedSamples[i]!;
      if (s.atMs < cutoff) break;
      if (s.bps > 0) {
        sum += s.bps;
        count += 1;
      }
    }
    return count > 0 ? sum / count : 0;
  }

  private computeCompletionsPerMin(nowMs: number, windowMs: number): number {
    const cutoff = nowMs - windowMs;
    let count = 0;
    for (let i = this.completionSamples.length - 1; i >= 0; i -= 1) {
      if (this.completionSamples[i]!.atMs < cutoff) break;
      count += 1;
    }
    if (count === 0 || windowMs <= 0) return 0;
    return (count * 60_000) / windowMs;
  }

  private computeAvgRecentCompletionBytes(nowMs: number, windowMs: number): number {
    const cutoff = nowMs - windowMs;
    let sum = 0;
    let count = 0;
    for (let i = this.completionSamples.length - 1; i >= 0; i -= 1) {
      const c = this.completionSamples[i]!;
      if (c.atMs < cutoff) break;
      sum += c.bytes;
      count += 1;
    }
    return count > 0 ? sum / count : 0;
  }
}
