import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  Download,
  Gamepad2,
  HardDrive,
  Repeat,
  ShieldCheck,
} from 'lucide-react';
import * as d3 from 'd3';
import type {
  AdaptiveBurstHistoryEvent,
  AdaptiveBurstHistorySample,
  AdaptiveBurstPhase,
  RateLimitSample,
  ReleaseTypeBreakdown,
  ServiceStatusSnapshot,
  SyncRunRecord,
  TransferSpeedSample,
} from '../types';
import {
  TELEMETRY_SLIDE_ORDER,
  type PacingSubView,
  type TelemetryDeckPrefs,
  type TelemetrySlideId,
  type ThreadsSubView,
  buildLocalHourlyBurstProfile,
  describeSyncRunForTelemetry,
  migrateTelemetryDeckPrefs,
  summarizeThreadHistory,
} from '../shared/telemetryDeck';
import { formatBytes, formatRunDuration, formatTimeShort } from '../utils/format';

export type { TelemetrySlideId };

type DeckSlideMotionState =
  | 'active'
  | 'pre-left'
  | 'pre-right'
  | 'exit-left'
  | 'exit-right'
  | 'idle';

interface TelemetryDeckProps {
  status: ServiceStatusSnapshot;
  runs: SyncRunRecord[];
}

const TELEMETRY_DECK_STORAGE_KEY = 'rgt_sync_telemetry_deck_v1';
const SLIDE_ORDER: TelemetrySlideId[] = TELEMETRY_SLIDE_ORDER;

const SLIDE_META: Record<
  TelemetrySlideId,
  { tabLabel: string; title: string; subtitle: string }
> = {
  pacing: {
    tabLabel: 'Pacing',
    title: 'Adaptive Rate Limiter & Latency',
    subtitle: 'AIMD request spacing, upstream latency & rolling p50/p95 tail',
  },
  bandwidth: {
    tabLabel: 'Speed',
    title: 'Download Speed & Throughput',
    subtitle: 'Aggregate parallel transfer rate (MB/s) & per-run throughput',
  },
  threads: {
    tabLabel: 'Threads',
    title: 'Download Threads & Bonus Burst',
    subtitle: 'Historical active workers, AIMD bonus slots & 24h happy-hour profile',
  },
  health: {
    tabLabel: 'Health',
    title: 'Reliability & Guardrails',
    subtitle: 'Rolling HTTP 200 OK rate, mirror cooldowns & storage guardrails',
  },
  outcomes: {
    tabLabel: 'Runs',
    title: 'Sync & Queue Run Outcomes',
    subtitle: 'Queue downloads, sync deltas, dry runs & mirrored volume',
  },
  index: {
    tabLabel: 'Index',
    title: 'Catalog Index & Queue Coverage',
    subtitle: 'Mirrored, queued, available & device-installed library progress',
  },
  consoles: {
    tabLabel: 'Consoles',
    title: 'Storage Footprint by Console',
    subtitle: 'Disk usage & mirrored share across downloaded systems',
  },
  types: {
    tabLabel: 'Types',
    title: 'Release Types & Tags',
    subtitle: 'Translations, hacks, ports, homebrew & retail distribution',
  },
};

function loadDeckPrefs(): TelemetryDeckPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return migrateTelemetryDeckPrefs(null);
    }
    const raw = window.localStorage.getItem(TELEMETRY_DECK_STORAGE_KEY);
    if (!raw) return migrateTelemetryDeckPrefs(null);
    return migrateTelemetryDeckPrefs(JSON.parse(raw));
  } catch {
    return migrateTelemetryDeckPrefs(null);
  }
}

function computePercentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return sortedValues[0];
  const idx = (p / 100) * (sortedValues.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedValues[lo];
  return Math.round(sortedValues[lo] + (sortedValues[hi] - sortedValues[lo]) * (idx - lo));
}

function formatMbps(bytesPerSec: number): string {
  const mbps = bytesPerSec / (1024 * 1024);
  if (mbps >= 10) return `${mbps.toFixed(1)} MB/s`;
  if (mbps >= 0.1) return `${mbps.toFixed(2)} MB/s`;
  if (bytesPerSec > 0) return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  return '0.00 MB/s';
}

function formatCooldownShort(ms: number): string {
  const secs = Math.max(1, Math.ceil(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 && mins < 10 ? `${mins}m ${rem}s` : `${mins}m`;
}

function formatBurstPhaseLabel(phase: AdaptiveBurstPhase, bonusWorkers: number): string {
  if (phase === 'disabled') return 'FIXED';
  if (phase === 'probing') return 'PROBING +1';
  if (phase === 'saturated') return 'BW CAP';
  if (phase === 'cooldown') return 'COOLDOWN';
  return bonusWorkers > 0 ? `BOOSTED +${bonusWorkers}` : 'STEADY';
}

function formatBurstEventLabel(ev: AdaptiveBurstHistoryEvent | null | undefined): string | null {
  switch (ev) {
    case 'probe':
      return 'Probing +1 bonus slot';
    case 'confirmed':
      return '+1 bonus slot confirmed';
    case 'saturated':
      return 'Bandwidth flat — stepped back';
    case 'throttle':
      return 'Mirror 429/503 — multiplicative backoff';
    case 'error':
      return 'Transfer reset — stepped back';
    case 'reset':
      return 'Reset to baseline';
    default:
      return null;
  }
}

function buildIntegerTicks(maxVal: number): number[] {
  const top = Math.max(2, Math.ceil(maxVal));
  if (top <= 4) {
    return Array.from({ length: top + 1 }, (_, i) => i);
  }
  const step = top <= 8 ? 2 : Math.ceil(top / 4);
  const ticks: number[] = [];
  for (let v = 0; v < top; v += step) {
    ticks.push(v);
  }
  if (ticks[ticks.length - 1] !== top) {
    ticks.push(top);
  }
  return ticks;
}

function classifyTypeAccent(typeName: string): {
  barStyle: string;
  dotColor: string;
  isModOrTrans: boolean;
} {
  const lower = typeName.toLowerCase();
  if (lower.includes('translation') || lower.includes('undub') || lower.includes('localized')) {
    return {
      barStyle: 'var(--color-crt-phosphor)',
      dotColor: 'var(--color-crt-phosphor)',
      isModOrTrans: true,
    };
  }
  if (lower.includes('hack') || lower.includes('patch') || lower.includes('improvement') || lower.includes('msu')) {
    return {
      barStyle: 'var(--color-crt-amber)',
      dotColor: 'var(--color-crt-amber)',
      isModOrTrans: true,
    };
  }
  if (lower.includes('port') || lower.includes('homebrew') || lower.includes('indie') || lower.includes('doujin')) {
    return {
      barStyle: '#38bdf8',
      dotColor: '#38bdf8',
      isModOrTrans: true,
    };
  }
  if (lower.includes('proto') || lower.includes('demo') || lower.includes('bootleg') || lower.includes('unlicensed')) {
    return {
      barStyle: '#a78bfa',
      dotColor: '#a78bfa',
      isModOrTrans: true,
    };
  }
  return {
    barStyle: 'var(--color-crt-phosphor-dim)',
    dotColor: 'var(--color-crt-muted)',
    isModOrTrans: false,
  };
}

// SVG plot geometry constants
const VB_W = 460;
const VB_H = 180;
const PAD_L = 44;
const PAD_R = 12;
const PAD_T = 12;
const PAD_B = 22;
const PLOT_W = VB_W - PAD_L - PAD_R;
const PLOT_H = VB_H - PAD_T - PAD_B;

export function TelemetryDeck({ status, runs }: TelemetryDeckProps) {
  const [initialPrefs] = useState<TelemetryDeckPrefs>(() => loadDeckPrefs());
  const [deckMotion, setDeckMotion] = useState<{
    active: TelemetrySlideId;
    prev: TelemetrySlideId | null;
    dir: 1 | -1;
    phase: 'pre' | 'run';
  }>({
    active: initialPrefs.activeSlide,
    prev: null,
    dir: 1,
    phase: 'run',
  });
  const activeSlide = deckMotion.active;

  const [autoCycle, setAutoCycle] = useState<boolean>(initialPrefs.autoCycle);
  const [pacingView, setPacingView] = useState<PacingSubView>(initialPrefs.pacingView);
  const [bandwidthSource, setBandwidthSource] = useState<'auto' | 'stream' | 'runs'>('auto');
  const [threadsView, setThreadsView] = useState<ThreadsSubView>(initialPrefs.threadsView);
  const [isHovering, setIsHovering] = useState(false);
  const [hoverState, setHoverState] = useState<{
    index: number;
    normX: number;
    normY: number;
  } | null>(null);
  const [tooltipSide, setTooltipSide] = useState<'left' | 'right'>('right');

  const tablistRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Partial<Record<TelemetrySlideId, HTMLButtonElement | null>>>({});
  const [tabPillMetrics, setTabPillMetrics] = useState<{
    x: number;
    w: number;
    ready: boolean;
  }>({ x: 0, w: 0, ready: false });

  const transitionToSlide = useCallback((nextId: TelemetrySlideId, explicitDir?: 1 | -1) => {
    setDeckMotion((cur) => {
      if (cur.active === nextId) return cur;
      const curIdx = SLIDE_ORDER.indexOf(cur.active);
      const nextIdx = SLIDE_ORDER.indexOf(nextId);
      const dir: 1 | -1 = explicitDir ?? (nextIdx > curIdx ? 1 : -1);
      return {
        active: nextId,
        prev: cur.active,
        dir,
        phase: 'pre',
      };
    });
  }, []);

  const stepSlide = useCallback((delta: 1 | -1) => {
    setDeckMotion((cur) => {
      const idx = SLIDE_ORDER.indexOf(cur.active);
      const nextIdx = (idx + delta + SLIDE_ORDER.length) % SLIDE_ORDER.length;
      const nextId = SLIDE_ORDER[nextIdx];
      return {
        active: nextId,
        prev: cur.active,
        dir: delta,
        phase: 'pre',
      };
    });
  }, []);

  // Advance 1-frame pre-staging into smooth compositor glide
  useEffect(() => {
    if (deckMotion.phase !== 'pre') return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setDeckMotion((cur) => (cur.phase === 'pre' ? { ...cur, phase: 'run' } : cur));
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [deckMotion.active, deckMotion.phase]);

  // Release outgoing slide reference after dissolve settles
  useEffect(() => {
    if (deckMotion.phase !== 'run' || deckMotion.prev === null) return;
    const timer = window.setTimeout(() => {
      setDeckMotion((cur) =>
        cur.phase === 'run' && cur.prev !== null ? { ...cur, prev: null } : cur,
      );
    }, 520);
    return () => window.clearTimeout(timer);
  }, [deckMotion.active, deckMotion.phase, deckMotion.prev]);

  // Measure active tab button for the gliding tab selector pill
  useLayoutEffect(() => {
    const updatePill = (enableTransitionAfter: boolean) => {
      const btn = tabRefs.current[activeSlide];
      const list = tablistRef.current;
      if (!btn || !list) return;
      const x = btn.offsetLeft;
      const w = btn.offsetWidth;
      setTabPillMetrics((cur) => ({
        x,
        w,
        ready: cur.ready || enableTransitionAfter,
      }));

      // Keep active tab comfortably visible if narrow viewports overflow horizontally (never scrolls page Y)
      if (list.scrollWidth > list.clientWidth) {
        const minScroll = x - 12;
        const maxScroll = x + w + 12 - list.clientWidth;
        if (list.scrollLeft > minScroll) {
          list.scrollTo({ left: Math.max(0, minScroll), behavior: 'smooth' });
        } else if (list.scrollLeft < maxScroll) {
          list.scrollTo({ left: maxScroll, behavior: 'smooth' });
        }
      }
    };

    updatePill(false);
    const raf = window.requestAnimationFrame(() => {
      setTabPillMetrics((cur) => (cur.ready ? cur : { ...cur, ready: true }));
    });

    const listEl = tablistRef.current;
    if (!listEl || typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(raf);
    }
    const observer = new ResizeObserver(() => updatePill(true));
    observer.observe(listEl);
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [activeSlide]);

  useEffect(() => {
    try {
      window.localStorage?.setItem(
        TELEMETRY_DECK_STORAGE_KEY,
        JSON.stringify({ activeSlide, autoCycle, pacingView, threadsView }),
      );
    } catch {
      // Ignore storage errors
    }
  }, [activeSlide, autoCycle, pacingView, threadsView]);

  // Clear hover state whenever active slide or sub-view changes
  useEffect(() => {
    setHoverState(null);
  }, [activeSlide, bandwidthSource, pacingView, threadsView]);

  // Hover-paused auto-cycle timer
  useEffect(() => {
    if (!autoCycle || isHovering) return;
    const timer = setInterval(() => {
      stepSlide(1);
    }, 8000);
    return () => clearInterval(timer);
  }, [autoCycle, isHovering, stepSlide]);

  const resolveSlideState = (id: TelemetrySlideId): DeckSlideMotionState => {
    if (id === deckMotion.active) {
      if (deckMotion.phase === 'pre') {
        return deckMotion.dir === 1 ? 'pre-right' : 'pre-left';
      }
      return 'active';
    }
    if (id === deckMotion.prev) {
      if (deckMotion.phase === 'pre') {
        return 'active';
      }
      return deckMotion.dir === 1 ? 'exit-left' : 'exit-right';
    }
    return 'idle';
  };

  // --- Data derivations ---
  const delaySeries: RateLimitSample[] = status.rateLimiter.history;
  const transferSeries: TransferSpeedSample[] = useMemo(
    () => status.transferHistory || [],
    [status.transferHistory],
  );

  // Adaptive Burst Download Threads history + 24h local-time profile
  const burstTelemetry = status.adaptiveBurst;
  const threadHistory: AdaptiveBurstHistorySample[] = useMemo(
    () => burstTelemetry?.history || [],
    [burstTelemetry?.history],
  );
  const localHourlySlots = useMemo(
    () =>
      buildLocalHourlyBurstProfile(
        burstTelemetry?.hourlyProfile,
        burstTelemetry?.baseWorkers ?? 2,
      ),
    [burstTelemetry?.hourlyProfile, burstTelemetry?.baseWorkers],
  );
  const threadSummary = useMemo(
    () => summarizeThreadHistory(threadHistory, burstTelemetry),
    [threadHistory, burstTelemetry],
  );
  const hasThreadTimeline = threadHistory.length > 0;
  const hasHourlyProfile = threadSummary.hourlyObservedHours > 0;
  const effectiveThreadsView: ThreadsSubView = useMemo(() => {
    if (threadsView === 'hourly' && (hasHourlyProfile || !hasThreadTimeline)) return 'hourly';
    if (threadsView === 'timeline' && hasThreadTimeline) return 'timeline';
    if (hasThreadTimeline) return 'timeline';
    if (hasHourlyProfile) return 'hourly';
    return 'timeline';
  }, [threadsView, hasThreadTimeline, hasHourlyProfile]);

  const liveActiveWorkersCount =
    status.activeTransfers?.length ?? (status.activeTransfer ? status.activeTransfer.activeWorkers ?? 1 : 0);

  // Chronological runs (oldest -> newest, up to 14)
  const chronologicalRuns = useMemo(() => {
    return [...runs].slice(0, 14).reverse();
  }, [runs]);

  // Per-run throughput bars: exclude dry-runs and 0-byte checks so real transfer velocity stays crisp
  const runBandwidthPoints = useMemo(() => {
    return chronologicalRuns
      .filter((r) => !r.dryRun && r.mode !== 'dry_run' && r.bytesDownloaded > 0)
      .map((r) => {
        const startMs = Date.parse(r.startedAt);
        const endMs = r.finishedAt ? Date.parse(r.finishedAt) : Date.now();
        const durSec = Math.max(1, (endMs - startMs) / 1000);
        const avgBytesPerSec = r.bytesDownloaded / durSec;
        return {
          run: r,
          presentation: describeSyncRunForTelemetry(r),
          durSec,
          avgBytesPerSec,
        };
      });
  }, [chronologicalRuns]);

  const effectiveBandwidthMode: 'stream' | 'runs' = useMemo(() => {
    if (bandwidthSource === 'stream') return 'stream';
    if (bandwidthSource === 'runs') return 'runs';
    if (transferSeries.length >= 2) return 'stream';
    if (runBandwidthPoints.length > 0) return 'runs';
    return 'stream';
  }, [bandwidthSource, transferSeries.length, runBandwidthPoints.length]);

  // Systems ranked by disk footprint (prioritize mirrored consoles over 0-byte indexed-only systems)
  const rankedSystems = useMemo(() => {
    const withData = status.systems.filter((s) => s.totalBytes > 0 || s.downloadedItems > 0);
    const source = withData.length > 0 ? withData : status.systems.filter((s) => s.totalItems > 0);
    return [...source].sort(
      (a, b) => b.totalBytes - a.totalBytes || b.downloadedItems - a.downloadedItems || b.totalItems - a.totalItems,
    );
  }, [status.systems]);

  const mirroredConsolesCount = useMemo(
    () => status.systems.filter((s) => s.totalBytes > 0 || s.downloadedItems > 0).length,
    [status.systems],
  );

  // Downloaded release types / tags (fallback to totalItems if none mirrored yet)
  const releaseTypesData = useMemo(() => {
    const raw: ReleaseTypeBreakdown[] = status.releaseTypes || [];
    const hasDownloaded = raw.some((t) => t.downloadedItems > 0);
    return {
      usingDownloadedOnly: hasDownloaded,
      rows: raw
        .filter((t) => (hasDownloaded ? t.downloadedItems > 0 : t.totalItems > 0))
        .sort((a, b) =>
          hasDownloaded
            ? b.downloadedItems - a.downloadedItems || b.totalBytes - a.totalBytes
            : b.totalItems - a.totalItems,
        ),
    };
  }, [status.releaseTypes]);

  // Rolling latency percentiles (window = 12 samples)
  const rollingPercentiles = useMemo(() => {
    const windowSize = 12;
    return delaySeries.map((sample, i) => {
      const start = Math.max(0, i - windowSize + 1);
      const slice = delaySeries
        .slice(start, i + 1)
        .map((s) => s.latencyMs)
        .sort((a, b) => a - b);
      return {
        timestamp: sample.timestamp,
        sampleMs: sample.latencyMs,
        throttled: sample.throttled,
        p50: computePercentile(slice, 50),
        p95: computePercentile(slice, 95),
        max: slice[slice.length - 1] || 0,
      };
    });
  }, [delaySeries]);

  // Rolling HTTP request reliability & throttle hit rate (window = 12)
  const rollingReliability = useMemo(() => {
    const windowSize = 12;
    return delaySeries.map((sample, i) => {
      const start = Math.max(0, i - windowSize + 1);
      const slice = delaySeries.slice(start, i + 1);
      const throttledCount = slice.filter((s) => s.throttled).length;
      const okPct = Math.round(((slice.length - throttledCount) / Math.max(1, slice.length)) * 100);
      return {
        timestamp: sample.timestamp,
        throttled: sample.throttled,
        delayMs: sample.delayMs,
        okPct,
        throttledInWindow: throttledCount,
        windowLen: slice.length,
      };
    });
  }, [delaySeries]);

  const reliabilityStats = useMemo(() => {
    const total = Math.max(status.rateLimiter.totalRequests, delaySeries.length);
    const windowThrottles = delaySeries.filter((s) => s.throttled).length;
    const recentOkPct =
      delaySeries.length > 0
        ? ((delaySeries.length - windowThrottles) / delaySeries.length) * 100
        : status.rateLimiter.totalRequests > 0
          ? Math.max(
              0,
              ((status.rateLimiter.totalRequests - status.rateLimiter.rateLimitHits) /
                status.rateLimiter.totalRequests) *
                100,
            )
          : 100;
    return {
      totalRequests: total,
      windowThrottles,
      recentOkPct,
    };
  }, [delaySeries, status.rateLimiter]);

  // Systems ranked by total indexed library size for Catalog Index & Coverage slide
  const indexCoverageSystems = useMemo(() => {
    return [...status.systems]
      .filter((s) => s.totalItems > 0)
      .sort((a, b) => b.totalItems - a.totalItems || b.downloadedItems - a.downloadedItems);
  }, [status.systems]);

  // Overall stats for Pacing & Latency
  const pacingStats = useMemo(() => {
    if (delaySeries.length === 0) {
      return {
        delayMin: status.rateLimiter.minDelayMs,
        delayAvg: status.rateLimiter.currentDelayMs,
        delayMax: status.rateLimiter.currentDelayMs,
        delayLast: status.rateLimiter.currentDelayMs,
        latMin: 0,
        latAvg: status.rateLimiter.avgLatencyMs,
        latMax: 0,
        latLast: 0,
        p50: 0,
        p90: 0,
        p95: 0,
      };
    }
    const delays = delaySeries.map((s) => s.delayMs);
    const lats = delaySeries.map((s) => s.latencyMs);
    const sortedLats = [...lats].sort((a, b) => a - b);
    const sum = (arr: number[]) => arr.reduce((acc, v) => acc + v, 0);
    return {
      delayMin: Math.min(...delays),
      delayAvg: Math.round(sum(delays) / delays.length),
      delayMax: Math.max(...delays),
      delayLast: delays[delays.length - 1],
      latMin: sortedLats[0],
      latAvg: Math.round(sum(lats) / lats.length),
      latMax: sortedLats[sortedLats.length - 1],
      latLast: lats[lats.length - 1],
      p50: computePercentile(sortedLats, 50),
      p90: computePercentile(sortedLats, 90),
      p95: computePercentile(sortedLats, 95),
    };
  }, [delaySeries, status.rateLimiter]);

  // Pointer handler for continuous / bar SVG charts
  const handleSvgPointerMove = (
    e: ReactPointerEvent<SVGSVGElement>,
    pointCount: number,
    mode: 'line' | 'bar',
  ) => {
    if (pointCount <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const svgX = ((e.clientX - rect.left) / rect.width) * VB_W;
    const svgY = ((e.clientY - rect.top) / rect.height) * VB_H;
    const clampedPlotX = Math.max(0, Math.min(PLOT_W, svgX - PAD_L));
    const clampedPlotY = Math.max(0, Math.min(PLOT_H, svgY - PAD_T));

    let index = 0;
    if (pointCount === 1) {
      index = 0;
    } else if (mode === 'bar') {
      index = Math.min(pointCount - 1, Math.max(0, Math.floor((clampedPlotX / PLOT_W) * pointCount)));
    } else {
      index = Math.round((clampedPlotX / PLOT_W) * (pointCount - 1));
    }

    const normX = clampedPlotX / PLOT_W;
    const normY = clampedPlotY / PLOT_H;

    setTooltipSide((curSide) => {
      if (hoverState === null) {
        return normX > 0.55 ? 'left' : 'right';
      }
      if (normX > 0.62) return 'left';
      if (normX < 0.38) return 'right';
      return curSide;
    });

    setHoverState({
      index,
      normX,
      normY,
    });
  };

  const hasStreamBandwidth = transferSeries.length >= 2;
  const hasRunBandwidth = runBandwidthPoints.length > 0;

  // Per-slide header right badge text
  const threadsBadge = useMemo(() => {
    if (liveActiveWorkersCount > 0 && burstTelemetry) {
      const bonusPart = burstTelemetry.bonusWorkers > 0 ? ` (+${burstTelemetry.bonusWorkers})` : '';
      return `${liveActiveWorkersCount}/${burstTelemetry.currentTargetWorkers} active${bonusPart}`;
    }
    if (effectiveThreadsView === 'hourly' && hasHourlyProfile) {
      return `${threadSummary.hourlyObservedHours}h learned`;
    }
    if (threadSummary.sampleCount > 0) {
      const bonusPart = threadSummary.peakBonusWorkers > 0 ? ` (+${threadSummary.peakBonusWorkers})` : '';
      return `peak ${threadSummary.peakTargetWorkers}${bonusPart} · ${threadSummary.sampleCount} pts`;
    }
    return burstTelemetry?.enabled
      ? `${burstTelemetry.baseWorkers}–${burstTelemetry.maxBurstWorkers} cap`
      : `${burstTelemetry?.baseWorkers ?? 2} fixed`;
  }, [liveActiveWorkersCount, burstTelemetry, effectiveThreadsView, hasHourlyProfile, threadSummary]);

  const headerBadgeBySlide: Record<TelemetrySlideId, string> = {
    pacing: `${delaySeries.length} samples`,
    bandwidth:
      effectiveBandwidthMode === 'stream'
        ? `${transferSeries.length} pts`
        : `${runBandwidthPoints.length} runs`,
    threads: threadsBadge,
    health: `${reliabilityStats.recentOkPct.toFixed(0)}% ok`,
    outcomes: `${chronologicalRuns.length} runs`,
    index: `${status.totals.totalCatalogItems.toLocaleString()} indexed`,
    consoles:
      mirroredConsolesCount > 0
        ? `${mirroredConsolesCount} mirrored`
        : `${rankedSystems.length} indexed`,
    types: `${releaseTypesData.rows.length} tags`,
  };

  return (
    <div
      className="relative crt-panel-living lg:col-span-6 border border-crt-border bg-crt-surface rounded-md p-5 flex flex-col justify-between"
      onMouseEnter={() => setIsHovering(true)}
      onMouseLeave={() => {
        setIsHovering(false);
        setHoverState(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepSlide(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepSlide(1);
        }
      }}
    >
      <div aria-hidden="true" className="crt-edge-beam">
        <span />
      </div>
      {/* Top Header + Navigation Deck Bar */}
      <div className="space-y-3 mb-3.5">
        {/* Stacked Cross-Dissolving Slide Title, Subtitle & Sample Badge */}
        <div className="crt-deck-meta-stage">
          {SLIDE_ORDER.map((id) => {
            const slideMeta = SLIDE_META[id];
            const isActive = activeSlide === id;
            return (
              <div
                key={id}
                data-slide-state={resolveSlideState(id)}
                aria-hidden={!isActive}
                inert={!isActive || undefined}
                className="crt-deck-meta-item flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <h2 className="font-display text-base font-semibold text-crt-text truncate">
                    {slideMeta.title}
                  </h2>
                  <p className="text-xs text-crt-muted truncate">{slideMeta.subtitle}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {id === 'pacing' && delaySeries.length >= 2 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPacingView((cur) => (cur === 'aimd' ? 'percentiles' : 'aimd'))
                      }
                      className="px-2 py-0.5 text-[11px] font-mono border border-crt-border bg-crt-bg hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer"
                      title="Switch between AIMD delay pacing and rolling p50/p95 latency percentiles"
                    >
                      {pacingView === 'aimd' ? 'View: AIMD' : 'View: p50/p95'}
                    </button>
                  )}
                  {id === 'bandwidth' && hasStreamBandwidth && hasRunBandwidth && (
                    <button
                      type="button"
                      onClick={() =>
                        setBandwidthSource((cur) =>
                          (cur === 'auto' ? effectiveBandwidthMode : cur) === 'stream'
                            ? 'runs'
                            : 'stream',
                        )
                      }
                      className="px-2 py-0.5 text-[11px] font-mono border border-crt-border bg-crt-bg hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer"
                      title="Switch between live aggregate stream samples and per-run average throughput"
                    >
                      {effectiveBandwidthMode === 'stream' ? 'View: Live' : 'View: Runs'}
                    </button>
                  )}
                  {id === 'threads' && (hasThreadTimeline || hasHourlyProfile) && (
                    <button
                      type="button"
                      onClick={() =>
                        setThreadsView((cur) =>
                          (cur === 'timeline' ? effectiveThreadsView : cur) === 'timeline'
                            ? 'hourly'
                            : 'timeline',
                        )
                      }
                      className="px-2 py-0.5 text-[11px] font-mono border border-crt-border bg-crt-bg hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer"
                      title="Switch between historical thread timeline and 24-hour local-time bonus profile"
                    >
                      {effectiveThreadsView === 'timeline' ? 'View: Timeline' : 'View: 24h'}
                    </button>
                  )}
                  <span className="font-mono text-xs text-crt-muted tabular-nums whitespace-nowrap">
                    {headerBadgeBySlide[id]}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Slide Deck Switcher: 8 Gliding Tabs + Prev/Next Arrows + Auto-Cycle */}
        <div className="flex items-center justify-between gap-2">
          <div
            ref={tablistRef}
            role="tablist"
            aria-label="Telemetry graph views"
            style={
              {
                '--deck-tab-x': `${tabPillMetrics.x}px`,
                '--deck-tab-w': `${tabPillMetrics.w}px`,
              } as CSSProperties
            }
            className="relative flex items-center gap-0.5 p-0.5 bg-crt-bg border border-crt-border rounded overflow-x-auto min-w-0"
          >
            <span
              aria-hidden="true"
              data-ready={tabPillMetrics.ready ? 'true' : 'false'}
              className={`crt-deck-tab-pill ${tabPillMetrics.w > 0 ? 'opacity-100' : 'opacity-0'}`}
            />
            {SLIDE_ORDER.map((id) => {
              const selected = activeSlide === id;
              return (
                <button
                  key={id}
                  ref={(el) => {
                    tabRefs.current[id] = el;
                  }}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  onClick={() => transitionToSlide(id)}
                  className={`crt-deck-tab relative z-10 px-2 py-1 text-[11px] font-mono rounded transition-colors duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? 'text-crt-phosphor font-medium'
                      : 'text-crt-muted hover:text-crt-text'
                  }`}
                >
                  {SLIDE_META[id].tabLabel}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => stepSlide(-1)}
              aria-label="Previous telemetry graph"
              title="Previous graph"
              className="p-1 border border-crt-border bg-crt-bg hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors duration-200 cursor-pointer shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => stepSlide(1)}
              aria-label="Next telemetry graph"
              title="Next graph"
              className="p-1 border border-crt-border bg-crt-bg hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors duration-200 cursor-pointer shrink-0"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-pressed={autoCycle}
              onClick={() => setAutoCycle((v) => !v)}
              title={
                autoCycle
                  ? 'Auto-cycling slides every 8s (pauses on hover)'
                  : 'Enable automatic 8s slide cycling'
              }
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono rounded border transition-colors duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                autoCycle
                  ? 'border-crt-phosphor/60 bg-crt-phosphor/10 text-crt-phosphor'
                  : 'border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text'
              }`}
            >
              <Repeat className="h-3 w-3 shrink-0" />
              <span>Auto</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Interactive Grafana Viewport (Fixed 212px Height, Smooth Cross-Gliding Stage) */}
      <div className="relative h-[212px] border border-crt-border bg-crt-bg rounded p-2.5 overflow-hidden select-none">
        <div aria-hidden="true" className="crt-telemetry-raster" />
        <div aria-hidden="true" className="crt-telemetry-raster crt-telemetry-raster-secondary" />

        <div className="crt-deck-stage w-full h-full">
          {/* SLIDE 1: PACING & ROLLING LATENCY PERCENTILES */}
          <div
            data-slide-state={resolveSlideState('pacing')}
            aria-hidden={activeSlide !== 'pacing'}
            inert={activeSlide !== 'pacing' || undefined}
            className="crt-deck-slide"
          >
            {delaySeries.length < 2 ? (
              <div className="text-center space-y-1.5 py-6">
                <Activity className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">Awaiting HTTP pacing telemetry</p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Run a Catalog Index, Sync, Download Queue, or Auth Test to plot live AIMD pacing and latency percentiles.
                </p>
              </div>
            ) : (
              <div className="crt-deck-stage w-full h-full">
                {/* Subview A: AIMD Delay vs HTTP Latency */}
                <div
                  data-subview-active={pacingView === 'aimd' ? 'true' : 'false'}
                  aria-hidden={pacingView !== 'aimd'}
                  inert={pacingView !== 'aimd' || undefined}
                  className="crt-deck-subview"
                >
                  {(() => {
                    const maxVal = Math.max(
                      status.rateLimiter.baseDelayMs * 1.4,
                      ...delaySeries.map((s) => Math.max(s.delayMs, s.latencyMs)),
                      100,
                    );
                    const xFor = (i: number) =>
                      PAD_L + (i / Math.max(1, delaySeries.length - 1)) * PLOT_W;
                    const yFor = (val: number) =>
                      PAD_T + PLOT_H - Math.min(1, Math.max(0, val / maxVal)) * PLOT_H;

                    const delayPts = delaySeries.map(
                      (pt, i) => `${xFor(i).toFixed(1)},${yFor(pt.delayMs).toFixed(1)}`,
                    );
                    const latPts = delaySeries.map(
                      (pt, i) => `${xFor(i).toFixed(1)},${yFor(pt.latencyMs).toFixed(1)}`,
                    );
                    const areaPath = `M ${PAD_L},${PAD_T + PLOT_H} L ${delayPts.join(' L ')} L ${xFor(delaySeries.length - 1).toFixed(1)},${PAD_T + PLOT_H} Z`;

                    const activeHover =
                      activeSlide === 'pacing' && pacingView === 'aimd' ? hoverState : null;
                    const hIdx =
                      activeHover !== null
                        ? Math.min(delaySeries.length - 1, Math.max(0, activeHover.index))
                        : null;
                    const hSample = hIdx !== null ? delaySeries[hIdx] : null;
                    const hX = hIdx !== null ? xFor(hIdx) : 0;
                    const hCursorY =
                      activeHover !== null ? PAD_T + activeHover.normY * PLOT_H : 0;
                    const cursorMs =
                      activeHover !== null ? Math.round((1 - activeHover.normY) * maxVal) : 0;

                    return (
                      <div className="relative w-full h-full">
                        <svg
                          viewBox={`0 0 ${VB_W} ${VB_H}`}
                          className="w-full h-full overflow-visible cursor-crosshair"
                          aria-label="Adaptive rate limiter pacing chart"
                          onPointerMove={(e) => handleSvgPointerMove(e, delaySeries.length, 'line')}
                          onPointerLeave={() => setHoverState(null)}
                        >
                          <defs>
                            <linearGradient id="crtPacingArea" x1="0" y1="0" x2="0" y2="1">
                              <stop
                                offset="0%"
                                stopColor="var(--color-crt-phosphor)"
                                stopOpacity="0.22"
                              />
                              <stop
                                offset="100%"
                                stopColor="var(--color-crt-phosphor)"
                                stopOpacity="0.0"
                              />
                            </linearGradient>
                          </defs>

                          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                            const y = PAD_T + PLOT_H - frac * PLOT_H;
                            const labelVal = Math.round(frac * maxVal);
                            return (
                              <g key={frac}>
                                <line
                                  x1={PAD_L}
                                  y1={y}
                                  x2={VB_W - PAD_R}
                                  y2={y}
                                  stroke="var(--color-crt-border)"
                                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                                  strokeWidth="1"
                                />
                                <text
                                  x={PAD_L - 6}
                                  y={y + 3}
                                  textAnchor="end"
                                  fill="var(--color-crt-muted)"
                                  fontSize="9"
                                  fontFamily="var(--font-mono)"
                                >
                                  {labelVal}ms
                                </text>
                              </g>
                            );
                          })}

                          {[0, Math.floor((delaySeries.length - 1) / 2), delaySeries.length - 1]
                            .filter((v, idx, arr) => arr.indexOf(v) === idx)
                            .map((idx) => (
                              <text
                                key={idx}
                                x={xFor(idx)}
                                y={VB_H - 4}
                                textAnchor={
                                  idx === 0
                                    ? 'start'
                                    : idx === delaySeries.length - 1
                                      ? 'end'
                                      : 'middle'
                                }
                                fill="var(--color-crt-muted)"
                                fontSize="9"
                                fontFamily="var(--font-mono)"
                              >
                                {formatTimeShort(delaySeries[idx].timestamp)}
                              </text>
                            ))}

                          <path d={areaPath} fill="url(#crtPacingArea)" />
                          <polyline
                            fill="none"
                            stroke="var(--color-crt-amber)"
                            strokeWidth="1.5"
                            strokeOpacity="0.9"
                            points={latPts.join(' ')}
                          />
                          <polyline
                            fill="none"
                            stroke="var(--color-crt-phosphor)"
                            strokeWidth="2"
                            points={delayPts.join(' ')}
                            className="crt-chart-trace-glow"
                          />
                          <circle
                            cx={xFor(delaySeries.length - 1)}
                            cy={yFor(delaySeries[delaySeries.length - 1].delayMs)}
                            r="2.75"
                            fill="var(--color-crt-phosphor)"
                            className="crt-chart-endpoint-pulse"
                          />

                          {delaySeries.map((pt, i) => {
                            if (!pt.throttled) return null;
                            return (
                              <circle
                                key={i}
                                cx={xFor(i)}
                                cy={yFor(pt.delayMs)}
                                r="3.5"
                                fill="var(--color-crt-crimson)"
                                stroke="var(--color-crt-bg)"
                                strokeWidth="1"
                              />
                            );
                          })}

                          {hSample && (
                            <g pointerEvents="none">
                              <line
                                x1={hX}
                                y1={PAD_T}
                                x2={hX}
                                y2={PAD_T + PLOT_H}
                                stroke="var(--color-crt-text)"
                                strokeOpacity="0.5"
                                strokeDasharray="2 2"
                                strokeWidth="1"
                              />
                              <line
                                x1={PAD_L}
                                y1={hCursorY}
                                x2={VB_W - PAD_R}
                                y2={hCursorY}
                                stroke="var(--color-crt-muted)"
                                strokeOpacity="0.35"
                                strokeDasharray="2 3"
                                strokeWidth="1"
                              />
                              <rect
                                x={2}
                                y={Math.max(PAD_T, Math.min(PAD_T + PLOT_H - 13, hCursorY - 6.5))}
                                width={PAD_L - 5}
                                height={13}
                                rx={2}
                                fill="var(--color-crt-elevated)"
                                stroke="var(--color-crt-border-strong)"
                                strokeWidth="0.75"
                              />
                              <text
                                x={PAD_L - 6}
                                y={Math.max(PAD_T + 9, Math.min(PAD_T + PLOT_H - 3.5, hCursorY + 3))}
                                textAnchor="end"
                                fill="var(--color-crt-text)"
                                fontSize="8.5"
                                fontFamily="var(--font-mono)"
                              >
                                {cursorMs}ms
                              </text>

                              <circle
                                cx={hX}
                                cy={yFor(hSample.latencyMs)}
                                r="4"
                                fill="var(--color-crt-amber)"
                                stroke="var(--color-crt-bg)"
                                strokeWidth="1.5"
                              />
                              <circle
                                cx={hX}
                                cy={yFor(hSample.delayMs)}
                                r="4.5"
                                fill="var(--color-crt-phosphor)"
                                stroke="var(--color-crt-bg)"
                                strokeWidth="1.5"
                              />
                            </g>
                          )}
                        </svg>

                        {hSample && hIdx !== null && (
                          <div
                            data-side={tooltipSide}
                            className="crt-chart-tooltip pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                          >
                            <div className="flex items-center justify-between text-crt-muted border-b border-crt-border pb-1">
                              <span>{formatTimeShort(hSample.timestamp)}</span>
                              <span>#{hIdx + 1}</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="inline-flex items-center gap-1.5 text-crt-muted">
                                <span
                                  className="w-2 h-2 rounded-xs shrink-0"
                                  style={{ backgroundColor: 'var(--color-crt-phosphor)' }}
                                />
                                AIMD Delay
                              </span>
                              <span className="text-crt-text font-medium">{hSample.delayMs} ms</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="inline-flex items-center gap-1.5 text-crt-muted">
                                <span
                                  className="w-2 h-2 rounded-xs shrink-0"
                                  style={{ backgroundColor: 'var(--color-crt-amber)' }}
                                />
                                Latency
                              </span>
                              <span className="text-crt-text font-medium">{hSample.latencyMs} ms</span>
                            </div>
                            {hSample.throttled && (
                              <div className="text-crt-crimson font-semibold pt-0.5">
                                429 / 503 Backoff
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Subview B: Rolling Latency Percentiles (p50 / p95 / max) */}
                <div
                  data-subview-active={pacingView === 'percentiles' ? 'true' : 'false'}
                  aria-hidden={pacingView !== 'percentiles'}
                  inert={pacingView !== 'percentiles' || undefined}
                  className="crt-deck-subview"
                >
                  {(() => {
                    const maxLat = Math.max(100, ...rollingPercentiles.map((p) => p.max));
                    const xFor = (i: number) =>
                      PAD_L + (i / Math.max(1, rollingPercentiles.length - 1)) * PLOT_W;
                    const yFor = (ms: number) =>
                      PAD_T + PLOT_H - Math.min(1, Math.max(0, ms / maxLat)) * PLOT_H;

                    const p50Pts = rollingPercentiles.map(
                      (p, i) => `${xFor(i).toFixed(1)},${yFor(p.p50).toFixed(1)}`,
                    );
                    const p95Pts = rollingPercentiles.map(
                      (p, i) => `${xFor(i).toFixed(1)},${yFor(p.p95).toFixed(1)}`,
                    );
                    const maxPts = rollingPercentiles.map(
                      (p, i) => `${xFor(i).toFixed(1)},${yFor(p.max).toFixed(1)}`,
                    );
                    const p50Area = `M ${PAD_L},${PAD_T + PLOT_H} L ${p50Pts.join(' L ')} L ${xFor(rollingPercentiles.length - 1).toFixed(1)},${PAD_T + PLOT_H} Z`;

                    const activeHover =
                      activeSlide === 'pacing' && pacingView === 'percentiles' ? hoverState : null;
                    const hIdx =
                      activeHover !== null
                        ? Math.min(rollingPercentiles.length - 1, Math.max(0, activeHover.index))
                        : null;
                    const hPt = hIdx !== null ? rollingPercentiles[hIdx] : null;
                    const hX = hIdx !== null ? xFor(hIdx) : 0;
                    const hCursorY =
                      activeHover !== null ? PAD_T + activeHover.normY * PLOT_H : 0;

                    return (
                      <div className="relative w-full h-full">
                        <svg
                          viewBox={`0 0 ${VB_W} ${VB_H}`}
                          className="w-full h-full overflow-visible cursor-crosshair"
                          aria-label="Upstream latency percentiles chart"
                          onPointerMove={(e) =>
                            handleSvgPointerMove(e, rollingPercentiles.length, 'line')
                          }
                          onPointerLeave={() => setHoverState(null)}
                        >
                          <defs>
                            <linearGradient id="crtP50Area" x1="0" y1="0" x2="0" y2="1">
                              <stop
                                offset="0%"
                                stopColor="var(--color-crt-phosphor)"
                                stopOpacity="0.18"
                              />
                              <stop
                                offset="100%"
                                stopColor="var(--color-crt-phosphor)"
                                stopOpacity="0.0"
                              />
                            </linearGradient>
                          </defs>

                          {[0, 0.5, 1].map((frac) => {
                            const y = PAD_T + PLOT_H - frac * PLOT_H;
                            return (
                              <g key={frac}>
                                <line
                                  x1={PAD_L}
                                  y1={y}
                                  x2={VB_W - PAD_R}
                                  y2={y}
                                  stroke="var(--color-crt-border)"
                                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                                  strokeWidth="1"
                                />
                                <text
                                  x={PAD_L - 6}
                                  y={y + 3}
                                  textAnchor="end"
                                  fill="var(--color-crt-muted)"
                                  fontSize="8.5"
                                  fontFamily="var(--font-mono)"
                                >
                                  {Math.round(frac * maxLat)}ms
                                </text>
                              </g>
                            );
                          })}

                          {[
                            0,
                            Math.floor((rollingPercentiles.length - 1) / 2),
                            rollingPercentiles.length - 1,
                          ]
                            .filter((v, idx, arr) => arr.indexOf(v) === idx)
                            .map((idx) => (
                              <text
                                key={idx}
                                x={xFor(idx)}
                                y={VB_H - 4}
                                textAnchor={
                                  idx === 0
                                    ? 'start'
                                    : idx === rollingPercentiles.length - 1
                                      ? 'end'
                                      : 'middle'
                                }
                                fill="var(--color-crt-muted)"
                                fontSize="9"
                                fontFamily="var(--font-mono)"
                              >
                                {formatTimeShort(rollingPercentiles[idx].timestamp)}
                              </text>
                            ))}

                          <path d={p50Area} fill="url(#crtP50Area)" />
                          <polyline
                            fill="none"
                            stroke="var(--color-crt-crimson)"
                            strokeWidth="1.2"
                            strokeDasharray="3 2"
                            strokeOpacity="0.75"
                            points={maxPts.join(' ')}
                          />
                          <polyline
                            fill="none"
                            stroke="var(--color-crt-amber)"
                            strokeWidth="1.6"
                            points={p95Pts.join(' ')}
                          />
                          <polyline
                            fill="none"
                            stroke="var(--color-crt-phosphor)"
                            strokeWidth="2"
                            points={p50Pts.join(' ')}
                            className="crt-chart-trace-glow"
                          />
                          <circle
                            cx={xFor(rollingPercentiles.length - 1)}
                            cy={yFor(rollingPercentiles[rollingPercentiles.length - 1].p50)}
                            r="2.75"
                            fill="var(--color-crt-phosphor)"
                            className="crt-chart-endpoint-pulse"
                          />

                          {hPt && (
                            <g pointerEvents="none">
                              <line
                                x1={hX}
                                y1={PAD_T}
                                x2={hX}
                                y2={PAD_T + PLOT_H}
                                stroke="var(--color-crt-text)"
                                strokeOpacity="0.5"
                                strokeDasharray="2 2"
                                strokeWidth="1"
                              />
                              <line
                                x1={PAD_L}
                                y1={hCursorY}
                                x2={VB_W - PAD_R}
                                y2={hCursorY}
                                stroke="var(--color-crt-muted)"
                                strokeOpacity="0.35"
                                strokeDasharray="2 3"
                                strokeWidth="1"
                              />
                              <circle
                                cx={hX}
                                cy={yFor(hPt.max)}
                                r="3.5"
                                fill="var(--color-crt-crimson)"
                                stroke="var(--color-crt-bg)"
                                strokeWidth="1.2"
                              />
                              <circle
                                cx={hX}
                                cy={yFor(hPt.p95)}
                                r="4"
                                fill="var(--color-crt-amber)"
                                stroke="var(--color-crt-bg)"
                                strokeWidth="1.5"
                              />
                              <circle
                                cx={hX}
                                cy={yFor(hPt.p50)}
                                r="4.5"
                                fill="var(--color-crt-phosphor)"
                                stroke="var(--color-crt-bg)"
                                strokeWidth="1.5"
                              />
                            </g>
                          )}
                        </svg>

                        {hPt && (
                          <div
                            data-side={tooltipSide}
                            className="crt-chart-tooltip pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                          >
                            <div className="flex items-center justify-between text-crt-muted border-b border-crt-border pb-1">
                              <span>{formatTimeShort(hPt.timestamp)}</span>
                              <span>req {hPt.sampleMs}ms</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-crt-phosphor">Rolling p50</span>
                              <span className="text-crt-text font-medium">{hPt.p50} ms</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-crt-amber">Rolling p95</span>
                              <span className="text-crt-text font-medium">{hPt.p95} ms</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-crt-crimson">Window Max</span>
                              <span className="text-crt-text">{hPt.max} ms</span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          {/* SLIDE 2: BANDWIDTH / SPEED */}
          <div
            data-slide-state={resolveSlideState('bandwidth')}
            aria-hidden={activeSlide !== 'bandwidth'}
            inert={activeSlide !== 'bandwidth' || undefined}
            className="crt-deck-slide"
          >
            {!hasStreamBandwidth && !hasRunBandwidth ? (
              <div className="text-center space-y-1.5 py-6">
                <Download className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">
                  No active or recorded file transfers yet
                </p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Queue downloads from the Catalog or start a Sync to stream real-time aggregate MB/s curves here.
                </p>
              </div>
            ) : (
              <div className="crt-deck-stage w-full h-full">
                {hasStreamBandwidth && (
                  <div
                    data-subview-active={
                      effectiveBandwidthMode === 'stream' || !hasRunBandwidth ? 'true' : 'false'
                    }
                    aria-hidden={effectiveBandwidthMode !== 'stream' && hasRunBandwidth}
                    inert={
                      (effectiveBandwidthMode !== 'stream' && hasRunBandwidth) || undefined
                    }
                    className="crt-deck-subview"
                  >
                    {(() => {
                      const maxBps = Math.max(
                        1024 * 512,
                        ...transferSeries.map((s) => s.bytesPerSec),
                      );
                      const xFor = (i: number) =>
                        PAD_L + (i / Math.max(1, transferSeries.length - 1)) * PLOT_W;
                      const yFor = (bps: number) =>
                        PAD_T + PLOT_H - Math.min(1, Math.max(0, bps / maxBps)) * PLOT_H;

                      const pts = transferSeries.map(
                        (pt, i) => `${xFor(i).toFixed(1)},${yFor(pt.bytesPerSec).toFixed(1)}`,
                      );
                      const areaPath = `M ${PAD_L},${PAD_T + PLOT_H} L ${pts.join(' L ')} L ${xFor(transferSeries.length - 1).toFixed(1)},${PAD_T + PLOT_H} Z`;

                      const streamActive =
                        activeSlide === 'bandwidth' &&
                        (effectiveBandwidthMode === 'stream' || !hasRunBandwidth);
                      const activeHover = streamActive ? hoverState : null;
                      const hIdx =
                        activeHover !== null
                          ? Math.min(transferSeries.length - 1, Math.max(0, activeHover.index))
                          : null;
                      const hPt = hIdx !== null ? transferSeries[hIdx] : null;
                      const hX = hIdx !== null ? xFor(hIdx) : 0;
                      const hCursorY =
                        activeHover !== null ? PAD_T + activeHover.normY * PLOT_H : 0;

                      return (
                        <div className="relative w-full h-full">
                          <svg
                            viewBox={`0 0 ${VB_W} ${VB_H}`}
                            className="w-full h-full overflow-visible cursor-crosshair"
                            aria-label="Live download speed chart"
                            onPointerMove={(e) =>
                              handleSvgPointerMove(e, transferSeries.length, 'line')
                            }
                            onPointerLeave={() => setHoverState(null)}
                          >
                            <defs>
                              <linearGradient id="crtSpeedArea" x1="0" y1="0" x2="0" y2="1">
                                <stop
                                  offset="0%"
                                  stopColor="var(--color-crt-phosphor)"
                                  stopOpacity="0.28"
                                />
                                <stop
                                  offset="100%"
                                  stopColor="var(--color-crt-phosphor)"
                                  stopOpacity="0.0"
                                />
                              </linearGradient>
                            </defs>

                            {[0, 0.5, 1].map((frac) => {
                              const y = PAD_T + PLOT_H - frac * PLOT_H;
                              const mbps = ((frac * maxBps) / (1024 * 1024)).toFixed(1);
                              return (
                                <g key={frac}>
                                  <line
                                    x1={PAD_L}
                                    y1={y}
                                    x2={VB_W - PAD_R}
                                    y2={y}
                                    stroke="var(--color-crt-border)"
                                    strokeDasharray={frac === 0 ? undefined : '3 3'}
                                    strokeWidth="1"
                                  />
                                  <text
                                    x={PAD_L - 6}
                                    y={y + 3}
                                    textAnchor="end"
                                    fill="var(--color-crt-muted)"
                                    fontSize="8.5"
                                    fontFamily="var(--font-mono)"
                                  >
                                    {mbps}M
                                  </text>
                                </g>
                              );
                            })}

                            {[
                              0,
                              Math.floor((transferSeries.length - 1) / 2),
                              transferSeries.length - 1,
                            ]
                              .filter((v, idx, arr) => arr.indexOf(v) === idx)
                              .map((idx) => (
                                <text
                                  key={idx}
                                  x={xFor(idx)}
                                  y={VB_H - 4}
                                  textAnchor={
                                    idx === 0
                                      ? 'start'
                                      : idx === transferSeries.length - 1
                                        ? 'end'
                                        : 'middle'
                                  }
                                  fill="var(--color-crt-muted)"
                                  fontSize="9"
                                  fontFamily="var(--font-mono)"
                                >
                                  {formatTimeShort(transferSeries[idx].timestamp)}
                                </text>
                              ))}

                            <path d={areaPath} fill="url(#crtSpeedArea)" />
                            <polyline
                              fill="none"
                              stroke="var(--color-crt-phosphor)"
                              strokeWidth="2"
                              points={pts.join(' ')}
                              className="crt-chart-trace-glow"
                            />
                            <circle
                              cx={xFor(transferSeries.length - 1)}
                              cy={yFor(transferSeries[transferSeries.length - 1].bytesPerSec)}
                              r="2.75"
                              fill="var(--color-crt-phosphor)"
                              className="crt-chart-endpoint-pulse"
                            />

                            {hPt && (
                              <g pointerEvents="none">
                                <line
                                  x1={hX}
                                  y1={PAD_T}
                                  x2={hX}
                                  y2={PAD_T + PLOT_H}
                                  stroke="var(--color-crt-text)"
                                  strokeOpacity="0.5"
                                  strokeDasharray="2 2"
                                  strokeWidth="1"
                                />
                                <line
                                  x1={PAD_L}
                                  y1={hCursorY}
                                  x2={VB_W - PAD_R}
                                  y2={hCursorY}
                                  stroke="var(--color-crt-muted)"
                                  strokeOpacity="0.35"
                                  strokeDasharray="2 3"
                                  strokeWidth="1"
                                />
                                <circle
                                  cx={hX}
                                  cy={yFor(hPt.bytesPerSec)}
                                  r="4.5"
                                  fill="var(--color-crt-phosphor)"
                                  stroke="var(--color-crt-bg)"
                                  strokeWidth="1.5"
                                />
                              </g>
                            )}
                          </svg>

                          {hPt && (
                            <div
                              data-side={tooltipSide}
                              className="crt-chart-tooltip crt-chart-tooltip-wide pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                            >
                              <div className="flex items-center justify-between text-crt-muted border-b border-crt-border pb-1">
                                <span>{formatTimeShort(hPt.timestamp)}</span>
                                <span className="text-crt-phosphor font-semibold">
                                  {formatMbps(hPt.bytesPerSec)}
                                </span>
                              </div>
                              {(hPt.activeWorkers && hPt.activeWorkers > 0) ||
                              (hPt.activeChunks && hPt.activeChunks > 1) ? (
                                <div className="flex items-center justify-between text-crt-muted">
                                  <span>Parallelism</span>
                                  <span className="text-crt-amber">
                                    {hPt.activeWorkers ?? 1}{' '}
                                    {(hPt.activeWorkers ?? 1) === 1 ? 'thread' : 'threads'}
                                    {hPt.activeChunks && hPt.activeChunks > 1
                                      ? ` · ${hPt.activeChunks} streams`
                                      : ''}
                                  </span>
                                </div>
                              ) : null}
                              <div className="text-crt-text truncate" title={hPt.filename}>
                                {hPt.systemName} / {hPt.filename}
                              </div>
                              <div className="flex items-center justify-between text-crt-muted">
                                <span>Primary File</span>
                                <span className="text-crt-text">
                                  {formatBytes(hPt.bytesReceived)}
                                  {hPt.totalBytes ? ` / ${formatBytes(hPt.totalBytes)}` : ''}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {hasRunBandwidth && (
                  <div
                    data-subview-active={
                      effectiveBandwidthMode === 'runs' || !hasStreamBandwidth ? 'true' : 'false'
                    }
                    aria-hidden={effectiveBandwidthMode !== 'runs' && hasStreamBandwidth}
                    inert={
                      (effectiveBandwidthMode !== 'runs' && hasStreamBandwidth) || undefined
                    }
                    className="crt-deck-subview"
                  >
                    {(() => {
                      const maxRunBps = Math.max(
                        1024 * 256,
                        ...runBandwidthPoints.map((p) => p.avgBytesPerSec),
                      );
                      const count = runBandwidthPoints.length;
                      const slotW = PLOT_W / Math.max(1, count);
                      const barW = Math.min(24, Math.max(6, slotW * 0.58));

                      const runsActive =
                        activeSlide === 'bandwidth' &&
                        (effectiveBandwidthMode === 'runs' || !hasStreamBandwidth);
                      const activeHover = runsActive ? hoverState : null;
                      const hIdx =
                        activeHover !== null
                          ? Math.min(count - 1, Math.max(0, activeHover.index))
                          : null;
                      const hItem = hIdx !== null ? runBandwidthPoints[hIdx] : null;

                      return (
                        <div className="relative w-full h-full">
                          <svg
                            viewBox={`0 0 ${VB_W} ${VB_H}`}
                            className="w-full h-full overflow-visible cursor-crosshair"
                            aria-label="Per-run download throughput chart"
                            onPointerMove={(e) => handleSvgPointerMove(e, count, 'bar')}
                            onPointerLeave={() => setHoverState(null)}
                          >
                            {[0, 0.5, 1].map((frac) => {
                              const y = PAD_T + PLOT_H - frac * PLOT_H;
                              const mbps = ((frac * maxRunBps) / (1024 * 1024)).toFixed(1);
                              return (
                                <g key={frac}>
                                  <line
                                    x1={PAD_L}
                                    y1={y}
                                    x2={VB_W - PAD_R}
                                    y2={y}
                                    stroke="var(--color-crt-border)"
                                    strokeDasharray={frac === 0 ? undefined : '3 3'}
                                    strokeWidth="1"
                                  />
                                  <text
                                    x={PAD_L - 6}
                                    y={y + 3}
                                    textAnchor="end"
                                    fill="var(--color-crt-muted)"
                                    fontSize="8.5"
                                    fontFamily="var(--font-mono)"
                                  >
                                    {mbps}M
                                  </text>
                                </g>
                              );
                            })}

                            {runBandwidthPoints.map((pt, i) => {
                              const cx = PAD_L + (i + 0.5) * slotW;
                              const h = Math.max(
                                pt.avgBytesPerSec > 0 ? 2 : 0,
                                (pt.avgBytesPerSec / maxRunBps) * PLOT_H,
                              );
                              const isHovered = hIdx === i;
                              return (
                                <g key={pt.run.id}>
                                  {isHovered && (
                                    <rect
                                      x={PAD_L + i * slotW}
                                      y={PAD_T}
                                      width={slotW}
                                      height={PLOT_H}
                                      fill="var(--color-crt-elevated)"
                                      opacity="0.65"
                                    />
                                  )}
                                  <rect
                                    x={cx - barW / 2}
                                    y={PAD_T + PLOT_H - h}
                                    width={barW}
                                    height={h}
                                    rx={1.5}
                                    fill="var(--color-crt-phosphor)"
                                    fillOpacity={isHovered ? 1 : 0.78}
                                  />
                                  {(count <= 8 || i % 2 === 0 || i === count - 1) && (
                                    <text
                                      x={cx}
                                      y={VB_H - 4}
                                      textAnchor="middle"
                                      fill="var(--color-crt-muted)"
                                      fontSize="8.5"
                                      fontFamily="var(--font-mono)"
                                    >
                                      #{pt.run.id}
                                    </text>
                                  )}
                                </g>
                              );
                            })}
                          </svg>

                          {hItem && (
                            <div
                              data-side={tooltipSide}
                              className="crt-chart-tooltip pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-crt-muted border-b border-crt-border pb-1">
                                <span className="text-crt-text font-medium">
                                  Run #{hItem.run.id}
                                </span>
                                <span>{hItem.presentation.scopeLabel}</span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-crt-muted">Avg Speed</span>
                                <span className="text-crt-phosphor font-medium">
                                  {formatMbps(hItem.avgBytesPerSec)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-crt-muted">Mirrored</span>
                                <span className="text-crt-text">
                                  {formatBytes(hItem.run.bytesDownloaded)} ({hItem.run.downloadedCount})
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-crt-muted">Duration</span>
                                <span className="text-crt-text">
                                  {formatRunDuration(hItem.run.startedAt, hItem.run.finishedAt)}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* SLIDE 3: DOWNLOAD THREADS & ADAPTIVE BONUS BURST */}
          <div
            data-slide-state={resolveSlideState('threads')}
            aria-hidden={activeSlide !== 'threads'}
            inert={activeSlide !== 'threads' || undefined}
            className="crt-deck-slide"
          >
            {!hasThreadTimeline && !hasHourlyProfile ? (
              <div className="text-center space-y-1.5 py-6">
                <Cpu className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">
                  Awaiting download thread telemetry
                </p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  {burstTelemetry?.enabled
                    ? `Auto-Burst armed (${burstTelemetry.baseWorkers} base → up to ${burstTelemetry.maxBurstWorkers} threads). Active workers & bonus slots persist here across restarts.`
                    : `Fixed concurrency (${burstTelemetry?.baseWorkers ?? 2} threads). Queue downloads or enable Adaptive Burst in Settings to chart thread scaling.`}
                </p>
              </div>
            ) : (
              <div className="crt-deck-stage w-full h-full">
                {/* Subview A: Historical Download Threads Timeline */}
                {hasThreadTimeline && (
                  <div
                    data-subview-active={effectiveThreadsView === 'timeline' ? 'true' : 'false'}
                    aria-hidden={effectiveThreadsView !== 'timeline'}
                    inert={effectiveThreadsView !== 'timeline' || undefined}
                    className="crt-deck-subview"
                  >
                    {(() => {
                      const baseRef = burstTelemetry?.baseWorkers ?? threadHistory[threadHistory.length - 1]?.baseWorkers ?? 2;
                      const capRef = burstTelemetry?.maxBurstWorkers ?? threadHistory[threadHistory.length - 1]?.maxBurstWorkers ?? baseRef;
                      const maxThreads = Math.max(
                        4,
                        capRef,
                        ...threadHistory.map((s) => Math.max(s.activeWorkers, s.targetWorkers, s.baseWorkers)),
                      );
                      const yTicks = buildIntegerTicks(maxThreads);
                      const yTop = yTicks[yTicks.length - 1] ?? maxThreads;

                      const len = threadHistory.length;
                      const xFor = (i: number) =>
                        len <= 1 ? PAD_L + PLOT_W * 0.5 : PAD_L + (i / (len - 1)) * PLOT_W;
                      const yFor = (val: number) =>
                        PAD_T + PLOT_H - Math.min(1, Math.max(0, val / yTop)) * PLOT_H;

                      const activeLinePath =
                        len === 1
                          ? `M ${PAD_L},${yFor(threadHistory[0].activeWorkers).toFixed(1)} L ${VB_W - PAD_R},${yFor(threadHistory[0].activeWorkers).toFixed(1)}`
                          : d3
                              .line<AdaptiveBurstHistorySample>()
                              .x((_, i) => xFor(i))
                              .y((d) => yFor(d.activeWorkers))
                              .curve(d3.curveStepAfter)(threadHistory) || '';

                      const activeAreaPath =
                        len === 1
                          ? `M ${PAD_L},${PAD_T + PLOT_H} L ${PAD_L},${yFor(threadHistory[0].activeWorkers).toFixed(1)} L ${VB_W - PAD_R},${yFor(threadHistory[0].activeWorkers).toFixed(1)} L ${VB_W - PAD_R},${PAD_T + PLOT_H} Z`
                          : d3
                              .area<AdaptiveBurstHistorySample>()
                              .x((_, i) => xFor(i))
                              .y0(PAD_T + PLOT_H)
                              .y1((d) => yFor(d.activeWorkers))
                              .curve(d3.curveStepAfter)(threadHistory) || '';

                      const targetLinePath =
                        len === 1
                          ? `M ${PAD_L},${yFor(threadHistory[0].targetWorkers).toFixed(1)} L ${VB_W - PAD_R},${yFor(threadHistory[0].targetWorkers).toFixed(1)}`
                          : d3
                              .line<AdaptiveBurstHistorySample>()
                              .x((_, i) => xFor(i))
                              .y((d) => yFor(d.targetWorkers))
                              .curve(d3.curveStepAfter)(threadHistory) || '';

                      const bonusBandPath =
                        len === 1
                          ? threadHistory[0].targetWorkers > threadHistory[0].baseWorkers
                            ? `M ${PAD_L},${yFor(threadHistory[0].baseWorkers).toFixed(1)} L ${PAD_L},${yFor(threadHistory[0].targetWorkers).toFixed(1)} L ${VB_W - PAD_R},${yFor(threadHistory[0].targetWorkers).toFixed(1)} L ${VB_W - PAD_R},${yFor(threadHistory[0].baseWorkers).toFixed(1)} Z`
                            : ''
                          : d3
                              .area<AdaptiveBurstHistorySample>()
                              .x((_, i) => xFor(i))
                              .y0((d) => yFor(d.baseWorkers))
                              .y1((d) => yFor(Math.max(d.baseWorkers, d.targetWorkers)))
                              .curve(d3.curveStepAfter)(threadHistory) || '';

                      const timelineActive =
                        activeSlide === 'threads' && effectiveThreadsView === 'timeline';
                      const activeHover = timelineActive ? hoverState : null;
                      const hIdx =
                        activeHover !== null
                          ? Math.min(len - 1, Math.max(0, activeHover.index))
                          : null;
                      const hSample = hIdx !== null ? threadHistory[hIdx] : null;
                      const hX = hIdx !== null ? xFor(hIdx) : 0;
                      const hEventLabel = hSample ? formatBurstEventLabel(hSample.event) : null;

                      return (
                        <div className="relative w-full h-full">
                          <svg
                            viewBox={`0 0 ${VB_W} ${VB_H}`}
                            className="w-full h-full overflow-visible cursor-crosshair"
                            aria-label="Historical download threads and adaptive bonus burst chart"
                            onPointerMove={(e) => handleSvgPointerMove(e, len, 'line')}
                            onPointerLeave={() => setHoverState(null)}
                          >
                            <defs>
                              <linearGradient id="crtThreadsArea" x1="0" y1="0" x2="0" y2="1">
                                <stop
                                  offset="0%"
                                  stopColor="var(--color-crt-phosphor)"
                                  stopOpacity="0.22"
                                />
                                <stop
                                  offset="100%"
                                  stopColor="var(--color-crt-phosphor)"
                                  stopOpacity="0.02"
                                />
                              </linearGradient>
                              <linearGradient id="crtBonusBand" x1="0" y1="0" x2="0" y2="1">
                                <stop
                                  offset="0%"
                                  stopColor="var(--color-crt-amber)"
                                  stopOpacity="0.34"
                                />
                                <stop
                                  offset="100%"
                                  stopColor="var(--color-crt-amber)"
                                  stopOpacity="0.08"
                                />
                              </linearGradient>
                            </defs>

                            {/* Integer Y-Axis Gridlines */}
                            {yTicks.map((val) => {
                              const y = yFor(val);
                              return (
                                <g key={val}>
                                  <line
                                    x1={PAD_L}
                                    y1={y}
                                    x2={VB_W - PAD_R}
                                    y2={y}
                                    stroke="var(--color-crt-border)"
                                    strokeDasharray={val === 0 ? undefined : '3 3'}
                                    strokeWidth="1"
                                  />
                                  <text
                                    x={PAD_L - 6}
                                    y={y + 3}
                                    textAnchor="end"
                                    fill="var(--color-crt-muted)"
                                    fontSize="9"
                                    fontFamily="var(--font-mono)"
                                  >
                                    {val}t
                                  </text>
                                </g>
                              );
                            })}

                            {/* Baseline & Cap Reference Lines */}
                            <line
                              x1={PAD_L}
                              y1={yFor(baseRef)}
                              x2={VB_W - PAD_R}
                              y2={yFor(baseRef)}
                              stroke="var(--color-crt-muted)"
                              strokeOpacity="0.55"
                              strokeDasharray="4 3"
                              strokeWidth="1"
                            />
                            <text
                              x={VB_W - PAD_R - 2}
                              y={Math.max(PAD_T + 9, yFor(baseRef) - 3)}
                              textAnchor="end"
                              fill="var(--color-crt-muted)"
                              fontSize="8"
                              fontFamily="var(--font-mono)"
                            >
                              base {baseRef}
                            </text>

                            {burstTelemetry?.enabled && capRef > baseRef && (
                              <>
                                <line
                                  x1={PAD_L}
                                  y1={yFor(capRef)}
                                  x2={VB_W - PAD_R}
                                  y2={yFor(capRef)}
                                  stroke="var(--color-crt-amber)"
                                  strokeOpacity="0.35"
                                  strokeDasharray="2 3"
                                  strokeWidth="1"
                                />
                                <text
                                  x={VB_W - PAD_R - 2}
                                  y={Math.max(PAD_T + 9, yFor(capRef) + 10)}
                                  textAnchor="end"
                                  fill="var(--color-crt-amber)"
                                  fillOpacity="0.7"
                                  fontSize="8"
                                  fontFamily="var(--font-mono)"
                                >
                                  cap {capRef}
                                </text>
                              </>
                            )}

                            {/* X-Axis Timestamps */}
                            {(len === 1
                              ? [0]
                              : [0, Math.floor((len - 1) / 2), len - 1]
                            )
                              .filter((v, idx, arr) => arr.indexOf(v) === idx)
                              .map((idx) => (
                                <text
                                  key={idx}
                                  x={xFor(idx)}
                                  y={VB_H - 4}
                                  textAnchor={
                                    len === 1
                                      ? 'middle'
                                      : idx === 0
                                        ? 'start'
                                        : idx === len - 1
                                          ? 'end'
                                          : 'middle'
                                  }
                                  fill="var(--color-crt-muted)"
                                  fontSize="9"
                                  fontFamily="var(--font-mono)"
                                >
                                  {formatTimeShort(threadHistory[idx].timestamp)}
                                </text>
                              ))}

                            {/* Shaded Bonus Thread Band + Active Area + Step Traces */}
                            {bonusBandPath && <path d={bonusBandPath} fill="url(#crtBonusBand)" />}
                            <path d={activeAreaPath} fill="url(#crtThreadsArea)" />
                            <path
                              d={targetLinePath}
                              fill="none"
                              stroke="var(--color-crt-amber)"
                              strokeWidth="1.5"
                              strokeDasharray="4 2"
                              strokeOpacity="0.9"
                            />
                            <path
                              d={activeLinePath}
                              fill="none"
                              stroke="var(--color-crt-phosphor)"
                              strokeWidth="2"
                              className="crt-chart-trace-glow"
                            />

                            {/* Discrete Burst Event Markers */}
                            {threadHistory.map((pt, i) => {
                              if (!pt.event) return null;
                              const cx = xFor(i);
                              const cy = yFor(pt.targetWorkers);
                              if (pt.event === 'throttle' || pt.event === 'error') {
                                return (
                                  <g key={`ev-${i}`}>
                                    <line
                                      x1={cx}
                                      y1={PAD_T + PLOT_H}
                                      x2={cx}
                                      y2={Math.max(PAD_T, PAD_T + PLOT_H - 14)}
                                      stroke="var(--color-crt-crimson)"
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                    />
                                    <circle
                                      cx={cx}
                                      cy={cy}
                                      r="3.4"
                                      fill="var(--color-crt-crimson)"
                                      stroke="var(--color-crt-bg)"
                                      strokeWidth="1"
                                    />
                                  </g>
                                );
                              }
                              const fill =
                                pt.event === 'confirmed'
                                  ? 'var(--color-crt-phosphor)'
                                  : pt.event === 'probe'
                                    ? '#38bdf8'
                                    : 'var(--color-crt-amber)';
                              return (
                                <circle
                                  key={`ev-${i}`}
                                  cx={cx}
                                  cy={cy}
                                  r={pt.event === 'confirmed' ? 3.5 : 2.8}
                                  fill={fill}
                                  stroke="var(--color-crt-bg)"
                                  strokeWidth="1"
                                />
                              );
                            })}

                            {/* Endpoint live pulse */}
                            <circle
                              cx={len === 1 ? VB_W - PAD_R : xFor(len - 1)}
                              cy={yFor(threadHistory[len - 1].activeWorkers)}
                              r="2.75"
                              fill="var(--color-crt-phosphor)"
                              className="crt-chart-endpoint-pulse"
                            />

                            {/* Hover Crosshair */}
                            {hSample && (
                              <g pointerEvents="none">
                                <line
                                  x1={hX}
                                  y1={PAD_T}
                                  x2={hX}
                                  y2={PAD_T + PLOT_H}
                                  stroke="var(--color-crt-text)"
                                  strokeOpacity="0.5"
                                  strokeDasharray="2 2"
                                  strokeWidth="1"
                                />
                                <circle
                                  cx={hX}
                                  cy={yFor(hSample.targetWorkers)}
                                  r="3.8"
                                  fill="var(--color-crt-amber)"
                                  stroke="var(--color-crt-bg)"
                                  strokeWidth="1.4"
                                />
                                <circle
                                  cx={hX}
                                  cy={yFor(hSample.activeWorkers)}
                                  r="4.5"
                                  fill="var(--color-crt-phosphor)"
                                  stroke="var(--color-crt-bg)"
                                  strokeWidth="1.5"
                                />
                              </g>
                            )}
                          </svg>

                          {hSample && (
                            <div
                              data-side={tooltipSide}
                              className="crt-chart-tooltip crt-chart-tooltip-wide pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 text-crt-muted border-b border-crt-border pb-1">
                                <span>{formatTimeShort(hSample.timestamp)}</span>
                                <span
                                  className={
                                    hSample.phase === 'cooldown'
                                      ? 'text-crt-crimson font-semibold'
                                      : hSample.bonusWorkers > 0
                                        ? 'text-crt-amber font-semibold'
                                        : 'text-crt-phosphor font-semibold'
                                  }
                                >
                                  {formatBurstPhaseLabel(hSample.phase, hSample.bonusWorkers)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-crt-phosphor">Active Threads</span>
                                <span className="text-crt-text font-medium">
                                  {hSample.activeWorkers}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-crt-amber">Target Slots</span>
                                <span className="text-crt-text">
                                  {hSample.targetWorkers} ({hSample.baseWorkers} base
                                  {hSample.bonusWorkers > 0
                                    ? ` + ${hSample.bonusWorkers} bonus`
                                    : ''}
                                  )
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-crt-muted">
                                <span>Chunks / Speed</span>
                                <span className="text-crt-text">
                                  {hSample.effectiveChunks}x · {formatMbps(hSample.bytesPerSec)}
                                </span>
                              </div>
                              {hEventLabel && (
                                <div
                                  className={`pt-0.5 border-t border-crt-border font-medium ${
                                    hSample.event === 'throttle' || hSample.event === 'error'
                                      ? 'text-crt-crimson'
                                      : hSample.event === 'confirmed'
                                        ? 'text-crt-phosphor'
                                        : 'text-crt-amber'
                                  }`}
                                >
                                  {hEventLabel}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Subview B: 24-Hour Local-Time Bonus Slot Profile */}
                <div
                  data-subview-active={effectiveThreadsView === 'hourly' ? 'true' : 'false'}
                  aria-hidden={effectiveThreadsView !== 'hourly'}
                  inert={effectiveThreadsView !== 'hourly' || undefined}
                  className="crt-deck-subview"
                >
                  {(() => {
                    const baseRef = burstTelemetry?.baseWorkers ?? 2;
                    const capRef = burstTelemetry?.maxBurstWorkers ?? Math.max(baseRef, 6);
                    const maxHourWorkers = Math.max(
                      4,
                      capRef,
                      ...localHourlySlots.map((s) => s.peakWorkers),
                    );
                    const yTicks = buildIntegerTicks(maxHourWorkers);
                    const yTop = yTicks[yTicks.length - 1] ?? maxHourWorkers;
                    const yFor = (val: number) =>
                      PAD_T + PLOT_H - Math.min(1, Math.max(0, val / yTop)) * PLOT_H;

                    const slotW = PLOT_W / 24;
                    const barW = Math.max(4, slotW * 0.68);
                    const currentLocalHour = new Date().getHours();

                    const hourlyActive =
                      activeSlide === 'threads' && effectiveThreadsView === 'hourly';
                    const activeHover = hourlyActive ? hoverState : null;
                    const hIdx =
                      activeHover !== null
                        ? Math.min(23, Math.max(0, activeHover.index))
                        : null;
                    const hSlot = hIdx !== null ? localHourlySlots[hIdx] : null;

                    return (
                      <div className="relative w-full h-full">
                        <svg
                          viewBox={`0 0 ${VB_W} ${VB_H}`}
                          className="w-full h-full overflow-visible cursor-crosshair"
                          aria-label="24-hour local-time bonus thread profile chart"
                          onPointerMove={(e) => handleSvgPointerMove(e, 24, 'bar')}
                          onPointerLeave={() => setHoverState(null)}
                        >
                          {yTicks.map((val) => {
                            const y = yFor(val);
                            return (
                              <g key={val}>
                                <line
                                  x1={PAD_L}
                                  y1={y}
                                  x2={VB_W - PAD_R}
                                  y2={y}
                                  stroke="var(--color-crt-border)"
                                  strokeDasharray={val === 0 ? undefined : '3 3'}
                                  strokeWidth="1"
                                />
                                <text
                                  x={PAD_L - 6}
                                  y={y + 3}
                                  textAnchor="end"
                                  fill="var(--color-crt-muted)"
                                  fontSize="9"
                                  fontFamily="var(--font-mono)"
                                >
                                  {val}t
                                </text>
                              </g>
                            );
                          })}

                          {/* Baseline reference */}
                          <line
                            x1={PAD_L}
                            y1={yFor(baseRef)}
                            x2={VB_W - PAD_R}
                            y2={yFor(baseRef)}
                            stroke="var(--color-crt-muted)"
                            strokeOpacity="0.6"
                            strokeDasharray="4 3"
                            strokeWidth="1"
                          />

                          {localHourlySlots.map((slot, i) => {
                            const cx = PAD_L + (i + 0.5) * slotW;
                            const isHovered = hIdx === i;
                            const isCurrentHour = slot.localHour === currentLocalHour;
                            const baseBarTop = yFor(Math.min(slot.peakWorkers, baseRef));
                            const baseBarH = Math.max(0, PAD_T + PLOT_H - baseBarTop);
                            const peakTop = yFor(slot.peakWorkers);
                            const bonusBarH = Math.max(0, baseBarTop - peakTop);

                            return (
                              <g key={slot.localHour}>
                                {isHovered && (
                                  <rect
                                    x={PAD_L + i * slotW}
                                    y={PAD_T}
                                    width={slotW}
                                    height={PLOT_H}
                                    fill="var(--color-crt-elevated)"
                                    opacity="0.7"
                                  />
                                )}
                                {!slot.hasData ? (
                                  <rect
                                    x={cx - barW / 2}
                                    y={PAD_T + PLOT_H - 2}
                                    width={barW}
                                    height={2}
                                    rx={1}
                                    fill="var(--color-crt-border-strong)"
                                    fillOpacity={isHovered ? 0.9 : 0.45}
                                  />
                                ) : (
                                  <>
                                    {baseBarH > 0 && (
                                      <rect
                                        x={cx - barW / 2}
                                        y={baseBarTop}
                                        width={barW}
                                        height={baseBarH}
                                        rx={bonusBarH > 0 ? 0 : 1.5}
                                        fill={
                                          slot.health === 'throttled'
                                            ? 'var(--color-crt-crimson)'
                                            : 'var(--color-crt-phosphor-dim)'
                                        }
                                        fillOpacity={isHovered ? 1 : 0.78}
                                      />
                                    )}
                                    {bonusBarH > 0 && (
                                      <rect
                                        x={cx - barW / 2}
                                        y={peakTop}
                                        width={barW}
                                        height={bonusBarH}
                                        rx={1.5}
                                        fill={
                                          slot.health === 'mixed'
                                            ? 'var(--color-crt-amber)'
                                            : 'var(--color-crt-phosphor)'
                                        }
                                        fillOpacity={isHovered ? 1 : 0.92}
                                      />
                                    )}
                                  </>
                                )}
                                {(i % 3 === 0 || isCurrentHour) && (
                                  <text
                                    x={cx}
                                    y={VB_H - 4}
                                    textAnchor="middle"
                                    fill={
                                      isCurrentHour
                                        ? 'var(--color-crt-phosphor)'
                                        : 'var(--color-crt-muted)'
                                    }
                                    fontWeight={isCurrentHour ? '600' : '400'}
                                    fontSize="8.5"
                                    fontFamily="var(--font-mono)"
                                  >
                                    {slot.label}
                                  </text>
                                )}
                              </g>
                            );
                          })}
                        </svg>

                        {hSlot && (
                          <div
                            data-side={tooltipSide}
                            className="crt-chart-tooltip crt-chart-tooltip-wide pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-crt-muted border-b border-crt-border pb-1">
                              <span className="text-crt-text font-semibold">
                                {hSlot.rangeLabel} local
                              </span>
                              <span className="text-[10px]">UTC {String(hSlot.utcHour).padStart(2, '0')}h</span>
                            </div>
                            {!hSlot.hasData ? (
                              <div className="text-crt-muted">
                                No burst probes recorded in this hour yet.
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center justify-between">
                                  <span className="text-crt-phosphor">Peak Threads</span>
                                  <span className="text-crt-text font-medium">
                                    {hSlot.peakWorkers}
                                    {hSlot.bonusPeak > 0 ? ` (+${hSlot.bonusPeak} bonus)` : ''}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-crt-muted">+1 Confirmed / Throttles</span>
                                  <span>
                                    <span className="text-crt-phosphor">{hSlot.successProbes}</span>
                                    {' / '}
                                    <span
                                      className={
                                        hSlot.throttleHits > 0
                                          ? 'text-crt-crimson'
                                          : 'text-crt-text'
                                      }
                                    >
                                      {hSlot.throttleHits}
                                    </span>
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-crt-muted">
                                  <span>Probe Pace</span>
                                  <span className="text-crt-amber">
                                    {hSlot.pacingWindowSec === 60
                                      ? '60s (fast hour)'
                                      : hSlot.pacingWindowSec === 150
                                        ? '150s (busy hour)'
                                        : '90s (standard)'}
                                  </span>
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>

          {/* SLIDE 4: RELIABILITY & GUARDRAILS */}
          <div
            data-slide-state={resolveSlideState('health')}
            aria-hidden={activeSlide !== 'health'}
            inert={activeSlide !== 'health' || undefined}
            className="crt-deck-slide"
          >
            {rollingReliability.length < 2 ? (
              <div className="text-center space-y-1.5 py-6">
                <ShieldCheck className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">
                  Awaiting HTTP reliability telemetry
                </p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Rolling HTTP 200 success rate, 429/503 throttle defense, and mirror cooldown traces appear as requests complete.
                </p>
              </div>
            ) : (
              (() => {
                const xScale = d3
                  .scaleLinear()
                  .domain([0, Math.max(1, rollingReliability.length - 1)])
                  .range([PAD_L, VB_W - PAD_R]);
                const yScale = d3.scaleLinear().domain([0, 100]).range([PAD_T + PLOT_H, PAD_T]);

                const okLinePath =
                  d3
                    .line<(typeof rollingReliability)[number]>()
                    .x((_, i) => xScale(i))
                    .y((d) => yScale(d.okPct))
                    .curve(d3.curveMonotoneX)(rollingReliability) || '';
                const okAreaPath =
                  d3
                    .area<(typeof rollingReliability)[number]>()
                    .x((_, i) => xScale(i))
                    .y0(PAD_T + PLOT_H)
                    .y1((d) => yScale(d.okPct))
                    .curve(d3.curveMonotoneX)(rollingReliability) || '';

                const activeHover = activeSlide === 'health' ? hoverState : null;
                const hIdx =
                  activeHover !== null
                    ? Math.min(rollingReliability.length - 1, Math.max(0, activeHover.index))
                    : null;
                const hPt = hIdx !== null ? rollingReliability[hIdx] : null;
                const hX = hIdx !== null ? xScale(hIdx) : 0;

                return (
                  <div className="relative w-full h-full">
                    <svg
                      viewBox={`0 0 ${VB_W} ${VB_H}`}
                      className="w-full h-full overflow-visible cursor-crosshair"
                      aria-label="HTTP request reliability and throttle health chart"
                      onPointerMove={(e) =>
                        handleSvgPointerMove(e, rollingReliability.length, 'line')
                      }
                      onPointerLeave={() => setHoverState(null)}
                    >
                      <defs>
                        <linearGradient id="crtHealthArea" x1="0" y1="0" x2="0" y2="1">
                          <stop
                            offset="0%"
                            stopColor="var(--color-crt-phosphor)"
                            stopOpacity="0.22"
                          />
                          <stop
                            offset="100%"
                            stopColor="var(--color-crt-phosphor)"
                            stopOpacity="0.0"
                          />
                        </linearGradient>
                      </defs>

                      {[0, 50, 100].map((pct) => {
                        const y = yScale(pct);
                        return (
                          <g key={pct}>
                            <line
                              x1={PAD_L}
                              y1={y}
                              x2={VB_W - PAD_R}
                              y2={y}
                              stroke="var(--color-crt-border)"
                              strokeDasharray={pct === 0 ? undefined : '3 3'}
                              strokeWidth="1"
                            />
                            <text
                              x={PAD_L - 6}
                              y={y + 3}
                              textAnchor="end"
                              fill="var(--color-crt-muted)"
                              fontSize="8.5"
                              fontFamily="var(--font-mono)"
                            >
                              {pct}%
                            </text>
                          </g>
                        );
                      })}

                      {[
                        0,
                        Math.floor((rollingReliability.length - 1) / 2),
                        rollingReliability.length - 1,
                      ]
                        .filter((v, idx, arr) => arr.indexOf(v) === idx)
                        .map((idx) => (
                          <text
                            key={idx}
                            x={xScale(idx)}
                            y={VB_H - 4}
                            textAnchor={
                              idx === 0
                                ? 'start'
                                : idx === rollingReliability.length - 1
                                  ? 'end'
                                  : 'middle'
                            }
                            fill="var(--color-crt-muted)"
                            fontSize="9"
                            fontFamily="var(--font-mono)"
                          >
                            {formatTimeShort(rollingReliability[idx].timestamp)}
                          </text>
                        ))}

                      <path d={okAreaPath} fill="url(#crtHealthArea)" />
                      <path
                        d={okLinePath}
                        fill="none"
                        stroke="var(--color-crt-phosphor)"
                        strokeWidth="2"
                        className="crt-chart-trace-glow"
                      />

                      {rollingReliability.map((pt, idx) =>
                        pt.throttled ? (
                          <line
                            key={`thr-${idx}`}
                            x1={xScale(idx)}
                            y1={PAD_T + PLOT_H}
                            x2={xScale(idx)}
                            y2={PAD_T + PLOT_H - 18}
                            stroke="var(--color-crt-crimson)"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                        ) : null,
                      )}

                      {hPt && hIdx !== null && (
                        <g pointerEvents="none">
                          <line
                            x1={hX}
                            y1={PAD_T}
                            x2={hX}
                            y2={PAD_T + PLOT_H}
                            stroke="var(--color-crt-text)"
                            strokeOpacity="0.45"
                            strokeDasharray="2 2"
                            strokeWidth="1"
                          />
                          <circle
                            cx={hX}
                            cy={yScale(hPt.okPct)}
                            r="4.2"
                            fill={
                              hPt.throttled
                                ? 'var(--color-crt-crimson)'
                                : 'var(--color-crt-phosphor)'
                            }
                            stroke="var(--color-crt-bg)"
                            strokeWidth="1.5"
                          />
                        </g>
                      )}
                    </svg>

                    {hPt && (
                      <div
                        data-side={tooltipSide}
                        className="crt-chart-tooltip pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                      >
                        <div className="flex items-center justify-between text-crt-muted border-b border-crt-border pb-1">
                          <span>{formatTimeShort(hPt.timestamp)}</span>
                          <span
                            className={
                              hPt.throttled ? 'text-crt-crimson' : 'text-crt-phosphor'
                            }
                          >
                            {hPt.throttled ? 'THROTTLED' : '200 OK'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-phosphor">Window OK Rate</span>
                          <span className="text-crt-text font-medium">{hPt.okPct}%</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Throttle Hits (12r)</span>
                          <span
                            className={
                              hPt.throttledInWindow > 0 ? 'text-crt-crimson' : 'text-crt-text'
                            }
                          >
                            {hPt.throttledInWindow} / {hPt.windowLen}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-amber">Active Pacing</span>
                          <span className="text-crt-text">{hPt.delayMs} ms</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>

          {/* SLIDE 5: OUTCOMES (SYNC & QUEUE RUNS STACKED BARS + VOLUME) */}
          <div
            data-slide-state={resolveSlideState('outcomes')}
            aria-hidden={activeSlide !== 'outcomes'}
            inert={activeSlide !== 'outcomes' || undefined}
            className="crt-deck-slide"
          >
            {chronologicalRuns.length === 0 ? (
              <div className="text-center space-y-1.5 py-6">
                <Clock className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">No sync or queue runs recorded yet</p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Queue downloads, retries, dry runs, and sync passes will plot saved, skipped, and failed item stacks here.
                </p>
              </div>
            ) : (
              (() => {
                const presentedRuns = chronologicalRuns.map((run) => ({
                  run,
                  pres: describeSyncRunForTelemetry(run),
                }));
                const count = presentedRuns.length;
                const maxStack = Math.max(
                  1,
                  ...presentedRuns.map((entry) => entry.pres.totalBarCount),
                );
                const maxBytes = Math.max(1, ...chronologicalRuns.map((r) => r.bytesDownloaded));
                const slotW = PLOT_W / count;
                const barW = Math.min(24, Math.max(6, slotW * 0.58));

                const byteLinePts = chronologicalRuns.map((r, i) => {
                  const cx = PAD_L + (i + 0.5) * slotW;
                  const y = PAD_T + PLOT_H - (r.bytesDownloaded / maxBytes) * (PLOT_H * 0.88);
                  return `${cx.toFixed(1)},${y.toFixed(1)}`;
                });

                const activeHover = activeSlide === 'outcomes' ? hoverState : null;
                const hIdx =
                  activeHover !== null
                    ? Math.min(count - 1, Math.max(0, activeHover.index))
                    : null;
                const hEntry = hIdx !== null ? presentedRuns[hIdx] : null;

                return (
                  <div className="relative w-full h-full">
                    <svg
                      viewBox={`0 0 ${VB_W} ${VB_H}`}
                      className="w-full h-full overflow-visible cursor-crosshair"
                      aria-label="Sync and queue run outcomes stacked bar chart"
                      onPointerMove={(e) => handleSvgPointerMove(e, count, 'bar')}
                      onPointerLeave={() => setHoverState(null)}
                    >
                      {[0, 0.5, 1].map((frac) => {
                        const y = PAD_T + PLOT_H - frac * PLOT_H;
                        return (
                          <g key={frac}>
                            <line
                              x1={PAD_L}
                              y1={y}
                              x2={VB_W - PAD_R}
                              y2={y}
                              stroke="var(--color-crt-border)"
                              strokeDasharray={frac === 0 ? undefined : '3 3'}
                              strokeWidth="1"
                            />
                            <text
                              x={PAD_L - 6}
                              y={y + 3}
                              textAnchor="end"
                              fill="var(--color-crt-muted)"
                              fontSize="8.5"
                              fontFamily="var(--font-mono)"
                            >
                              {Math.round(frac * maxStack)}
                            </text>
                          </g>
                        );
                      })}

                      {presentedRuns.map(({ run: r, pres }, i) => {
                        const cx = PAD_L + (i + 0.5) * slotW;
                        const dlH = (r.downloadedCount / maxStack) * PLOT_H;
                        const skH = (pres.alreadyOnDiskCount / maxStack) * PLOT_H;
                        const flH = (r.failedCount / maxStack) * PLOT_H;
                        const dryH =
                          pres.isDry && pres.wouldDownloadCount > 0
                            ? (pres.wouldDownloadCount / maxStack) * PLOT_H
                            : 0;
                        const isHovered = hIdx === i;

                        let curY = PAD_T + PLOT_H;
                        return (
                          <g key={r.id}>
                            {isHovered && (
                              <rect
                                x={PAD_L + i * slotW}
                                y={PAD_T}
                                width={slotW}
                                height={PLOT_H}
                                fill="var(--color-crt-elevated)"
                                opacity="0.7"
                              />
                            )}
                            {dlH > 0 && (
                              <rect
                                x={cx - barW / 2}
                                y={(curY -= dlH)}
                                width={barW}
                                height={dlH}
                                fill="var(--color-crt-phosphor)"
                              />
                            )}
                            {skH > 0 && (
                              <rect
                                x={cx - barW / 2}
                                y={(curY -= skH)}
                                width={barW}
                                height={skH}
                                fill="var(--color-crt-border-strong)"
                              />
                            )}
                            {flH > 0 && (
                              <rect
                                x={cx - barW / 2}
                                y={(curY -= flH)}
                                width={barW}
                                height={flH}
                                fill="var(--color-crt-crimson)"
                              />
                            )}
                            {dryH > 0 && (
                              <rect
                                x={cx - barW / 2}
                                y={(curY -= dryH)}
                                width={barW}
                                height={dryH}
                                fill="none"
                                stroke="var(--color-crt-amber)"
                                strokeDasharray="2 2"
                                strokeWidth="1.2"
                              />
                            )}
                            {(count <= 8 || i % 2 === 0 || i === count - 1) && (
                              <text
                                x={cx}
                                y={VB_H - 4}
                                textAnchor="middle"
                                fill="var(--color-crt-muted)"
                                fontSize="8.5"
                                fontFamily="var(--font-mono)"
                              >
                                #{r.id}
                              </text>
                            )}
                          </g>
                        );
                      })}

                      {chronologicalRuns.some((r) => r.bytesDownloaded > 0) && count >= 2 && (
                        <polyline
                          fill="none"
                          stroke="var(--color-crt-amber)"
                          strokeWidth="1.5"
                          points={byteLinePts.join(' ')}
                        />
                      )}

                      {hEntry && hIdx !== null && hEntry.run.bytesDownloaded > 0 && (
                        <circle
                          cx={PAD_L + (hIdx + 0.5) * slotW}
                          cy={
                            PAD_T +
                            PLOT_H -
                            (hEntry.run.bytesDownloaded / maxBytes) * (PLOT_H * 0.88)
                          }
                          r="3.5"
                          fill="var(--color-crt-amber)"
                          stroke="var(--color-crt-bg)"
                          strokeWidth="1.5"
                        />
                      )}
                    </svg>

                    {hEntry && (
                      <div
                        data-side={tooltipSide}
                        className="crt-chart-tooltip crt-chart-tooltip-wide pointer-events-none absolute top-2 z-20 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-crt-muted border-b border-crt-border pb-1">
                          <span className="text-crt-text font-semibold truncate">
                            Run #{hEntry.run.id} · {hEntry.pres.scopeLabel}
                            {hEntry.pres.isDry ? ' (dry-run)' : ''}
                          </span>
                          <span className="shrink-0">
                            {formatRunDuration(hEntry.run.startedAt, hEntry.run.finishedAt)}
                          </span>
                        </div>
                        {hEntry.pres.isDry ? (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="text-crt-amber">Would Download</span>
                              <span className="text-crt-text">
                                {hEntry.pres.wouldDownloadCount.toLocaleString()}
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-crt-muted">Already on Disk</span>
                              <span className="text-crt-text">
                                {hEntry.pres.alreadyOnDiskCount.toLocaleString()}
                              </span>
                            </div>
                            {hEntry.pres.estimatedBytes > 0 && (
                              <div className="flex items-center justify-between">
                                <span className="text-crt-muted">Est. Size</span>
                                <span className="text-crt-amber">
                                  ~{formatBytes(hEntry.pres.estimatedBytes)}
                                </span>
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="text-crt-phosphor">Downloaded</span>
                              <span className="text-crt-text">
                                {hEntry.run.downloadedCount.toLocaleString()}
                              </span>
                            </div>
                            {hEntry.run.skippedCount > 0 && (
                              <div className="flex items-center justify-between">
                                <span className="text-crt-muted">Skipped (Disk)</span>
                                <span className="text-crt-text">
                                  {hEntry.run.skippedCount.toLocaleString()}
                                </span>
                              </div>
                            )}
                          </>
                        )}
                        {hEntry.run.failedCount > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-crt-crimson">Failed</span>
                            <span className="text-crt-crimson font-medium">
                              {hEntry.run.failedCount}
                            </span>
                          </div>
                        )}
                        {hEntry.run.rateLimitHits > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-crt-muted">Throttle Hits</span>
                            <span className="text-crt-amber">{hEntry.run.rateLimitHits}</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between border-t border-crt-border pt-1">
                          <span className="text-crt-amber">
                            {hEntry.pres.isDry ? 'Status' : 'Bytes Saved'}
                          </span>
                          <span className="text-crt-text">
                            {hEntry.pres.isDry
                              ? hEntry.run.status
                              : formatBytes(hEntry.run.bytesDownloaded)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>

          {/* SLIDE 6: CATALOG INDEX, QUEUE & DEVICE COVERAGE */}
          <div
            data-slide-state={resolveSlideState('index')}
            aria-hidden={activeSlide !== 'index'}
            inert={activeSlide !== 'index' || undefined}
            className="crt-deck-slide"
          >
            {status.totals.totalCatalogItems === 0 ? (
              <div className="text-center space-y-1.5 py-6">
                <Database className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">Catalog Indexer Standby</p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Configure RetroGameTalk credentials or run the Catalog Indexer to track library, queue, and device coverage here.
                </p>
              </div>
            ) : (
              (() => {
                const total = Math.max(1, status.totals.totalCatalogItems);
                const mirroredCnt = status.totals.downloadedItems + status.totals.skippedItems;
                const queuedCnt = status.totals.queuedItems;
                const availCnt = status.totals.availableItems;
                const failCnt = status.totals.failedItems;
                const mirroredPct = (mirroredCnt / total) * 100;
                const queuedPct = (queuedCnt / total) * 100;
                const availPct = (availCnt / total) * 100;
                const failPct = (failCnt / total) * 100;

                const activeHover = activeSlide === 'index' ? hoverState : null;
                const hIdx = activeHover?.index ?? null;
                const hSys = hIdx !== null ? indexCoverageSystems[hIdx] : null;

                return (
                  <div
                    className="relative w-full h-full flex flex-col gap-2"
                    onPointerLeave={() => setHoverState(null)}
                  >
                    {/* Overall Library Composition Strip */}
                    <div className="px-1.5 pt-0.5 space-y-1 shrink-0">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className="text-crt-text font-medium">
                          Library Mirrored:{' '}
                          <span className="text-crt-phosphor">{mirroredPct.toFixed(1)}%</span>
                        </span>
                        <span className="text-crt-muted">
                          {mirroredCnt.toLocaleString()} /{' '}
                          {status.totals.totalCatalogItems.toLocaleString()}
                        </span>
                      </div>
                      <div className="h-2 w-full bg-crt-surface border border-crt-border rounded-xs overflow-hidden flex">
                        {mirroredPct > 0 && (
                          <div
                            className="h-full transition-all duration-300"
                            style={{
                              width: `${mirroredPct}%`,
                              backgroundColor: 'var(--color-crt-phosphor)',
                            }}
                          />
                        )}
                        {queuedPct > 0 && (
                          <div
                            className="h-full bg-sky-400 transition-all duration-300"
                            style={{ width: `${queuedPct}%` }}
                          />
                        )}
                        {availPct > 0 && (
                          <div
                            className="h-full transition-all duration-300"
                            style={{
                              width: `${availPct}%`,
                              backgroundColor: 'var(--color-crt-border-strong)',
                              opacity: 0.65,
                            }}
                          />
                        )}
                        {failPct > 0 && (
                          <div
                            className="h-full transition-all duration-300"
                            style={{
                              width: `${failPct}%`,
                              backgroundColor: 'var(--color-crt-crimson)',
                            }}
                          />
                        )}
                      </div>
                    </div>

                    {/* Per-Console Mirrored vs Queued vs Failed Progress Rows */}
                    <div className="flex-1 overflow-y-auto pr-1 space-y-1">
                      {indexCoverageSystems.map((sys, idx) => {
                        const sysMirrored = sys.downloadedItems + sys.skippedItems;
                        const sysTotal = Math.max(1, sys.totalItems);
                        const sysMirPct = (sysMirrored / sysTotal) * 100;
                        const sysQueuePct = (sys.queuedItems / sysTotal) * 100;
                        const sysFailPct = (sys.failedItems / sysTotal) * 100;
                        const hovered = hIdx === idx;
                        return (
                          <div
                            key={sys.systemName}
                            onPointerEnter={() =>
                              setHoverState({
                                index: idx,
                                normX: 0.5,
                                normY: idx / Math.max(1, indexCoverageSystems.length),
                              })
                            }
                            className={`px-2 py-1 rounded transition-colors duration-200 cursor-crosshair ${
                              hovered ? 'bg-crt-elevated' : 'hover:bg-crt-elevated/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums mb-0.5">
                              <span className="text-crt-text font-medium truncate">
                                {sys.systemName}
                              </span>
                              <span className="text-crt-muted shrink-0">
                                <span className="text-crt-phosphor">{sysMirrored}</span>/
                                {sys.totalItems} ({sysMirPct.toFixed(0)}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-crt-surface rounded-xs overflow-hidden flex">
                              <div
                                className="h-full transition-all duration-300"
                                style={{
                                  width: `${Math.max(sysMirrored > 0 ? 1.5 : 0, sysMirPct)}%`,
                                  backgroundColor: 'var(--color-crt-phosphor)',
                                }}
                              />
                              {sysQueuePct > 0 && (
                                <div
                                  className="h-full bg-sky-400 transition-all duration-300"
                                  style={{ width: `${Math.max(1, sysQueuePct)}%` }}
                                />
                              )}
                              {sysFailPct > 0 && (
                                <div
                                  className="h-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(1, sysFailPct)}%`,
                                    backgroundColor: 'var(--color-crt-crimson)',
                                  }}
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {hSys && (
                      <div className="crt-chart-tooltip-static pointer-events-none absolute bottom-2 right-2 z-20 w-56 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1">
                        <div className="flex items-center justify-between border-b border-crt-border pb-1">
                          <span className="text-crt-text font-semibold truncate">
                            {hSys.systemName}
                          </span>
                          <span className="text-crt-phosphor shrink-0">
                            {(
                              ((hSys.downloadedItems + hSys.skippedItems) /
                                Math.max(1, hSys.totalItems)) *
                              100
                            ).toFixed(1)}
                            %
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-phosphor">Mirrored</span>
                          <span className="text-crt-text">
                            {(hSys.downloadedItems + hSys.skippedItems).toLocaleString()}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Available / Queued</span>
                          <span className="text-crt-text">
                            {hSys.availableItems.toLocaleString()} /{' '}
                            <span className="text-sky-400">{hSys.queuedItems.toLocaleString()}</span>
                          </span>
                        </div>
                        {hSys.failedItems > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-crt-crimson">Failed / Partial</span>
                            <span className="text-crt-crimson">{hSys.failedItems}</span>
                          </div>
                        )}
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Installed on Devices</span>
                          <span className="text-crt-text">
                            {hSys.installedItems.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>

          {/* SLIDE 7: CONSOLES STORAGE FOOTPRINT */}
          <div
            data-slide-state={resolveSlideState('consoles')}
            aria-hidden={activeSlide !== 'consoles'}
            inert={activeSlide !== 'consoles' || undefined}
            className="crt-deck-slide"
          >
            {rankedSystems.length === 0 ? (
              <div className="text-center space-y-1.5 py-6">
                <HardDrive className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">No mirrored console storage yet</p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Console storage breakdown populates automatically once releases are indexed and mirrored.
                </p>
              </div>
            ) : (
              (() => {
                const totalBytesAll = Math.max(
                  1,
                  rankedSystems.reduce((acc, s) => acc + s.totalBytes, 0),
                );
                const maxSysBytes = Math.max(1, rankedSystems[0]?.totalBytes || 1);
                const maxSysItems = Math.max(1, ...rankedSystems.map((s) => s.totalItems));
                const useBytes = rankedSystems.some((s) => s.totalBytes > 0);
                const activeHover = activeSlide === 'consoles' ? hoverState : null;
                const hIdx = activeHover?.index ?? null;
                const hSys = hIdx !== null ? rankedSystems[hIdx] : null;

                return (
                  <div
                    className="relative w-full h-full flex flex-col"
                    onPointerLeave={() => setHoverState(null)}
                  >
                    <div className="flex-1 overflow-y-auto pr-1 space-y-1.5">
                      {rankedSystems.map((sys, idx) => {
                        const pctWidth = useBytes
                          ? (sys.totalBytes / maxSysBytes) * 100
                          : (sys.totalItems / maxSysItems) * 100;
                        const sharePct = useBytes
                          ? ((sys.totalBytes / totalBytesAll) * 100).toFixed(1)
                          : (
                              (sys.totalItems / Math.max(1, status.totals.totalCatalogItems)) *
                              100
                            ).toFixed(1);
                        const hovered = hIdx === idx;

                        return (
                          <div
                            key={sys.systemName}
                            onPointerEnter={() =>
                              setHoverState({
                                index: idx,
                                normX: 0.5,
                                normY: idx / Math.max(1, rankedSystems.length),
                              })
                            }
                            className={`px-2 py-1 rounded transition-colors duration-200 cursor-crosshair ${
                              hovered ? 'bg-crt-elevated' : 'hover:bg-crt-elevated/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums mb-1">
                              <span className="text-crt-text truncate font-medium">
                                {sys.systemName}
                              </span>
                              <span className="text-crt-muted shrink-0">
                                {useBytes ? formatBytes(sys.totalBytes) : `${sys.totalItems} items`}{' '}
                                · <span className="text-crt-phosphor">{sharePct}%</span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-crt-surface rounded-xs overflow-hidden">
                              <div
                                className="h-full transition-all duration-300 ease-out"
                                style={{
                                  width: `${Math.max(2, pctWidth)}%`,
                                  backgroundColor: hovered
                                    ? 'var(--color-crt-phosphor)'
                                    : 'var(--color-crt-phosphor-dim)',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {hSys && (
                      <div className="crt-chart-tooltip-static pointer-events-none absolute bottom-2 right-2 z-20 w-56 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1">
                        <div className="flex items-center justify-between border-b border-crt-border pb-1">
                          <span className="text-crt-text font-semibold truncate">
                            {hSys.systemName}
                          </span>
                          <span className="text-crt-phosphor shrink-0">
                            {useBytes
                              ? `${((hSys.totalBytes / totalBytesAll) * 100).toFixed(1)}%`
                              : `${hSys.totalItems} rel`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Disk Size</span>
                          <span className="text-crt-text">
                            {formatBytes(hSys.totalBytes)}
                            {hSys.mirroredFiles > 0 ? ` (${hSys.mirroredFiles} files)` : ''}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Mirrored</span>
                          <span className="text-crt-phosphor">
                            {hSys.downloadedItems + hSys.skippedItems} / {hSys.totalItems}
                          </span>
                        </div>
                        {hSys.queuedItems > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-crt-muted">Queued</span>
                            <span className="text-sky-400">{hSys.queuedItems}</span>
                          </div>
                        )}
                        {hSys.installedItems > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-crt-muted">Installed on Devices</span>
                            <span className="text-crt-text">{hSys.installedItems}</span>
                          </div>
                        )}
                        {hSys.failedItems > 0 && (
                          <div className="flex items-center justify-between">
                            <span className="text-crt-crimson">Failed / Partial</span>
                            <span className="text-crt-crimson">{hSys.failedItems}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>

          {/* SLIDE 8: RELEASE TYPES & TAGS */}
          <div
            data-slide-state={resolveSlideState('types')}
            aria-hidden={activeSlide !== 'types'}
            inert={activeSlide !== 'types' || undefined}
            className="crt-deck-slide"
          >
            {releaseTypesData.rows.length === 0 ? (
              <div className="text-center space-y-1.5 py-6">
                <Gamepad2 className="h-5 w-5 text-crt-muted mx-auto" />
                <p className="text-xs text-crt-text font-medium">No categorized release tags yet</p>
                <p className="text-xs text-crt-muted max-w-xs mx-auto">
                  Translations, ROM hacks, ports, homebrew, and retail releases will break down here once indexed.
                </p>
              </div>
            ) : (
              (() => {
                const { rows, usingDownloadedOnly } = releaseTypesData;
                const denomCount = usingDownloadedOnly
                  ? Math.max(1, status.totals.downloadedItems + status.totals.skippedItems)
                  : Math.max(1, status.totals.totalCatalogItems);
                const maxCount = Math.max(
                  1,
                  ...rows.map((r) => (usingDownloadedOnly ? r.downloadedItems : r.totalItems)),
                );
                const activeHover = activeSlide === 'types' ? hoverState : null;
                const hIdx = activeHover?.index ?? null;
                const hType = hIdx !== null ? rows[hIdx] : null;

                return (
                  <div
                    className="relative w-full h-full flex flex-col"
                    onPointerLeave={() => setHoverState(null)}
                  >
                    <div className="flex-1 overflow-y-auto pr-1 space-y-1.5">
                      {rows.map((row, idx) => {
                        const countVal = usingDownloadedOnly ? row.downloadedItems : row.totalItems;
                        const barPct = (countVal / maxCount) * 100;
                        const sharePct = Math.min(100, (countVal / denomCount) * 100).toFixed(1);
                        const accent = classifyTypeAccent(row.typeName);
                        const hovered = hIdx === idx;

                        return (
                          <div
                            key={row.typeName}
                            onPointerEnter={() =>
                              setHoverState({
                                index: idx,
                                normX: 0.5,
                                normY: idx / Math.max(1, rows.length),
                              })
                            }
                            className={`px-2 py-1 rounded transition-colors duration-200 cursor-crosshair ${
                              hovered ? 'bg-crt-elevated' : 'hover:bg-crt-elevated/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums mb-1">
                              <span className="inline-flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-xs shrink-0"
                                  style={{ backgroundColor: accent.dotColor }}
                                />
                                <span className="text-crt-text truncate font-medium">
                                  {row.typeName}
                                </span>
                              </span>
                              <span className="text-crt-muted shrink-0">
                                <span className="text-crt-text">{countVal.toLocaleString()}</span> ·{' '}
                                <span className="text-crt-phosphor">{sharePct}%</span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full bg-crt-surface rounded-xs overflow-hidden">
                              <div
                                className="h-full transition-all duration-300 ease-out"
                                style={{
                                  width: `${Math.max(2, barPct)}%`,
                                  backgroundColor: accent.barStyle,
                                  opacity: hovered ? 1 : 0.85,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {hType && (
                      <div className="crt-chart-tooltip-static pointer-events-none absolute bottom-2 right-2 z-20 w-56 border border-crt-border-strong bg-crt-bg/95 px-2.5 py-2 rounded text-[11px] font-mono tabular-nums shadow-lg space-y-1">
                        <div className="flex items-center justify-between gap-2 border-b border-crt-border pb-1">
                          <span className="text-crt-text font-semibold truncate">
                            {hType.typeName}
                          </span>
                          <span className="text-crt-phosphor shrink-0">
                            {Math.min(
                              100,
                              ((usingDownloadedOnly ? hType.downloadedItems : hType.totalItems) /
                                denomCount) *
                                100,
                            ).toFixed(1)}
                            %
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Mirrored</span>
                          <span className="text-crt-phosphor font-medium">
                            {hType.downloadedItems.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Indexed Total</span>
                          <span className="text-crt-text">{hType.totalItems.toLocaleString()}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-crt-muted">Disk Footprint</span>
                          <span className="text-crt-text">{formatBytes(hType.totalBytes)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>
        </div>
      </div>

      {/* Grafana Tabular Summary Legend Footer (Stacked Cross-Dissolve, Zero Height Shift) */}
      <div className="mt-3 pt-2.5 border-t border-crt-border/80 text-[11px] font-mono tabular-nums crt-deck-meta-stage">
        {/* Footer 1: Pacing & Percentiles */}
        <div
          data-slide-state={resolveSlideState('pacing')}
          aria-hidden={activeSlide !== 'pacing'}
          inert={activeSlide !== 'pacing' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {pacingView === 'percentiles' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-crt-muted">
                  p50 <span className="text-crt-phosphor">{pacingStats.p50}ms</span> · p90{' '}
                  <span className="text-crt-text">{pacingStats.p90}ms</span> · p95{' '}
                  <span className="text-crt-amber">{pacingStats.p95}ms</span>
                </span>
                <span className="text-crt-muted">
                  max <span className="text-crt-crimson">{pacingStats.latMax}ms</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                <span>Rolling 12-request percentile window</span>
                <span>Tracked: {status.rateLimiter.totalRequests.toLocaleString()} reqs</span>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-crt-text">
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: 'var(--color-crt-phosphor)' }}
                  />
                  AIMD Delay
                </span>
                <span className="text-crt-muted">
                  min <span className="text-crt-text">{pacingStats.delayMin}ms</span> · avg{' '}
                  <span className="text-crt-text">{pacingStats.delayAvg}ms</span> · max{' '}
                  <span className="text-crt-text">{pacingStats.delayMax}ms</span> · last{' '}
                  <span className="text-crt-phosphor">{pacingStats.delayLast}ms</span>
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-crt-text">
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: 'var(--color-crt-amber)' }}
                  />
                  HTTP Latency
                </span>
                <span className="text-crt-muted">
                  p50 <span className="text-crt-text">{pacingStats.p50}ms</span> · p95{' '}
                  <span className="text-crt-amber">{pacingStats.p95}ms</span> · last{' '}
                  <span className="text-crt-text">{pacingStats.latLast}ms</span>
                </span>
              </div>
            </>
          )}
        </div>

        {/* Footer 2: Bandwidth / Speed */}
        <div
          data-slide-state={resolveSlideState('bandwidth')}
          aria-hidden={activeSlide !== 'bandwidth'}
          inert={activeSlide !== 'bandwidth' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const bpsValues =
              effectiveBandwidthMode === 'stream' && transferSeries.length > 0
                ? transferSeries.map((s) => s.bytesPerSec)
                : runBandwidthPoints.map((p) => p.avgBytesPerSec).filter((v) => v > 0);
            const peak = bpsValues.length > 0 ? Math.max(...bpsValues) : 0;
            const avg =
              bpsValues.length > 0
                ? bpsValues.reduce((a, b) => a + b, 0) / bpsValues.length
                : 0;
            const current =
              status.activeTransfer?.bytesPerSec ??
              (bpsValues.length > 0 ? bpsValues[bpsValues.length - 1] : 0);

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted">
                    Peak <span className="text-crt-phosphor">{formatMbps(peak)}</span> · Avg{' '}
                    <span className="text-crt-text">{formatMbps(avg)}</span>
                  </span>
                  <span className="text-crt-muted">
                    {status.activeTransfer ? 'Live' : 'Last'}{' '}
                    <span className="text-crt-text">{formatMbps(current)}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>
                    {liveActiveWorkersCount > 0 ? (
                      <>
                        Active{' '}
                        <span className="text-crt-phosphor">
                          {liveActiveWorkersCount}{' '}
                          {liveActiveWorkersCount === 1 ? 'thread' : 'threads'}
                        </span>
                        {burstTelemetry && burstTelemetry.bonusWorkers > 0 ? (
                          <span className="text-crt-amber">
                            {' '}
                            (+{burstTelemetry.bonusWorkers} bonus)
                          </span>
                        ) : null}
                      </>
                    ) : (
                      'Total Archive Mirrored'
                    )}
                  </span>
                  <span className="text-crt-text">
                    {formatBytes(status.totals.totalBytesMirrored)}
                  </span>
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer 3: Download Threads & Bonus Burst */}
        <div
          data-slide-state={resolveSlideState('threads')}
          aria-hidden={activeSlide !== 'threads'}
          inert={activeSlide !== 'threads' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const baseW = burstTelemetry?.baseWorkers ?? 2;
            const capW = burstTelemetry?.maxBurstWorkers ?? baseW;
            const chunks = burstTelemetry?.effectiveChunks ?? 1;
            const budget = burstTelemetry?.streamBudget ?? baseW * chunks;
            const phase = burstTelemetry?.phase ?? 'disabled';
            const cooldownMs = burstTelemetry?.cooldownRemainingMs ?? 0;

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted">
                    Base <span className="text-crt-text">{baseW}</span> · Peak{' '}
                    <span className="text-crt-phosphor">
                      {Math.max(baseW, threadSummary.peakTargetWorkers)}
                    </span>
                    {threadSummary.peakBonusWorkers > 0 && (
                      <span className="text-crt-amber">
                        {' '}
                        (+{threadSummary.peakBonusWorkers} bonus)
                      </span>
                    )}
                    {burstTelemetry?.enabled && (
                      <>
                        {' '}
                        · Cap <span className="text-crt-text">{capW}</span>
                      </>
                    )}
                  </span>
                  <span
                    className={
                      phase === 'cooldown'
                        ? 'text-crt-crimson'
                        : burstTelemetry && burstTelemetry.bonusWorkers > 0
                          ? 'text-crt-amber'
                          : 'text-crt-phosphor'
                    }
                  >
                    {cooldownMs > 0
                      ? `${phase === 'saturated' ? 'BW Cap' : 'Cooldown'} ${formatCooldownShort(cooldownMs)}`
                      : formatBurstPhaseLabel(phase, burstTelemetry?.bonusWorkers ?? 0)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>
                    {effectiveThreadsView === 'hourly' ? (
                      <>
                        24h local profile ·{' '}
                        <span className="text-crt-text">
                          {threadSummary.hourlyObservedHours}
                        </span>{' '}
                        hours observed
                      </>
                    ) : (
                      <>
                        Boosted{' '}
                        <span className="text-crt-amber">{threadSummary.boostedPct}%</span> · +1
                        Confirmed{' '}
                        <span className="text-crt-phosphor">{threadSummary.confirmedProbes}</span>
                      </>
                    )}
                  </span>
                  <span>
                    {chunks}x chunks (budget {budget})
                  </span>
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer 4: Health & Guardrails */}
        <div
          data-slide-state={resolveSlideState('health')}
          aria-hidden={activeSlide !== 'health'}
          inert={activeSlide !== 'health' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const throttledHosts = burstTelemetry?.throttledHosts || [];
            const rateCooldownActive = Boolean(
              status.rateLimiter.cooldownUntilMs &&
                status.rateLimiter.cooldownUntilMs > Date.now(),
            );
            const burstCooldownMs = burstTelemetry?.cooldownRemainingMs ?? 0;
            const diskFree = status.storage.diskFreeBytes;

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted">
                    HTTP OK{' '}
                    <span className="text-crt-phosphor">
                      {reliabilityStats.recentOkPct.toFixed(1)}%
                    </span>{' '}
                    · 429/503{' '}
                    <span
                      className={
                        status.rateLimiter.rateLimitHits > 0
                          ? 'text-crt-crimson'
                          : 'text-crt-text'
                      }
                    >
                      {status.rateLimiter.rateLimitHits}
                    </span>{' '}
                    · Streak{' '}
                    <span className="text-crt-text">
                      {status.rateLimiter.consecutiveSuccesses}
                    </span>
                  </span>
                  <span className="text-crt-muted">
                    {!status.storage.writable ? (
                      <span className="text-crt-crimson">Storage Offline</span>
                    ) : diskFree !== null ? (
                      <>
                        Free <span className="text-crt-text">{formatBytes(diskFree)}</span>
                      </>
                    ) : (
                      `Backoff ${status.rateLimiter.backoffMultiplier}x`
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>
                    {throttledHosts.length > 0 ? (
                      <span className="text-crt-amber">
                        Mirror cooldown: {throttledHosts.slice(0, 2).join(', ')}
                      </span>
                    ) : (
                      `Backoff ${status.rateLimiter.backoffMultiplier}x · Mirrors nominal`
                    )}
                  </span>
                  <span>
                    {rateCooldownActive
                      ? 'API cooldown active'
                      : burstCooldownMs > 0
                        ? `Burst cooldown ${formatCooldownShort(burstCooldownMs)}`
                        : 'Upstream nominal'}
                  </span>
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer 5: Runs */}
        <div
          data-slide-state={resolveSlideState('outcomes')}
          aria-hidden={activeSlide !== 'outcomes'}
          inert={activeSlide !== 'outcomes' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const dlSum = chronologicalRuns.reduce((a, r) => a + r.downloadedCount, 0);
            const flSum = chronologicalRuns.reduce((a, r) => a + r.failedCount, 0);
            const bytesSum = chronologicalRuns.reduce((a, r) => a + r.bytesDownloaded, 0);
            const queueRunCnt = chronologicalRuns.filter((r) => r.triggerType === 'download').length;
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted">
                    Saved <span className="text-crt-phosphor">{dlSum.toLocaleString()}</span> ·
                    Failed{' '}
                    <span className={flSum > 0 ? 'text-crt-crimson' : 'text-crt-text'}>
                      {flSum}
                    </span>
                    {queueRunCnt > 0 && (
                      <>
                        {' '}
                        · Queue Runs <span className="text-crt-text">{queueRunCnt}</span>
                      </>
                    )}
                  </span>
                  <span className="text-crt-muted">
                    Window <span className="text-crt-amber">{formatBytes(bytesSum)}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>Bars: Saved / Disk / Failed / Dry-Run</span>
                  <span>Line: Mirrored Bytes</span>
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer 6: Index, Queue & Devices */}
        <div
          data-slide-state={resolveSlideState('index')}
          aria-hidden={activeSlide !== 'index'}
          inert={activeSlide !== 'index' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const queuedBytes = status.totals.queuedEstimatedBytes ?? 0;
            const outdatedCount = status.totals.outdatedInstalledItems ?? 0;
            const indexerLiveLabel = status.indexer?.active
              ? status.indexer.phase === 'scores'
                ? `Ratings sync${status.indexer.currentSystem ? `: ${status.indexer.currentSystem}` : '…'}`
                : `Indexing${status.indexer.currentSystem ? `: ${status.indexer.currentSystem}` : '…'}`
              : (status.indexer?.remainingUnindexedSystems ?? 0) > 0
                ? `${status.indexer?.remainingUnindexedSystems} unindexed`
                : 'All systems indexed';

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted">
                    Mirrored{' '}
                    <span className="text-crt-phosphor">
                      {(status.totals.downloadedItems + status.totals.skippedItems).toLocaleString()}
                    </span>{' '}
                    · Queued{' '}
                    <span className="text-sky-400">
                      {status.totals.queuedItems.toLocaleString()}
                      {queuedBytes > 0 ? ` (~${formatBytes(queuedBytes)})` : ''}
                    </span>
                  </span>
                  <span className="text-crt-muted">
                    Devices{' '}
                    <span className="text-crt-text">
                      {status.totals.installedItems.toLocaleString()}
                    </span>
                    {outdatedCount > 0 && (
                      <span className="text-crt-amber"> ({outdatedCount} upd)</span>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>Consoles Indexed: {indexCoverageSystems.length}</span>
                  <span className={status.indexer?.active ? 'text-crt-phosphor' : undefined}>
                    {indexerLiveLabel}
                  </span>
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer 7: Consoles Storage Footprint */}
        <div
          data-slide-state={resolveSlideState('consoles')}
          aria-hidden={activeSlide !== 'consoles'}
          inert={activeSlide !== 'consoles' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const top = rankedSystems[0];
            const totalB = Math.max(1, rankedSystems.reduce((a, s) => a + s.totalBytes, 0));
            const diskFree = status.storage.diskFreeBytes;
            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted truncate">
                    Largest:{' '}
                    <span className="text-crt-phosphor">
                      {top
                        ? top.totalBytes > 0
                          ? `${top.systemName} (${((top.totalBytes / totalB) * 100).toFixed(1)}%)`
                          : `${top.systemName} (${top.totalItems})`
                        : '—'}
                    </span>
                  </span>
                  <span className="text-crt-muted shrink-0">
                    Used{' '}
                    <span className="text-crt-text">
                      {formatBytes(status.storage.totalBytesOnDisk)}
                    </span>
                    {diskFree !== null && (
                      <>
                        {' '}
                        · Free <span className="text-crt-text">{formatBytes(diskFree)}</span>
                      </>
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>
                    Mirrored: {mirroredConsolesCount} / {status.systems.length} consoles
                  </span>
                  <span>Hover any console bar for breakdown</span>
                </div>
              </>
            );
          })()}
        </div>

        {/* Footer 8: Release Types & Tags */}
        <div
          data-slide-state={resolveSlideState('types')}
          aria-hidden={activeSlide !== 'types'}
          inert={activeSlide !== 'types' || undefined}
          className="crt-deck-meta-item space-y-1"
        >
          {(() => {
            const { rows, usingDownloadedOnly } = releaseTypesData;
            const top = rows[0];
            const modCount = rows
              .filter((r) => classifyTypeAccent(r.typeName).isModOrTrans)
              .reduce(
                (acc, r) => acc + (usingDownloadedOnly ? r.downloadedItems : r.totalItems),
                0,
              );
            const denom = usingDownloadedOnly
              ? Math.max(1, status.totals.downloadedItems + status.totals.skippedItems)
              : Math.max(1, status.totals.totalCatalogItems);

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-crt-muted truncate">
                    Top:{' '}
                    <span className="text-crt-phosphor">
                      {top
                        ? `${top.typeName} (${(usingDownloadedOnly ? top.downloadedItems : top.totalItems).toLocaleString()})`
                        : '—'}
                    </span>
                  </span>
                  <span className="text-crt-muted shrink-0">
                    {usingDownloadedOnly ? 'Mirrored' : 'Indexed'}{' '}
                    <span className="text-crt-text">{denom.toLocaleString()}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-crt-muted">
                  <span>Mods / Translations / Ports tags: {modCount.toLocaleString()}</span>
                  <span>{usingDownloadedOnly ? 'Mirrored library' : 'Indexed catalog'}</span>
                </div>
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
