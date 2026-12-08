import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpToLine,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Disc3,
  EyeOff,
  Loader2,
  Pin,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BulkCancelDownloadsResult,
  DownloadQueueItemRecord,
  DownloadQueuePageResult,
  DownloadQueueSort,
  PromoteQueueItemsResult,
  ServiceStatusSnapshot,
  SyncOverrideMode,
} from '../types';
import { formatBytes } from '../utils/format';
import { readJsonSafely } from '../utils/http';
import { EphemeralNotice } from './EphemeralNotice';

interface DownloadQueueDrawerProps {
  open: boolean;
  status: ServiceStatusSnapshot;
  catalogRevision: number;
  hasNestedDetailOpen?: boolean;
  onClose: () => void;
  onInspectItem: (itemId: number) => void;
  onRefreshStatus: () => Promise<void>;
}

const SORT_OPTIONS: Array<{ value: DownloadQueueSort; label: string }> = [
  { value: 'queue_order', label: 'Sort: Queue Order' },
  { value: 'size_desc', label: 'Sort: Largest Size First' },
  { value: 'size_asc', label: 'Sort: Smallest Size First' },
  { value: 'title_asc', label: 'Sort: Title A–Z' },
  { value: 'newest', label: 'Sort: Newest Submitted' },
];

type RemoveConfirmTarget =
  | { kind: 'bulk'; ids: number[]; activeCount: number }
  | { kind: 'single'; item: DownloadQueueItemRecord };

export function DownloadQueueDrawer({
  open,
  status,
  catalogRevision,
  hasNestedDetailOpen = false,
  onClose,
  onInspectItem,
  onRefreshStatus,
}: DownloadQueueDrawerProps) {
  const [data, setData] = useState<DownloadQueuePageResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [systemFilter, setSystemFilter] = useState('all');
  const [sort, setSort] = useState<DownloadQueueSort>('queue_order');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectingAllMatching, setSelectingAllMatching] = useState(false);

  const [promotingKey, setPromotingKey] = useState<string | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideMenuOpen, setOverrideMenuOpen] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState<RemoveConfirmTarget | null>(null);
  const [removeIgnoreInSync, setRemoveIgnoreInSync] = useState(false);

  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const lastNoticeToneRef = useRef<'phosphor' | 'crimson'>('phosphor');
  if (notice) {
    lastNoticeToneRef.current = notice.kind === 'error' ? 'crimson' : 'phosphor';
  }

  const reqSeqRef = useRef(0);
  const overrideMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Debounce search typing cleanly
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset to page 1 when filters/sort change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, systemFilter, sort, pageSize]);

  // Close override menu on outside click
  useEffect(() => {
    if (!overrideMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        overrideMenuRef.current &&
        event.target instanceof Node &&
        !overrideMenuRef.current.contains(event.target)
      ) {
        setOverrideMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [overrideMenuOpen]);

  // Escape key closes drawer (unless nested GameDetailDrawer is open above it)
  useEffect(() => {
    if (!open || hasNestedDetailOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (overrideMenuOpen) {
        setOverrideMenuOpen(false);
        return;
      }
      if (removeConfirm) {
        setRemoveConfirm(null);
        setRemoveIgnoreInSync(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, hasNestedDetailOpen, overrideMenuOpen, removeConfirm, onClose]);

  // Reset transient confirmation/menu state when closing drawer
  useEffect(() => {
    if (open) return;
    setOverrideMenuOpen(false);
    setRemoveConfirm(null);
    setRemoveIgnoreInSync(false);
  }, [open]);

  const fetchQueue = useCallback(
    async (silent = false) => {
      const seq = ++reqSeqRef.current;
      if (!silent) setLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        if (debouncedSearch) params.set('search', debouncedSearch);
        if (systemFilter !== 'all') params.set('system', systemFilter);
        params.set('sort', sort);
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
        const res = await fetch(`/api/queue?${params.toString()}`);
        const parsed = await readJsonSafely<DownloadQueuePageResult & { error?: string }>(res);
        if (seq !== reqSeqRef.current) return;
        if (!parsed.ok || !parsed.data) {
          throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
        }
        setData(parsed.data);
        if (parsed.data.page !== page) {
          setPage(parsed.data.page);
        }
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [debouncedSearch, systemFilter, sort, page, pageSize],
  );

  // Initial load and reload on filter/sort/page changes while open
  useEffect(() => {
    if (!open) return;
    void fetchQueue(false);
  }, [open, fetchQueue]);

  // Live refresh when catalogRevision ticks while drawer is open
  const prevRevisionRef = useRef(catalogRevision);
  useEffect(() => {
    if (!open) {
      prevRevisionRef.current = catalogRevision;
      return;
    }
    if (catalogRevision === prevRevisionRef.current) return;
    prevRevisionRef.current = catalogRevision;
    const timer = window.setTimeout(() => {
      void fetchQueue(true);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, catalogRevision, fetchQueue]);

  // Overlay live SSE transfer bytes/speed onto active rows without extra HTTP polls
  const liveTransferByItemId = useMemo(() => {
    const map = new Map<
      number,
      { bytesReceived: number; totalBytes: number | null; bytesPerSec: number }
    >();
    const transfers =
      status.activeTransfers && status.activeTransfers.length > 0
        ? status.activeTransfers
        : status.activeTransfer
          ? [status.activeTransfer]
          : [];
    for (const t of transfers) {
      const id = t.itemId;
      if (!id || id <= 0) continue;
      const prev = map.get(id);
      const bytesReceived = Math.max(0, Number(t.bytesReceived || 0));
      const totalBytes = t.totalBytes && t.totalBytes > 0 ? Number(t.totalBytes) : null;
      const bytesPerSec = Math.max(0, Number(t.bytesPerSec || 0));
      if (prev) {
        prev.bytesReceived += bytesReceived;
        prev.bytesPerSec += bytesPerSec;
        prev.totalBytes =
          prev.totalBytes !== null && totalBytes !== null ? prev.totalBytes + totalBytes : null;
      } else {
        map.set(id, { bytesReceived, totalBytes, bytesPerSec });
      }
    }
    return map;
  }, [status.activeTransfers, status.activeTransfer]);

  const items = useMemo<DownloadQueueItemRecord[]>(() => {
    if (!data) return [];
    return data.items.map((item) => {
      const live = liveTransferByItemId.get(item.id);
      if (!live) return item;
      const pct =
        live.totalBytes && live.totalBytes > 0
          ? Math.min(100, Math.round((live.bytesReceived / live.totalBytes) * 100))
          : item.liveProgressPct;
      return {
        ...item,
        queueState: 'downloading',
        liveProgressPct: pct,
        liveBytesReceived: live.bytesReceived,
        liveTotalBytes: live.totalBytes,
        liveBytesPerSec: live.bytesPerSec,
      };
    });
  }, [data, liveTransferByItemId]);

  const allOnPageSelected =
    items.length > 0 && items.every((item) => selectedIds.has(item.id));
  const someOnPageSelected =
    !allOnPageSelected && items.some((item) => selectedIds.has(item.id));

  const selectedActiveCountOnPage = useMemo(
    () =>
      items.filter((item) => selectedIds.has(item.id) && item.queueState === 'downloading').length,
    [items, selectedIds],
  );

  const selectedQueuedIdsOnPageOrAll = useMemo(() => {
    const activeIds = new Set<number>(liveTransferByItemId.keys());
    for (const item of items) {
      if (item.queueState === 'downloading') activeIds.add(item.id);
    }
    return Array.from(selectedIds).filter((id) => !activeIds.has(id));
  }, [items, selectedIds, liveTransferByItemId]);

  const handleToggleRow = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleTogglePageSelect = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const item of items) next.delete(item.id);
      } else {
        for (const item of items) next.add(item.id);
      }
      return next;
    });
  };

  const handleSelectAllMatching = async () => {
    if (selectingAllMatching) return;
    setSelectingAllMatching(true);
    try {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (systemFilter !== 'all') params.set('system', systemFilter);
      params.set('sort', sort);
      const res = await fetch(`/api/queue/ids?${params.toString()}`);
      const parsed = await readJsonSafely<{ ids?: number[]; error?: string }>(res);
      if (!parsed.ok || !Array.isArray(parsed.data?.ids)) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      setSelectedIds(new Set(parsed.data.ids));
    } catch (err) {
      setNotice({
        kind: 'error',
        text: `Could not select all matching items: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSelectingAllMatching(false);
    }
  };

  const handlePromoteIds = async (ids: number[], key: string) => {
    if (ids.length === 0 || promotingKey) return;
    setPromotingKey(key);
    setNotice(null);
    try {
      const res = await fetch('/api/queue/promote', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ ids }),
      });
      const parsed = await readJsonSafely<PromoteQueueItemsResult & { error?: string }>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const { promotedCount, skippedActiveIds } = parsed.data;
      if (promotedCount > 0) {
        const skippedNote =
          skippedActiveIds.length > 0
            ? ` (${skippedActiveIds.length} already downloading)`
            : '';
        setNotice({
          kind: 'ok',
          text: `Promoted ${promotedCount.toLocaleString()} release${promotedCount === 1 ? '' : 's'} to Download Next${skippedNote}.`,
        });
      } else {
        setNotice({
          kind: 'ok',
          text: 'Selected release is already downloading or no longer waiting in the queue.',
        });
      }
      await Promise.all([fetchQueue(true), onRefreshStatus()]);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: `Could not promote to Download Next: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setPromotingKey(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeConfirm || removingBusy) return;
    const ids = removeConfirm.kind === 'single' ? [removeConfirm.item.id] : removeConfirm.ids;
    if (ids.length === 0) return;

    setRemovingBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/items/cancel-downloads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({
          ids,
          ignoreInSync: removeIgnoreInSync,
        }),
      });
      const parsed = await readJsonSafely<BulkCancelDownloadsResult & { error?: string }>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const result = parsed.data;
      const removedSet = new Set(result.canceledIds);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of removedSet) next.delete(id);
        return next;
      });
      setRemoveConfirm(null);
      setRemoveIgnoreInSync(false);

      const parts: string[] = [
        `Removed ${result.canceledCount.toLocaleString()} release${result.canceledCount === 1 ? '' : 's'} from queue`,
      ];
      if (result.activeCanceledCount > 0) {
        parts.push(`${result.activeCanceledCount} active transfer${result.activeCanceledCount === 1 ? '' : 's'} stopped`);
      }
      if (result.removedPartialFiles > 0) {
        parts.push(`${result.removedPartialFiles} partial file${result.removedPartialFiles === 1 ? '' : 's'} discarded`);
      }
      if (result.ignoredInSyncCount > 0) {
        parts.push(`${result.ignoredInSyncCount.toLocaleString()} marked Ignore in Auto-Sync`);
      }
      setNotice({ kind: 'ok', text: `${parts.join(' · ')}.` });
      await Promise.all([fetchQueue(true), onRefreshStatus()]);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: `Could not remove from queue: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setRemovingBusy(false);
    }
  };

  const handleBulkSyncOverride = async (mode: SyncOverrideMode) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || overrideBusy) return;
    setOverrideMenuOpen(false);
    setOverrideBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/items/sync-override', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ ids, syncOverride: mode }),
      });
      const parsed = await readJsonSafely<{ updated?: number; error?: string }>(res);
      if (!parsed.ok) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const count = parsed.data?.updated ?? ids.length;
      const label =
        mode === 'ignore'
          ? 'Ignore in Auto-Sync'
          : mode === 'pin'
            ? 'Pin in Auto-Sync'
            : 'Default Auto-Sync rules';
      setNotice({
        kind: 'ok',
        text: `Updated ${count.toLocaleString()} release${count === 1 ? '' : 's'} to ${label}.`,
      });
      await Promise.all([fetchQueue(true), onRefreshStatus()]);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: `Could not update Auto-Sync override: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setOverrideBusy(false);
    }
  };

  if (!open) return null;

  const totalCount = data?.total ?? status.totals.queuedItems;
  const filteredTotal = data?.filteredTotal ?? totalCount;
  const activeCount = data?.activeCount ?? liveTransferByItemId.size;
  const waitingCount = data?.waitingCount ?? Math.max(0, totalCount - activeCount);
  const priorityCount = data?.priorityCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(filteredTotal / pageSize));
  const rangeStart = filteredTotal === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(filteredTotal, page * pageSize);
  const hasFilters = Boolean(debouncedSearch || systemFilter !== 'all');
  const isQueueActive = data?.isQueueActive ?? Boolean(status.activeRun);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Download Queue Manager"
      className="fixed inset-0 z-40 flex justify-end bg-black/70 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl h-full bg-crt-surface border-l border-crt-border-strong flex flex-col shadow-2xl min-w-0">
        {/* Drawer Header */}
        <header className="px-5 py-4 border-b border-crt-border flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-display font-bold tracking-tight text-crt-text">
                Download Queue
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-mono font-medium ${
                  isQueueActive ? 'text-crt-phosphor' : 'text-crt-amber'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    isQueueActive ? 'bg-crt-phosphor animate-pulse' : 'bg-crt-amber'
                  }`}
                />
                {isQueueActive ? 'Active' : totalCount > 0 ? 'Paused' : 'Empty'}
              </span>
            </div>
            <div className="text-xs font-mono text-crt-muted tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
              {activeCount > 0 && (
                <span className="text-crt-phosphor">
                  {activeCount.toLocaleString()} downloading
                </span>
              )}
              {activeCount > 0 && <span aria-hidden="true">·</span>}
              <span>
                {waitingCount.toLocaleString()} waiting
              </span>
              {priorityCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-crt-amber">
                    {priorityCount.toLocaleString()} Up Next
                  </span>
                </>
              )}
              {status.activeRun &&
                status.runProgress?.scope === 'queue' &&
                status.runProgress.processed > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      title={`Run #${status.activeRun.id} started with ${status.runProgress.total.toLocaleString()} games: ${status.runProgress.processed.toLocaleString()} completed + ${totalCount.toLocaleString()} remaining in queue`}
                    >
                      {status.runProgress.processed.toLocaleString()} done this run
                    </span>
                  </>
                )}
              {data && data.estimatedRemainingBytes > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>~{formatBytes(data.estimatedRemainingBytes)} remaining</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchQueue(false)}
              title="Refresh download queue"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text hover:border-crt-border-strong rounded transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Download Queue Manager"
              className="p-1.5 text-crt-muted hover:text-crt-text border border-transparent hover:border-crt-border rounded transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Filter & Sort Toolbar */}
        <div className="px-5 py-3 border-b border-crt-border bg-crt-bg/50 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-3.5 w-3.5 text-crt-muted pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filter queue by title, system, filename…"
                className="w-full pl-8 pr-7 py-1.5 text-xs font-mono bg-crt-bg border border-crt-border rounded text-crt-text placeholder:text-crt-muted/70 focus:outline-none focus:border-crt-phosphor"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-crt-muted hover:text-crt-text cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filter queue by system"
              value={systemFilter}
              onChange={(e) => setSystemFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono bg-crt-bg border border-crt-border rounded text-crt-text focus:outline-none focus:border-crt-phosphor cursor-pointer max-w-[210px]"
            >
              <option value="all">
                All Systems ({totalCount.toLocaleString()})
              </option>
              {(data?.systems ?? []).map((sys) => (
                <option key={sys.systemName} value={sys.systemName}>
                  {sys.systemName} ({sys.count.toLocaleString()})
                </option>
              ))}
            </select>

            <select
              aria-label="Sort download queue"
              value={sort}
              onChange={(e) => setSort(e.target.value as DownloadQueueSort)}
              className="px-2.5 py-1.5 text-xs font-mono bg-crt-bg border border-crt-border rounded text-crt-text focus:outline-none focus:border-crt-phosphor cursor-pointer"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-crt-muted tabular-nums">
            <div className="flex flex-wrap items-center gap-2">
              {hasFilters ? (
                <>
                  <span>
                    Showing <span className="text-crt-text">{filteredTotal.toLocaleString()}</span> of{' '}
                    {totalCount.toLocaleString()} queued
                    {data && data.filteredEstimatedBytes > 0
                      ? ` · ~${formatBytes(data.filteredEstimatedBytes)}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setDebouncedSearch('');
                      setSystemFilter('all');
                    }}
                    className="text-crt-amber hover:underline cursor-pointer"
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <span>
                  {totalCount.toLocaleString()} total in queue
                </span>
              )}
            </div>

            {filteredTotal > 0 && selectedIds.size < filteredTotal && (
              <button
                type="button"
                disabled={selectingAllMatching}
                onClick={() => void handleSelectAllMatching()}
                className="text-crt-amber hover:underline disabled:opacity-50 cursor-pointer"
              >
                {selectingAllMatching
                  ? 'Selecting all…'
                  : `Select all ${filteredTotal.toLocaleString()} matching`}
              </button>
            )}
          </div>
        </div>

        {/* Sticky Bulk Selection Action Bar */}
        {selectedIds.size > 0 && (
          <div className="px-5 py-2.5 border-b border-crt-border bg-crt-elevated/70 flex flex-wrap items-center justify-between gap-2.5 text-xs font-mono shrink-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-crt-phosphor font-semibold tabular-nums">
                {selectedIds.size.toLocaleString()} selected
              </span>
              {filteredTotal > selectedIds.size && (
                <button
                  type="button"
                  disabled={selectingAllMatching}
                  onClick={() => void handleSelectAllMatching()}
                  className="text-[11px] text-crt-amber hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {selectingAllMatching
                    ? 'Selecting…'
                    : `Select all ${filteredTotal.toLocaleString()}`}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedIds(new Set());
                  if (removeConfirm?.kind === 'bulk') {
                    setRemoveConfirm(null);
                    setRemoveIgnoreInSync(false);
                  }
                }}
                className="text-[11px] text-crt-muted hover:text-crt-text hover:underline cursor-pointer"
              >
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedQueuedIdsOnPageOrAll.length > 0 && (
                <button
                  type="button"
                  disabled={Boolean(promotingKey) || removingBusy || overrideBusy}
                  onClick={() =>
                    void handlePromoteIds(selectedQueuedIdsOnPageOrAll, 'bulk')
                  }
                  title="Move selected waiting releases to the front of the queue to download next"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-crt-phosphor/65 bg-crt-phosphor/12 text-crt-phosphor hover:bg-crt-phosphor/20 rounded transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer tabular-nums"
                >
                  {promotingKey === 'bulk' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  ) : (
                    <ArrowUpToLine className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>
                    Promote to Next ({selectedQueuedIdsOnPageOrAll.length.toLocaleString()})
                  </span>
                </button>
              )}

              <div ref={overrideMenuRef} className="relative">
                <button
                  type="button"
                  disabled={overrideBusy || removingBusy}
                  onClick={() => setOverrideMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-border bg-crt-bg text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer"
                >
                  {overrideBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  ) : (
                    <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>Auto-Sync</span>
                  <ChevronDown className="h-3 w-3 opacity-75 shrink-0" />
                </button>

                {overrideMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-52 bg-crt-surface border border-crt-border-strong rounded shadow-xl py-1 z-20 text-xs font-mono"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleBulkSyncOverride('ignore')}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 text-crt-crimson hover:bg-crt-crimson/10 transition-colors cursor-pointer"
                    >
                      <EyeOff className="h-3.5 w-3.5 shrink-0" />
                      <span>Ignore in Auto-Sync</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleBulkSyncOverride('pin')}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 text-crt-phosphor hover:bg-crt-phosphor/10 transition-colors cursor-pointer"
                    >
                      <Pin className="h-3.5 w-3.5 shrink-0" />
                      <span>Pin in Auto-Sync</span>
                    </button>
                    <div className="my-0.5 border-t border-crt-border/70" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleBulkSyncOverride('default')}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 text-crt-muted hover:text-crt-text hover:bg-crt-elevated/60 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                      <span>Reset to Default</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={removingBusy || overrideBusy}
                onClick={() => {
                  setRemoveIgnoreInSync(false);
                  setRemoveConfirm({
                    kind: 'bulk',
                    ids: Array.from(selectedIds),
                    activeCount: selectedActiveCountOnPage,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-crt-crimson/65 bg-crt-crimson/12 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-45 cursor-pointer tabular-nums"
              >
                <XCircle className="h-3.5 w-3.5 shrink-0" />
                <span>Remove ({selectedIds.size.toLocaleString()})</span>
              </button>
            </div>
          </div>
        )}

        {/* Inline Remove Confirmation Strip (Bulk or Single Row) */}
        {removeConfirm && (() => {
          const isSingle = removeConfirm.kind === 'single';
          const isSingleActive = isSingle && removeConfirm.item.queueState === 'downloading';
          const count = isSingle ? 1 : removeConfirm.ids.length;
          const alreadyIgnored = isSingle && removeConfirm.item.syncOverride === 'ignore';
          const heading = isSingle
            ? isSingleActive
              ? `Cancel active download for "${removeConfirm.item.title}"?`
              : `Remove "${removeConfirm.item.title}" from download queue?`
            : `Remove ${count.toLocaleString()} release${count === 1 ? '' : 's'} from download queue?`;
          const detail = isSingle
            ? isSingleActive
              ? 'Stops this transfer immediately and discards incomplete partial files. Catalog metadata stays intact.'
              : 'Removes this release from the queue and resets its status. Catalog metadata stays intact.'
            : removeConfirm.activeCount > 0
              ? 'Aborts any active transfers in this selection, discards incomplete partial files, and removes waiting items from the queue.'
              : 'Removes all selected releases from the download queue and resets their status. Catalog metadata stays intact.';
          const ctaLabel = removingBusy
            ? isSingleActive
              ? 'Canceling…'
              : 'Removing…'
            : removeIgnoreInSync
              ? isSingleActive
                ? 'Cancel & Ignore'
                : `Remove & Ignore (${count.toLocaleString()})`
              : isSingleActive
                ? 'Cancel Download'
                : isSingle
                  ? 'Remove from Queue'
                  : `Remove (${count.toLocaleString()})`;

          return (
            <div className="px-5 py-3 border-b border-crt-crimson/45 bg-crt-crimson/10 text-xs font-mono shrink-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <p className="font-semibold text-crt-text truncate">{heading}</p>
                  <p className="text-[11px] text-crt-muted leading-relaxed">{detail}</p>
                  {!alreadyIgnored && (
                    <label className="inline-flex items-center gap-2 pt-0.5 text-[11px] text-crt-text/90 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={removeIgnoreInSync}
                        disabled={removingBusy}
                        onChange={(e) => setRemoveIgnoreInSync(e.target.checked)}
                        className="h-3.5 w-3.5 accent-crt-crimson cursor-pointer"
                      />
                      <span>Also ignore in future Auto-Syncs (skip automatic re-downloads)</span>
                    </label>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={removingBusy}
                    onClick={() => void handleConfirmRemove()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-crt-crimson text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer tabular-nums"
                  >
                    {removingBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" />
                    )}
                    <span>{ctaLabel}</span>
                  </button>
                  <button
                    type="button"
                    disabled={removingBusy}
                    onClick={() => {
                      setRemoveConfirm(null);
                      setRemoveIgnoreInSync(false);
                    }}
                    className="px-2.5 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Feedback Notice Strip */}
        <EphemeralNotice
          message={notice?.text ?? null}
          tone={lastNoticeToneRef.current}
          variant="strip"
          autoDismissMs={notice?.kind === 'ok' ? 4500 : null}
          dismissStyle="icon"
          dismissAriaLabel="Dismiss queue action status"
          onDismiss={() => setNotice(null)}
          className="shrink-0"
        />

        {/* Scrollable Queue Table */}
        <div className="flex-1 overflow-y-auto min-h-0">
          {loadError ? (
            <div className="px-6 py-10 text-center space-y-2 text-xs font-mono">
              <p className="text-crt-crimson">Failed to load download queue: {loadError}</p>
              <button
                type="button"
                onClick={() => void fetchQueue(false)}
                className="px-3 py-1.5 border border-crt-border text-crt-text hover:border-crt-phosphor rounded cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : loading && !data ? (
            <div className="px-6 py-12 flex items-center justify-center gap-2 text-xs font-mono text-crt-muted">
              <Loader2 className="h-4 w-4 animate-spin text-crt-phosphor" />
              <span>Loading download queue…</span>
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-2 text-xs font-mono text-crt-muted">
              <p className="text-crt-text font-medium">
                {hasFilters
                  ? 'No queued releases match your current filters.'
                  : 'The download queue is empty.'}
              </p>
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                    setSystemFilter('all');
                  }}
                  className="text-crt-amber hover:underline cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            <table className="w-full border-collapse text-xs font-mono">
              <thead className="sticky top-0 z-10 bg-crt-surface border-b border-crt-border text-[11px] text-crt-muted">
                <tr>
                  <th scope="col" className="w-10 py-2 pl-5 pr-2 text-left">
                    <input
                      type="checkbox"
                      aria-label="Select all releases on this page"
                      checked={allOnPageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someOnPageSelected;
                      }}
                      onChange={handleTogglePageSelect}
                      className="h-3.5 w-3.5 accent-crt-phosphor cursor-pointer align-middle"
                    />
                  </th>
                  <th scope="col" className="py-2 px-2 text-left font-medium whitespace-nowrap w-28">
                    Queue
                  </th>
                  <th scope="col" className="py-2 px-2 text-left font-medium">
                    Release
                  </th>
                  <th scope="col" className="py-2 px-2 text-right font-medium whitespace-nowrap w-24">
                    Size
                  </th>
                  <th scope="col" className="py-2 pl-2 pr-5 text-right font-medium whitespace-nowrap w-40">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-crt-border/45">
                {items.map((item) => {
                  const isSelected = selectedIds.has(item.id);
                  const isDownloading = item.queueState === 'downloading';
                  const sizeBytes =
                    item.liveTotalBytes && item.liveTotalBytes > 0
                      ? item.liveTotalBytes
                      : Math.max(0, Number(item.fileSizeBytes || 0));
                  const rowPromoteKey = `row-${item.id}`;
                  const isPromotingRow = promotingKey === rowPromoteKey;

                  return (
                    <tr
                      key={item.id}
                      className={`transition-colors ${
                        isSelected
                          ? 'bg-crt-phosphor/8'
                          : 'hover:bg-crt-elevated/40'
                      }`}
                    >
                      <td className="py-2 pl-5 pr-2 align-middle">
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.title}`}
                          checked={isSelected}
                          onChange={() => handleToggleRow(item.id)}
                          className="h-3.5 w-3.5 accent-crt-phosphor cursor-pointer align-middle"
                        />
                      </td>

                      <td className="py-2 px-2 align-middle whitespace-nowrap tabular-nums">
                        {isDownloading ? (
                          <div className="space-y-0.5">
                            <div className="inline-flex items-center gap-1.5 text-crt-phosphor font-semibold">
                              <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 rounded-full bg-crt-phosphor animate-pulse shrink-0"
                              />
                              <span>
                                {item.liveProgressPct !== null
                                  ? `${item.liveProgressPct}%`
                                  : 'Active'}
                              </span>
                            </div>
                            {item.liveBytesPerSec && item.liveBytesPerSec > 0 ? (
                              <div className="text-[10px] text-crt-muted">
                                {formatBytes(item.liveBytesPerSec)}/s
                              </div>
                            ) : null}
                          </div>
                        ) : item.isPriority ? (
                          <div className="space-y-0.5">
                            <div className="text-crt-amber font-semibold">Up Next</div>
                            {item.queuePosition !== null && (
                              <div className="text-[10px] text-crt-muted">
                                #{item.queuePosition.toLocaleString()}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-crt-muted">
                            {item.queuePosition !== null
                              ? `#${item.queuePosition.toLocaleString()}`
                              : 'Queued'}
                          </span>
                        )}
                      </td>

                      <td className="py-2 px-2 align-middle max-w-0 w-full">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {item.coverLocalPath ? (
                            <img
                              src={`/api/items/${item.id}/asset?kind=cover`}
                              alt=""
                              loading="lazy"
                              className="h-8 w-8 rounded-xs object-cover border border-crt-border/70 bg-crt-bg shrink-0"
                            />
                          ) : (
                            <div className="h-8 w-8 rounded-xs border border-crt-border/60 bg-crt-bg flex items-center justify-center text-crt-muted/60 shrink-0">
                              <Disc3 className="h-3.5 w-3.5" />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() => onInspectItem(item.id)}
                              title={`Inspect "${item.title}" details`}
                              className="block max-w-full truncate text-left font-medium text-crt-text hover:text-crt-phosphor focus-visible:outline-none focus-visible:underline cursor-pointer transition-colors"
                            >
                              {item.title}
                            </button>
                            <div className="text-[11px] text-crt-muted truncate">
                              <span>{item.systemName}</span>
                              {item.releaseType && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span>{item.releaseType}</span>
                                </>
                              )}
                              {item.syncOverride === 'pin' && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span className="text-crt-phosphor">Pinned</span>
                                </>
                              )}
                              {item.syncOverride === 'ignore' && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span className="text-crt-crimson">Ignored</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-2 px-2 align-middle text-right whitespace-nowrap tabular-nums text-crt-muted">
                        {sizeBytes > 0
                          ? `${item.sizeIsEstimated && !item.liveTotalBytes ? '~' : ''}${formatBytes(sizeBytes)}`
                          : '—'}
                      </td>

                      <td className="py-2 pl-2 pr-5 align-middle text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {!isDownloading && (
                            <button
                              type="button"
                              disabled={Boolean(promotingKey) || removingBusy}
                              onClick={() =>
                                void handlePromoteIds([item.id], rowPromoteKey)
                              }
                              title={
                                item.isPriority
                                  ? 'Move to very front of Up Next priority queue'
                                  : 'Promote this release to Download Next'
                              }
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] border rounded transition-colors disabled:opacity-45 cursor-pointer ${
                                item.isPriority
                                  ? 'border-crt-amber/50 text-crt-amber hover:bg-crt-amber/12'
                                  : 'border-crt-border text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor'
                              }`}
                            >
                              {isPromotingRow ? (
                                <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                              ) : (
                                <ArrowUpToLine className="h-3 w-3 shrink-0" />
                              )}
                              <span>Up Next</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={removingBusy}
                            onClick={() => {
                              setRemoveIgnoreInSync(false);
                              setRemoveConfirm({ kind: 'single', item });
                            }}
                            title={
                              isDownloading
                                ? 'Cancel active download and discard partial files'
                                : 'Remove from download queue'
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-crt-crimson/45 text-crt-crimson hover:bg-crt-crimson/12 rounded transition-colors disabled:opacity-45 cursor-pointer"
                          >
                            <XCircle className="h-3 w-3 shrink-0" />
                            <span>{isDownloading ? 'Cancel' : 'Remove'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination Footer */}
        <footer className="px-5 py-3 border-t border-crt-border bg-crt-bg/60 flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-crt-muted shrink-0">
          <div className="flex items-center gap-3 tabular-nums">
            <span>
              {filteredTotal > 0
                ? `Showing ${rangeStart.toLocaleString()}–${rangeEnd.toLocaleString()} of ${filteredTotal.toLocaleString()}`
                : '0 releases'}
            </span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value) || 50)}
              className="px-2 py-1 text-[11px] bg-crt-bg border border-crt-border rounded text-crt-text focus:outline-none focus:border-crt-phosphor cursor-pointer"
            >
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
            </select>
          </div>

          <div className="flex items-center gap-2 tabular-nums">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-crt-border bg-crt-bg text-crt-text hover:border-crt-phosphor disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>
            <span className="px-1 text-[11px]">
              Page {page.toLocaleString()} of {totalPages.toLocaleString()}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 border border-crt-border bg-crt-bg text-crt-text hover:border-crt-phosphor disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
