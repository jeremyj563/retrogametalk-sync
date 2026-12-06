import { performance } from 'node:perf_hooks';
import type { ActivityLogRecord, ServiceStatusSnapshot, SyncRunRecord } from './types.ts';

export interface InFlightHttpRequest {
  id: number;
  method: string;
  path: string;
  startedAt: string;
  elapsedMs: number;
}

export interface HttpRequestTrace {
  id: number;
  method: string;
  path: string;
  statusCode: number | null;
  durationMs: number;
  aborted: boolean;
  startedAt: string;
  finishedAt: string;
  error?: string | null;
}

export interface DiagnosticsRuntimeContext {
  activeRunId: number | null;
  activeRunTrigger: string | null;
  currentPhase: string;
  activeTransfersCount: number;
  activeTransferFiles: string[];
  indexerActive: boolean;
  indexerPhase: string | null;
  indexerSystem: string | null;
  storageAvailability: string | null;
  storageWritable: boolean | null;
}

export interface EventLoopStallRecord {
  timestamp: string;
  lagMs: number;
  inFlightHttpCount: number;
  inFlightHttp: Array<{ method: string; path: string; elapsedMs: number }>;
  runtime: DiagnosticsRuntimeContext;
  memory: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
  };
}

export interface ServerDiagnosticBundle {
  generatedAt: string;
  podId: string;
  uptimeSeconds: number;
  schemaVersion: number;
  debugLogging: boolean;
  nodeVersion: string;
  platform: string;
  build: ServiceStatusSnapshot['build'];
  memory: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
    externalMb: number;
  };
  runtime: {
    currentPhase: string;
    activeRun: SyncRunRecord | null;
    activeTransfers: Array<{
      filename: string;
      systemName: string;
      bytesReceived: number;
      totalBytes: number | null;
      bytesPerSec: number;
      activeChunks: number | null;
      activeWorkers: number | null;
      statusLabel: string | null;
      statusDetail: string | null;
    }>;
    indexer: ServiceStatusSnapshot['indexer'];
    storage: ServiceStatusSnapshot['storage'];
    auth: {
      configured: boolean;
      authenticated: boolean;
      cookieCount: number;
      lastCheckedAt: string | null;
      lastMessage: string | null;
    };
    rateLimiter: {
      currentDelayMs: number;
      rateLimitHits: number;
      avgLatencyMs: number;
      totalRequests: number;
      cooldownUntilMs: number | null;
    };
    totals: ServiceStatusSnapshot['totals'];
  };
  inFlightHttpRequests: InFlightHttpRequest[];
  recentHttpTraces: HttpRequestTrace[];
  eventLoopStalls: EventLoopStallRecord[];
  recentRuns: Array<{
    id: number;
    triggerType: string;
    mode: string;
    status: string;
    startedAt: string;
    finishedAt: string | null;
    downloadedCount: number;
    failedCount: number;
    rateLimitHits: number;
    errorSummary: string | null;
  }>;
  recentLogs: Array<{
    id: number;
    level: string;
    createdAt: string;
    message: string;
    detail: string | null;
  }>;
}

const SENSITIVE_QUERY_KEYS = new Set([
  'key',
  'token',
  'access_token',
  'password',
  'pass',
  'secret',
  'auth',
  'cookie',
  'session',
  'sig',
  'signature',
  'apikey',
  'api_key',
]);

export function redactDiagnosticText(input: string): string {
  if (!input) return '';
  return input
    // Redact sensitive URL query parameters (e.g., ?key=abc&token=xyz)
    .replace(
      /([?&](?:key|token|access_token|password|pass|secret|auth|cookie|session|sig|signature|apikey|api_key)=)[^&\s"'<>]+/gi,
      '$1[REDACTED]',
    )
    // Redact Authorization / Cookie header-like values
    .replace(/(authorization\s*[:=]\s*(?:bearer|basic)\s+)[^\s,;"']+/gi, '$1[REDACTED]')
    .replace(/(bearer\s+)[a-z0-9._~+/-]{12,}=*/gi, '$1[REDACTED]')
    .replace(/(cookie\s*[:=]\s*)([^\r\n]+?)(?=\s+(?:url|password|passphrase|secret|authorization|status|duration|error|code)=|\r|\n|$)/gi, '$1[REDACTED]')
    // Redact key=value password/secret tokens in log details
    .replace(/(\b(?:password|passphrase|secret|api[_-]?key|session[_-]?token)\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]');
}

export function sanitizeHttpTracePath(rawUrl: string): string {
  const safeInput = (rawUrl || '/').trim() || '/';
  try {
    const parsed = new URL(safeInput, 'http://localhost');
    let changed = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]');
        changed = true;
      }
    }
    const result = changed
      ? `${parsed.pathname}${parsed.search}`
      : `${parsed.pathname}${parsed.search}`;
    return result.length > 240 ? `${result.slice(0, 237)}...` : result;
  } catch {
    const redacted = redactDiagnosticText(safeInput);
    return redacted.length > 240 ? `${redacted.slice(0, 237)}...` : redacted;
  }
}

function getMemoryUsageMb() {
  const mem = process.memoryUsage();
  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
  return {
    rssMb: toMb(mem.rss),
    heapUsedMb: toMb(mem.heapUsed),
    heapTotalMb: toMb(mem.heapTotal),
    externalMb: toMb(mem.external),
  };
}

interface ActiveHttpRecord {
  id: number;
  method: string;
  path: string;
  startedAtIso: string;
  startedPerfMs: number;
}

export interface DiagnosticsCollectorOptions {
  maxHttpTraces?: number;
  maxEventLoopStalls?: number;
  slowHttpThresholdMs?: number;
  stallThresholdMs?: number;
  onHttpTrace?: (trace: HttpRequestTrace) => void;
  onEventLoopStall?: (stall: EventLoopStallRecord) => void;
}

export class RuntimeDiagnosticsCollector {
  private nextRequestId = 1;
  private readonly inFlight = new Map<number, ActiveHttpRecord>();
  private readonly httpTraces: HttpRequestTrace[] = [];
  private readonly eventLoopStalls: EventLoopStallRecord[] = [];
  private readonly maxHttpTraces: number;
  private readonly maxEventLoopStalls: number;
  private readonly slowHttpThresholdMs: number;
  private readonly stallThresholdMs: number;
  private readonly onHttpTrace?: (trace: HttpRequestTrace) => void;
  private readonly onEventLoopStall?: (stall: EventLoopStallRecord) => void;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private lastWatchdogTickMs = 0;

  constructor(options: DiagnosticsCollectorOptions = {}) {
    this.maxHttpTraces = Math.max(10, options.maxHttpTraces ?? 100);
    this.maxEventLoopStalls = Math.max(10, options.maxEventLoopStalls ?? 50);
    this.slowHttpThresholdMs = Math.max(100, options.slowHttpThresholdMs ?? 1_000);
    this.stallThresholdMs = Math.max(100, options.stallThresholdMs ?? 1_000);
    this.onHttpTrace = options.onHttpTrace;
    this.onEventLoopStall = options.onEventLoopStall;
  }

  beginHttpRequest(method: string, rawUrl: string): {
    id: number;
    finish: (statusCode: number | null, aborted: boolean, errorMessage?: string | null) => HttpRequestTrace | null;
  } {
    const id = this.nextRequestId++;
    const startedPerfMs = performance.now();
    const record: ActiveHttpRecord = {
      id,
      method: (method || 'GET').toUpperCase(),
      path: sanitizeHttpTracePath(rawUrl),
      startedAtIso: new Date().toISOString(),
      startedPerfMs,
    };
    this.inFlight.set(id, record);
    let finished = false;

    return {
      id,
      finish: (statusCode: number | null, aborted: boolean, errorMessage?: string | null) => {
        if (finished) return null;
        finished = true;
        this.inFlight.delete(id);

        const durationMs = Math.max(0, Math.round(performance.now() - record.startedPerfMs));
        const isMutation = record.method !== 'GET' && record.method !== 'HEAD';
        const isError = statusCode !== null && statusCode >= 400;
        const isSlow = durationMs >= this.slowHttpThresholdMs;

        if (!aborted && !isError && !isSlow && !isMutation) {
          return null;
        }

        const trace: HttpRequestTrace = {
          id: record.id,
          method: record.method,
          path: record.path,
          statusCode,
          durationMs,
          aborted,
          startedAt: record.startedAtIso,
          finishedAt: new Date().toISOString(),
          error: errorMessage ? redactDiagnosticText(errorMessage).slice(0, 300) : null,
        };
        this.httpTraces.unshift(trace);
        if (this.httpTraces.length > this.maxHttpTraces) {
          this.httpTraces.length = this.maxHttpTraces;
        }
        this.onHttpTrace?.(trace);
        return trace;
      },
    };
  }

  getInFlightHttpRequests(nowPerfMs = performance.now()): InFlightHttpRequest[] {
    const items: InFlightHttpRequest[] = [];
    for (const rec of this.inFlight.values()) {
      items.push({
        id: rec.id,
        method: rec.method,
        path: rec.path,
        startedAt: rec.startedAtIso,
        elapsedMs: Math.max(0, Math.round(nowPerfMs - rec.startedPerfMs)),
      });
    }
    items.sort((a, b) => b.elapsedMs - a.elapsedMs);
    return items;
  }

  getRecentHttpTraces(limit = 40): HttpRequestTrace[] {
    return this.httpTraces.slice(0, Math.max(1, Math.min(limit, this.maxHttpTraces)));
  }

  getEventLoopStalls(limit = 25): EventLoopStallRecord[] {
    return this.eventLoopStalls.slice(0, Math.max(1, Math.min(limit, this.maxEventLoopStalls)));
  }

  /**
   * Evaluates a single watchdog tick given elapsed wall-clock time since the previous tick.
   * Exposed for deterministic unit tests as well as the background interval loop.
   */
  recordWatchdogSample(
    observedIntervalMs: number,
    expectedIntervalMs: number,
    getRuntimeContext: () => DiagnosticsRuntimeContext,
  ): EventLoopStallRecord | null {
    const lagMs = Math.max(0, Math.round(observedIntervalMs - expectedIntervalMs));
    if (lagMs < this.stallThresholdMs) {
      return null;
    }

    const inFlightAll = this.getInFlightHttpRequests();
    const mem = getMemoryUsageMb();
    const stall: EventLoopStallRecord = {
      timestamp: new Date().toISOString(),
      lagMs,
      inFlightHttpCount: inFlightAll.length,
      inFlightHttp: inFlightAll.slice(0, 8).map((r) => ({
        method: r.method,
        path: r.path,
        elapsedMs: r.elapsedMs,
      })),
      runtime: getRuntimeContext(),
      memory: {
        rssMb: mem.rssMb,
        heapUsedMb: mem.heapUsedMb,
        heapTotalMb: mem.heapTotalMb,
      },
    };

    this.eventLoopStalls.unshift(stall);
    if (this.eventLoopStalls.length > this.maxEventLoopStalls) {
      this.eventLoopStalls.length = this.maxEventLoopStalls;
    }
    this.onEventLoopStall?.(stall);
    return stall;
  }

  startEventLoopWatchdog(
    getRuntimeContext: () => DiagnosticsRuntimeContext,
    intervalMs = 500,
  ): void {
    this.stopEventLoopWatchdog();
    const safeIntervalMs = Math.max(100, intervalMs);
    this.lastWatchdogTickMs = performance.now();
    this.watchdogTimer = setInterval(() => {
      const now = performance.now();
      const observed = now - this.lastWatchdogTickMs;
      this.lastWatchdogTickMs = now;
      this.recordWatchdogSample(observed, safeIntervalMs, getRuntimeContext);
    }, safeIntervalMs);
    this.watchdogTimer.unref();
  }

  stopEventLoopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  buildBundle(input: {
    status: ServiceStatusSnapshot;
    recentLogs: ActivityLogRecord[];
    recentRuns: SyncRunRecord[];
    logLimit?: number;
  }): ServerDiagnosticBundle {
    const { status, recentLogs, recentRuns, logLimit = 80 } = input;
    const boundedLogLimit = Math.max(1, Math.min(150, Math.floor(logLimit)));
    const transfers =
      status.activeTransfers && status.activeTransfers.length > 0
        ? status.activeTransfers
        : status.activeTransfer
          ? [status.activeTransfer]
          : [];

    return {
      generatedAt: new Date().toISOString(),
      podId: status.podId,
      uptimeSeconds: status.uptimeSeconds,
      schemaVersion: status.schemaVersion,
      debugLogging: status.debugLogging,
      nodeVersion: process.version,
      platform: `${process.platform}/${process.arch}`,
      build: status.build,
      memory: getMemoryUsageMb(),
      runtime: {
        currentPhase: status.currentPhase,
        activeRun: status.activeRun,
        activeTransfers: transfers.slice(0, 12).map((t) => ({
          filename: t.filename,
          systemName: t.systemName,
          bytesReceived: t.bytesReceived,
          totalBytes: t.totalBytes,
          bytesPerSec: t.bytesPerSec,
          activeChunks: t.activeChunks ?? null,
          activeWorkers: t.activeWorkers ?? null,
          statusLabel: t.statusLabel ?? null,
          statusDetail: t.statusDetail ? redactDiagnosticText(t.statusDetail) : null,
        })),
        indexer: status.indexer,
        storage: status.storage,
        auth: {
          configured: status.auth.configured,
          authenticated: status.auth.authenticated,
          cookieCount: status.auth.cookieCount,
          lastCheckedAt: status.auth.lastCheckedAt,
          lastMessage: status.auth.lastMessage ? redactDiagnosticText(status.auth.lastMessage) : null,
        },
        rateLimiter: {
          currentDelayMs: status.rateLimiter.currentDelayMs,
          rateLimitHits: status.rateLimiter.rateLimitHits,
          avgLatencyMs: status.rateLimiter.avgLatencyMs,
          totalRequests: status.rateLimiter.totalRequests,
          cooldownUntilMs: status.rateLimiter.cooldownUntilMs,
        },
        totals: status.totals,
      },
      inFlightHttpRequests: this.getInFlightHttpRequests(),
      recentHttpTraces: this.getRecentHttpTraces(50),
      eventLoopStalls: this.getEventLoopStalls(25),
      recentRuns: recentRuns.slice(0, 10).map((run) => ({
        id: run.id,
        triggerType: run.triggerType,
        mode: run.mode,
        status: run.status,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        downloadedCount: run.downloadedCount,
        failedCount: run.failedCount,
        rateLimitHits: run.rateLimitHits,
        errorSummary: run.errorSummary ? redactDiagnosticText(run.errorSummary) : null,
      })),
      recentLogs: recentLogs.slice(0, boundedLogLimit).map((entry) => ({
        id: entry.id,
        level: entry.level,
        createdAt: entry.createdAt,
        message: redactDiagnosticText(entry.message),
        detail: entry.detail ? redactDiagnosticText(entry.detail) : null,
      })),
    };
  }
}

export function extractRuntimeContextFromStatus(
  status: ServiceStatusSnapshot,
): DiagnosticsRuntimeContext {
  const transfers =
    status.activeTransfers && status.activeTransfers.length > 0
      ? status.activeTransfers
      : status.activeTransfer
        ? [status.activeTransfer]
        : [];
  return {
    activeRunId: status.activeRun?.id ?? null,
    activeRunTrigger: status.activeRun?.triggerType ?? null,
    currentPhase: status.currentPhase,
    activeTransfersCount: transfers.length,
    activeTransferFiles: transfers.slice(0, 5).map((t) => `${t.systemName}/${t.filename}`),
    indexerActive: status.indexer.active,
    indexerPhase: status.indexer.phase ?? null,
    indexerSystem: status.indexer.currentSystem ?? null,
    storageAvailability: status.storage.availability ?? null,
    storageWritable: status.storage.writable,
  };
}
