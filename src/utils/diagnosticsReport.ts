import type { ActivityLogRecord, ServiceStatusSnapshot } from '../types';
import type { ServerDiagnosticBundle } from '../server/diagnostics';
import type { SafeJsonResult } from './http';

export interface ErrorBannerReport {
  id: string;
  message: string;
  action?: string | null;
  method?: string | null;
  endpoint?: string | null;
  httpStatus?: number | null;
  httpStatusText?: string | null;
  durationMs?: number | null;
  occurredAt: string;
  sseConnected?: boolean | null;
  hint?: string | null;
  rawBodyPreview?: string | null;
  detail?: string | null;
}

export type ErrorBannerInput = string | ErrorBannerReport;

export interface ClientHttpTrace {
  timestamp: string;
  method: string;
  endpoint: string;
  status: number | null;
  ok: boolean;
  durationMs: number;
  action?: string | null;
  errorMessage?: string | null;
}

const MAX_CLIENT_TRACES = 30;
const clientHttpTraces: ClientHttpTrace[] = [];

function redactClientText(input: string): string {
  if (!input) return '';
  return input
    .replace(
      /([?&](?:key|token|access_token|password|pass|secret|auth|cookie|session|sig|signature|apikey|api_key)=)[^&\s"'<>]+/gi,
      '$1[REDACTED]',
    )
    .replace(/(authorization\s*[:=]\s*(?:bearer|basic)\s+)[^\s,;"']+/gi, '$1[REDACTED]')
    .replace(/(bearer\s+)[a-z0-9._~+/-]{12,}=*/gi, '$1[REDACTED]')
    .replace(/(cookie\s*[:=]\s*)([^\r\n]+?)(?=\s+(?:url|password|passphrase|secret|authorization|status|duration|error|code)=|\r|\n|$)/gi, '$1[REDACTED]')
    .replace(/(\b(?:password|passphrase|secret|api[_-]?key|session[_-]?token)\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]');
}

export function recordClientHttpTrace(trace: Omit<ClientHttpTrace, 'timestamp'> & { timestamp?: string }): void {
  clientHttpTraces.unshift({
    timestamp: trace.timestamp || new Date().toISOString(),
    method: (trace.method || 'GET').toUpperCase(),
    endpoint: redactClientText(trace.endpoint || '/').slice(0, 200),
    status: trace.status,
    ok: trace.ok,
    durationMs: Math.max(0, Math.round(trace.durationMs)),
    action: trace.action ?? null,
    errorMessage: trace.errorMessage ? redactClientText(trace.errorMessage).slice(0, 240) : null,
  });
  if (clientHttpTraces.length > MAX_CLIENT_TRACES) {
    clientHttpTraces.length = MAX_CLIENT_TRACES;
  }
}

export function getRecentClientHttpTraces(limit = 20): ClientHttpTrace[] {
  return clientHttpTraces.slice(0, Math.max(1, Math.min(limit, MAX_CLIENT_TRACES)));
}

export function clearClientHttpTracesForTest(): void {
  clientHttpTraces.length = 0;
}

export function getErrorCauseHint(
  httpStatus: number | null | undefined,
  message: string,
  sseConnected?: boolean | null,
): string | null {
  const lower = (message || '').toLowerCase();
  if (httpStatus === 502 || lower.includes('bad gateway')) {
    return sseConnected === false
      ? 'Reverse proxy could not reach the backend and the live event stream is reconnecting — the container may have restarted or stalled under heavy I/O.'
      : 'Reverse proxy received an invalid or closed upstream connection (pod restart, liveness probe timeout, or keep-alive reset).';
  }
  if (httpStatus === 503 || lower.includes('service unavailable')) {
    return 'Backend service or storage volume is temporarily unavailable or not ready.';
  }
  if (httpStatus === 504 || lower.includes('gateway timeout')) {
    return 'Reverse proxy timed out waiting for the backend API to respond.';
  }
  if (httpStatus === 401) {
    return 'Authentication session expired or missing. Sign in again and retry.';
  }
  if (httpStatus === 409) {
    return 'Another sync, queue, or indexing operation is currently holding the lock.';
  }
  if (
    (httpStatus === null || httpStatus === undefined) &&
    (lower.includes('failed to fetch') ||
      lower.includes('networkerror') ||
      lower.includes('load failed') ||
      lower.includes('aborted'))
  ) {
    return 'Browser could not reach the backend service (network drop or container restarting).';
  }
  return null;
}

export function normalizeErrorBannerInput(
  input: ErrorBannerInput,
  context: { sseConnected?: boolean | null } = {},
): ErrorBannerReport {
  const nowIso = new Date().toISOString();
  if (typeof input === 'string') {
    const cleaned = input.trim() || 'An unexpected error occurred';
    const statusMatch = cleaned.match(/\bHTTP\s+(\d{3})\b/i);
    const inferredStatus = statusMatch ? Number(statusMatch[1]) : /\bbad gateway\b/i.test(cleaned) ? 502 : null;
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      message: cleaned,
      httpStatus: inferredStatus,
      occurredAt: nowIso,
      sseConnected: context.sseConnected ?? null,
      hint: getErrorCauseHint(inferredStatus, cleaned, context.sseConnected),
    };
  }
  const sseConnected = input.sseConnected ?? context.sseConnected ?? null;
  return {
    ...input,
    id: input.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    occurredAt: input.occurredAt || nowIso,
    sseConnected,
    hint: input.hint ?? getErrorCauseHint(input.httpStatus, input.message, sseConnected),
  };
}

export function buildHttpErrorReport<T>(params: {
  action: string;
  method: string;
  endpoint: string;
  parsed: SafeJsonResult<T>;
  durationMs: number;
  fallbackMessage?: string;
  sseConnected?: boolean | null;
}): ErrorBannerReport {
  const { action, method, endpoint, parsed, durationMs, fallbackMessage, sseConnected = null } = params;
  const message =
    parsed.errorMessage ||
    fallbackMessage ||
    `${action} failed (HTTP ${parsed.status}${parsed.statusText ? ` ${parsed.statusText}` : ''})`;

  recordClientHttpTrace({
    method,
    endpoint,
    status: parsed.status,
    ok: false,
    durationMs,
    action,
    errorMessage: message,
  });

  return normalizeErrorBannerInput(
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      message,
      action,
      method: method.toUpperCase(),
      endpoint,
      httpStatus: parsed.status,
      httpStatusText: parsed.statusText || null,
      durationMs: Math.max(0, Math.round(durationMs)),
      occurredAt: new Date().toISOString(),
      sseConnected,
      rawBodyPreview: parsed.rawBodyPreview,
    },
    { sseConnected },
  );
}

export function buildNetworkErrorReport(params: {
  action: string;
  method: string;
  endpoint: string;
  error: unknown;
  durationMs: number;
  sseConnected?: boolean | null;
}): ErrorBannerReport {
  const { action, method, endpoint, error, durationMs, sseConnected = null } = params;
  const rawMessage = error instanceof Error ? error.message : String(error || 'Network request failed');
  const message = rawMessage || `${action} failed due to a network error`;

  recordClientHttpTrace({
    method,
    endpoint,
    status: null,
    ok: false,
    durationMs,
    action,
    errorMessage: message,
  });

  return normalizeErrorBannerInput(
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      message,
      action,
      method: method.toUpperCase(),
      endpoint,
      httpStatus: null,
      httpStatusText: null,
      durationMs: Math.max(0, Math.round(durationMs)),
      occurredAt: new Date().toISOString(),
      sseConnected,
      detail: error instanceof Error && error.name ? `${error.name}: ${error.message}` : null,
    },
    { sseConnected },
  );
}

function formatBytesCompact(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'n/a';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatDiagnosticDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'n/a';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)}s`;
}

export function formatDiagnosticReportMarkdown(params: {
  error: ErrorBannerReport;
  serverBundle: ServerDiagnosticBundle | null;
  serverBundleError?: string | null;
  fallbackStatus?: ServiceStatusSnapshot | null;
  fallbackLogs?: ActivityLogRecord[];
  sseConnected?: boolean | null;
  clientTraces?: ClientHttpTrace[];
  locationHref?: string | null;
  userAgent?: string | null;
}): string {
  const {
    error,
    serverBundle,
    serverBundleError = null,
    fallbackStatus = null,
    fallbackLogs = [],
    sseConnected = error.sseConnected ?? null,
    clientTraces = getRecentClientHttpTraces(15),
    locationHref = typeof window !== 'undefined' ? `${window.location.pathname}${window.location.hash}` : null,
    userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : null,
  } = params;

  const lines: string[] = [];
  const generatedAt = new Date().toISOString();
  const build = serverBundle?.build ?? fallbackStatus?.build ?? null;

  lines.push('# RetroGameTalk Sync Diagnostic Report');
  lines.push(`- Generated: ${generatedAt}`);
  if (build) {
    lines.push(
      `- Version: ${build.version}${build.gitSha ? ` (${build.gitSha.slice(0, 8)})` : ''}${build.gitRef ? ` [${build.gitRef}]` : ''}`,
    );
  }
  if (serverBundle) {
    lines.push(
      `- Pod / Runtime: ${serverBundle.podId} · Node ${serverBundle.nodeVersion} · ${serverBundle.platform} · uptime ${serverBundle.uptimeSeconds}s · schema v${serverBundle.schemaVersion} · debug=${serverBundle.debugLogging}`,
    );
    lines.push(
      `- Memory: RSS ${serverBundle.memory.rssMb} MB · Heap ${serverBundle.memory.heapUsedMb}/${serverBundle.memory.heapTotalMb} MB · External ${serverBundle.memory.externalMb} MB`,
    );
  } else {
    lines.push(
      `- Server Bundle: unavailable (${serverBundleError || 'backend did not respond before timeout'}) — using browser-cached telemetry`,
    );
    if (fallbackStatus) {
      lines.push(
        `- Cached Pod: ${fallbackStatus.podId} · uptime ${fallbackStatus.uptimeSeconds}s · schema v${fallbackStatus.schemaVersion} · debug=${fallbackStatus.debugLogging}`,
      );
    }
  }
  lines.push(`- UI Event Stream (SSE): ${sseConnected === true ? 'Live' : sseConnected === false ? 'Reconnecting / Disconnected' : 'Unknown'}`);
  if (locationHref) lines.push(`- View: ${redactClientText(locationHref)}`);
  if (userAgent) lines.push(`- Browser: ${userAgent}`);

  lines.push('');
  lines.push('## Error');
  lines.push(`- Message: ${redactClientText(error.message)}`);
  if (error.action) lines.push(`- Action: ${error.action}`);
  if (error.method || error.endpoint) {
    lines.push(`- Request: ${error.method || 'HTTP'} ${redactClientText(error.endpoint || '')}`.trim());
  }
  if (error.httpStatus !== null && error.httpStatus !== undefined) {
    lines.push(`- HTTP Status: ${error.httpStatus}${error.httpStatusText ? ` ${error.httpStatusText}` : ''}`);
  }
  if (error.durationMs !== null && error.durationMs !== undefined) {
    lines.push(`- Elapsed: ${formatDiagnosticDuration(error.durationMs)}`);
  }
  lines.push(`- Occurred At: ${error.occurredAt}`);
  if (error.hint) lines.push(`- Likely Cause: ${error.hint}`);
  if (error.detail) lines.push(`- Detail: ${redactClientText(error.detail)}`);
  if (error.rawBodyPreview) {
    lines.push(`- Response Preview: \`${redactClientText(error.rawBodyPreview).replace(/`/g, "'")}\``);
  }

  const runtimeStatus = serverBundle?.runtime ?? (fallbackStatus
    ? {
        currentPhase: fallbackStatus.currentPhase,
        activeRun: fallbackStatus.activeRun,
        activeTransfers:
          fallbackStatus.activeTransfers && fallbackStatus.activeTransfers.length > 0
            ? fallbackStatus.activeTransfers
            : fallbackStatus.activeTransfer
              ? [fallbackStatus.activeTransfer]
              : [],
        indexer: fallbackStatus.indexer,
        storage: fallbackStatus.storage,
        auth: fallbackStatus.auth,
        rateLimiter: fallbackStatus.rateLimiter,
        totals: fallbackStatus.totals,
      }
    : null);

  if (runtimeStatus) {
    lines.push('');
    lines.push('## Runtime State');
    lines.push(`- Phase: ${runtimeStatus.currentPhase}`);
    lines.push(
      `- Active Run: ${
        runtimeStatus.activeRun
          ? `#${runtimeStatus.activeRun.id} (${runtimeStatus.activeRun.triggerType}/${runtimeStatus.activeRun.mode}, status=${runtimeStatus.activeRun.status}, dl=${runtimeStatus.activeRun.downloadedCount}, fail=${runtimeStatus.activeRun.failedCount}, rlHits=${runtimeStatus.activeRun.rateLimitHits})`
          : 'none'
      }`,
    );
    lines.push(
      `- Indexer: ${
        runtimeStatus.indexer?.active
          ? `active (phase=${runtimeStatus.indexer.phase ?? 'metadata'}, mode=${runtimeStatus.indexer.mode ?? '?'}, system=${runtimeStatus.indexer.currentSystem ?? '?'}, ${runtimeStatus.indexer.systemsCompleted}/${runtimeStatus.indexer.systemsTotal}, page=${runtimeStatus.indexer.currentPage}/${runtimeStatus.indexer.totalPages || '?'}, waitingForSync=${Boolean(runtimeStatus.indexer.waitingForSync)})`
          : `idle${runtimeStatus.indexer?.lastError ? ` (lastError=${redactClientText(runtimeStatus.indexer.lastError)})` : ''}`
      }`,
    );
    lines.push(
      `- Storage: dir=${runtimeStatus.storage.downloadDir} · availability=${runtimeStatus.storage.availability ?? 'unknown'} · writable=${runtimeStatus.storage.writable} · free=${formatBytesCompact(runtimeStatus.storage.diskFreeBytes)}/${formatBytesCompact(runtimeStatus.storage.diskTotalBytes)}${runtimeStatus.storage.errorCode ? ` · error=${runtimeStatus.storage.errorCode}` : ''}`,
    );
    lines.push(
      `- Auth & Rate Limiter: authenticated=${runtimeStatus.auth.authenticated} (cookies=${runtimeStatus.auth.cookieCount}) · delay=${runtimeStatus.rateLimiter.currentDelayMs}ms · avgLatency=${runtimeStatus.rateLimiter.avgLatencyMs}ms · rlHits=${runtimeStatus.rateLimiter.rateLimitHits}`,
    );
    lines.push(
      `- Catalog Totals: total=${runtimeStatus.totals.totalCatalogItems}, downloaded=${runtimeStatus.totals.downloadedItems}, queued=${runtimeStatus.totals.queuedItems}, failed=${runtimeStatus.totals.failedItems}`,
    );

    if (runtimeStatus.activeTransfers.length > 0) {
      lines.push('');
      lines.push(`### Active Transfers (${runtimeStatus.activeTransfers.length})`);
      for (const t of runtimeStatus.activeTransfers.slice(0, 8)) {
        const pct = t.totalBytes && t.totalBytes > 0 ? `${Math.min(100, Math.round((t.bytesReceived / t.totalBytes) * 100))}%` : '?%';
        lines.push(
          `- ${t.systemName}/${t.filename} · ${formatBytesCompact(t.bytesReceived)}/${formatBytesCompact(t.totalBytes)} (${pct}) · ${formatBytesCompact(t.bytesPerSec)}/s · chunks=${t.activeChunks ?? 1} · workers=${t.activeWorkers ?? 1}${t.statusLabel ? ` · ${t.statusLabel}` : ''}`,
        );
      }
    }
  }

  if (serverBundle) {
    if (serverBundle.eventLoopStalls.length > 0) {
      lines.push('');
      lines.push(`## Event-Loop Stalls (${serverBundle.eventLoopStalls.length})`);
      for (const stall of serverBundle.eventLoopStalls.slice(0, 15)) {
        const inFlight =
          stall.inFlightHttp.length > 0
            ? stall.inFlightHttp.map((r) => `${r.method} ${r.path} (${r.elapsedMs}ms)`).join(', ')
            : 'none';
        lines.push(
          `- ${stall.timestamp} · lag=${stall.lagMs}ms · phase="${stall.runtime.currentPhase}" · transfers=${stall.runtime.activeTransfersCount} · indexer=${stall.runtime.indexerActive ? `${stall.runtime.indexerPhase ?? 'active'}:${stall.runtime.indexerSystem ?? '?'}` : 'idle'} · storage=${stall.runtime.storageAvailability ?? '?'} · rss=${stall.memory.rssMb}MB · inFlight=[${inFlight}]`,
        );
      }
    }

    if (serverBundle.inFlightHttpRequests.length > 0) {
      lines.push('');
      lines.push(`## Server In-Flight HTTP Requests (${serverBundle.inFlightHttpRequests.length})`);
      for (const req of serverBundle.inFlightHttpRequests.slice(0, 12)) {
        lines.push(`- ${req.method} ${req.path} · elapsed=${req.elapsedMs}ms · started=${req.startedAt}`);
      }
    }

    if (serverBundle.recentHttpTraces.length > 0) {
      lines.push('');
      lines.push(`## Recent Server HTTP Traces (${Math.min(25, serverBundle.recentHttpTraces.length)}/${serverBundle.recentHttpTraces.length})`);
      for (const trace of serverBundle.recentHttpTraces.slice(0, 25)) {
        lines.push(
          `- ${trace.finishedAt} · ${trace.method} ${trace.path} -> HTTP ${trace.statusCode ?? 'aborted'} · ${trace.durationMs}ms${trace.aborted ? ' [ABORTED]' : ''}${trace.error ? ` · ${trace.error}` : ''}`,
        );
      }
    }
  }

  if (clientTraces.length > 0) {
    lines.push('');
    lines.push(`## Recent Browser API Requests (${clientTraces.length})`);
    for (const trace of clientTraces.slice(0, 15)) {
      lines.push(
        `- ${trace.timestamp} · ${trace.method} ${trace.endpoint} -> ${trace.status !== null ? `HTTP ${trace.status}` : 'NETWORK_ERROR'} · ${trace.durationMs}ms${trace.action ? ` · ${trace.action}` : ''}${trace.errorMessage ? ` · ${trace.errorMessage}` : ''}`,
      );
    }
  }

  const logEntries =
    serverBundle && serverBundle.recentLogs.length > 0
      ? serverBundle.recentLogs.slice(0, 60)
      : fallbackLogs.slice(0, 60).map((entry) => ({
          id: entry.id,
          level: entry.level,
          createdAt: entry.createdAt,
          message: redactClientText(entry.message),
          detail: entry.detail ? redactClientText(entry.detail) : null,
        }));

  if (logEntries.length > 0) {
    lines.push('');
    lines.push(
      `## Recent Logs (${logEntries.length}${serverBundle ? ', from server' : ', from browser SSE buffer'})`,
    );
    lines.push('```text');
    for (const entry of logEntries) {
      const detailSuffix = entry.detail ? ` · ${entry.detail}` : '';
      lines.push(`[${entry.createdAt}] [${entry.level}] ${entry.message}${detailSuffix}`);
    }
    lines.push('```');
  }

  return lines.join('\n');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea execCommand fallback (required on non-HTTPS LAN origins)
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return Boolean(copied);
  } catch {
    return false;
  }
}

export async function fetchServerDiagnosticBundle(
  timeoutMs = 3_500,
): Promise<{ bundle: ServerDiagnosticBundle | null; error: string | null }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/diagnostics/bundle?logLimit=80', {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        bundle: null,
        error: `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
      };
    }
    const data = (await res.json()) as ServerDiagnosticBundle;
    return { bundle: data, error: null };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      bundle: null,
      error: isAbort
        ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    window.clearTimeout(timer);
  }
}
