import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import {
  evaluateDiskSpaceGuardrail,
  formatReserveGbLabel,
  projectQueueDiskUsage,
} from '../shared/diskGuardrails';
import { formatStorageStatusLabel } from '../shared/storageGuardrails';
import type { ScraperConfigPublic, ServiceStatusSnapshot, SyncRunRecord } from '../types';
import {
  formatBytes,
  formatCountdown,
  formatDateTime,
  formatDurationMs,
  formatRunDuration,
  formatUptime,
} from '../utils/format';

type TelemetryTopicKey =
  | 'overview'
  | 'stream'
  | 'auth'
  | 'pacing'
  | 'schedule'
  | 'catalog'
  | 'storage';

interface ServiceTelemetrySidebarProps {
  status: ServiceStatusSnapshot;
  config: ScraperConfigPublic | null;
  runs: SyncRunRecord[];
  sseConnected: boolean;
  onReclaimSpaceInCatalog?: () => void;
  onOpenFailedQueue?: () => void;
  onOpenQueueManager?: () => void;
}

function formatPacingCompact(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  return sec >= 10 ? `${sec.toFixed(1)}s` : `${sec.toFixed(2)}s`;
}

export function ServiceTelemetrySidebar({
  status,
  config,
  runs,
  sseConnected,
  onReclaimSpaceInCatalog,
  onOpenFailedQueue,
  onOpenQueueManager,
}: ServiceTelemetrySidebarProps) {
  const [activeTopic, setActiveTopic] = useState<TelemetryTopicKey | null>(null);
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now());

  // Keep live countdowns & cooldown timers ticking smoothly between SSE snapshots
  useEffect(() => {
    const needsTick =
      Boolean(status.nextScheduledRunAt) ||
      Boolean(status.rateLimiter.cooldownUntilMs) ||
      activeTopic !== null;
    if (!needsTick) return;
    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status.nextScheduledRunAt, status.rateLimiter.cooldownUntilMs, activeTopic]);

  const authLabel = status.auth.authenticated
    ? 'Active'
    : status.auth.lastCheckedAt
      ? 'Failed'
      : status.auth.hasCompletedLogin
        ? 'Standby'
        : status.auth.configured
          ? 'Unverified'
          : 'Unset';

  const authColorClass = status.auth.authenticated
    ? 'text-crt-phosphor'
    : status.auth.lastCheckedAt
      ? 'text-crt-crimson'
      : status.auth.configured
        ? 'text-crt-amber'
        : 'text-crt-muted';

  const cooldownRemainingMs =
    status.rateLimiter.cooldownUntilMs && status.rateLimiter.cooldownUntilMs > nowTickMs
      ? status.rateLimiter.cooldownUntilMs - nowTickMs
      : 0;

  const mirroredCount = status.totals.downloadedItems + status.totals.skippedItems;
  const completionPct =
    status.totals.totalCatalogItems > 0
      ? Math.min(100, Math.round((mirroredCount / status.totals.totalCatalogItems) * 100))
      : 0;
  const completionPermille =
    status.totals.totalCatalogItems > 0
      ? Math.min(1000, Math.round((mirroredCount / status.totals.totalCatalogItems) * 1000))
      : 0;

  const pacingSpan = Math.max(1, status.rateLimiter.maxDelayMs - status.rateLimiter.minDelayMs);
  const pacingPermille = Math.max(
    0,
    Math.min(
      1000,
      Math.round(((status.rateLimiter.currentDelayMs - status.rateLimiter.minDelayMs) / pacingSpan) * 1000),
    ),
  );

  const volumeStats = useMemo(() => {
    const total = status.storage.diskTotalBytes;
    const free = status.storage.diskFreeBytes;
    if (!total || total <= 0 || free === null || free < 0) {
      return null;
    }
    const usedVolumeBytes = Math.max(status.storage.totalBytesOnDisk, total - free);
    const ratio = Math.min(1, Math.max(0, usedVolumeBytes / total));
    const pct = ratio * 100;
    const label =
      pct > 0 && pct < 0.1 ? '<0.1%' : pct < 10 ? `${pct.toFixed(1)}%` : `${Math.round(pct)}%`;
    return {
      usedVolumeBytes,
      permille: Math.round(ratio * 1000),
      label,
    };
  }, [status.storage.diskTotalBytes, status.storage.diskFreeBytes, status.storage.totalBytesOnDisk]);

  const queueDiskProjection = useMemo(
    () =>
      projectQueueDiskUsage({
        totalBytesOnDisk: status.storage.totalBytesOnDisk,
        diskFreeBytes: status.storage.diskFreeBytes,
        diskTotalBytes: status.storage.diskTotalBytes,
        queuedItems: status.totals.queuedItems,
        queuedEstimatedBytes: status.totals.queuedEstimatedBytes,
        queuedSizedItems: status.totals.queuedSizedItems,
        queuedUnsizedItems: status.totals.queuedUnsizedItems,
        minFreeDiskGb: config?.minFreeDiskGb,
      }),
    [
      status.storage.totalBytesOnDisk,
      status.storage.diskFreeBytes,
      status.storage.diskTotalBytes,
      status.totals.queuedItems,
      status.totals.queuedEstimatedBytes,
      status.totals.queuedSizedItems,
      status.totals.queuedUnsizedItems,
      config?.minFreeDiskGb,
    ],
  );

  const latestRun = status.activeRun ?? (runs.length > 0 ? runs[0] : null);
  const shortSha =
    status.build.gitSha && status.build.gitSha !== 'unknown'
      ? status.build.gitSha.slice(0, 7)
      : 'unknown';

  const rowClass = (topic: TelemetryTopicKey) =>
    `flex items-center justify-between gap-2 px-1.5 py-1 -mx-1 rounded border text-xs font-mono transition-colors cursor-default focus-visible:outline-none ${
      activeTopic === topic
        ? 'border-crt-border-strong bg-crt-elevated/85 text-crt-phosphor'
        : 'border-transparent text-crt-muted hover:bg-crt-elevated/55 hover:text-crt-text'
    }`;

  const bindTopicHandlers = (topic: TelemetryTopicKey, interactive = false) => ({
    ...(interactive ? {} : { tabIndex: 0 }),
    'aria-describedby': activeTopic === topic ? 'service-telemetry-tooltip' : undefined,
    onMouseEnter: () => setActiveTopic(topic),
    onFocus: () => setActiveTopic(topic),
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setActiveTopic((prev) => (prev === topic ? null : prev));
      }
    },
  });

  return (
    <div
      className="relative hidden lg:block border-t border-crt-border pt-4 space-y-2"
      onMouseLeave={() => setActiveTopic(null)}
    >
      {/* Section Header */}
      <div
        {...bindTopicHandlers('overview')}
        className={`flex items-center justify-between gap-2 px-1.5 py-0.5 -mx-1 rounded border text-xs font-medium transition-colors cursor-default focus-visible:outline-none ${
          activeTopic === 'overview'
            ? 'border-crt-border-strong bg-crt-elevated/85 text-crt-phosphor'
            : 'border-transparent text-crt-muted hover:text-crt-text'
        }`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Activity className="h-3.5 w-3.5 crt-drive-activity text-crt-phosphor shrink-0" />
          <span className="truncate">Service Telemetry</span>
        </span>
        <span
          className={`font-mono text-[11px] shrink-0 ${
            status.activeRun ? 'text-crt-phosphor crt-live-readout' : 'text-crt-muted/80'
          }`}
        >
          {status.activeRun ? `Run #${status.activeRun.id}` : 'Idle'}
        </span>
      </div>

      {/* Scannable Subsystem Rows */}
      <div className="space-y-0.5">
        <div {...bindTopicHandlers('stream')} className={rowClass('stream')}>
          <span className="truncate">UI Event Stream</span>
          <span
            className={`shrink-0 ${
              sseConnected ? 'text-crt-phosphor crt-live-readout' : 'text-crt-amber'
            }`}
          >
            {sseConnected ? 'Live' : 'Reconnecting'}
          </span>
        </div>

        <div {...bindTopicHandlers('auth')} className={rowClass('auth')}>
          <span className="truncate">Auth Session</span>
          <span className={`shrink-0 ${authColorClass}`}>{authLabel}</span>
        </div>

        <div {...bindTopicHandlers('pacing')} className={rowClass('pacing')}>
          <span className="truncate">Rate Pacing</span>
          <span
            className={`tabular-nums shrink-0 ${
              cooldownRemainingMs > 0 ? 'text-crt-amber' : 'text-crt-text'
            }`}
          >
            {cooldownRemainingMs > 0
              ? `Wait ${Math.ceil(cooldownRemainingMs / 1000)}s`
              : formatPacingCompact(status.rateLimiter.currentDelayMs)}
          </span>
        </div>

        <div {...bindTopicHandlers('schedule')} className={rowClass('schedule')}>
          <span className="truncate">Next Schedule</span>
          <span
            className={`tabular-nums shrink-0 ${
              status.scheduleEnabled ? 'text-crt-text' : 'text-crt-muted/85'
            }`}
          >
            {formatCountdown(status.nextScheduledRunAt)}
          </span>
        </div>

        {status.totals.failedItems > 0 && onOpenFailedQueue ? (
          <button
            type="button"
            {...bindTopicHandlers('catalog', true)}
            onClick={() => {
              setActiveTopic(null);
              onOpenFailedQueue();
            }}
            title={`Open Failed Queue (${status.totals.failedItems} failed/partial)`}
            aria-label={`Catalog Health: ${mirroredCount.toLocaleString()} mirrored, ${status.totals.failedItems} error${status.totals.failedItems === 1 ? '' : 's'} — open Failed Queue`}
            className={`group w-[calc(100%+0.5rem)] text-left ${rowClass('catalog')} cursor-pointer hover:border-crt-crimson/45 focus-visible:border-crt-crimson/70`}
          >
            <span className="truncate">Catalog Health</span>
            <span className="flex items-center gap-1.5 tabular-nums whitespace-nowrap shrink-0">
              <span className="text-crt-text">{mirroredCount.toLocaleString()}</span>
              <span aria-hidden="true" className="text-crt-muted/45">
                ·
              </span>
              <span className="inline-flex items-center gap-0.5 text-crt-crimson group-hover:underline underline-offset-2 decoration-crt-crimson/80">
                <span>{status.totals.failedItems} err</span>
                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity" />
              </span>
            </span>
          </button>
        ) : (
          <div {...bindTopicHandlers('catalog')} className={rowClass('catalog')}>
            <span className="truncate">Catalog Health</span>
            <span className="flex items-center gap-1.5 tabular-nums whitespace-nowrap shrink-0">
              <span className="text-crt-text">{mirroredCount.toLocaleString()}</span>
              {status.totals.failedItems > 0 ? (
                <>
                  <span aria-hidden="true" className="text-crt-muted/45">
                    ·
                  </span>
                  <span className="text-crt-crimson">{status.totals.failedItems} err</span>
                </>
              ) : status.totals.queuedItems > 0 ? (
                <>
                  <span aria-hidden="true" className="text-crt-muted/45">
                    /
                  </span>
                  <span className="text-crt-muted">
                    {status.totals.totalCatalogItems.toLocaleString()}
                  </span>
                </>
              ) : null}
            </span>
          </div>
        )}

        {(() => {
          const storageGuardrail = evaluateDiskSpaceGuardrail({
            diskFreeBytes: status.storage.diskFreeBytes,
            estimatedBytes: 0,
            minFreeDiskGb: config?.minFreeDiskGb,
          });
          return (
            <>
              <div {...bindTopicHandlers('storage')} className={rowClass('storage')}>
                <span className="truncate">Disk Used</span>
                <span
                  className={`tabular-nums shrink-0 ${
                    !status.storage.writable
                      ? 'text-crt-crimson'
                      : storageGuardrail.belowReserveNow
                        ? 'text-crt-amber'
                        : 'text-crt-text'
                  }`}
                >
                  {status.storage.writable
                    ? formatBytes(status.storage.totalBytesOnDisk)
                    : formatStorageStatusLabel(status.storage, 'short')}
                </span>
              </div>
              {status.totals.queuedItems > 0 && (
                onOpenQueueManager ? (
                  <button
                    type="button"
                    {...bindTopicHandlers('storage')}
                    onClick={() => {
                      setActiveTopic(null);
                      onOpenQueueManager();
                    }}
                    title={`Open Download Queue Manager (${status.totals.queuedItems.toLocaleString()} queued/active)`}
                    aria-label={
                      status.storage.writable && queueDiskProjection.hasEstimate
                        ? `After Queue: ~${formatBytes(queueDiskProjection.projectedArchiveBytes)} across ${status.totals.queuedItems.toLocaleString()} queued releases — open Download Queue Manager`
                        : `Download Queue: ${status.totals.queuedItems.toLocaleString()} queued releases — open Download Queue Manager`
                    }
                    className={`group w-[calc(100%+0.5rem)] text-left ${rowClass('storage')} cursor-pointer hover:border-crt-phosphor/45 focus-visible:border-crt-phosphor/70`}
                  >
                    <span className="truncate">
                      {status.storage.writable && queueDiskProjection.hasEstimate
                        ? 'After Queue'
                        : 'Download Queue'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 tabular-nums whitespace-nowrap shrink-0 group-hover:underline underline-offset-2 ${
                        status.storage.writable && queueDiskProjection.hasEstimate
                          ? queueDiskProjection.severity === 'exceeds'
                            ? 'text-crt-crimson font-semibold decoration-crt-crimson/80'
                            : queueDiskProjection.severity === 'tight'
                              ? 'text-crt-amber decoration-crt-amber/80'
                              : 'text-crt-phosphor/90 decoration-crt-phosphor/80'
                          : 'text-crt-amber decoration-crt-amber/80'
                      }`}
                    >
                      <span>
                        {status.storage.writable && queueDiskProjection.hasEstimate
                          ? `~${formatBytes(queueDiskProjection.projectedArchiveBytes)}`
                          : `${status.totals.queuedItems.toLocaleString()} queued`}
                      </span>
                      <ArrowUpRight className="h-3 w-3 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity" />
                    </span>
                  </button>
                ) : status.storage.writable && queueDiskProjection.hasEstimate ? (
                  <div {...bindTopicHandlers('storage')} className={rowClass('storage')}>
                    <span className="truncate">After Queue</span>
                    <span
                      className={`tabular-nums shrink-0 ${
                        queueDiskProjection.severity === 'exceeds'
                          ? 'text-crt-crimson font-semibold'
                          : queueDiskProjection.severity === 'tight'
                            ? 'text-crt-amber'
                            : 'text-crt-phosphor/90'
                      }`}
                    >
                      ~{formatBytes(queueDiskProjection.projectedArchiveBytes)}
                    </span>
                  </div>
                ) : null
              )}
              {status.storage.totalBytesOnDisk > 0 && onReclaimSpaceInCatalog && (
                <div className="pt-1.5 mt-1 border-t border-crt-border/70 flex items-center justify-between gap-2 px-1.5">
                  <span
                    className={`text-[10px] font-mono tabular-nums truncate ${
                      storageGuardrail.belowReserveNow ? 'text-crt-amber' : 'text-crt-muted'
                    }`}
                  >
                    {status.storage.diskFreeBytes !== null
                      ? `${formatBytes(status.storage.diskFreeBytes)} free`
                      : 'Mirror storage'}
                  </span>
                  <button
                    type="button"
                    onClick={onReclaimSpaceInCatalog}
                    title="Jump to Downloaded items sorted by largest file size to reclaim disk space without deleting catalog entries"
                    className="inline-flex items-center gap-0.5 text-[10px] font-mono text-crt-amber hover:underline cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span>Free Space</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0" />
                  </button>
                </div>
              )}
            </>
          );
        })()}
      </div>

      {/* Floating CRT Subsystem Telemetry Popover */}
      {activeTopic && (
        <div
          id="service-telemetry-tooltip"
          role="tooltip"
          className="pointer-events-none absolute left-full top-0 ml-3 z-40 w-76 rounded-md border border-crt-border-strong bg-crt-surface/98 p-3.5 shadow-2xl backdrop-blur-md"
        >
          <div aria-hidden="true" className="crt-edge-beam">
            <span />
          </div>

          {activeTopic === 'overview' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  Daemon &amp; Runtime Overview
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span>{status.podId}</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {status.build.version} ({shortSha})
                  </span>
                </div>
              </div>

              <div className="mt-2.5 pt-2.5 border-t border-crt-border text-[11px] font-mono text-crt-phosphor/95 leading-relaxed break-words">
                {status.currentPhase}
              </div>

              <dl className="mt-2.5 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Process Uptime</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {formatUptime(status.uptimeSeconds)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">SQLite Schema</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    v{status.schemaVersion} · WAL
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">SQLite Footprint</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {formatBytes(status.storage.sqliteBytes)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Mirrored Systems</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.systems.length.toLocaleString()}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Total Sync Runs</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.totals.totalRuns.toLocaleString()}
                  </dd>
                </div>
              </dl>
            </>
          )}

          {activeTopic === 'stream' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  UI Event Stream &amp; Node
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span>SSE /api/events</span>
                  <span aria-hidden="true"> · </span>
                  <span>{status.podId}</span>
                </div>
              </div>

              <dl className="mt-3 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Push Channel</dt>
                  <dd
                    className={`text-right whitespace-nowrap ${
                      sseConnected ? 'text-crt-phosphor font-semibold' : 'text-crt-amber'
                    }`}
                  >
                    {sseConnected ? 'Connected (Live SSE)' : 'Reconnecting…'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Process Uptime</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {formatUptime(status.uptimeSeconds)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Active Transfer</dt>
                  <dd className="text-crt-text text-right truncate">
                    {status.activeTransfer
                      ? `${formatBytes(status.activeTransfer.bytesPerSec)}/s${
                          status.activeTransfer.activeChunks && status.activeTransfer.activeChunks > 1
                            ? ` · ${status.activeTransfer.activeChunks} chunks`
                            : ''
                        }`
                      : 'Idle'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">SQLite Engine</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    v{status.schemaVersion} · {formatBytes(status.storage.sqliteBytes)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Build Revision</dt>
                  <dd className="text-crt-muted text-right truncate">
                    {status.build.version} · {shortSha}
                  </dd>
                </div>
              </dl>

              <div className="mt-2.5 pt-2 border-t border-crt-border text-[11px] font-mono text-crt-muted leading-relaxed break-words">
                {status.currentPhase}
              </div>
            </>
          )}

          {activeTopic === 'auth' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  Upstream Auth Session
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span>{config?.username ? `Account: ${config.username}` : 'Credentials unset'}</span>
                  <span aria-hidden="true"> · </span>
                  <span>AES-256-GCM</span>
                </div>
              </div>

              <dl className="mt-3 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Session State</dt>
                  <dd className={`text-right whitespace-nowrap font-semibold ${authColorClass}`}>
                    {status.auth.authenticated
                      ? 'Authenticated'
                      : status.auth.lastCheckedAt
                        ? 'Verification Failed'
                        : status.auth.hasCompletedLogin
                          ? 'Persisted Standby'
                          : status.auth.configured
                            ? 'Unverified'
                            : 'Not Configured'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Cookie Jar</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.auth.cookieCount.toLocaleString()} active cookie
                    {status.auth.cookieCount === 1 ? '' : 's'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Last Login</dt>
                  <dd className="text-crt-text text-right truncate">
                    {formatDateTime(status.auth.lastAuthenticatedAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Last Checked</dt>
                  <dd className="text-crt-text text-right truncate">
                    {formatDateTime(status.auth.lastCheckedAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Target Repo</dt>
                  <dd className="text-crt-phosphor/90 text-right truncate">
                    {config?.baseUrl
                      ? config.baseUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
                      : 'retrogametalk.com/repo'}
                  </dd>
                </div>
              </dl>

              {status.auth.lastMessage && (
                <div className="mt-2.5 pt-2 border-t border-crt-border text-[11px] font-mono text-crt-muted leading-relaxed break-words">
                  {status.auth.lastMessage}
                </div>
              )}
            </>
          )}

          {activeTopic === 'pacing' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  Adaptive AIMD Rate Limiter
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span>Polite Jitter (±15%)</span>
                  <span aria-hidden="true"> · </span>
                  <span>{config?.maxConcurrency ?? 1}x Worker</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {(config?.downloadChunkConcurrency ?? 1) > 1
                      ? `${config?.downloadChunkConcurrency ?? 1}x Chunks`
                      : '1x Stream'}
                  </span>
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-crt-border space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                  <span className="text-crt-muted">Inter-Request Delay</span>
                  <span
                    className={
                      cooldownRemainingMs > 0
                        ? 'text-crt-amber font-semibold'
                        : 'text-crt-phosphor font-semibold'
                    }
                  >
                    {formatDurationMs(status.rateLimiter.currentDelayMs)}
                  </span>
                </div>
                <progress
                  max={1000}
                  value={Math.max(30, pacingPermille)}
                  aria-label="Current AIMD rate-limiter delay within configured bounds"
                  className="block h-1.5 w-full overflow-hidden rounded-xs bg-crt-bg border border-crt-border [&::-webkit-progress-bar]:bg-crt-bg [&::-webkit-progress-value]:bg-crt-phosphor [&::-moz-progress-bar]:bg-crt-phosphor"
                />
              </div>

              <dl className="mt-2.5 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Delay Bounds</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {formatPacingCompact(status.rateLimiter.minDelayMs)} –{' '}
                    {formatPacingCompact(status.rateLimiter.maxDelayMs)} (
                    {status.rateLimiter.backoffMultiplier}x)
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Avg Latency</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.rateLimiter.totalRequests > 0
                      ? `${status.rateLimiter.avgLatencyMs.toLocaleString()} ms`
                      : '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Total Requests</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.rateLimiter.totalRequests.toLocaleString()}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Healthy Streak</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.rateLimiter.consecutiveSuccesses} / 5 req
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">429 / 503 Hits</dt>
                  <dd
                    className={`text-right whitespace-nowrap ${
                      status.rateLimiter.rateLimitHits > 0 ? 'text-crt-amber' : 'text-crt-text'
                    }`}
                  >
                    {status.rateLimiter.rateLimitHits.toLocaleString()}
                  </dd>
                </div>
              </dl>
            </>
          )}

          {activeTopic === 'schedule' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  Scheduler &amp; Sync Runs
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span>{status.scheduleEnabled ? 'Cron Active' : 'Cron Paused'}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{status.cronSchedule}</span>
                </div>
              </div>

              <dl className="mt-3 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Next Run</dt>
                  <dd className="text-crt-phosphor text-right truncate">
                    {status.nextScheduledRunAt
                      ? `${formatDateTime(status.nextScheduledRunAt)} (${formatCountdown(status.nextScheduledRunAt)})`
                      : 'Schedule Paused'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Watermark</dt>
                  <dd className="text-crt-text text-right truncate">
                    {formatDateTime(status.lastWatermarkAt)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Total Runs</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.totals.totalRuns.toLocaleString()}
                  </dd>
                </div>

                {latestRun && (
                  <>
                    <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-crt-border/70">
                      <dt className="text-crt-muted shrink-0">Latest Run</dt>
                      <dd className="text-crt-text text-right truncate">
                        #{latestRun.id} · {latestRun.dryRun ? 'dry-run' : latestRun.mode} (
                        {latestRun.status})
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-crt-muted shrink-0">Run Yield</dt>
                      <dd className="text-crt-text text-right whitespace-nowrap">
                        +{latestRun.downloadedCount.toLocaleString()} dl ·{' '}
                        {formatBytes(latestRun.bytesDownloaded)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-crt-muted shrink-0">Run Duration</dt>
                      <dd className="text-crt-muted text-right whitespace-nowrap">
                        {formatRunDuration(latestRun.startedAt, latestRun.finishedAt)}
                      </dd>
                    </div>
                  </>
                )}
              </dl>
            </>
          )}

          {activeTopic === 'catalog' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  Catalog &amp; Preservation Health
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span>{status.systems.length} System(s)</span>
                  <span aria-hidden="true"> · </span>
                  <span>{status.releaseTypes.length} Release Type(s)</span>
                </div>
              </div>

              <div className="mt-3 pt-2.5 border-t border-crt-border space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                  <span className="text-crt-muted">Mirrored Coverage</span>
                  <span className="text-crt-phosphor font-semibold">
                    {mirroredCount.toLocaleString()} /{' '}
                    {status.totals.totalCatalogItems.toLocaleString()} ({completionPct}%)
                  </span>
                </div>
                <progress
                  max={1000}
                  value={mirroredCount > 0 ? Math.max(24, completionPermille) : 0}
                  aria-label="Catalog mirrored completion"
                  className="block h-1.5 w-full overflow-hidden rounded-xs bg-crt-bg border border-crt-border [&::-webkit-progress-bar]:bg-crt-bg [&::-webkit-progress-value]:bg-crt-phosphor [&::-moz-progress-bar]:bg-crt-phosphor"
                />
              </div>

              <dl className="mt-2.5 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                {status.totals.availableItems > 0 && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-crt-muted">Available (Indexed)</dt>
                    <dd className="text-crt-phosphor/85 text-right whitespace-nowrap">
                      {status.totals.availableItems.toLocaleString()}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Queued / Active</dt>
                  <dd
                    className={`text-right whitespace-nowrap ${
                      status.totals.queuedItems > 0 ? 'text-crt-amber' : 'text-crt-text'
                    }`}
                  >
                    {status.totals.queuedItems.toLocaleString()}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Failed / Partial</dt>
                  <dd
                    className={`text-right whitespace-nowrap ${
                      status.totals.failedItems > 0 ? 'text-crt-crimson' : 'text-crt-text'
                    }`}
                  >
                    {status.totals.failedItems.toLocaleString()}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Installed to Device</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {status.totals.installedItems.toLocaleString()} /{' '}
                    {mirroredCount.toLocaleString()}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Mirrored Size</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {formatBytes(status.totals.totalBytesMirrored)}
                  </dd>
                </div>
              </dl>
              {status.totals.failedItems > 0 && onOpenFailedQueue && (
                <div className="mt-2.5 pt-2 border-t border-crt-border flex items-center justify-between gap-2 text-[11px] font-mono text-crt-crimson">
                  <span>Click to inspect in Failed Queue</span>
                  <ArrowUpRight className="h-3 w-3 shrink-0" />
                </div>
              )}
            </>
          )}

          {activeTopic === 'storage' && (
            <>
              <div className="space-y-0.5 min-w-0">
                <div className="font-display text-sm font-semibold text-crt-text leading-snug">
                  Repository Volume &amp; Storage
                </div>
                <div className="text-[11px] font-mono text-crt-muted truncate">
                  <span className={status.storage.writable ? 'text-crt-phosphor' : 'text-crt-crimson'}>
                    {status.storage.writable
                      ? 'Read / Write'
                      : `${formatStorageStatusLabel(status.storage, 'long')}${status.storage.errorCode ? ` (${status.storage.errorCode})` : ''}`}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {status.storage.totalFilesOnDisk.toLocaleString()} file
                    {status.storage.totalFilesOnDisk === 1 ? '' : 's'}
                  </span>
                </div>
                {!status.storage.writable && status.storage.errorMessage && (
                  <p className="text-[11px] font-mono text-crt-crimson/90 leading-snug pt-0.5 break-words">
                    {status.storage.errorMessage}
                  </p>
                )}
              </div>

              {volumeStats && (
                <div className="mt-3 pt-2.5 border-t border-crt-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <span className="text-crt-muted">Volume Capacity</span>
                    <span className="text-crt-phosphor font-semibold">
                      {formatBytes(volumeStats.usedVolumeBytes)} /{' '}
                      {formatBytes(status.storage.diskTotalBytes)} ({volumeStats.label})
                    </span>
                  </div>
                  {queueDiskProjection.hasEstimate &&
                  queueDiskProjection.currentVolumePermille !== null &&
                  queueDiskProjection.queuedVolumePermille !== null ? (
                    <>
                      <div
                        role="img"
                        aria-label={`Volume capacity ${volumeStats.label} used, projected ${
                          queueDiskProjection.projectedVolumePct !== null
                            ? `${Math.round(queueDiskProjection.projectedVolumePct)}%`
                            : 'higher'
                        } after queue`}
                        className="flex h-1.5 w-full overflow-hidden rounded-xs bg-crt-bg border border-crt-border"
                      >
                        <div
                          className="h-full bg-crt-phosphor"
                          style={{
                            width: `${Math.max(2.4, queueDiskProjection.currentVolumePermille / 10)}%`,
                          }}
                        />
                        <div
                          className={`h-full ${
                            queueDiskProjection.severity === 'exceeds'
                              ? 'bg-crt-crimson'
                              : 'bg-crt-amber/80'
                          }`}
                          style={{
                            width: `${Math.max(1, queueDiskProjection.queuedVolumePermille / 10)}%`,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-crt-muted">
                        <span>Now {volumeStats.label}</span>
                        <span
                          className={
                            queueDiskProjection.severity === 'exceeds'
                              ? 'text-crt-crimson font-semibold'
                              : queueDiskProjection.severity === 'tight'
                                ? 'text-crt-amber'
                                : 'text-crt-amber/90'
                          }
                        >
                          {queueDiskProjection.projectedVolumePct !== null
                            ? queueDiskProjection.projectedVolumePct > 100
                              ? `After queue >100% (${Math.round(queueDiskProjection.projectedVolumePct)}%)`
                              : `After queue ~${
                                  queueDiskProjection.projectedVolumePct < 10
                                    ? queueDiskProjection.projectedVolumePct.toFixed(1)
                                    : Math.round(queueDiskProjection.projectedVolumePct)
                                }%`
                            : 'After queue'}
                        </span>
                      </div>
                    </>
                  ) : (
                    <progress
                      max={1000}
                      value={Math.max(24, volumeStats.permille)}
                      aria-label="Repository volume capacity usage"
                      className="block h-1.5 w-full overflow-hidden rounded-xs bg-crt-bg border border-crt-border [&::-webkit-progress-bar]:bg-crt-bg [&::-webkit-progress-value]:bg-crt-phosphor [&::-moz-progress-bar]:bg-crt-phosphor"
                    />
                  )}
                </div>
              )}

              <dl className="mt-2.5 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Mirrored Archive</dt>
                  <dd className="text-crt-phosphor text-right whitespace-nowrap">
                    {formatBytes(status.storage.totalBytesOnDisk)}
                  </dd>
                </div>
                {queueDiskProjection.hasQueue && (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-crt-muted">
                        Queued ({queueDiskProjection.queuedItems.toLocaleString()})
                      </dt>
                      <dd className="text-crt-amber text-right whitespace-nowrap">
                        {queueDiskProjection.hasEstimate
                          ? `+~${formatBytes(queueDiskProjection.queuedRemainingBytes)}${
                              queueDiskProjection.queuedUnsizedItems > 0
                                ? ` (${queueDiskProjection.queuedSizedItems}/${queueDiskProjection.queuedItems} sized)`
                                : ''
                            }`
                          : 'Size pending'}
                      </dd>
                    </div>
                    {queueDiskProjection.hasEstimate && (
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-crt-muted">Projected Archive</dt>
                        <dd className="text-crt-text font-semibold text-right whitespace-nowrap">
                          ~{formatBytes(queueDiskProjection.projectedArchiveBytes)}
                        </dd>
                      </div>
                    )}
                    {queueDiskProjection.hasEstimate &&
                      queueDiskProjection.projectedFreeBytes !== null && (
                        <div className="flex items-center justify-between gap-3">
                          <dt className="text-crt-muted">Projected Free</dt>
                          <dd
                            className={`text-right whitespace-nowrap font-semibold ${
                              queueDiskProjection.severity === 'exceeds'
                                ? 'text-crt-crimson'
                                : queueDiskProjection.severity === 'tight'
                                  ? 'text-crt-amber'
                                  : 'text-crt-phosphor'
                            }`}
                          >
                            {queueDiskProjection.projectedFreeBytes < 0
                              ? `−${formatBytes(Math.abs(queueDiskProjection.projectedFreeBytes))} short`
                              : `~${formatBytes(queueDiskProjection.projectedFreeBytes)}`}
                          </dd>
                        </div>
                      )}
                  </>
                )}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">Volume Free</dt>
                  <dd
                    className={`text-right whitespace-nowrap ${
                      evaluateDiskSpaceGuardrail({
                        diskFreeBytes: status.storage.diskFreeBytes,
                        estimatedBytes: 0,
                        minFreeDiskGb: config?.minFreeDiskGb,
                      }).belowReserveNow
                        ? 'text-crt-amber font-semibold'
                        : 'text-crt-text'
                    }`}
                  >
                    {formatBytes(status.storage.diskFreeBytes)}
                  </dd>
                </div>
                {config && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-crt-muted">Safety Reserve</dt>
                    <dd className="text-crt-text text-right whitespace-nowrap">
                      {formatReserveGbLabel(config.minFreeDiskGb)}
                    </dd>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted">SQLite Database</dt>
                  <dd className="text-crt-text text-right whitespace-nowrap">
                    {formatBytes(status.storage.sqliteBytes)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-crt-muted shrink-0">Mirror Path</dt>
                  <dd className="text-crt-muted text-right truncate">
                    {status.storage.downloadDir}
                  </dd>
                </div>
              </dl>
              {queueDiskProjection.hasEstimate &&
                (queueDiskProjection.severity === 'exceeds' ||
                  queueDiskProjection.severity === 'tight') && (
                  <div
                    className={`mt-2.5 pt-2 border-t border-crt-border text-[11px] font-mono leading-snug ${
                      queueDiskProjection.severity === 'exceeds'
                        ? 'text-crt-crimson'
                        : 'text-crt-amber'
                    }`}
                  >
                    {queueDiskProjection.shortfallBytes > 0
                      ? `Queued downloads exceed free space by ~${formatBytes(queueDiskProjection.shortfallBytes)} — guardrail will pause at ${formatReserveGbLabel(queueDiskProjection.guardrail.reserveGb)} reserve.`
                      : queueDiskProjection.guardrail.exceedsUsable
                        ? `Queue dips below ${formatReserveGbLabel(queueDiskProjection.guardrail.reserveGb)} safety reserve — guardrail will pause automatically.`
                        : 'Projected usage exceeds 90% of volume capacity.'}
                  </div>
                )}
              {queueDiskProjection.hasQueue && onOpenQueueManager && (
                <div className="mt-2.5 pt-2 border-t border-crt-border flex items-center justify-between gap-2 text-[11px] font-mono text-crt-phosphor">
                  <span>Click After Queue to open Queue Manager</span>
                  <ArrowUpRight className="h-3 w-3 shrink-0" />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
