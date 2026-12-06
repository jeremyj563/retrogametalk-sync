import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BulkInstallKnownItemMeta,
  BulkStorageInstallerController,
} from '../hooks/useBulkStorageInstaller';
import type { SmartRomFilterContext } from '../shared/smartRomPicker';
import type {
  EvictLocalFilesResult,
  RepositoryItemRecord,
  ServiceStatusSnapshot,
} from '../types';
import { resolveItemDeviceInstallState } from '../utils/deviceInstallView';
import { readJsonSafely } from '../utils/http';
import { evaluateRetryAvailability } from '../utils/retryActionState';
import { isFileSystemAccessSupported } from '../utils/sdCardFs';
import { GameDetailDrawer, type GameDetailNavigation } from './GameDetailDrawer';

interface FailedQueueDrawerProps {
  open: boolean;
  focusNonce?: number | null;
  status: ServiceStatusSnapshot;
  installer?: BulkStorageInstallerController;
  allowedReleaseTypes?: string[];
  catalogRevision: number;
  activeRetryItemId?: number | null;
  onClose: () => void;
  onRetryItem: (itemId: number, fileId?: number, options?: { dryRun?: boolean }) => Promise<void>;
  onRetryAllFailed: (options?: { system?: string; ids?: number[]; dryRun?: boolean }) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
}

export function FailedQueueDrawer({
  open,
  focusNonce = null,
  status,
  installer,
  allowedReleaseTypes,
  catalogRevision,
  activeRetryItemId = null,
  onClose,
  onRetryItem,
  onRetryAllFailed,
  onRefreshStatus,
}: FailedQueueDrawerProps) {
  const [items, setItems] = useState<RepositoryItemRecord[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [systemFilter, setSystemFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [batchRetrying, setBatchRetrying] = useState(false);
  const [retryDryRun, setRetryDryRun] = useState(false);
  const [activeDetailItem, setActiveDetailItem] = useState<RepositoryItemRecord | null>(null);

  const [rendered, setRendered] = useState(open);
  const [expanded, setExpanded] = useState(false);
  const [accordionSettled, setAccordionSettled] = useState(false);
  const [spotlightNonce, setSpotlightNonce] = useState<number | null>(null);

  const reqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);
  const activeDetailIdRef = useRef<number | null>(null);
  const lastHandledRevisionRef = useRef(catalogRevision);
  const lastHandledFocusNonceRef = useRef<number | null>(null);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const hasLoadedOnceRef = useRef(false);
  const accordionRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    activeDetailIdRef.current = activeDetailItem?.id ?? null;
  }, [activeDetailItem?.id]);

  useEffect(() => {
    if (!installer) return;
    return installer.subscribeItemsInstalled((updatedItems) => {
      if (updatedItems.length === 0) return;
      const byId = new Map(updatedItems.map((row) => [row.id, row]));
      setActiveDetailItem((current) => (current ? (byId.get(current.id) ?? current) : current));
    });
  }, [installer]);

  const effectiveMountedDeviceName =
    installer ? installer.activeDeviceName || installer.sdRootHandle?.name || null : null;
  const activeDeviceProfile = installer?.activeDeviceProfile ?? null;
  const fsSupport = useMemo(() => isFileSystemAccessSupported(), []);
  const smartFilterContext = useMemo<SmartRomFilterContext>(
    () => ({
      syncIncludeTags: allowedReleaseTypes,
    }),
    [allowedReleaseTypes],
  );
  const detailKnownItemMetaMap = useMemo(() => {
    const map = new Map<number, BulkInstallKnownItemMeta>();
    if (activeDetailItem) {
      map.set(activeDetailItem.id, {
        title: activeDetailItem.title,
        systemName: activeDetailItem.systemName,
        previousInstalledFilename: activeDetailItem.installedFilename,
      });
    }
    return map;
  }, [activeDetailItem]);

  const activeDetailInstallState = useMemo(
    () =>
      activeDetailItem && installer
        ? resolveItemDeviceInstallState(
            activeDetailItem.id,
            installer.job,
            installer.metrics,
            effectiveMountedDeviceName,
          )
        : null,
    [activeDetailItem, installer, effectiveMountedDeviceName],
  );

  const activeDetailTransfer = useMemo(() => {
    if (!activeDetailItem) return null;
    const parallel = status.activeTransfers ?? [];
    return (
      parallel.find((t) => t.itemId === activeDetailItem.id) ??
      (status.activeTransfer?.itemId === activeDetailItem.id ? status.activeTransfer : null)
    );
  }, [activeDetailItem, status.activeTransfers, status.activeTransfer]);

  const handleExpressInstallDetail = useCallback(
    (id: number) => {
      if (!installer) return;
      if (installer.isBusy && !installer.canAppendToQueue) {
        if (installer.job?.itemIds.includes(id)) {
          installer.openModal();
        }
        return;
      }
      if (installer.sdRootHandle || fsSupport.supported) {
        void installer.startExpressInstall([id], smartFilterContext, detailKnownItemMetaMap);
      } else {
        void installer.openReviewQueue([id], smartFilterContext, detailKnownItemMetaMap);
      }
    },
    [installer, fsSupport.supported, smartFilterContext, detailKnownItemMetaMap],
  );

  const handleUpgradeDetail = useCallback(
    (id: number) => {
      if (!installer) return;
      if (installer.isBusy && !installer.canAppendToQueue) {
        if (installer.job?.itemIds.includes(id)) {
          installer.openModal();
        }
        return;
      }
      if (installer.sdRootHandle || fsSupport.supported) {
        void installer.upgradeOutdatedItems([id], smartFilterContext, detailKnownItemMetaMap);
      } else {
        void installer.openReviewQueue([id], smartFilterContext, detailKnownItemMetaMap);
      }
    },
    [installer, fsSupport.supported, smartFilterContext, detailKnownItemMetaMap],
  );

  const handleExportDetailToSdCard = useCallback(
    (id: number) => {
      if (!installer) return;
      void installer.openReviewQueue([id], smartFilterContext, detailKnownItemMetaMap);
    },
    [installer, smartFilterContext, detailKnownItemMetaMap],
  );

  const handleUninstallDetailFromDevice = useCallback(
    async (targetItem: RepositoryItemRecord) => {
      if (!installer) return;
      const res = await installer.uninstallItemsFromMountedDevice([targetItem]);
      if (res.uninstalledCount > 0) {
        const updated = res.updatedItems.find((row) => row.id === targetItem.id);
        if (updated) {
          setActiveDetailItem((current) => (current?.id === targetItem.id ? updated : current));
        }
        await onRefreshStatus();
      }
      return res;
    },
    [installer, onRefreshStatus],
  );

  const effectiveRetryingId =
    retryingId ??
    (status.activeRun?.triggerType === 'retry'
      ? (activeRetryItemId ?? status.activeTransfer?.itemId ?? null)
      : null);

  const loadFailedQueue = useCallback(
    async (silent = false) => {
      const reqId = ++reqSeqRef.current;
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams({
          search,
          system: systemFilter,
          status: 'needs_retry',
          tag: 'all',
          genre: 'all',
          region: 'all',
          language: 'all',
          sort: 'discovered_desc',
          limit: '150',
          offset: '0',
        });
        const res = await fetch(`/api/items?${qs.toString()}`);
        if (!res.ok || reqId !== reqSeqRef.current) return;
        const data = await res.json();
        if (reqId !== reqSeqRef.current) return;

        const nextItems = (data.items || []) as RepositoryItemRecord[];
        setItems(nextItems);
        setTotalItems(data.total || 0);
        hasLoadedOnceRef.current = true;

        if (!silent) {
          setConfirmBulkDelete(false);
        }

        const visibleIds = new Set(nextItems.map((i) => i.id));
        setSelectedIds((prev) => {
          if (prev.size === 0) return prev;
          const pruned = new Set<number>();
          prev.forEach((id) => {
            if (visibleIds.has(id)) pruned.add(id);
          });
          return pruned;
        });

        const openDetailId = activeDetailIdRef.current;
        if (silent && openDetailId !== null) {
          const detailRes = await fetch(`/api/items/${openDetailId}`);
          if (detailRes.ok) {
            const detailData = await detailRes.json();
            if (detailData.item) {
              setActiveDetailItem((current) =>
                current?.id === openDetailId ? (detailData.item as RepositoryItemRecord) : current,
              );
            }
          }
        }
      } finally {
        if (reqId === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [search, systemFilter],
  );

  useEffect(() => {
    if (!open) return;
    lastHandledRevisionRef.current = catalogRevision;
    void loadFailedQueue(hasLoadedOnceRef.current);
  }, [open, loadFailedQueue]);

  useEffect(() => {
    if (!open) return;
    if (catalogRevision === lastHandledRevisionRef.current) return;
    lastHandledRevisionRef.current = catalogRevision;
    void loadFailedQueue(true);
  }, [open, catalogRevision, loadFailedQueue]);

  useEffect(() => {
    if (open) return;
    setConfirmBulkDelete(false);
    setActiveDetailItem(null);
  }, [open]);

  useEffect(() => {
    if (open) {
      setRendered(true);
      return;
    }
    setExpanded(false);
  }, [open]);

  useEffect(() => {
    if (!open || !rendered) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setExpanded(true);
      return;
    }

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let waitTimer = 0;

    const triggerExpand = () => {
      if (cancelled) return;
      raf1 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        // Commit 0fr layout geometry for freshly mounted rows before switching to 1fr
        void accordionRef.current?.getBoundingClientRect();
        raf2 = window.requestAnimationFrame(() => {
          if (!cancelled) {
            setExpanded(true);
          }
        });
      });
    };

    if (loading && !hasLoadedOnceRef.current) {
      waitTimer = window.setTimeout(triggerExpand, 120);
    } else {
      triggerExpand();
    }

    return () => {
      cancelled = true;
      if (waitTimer) window.clearTimeout(waitTimer);
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [open, rendered, loading]);

  useEffect(() => {
    if (open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      return;
    }
    if (!rendered) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setRendered(false);
      return;
    }

    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setRendered(false);
    }, 280);

    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [open, rendered]);

  useEffect(() => {
    if (!open || !expanded) {
      setAccordionSettled(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setAccordionSettled(true);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [open, expanded]);

  useEffect(() => {
    if (focusNonce === null || !open || !rendered) return;
    if (lastHandledFocusNonceRef.current === focusNonce) return;
    lastHandledFocusNonceRef.current = focusNonce;

    setSpotlightNonce(focusNonce);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    const scrollToPanel = () => {
      rafId = window.requestAnimationFrame(() => {
        const targetEl = panelRef.current ?? accordionRef.current;
        if (!targetEl) return;
        const stickyHeader = document.querySelector('header');
        const headerHeight = stickyHeader ? stickyHeader.getBoundingClientRect().height : 68;
        const topOffset = headerHeight + 20;
        const elementTop = targetEl.getBoundingClientRect().top + window.scrollY;
        window.scrollTo({
          top: Math.max(0, elementTop - topOffset),
          behavior: prefersReducedMotion ? 'auto' : 'smooth',
        });
      });
    };

    const scrollTimer = window.setTimeout(scrollToPanel, expandedRef.current ? 0 : 140);
    const clearTimer = window.setTimeout(() => {
      setSpotlightNonce((current) => (current === focusNonce ? null : current));
    }, 2600);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [focusNonce, open, rendered]);

  const handleAccordionTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== accordionRef.current) return;
    if (e.propertyName !== 'grid-template-rows') return;
    if (open && expanded) {
      setAccordionSettled(true);
    } else if (!open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      setRendered(false);
    }
  };

  const allSelected = items.length > 0 && items.every((i) => selectedIds.has(i.id));

  const toggleAll = () => {
    setConfirmBulkDelete(false);
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  const toggleItem = (id: number) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const closeDetailDrawer = useCallback(() => {
    detailReqSeqRef.current += 1;
    setActiveDetailItem(null);
  }, []);

  const openDetailItem = useCallback(async (item: RepositoryItemRecord) => {
    const reqSeq = ++detailReqSeqRef.current;
    setActiveDetailItem(item);
    try {
      const res = await fetch(`/api/items/${item.id}`);
      if (reqSeq !== detailReqSeqRef.current || !res.ok) return;
      const data = await res.json();
      if (reqSeq !== detailReqSeqRef.current) return;
      if (data.item) {
        const fresh = data.item as RepositoryItemRecord;
        setActiveDetailItem((current) => (current?.id === fresh.id ? fresh : current));
        setItems((prev) => prev.map((row) => (row.id === fresh.id ? fresh : row)));
      }
    } catch {
      // Keep optimistic cached item open on transient error
    }
  }, []);

  const detailNavigation = useMemo<GameDetailNavigation | null>(() => {
    if (!activeDetailItem || items.length === 0) return null;
    const idx = items.findIndex((row) => row.id === activeDetailItem.id);
    if (idx < 0) return null;
    const prevItem = idx > 0 ? items[idx - 1] ?? null : null;
    const nextItem = idx < items.length - 1 ? items[idx + 1] ?? null : null;
    return {
      currentIndex: idx + 1,
      totalCount: Math.max(totalItems, items.length),
      canPrev: Boolean(prevItem),
      canNext: Boolean(nextItem),
      prevTitle: prevItem?.title ?? null,
      nextTitle: nextItem?.title ?? null,
      orderLabel: 'Failed Queue Order',
      onPrev: () => {
        if (prevItem) void openDetailItem(prevItem);
      },
      onNext: () => {
        if (nextItem) void openDetailItem(nextItem);
      },
    };
  }, [activeDetailItem, items, openDetailItem, totalItems]);

  const handleRetry = async (
    id: number,
    fileId?: number,
    options?: { dryRun?: boolean },
  ) => {
    setRetryingId(id);
    try {
      await onRetryItem(id, fileId, { dryRun: options?.dryRun ?? retryDryRun });
      await loadFailedQueue(true);
      if (activeDetailItem?.id === id) {
        const res = await fetch(`/api/items/${id}`);
        if (res.ok) {
          const parsed = await readJsonSafely<{ item?: RepositoryItemRecord }>(res);
          if (parsed.ok && parsed.data?.item) {
            setActiveDetailItem(parsed.data.item);
          }
        }
      }
    } finally {
      setRetryingId(null);
    }
  };

  const handleBatchRetry = async (ids?: number[]) => {
    setBatchRetrying(true);
    try {
      await onRetryAllFailed({
        system: systemFilter !== 'all' ? systemFilter : undefined,
        ids: ids && ids.length > 0 ? ids : undefined,
        dryRun: retryDryRun,
      });
      setSelectedIds(new Set());
      setConfirmBulkDelete(false);
      await loadFailedQueue(true);
    } catch {
      // Error surfaced via top-level errorBanner in App.tsx
    } finally {
      setBatchRetrying(false);
    }
  };

  const handleDeleteItems = async (ids: number[]) => {
    if (ids.length === 0) return;
    setDeletingKey(ids.length === 1 ? `item-${ids[0]}` : 'bulk');
    try {
      const res = await fetch('/api/items', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (res.ok) {
        setSelectedIds(new Set());
        setConfirmBulkDelete(false);
        if (activeDetailItem && ids.includes(activeDetailItem.id)) {
          closeDetailDrawer();
        }
        await Promise.all([loadFailedQueue(true), onRefreshStatus()]);
      }
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <>
      <div
        ref={accordionRef}
        data-open={expanded ? 'true' : 'false'}
        data-settled={accordionSettled ? 'true' : 'false'}
        aria-hidden={!open}
        inert={!open}
        onTransitionEnd={handleAccordionTransitionEnd}
        className="crt-accordion-grid"
      >
        <div className="crt-accordion-inner">
          {rendered && (
            <div ref={panelRef} className="pt-6">
              <div className="relative">
                {spotlightNonce !== null && (
                  <div
                    key={`failedQueue-${spotlightNonce}`}
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-px rounded-md z-20 crt-section-spotlight"
                  />
                )}
                <section
                  aria-label="Failed Queue Drawer"
                  className="relative crt-panel-living border border-crt-border bg-crt-surface rounded-md overflow-hidden"
                >
                  <div aria-hidden="true" className="crt-edge-beam">
                    <span />
                  </div>
        {/* Drawer Header Bar */}
        <div className="px-5 py-4 border-b border-crt-border flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              {status.totals.failedItems > 0 ? (
                <XCircle className="h-4 w-4 text-crt-crimson shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-crt-phosphor shrink-0" />
              )}
              <h2 className="font-display text-base font-semibold text-crt-text tabular-nums">
                Failed Queue ({status.totals.failedItems})
              </h2>
            </div>
            <p className="text-xs text-crt-muted">
              Inspect failed or partial downloads, retry transfers inline, or remove broken entries without leaving Sync.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(() => {
              const retryAvailability = evaluateRetryAvailability({
                activeRun: status.activeRun,
                hasCompletedLogin: status.auth.hasCompletedLogin,
                isDryRun: retryDryRun,
              });
              const dryRunAvailability = evaluateRetryAvailability({
                activeRun: status.activeRun,
                hasCompletedLogin: status.auth.hasCompletedLogin,
                isDryRun: true,
              });
              const dryRunToggleDisabled = batchRetrying || (!retryDryRun && !dryRunAvailability.allowed);

              return (
                <>
                  <button
                    type="button"
                    aria-pressed={retryDryRun}
                    disabled={dryRunToggleDisabled}
                    title={
                      !retryDryRun && dryRunAvailability.blockedReason
                        ? dryRunAvailability.blockedReason
                        : 'Toggle Dry Run ON to verify fresh download link resolution on RetroGameTalk without downloading archives or modifying status'
                    }
                    onClick={() => setRetryDryRun((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      retryDryRun
                        ? 'border-crt-amber/80 bg-crt-amber/12 text-crt-amber'
                        : 'border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text hover:border-crt-border-strong'
                    } disabled:opacity-45 disabled:cursor-not-allowed`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 rounded-[3px] border flex items-center justify-center transition-colors shrink-0 ${
                        retryDryRun
                          ? 'border-crt-amber bg-crt-amber text-crt-bg'
                          : 'border-crt-border-strong bg-crt-surface'
                      }`}
                    >
                      {retryDryRun && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                    <FlaskConical className="h-3.5 w-3.5 shrink-0" />
                    <span>Dry Run</span>
                  </button>

                  <button
                    type="button"
                    disabled={
                      status.totals.failedItems === 0 ||
                      batchRetrying ||
                      !retryAvailability.allowed
                    }
                    title={
                      retryAvailability.blockedReason
                        ? retryAvailability.blockedReason
                        : retryDryRun
                          ? 'Verify fresh download link resolution across failed/partial releases without downloading files'
                          : retryAvailability.willAppendToActiveRun
                            ? systemFilter !== 'all'
                              ? `Queue all failed and partial releases in ${systemFilter} into active ${retryAvailability.activeRunLabel}`
                              : `Queue all failed and partial releases into active ${retryAvailability.activeRunLabel}`
                            : systemFilter !== 'all'
                              ? `Retry all failed and partial releases in ${systemFilter}`
                              : 'Retry all failed and partial releases'
                    }
                    onClick={() => void handleBatchRetry()}
                    className={`crt-cta-beam inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-crt-bg rounded transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      retryDryRun
                        ? 'bg-crt-amber hover:brightness-110'
                        : 'bg-crt-phosphor hover:brightness-110'
                    }`}
                  >
                    {retryDryRun ? (
                      <FlaskConical className={`h-3.5 w-3.5 ${batchRetrying ? 'animate-spin' : ''}`} />
                    ) : (
                      <RotateCcw className={`h-3.5 w-3.5 ${batchRetrying ? 'animate-spin' : ''}`} />
                    )}
                    {batchRetrying
                      ? retryDryRun
                        ? 'Starting Dry Run...'
                        : retryAvailability.willAppendToActiveRun
                          ? 'Queueing Retry...'
                          : 'Starting Retry...'
                      : retryDryRun
                        ? systemFilter !== 'all'
                          ? `Dry Run Failed (${items.length})`
                          : `Dry Run All Failed (${status.totals.failedItems})`
                        : systemFilter !== 'all'
                          ? `Retry Failed (${items.length})`
                          : `Retry All Failed (${status.totals.failedItems})`}
                  </button>
                </>
              );
            })()}
            <button
              type="button"
              onClick={() => void loadFailedQueue(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-crt-border bg-crt-bg hover:bg-crt-elevated text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Failed Queue drawer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-crt-border bg-crt-bg hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5" />
              Close
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3 border-b border-crt-border bg-crt-bg/50 flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-crt-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter failed titles or files..."
              className={`pl-8 ${search ? 'pr-7' : 'pr-3'} py-1.5 text-xs bg-crt-bg border rounded text-crt-text placeholder:text-crt-muted focus:outline-none focus:border-crt-phosphor w-64 ${
                search.trim() ? 'border-crt-phosphor/60' : 'border-crt-border'
              }`}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search query"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-crt-muted hover:text-crt-text p-0.5 rounded"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            value={systemFilter}
            onChange={(e) => setSystemFilter(e.target.value)}
            aria-label="Filter failed releases by console system"
            className={`px-3 py-1.5 text-xs bg-crt-bg border rounded focus:outline-none focus:border-crt-phosphor ${
              systemFilter !== 'all' ? 'border-crt-phosphor/60 text-crt-phosphor' : 'border-crt-border text-crt-text'
            }`}
          >
            <option value="all">All Systems ({status.systems.length})</option>
            {systemFilter !== 'all' && !status.systems.some((sys) => sys.systemName === systemFilter) && (
              <option value={systemFilter}>{systemFilter}</option>
            )}
            {status.systems.map((sys) => (
              <option key={sys.systemName} value={sys.systemName}>
                {sys.systemName} ({sys.failedItems} failed)
              </option>
            ))}
          </select>

          {(search.trim() !== '' || systemFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSystemFilter('all');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-crt-amber/60 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/20 transition-colors whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5" />
              Reset Filter
            </button>
          )}

          <span className="sm:ml-auto text-xs font-mono text-crt-muted tabular-nums">
            Showing {items.length} of {totalItems} failed/partial release{totalItems === 1 ? '' : 's'}
          </span>
        </div>

        {/* Inline Retry Availability / Active Queue Notice */}
        {(() => {
          const retryAvailability = evaluateRetryAvailability({
            activeRun: status.activeRun,
            hasCompletedLogin: status.auth.hasCompletedLogin,
            isDryRun: retryDryRun,
          });
          if (retryAvailability.blockedReason) {
            return (
              <div className="px-5 py-2.5 border-b border-crt-amber/40 bg-crt-amber/10 flex flex-wrap items-center gap-2 text-xs text-crt-amber">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{retryAvailability.blockedReason}</span>
              </div>
            );
          }
          if (retryAvailability.willAppendToActiveRun) {
            return (
              <div className="px-5 py-2 border-b border-crt-phosphor/30 bg-crt-phosphor/5 flex flex-wrap items-center gap-2 text-xs text-crt-muted">
                <RotateCcw className="h-3.5 w-3.5 text-crt-phosphor shrink-0" />
                <span>
                  <span className="text-crt-phosphor font-medium">{retryAvailability.activeRunLabel}</span> is currently
                  active — clicking Retry will queue failed releases directly into the running job as the next transfers.
                </span>
              </div>
            );
          }
          return null;
        })()}

        {/* Contextual Bulk Selection Bar */}
        {selectedIds.size > 0 && (
          <div className="px-5 py-2.5 border-b border-crt-border bg-crt-bg flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
            <span className="text-crt-phosphor tabular-nums">
              {selectedIds.size} item{selectedIds.size === 1 ? '' : 's'} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {!confirmBulkDelete && (() => {
                const retryAvailability = evaluateRetryAvailability({
                  activeRun: status.activeRun,
                  hasCompletedLogin: status.auth.hasCompletedLogin,
                  isDryRun: retryDryRun,
                });
                return (
                  <button
                    type="button"
                    disabled={batchRetrying || !retryAvailability.allowed}
                    title={
                      retryAvailability.blockedReason
                        ? retryAvailability.blockedReason
                        : retryDryRun
                          ? `Dry-run link verification for ${selectedIds.size} selected release${selectedIds.size === 1 ? '' : 's'}`
                          : retryAvailability.willAppendToActiveRun
                            ? `Queue ${selectedIds.size} selected release${selectedIds.size === 1 ? '' : 's'} into active ${retryAvailability.activeRunLabel}`
                            : `Retry ${selectedIds.size} selected release${selectedIds.size === 1 ? '' : 's'}`
                    }
                    onClick={() => void handleBatchRetry(Array.from(selectedIds))}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      retryDryRun
                        ? 'border-crt-amber/80 text-crt-amber hover:bg-crt-amber/10'
                        : 'border-crt-phosphor/70 text-crt-phosphor hover:bg-crt-phosphor/10'
                    }`}
                  >
                    {retryDryRun ? (
                      <FlaskConical className="h-3.5 w-3.5" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    {retryDryRun ? `Dry Run Selected (${selectedIds.size})` : `Retry Selected (${selectedIds.size})`}
                  </button>
                );
              })()}
              {confirmBulkDelete ? (
                <>
                  <button
                    type="button"
                    disabled={deletingKey === 'bulk'}
                    onClick={() => void handleDeleteItems(Array.from(selectedIds))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-crt-bg bg-crt-crimson hover:brightness-110 rounded transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {deletingKey === 'bulk' ? 'Deleting...' : `Confirm Delete (${selectedIds.size})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDelete(false)}
                    className="px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-crt-crimson/60 text-crt-crimson hover:bg-crt-crimson/10 rounded transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Selected ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors"
                  >
                    Clear Selection
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Drawer Content */}
        {loading ? (
          <div className="p-5 space-y-2.5">
            {[0, 1, 2].map((row) => (
              <div key={row} className="h-12 bg-crt-bg border border-crt-border rounded animate-pulse" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <CheckCircle2 className="h-6 w-6 text-crt-phosphor mx-auto" />
            <p className="text-sm font-medium text-crt-text">
              {search.trim() !== '' || systemFilter !== 'all'
                ? 'No failed or partial releases match this filter'
                : 'All downloads recovered'}
            </p>
            <p className="text-xs text-crt-muted max-w-md mx-auto">
              {search.trim() !== '' || systemFilter !== 'all'
                ? 'Clear your search query or system filter to inspect remaining releases awaiting recovery.'
                : 'Every indexed release is cleanly downloaded on disk with zero remaining failures.'}
            </p>
            <div className="pt-1 flex items-center justify-center gap-2">
              {(search.trim() !== '' || systemFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSystemFilter('all');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-crt-amber/60 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/20 rounded transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                  Reset Filter
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-crt-border bg-crt-bg hover:bg-crt-elevated text-crt-text rounded transition-colors"
              >
                Close Drawer
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-crt-border bg-crt-bg text-[11px] font-mono text-crt-muted">
                  <th className="py-2.5 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleAll}
                      aria-label="Select all failed releases"
                      className="accent-crt-phosphor cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-3 font-medium">System</th>
                  <th className="py-2.5 px-3 font-medium">Release &amp; Failing Files</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Recovery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-crt-border text-xs">
                {items.map((item) => {
                  const checked = selectedIds.has(item.id);
                  const isDeletingThis = deletingKey === `item-${item.id}`;
                  const failingFiles = item.files.filter((f) => f.status === 'failed');
                  const failureSummary =
                    failingFiles.length > 0
                      ? `${failingFiles.length} of ${item.filesCount || item.files.length} file${(item.filesCount || item.files.length) === 1 ? '' : 's'} failed`
                      : item.status === 'partial'
                        ? 'Missing local archive'
                        : 'Download failed';

                  return (
                    <tr
                      key={item.id}
                      onClick={() => void openDetailItem(item)}
                      className={`crt-table-row cursor-pointer transition-colors align-top ${
                        checked ? 'bg-crt-phosphor/5' : 'hover:bg-crt-elevated'
                      }`}
                    >
                      <td className="pl-4 pr-2 py-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(item.id)}
                          aria-label={`Select ${item.title}`}
                          className="accent-crt-phosphor cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-3 font-mono text-crt-text whitespace-nowrap">
                        {item.systemName}
                      </td>
                      <td className="px-3 py-3 max-w-2xl">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-medium text-crt-text">{item.title}</span>
                            <span className="font-mono text-[11px] text-crt-muted tabular-nums">
                              {failureSummary} · {item.remotePath}
                            </span>
                          </div>
                          {failingFiles.length > 0 ? (
                            <div className="space-y-1 pt-0.5">
                              {failingFiles.map((f) => (
                                <div key={f.id} className="font-mono text-[11px] leading-snug break-all">
                                  <span className="text-crt-text">{f.filename}</span>
                                  {f.errorMessage && (
                                    <span className="text-crt-crimson ml-2">· {f.errorMessage}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : (
                            item.errorMessage && (
                              <div className="font-mono text-[11px] text-crt-crimson leading-snug break-all">
                                {item.errorMessage}
                              </div>
                            )
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 ${
                            item.status === 'failed' ? 'text-crt-crimson' : 'text-crt-amber'
                          }`}
                        >
                          {item.status === 'failed' ? (
                            <XCircle className="h-3.5 w-3.5" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5" />
                          )}
                          {item.status}
                        </span>
                      </td>
                      <td
                        className="px-4 py-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-2">
                          {(() => {
                            const rowRetryAvailability = evaluateRetryAvailability({
                              activeRun: status.activeRun,
                              hasCompletedLogin: status.auth.hasCompletedLogin,
                              isDryRun: retryDryRun,
                            });
                            return (
                              <button
                                type="button"
                                disabled={
                                  effectiveRetryingId === item.id ||
                                  batchRetrying ||
                                  !rowRetryAvailability.allowed
                                }
                                title={
                                  rowRetryAvailability.blockedReason
                                    ? rowRetryAvailability.blockedReason
                                    : retryDryRun
                                      ? 'Dry-run: verify fresh download link resolution without downloading files'
                                      : rowRetryAvailability.willAppendToActiveRun
                                        ? `Queue retry into active ${rowRetryAvailability.activeRunLabel}`
                                        : 'Re-fetch download link and retry failed/missing files'
                                }
                                onClick={() => void handleRetry(item.id, undefined, { dryRun: retryDryRun })}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                  retryDryRun
                                    ? 'border-crt-amber/70 hover:border-crt-amber text-crt-amber bg-crt-amber/5'
                                    : 'border-crt-border hover:border-crt-phosphor text-crt-text'
                                }`}
                              >
                                {retryDryRun ? (
                                  <FlaskConical className={`h-3 w-3 ${effectiveRetryingId === item.id ? 'animate-spin' : ''}`} />
                                ) : (
                                  <RotateCcw className={`h-3 w-3 ${effectiveRetryingId === item.id ? 'animate-spin' : ''}`} />
                                )}
                                {effectiveRetryingId === item.id
                                  ? retryDryRun
                                    ? 'Checking...'
                                    : 'Retrying...'
                                  : retryDryRun
                                    ? 'Dry Run'
                                    : 'Retry'}
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            disabled={isDeletingThis}
                            onClick={() => void handleDeleteItems([item.id])}
                            aria-label={`Delete ${item.title}`}
                            title="Delete release and local mirrored files"
                            className="p-1.5 border border-crt-border hover:border-crt-crimson text-crt-muted hover:text-crt-crimson rounded transition-colors disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
                </section>
              </div>
            </div>
          )}
        </div>
      </div>

      <GameDetailDrawer
        item={activeDetailItem}
        activeRun={Boolean(status.activeRun)}
        activeRunRecord={status.activeRun}
        activeTransfer={activeDetailTransfer}
        activeTransfers={status.activeTransfers}
        canSync={Boolean(status.auth.hasCompletedLogin)}
        retryingItem={effectiveRetryingId === activeDetailItem?.id}
        mountedDeviceName={effectiveMountedDeviceName}
        mountedDeviceId={activeDeviceProfile?.id ?? null}
        isInstallingToDevice={Boolean(activeDetailInstallState?.isActive)}
        isAnotherDeviceInstallBusy={Boolean(
          installer && installer.isBusy && !installer.canAppendToQueue && !activeDetailInstallState?.isActive,
        )}
        canQueueDeviceInstall={Boolean(
          installer && installer.canAppendToQueue && !activeDetailInstallState?.isActive,
        )}
        deviceInstallState={activeDetailInstallState}
        uninstallingFromDevice={Boolean(
          installer && activeDetailItem && installer.uninstallingItemIds.has(activeDetailItem.id),
        )}
        navigation={detailNavigation}
        onClose={closeDetailDrawer}
        onItemUpdated={(updated) => {
          setActiveDetailItem(updated);
          setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
          void loadFailedQueue(true);
        }}
        onRetryItem={handleRetry}
        onExpressInstallToDevice={installer ? handleExpressInstallDetail : undefined}
        onUpgradeOnDevice={installer ? handleUpgradeDetail : undefined}
        onExportToSdCard={installer ? handleExportDetailToSdCard : undefined}
        onUninstallFromDevice={installer ? handleUninstallDetailFromDevice : undefined}
        onCancelDeviceInstall={installer?.cancelInstall}
        onDismissDeviceInstall={installer?.dismissJob}
        onViewDeviceInstallQueue={installer?.openModal}
        onEvictLocalFiles={async (id, options) => {
          const res = await fetch('/api/items/evict-files', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'RetroGameTalkSync',
            },
            body: JSON.stringify({
              ids: [id],
              ignoreInSync: Boolean(options?.ignoreInSync),
            }),
          });
          const parsed = await readJsonSafely<EvictLocalFilesResult & { error?: string }>(res);
          if (!parsed.ok || !parsed.data) {
            throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
          }
          if (parsed.data.items?.[0]) {
            const updated = parsed.data.items[0];
            setActiveDetailItem((current) => (current?.id === id ? updated : current));
            setItems((prev) => prev.map((row) => (row.id === id ? updated : row)));
          }
          await Promise.all([loadFailedQueue(true), onRefreshStatus()]);
          return parsed.data;
        }}
        onDeleteItem={async (id) => {
          await handleDeleteItems([id]);
        }}
      />
    </>
  );
}
