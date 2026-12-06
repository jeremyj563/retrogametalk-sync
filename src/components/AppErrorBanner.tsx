import { useEffect, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, Loader2 } from 'lucide-react';
import type { ActivityLogRecord, ServiceStatusSnapshot } from '../types';
import {
  copyTextToClipboard,
  fetchServerDiagnosticBundle,
  formatDiagnosticDuration,
  formatDiagnosticReportMarkdown,
  getRecentClientHttpTraces,
  type ErrorBannerReport,
} from '../utils/diagnosticsReport';

export interface AppErrorBannerProps {
  error: ErrorBannerReport | null;
  status: ServiceStatusSnapshot | null;
  logs: ActivityLogRecord[];
  sseConnected: boolean;
  onDismiss: () => void;
  className?: string;
}

function formatOccurredTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function AppErrorBanner({
  error,
  status,
  logs,
  sseConnected,
  onDismiss,
  className = '',
}: AppErrorBannerProps) {
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const [copyNote, setCopyNote] = useState<string | null>(null);

  useEffect(() => {
    setExpanded(false);
    setCopyState('idle');
    setCopyNote(null);
  }, [error?.id]);

  if (!error) return null;

  const metaParts: string[] = [];
  if (error.method || error.endpoint) {
    metaParts.push(`${error.method || 'HTTP'} ${error.endpoint || ''}`.trim());
  }
  if (error.httpStatus !== null && error.httpStatus !== undefined) {
    metaParts.push(`HTTP ${error.httpStatus}${error.httpStatusText ? ` ${error.httpStatusText}` : ''}`);
  }
  if (error.durationMs !== null && error.durationMs !== undefined) {
    metaParts.push(formatDiagnosticDuration(error.durationMs));
  }
  metaParts.push(formatOccurredTime(error.occurredAt));

  const effectiveSse = sseConnected;
  const showSseBadge = !effectiveSse || error.sseConnected === false;

  const handleCopyDiagnostics = async () => {
    if (copyState === 'copying') return;
    setCopyState('copying');
    setCopyNote(null);

    const { bundle, error: bundleError } = await fetchServerDiagnosticBundle(3_500);
    const markdown = formatDiagnosticReportMarkdown({
      error,
      serverBundle: bundle,
      serverBundleError: bundleError,
      fallbackStatus: status,
      fallbackLogs: logs,
      sseConnected: effectiveSse,
      clientTraces: getRecentClientHttpTraces(15),
    });

    const ok = await copyTextToClipboard(markdown);
    if (ok) {
      setCopyState('copied');
      setCopyNote(
        bundle
          ? 'Full server + browser report copied'
          : 'Copied browser telemetry (server unreachable)',
      );
      window.setTimeout(() => {
        setCopyState('idle');
        setCopyNote(null);
      }, 3_000);
    } else {
      setCopyState('failed');
      setCopyNote('Clipboard unavailable — open Details to view');
      setExpanded(true);
      window.setTimeout(() => {
        setCopyState('idle');
      }, 3_000);
    }
  };

  const recentTraces = getRecentClientHttpTraces(5);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`rounded border border-crt-crimson/45 bg-crt-crimson/10 text-crt-text font-mono text-xs overflow-hidden ${className}`.trim()}
    >
      <div className="px-3 py-2.5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <AlertTriangle className="w-4 h-4 text-crt-crimson shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {error.action ? (
                <span className="text-crt-crimson font-semibold">{error.action}:</span>
              ) : null}
              <span className="text-crt-text break-words">{error.message}</span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-crt-muted">
              <span>{metaParts.join(' · ')}</span>
              {showSseBadge ? (
                <span className="px-1.5 py-0.5 rounded border border-crt-amber/40 bg-crt-amber/10 text-crt-amber text-[10px]">
                  SSE: {effectiveSse ? 'Recovered' : 'Reconnecting'}
                </span>
              ) : null}
              {copyNote ? (
                <span className="text-crt-phosphor text-[10px]">{copyNote}</span>
              ) : null}
            </div>

            {error.hint ? (
              <p className="text-[11px] text-crt-text/80 leading-relaxed">{error.hint}</p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyDiagnostics()}
            disabled={copyState === 'copying'}
            title="Capture server logs, event-loop stalls, HTTP traces, and runtime state to clipboard"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-crt-crimson/45 bg-crt-bg/60 hover:bg-crt-crimson/20 text-crt-text text-[11px] transition-colors cursor-pointer disabled:opacity-60"
          >
            {copyState === 'copying' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-crt-amber" />
            ) : copyState === 'copied' ? (
              <Check className="w-3.5 h-3.5 text-crt-phosphor" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-crt-muted" />
            )}
            <span>
              {copyState === 'copying'
                ? 'Capturing…'
                : copyState === 'copied'
                  ? 'Copied!'
                  : copyState === 'failed'
                    ? 'Copy Failed'
                    : 'Copy Diagnostics'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-crt-border/70 bg-crt-bg/40 hover:bg-crt-surface text-crt-muted hover:text-crt-text text-[11px] transition-colors cursor-pointer"
          >
            <span>Details</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          <button
            type="button"
            onClick={onDismiss}
            className="px-2 py-1 rounded text-crt-muted hover:text-crt-text text-[11px] transition-colors cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      </div>

      {expanded ? (
        <div className="border-t border-crt-crimson/25 bg-crt-bg/55 px-3 py-2.5 space-y-2 text-[11px] text-crt-muted">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1">
            <div>
              <span className="text-crt-text/70">Phase:</span>{' '}
              <span className="text-crt-text">{status?.currentPhase || 'Unknown'}</span>
            </div>
            <div>
              <span className="text-crt-text/70">Active Run:</span>{' '}
              <span className="text-crt-text">
                {status?.activeRun
                  ? `#${status.activeRun.id} (${status.activeRun.triggerType}/${status.activeRun.mode})`
                  : 'None'}
              </span>
            </div>
            <div>
              <span className="text-crt-text/70">Indexer:</span>{' '}
              <span className="text-crt-text">
                {status?.indexer?.active
                  ? `${status.indexer.phase ?? 'metadata'} · ${status.indexer.currentSystem ?? 'starting'} (${status.indexer.systemsCompleted}/${status.indexer.systemsTotal})`
                  : 'Idle'}
              </span>
            </div>
            <div>
              <span className="text-crt-text/70">Storage:</span>{' '}
              <span className="text-crt-text">
                {status?.storage
                  ? `${status.storage.availability ?? 'unknown'} (writable=${String(status.storage.writable)})`
                  : 'Unknown'}
              </span>
            </div>
          </div>

          {error.rawBodyPreview ? (
            <div>
              <div className="text-crt-text/70 mb-0.5">Raw Response Preview:</div>
              <pre className="p-2 rounded bg-crt-bg/80 border border-crt-border/50 text-[10px] text-crt-text/85 whitespace-pre-wrap break-all max-h-24 overflow-auto">
                {error.rawBodyPreview}
              </pre>
            </div>
          ) : null}

          {recentTraces.length > 0 ? (
            <div>
              <div className="text-crt-text/70 mb-0.5">Recent Browser Requests:</div>
              <div className="space-y-0.5 text-[10px]">
                {recentTraces.map((trace, idx) => (
                  <div key={`${trace.timestamp}-${idx}`} className="truncate">
                    <span className={trace.ok ? 'text-crt-phosphor' : 'text-crt-crimson'}>
                      {trace.status !== null ? `HTTP ${trace.status}` : 'NET_ERR'}
                    </span>{' '}
                    <span className="text-crt-text/90">
                      {trace.method} {trace.endpoint}
                    </span>{' '}
                    <span>({formatDiagnosticDuration(trace.durationMs)})</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
