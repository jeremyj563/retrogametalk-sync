import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  Ban,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  FileArchive,
  FlaskConical,
  FolderOpen,
  Gamepad2,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pin,
  RefreshCw,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { isBrowsableArchiveName } from '../shared/archiveTree';
import {
  classifyInstalledUpdateState,
  classifyMultiDeviceUpdateState,
  formatInstalledUpdateComparison,
} from '../shared/deviceInstallUpdates';
import {
  findItemInstallForDevice,
  formatInstalledDevicesBadge,
} from '../shared/deviceProfiles';
import { formatUserRating } from '../shared/catalogRating';
import type { DeviceUninstallResult } from '../hooks/useBulkStorageInstaller';
import type {
  ActiveTransferState,
  ArchiveBrowseListing,
  ArchiveInspectResult,
  CancelDownloadResult,
  EvictLocalFilesResult,
  PlayableExportTarget,
  RepositoryItemRecord,
  SyncOverrideMode,
  UserCollectionRecord,
} from '../types';
import { ArchiveExplorer } from './ArchiveExplorer';
import { EphemeralNotice } from './EphemeralNotice';
import { CollectionPickerPopover } from './CollectionPickerPopover';
import { DeviceIconGlyph, getDeviceColorOption } from './DeviceBadge';
import { formatBytes, formatDateTime } from '../utils/format';
import {
  getDrawerCloseDurationMs,
  getLightboxCloseDurationMs,
  getLightboxSlideDurationMs,
  resolveDrawerSwapDirection,
  resolveLightboxSlideStep,
  type DrawerPhase,
  type DrawerSwapDirection,
} from '../utils/drawerMotion';
import {
  buildPreparedRomDownloadUrl,
  resolveGameDetailFooterPlan,
  resolveRomDownloadOutcome,
  selectPrimaryDownloadFile,
  shouldShowPerFileDownloadButton,
  triggerBrowserFileDownload,
  type RomDownloadOutcome,
} from '../utils/gameDetailActions';
import { reportAchievementEvent } from '../utils/achievementsClient';
import type { ResolvedItemDeviceInstallState } from '../utils/deviceInstallView';
import { readJsonSafely } from '../utils/http';
import { evaluateRetryAvailability, type ActiveRunLike } from '../utils/retryActionState';
import {
  formatQuickInstallTooltip,
  INSTALL_OPTIONS_SINGLE_TOOLTIP,
} from '../utils/storageActionCopy';
import { resolveFileTransferProgress, resolveItemTransferProgress } from '../utils/transferProgress';

export interface GameDetailNavigation {
  currentIndex: number;
  totalCount: number;
  canPrev: boolean;
  canNext: boolean;
  loading?: boolean;
  prevTitle?: string | null;
  nextTitle?: string | null;
  orderLabel?: string;
  onPrev: () => void;
  onNext: () => void;
}

interface GameDetailDrawerProps {
  item: RepositoryItemRecord | null;
  activeRun: boolean;
  activeRunRecord?: ActiveRunLike | null;
  activeTransfer?: ActiveTransferState | null;
  activeTransfers?: ActiveTransferState[];
  canSync: boolean;
  retryingItem?: boolean;
  mountedDeviceName?: string | null;
  mountedDeviceId?: string | null;
  isInstallingToDevice?: boolean;
  isAnotherDeviceInstallBusy?: boolean;
  canQueueDeviceInstall?: boolean;
  uninstallingFromDevice?: boolean;
  deviceInstallState?: ResolvedItemDeviceInstallState | null;
  navigation?: GameDetailNavigation | null;
  onClose: () => void;
  onItemUpdated: (updated: RepositoryItemRecord) => void;
  onRetryItem: (id: number, fileId?: number, options?: { dryRun?: boolean }) => Promise<void>;
  onQueueDownload?: (ids: number[]) => Promise<unknown>;
  onEvictLocalFiles?: (
    id: number,
    options?: { ignoreInSync?: boolean },
  ) => Promise<EvictLocalFilesResult | void>;
  onDeleteItem: (id: number) => Promise<void>;
  onExpressInstallToDevice?: (id: number) => void;
  onUpgradeOnDevice?: (id: number) => void;
  onExportToSdCard?: (id: number) => void;
  onUninstallFromDevice?: (item: RepositoryItemRecord) => Promise<DeviceUninstallResult | void>;
  onCancelDeviceInstall?: () => void;
  onDismissDeviceInstall?: () => void;
  onViewDeviceInstallQueue?: () => void;
  collections?: UserCollectionRecord[];
  onToggleFavorite?: (item: RepositoryItemRecord) => Promise<void> | void;
  onSetSyncOverride?: (item: RepositoryItemRecord, mode: SyncOverrideMode) => Promise<void> | void;
  onAddItemToCollection?: (collectionId: number, itemId: number) => Promise<void> | void;
  onRemoveItemFromCollection?: (collectionId: number, itemId: number) => Promise<void> | void;
  onCreateCollection?: (name: string) => Promise<UserCollectionRecord | null>;
}

interface LightboxSlide {
  src: string;
  label: string;
  kind: 'cover' | 'screenshot';
  screenshotIndex?: number;
}

interface LightboxState {
  slides: LightboxSlide[];
  index: number;
}

interface LazyDetailCoverProps {
  src: string;
  alt: string;
  onError: () => void;
  onClick: () => void;
}

function LazyDetailCover({ src, alt, onError, onClick }: LazyDetailCoverProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const prevSrcRef = useRef(src);

  useLayoutEffect(() => {
    const srcChanged = prevSrcRef.current !== src;
    if (srcChanged) {
      prevSrcRef.current = src;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else if (srcChanged) {
      setLoaded(false);
    }
  }, [src]);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative w-full aspect-[3/4] border border-crt-border bg-crt-bg rounded-md overflow-hidden block focus:outline-none focus:border-crt-phosphor"
      title="Click to inspect full-resolution cover art"
    >
      {!loaded && (
        <div
          aria-hidden="true"
          className="crt-skeleton absolute inset-0 flex flex-col items-center justify-center p-5 text-center space-y-2.5"
        >
          <Gamepad2 className="h-9 w-9 text-crt-border-strong" />
          <span className="font-mono text-[11px] text-crt-muted/80">Loading cover art...</span>
        </div>
      )}
      <div aria-hidden="true" className="crt-card-holo" />
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        decoding="async"
        referrerPolicy="no-referrer"
        data-loaded={loaded ? 'true' : 'false'}
        onLoad={() => setLoaded(true)}
        onError={onError}
        className="crt-cover-lazy relative z-[1] w-full h-full object-contain bg-crt-bg"
      />
      {loaded && (
        <span className="absolute bottom-2.5 right-2.5 z-[2] inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono bg-crt-bg/90 border border-crt-border text-crt-text rounded opacity-0 group-hover:opacity-100 transition-opacity">
          <ZoomIn className="h-3 w-3 text-crt-phosphor" />
          Inspect
        </span>
      )}
    </button>
  );
}

interface LazyScreenshotTileProps {
  title: string;
  index: number;
  src: string;
  failed: boolean;
  onLoaded: (index: number) => void;
  onError: (index: number) => void;
  onClick: (index: number) => void;
}

function LazyScreenshotTile({
  title,
  index,
  src,
  failed,
  onLoaded,
  onError,
  onClick,
}: LazyScreenshotTileProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const prevSrcRef = useRef(src);

  useLayoutEffect(() => {
    const srcChanged = prevSrcRef.current !== src;
    if (srcChanged) {
      prevSrcRef.current = src;
    }
    if (failed) {
      setLoaded(false);
      return;
    }
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
      onLoaded(index);
    } else if (srcChanged) {
      setLoaded(false);
    }
  }, [src, failed, index, onLoaded]);

  if (failed) {
    return (
      <div className="aspect-video border border-crt-border bg-crt-bg rounded flex items-center justify-center text-[11px] font-mono text-crt-muted">
        Missing #{index + 1}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onClick(index)}
      className="group relative aspect-video border border-crt-border hover:border-crt-phosphor bg-crt-bg rounded overflow-hidden focus:outline-none focus:border-crt-phosphor"
      title={`View screenshot ${index + 1}`}
    >
      {!loaded && (
        <div
          aria-hidden="true"
          className="crt-skeleton absolute inset-0 flex flex-col items-center justify-center gap-1"
        >
          <ImageIcon className="h-5 w-5 text-crt-border-strong" />
          <span className="font-mono text-[10px] text-crt-muted/70 tabular-nums">
            #{String(index + 1).padStart(2, '0')}
          </span>
        </div>
      )}
      <img
        ref={imgRef}
        src={src}
        alt={`${title} screenshot ${index + 1}`}
        decoding="async"
        referrerPolicy="no-referrer"
        data-loaded={loaded ? 'true' : 'false'}
        onLoad={() => {
          setLoaded(true);
          onLoaded(index);
        }}
        onError={() => onError(index)}
        className="crt-cover-lazy relative z-[1] w-full h-full object-cover"
      />
      {loaded && (
        <span className="absolute inset-0 z-[2] bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
          <ZoomIn className="h-4 w-4 text-crt-phosphor opacity-0 group-hover:opacity-100 transition-opacity" />
        </span>
      )}
    </button>
  );
}

export function GameDetailDrawer({
  item: activeItem,
  activeRun,
  activeRunRecord = null,
  activeTransfer = null,
  activeTransfers,
  canSync,
  retryingItem = false,
  mountedDeviceName = null,
  mountedDeviceId = null,
  isInstallingToDevice = false,
  isAnotherDeviceInstallBusy = false,
  canQueueDeviceInstall = false,
  uninstallingFromDevice = false,
  deviceInstallState = null,
  navigation: activeNavigation = null,
  onClose,
  onItemUpdated,
  onRetryItem,
  onQueueDownload,
  onEvictLocalFiles,
  onDeleteItem,
  onExpressInstallToDevice,
  onUpgradeOnDevice,
  onExportToSdCard,
  onUninstallFromDevice,
  onCancelDeviceInstall,
  onDismissDeviceInstall,
  onViewDeviceInstallQueue,
  collections = [],
  onToggleFavorite,
  onSetSyncOverride,
  onAddItemToCollection,
  onRemoveItemFromCollection,
  onCreateCollection,
}: GameDetailDrawerProps) {
  const [renderedItem, setRenderedItem] = useState<RepositoryItemRecord | null>(activeItem);
  const effectiveActiveRun: ActiveRunLike | null = activeRunRecord ?? (activeRun ? {} : null);
  const liveRetryAvailability = evaluateRetryAvailability({
    activeRun: effectiveActiveRun,
    hasCompletedLogin: canSync,
    isDryRun: false,
  });
  const dryRunRetryAvailability = evaluateRetryAvailability({
    activeRun: effectiveActiveRun,
    hasCompletedLogin: canSync,
    isDryRun: true,
  });
  const [renderedNavigation, setRenderedNavigation] = useState<GameDetailNavigation | null>(activeNavigation);
  const [phase, setPhase] = useState<DrawerPhase>(activeItem ? 'entering' : 'closed');
  const [swapDir, setSwapDir] = useState<DrawerSwapDirection>('none');
  const [swapSeq, setSwapSeq] = useState(0);
  const [dismissedInstallJobId, setDismissedInstallJobId] = useState<number | null>(null);

  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [upgradingAssets, setUpgradingAssets] = useState(false);
  const [hydratingItemId, setHydratingItemId] = useState<number | null>(null);
  const [hydrationErrors, setHydrationErrors] = useState<Record<number, string>>({});
  const [metaError, setMetaError] = useState<string | null>(null);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [queueingDownload, setQueueingDownload] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmEvict, setConfirmEvict] = useState(false);
  const [evictIgnoreInSync, setEvictIgnoreInSync] = useState(false);
  const [evictingLocal, setEvictingLocal] = useState(false);
  const [evictMessage, setEvictMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const lastEvictToneRef = useRef<'phosphor' | 'crimson'>('phosphor');
  if (evictMessage) {
    lastEvictToneRef.current = evictMessage.kind === 'error' ? 'crimson' : 'phosphor';
  }
  const [confirmCancelDownload, setConfirmCancelDownload] = useState(false);
  const [cancelDownloadIgnoreInSync, setCancelDownloadIgnoreInSync] = useState(false);
  const [cancelingDownload, setCancelingDownload] = useState(false);
  const [cancelDownloadMessage, setCancelDownloadMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const lastCancelDownloadToneRef = useRef<'phosphor' | 'crimson'>('phosphor');
  if (cancelDownloadMessage) {
    lastCancelDownloadToneRef.current = cancelDownloadMessage.kind === 'error' ? 'crimson' : 'phosphor';
  }
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [uninstallingLocal, setUninstallingLocal] = useState(false);
  const [uninstallMessage, setUninstallMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const lastUninstallToneRef = useRef<'phosphor' | 'crimson'>('phosphor');
  if (uninstallMessage) {
    lastUninstallToneRef.current = uninstallMessage.kind === 'error' ? 'crimson' : 'phosphor';
  }
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [failedScreenshots, setFailedScreenshots] = useState<Set<number>>(new Set());
  const [loadedScreenshots, setLoadedScreenshots] = useState<Set<number>>(new Set());
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [renderedLightbox, setRenderedLightbox] = useState<LightboxState | null>(null);
  const [lightboxPhase, setLightboxPhase] = useState<DrawerPhase>('closed');
  const [lightboxSlideDir, setLightboxSlideDir] = useState<DrawerSwapDirection>('none');
  const [lightboxSlideSeq, setLightboxSlideSeq] = useState(0);
  const [lightboxScaleSeq, setLightboxScaleSeq] = useState(0);
  const [outgoingLightboxSlide, setOutgoingLightboxSlide] = useState<{
    src: string;
    label: string;
    direction: 'next' | 'prev';
    seq: number;
    pixelated: boolean;
  } | null>(null);
  const [lightboxScaleMode, setLightboxScaleMode] = useState<'fit' | 'native'>('fit');
  const [lightboxLoading, setLightboxLoading] = useState(false);
  const [lightboxDimensions, setLightboxDimensions] = useState<{ width: number; height: number } | null>(null);
  const [inspectingFileId, setInspectingFileId] = useState<number | null>(null);
  const [romOutcomePanel, setRomOutcomePanel] = useState<
    Extract<RomDownloadOutcome, { kind: 'variant_picker' | 'patch_only_fallback' }> | null
  >(null);
  const [downloadStartedKey, setDownloadStartedKey] = useState<string | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [browsingFileId, setBrowsingFileId] = useState<number | null>(null);
  const [archiveBrowse, setArchiveBrowse] = useState<{
    fileId: number;
    listing: ArchiveBrowseListing;
  } | null>(null);
  const [archiveBrowseSubpath, setArchiveBrowseSubpath] = useState('');
  const [archiveBrowseError, setArchiveBrowseError] = useState<string | null>(null);
  const [togglingInstalled, setTogglingInstalled] = useState(false);
  const [togglingFavorite, setTogglingFavorite] = useState(false);
  const [updatingSyncOverride, setUpdatingSyncOverride] = useState(false);

  const autoUpgradedIdsRef = useRef<Set<number>>(new Set());
  const autoHydratedIdsRef = useRef<Set<number>>(new Set());
  const inspectionCacheRef = useRef<Map<number, ArchiveInspectResult>>(new Map());
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const archivePanelRef = useRef<HTMLDivElement | null>(null);
  const moreMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const downloadFeedbackTimerRef = useRef<number | null>(null);
  const pendingSwapDirRef = useRef<DrawerSwapDirection>('none');
  const prevRenderedIdRef = useRef<number | null>(activeItem?.id ?? null);
  const prevNavIndexRef = useRef<number | null>(activeNavigation?.currentIndex ?? null);
  const wasOpenRef = useRef<boolean>(false);
  const phaseRef = useRef<DrawerPhase>(activeItem ? 'entering' : 'closed');
  const lightboxPhaseRef = useRef<DrawerPhase>('closed');
  const closeTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);
  const openRafInnerRef = useRef<number | null>(null);
  const lightboxCloseTimerRef = useRef<number | null>(null);
  const lightboxOpenRafRef = useRef<number | null>(null);
  const lightboxOpenRafInnerRef = useRef<number | null>(null);
  const lightboxOutgoingTimerRef = useRef<number | null>(null);

  const setDrawerPhase = useCallback((next: DrawerPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const clearOpenRafs = useCallback(() => {
    if (openRafRef.current !== null) {
      window.cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
    if (openRafInnerRef.current !== null) {
      window.cancelAnimationFrame(openRafInnerRef.current);
      openRafInnerRef.current = null;
    }
  }, []);

  const setLightboxTransitionPhase = useCallback((next: DrawerPhase) => {
    lightboxPhaseRef.current = next;
    setLightboxPhase(next);
  }, []);

  const clearLightboxTimers = useCallback(() => {
    if (lightboxCloseTimerRef.current !== null) {
      window.clearTimeout(lightboxCloseTimerRef.current);
      lightboxCloseTimerRef.current = null;
    }
    if (lightboxOpenRafRef.current !== null) {
      window.cancelAnimationFrame(lightboxOpenRafRef.current);
      lightboxOpenRafRef.current = null;
    }
    if (lightboxOpenRafInnerRef.current !== null) {
      window.cancelAnimationFrame(lightboxOpenRafInnerRef.current);
      lightboxOpenRafInnerRef.current = null;
    }
    if (lightboxOutgoingTimerRef.current !== null) {
      window.clearTimeout(lightboxOutgoingTimerRef.current);
      lightboxOutgoingTimerRef.current = null;
    }
  }, []);

  useEffect(
    () => () => {
      clearCloseTimer();
      clearOpenRafs();
      clearLightboxTimers();
      if (downloadFeedbackTimerRef.current !== null) {
        window.clearTimeout(downloadFeedbackTimerRef.current);
        downloadFeedbackTimerRef.current = null;
      }
    },
    [clearCloseTimer, clearOpenRafs, clearLightboxTimers],
  );

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const container = moreMenuContainerRef.current;
      if (container && e.target instanceof Node && !container.contains(e.target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [moreMenuOpen]);

  useEffect(() => {
    if (!activeItem?.id) return;
    reportAchievementEvent('detail_view');
  }, [activeItem?.id]);

  // Synchronize open/close transition phase, frozen exit snapshot, and directional Prev/Next swaps
  useLayoutEffect(() => {
    if (activeItem) {
      clearCloseTimer();
      const wasOpen = wasOpenRef.current;
      const nextDir = resolveDrawerSwapDirection({
        pendingDirection: pendingSwapDirRef.current,
        prevItemId: prevRenderedIdRef.current,
        nextItemId: activeItem.id,
        prevIndex: prevNavIndexRef.current,
        nextIndex: activeNavigation?.currentIndex ?? null,
        wasOpen,
      });
      pendingSwapDirRef.current = 'none';

      if (nextDir !== 'none') {
        setSwapDir(nextDir);
        setSwapSeq((seq) => seq + 1);
      } else if (!wasOpen) {
        setSwapDir('none');
      }

      setRenderedItem(activeItem);
      setRenderedNavigation(activeNavigation);
      prevRenderedIdRef.current = activeItem.id;
      prevNavIndexRef.current = activeNavigation?.currentIndex ?? null;

      if (!wasOpen) {
        wasOpenRef.current = true;
        clearOpenRafs();
        if (phaseRef.current === 'closing') {
          // Interrupt an in-progress exit cleanly by gliding directly back open
          setDrawerPhase('open');
        } else {
          setDrawerPhase('entering');
          openRafRef.current = window.requestAnimationFrame(() => {
            openRafRef.current = null;
            openRafInnerRef.current = window.requestAnimationFrame(() => {
              openRafInnerRef.current = null;
              setDrawerPhase('open');
            });
          });
        }
      }
      return;
    }

    // Active item cleared -> retain last snapshot during gentle exit glide before unmounting
    if (wasOpenRef.current) {
      clearOpenRafs();
      clearCloseTimer();
      wasOpenRef.current = false;
      pendingSwapDirRef.current = 'none';
      setLightbox(null);
      setDrawerPhase('closing');

      const motionTier =
        typeof document !== 'undefined'
          ? document.querySelector('[data-crt-motion]')?.getAttribute('data-crt-motion')
          : null;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const closeDurationMs = getDrawerCloseDurationMs(motionTier, prefersReducedMotion);

      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setDrawerPhase('closed');
        setRenderedItem(null);
        setRenderedNavigation(null);
        setSwapDir('none');
        setConfirmDelete(false);
        setMoreMenuOpen(false);
        setMetaError(null);
        setInspectError(null);
        setRomOutcomePanel(null);
        setDownloadStartedKey(null);
        inspectionCacheRef.current.clear();
        prevRenderedIdRef.current = null;
        prevNavIndexRef.current = null;
      }, closeDurationMs);
    }
  }, [activeItem, activeNavigation, clearCloseTimer, clearOpenRafs, setDrawerPhase]);

  const handlePrevNav = useCallback(() => {
    if (!activeNavigation || !activeNavigation.canPrev || activeNavigation.loading) return;
    pendingSwapDirRef.current = 'prev';
    activeNavigation.onPrev();
  }, [activeNavigation]);

  const handleNextNav = useCallback(() => {
    if (!activeNavigation || !activeNavigation.canNext || activeNavigation.loading) return;
    pendingSwapDirRef.current = 'next';
    activeNavigation.onNext();
  }, [activeNavigation]);

  // Display item stays frozen on the last snapshot during closing; active side effects always check activeItem
  const item = activeItem ?? renderedItem;
  const navigation = activeItem ? activeNavigation : renderedNavigation;

  const assetVersion = item?.metadata?.fetchedAt ? `&v=${encodeURIComponent(item.metadata.fetchedAt)}` : '';
  const localScreenshotCount = item?.metadata?.screenshotLocalRelPaths?.length ?? item?.screenshotsCount ?? 0;
  const remoteScreenshotCount = item?.metadata?.screenshotUrls?.length ?? 0;
  const screenshotCount = Math.max(localScreenshotCount, remoteScreenshotCount);
  const isFullResVerified = (item?.metadata?.screenshotsFullResVersion ?? 0) >= 1;

  const hasPreExistingHtmlDetails = Boolean(
    item?.hasMetadata &&
      item.metadata &&
      ((item.metadata.specs?.length ?? 0) > 0 ||
        Boolean(item.metadata.downloadsCount) ||
        Boolean(item.metadata.updatedDate) ||
        (item.metadata.screenshotsFullResVersion ?? 0) >= 1),
  );
  const needsDetailHydration = Boolean(
    item && !item.metadata?.detailHydrated && !hasPreExistingHtmlDetails,
  );
  const hydrationErrorForItem = item ? hydrationErrors[item.id] ?? null : null;
  const isHydratingDetails = Boolean(
    item &&
      needsDetailHydration &&
      (hydratingItemId === item.id ||
        (!autoHydratedIdsRef.current.has(item.id) && !hydrationErrorForItem)),
  );

  const handleScreenshotLoaded = useCallback((idx: number) => {
    setLoadedScreenshots((prev) => {
      if (prev.has(idx)) return prev;
      const next = new Set(prev);
      next.add(idx);
      return next;
    });
  }, []);

  const handleScreenshotError = useCallback((idx: number) => {
    setFailedScreenshots((prev) => {
      if (prev.has(idx)) return prev;
      const next = new Set(prev);
      next.add(idx);
      return next;
    });
  }, []);

  // Reset drawer-scoped UI state only when switching to a different active catalog item
  useEffect(() => {
    if (!activeItem) return;
    setMetaError(null);
    setConfirmDelete(false);
    setConfirmEvict(false);
    setEvictIgnoreInSync(false);
    setEvictMessage(null);
    setConfirmCancelDownload(false);
    setCancelDownloadIgnoreInSync(false);
    setCancelDownloadMessage(null);
    setConfirmUninstall(false);
    setUninstallMessage(null);
    setMoreMenuOpen(false);
    setCoverFailed(false);
    setFailedScreenshots(new Set());
    setLoadedScreenshots(new Set());
    setLightbox(null);
    setLightboxDimensions(null);
    setLightboxLoading(false);
    setUpgradingAssets(false);
    setInspectingFileId(null);
    setRomOutcomePanel(null);
    setDownloadStartedKey(null);
    setInspectError(null);
    inspectionCacheRef.current.clear();
    if (downloadFeedbackTimerRef.current !== null) {
      window.clearTimeout(downloadFeedbackTimerRef.current);
      downloadFeedbackTimerRef.current = null;
    }
    setBrowsingFileId(null);
    setArchiveBrowse(null);
    setArchiveBrowseSubpath('');
    setArchiveBrowseError(null);
    setTogglingInstalled(false);
    setQueueingDownload(false);
    bodyScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeItem?.id]);

  // Refresh artwork URLs in place (without closing an open Lightbox) when metadata updates
  useEffect(() => {
    if (!activeItem) return;
    setCoverFailed(false);
    setFailedScreenshots(new Set());
    setLightbox((prev) => {
      if (!prev) return null;
      const updatedSlides = prev.slides.map((slide) => {
        if (slide.kind === 'cover') {
          return {
            ...slide,
            src: `/api/items/${activeItem.id}/asset?kind=cover${activeItem.status !== 'available' ? '&full=1' : '&lazy=1'}${assetVersion}`,
          };
        }
        const idx = slide.screenshotIndex ?? 0;
        const useLazy = idx >= localScreenshotCount || activeItem.status === 'available';
        return {
          ...slide,
          src: `/api/items/${activeItem.id}/asset?kind=screenshot&index=${idx}${useLazy ? '&lazy=1' : '&full=1'}${assetVersion}`,
        };
      });
      if (updatedSlides.every((s, idx) => s.src === prev.slides[idx]?.src)) {
        return prev;
      }
      return {
        ...prev,
        slides: updatedSlides,
      };
    });
  }, [activeItem, assetVersion, localScreenshotCount]);

  // Lazy-hydrate release-page specs, screenshot URLs, and description when opening an unhydrated catalog item
  useEffect(() => {
    if (!activeItem || !needsDetailHydration) return;
    const targetId = activeItem.id;
    if (autoHydratedIdsRef.current.has(targetId)) return;

    const controller = new AbortController();
    let cancelled = false;
    setHydratingItemId(targetId);

    void (async () => {
      try {
        const res = await fetch(`/api/items/${targetId}/metadata?lazy=1`, {
          method: 'POST',
          signal: controller.signal,
        });
        const parsed = await readJsonSafely<{ item?: RepositoryItemRecord; error?: string }>(res);
        if (cancelled || controller.signal.aborted) return;

        autoHydratedIdsRef.current.add(targetId);
        if (parsed.ok && parsed.data?.item) {
          setHydrationErrors((prev) => {
            if (!(targetId in prev)) return prev;
            const next = { ...prev };
            delete next[targetId];
            return next;
          });
          onItemUpdated(parsed.data.item);
        } else {
          setHydrationErrors((prev) => ({
            ...prev,
            [targetId]: parsed.errorMessage || `Failed to load remote details (HTTP ${res.status})`,
          }));
        }
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        autoHydratedIdsRef.current.add(targetId);
        setHydrationErrors((prev) => ({
          ...prev,
          [targetId]: err instanceof Error ? err.message : String(err),
        }));
      } finally {
        if (!cancelled) {
          setHydratingItemId((cur) => (cur === targetId ? null : cur));
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeItem?.id, needsDetailHydration, onItemUpdated]);

  // Automatically upgrade legacy small-thumbnail items to full-resolution artwork in the background
  useEffect(() => {
    if (!activeItem || isHydratingDetails) return;
    const hasLocalArtwork = localScreenshotCount > 0 || Boolean(activeItem.coverLocalPath);
    if (!activeItem.hasMetadata || !hasLocalArtwork || isFullResVerified || activeItem.status === 'available') return;
    if (autoUpgradedIdsRef.current.has(activeItem.id)) return;

    autoUpgradedIdsRef.current.add(activeItem.id);
    let cancelled = false;
    setUpgradingAssets(true);

    void (async () => {
      try {
        const res = await fetch(`/api/items/${activeItem.id}/metadata?upgradeAssets=1`, { method: 'POST' });
        const parsed = await readJsonSafely<{ item?: RepositoryItemRecord }>(res);
        if (!cancelled && parsed.ok && parsed.data?.item) {
          onItemUpdated(parsed.data.item);
        }
      } catch {
        // Silent fallback: local assets remain viewable even if offline
      } finally {
        if (!cancelled) {
          setUpgradingAssets(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeItem, isHydratingDetails, localScreenshotCount, isFullResVerified, onItemUpdated]);

  // Synchronize full-res lightbox smooth open/close transition phase and exit snapshot
  useLayoutEffect(() => {
    if (lightbox) {
      if (lightboxCloseTimerRef.current !== null) {
        window.clearTimeout(lightboxCloseTimerRef.current);
        lightboxCloseTimerRef.current = null;
      }
      setRenderedLightbox(lightbox);
      if (lightboxPhaseRef.current === 'closed' || lightboxPhaseRef.current === 'closing') {
        setLightboxSlideDir('none');
        setOutgoingLightboxSlide(null);
        setLightboxTransitionPhase('entering');
        if (lightboxOpenRafRef.current !== null) {
          window.cancelAnimationFrame(lightboxOpenRafRef.current);
        }
        if (lightboxOpenRafInnerRef.current !== null) {
          window.cancelAnimationFrame(lightboxOpenRafInnerRef.current);
        }
        lightboxOpenRafRef.current = window.requestAnimationFrame(() => {
          lightboxOpenRafRef.current = null;
          lightboxOpenRafInnerRef.current = window.requestAnimationFrame(() => {
            lightboxOpenRafInnerRef.current = null;
            setLightboxTransitionPhase('open');
          });
        });
      }
      return;
    }

    if (lightboxPhaseRef.current !== 'closed' && lightboxPhaseRef.current !== 'closing') {
      if (lightboxOpenRafRef.current !== null) {
        window.cancelAnimationFrame(lightboxOpenRafRef.current);
        lightboxOpenRafRef.current = null;
      }
      if (lightboxOpenRafInnerRef.current !== null) {
        window.cancelAnimationFrame(lightboxOpenRafInnerRef.current);
        lightboxOpenRafInnerRef.current = null;
      }
      setOutgoingLightboxSlide(null);
      setLightboxTransitionPhase('closing');

      const motionTier =
        typeof document !== 'undefined'
          ? document.querySelector('[data-crt-motion]')?.getAttribute('data-crt-motion')
          : null;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const closeMs = getLightboxCloseDurationMs(motionTier, prefersReducedMotion);

      lightboxCloseTimerRef.current = window.setTimeout(() => {
        lightboxCloseTimerRef.current = null;
        setLightboxTransitionPhase('closed');
        setRenderedLightbox(null);
        setLightboxSlideDir('none');
        setLightboxDimensions(null);
        setLightboxLoading(false);
      }, closeMs);
    }
  }, [lightbox, setLightboxTransitionPhase]);

  const stepLightboxSlide = useCallback(
    (direction: 'prev' | 'next') => {
      if (!lightbox || lightbox.slides.length <= 1) return;
      const { nextIndex, changed } = resolveLightboxSlideStep(
        lightbox.index,
        lightbox.slides.length,
        direction,
      );
      if (!changed) return;

      const prevSlide = lightbox.slides[lightbox.index];
      const nextSeq = lightboxSlideSeq + 1;

      if (prevSlide) {
        const wasPixelated =
          lightboxScaleMode === 'native'
            ? Boolean(lightboxDimensions && lightboxDimensions.width <= 640)
            : Boolean(isFullResVerified && lightboxDimensions && lightboxDimensions.width <= 512);
        setOutgoingLightboxSlide({
          src: prevSlide.src,
          label: prevSlide.label,
          direction,
          seq: nextSeq,
          pixelated: wasPixelated,
        });
        if (lightboxOutgoingTimerRef.current !== null) {
          window.clearTimeout(lightboxOutgoingTimerRef.current);
        }
        const motionTier =
          typeof document !== 'undefined'
            ? document.querySelector('[data-crt-motion]')?.getAttribute('data-crt-motion')
            : null;
        const prefersReducedMotion =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const slideMs = getLightboxSlideDurationMs(motionTier, prefersReducedMotion);
        lightboxOutgoingTimerRef.current = window.setTimeout(() => {
          lightboxOutgoingTimerRef.current = null;
          setOutgoingLightboxSlide(null);
        }, slideMs);
      }

      setLightboxSlideDir(direction);
      setLightboxSlideSeq(nextSeq);
      setLightbox((prev) => (prev ? { ...prev, index: nextIndex } : null));
    },
    [lightbox, lightboxSlideSeq, lightboxScaleMode, lightboxDimensions, isFullResVerified],
  );

  // Preload adjacent full-res slides so Next/Prev stepping is instantaneous and flicker-free
  useEffect(() => {
    if (!lightbox || lightbox.slides.length <= 1) return;
    const prevIdx = (lightbox.index - 1 + lightbox.slides.length) % lightbox.slides.length;
    const nextIdx = (lightbox.index + 1) % lightbox.slides.length;
    const urls = new Set<string>();
    if (lightbox.slides[prevIdx]?.src) urls.add(lightbox.slides[prevIdx].src);
    if (lightbox.slides[nextIdx]?.src) urls.add(lightbox.slides[nextIdx].src);
    urls.forEach((url) => {
      const pre = new Image();
      pre.src = url;
    });
  }, [lightbox]);

  const activeLightboxSrc = lightbox?.slides[lightbox.index]?.src ?? null;
  useEffect(() => {
    if (!activeLightboxSrc) {
      return;
    }
    const img = lightboxImgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.currentSrc.endsWith(activeLightboxSrc)) {
      setLightboxLoading(false);
      setLightboxDimensions({
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
      return;
    }
    setLightboxLoading(true);
    setLightboxDimensions(null);
  }, [activeLightboxSrc]);

  useEffect(() => {
    if (!activeItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightbox) {
          setLightbox(null);
        } else if (moreMenuOpen) {
          setMoreMenuOpen(false);
        } else if (confirmDelete) {
          setConfirmDelete(false);
        } else if (romOutcomePanel) {
          setRomOutcomePanel(null);
        } else {
          onClose();
        }
        return;
      }
      if (lightbox) {
        if (lightbox.slides.length > 1) {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            stepLightboxSlide('prev');
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            stepLightboxSlide('next');
          }
        }
        return;
      }
      if (!activeNavigation || activeNavigation.loading || e.altKey || e.ctrlKey || e.metaKey) {
        return;
      }
      if (
        e.target instanceof HTMLElement &&
        (e.target.tagName === 'INPUT' ||
          e.target.tagName === 'TEXTAREA' ||
          e.target.tagName === 'SELECT' ||
          e.target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && activeNavigation.canPrev) {
        e.preventDefault();
        handlePrevNav();
      } else if (e.key === 'ArrowRight' && activeNavigation.canNext) {
        e.preventDefault();
        handleNextNav();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeItem,
    lightbox,
    moreMenuOpen,
    confirmDelete,
    romOutcomePanel,
    activeNavigation,
    onClose,
    handlePrevNav,
    handleNextNav,
    stepLightboxSlide,
  ]);

  const infoRows = useMemo(() => {
    if (!item) return [];
    const meta = item.metadata;
    const tagsLabel = item.releaseTags.length > 0 ? item.releaseTags.join(' · ') : item.releaseType;
    const rows: { label: string; value: string; mono?: boolean }[] = [
      { label: 'Console', value: meta?.consoleName || item.systemName },
      { label: 'Release Tags', value: tagsLabel },
      { label: 'Source', value: item.sources.length > 0 ? item.sources.join(', ') : '—' },
      { label: 'Genre', value: item.genres.length > 0 ? item.genres.join(', ') : '—' },
      { label: 'Region', value: item.regions.length > 0 ? item.regions.join(', ') : '—' },
      { label: 'Language', value: item.languages.length > 0 ? item.languages.join(', ') : '—' },
      { label: 'Publisher', value: item.publisher || '—' },
      { label: 'Developer', value: item.developer || '—' },
      { label: 'Year', value: item.releaseYear || '—', mono: true },
      {
        label: item.sizeIsEstimated && item.fileSizeBytes > 0 ? 'Est. Size' : 'Total Size',
        value:
          item.fileSizeBytes > 0
            ? `${item.sizeIsEstimated ? '~' : ''}${formatBytes(item.fileSizeBytes)}`
            : '—',
        mono: true,
      },
      {
        label: 'Included Files',
        value: `${
          item.filesCount > 0 ? item.filesCount : (meta?.downloadHints?.length ?? 0)
        } archive${(item.filesCount > 0 ? item.filesCount : (meta?.downloadHints?.length ?? 0)) === 1 ? '' : 's'}`,
        mono: true,
      },
    ];

    const effectiveRating = item.userRating ?? meta?.userRating ?? null;
    const effectiveVotes = item.userRatingVotes ?? meta?.userRatingVotes ?? null;
    if (effectiveRating !== null && effectiveRating > 0) {
      const scoreFormatted = formatUserRating(effectiveRating);
      const scoreParts = [`★ ${scoreFormatted} / 5.0`];
      if (effectiveVotes) {
        scoreParts.push(`(${effectiveVotes.toLocaleString()} votes)`);
      }
      if (item.votedRank && item.votedRank > 0) {
        scoreParts.push(`· #${item.votedRank.toLocaleString()} Most Voted`);
      }
      rows.push({
        label: 'Users Score',
        value: scoreParts.join(' '),
        mono: true,
      });
    }
    if (meta?.formats?.length) {
      rows.push({ label: 'Format', value: meta.formats.join(', ') });
    }
    if (meta?.downloadsCount) {
      rows.push({ label: 'RGT Downloads', value: meta.downloadsCount, mono: true });
    }
    if (meta?.updatedDate || meta?.releasedAgo) {
      rows.push({
        label: 'Updated',
        value: [meta.updatedDate, meta.releasedAgo].filter(Boolean).join(' · '),
        mono: true,
      });
    }

    const covered = new Set([
      'console',
      'system',
      'genre',
      'genres',
      'region',
      'regions',
      'language',
      'languages',
      'publisher',
      'developer',
      'source',
      'sources',
      'format',
      'formats',
      'release tags',
      'year',
      'released',
      'downloads',
      'updated',
      'users score',
      'user score',
      'users rating',
      'user rating',
      'rating',
    ]);
    if (meta?.specs?.length) {
      for (const spec of meta.specs) {
        if (!covered.has(spec.label.trim().toLowerCase()) && spec.value.trim()) {
          rows.push({ label: spec.label, value: spec.value });
        }
      }
    }

    return rows;
  }, [item]);

  if (!item || phase === 'closed') return null;

  const hasCover = Boolean(item.coverLocalPath || item.metadata?.coverUrl) && !coverFailed;
  const coverSrc = item.coverLocalPath
    ? `/api/items/${item.id}/asset?kind=cover${assetVersion}`
    : `/api/items/${item.id}/asset?kind=cover&lazy=1${assetVersion}`;
  const sourceUrl = item.metadata?.sourcePageUrl || item.remoteUrl.split('#')[0];
  const primaryDownloadFile = selectPrimaryDownloadFile(item);
  const hasFailedFiles = item.status === 'failed' || item.status === 'partial' || item.files.some((f) => f.status === 'failed');
  const canQueueRelease =
    Boolean(onQueueDownload) &&
    !primaryDownloadFile &&
    (item.status === 'available' ||
      item.status === 'failed' ||
      item.status === 'partial' ||
      (item.status === 'queued' && !activeRun));

  const handleFetchMetadata = async () => {
    if (!activeItem) return;
    setFetchingMeta(true);
    setMetaError(null);
    autoHydratedIdsRef.current.delete(item.id);
    setHydrationErrors((prev) => {
      if (!(item.id in prev)) return prev;
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const res = await fetch(`/api/items/${item.id}/metadata`, { method: 'POST' });
      const parsed = await readJsonSafely<{ item?: RepositoryItemRecord; error?: string }>(res);
      if (!parsed.ok) {
        setMetaError(parsed.errorMessage || `Failed to mirror metadata (HTTP ${res.status})`);
        return;
      }
      if (parsed.data?.item) {
        autoHydratedIdsRef.current.add(item.id);
        setCoverFailed(false);
        setFailedScreenshots(new Set());
        setLoadedScreenshots(new Set());
        onItemUpdated(parsed.data.item);
      }
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : String(err));
    } finally {
      setFetchingMeta(false);
    }
  };

  const handleRetry = async (fileId?: number, dryRun = false) => {
    if (!activeItem) return;
    setRetryingKey(
      fileId
        ? dryRun
          ? `file-${fileId}-dry`
          : `file-${fileId}`
        : dryRun
          ? 'release-dry'
          : 'release',
    );
    try {
      await onRetryItem(item.id, fileId, { dryRun });
    } finally {
      setRetryingKey(null);
    }
  };

  const handleQueueReleaseDownload = async () => {
    if (!activeItem || !onQueueDownload || queueingDownload) return;
    setQueueingDownload(true);
    setMetaError(null);
    try {
      await onQueueDownload([item.id]);
    } catch (err) {
      setMetaError(err instanceof Error ? err.message : String(err));
    } finally {
      setQueueingDownload(false);
    }
  };

  const handleDelete = async () => {
    if (!activeItem) return;
    setDeleting(true);
    try {
      await onDeleteItem(item.id);
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmCancelDownload = async () => {
    if (!activeItem || cancelingDownload) return;
    setCancelingDownload(true);
    setCancelDownloadMessage(null);
    try {
      const res = await fetch(`/api/items/${item.id}/cancel-download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({
          ignoreInSync: cancelDownloadIgnoreInSync,
        }),
      });
      const parsed = await readJsonSafely<CancelDownloadResult & { error?: string }>(res);
      if (!parsed.ok || !parsed.data?.item) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const result = parsed.data;
      onItemUpdated(result.item);
      setConfirmCancelDownload(false);
      setCancelDownloadIgnoreInSync(false);
      const ignoreNote = result.ignoredInSync ? ' · marked Ignore in Auto-Sync' : '';
      const partialNote =
        result.removedPartialFiles > 0
          ? ` and discarded ${result.removedPartialFiles} partial file${result.removedPartialFiles === 1 ? '' : 's'}`
          : '';
      const summary = result.wasActive
        ? `Canceled active download${partialNote}${ignoreNote}.`
        : `Removed from download queue${partialNote}${ignoreNote}.`;
      setCancelDownloadMessage({ kind: 'ok', text: summary });
    } catch (err) {
      setCancelDownloadMessage({
        kind: 'error',
        text: `Could not cancel download: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setCancelingDownload(false);
    }
  };

  const handleConfirmCancelDownload = async () => {
    if (!activeItem || cancelingDownload) return;
    setCancelingDownload(true);
    setCancelDownloadMessage(null);
    try {
      const res = await fetch(`/api/items/${item.id}/cancel-download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({
          ignoreInSync: cancelDownloadIgnoreInSync,
        }),
      });
      const parsed = await readJsonSafely<CancelDownloadResult & { error?: string }>(res);
      if (!parsed.ok || !parsed.data?.item) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const result = parsed.data;
      onItemUpdated(result.item);
      setConfirmCancelDownload(false);
      setCancelDownloadIgnoreInSync(false);
      const ignoreNote = result.ignoredInSync ? ' · marked Ignore in Auto-Sync' : '';
      const partialNote =
        result.removedPartialFiles > 0
          ? ` and discarded ${result.removedPartialFiles} partial file${result.removedPartialFiles === 1 ? '' : 's'}`
          : '';
      const summary = result.wasActive
        ? `Canceled active download${partialNote}${ignoreNote}.`
        : `Removed from download queue${partialNote}${ignoreNote}.`;
      setCancelDownloadMessage({ kind: 'ok', text: summary });
    } catch (err) {
      setCancelDownloadMessage({
        kind: 'error',
        text: `Could not cancel download: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setCancelingDownload(false);
    }
  };

  const handleConfirmEvictLocalFiles = async () => {
    if (!activeItem || evictingLocal) return;
    setEvictingLocal(true);
    setEvictMessage(null);
    try {
      let result: EvictLocalFilesResult | undefined;
      if (onEvictLocalFiles) {
        const res = await onEvictLocalFiles(item.id, { ignoreInSync: evictIgnoreInSync });
        if (res) result = res;
      } else {
        const res = await fetch('/api/items/evict-files', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'rgt-sync',
          },
          body: JSON.stringify({
            ids: [item.id],
            ignoreInSync: evictIgnoreInSync,
          }),
        });
        const parsed = await readJsonSafely<EvictLocalFilesResult & { error?: string }>(res);
        if (!parsed.ok || !parsed.data) {
          throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
        }
        result = parsed.data;
        if (result.items?.[0]) {
          onItemUpdated(result.items[0]);
        }
      }
      setConfirmEvict(false);
      setEvictIgnoreInSync(false);
      setArchiveBrowse(null);
      setRomOutcomePanel(null);
      const freedText = result && result.freedBytes > 0 ? formatBytes(result.freedBytes) : null;
      const ignoreNote = evictIgnoreInSync ? ' · marked Ignore in Auto-Sync' : '';
      setEvictMessage({
        kind: 'ok',
        text: freedText
          ? `Removed local files (freed ${freedText}). Catalog metadata & device install history preserved${ignoreNote}.`
          : `Removed local files. Catalog metadata & device install history preserved${ignoreNote}.`,
      });
    } catch (err) {
      setEvictMessage({
        kind: 'error',
        text: `Could not remove local files: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setEvictingLocal(false);
    }
  };

  const handleToggleInstalled = async (installed: boolean) => {
    if (!activeItem || togglingInstalled) return;
    setTogglingInstalled(true);
    try {
      const res = await fetch('/api/items/installed', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({
          ids: [item.id],
          installed,
          ...(mountedDeviceId ? { deviceId: mountedDeviceId } : {}),
          ...(installed && mountedDeviceName ? { deviceLabel: mountedDeviceName } : {}),
        }),
      });
      const parsed = await readJsonSafely<{ items?: RepositoryItemRecord[] }>(res);
      if (parsed.ok && parsed.data?.items?.[0]) {
        onItemUpdated(parsed.data.items[0]);
      }
    } finally {
      setTogglingInstalled(false);
    }
  };

  const handleConfirmUninstallFromDevice = async () => {
    if (!activeItem || !onUninstallFromDevice || uninstallingLocal || uninstallingFromDevice) return;
    setUninstallingLocal(true);
    setUninstallMessage(null);
    try {
      const result = await onUninstallFromDevice(item);
      setConfirmUninstall(false);
      if (result && !result.ok && result.errors.length > 0) {
        setUninstallMessage({ kind: 'error', text: result.errors[0] });
      } else if (result) {
        if (result.updatedItems[0]) {
          onItemUpdated(result.updatedItems[0]);
        }
        const checkedNote =
          result.checkedFolders && result.checkedFolders.length > 0
            ? ` (checked /${result.checkedFolders.slice(0, 3).join(', /')})`
            : '';
        const msg =
          result.filesRemovedCount > 0
            ? `Removed from ${mountedDeviceName || 'device'} (${result.filesRemovedCount} file${result.filesRemovedCount === 1 ? '' : 's'}). Local mirror untouched.`
            : `No matching ROM file found on ${mountedDeviceName || 'device'}${checkedNote}; cleared install flag.`;
        setUninstallMessage({ kind: 'ok', text: msg });
      }
    } catch (err) {
      setUninstallMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed uninstalling from device.',
      });
    } finally {
      setUninstallingLocal(false);
    }
  };

  const handleToggleFavoriteClick = async () => {
    if (!activeItem || togglingFavorite) return;
    setTogglingFavorite(true);
    try {
      if (onToggleFavorite) {
        await onToggleFavorite(item);
      } else {
        const res = await fetch('/api/items/favorite', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'rgt-sync',
          },
          body: JSON.stringify({ ids: [item.id], favorite: !item.isFavorite }),
        });
        const parsed = await readJsonSafely<{ items?: RepositoryItemRecord[] }>(res);
        if (parsed.ok && parsed.data?.items?.[0]) {
          onItemUpdated(parsed.data.items[0]);
        }
      }
    } finally {
      setTogglingFavorite(false);
    }
  };

  const handleChangeSyncOverride = async (nextMode: SyncOverrideMode) => {
    if (!activeItem || updatingSyncOverride || item.syncOverride === nextMode) return;
    setUpdatingSyncOverride(true);
    setMoreMenuOpen(false);
    try {
      if (onSetSyncOverride) {
        await onSetSyncOverride(item, nextMode);
      } else {
        const res = await fetch('/api/items/sync-override', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'rgt-sync',
          },
          body: JSON.stringify({ ids: [item.id], syncOverride: nextMode }),
        });
        const parsed = await readJsonSafely<{ items?: RepositoryItemRecord[] }>(res);
        if (parsed.ok && parsed.data?.items?.[0]) {
          onItemUpdated(parsed.data.items[0]);
        }
      }
    } finally {
      setUpdatingSyncOverride(false);
    }
  };

  const flashDownloadStarted = (key: string) => {
    setDownloadStartedKey(key);
    if (downloadFeedbackTimerRef.current !== null) {
      window.clearTimeout(downloadFeedbackTimerRef.current);
    }
    downloadFeedbackTimerRef.current = window.setTimeout(() => {
      downloadFeedbackTimerRef.current = null;
      setDownloadStartedKey((cur) => (cur === key ? null : cur));
    }, 2200);
  };

  const handleDownloadRom = async (fileId: number, feedbackKey: string) => {
    if (!activeItem) return;
    setMoreMenuOpen(false);
    setInspectError(null);

    let insp = inspectionCacheRef.current.get(fileId) ?? null;
    if (!insp) {
      setInspectingFileId(fileId);
      try {
        const res = await fetch(
          `/api/items/${item.id}/inspect?fileId=${encodeURIComponent(String(fileId))}`,
        );
        const parsed = await readJsonSafely<{ inspection?: ArchiveInspectResult; error?: string }>(
          res,
        );
        if (!parsed.ok || !parsed.data?.inspection) {
          setInspectError(parsed.errorMessage || `Archive inspection failed (HTTP ${res.status})`);
          setRomOutcomePanel(null);
          return;
        }
        insp = parsed.data.inspection;
        inspectionCacheRef.current.set(fileId, insp);
      } catch (err) {
        setInspectError(err instanceof Error ? err.message : String(err));
        setRomOutcomePanel(null);
        return;
      } finally {
        setInspectingFileId(null);
      }
    }

    const outcome = resolveRomDownloadOutcome(item.id, insp);
    if (outcome.kind === 'instant_download') {
      setRomOutcomePanel(null);
      triggerBrowserFileDownload(outcome.url, outcome.filename);
      flashDownloadStarted(feedbackKey);
      return;
    }

    setRomOutcomePanel(outcome);
  };

  const handleDownloadVariant = (fileId: number, target: PlayableExportTarget) => {
    if (!activeItem) return;
    const { url, filename } = buildPreparedRomDownloadUrl(item.id, fileId, target);
    triggerBrowserFileDownload(url, filename);
    flashDownloadStarted(`target-${target.id}`);
  };

  const handleBrowseArchive = async (fileId: number) => {
    if (!activeItem) return;
    setMoreMenuOpen(false);
    if (archiveBrowse?.fileId === fileId) {
      setArchiveBrowse(null);
      setArchiveBrowseError(null);
      setArchiveBrowseSubpath('');
      return;
    }
    setBrowsingFileId(fileId);
    setArchiveBrowseError(null);
    setRomOutcomePanel(null);
    setInspectError(null);
    try {
      const res = await fetch(`/api/items/${item.id}/archive?fileId=${encodeURIComponent(String(fileId))}`);
      const parsed = await readJsonSafely<{
        itemId?: number;
        fileId?: number;
        listing?: ArchiveBrowseListing;
        error?: string;
      }>(res);
      if (!parsed.ok || !parsed.data?.listing) {
        setArchiveBrowseError(parsed.errorMessage || `Unable to browse archive (HTTP ${res.status})`);
        setArchiveBrowse(null);
        return;
      }
      setArchiveBrowseSubpath('');
      setArchiveBrowse({ fileId, listing: parsed.data.listing });
      window.requestAnimationFrame(() => {
        archivePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    } catch (err) {
      setArchiveBrowseError(err instanceof Error ? err.message : String(err));
      setArchiveBrowse(null);
    } finally {
      setBrowsingFileId(null);
    }
  };

  const openCoverLightbox = () => {
    if (!hasCover) return;
    reportAchievementEvent('lightbox_view');
    setLightbox({
      slides: [
        {
          src: `/api/items/${item.id}/asset?kind=cover${item.status !== 'available' ? '&full=1' : '&lazy=1'}${assetVersion}`,
          label: `${item.title} — Cover Art`,
          kind: 'cover',
        },
      ],
      index: 0,
    });
  };

  const openScreenshotLightbox = (startIndex: number) => {
    const slides: LightboxSlide[] = [];
    let mappedIndex = 0;
    for (let i = 0; i < screenshotCount; i += 1) {
      if (failedScreenshots.has(i)) continue;
      if (i === startIndex) mappedIndex = slides.length;
      const useLazy = i >= localScreenshotCount || item.status === 'available';
      slides.push({
        src: `/api/items/${item.id}/asset?kind=screenshot&index=${i}${useLazy ? '&lazy=1' : '&full=1'}${assetVersion}`,
        label: `${item.title} — Screenshot ${i + 1} of ${screenshotCount}`,
        kind: 'screenshot',
        screenshotIndex: i,
      });
    }
    if (slides.length > 0) {
      reportAchievementEvent('lightbox_view');
      setLightbox({ slides, index: mappedIndex });
    }
  };

  const effectiveHeaderRating = item.userRating ?? item.metadata?.userRating ?? null;
  const subtitleParts = [
    effectiveHeaderRating !== null && effectiveHeaderRating > 0
      ? `★ ${formatUserRating(effectiveHeaderRating)}`
      : null,
    item.publisher,
    item.developer && item.developer !== item.publisher ? item.developer : null,
    item.releaseYear,
    item.systemName,
    item.releaseTags.length > 0 ? item.releaseTags.join(' · ') : item.releaseType,
  ].filter(Boolean);

  const itemTransfer = resolveItemTransferProgress(
    item.status,
    item.id,
    activeTransfer,
    item.files,
    activeTransfers,
  );

  return (
    <>
      <div
        className="crt-detail-backdrop fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
        data-drawer-state={phase}
        role="dialog"
        aria-modal="true"
        aria-label={item.title}
        onClick={(e) => {
          if (e.target === e.currentTarget && activeItem) onClose();
        }}
      >
        <div
          className="crt-canvas crt-drawer-panel crt-detail-sheet relative w-full max-w-3xl h-full bg-crt-surface border-l border-crt-border-strong flex flex-col shadow-2xl"
          data-drawer-state={phase}
        >
          <div aria-hidden="true" className="crt-edge-beam">
            <span />
          </div>
          <div aria-hidden="true" className="crt-drawer-bezel-beam">
            <span />
          </div>
        {/* Drawer Header */}
        <header className="px-6 py-4 border-b border-crt-border bg-crt-bg flex items-start justify-between gap-4 shrink-0">
          <div
            key={`header-${item.id}-${swapSeq}`}
            data-swap-dir={swapDir}
            className="crt-detail-swap min-w-0 flex-1 space-y-1"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={togglingFavorite}
                onClick={() => void handleToggleFavoriteClick()}
                aria-pressed={Boolean(item.isFavorite)}
                aria-label={item.isFavorite ? `Remove ${item.title} from Favorites` : `Add ${item.title} to Favorites`}
                title={item.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                className={`p-1 rounded border transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
                  item.isFavorite
                    ? 'border-crt-amber/60 bg-crt-amber/12 text-crt-amber hover:bg-crt-amber/20'
                    : 'border-crt-border bg-crt-surface text-crt-muted hover:text-crt-amber hover:border-crt-amber/50'
                }`}
              >
                <Star className={`h-4 w-4 ${item.isFavorite ? 'fill-crt-amber' : ''}`} />
              </button>
              <h2 className="font-display text-xl font-bold text-crt-text tracking-tight break-words">
                {item.title}
              </h2>
              {item.syncOverride === 'pin' && (
                <span
                  title="Pinned: always synced by Full & Incremental Sync regardless of global Sync Rules"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider border border-crt-phosphor/50 bg-crt-phosphor/10 text-crt-phosphor rounded"
                >
                  <Pin className="h-3 w-3 shrink-0" />
                  Pinned
                </span>
              )}
              {item.syncOverride === 'ignore' && (
                <span
                  title="Ignored: excluded from automatic Full & Incremental Sync"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider border border-crt-crimson/45 bg-crt-crimson/10 text-crt-crimson rounded"
                >
                  <Ban className="h-3 w-3 shrink-0" />
                  Ignored
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1.5 font-mono text-xs tabular-nums ${
                  item.status === 'downloaded' || (itemTransfer.active && itemTransfer.mode !== 'preparing')
                    ? 'text-crt-phosphor'
                    : item.status === 'available'
                      ? 'text-crt-phosphor/80'
                      : item.status === 'skipped'
                        ? 'text-crt-muted'
                        : item.status === 'failed'
                          ? 'text-crt-crimson'
                          : 'text-crt-amber'
                }`}
              >
                {item.status === 'downloaded' && <CheckCircle2 className="h-3.5 w-3.5" />}
                {item.status === 'available' && !itemTransfer.active && <Cloud className="h-3.5 w-3.5" />}
                {item.status === 'skipped' && <SkipForward className="h-3.5 w-3.5" />}
                {item.status === 'failed' && <XCircle className="h-3.5 w-3.5" />}
                {item.status === 'partial' && <AlertCircle className="h-3.5 w-3.5" />}
                {itemTransfer.active && <Download className="h-3.5 w-3.5" />}
                {itemTransfer.active
                  ? itemTransfer.overall.show
                    ? `downloading · ${itemTransfer.overall.percent}%`
                    : itemTransfer.percent !== null
                      ? `downloading · ${itemTransfer.percent}%`
                      : item.status
                  : item.status}
              </span>
              {(() => {
                const badge = formatInstalledDevicesBadge(item);
                if (!badge) return null;
                const activeInstall = findItemInstallForDevice(item, mountedDeviceId, mountedDeviceName);
                const headerUpdateInfo = activeInstall
                  ? classifyMultiDeviceUpdateState(item, { deviceId: activeInstall.deviceId })
                  : classifyMultiDeviceUpdateState(item);
                const headerUpdateLabel =
                  headerUpdateInfo.badgeLabel || headerUpdateInfo.summaryLabel;
                return (
                  <span
                    title={
                      headerUpdateInfo.tooltip ||
                      `${badge.tooltip}${item.installedAt ? ` · Last installed ${formatDateTime(item.installedAt)}` : ''}`
                    }
                    className="inline-flex items-center gap-1.5 font-mono text-xs text-crt-text/90"
                  >
                    <span aria-hidden="true" className="text-crt-muted">
                      ·
                    </span>
                    <HardDrive className="h-3.5 w-3.5 text-crt-phosphor shrink-0" />
                    <span>
                      {badge.deviceNames.length > 0
                        ? `Installed on ${badge.deviceNames.join(' · ')}`
                        : 'Installed'}
                    </span>
                    {headerUpdateInfo.hasUpdate && headerUpdateLabel && (
                      <>
                        <span aria-hidden="true" className="text-crt-muted">
                          ·
                        </span>
                        <span className="inline-flex items-center gap-1 text-crt-amber font-medium">
                          <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>{headerUpdateLabel}</span>
                        </span>
                      </>
                    )}
                  </span>
                );
              })()}
            </div>
            <p className="text-xs font-mono text-crt-muted truncate">
              {subtitleParts.join(' · ')}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {navigation && navigation.totalCount > 0 && (
              <>
                <span
                  title={
                    navigation.orderLabel
                      ? `${navigation.orderLabel} · Use ← / → arrow keys`
                      : 'Use ← / → arrow keys to navigate'
                  }
                  className="font-mono text-xs text-crt-muted tabular-nums whitespace-nowrap select-none pr-0.5"
                >
                  {navigation.currentIndex} / {navigation.totalCount}
                </span>
                <div
                  role="group"
                  aria-label="Catalog item navigation"
                  className="inline-flex items-center border border-crt-border rounded bg-crt-surface overflow-hidden shrink-0"
                >
                  <button
                    type="button"
                    onClick={handlePrevNav}
                    disabled={!navigation.canPrev || Boolean(navigation.loading)}
                    aria-label={
                      navigation.prevTitle
                        ? `Previous game: ${navigation.prevTitle}`
                        : 'Previous game'
                    }
                    title={
                      navigation.canPrev
                        ? navigation.prevTitle
                          ? `Previous: ${navigation.prevTitle} (←)`
                          : 'Previous game (←)'
                        : 'First game in current sort order'
                    }
                    className="p-1.5 border-r border-crt-border text-crt-muted hover:text-crt-phosphor hover:bg-crt-elevated focus-visible:outline-none focus-visible:text-crt-phosphor focus-visible:bg-crt-elevated disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextNav}
                    disabled={!navigation.canNext || Boolean(navigation.loading)}
                    aria-label={
                      navigation.nextTitle
                        ? `Next game: ${navigation.nextTitle}`
                        : 'Next game'
                    }
                    title={
                      navigation.canNext
                        ? navigation.nextTitle
                          ? `Next: ${navigation.nextTitle} (→)`
                          : 'Next game (→)'
                        : 'Last game in current sort order'
                    }
                    className="p-1.5 text-crt-muted hover:text-crt-phosphor hover:bg-crt-elevated focus-visible:outline-none focus-visible:text-crt-phosphor focus-visible:bg-crt-elevated disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close game details"
              className="p-1.5 border border-crt-border bg-crt-surface hover:bg-crt-elevated hover:border-crt-border-strong text-crt-muted hover:text-crt-text rounded transition-colors shrink-0 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Live Transfer Progress Strip */}
        {itemTransfer.active && (
          <div className="px-6 py-3 border-b border-crt-border bg-crt-bg/90 space-y-2.5 shrink-0">
            {itemTransfer.overall.show && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                  <span className="text-crt-muted">
                    Overall Catalog Item · {itemTransfer.overall.completedFiles} of{' '}
                    {itemTransfer.overall.totalFiles} files complete
                  </span>
                  <span className="text-crt-phosphor font-semibold tabular-nums">
                    {itemTransfer.overall.percent}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`Overall catalog item progress for ${item.title}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={itemTransfer.overall.percent}
                  className="h-1.5 w-full bg-crt-surface border border-crt-border rounded-sm overflow-hidden"
                >
                  <div
                    className="h-full bg-crt-phosphor/80 transition-all duration-200"
                    style={{ width: `${itemTransfer.overall.percent}%` }}
                  />
                </div>
              </div>
            )}

            {itemTransfer.parallelFiles && itemTransfer.parallelFiles.length > 1 ? (
              <div className={itemTransfer.overall.show ? 'pt-2 border-t border-crt-border/70 space-y-2' : 'space-y-2'}>
                {itemTransfer.parallelFiles.map((pf, idx) => (
                  <div key={`${pf.filename}-${idx}`} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                      <div
                        className={`flex items-center gap-2 min-w-0 ${
                          pf.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                        }`}
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate text-crt-text">
                          {pf.filename || 'Preparing release transfer…'}
                        </span>
                        {pf.fileSequenceLabel && (
                          <span className="text-crt-muted whitespace-nowrap shrink-0 tabular-nums">
                            · {pf.fileSequenceLabel}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2.5 text-crt-muted tabular-nums whitespace-nowrap shrink-0">
                        <span>{pf.bytesLabel}</span>
                        {pf.speedLabel && <span>{pf.speedLabel}</span>}
                        {pf.percent !== null && (
                          <span className="text-crt-phosphor font-semibold">{pf.percent}%</span>
                        )}
                      </div>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`Download progress for ${pf.filename || item.title}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pf.percent ?? undefined}
                      className="h-1.5 w-full bg-crt-surface border border-crt-border rounded-sm overflow-hidden"
                    >
                      {pf.mode === 'determinate' ? (
                        <div
                          className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-200"
                          style={{ width: `${pf.percent}%` }}
                        />
                      ) : (
                        <div
                          className={`h-full crt-progress-indeterminate ${
                            pf.mode === 'preparing' ? 'bg-crt-amber' : 'bg-crt-phosphor'
                          }`}
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className={itemTransfer.overall.show ? 'pt-2 border-t border-crt-border/70 space-y-1.5' : 'space-y-2'}>
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                  <div
                    className={`flex items-center gap-2 min-w-0 ${
                      itemTransfer.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                    }`}
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate text-crt-text">
                      {itemTransfer.overall.show ? 'Current File: ' : ''}
                      {itemTransfer.filename || 'Preparing release transfer…'}
                    </span>
                    {itemTransfer.fileSequenceLabel && (
                      <span className="text-crt-muted whitespace-nowrap shrink-0 tabular-nums">
                        · {itemTransfer.fileSequenceLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5 text-crt-muted tabular-nums whitespace-nowrap shrink-0">
                    <span>{itemTransfer.bytesLabel}</span>
                    {itemTransfer.speedLabel && <span>{itemTransfer.speedLabel}</span>}
                    {itemTransfer.percent !== null && (
                      <span className="text-crt-phosphor font-semibold">{itemTransfer.percent}%</span>
                    )}
                  </div>
                </div>
                <div
                  role="progressbar"
                  aria-label={`Current file download progress for ${item.title}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={itemTransfer.percent ?? undefined}
                  className="h-1.5 w-full bg-crt-surface border border-crt-border rounded-sm overflow-hidden"
                >
                  {itemTransfer.mode === 'determinate' ? (
                    <div
                      className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-200"
                      style={{ width: `${itemTransfer.percent}%` }}
                    />
                  ) : (
                    <div
                      className={`h-full crt-progress-indeterminate ${
                        itemTransfer.mode === 'preparing' ? 'bg-crt-amber' : 'bg-crt-phosphor'
                      }`}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Scrollable Body */}
        <div ref={bodyScrollRef} className="flex-1 overflow-y-auto px-6 py-5">
          <div
            key={`body-${item.id}-${swapSeq}`}
            data-swap-dir={swapDir}
            className="crt-detail-swap space-y-6"
          >
          {/* Missing Metadata / Fallback Prompt (shown only after auto-hydration fails or when manually retrying) */}
          {!isHydratingDetails && (!item.hasMetadata || (hydrationErrorForItem && !item.metadata?.detailHydrated)) && (
            <div className="border border-crt-amber/40 bg-crt-amber/5 rounded-md p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-medium text-crt-amber">
                  {hydrationErrorForItem
                    ? 'Could not lazy-load full release details from RetroGameTalk'
                    : 'Local artwork & release specs have not been mirrored yet'}
                </p>
                <p className="text-xs text-crt-muted">
                  {hydrationErrorForItem
                    ? hydrationErrorForItem
                    : 'Fetch cover art, full-resolution screenshots, WP taxonomies, and description directly into the local release folder.'}
                </p>
              </div>
              <button
                type="button"
                disabled={fetchingMeta}
                onClick={() => void handleFetchMetadata()}
                className="crt-cta-beam inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium bg-crt-amber text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${fetchingMeta ? 'animate-spin' : ''}`} />
                {fetchingMeta ? 'Mirroring...' : hydrationErrorForItem ? 'Retry Fetch' : 'Fetch Metadata & Artwork'}
              </button>
            </div>
          )}

          {metaError && (
            <div className="border border-crt-crimson/50 bg-crt-crimson/10 rounded-md px-4 py-3 text-xs font-mono text-crt-crimson">
              {metaError}
            </div>
          )}

          {item.errorMessage && (
            <div className="border border-crt-crimson/50 bg-crt-crimson/10 rounded-md px-4 py-3 text-xs font-mono text-crt-crimson">
              Transfer Error: {item.errorMessage}
            </div>
          )}

          {/* Hero Artwork + Info Specs */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-start">
            {/* Cover Art */}
            <div className="sm:col-span-5">
              {hasCover ? (
                <LazyDetailCover
                  src={coverSrc}
                  alt={`${item.title} cover art`}
                  onError={() => setCoverFailed(true)}
                  onClick={openCoverLightbox}
                />
              ) : isHydratingDetails ? (
                <div className="w-full aspect-[3/4] border border-crt-border rounded-md crt-skeleton flex flex-col items-center justify-center p-5 text-center space-y-2.5">
                  <Gamepad2 className="h-9 w-9 text-crt-border-strong" />
                  <div className="space-y-1">
                    <p className="font-mono text-xs text-crt-muted">{item.systemName}</p>
                    <p className="text-xs text-crt-muted/70">Checking cover art...</p>
                  </div>
                </div>
              ) : (
                <div className="w-full aspect-[3/4] border border-crt-border bg-crt-bg rounded-md flex flex-col items-center justify-center p-5 text-center space-y-2.5">
                  <Gamepad2 className="h-9 w-9 text-crt-border-strong" />
                  <div className="space-y-1">
                    <p className="font-mono text-xs text-crt-muted">{item.systemName}</p>
                    <p className="text-xs text-crt-muted/70">No local cover art</p>
                  </div>
                </div>
              )}
            </div>

            {/* Structured Specs Table */}
            <div className="sm:col-span-7 border border-crt-border bg-crt-bg rounded-md overflow-hidden">
              <div className="px-4 py-2.5 border-b border-crt-border bg-crt-surface flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-xs font-semibold uppercase tracking-wider text-crt-text">
                    Game Information
                  </h3>
                  {isHydratingDetails && (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-crt-phosphor/85">
                      <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                      Syncing
                    </span>
                  )}
                </div>
                {sourceUrl.startsWith('http') && (
                  <a
                    href={sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-crt-phosphor hover:underline"
                  >
                    Source Page
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <dl className="divide-y divide-crt-border text-xs">
                {infoRows.map((row) => {
                  const showRowSkeleton =
                    isHydratingDetails &&
                    !item.hasMetadata &&
                    row.value === '—' &&
                    !['Included Files', 'Total Size', 'Est. Size'].includes(row.label);
                  return (
                    <div key={row.label} className="px-4 py-2 grid grid-cols-12 gap-3 items-baseline">
                      <dt className="col-span-4 text-crt-muted font-medium truncate">{row.label}</dt>
                      <dd
                        className={`col-span-8 text-crt-text break-words ${
                          row.mono ? 'font-mono text-[11px] tabular-nums' : ''
                        }`}
                      >
                        {showRowSkeleton ? (
                          <span
                            aria-label={`Loading ${row.label}`}
                            className="crt-skeleton-bar inline-block h-3 w-28 align-middle"
                          />
                        ) : (
                          row.value
                        )}
                      </dd>
                    </div>
                  );
                })}
                {isHydratingDetails &&
                  !item.metadata?.downloadsCount &&
                  !item.metadata?.updatedDate &&
                  !(item.metadata?.specs?.length) && (
                    <>
                      <div className="px-4 py-2 grid grid-cols-12 gap-3 items-baseline">
                        <dt className="col-span-4">
                          <span className="crt-skeleton-bar inline-block h-3 w-20 align-middle" />
                        </dt>
                        <dd className="col-span-8">
                          <span className="crt-skeleton-bar inline-block h-3 w-24 align-middle" />
                        </dd>
                      </div>
                      <div className="px-4 py-2 grid grid-cols-12 gap-3 items-baseline">
                        <dt className="col-span-4">
                          <span className="crt-skeleton-bar inline-block h-3 w-16 align-middle" />
                        </dt>
                        <dd className="col-span-8">
                          <span className="crt-skeleton-bar inline-block h-3 w-32 align-middle" />
                        </dd>
                      </div>
                    </>
                  )}
                <div className="px-4 py-2 grid grid-cols-12 gap-3 items-baseline">
                  <dt className="col-span-4 text-crt-muted font-medium">Local Folder</dt>
                  <dd className="col-span-8 font-mono text-[11px] text-crt-muted break-all">
                    {item.remotePath}
                  </dd>
                </div>
                <div className="px-4 py-2 grid grid-cols-12 gap-3 items-baseline">
                  <dt className="col-span-4 text-crt-muted font-medium">Mirrored At</dt>
                  <dd className="col-span-8 font-mono text-[11px] text-crt-muted tabular-nums">
                    {formatDateTime(item.downloadedAt || item.discoveredAt)}
                  </dd>
                </div>
                <div className="px-4 py-2 grid grid-cols-12 gap-3 items-baseline">
                  <dt className="col-span-4 text-crt-muted font-medium">Storage Devices</dt>
                  <dd className="col-span-8 text-[11px] font-mono">
                    {item.deviceInstalls && item.deviceInstalls.length > 0 ? (
                      <div className="flex flex-col gap-1">
                        {item.deviceInstalls.map((inst) => {
                          const color = getDeviceColorOption(inst.colorKey);
                          const instUpdate = classifyInstalledUpdateState({
                            ...item,
                            installedAt: inst.installedAt,
                            installedDeviceLabel: inst.deviceName,
                            installedFileId: inst.installedFileId,
                            installedFilename: inst.installedFilename,
                          });
                          const pathTooltip =
                            inst.installedPaths.length > 0
                              ? `Device paths: ${inst.installedPaths.join(', ')}`
                              : inst.installedFilename
                                ? `Installed file: ${inst.installedFilename}`
                                : null;
                          const rowTooltip = [instUpdate.tooltip, pathTooltip]
                            .filter(Boolean)
                            .join(' · ');
                          return (
                            <div
                              key={inst.deviceId}
                              title={rowTooltip || undefined}
                              className="inline-flex items-center gap-1.5 tabular-nums flex-wrap"
                            >
                              <DeviceIconGlyph
                                iconKey={inst.iconKey}
                                className={`h-3.5 w-3.5 shrink-0 ${color.textClass}`}
                              />
                              <span className="font-medium text-crt-text">{inst.deviceName}</span>
                              {inst.isArchived && (
                                <span className="text-crt-muted">(Archived)</span>
                              )}
                              <span aria-hidden="true" className="text-crt-muted">
                                ·
                              </span>
                              <span className="text-crt-text/80">{formatDateTime(inst.installedAt)}</span>
                              <span aria-hidden="true" className="text-crt-muted">
                                ·
                              </span>
                              {instUpdate.hasUpdate && instUpdate.summaryLabel ? (
                                <span className="inline-flex items-center gap-1 text-crt-amber font-medium">
                                  <ArrowUpCircle className="h-3 w-3 shrink-0" />
                                  <span>{instUpdate.summaryLabel}</span>
                                </span>
                              ) : (
                                <span className="text-crt-phosphor/85">Up to date</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : item.installedAt ? (
                      <span className="inline-flex items-center gap-1.5 text-crt-phosphor tabular-nums">
                        <HardDrive className="h-3 w-3 shrink-0" />
                        <span>
                          Installed
                          {item.installedDeviceLabel ? ` · ${item.installedDeviceLabel}` : ''}
                          {' · '}
                          {formatDateTime(item.installedAt)}
                        </span>
                      </span>
                    ) : (
                      <span className="text-crt-muted">Not installed</span>
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Collections Membership Strip */}
          {onAddItemToCollection && onRemoveItemFromCollection && onCreateCollection && (
            <div className="border border-crt-border bg-crt-bg/70 rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-crt-muted mr-1 shrink-0">
                  <Layers className="h-3.5 w-3.5 text-crt-phosphor/80" />
                  Collections
                </span>
                {collections
                  .filter((c) => (item.collectionIds || []).includes(c.id))
                  .map((col) => (
                    <span
                      key={col.id}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono border border-crt-phosphor/45 bg-crt-phosphor/10 text-crt-phosphor rounded"
                    >
                      <span className="max-w-[160px] truncate">{col.name}</span>
                      <button
                        type="button"
                        onClick={() => void onRemoveItemFromCollection(col.id, item.id)}
                        aria-label={`Remove from ${col.name}`}
                        title={`Remove from ${col.name}`}
                        className="text-crt-phosphor/80 hover:text-crt-crimson transition-colors cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                {collections.filter((c) => (item.collectionIds || []).includes(c.id)).length === 0 && (
                  <span className="text-[11px] font-mono text-crt-muted/75">None assigned</span>
                )}
              </div>
              <CollectionPickerPopover
                mode="single"
                collections={collections}
                assignedCollectionIds={item.collectionIds || []}
                align="right"
                direction="down"
                triggerLabel="Add to Collection"
                triggerClassName="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border border-crt-border bg-crt-surface hover:border-crt-phosphor hover:text-crt-phosphor text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                onAddToCollection={(cid) => onAddItemToCollection(cid, item.id)}
                onRemoveFromCollection={(cid) => onRemoveItemFromCollection(cid, item.id)}
                onCreateCollection={onCreateCollection}
              />
            </div>
          )}

          {/* Included Downloads List */}
          {(() => {
            const downloadHints = item.metadata?.downloadHints ?? [];
            const displayFilesCount = item.files.length > 0 ? item.filesCount : downloadHints.length;
            const downloadedFilesCount = item.files.filter(
              (f) => f.status === 'downloaded' || f.status === 'skipped',
            ).length;
            const hasInspectableArchive = item.files.some(
              (f) =>
                (f.status === 'downloaded' || f.status === 'skipped') &&
                isBrowsableArchiveName(f.filename),
            );
            const showRowDownloadButton = shouldShowPerFileDownloadButton(downloadedFilesCount);
            return (
          <section className="crt-panel-living space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-crt-text flex items-center gap-2">
                <FileArchive className="h-4 w-4 text-crt-phosphor crt-section-icon" />
                Included Downloads ({displayFilesCount})
              </h3>
              <span className="font-mono text-[11px] text-crt-muted">
                {hasInspectableArchive
                  ? 'Click an archive to inspect its contents'
                  : 'Individual mirrored ROMs & patches'}
              </span>
            </div>

            {item.files.length === 0 ? (
              downloadHints.length > 0 ? (
                <div className="border border-crt-border bg-crt-bg rounded-md divide-y divide-crt-border">
                  {downloadHints.map((hint, hintIdx) => (
                    <div
                      key={`${hint.filename}-${hintIdx}`}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-medium text-crt-text break-words">
                          {hint.filename}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-crt-muted tabular-nums">
                          <span>{hint.fileSize ? `~${hint.fileSize}` : 'Size pending'}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-crt-phosphor/80">
                            <Cloud className="h-3 w-3" />
                            available
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : isHydratingDetails ? (
                <div
                  aria-label="Loading release archive list"
                  className="border border-crt-border bg-crt-bg rounded-md divide-y divide-crt-border"
                >
                  {[0, 1].map((rowIdx) => (
                    <div
                      key={rowIdx}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className={`crt-skeleton-bar h-3.5 ${rowIdx === 0 ? 'w-64' : 'w-48'} max-w-full`} />
                        <div className="crt-skeleton-bar h-2.5 w-36" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="border border-crt-border bg-crt-bg rounded-md p-4 text-xs font-mono text-crt-muted">
                  No downloadable archive files indexed for this release yet.
                </div>
              )
            ) : (
              <div className="border border-crt-border bg-crt-bg rounded-md divide-y divide-crt-border">
                {item.files.map((file) => {
                  const canDownload = file.status === 'downloaded' || file.status === 'skipped';
                  const canInspectArchive = canDownload && isBrowsableArchiveName(file.filename);
                  const isBrowsingThis = browsingFileId === file.id;
                  const isArchiveOpenForThis = archiveBrowse?.fileId === file.id;
                  const isRetryingThis = retryingKey === `file-${file.id}`;
                  const rowDownloadKey = `file-${file.id}`;
                  const isRowDownloadStarted = downloadStartedKey === rowDownloadKey;
                  const showSecondaryFilename =
                    file.displayLabel && file.displayLabel.trim() !== file.filename.trim();
                  const fileTransfer = resolveFileTransferProgress(
                    file,
                    item.id,
                    activeTransfer,
                    activeTransfers,
                  );

                  return (
                    <div
                      key={file.id}
                      className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors ${
                        isArchiveOpenForThis ? 'bg-crt-phosphor/6' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        {canInspectArchive ? (
                          <button
                            type="button"
                            disabled={isBrowsingThis}
                            aria-expanded={isArchiveOpenForThis}
                            onClick={() => void handleBrowseArchive(file.id)}
                            title={
                              isArchiveOpenForThis
                                ? `Hide contents of ${file.filename}`
                                : `Click to inspect files inside ${file.filename} without unpacking`
                            }
                            className={`group/archive text-left inline-flex items-start gap-2 max-w-full cursor-pointer disabled:opacity-60 transition-colors ${
                              isArchiveOpenForThis
                                ? 'text-crt-phosphor'
                                : 'text-crt-text hover:text-crt-phosphor'
                            }`}
                          >
                            {isBrowsingThis ? (
                              <RefreshCw className="h-3.5 w-3.5 mt-0.5 shrink-0 text-crt-phosphor animate-spin" />
                            ) : (
                              <FolderOpen
                                className={`h-3.5 w-3.5 mt-0.5 shrink-0 transition-colors ${
                                  isArchiveOpenForThis
                                    ? 'text-crt-phosphor'
                                    : 'text-crt-muted group-hover/archive:text-crt-phosphor'
                                }`}
                              />
                            )}
                            <span className="min-w-0 flex flex-col gap-0.5">
                              <span className="text-xs font-medium break-words group-hover/archive:underline underline-offset-2">
                                {file.displayLabel || file.filename}
                              </span>
                              {showSecondaryFilename && (
                                <span className="font-mono text-[11px] text-crt-muted/80 group-hover/archive:text-crt-phosphor/80 truncate">
                                  {file.filename}
                                </span>
                              )}
                            </span>
                          </button>
                        ) : (
                          <>
                            <div className="text-xs font-medium text-crt-text break-words">
                              {file.displayLabel || file.filename}
                            </div>
                            {showSecondaryFilename && (
                              <div className="font-mono text-[11px] text-crt-muted/80 truncate">
                                {file.filename}
                              </div>
                            )}
                          </>
                        )}
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-crt-muted tabular-nums">
                          <span className="text-crt-phosphor/90">{file.fileRole}</span>
                          <span>·</span>
                          <span>
                            {fileTransfer.active
                              ? fileTransfer.totalBytes
                                ? formatBytes(fileTransfer.totalBytes)
                                : file.fileSizeBytes > 0
                                  ? formatBytes(file.fileSizeBytes)
                                  : fileTransfer.bytesReceived > 0
                                    ? formatBytes(fileTransfer.bytesReceived)
                                    : 'Size pending'
                              : file.fileSizeBytes > 0
                                ? `${file.status === 'available' ? '~' : ''}${formatBytes(file.fileSizeBytes)}`
                                : 'Size pending'}
                          </span>
                          <span>·</span>
                          <span
                            className={`inline-flex items-center gap-1 ${
                              file.status === 'downloaded' ||
                              (fileTransfer.active && fileTransfer.mode !== 'preparing')
                                ? 'text-crt-phosphor'
                                : file.status === 'available'
                                  ? 'text-crt-phosphor/80'
                                  : file.status === 'skipped'
                                    ? 'text-crt-muted'
                                    : file.status === 'failed'
                                      ? 'text-crt-crimson'
                                      : 'text-crt-amber'
                            }`}
                          >
                            {file.status === 'downloaded' && <CheckCircle2 className="h-3 w-3" />}
                            {file.status === 'available' && !fileTransfer.active && <Cloud className="h-3 w-3" />}
                            {file.status === 'skipped' && <SkipForward className="h-3 w-3" />}
                            {file.status === 'failed' && <XCircle className="h-3 w-3" />}
                            {fileTransfer.active && <Download className="h-3 w-3" />}
                            {file.status}
                          </span>
                        </div>
                        {fileTransfer.active && (
                          <div className="pt-1 max-w-md space-y-1">
                            <div
                              role="progressbar"
                              aria-label={`Download progress for ${file.filename}`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={fileTransfer.percent ?? undefined}
                              className="h-1.5 w-full bg-crt-surface border border-crt-border rounded-sm overflow-hidden"
                            >
                              {fileTransfer.mode === 'determinate' ? (
                                <div
                                  className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-200"
                                  style={{ width: `${fileTransfer.percent}%` }}
                                />
                              ) : (
                                <div
                                  className={`h-full crt-progress-indeterminate ${
                                    fileTransfer.mode === 'preparing' ? 'bg-crt-amber' : 'bg-crt-phosphor'
                                  }`}
                                />
                              )}
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-crt-muted">
                              <span className="truncate">{fileTransfer.bytesLabel}</span>
                              <span className="whitespace-nowrap shrink-0">
                                {fileTransfer.speedLabel && <span>{fileTransfer.speedLabel}</span>}
                                {fileTransfer.speedLabel && fileTransfer.percent !== null && (
                                  <span aria-hidden="true"> · </span>
                                )}
                                {fileTransfer.percent !== null && (
                                  <span className="text-crt-phosphor font-semibold">
                                    {fileTransfer.percent}%
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                        )}
                        {file.errorMessage && (
                          <div className="font-mono text-[11px] text-crt-crimson break-words">
                            {file.errorMessage}
                          </div>
                        )}
                      </div>

                      {(canDownload && showRowDownloadButton) ||
                      (canInspectArchive && !fileTransfer.active) ||
                      file.status === 'failed' ||
                      fileTransfer.active ? (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {canInspectArchive && !fileTransfer.active && (
                            <button
                              type="button"
                              disabled={isBrowsingThis}
                              aria-expanded={isArchiveOpenForThis}
                              onClick={() => void handleBrowseArchive(file.id)}
                              title={
                                isArchiveOpenForThis
                                  ? `Close archive explorer for ${file.filename}`
                                  : `Inspect files inside ${file.filename}`
                              }
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer ${
                                isArchiveOpenForThis
                                  ? 'border-crt-phosphor bg-crt-phosphor/15 text-crt-phosphor'
                                  : 'border-crt-border text-crt-muted hover:border-crt-phosphor hover:text-crt-phosphor'
                              }`}
                            >
                              {isBrowsingThis ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <FolderOpen className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {isBrowsingThis
                                  ? 'Reading...'
                                  : isArchiveOpenForThis
                                    ? 'Hide Contents'
                                    : 'Inspect'}
                              </span>
                            </button>
                          )}
                          {canDownload && showRowDownloadButton ? (
                            <button
                              type="button"
                              disabled={inspectingFileId === file.id}
                              onClick={() => void handleDownloadRom(file.id, rowDownloadKey)}
                              title="Download extracted, cleanly renamed ROM from this archive"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-border hover:border-crt-phosphor text-crt-text hover:text-crt-phosphor rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                            >
                              {inspectingFileId === file.id ? (
                                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                              ) : isRowDownloadStarted ? (
                                <Check className="h-3.5 w-3.5 text-crt-phosphor" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              {inspectingFileId === file.id
                                ? 'Preparing...'
                                : isRowDownloadStarted
                                  ? 'Started'
                                  : 'Download ROM'}
                            </button>
                          ) : file.status === 'failed' ? (
                            <button
                              type="button"
                              disabled={retryingKey !== null || retryingItem || !liveRetryAvailability.allowed}
                              title={
                                liveRetryAvailability.blockedReason
                                  ? liveRetryAvailability.blockedReason
                                  : liveRetryAvailability.willAppendToActiveRun
                                    ? `Queue retry into active ${liveRetryAvailability.activeRunLabel}`
                                    : 'Re-fetch download link and retry this file'
                              }
                              onClick={() => void handleRetry(file.id, false)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-phosphor/60 text-crt-phosphor hover:bg-crt-phosphor/10 rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <RotateCcw className={`h-3.5 w-3.5 ${isRetryingThis || retryingItem ? 'animate-spin' : ''}`} />
                              {isRetryingThis || retryingItem ? 'Retrying...' : 'Retry'}
                            </button>
                          ) : fileTransfer.active ? (
                            <span
                              className={`font-mono text-xs font-medium tabular-nums px-2 ${
                                fileTransfer.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                              }`}
                            >
                              {fileTransfer.percent !== null
                                ? `${fileTransfer.percent}%`
                                : fileTransfer.speedLabel || 'preparing'}
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            <div ref={archivePanelRef} className="space-y-3">
              {archiveBrowseError && (
                <div className="border border-crt-crimson/50 bg-crt-crimson/10 rounded-md px-4 py-3 text-xs font-mono text-crt-crimson">
                  {archiveBrowseError}
                </div>
              )}

              {archiveBrowse && (
                <ArchiveExplorer
                  mode="drawer"
                  listing={archiveBrowse.listing}
                  subpath={archiveBrowseSubpath}
                  onSubpathChange={setArchiveBrowseSubpath}
                  buildEntryDownloadUrl={(entryPath) =>
                    `/api/items/${item.id}/archive/entry?fileId=${encodeURIComponent(
                      String(archiveBrowse.fileId),
                    )}&entry=${encodeURIComponent(entryPath)}`
                  }
                  buildEntryPreviewUrl={(entryPath) =>
                    `/api/items/${item.id}/archive/preview?fileId=${encodeURIComponent(
                      String(archiveBrowse.fileId),
                    )}&entry=${encodeURIComponent(entryPath)}`
                  }
                  onClose={() => {
                    setArchiveBrowse(null);
                    setArchiveBrowseSubpath('');
                  }}
                />
              )}
            </div>
          </section>
            );
          })()}

          {/* Screenshots Gallery */}
          {(screenshotCount > 0 || isHydratingDetails) && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-crt-text flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-crt-phosphor" />
                  Screenshots{screenshotCount > 0 ? ` (${screenshotCount})` : ''}
                </h3>
                <span className="font-mono text-[11px] text-crt-muted inline-flex items-center gap-1.5">
                  {isHydratingDetails && screenshotCount === 0 ? (
                    <>
                      <RefreshCw className="h-3 w-3 animate-spin text-crt-phosphor" />
                      <span className="text-crt-phosphor">Discovering screenshots...</span>
                    </>
                  ) : upgradingAssets ? (
                    <>
                      <RefreshCw className="h-3 w-3 animate-spin text-crt-phosphor" />
                      <span className="text-crt-phosphor">Upgrading to full-res...</span>
                    </>
                  ) : screenshotCount > 0 && loadedScreenshots.size + failedScreenshots.size < screenshotCount ? (
                    <>
                      <RefreshCw className="h-3 w-3 animate-spin text-crt-phosphor" />
                      <span className="text-crt-phosphor">Lazy-loading screenshots...</span>
                    </>
                  ) : isFullResVerified ? (
                    'Full-res stored locally · Click to zoom'
                  ) : item.status === 'available' ? (
                    'Cached locally · Click to zoom'
                  ) : (
                    'Stored locally · Click for full-res'
                  )}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {screenshotCount === 0 && isHydratingDetails
                  ? Array.from({ length: 4 }, (_, idx) => (
                      <div
                        key={`shot-skeleton-${idx}`}
                        aria-label={`Loading screenshot placeholder ${idx + 1}`}
                        className="aspect-video border border-crt-border rounded crt-skeleton flex flex-col items-center justify-center gap-1"
                      >
                        <ImageIcon className="h-5 w-5 text-crt-border-strong" />
                        <span className="font-mono text-[10px] text-crt-muted/65 tabular-nums">
                          #{String(idx + 1).padStart(2, '0')}
                        </span>
                      </div>
                    ))
                  : Array.from({ length: screenshotCount }, (_, idx) => {
                      const useLazy = idx >= localScreenshotCount || item.status === 'available';
                      const src = `/api/items/${item.id}/asset?kind=screenshot&index=${idx}${
                        useLazy ? '&lazy=1' : ''
                      }${assetVersion}`;
                      return (
                        <LazyScreenshotTile
                          key={`${item.id}-shot-${idx}`}
                          title={item.title}
                          index={idx}
                          src={src}
                          failed={failedScreenshots.has(idx)}
                          onLoaded={handleScreenshotLoaded}
                          onError={handleScreenshotError}
                          onClick={openScreenshotLightbox}
                        />
                      );
                    })}
              </div>
            </section>
          )}

          {/* Description & Release Notes */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-crt-text">
                Release Notes &amp; Description
              </h3>
              {isHydratingDetails && !item.metadata?.descriptionHtml && !item.metadata?.descriptionText && (
                <span className="font-mono text-[10px] text-crt-phosphor/85 inline-flex items-center gap-1">
                  <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                  Fetching notes
                </span>
              )}
            </div>
            <div className="border border-crt-border bg-crt-bg rounded-md p-4">
              {item.metadata?.descriptionHtml ? (
                <div
                  className="text-xs leading-relaxed text-crt-text/95 space-y-2 [&_a]:text-crt-phosphor [&_a]:underline [&_a:hover]:brightness-110 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1 [&_p]:mb-2 [&_p:last-child]:mb-0 [&_h2]:font-display [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:text-crt-text [&_h2]:mt-3 [&_h2]:mb-1 [&_h3]:font-display [&_h3]:text-xs [&_h3]:font-semibold [&_h3]:text-crt-text [&_h3]:mt-2.5 [&_h3]:mb-1 [&_strong]:text-crt-text [&_code]:font-mono [&_code]:text-[11px] [&_code]:bg-crt-surface [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_pre]:font-mono [&_pre]:text-[11px] [&_pre]:bg-crt-surface [&_pre]:p-3 [&_pre]:rounded [&_pre]:overflow-x-auto [&_hr]:border-crt-border [&_hr]:my-3"
                  dangerouslySetInnerHTML={{ __html: item.metadata.descriptionHtml }}
                />
              ) : item.metadata?.descriptionText ? (
                <p className="text-xs leading-relaxed text-crt-text/90 whitespace-pre-wrap">
                  {item.metadata.descriptionText}
                </p>
              ) : isHydratingDetails ? (
                <div aria-label="Loading release description" className="space-y-2.5">
                  <div className="crt-skeleton-bar h-3 w-full" />
                  <div className="crt-skeleton-bar h-3 w-11/12" />
                  <div className="crt-skeleton-bar h-3 w-4/5" />
                  <div className="crt-skeleton-bar h-3 w-5/6" />
                  <div className="crt-skeleton-bar h-3 w-2/3" />
                </div>
              ) : (
                <p className="text-xs text-crt-muted">
                  {item.metadata?.detailHydrated
                    ? 'No release description listed on RetroGameTalk.'
                    : 'No description available locally yet. Use More → Fetch Metadata to mirror release notes from RetroGameTalk.'}
                </p>
              )}
            </div>
          </section>
          </div>
        </div>

        {/* Docked Inline ROM Variant Picker / Patch-Only Notice / Error Strip */}
        {(inspectError || romOutcomePanel) && (
          <div className="px-6 py-3 border-t border-crt-border bg-crt-surface/95 shrink-0 space-y-2.5">
            {inspectError && (
              <div className="flex items-start justify-between gap-3 text-xs font-mono text-crt-crimson">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="break-words">{inspectError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectError(null)}
                  aria-label="Dismiss error"
                  className="p-0.5 text-crt-muted hover:text-crt-text rounded cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {romOutcomePanel?.kind === 'variant_picker' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="text-xs font-semibold text-crt-text">
                      Choose ROM Variant
                    </span>
                    <span className="font-mono text-[11px] text-crt-muted tabular-nums">
                      {romOutcomePanel.targets.length} playable · {romOutcomePanel.archiveFormat.toUpperCase()}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRomOutcomePanel(null)}
                    aria-label="Close variant picker"
                    className="p-1 text-crt-muted hover:text-crt-text rounded cursor-pointer shrink-0"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="max-h-48 overflow-y-auto border border-crt-border bg-crt-bg rounded divide-y divide-crt-border">
                  {romOutcomePanel.targets.map((target) => {
                    const outName =
                      target.kind === 'disc_set'
                        ? target.suggestedArchiveName
                        : target.suggestedFilename;
                    const isStarted = downloadStartedKey === `target-${target.id}`;
                    return (
                      <div
                        key={target.id}
                        className="px-3 py-2 flex items-center justify-between gap-3 hover:bg-crt-surface/60 transition-colors"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="font-mono text-xs text-crt-text truncate" title={outName}>
                            {outName}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-crt-muted tabular-nums">
                            <span>{formatBytes(target.sizeBytes)}</span>
                            {target.detectedVersion && (
                              <>
                                <span>·</span>
                                <span className="text-crt-phosphor">{target.detectedVersion}</span>
                              </>
                            )}
                            {target.kind === 'disc_set' && (
                              <>
                                <span>·</span>
                                <span>Clean Zip</span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadVariant(romOutcomePanel.fileId, target)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {isStarted ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          {isStarted ? 'Started' : 'Download'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {romOutcomePanel?.kind === 'patch_only_fallback' && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-xs font-medium text-crt-amber">
                    {romOutcomePanel.patchOnly
                      ? 'Patch files only — no standalone ROM found in this archive.'
                      : 'No playable ROM files were detected inside this archive.'}
                  </div>
                  <div className="font-mono text-[11px] text-crt-muted truncate">
                    {romOutcomePanel.sourceFilename}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={`/api/items/${item.id}/download?fileId=${romOutcomePanel.fileId}`}
                    download={romOutcomePanel.sourceFilename}
                    onClick={() => setRomOutcomePanel(null)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Raw Archive
                  </a>
                  {isBrowsableArchiveName(romOutcomePanel.sourceFilename) && (
                    <button
                      type="button"
                      disabled={browsingFileId === romOutcomePanel.fileId}
                      onClick={() => void handleBrowseArchive(romOutcomePanel.fileId)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-crt-border hover:border-crt-phosphor text-crt-text hover:text-crt-phosphor rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Inspect Archive
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRomOutcomePanel(null)}
                    aria-label="Dismiss notice"
                    className="p-1 text-crt-muted hover:text-crt-text rounded cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Live Device Install Progress & Outcome Strip (anchored right above the sticky footer) */}
        {deviceInstallState &&
          (deviceInstallState.isActive ||
            (deviceInstallState.isFinished &&
              deviceInstallState.jobId !== dismissedInstallJobId)) && (
            <div
              role="region"
              aria-label="Storage device installation progress"
              className={`px-6 py-3 border-t bg-crt-surface/95 space-y-2 shrink-0 ${
                deviceInstallState.status === 'error'
                  ? 'border-crt-crimson/50'
                  : deviceInstallState.status === 'canceled'
                    ? 'border-crt-amber/50'
                    : 'border-crt-phosphor/40'
              }`}
            >
              {deviceInstallState.isActive ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Loader2 className="h-3.5 w-3.5 text-crt-phosphor animate-spin shrink-0" />
                      <HardDrive className="h-3.5 w-3.5 text-crt-phosphor shrink-0" />
                      <span className="font-medium text-crt-text whitespace-nowrap shrink-0">
                        {deviceInstallState.stageLabel}
                      </span>
                      {deviceInstallState.destinationPath && (
                        <span
                          title={deviceInstallState.destinationPath}
                          className="text-crt-muted truncate min-w-0"
                        >
                          · {deviceInstallState.destinationPath}
                        </span>
                      )}
                      {deviceInstallState.fileSequenceLabel && (
                        <span className="text-crt-muted whitespace-nowrap shrink-0 tabular-nums">
                          · {deviceInstallState.fileSequenceLabel}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                      {deviceInstallState.bytesLabel && (
                        <span className="text-crt-muted whitespace-nowrap">
                          {deviceInstallState.bytesLabel}
                        </span>
                      )}
                      {deviceInstallState.speedLabel && (
                        <span className="text-crt-muted whitespace-nowrap">
                          {deviceInstallState.speedLabel}
                        </span>
                      )}
                      {deviceInstallState.percent !== null && (
                        <span className="text-crt-phosphor font-semibold whitespace-nowrap">
                          {deviceInstallState.percent}%
                        </span>
                      )}
                      {deviceInstallState.isBatchJob && onViewDeviceInstallQueue && (
                        <button
                          type="button"
                          onClick={onViewDeviceInstallQueue}
                          className="px-2 py-0.5 text-[11px] font-medium border border-crt-border bg-crt-bg hover:border-crt-phosphor text-crt-text hover:text-crt-phosphor rounded transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Queue
                        </button>
                      )}
                      {onCancelDeviceInstall && (
                        <button
                          type="button"
                          disabled={deviceInstallState.stage === 'canceling'}
                          onClick={onCancelDeviceInstall}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-crt-crimson/60 bg-crt-crimson/10 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          <Square className="h-2.5 w-2.5 fill-current shrink-0" />
                          {deviceInstallState.stage === 'canceling' ? 'Stopping…' : 'Cancel'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    role="progressbar"
                    aria-label={`Device install progress for ${item.title}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={deviceInstallState.percent ?? undefined}
                    className="h-1.5 w-full bg-crt-bg border border-crt-border rounded-sm overflow-hidden"
                  >
                    {deviceInstallState.mode === 'determinate' &&
                    deviceInstallState.percent !== null ? (
                      <div
                        className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-150"
                        style={{ width: `${deviceInstallState.percent}%` }}
                      />
                    ) : (
                      <div
                        className={`h-full crt-progress-indeterminate ${
                          deviceInstallState.mode === 'preparing'
                            ? 'bg-crt-amber'
                            : 'bg-crt-phosphor'
                        }`}
                      />
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-3 text-xs font-mono">
                  <div className="flex items-center gap-2 min-w-0">
                    {deviceInstallState.status === 'completed' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-crt-phosphor shrink-0" />
                    ) : deviceInstallState.status === 'canceled' ? (
                      <AlertCircle className="h-3.5 w-3.5 text-crt-amber shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-crt-crimson shrink-0" />
                    )}
                    <span
                      className={`font-medium whitespace-nowrap shrink-0 ${
                        deviceInstallState.status === 'completed'
                          ? 'text-crt-phosphor'
                          : deviceInstallState.status === 'canceled'
                            ? 'text-crt-amber'
                            : 'text-crt-crimson'
                      }`}
                    >
                      {deviceInstallState.stageLabel}
                    </span>
                    {deviceInstallState.outcomeSummary && (
                      <span
                        title={deviceInstallState.outcomeSummary}
                        className="text-crt-muted truncate min-w-0"
                      >
                        · {deviceInstallState.outcomeSummary}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedInstallJobId(deviceInstallState.jobId);
                      onDismissDeviceInstall?.();
                    }}
                    aria-label="Dismiss install status"
                    className="p-1 text-crt-muted hover:text-crt-text rounded shrink-0 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

        {/* Unified Sticky Footer */}
        {(() => {
          const activeDeviceInstall = findItemInstallForDevice(
            item,
            mountedDeviceId,
            mountedDeviceName,
          );
          const isInstalledOnActiveDevice = Boolean(mountedDeviceName && activeDeviceInstall);
          const updateInfo = mountedDeviceName
            ? activeDeviceInstall
              ? classifyMultiDeviceUpdateState(item, { deviceId: activeDeviceInstall.deviceId })
              : classifyMultiDeviceUpdateState(item, { deviceId: mountedDeviceId || '__unmatched__' })
            : classifyMultiDeviceUpdateState(item);
          const updateComparison = formatInstalledUpdateComparison(updateInfo);
          const canInstallToDevice = Boolean(onUpgradeOnDevice || onExpressInstallToDevice || onExportToSdCard);
          const isActivelyDownloading =
            itemTransfer.active ||
            item.status === 'downloading' ||
            item.files.some((f) => f.status === 'downloading');
          const isQueuedForDownload =
            item.status === 'queued' || item.files.some((f) => f.status === 'queued');
          const canCancelDownload = isActivelyDownloading || isQueuedForDownload;
          const cancelDownloadButtonLabel = isActivelyDownloading
            ? 'Cancel Download'
            : 'Remove from Queue';
          const footerPlan = resolveGameDetailFooterPlan({
            hasDownloadedFile: Boolean(primaryDownloadFile),
            canQueueRelease,
            canCancelDownload,
            status: item.status,
            hasFailedFiles,
            mountedDeviceName,
            canInstallToDevice,
            installedAt: mountedDeviceName ? (activeDeviceInstall?.installedAt ?? null) : item.installedAt,
            installedDeviceLabel: mountedDeviceName
              ? (activeDeviceInstall?.deviceName ?? null)
              : item.installedDeviceLabel,
            isUpdateReadyLocal: updateInfo.readyToUpgradeLocal,
          });
          const isPreparingPrimary = Boolean(
            primaryDownloadFile && inspectingFileId === primaryDownloadFile.id,
          );
          const isPrimaryDownloadStarted = downloadStartedKey === 'primary';
          const canBrowsePrimaryArchive = Boolean(
            primaryDownloadFile && isBrowsableArchiveName(primaryDownloadFile.filename),
          );
          const isThisItemInstalling = Boolean(isInstallingToDevice || deviceInstallState?.isActive);
          const isUninstalling = Boolean(uninstallingLocal || uninstallingFromDevice);
          const installingButtonLabel =
            deviceInstallState?.stage === 'queued'
              ? 'Queued…'
              : deviceInstallState?.stage === 'finalizing'
                ? 'Finalizing…'
                : deviceInstallState?.stage === 'canceling'
                  ? 'Stopping…'
                  : deviceInstallState?.percent !== null && deviceInstallState?.percent !== undefined
                    ? `${updateInfo.readyToUpgradeLocal ? 'Updating…' : 'Installing…'} ${deviceInstallState.percent}%`
                    : updateInfo.readyToUpgradeLocal
                      ? 'Updating…'
                      : 'Installing…';
          const handleOneClickDeviceInstall = () => {
            setMoreMenuOpen(false);
            setConfirmUninstall(false);
            setDismissedInstallJobId(null);
            if (updateInfo.readyToUpgradeLocal && onUpgradeOnDevice) {
              onUpgradeOnDevice(item.id);
            } else if (onExpressInstallToDevice) {
              onExpressInstallToDevice(item.id);
            } else if (onExportToSdCard) {
              onExportToSdCard(item.id);
            }
          };

          const installActionTooltip = formatQuickInstallTooltip({
            mountedDeviceName,
            isReinstall: footerPlan.isReinstallOnMountedDevice,
            isUpdateAvailable: updateInfo.readyToUpgradeLocal,
            isActive: isThisItemInstalling,
            isOtherBusy: isAnotherDeviceInstallBusy,
            canQueueMore: canQueueDeviceInstall && !isThisItemInstalling,
          });

          const uninstallPreviewPaths = activeDeviceInstall?.installedPaths || [];

          return (
            <>
              <EphemeralNotice
                message={!confirmUninstall ? uninstallMessage?.text ?? null : null}
                tone={lastUninstallToneRef.current}
                variant="strip"
                autoDismissMs={uninstallMessage?.kind === 'ok' ? 4500 : null}
                dismissStyle="icon"
                dismissAriaLabel="Dismiss uninstall status"
                onDismiss={() => setUninstallMessage(null)}
                className="shrink-0"
              />

              <EphemeralNotice
                message={evictMessage?.text ?? null}
                tone={lastEvictToneRef.current}
                variant="strip"
                autoDismissMs={evictMessage?.kind === 'ok' ? 4500 : null}
                dismissStyle="icon"
                dismissAriaLabel="Dismiss local cleanup status"
                onDismiss={() => setEvictMessage(null)}
                className="shrink-0"
              />

              <EphemeralNotice
                message={!confirmCancelDownload ? cancelDownloadMessage?.text ?? null : null}
                tone={lastCancelDownloadToneRef.current}
                variant="strip"
                autoDismissMs={cancelDownloadMessage?.kind === 'ok' ? 4500 : null}
                dismissStyle="icon"
                dismissAriaLabel="Dismiss download cancellation status"
                onDismiss={() => setCancelDownloadMessage(null)}
                className="shrink-0"
              />

              {confirmCancelDownload && canCancelDownload && (() => {
                const alreadyIgnored = item.syncOverride === 'ignore';
                const confirmCtaLabel = cancelingDownload
                  ? isActivelyDownloading
                    ? 'Canceling…'
                    : 'Removing…'
                  : cancelDownloadIgnoreInSync
                    ? isActivelyDownloading
                      ? 'Cancel & Ignore'
                      : 'Remove & Ignore'
                    : isActivelyDownloading
                      ? 'Cancel Download'
                      : 'Remove from Queue';
                return (
                  <div className="px-6 py-3 border-t border-crt-crimson/45 bg-crt-crimson/10 space-y-2.5 text-xs font-mono shrink-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <p className="font-semibold text-crt-text">
                          {isActivelyDownloading
                            ? 'Cancel active download?'
                            : 'Remove from download queue?'}
                        </p>
                        <p className="text-[11px] text-crt-muted leading-relaxed">
                          {isActivelyDownloading
                            ? 'Stops this transfer immediately and discards incomplete partial files. Catalog metadata stays intact.'
                            : 'Removes this release from the download queue and resets its status. Catalog metadata stays intact.'}
                        </p>
                        {!alreadyIgnored && (
                          <label className="inline-flex items-center gap-2 pt-0.5 text-[11px] text-crt-text/90 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={cancelDownloadIgnoreInSync}
                              disabled={cancelingDownload}
                              onChange={(e) => setCancelDownloadIgnoreInSync(e.target.checked)}
                              className="h-3.5 w-3.5 accent-crt-crimson cursor-pointer"
                            />
                            <span>Also ignore in future Auto-Syncs (skip automatic re-downloads)</span>
                          </label>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={cancelingDownload}
                          onClick={() => void handleConfirmCancelDownload()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-crt-crimson text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          {cancelingDownload ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          {confirmCtaLabel}
                        </button>
                        <button
                          type="button"
                          disabled={cancelingDownload}
                          onClick={() => {
                            setConfirmCancelDownload(false);
                            setCancelDownloadIgnoreInSync(false);
                          }}
                          className="px-2.5 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors cursor-pointer"
                        >
                          {isActivelyDownloading ? 'Keep Downloading' : 'Keep Queued'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {confirmDelete && canCancelDownload && (
                <div className="px-6 py-2.5 border-t border-crt-crimson/45 bg-crt-crimson/10 flex items-center gap-2 text-[11px] font-mono text-crt-text shrink-0">
                  <AlertCircle className="h-3.5 w-3.5 text-crt-crimson shrink-0" />
                  <span>
                    This release is currently {isActivelyDownloading ? 'downloading' : 'queued'}. Confirming delete will immediately abort the transfer and remove partial files, mirrored archives, and this catalog entry.
                  </span>
                </div>
              )}

              <EphemeralNotice
                message={!confirmCancelDownload ? cancelDownloadMessage?.text ?? null : null}
                tone={lastCancelDownloadToneRef.current}
                variant="strip"
                autoDismissMs={cancelDownloadMessage?.kind === 'ok' ? 4500 : null}
                dismissStyle="icon"
                dismissAriaLabel="Dismiss download cancellation status"
                onDismiss={() => setCancelDownloadMessage(null)}
                className="shrink-0"
              />

              {confirmCancelDownload && canCancelDownload && (() => {
                const alreadyIgnored = item.syncOverride === 'ignore';
                const confirmCtaLabel = cancelingDownload
                  ? isActivelyDownloading
                    ? 'Canceling…'
                    : 'Removing…'
                  : cancelDownloadIgnoreInSync
                    ? isActivelyDownloading
                      ? 'Cancel & Ignore'
                      : 'Remove & Ignore'
                    : isActivelyDownloading
                      ? 'Cancel Download'
                      : 'Remove from Queue';
                return (
                  <div className="px-6 py-3 border-t border-crt-crimson/45 bg-crt-crimson/10 space-y-2.5 text-xs font-mono shrink-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <p className="font-semibold text-crt-text">
                          {isActivelyDownloading
                            ? 'Cancel active download?'
                            : 'Remove from download queue?'}
                        </p>
                        <p className="text-[11px] text-crt-muted leading-relaxed">
                          {isActivelyDownloading
                            ? 'Stops this transfer immediately and discards incomplete partial files. Catalog metadata stays intact.'
                            : 'Removes this release from the download queue and resets its status. Catalog metadata stays intact.'}
                        </p>
                        {!alreadyIgnored && (
                          <label className="inline-flex items-center gap-2 pt-0.5 text-[11px] text-crt-text/90 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={cancelDownloadIgnoreInSync}
                              disabled={cancelingDownload}
                              onChange={(e) => setCancelDownloadIgnoreInSync(e.target.checked)}
                              className="h-3.5 w-3.5 accent-crt-crimson cursor-pointer"
                            />
                            <span>Also ignore in future Auto-Syncs (skip automatic re-downloads)</span>
                          </label>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={cancelingDownload}
                          onClick={() => void handleConfirmCancelDownload()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-crt-crimson text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          {cancelingDownload ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" />
                          )}
                          {confirmCtaLabel}
                        </button>
                        <button
                          type="button"
                          disabled={cancelingDownload}
                          onClick={() => {
                            setConfirmCancelDownload(false);
                            setCancelDownloadIgnoreInSync(false);
                          }}
                          className="px-2.5 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors cursor-pointer"
                        >
                          {isActivelyDownloading ? 'Keep Downloading' : 'Keep Queued'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {confirmDelete && canCancelDownload && (
                <div className="px-6 py-2.5 border-t border-crt-crimson/45 bg-crt-crimson/10 flex items-center gap-2 text-[11px] font-mono text-crt-text shrink-0">
                  <AlertCircle className="h-3.5 w-3.5 text-crt-crimson shrink-0" />
                  <span>
                    This release is currently {isActivelyDownloading ? 'downloading' : 'queued'}. Confirming delete will immediately abort the transfer and remove partial files, mirrored archives, and this catalog entry.
                  </span>
                </div>
              )}

              {confirmEvict && (() => {
                const downloadedFilesBytes = item.files
                  .filter((f) => f.status === 'downloaded' || f.status === 'skipped')
                  .reduce((sum, f) => sum + Math.max(0, Number(f.fileSizeBytes || 0)), 0);
                const reclaimBytes =
                  downloadedFilesBytes > 0
                    ? downloadedFilesBytes
                    : item.status === 'downloaded' || item.status === 'skipped' || item.status === 'partial'
                      ? Math.max(0, Number(item.fileSizeBytes || 0))
                      : 0;
                const alreadyIgnored = item.syncOverride === 'ignore';
                return (
                  <div className="px-6 py-3 border-t border-crt-amber/45 bg-crt-amber/10 space-y-2.5 text-xs font-mono shrink-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <p className="font-semibold text-crt-text">
                          Remove local mirror files{reclaimBytes > 0 ? ` (Free ${formatBytes(reclaimBytes)})` : ''}?
                        </p>
                        <p className="text-[11px] text-crt-muted leading-relaxed">
                          Catalog metadata and device install history will be preserved; you can re-download anytime.
                        </p>
                        {!alreadyIgnored && (
                          <label className="inline-flex items-center gap-2 pt-0.5 text-[11px] text-crt-text/90 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={evictIgnoreInSync}
                              disabled={evictingLocal}
                              onChange={(e) => setEvictIgnoreInSync(e.target.checked)}
                              className="h-3.5 w-3.5 accent-crt-amber cursor-pointer"
                            />
                            <span>Also ignore in future Auto-Syncs (skip automatic re-downloads)</span>
                          </label>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={evictingLocal}
                          onClick={() => void handleConfirmEvictLocalFiles()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-crt-amber text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                        >
                          {evictingLocal ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <HardDrive className="h-3.5 w-3.5" />
                          )}
                          {evictingLocal
                            ? 'Freeing Space…'
                            : reclaimBytes > 0
                              ? `Free ${formatBytes(reclaimBytes)}`
                              : 'Confirm Free Space'}
                        </button>
                        <button
                          type="button"
                          disabled={evictingLocal}
                          onClick={() => {
                            setConfirmEvict(false);
                            setEvictIgnoreInSync(false);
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

              {confirmUninstall && mountedDeviceName && isInstalledOnActiveDevice && (
                <div className="px-6 py-3 border-t border-crt-crimson/45 bg-crt-crimson/10 space-y-2 text-xs font-mono shrink-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <p className="font-semibold text-crt-text">
                        Remove from {mountedDeviceName}?
                      </p>
                      <p className="text-[11px] text-crt-muted">
                        {uninstallPreviewPaths.length > 0
                          ? `Will delete from device: ${uninstallPreviewPaths.join(', ')}`
                          : `Will remove matching ROM file for "${activeDeviceInstall?.installedFilename || item.title}" from ${mountedDeviceName}.`}
                        {' '}Local RGT Sync mirror is untouched.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isUninstalling}
                        onClick={() => void handleConfirmUninstallFromDevice()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-crt-crimson text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                      >
                        {isUninstalling ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        {isUninstalling ? 'Removing…' : 'Remove from Device'}
                      </button>
                      <button
                        type="button"
                        disabled={isUninstalling}
                        onClick={() => setConfirmUninstall(false)}
                        className="px-2.5 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {updateInfo.hasUpdate && !isThisItemInstalling && (
                <div className="px-6 py-2 border-t border-crt-amber/35 bg-crt-amber/8 flex flex-wrap items-center justify-between gap-2 text-xs font-mono shrink-0">
                  <div className="flex items-center gap-2 min-w-0 text-crt-amber">
                    <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-semibold shrink-0">{updateInfo.summaryLabel}</span>
                    {updateComparison && (
                      <span className="text-crt-text/85 truncate">{updateComparison}</span>
                    )}
                  </div>
                  {updateInfo.needsLocalDownload && onQueueDownload && (
                    <button
                      type="button"
                      disabled={queueingDownload || !canSync}
                      title={
                        !canSync
                          ? 'Verify login in System Settings before downloading'
                          : 'Download the latest release files from RetroGameTalk'
                      }
                      onClick={() => void handleQueueReleaseDownload()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-crt-amber text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <Download className="h-3 w-3 shrink-0" />
                      {queueingDownload ? 'Queueing...' : 'Download Update'}
                    </button>
                  )}
                </div>
              )}
              <footer className="px-6 py-3.5 border-t border-crt-border bg-crt-bg flex items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                {footerPlan.primaryAction === 'install_mounted' && primaryDownloadFile && (
                  <>
                    <button
                      type="button"
                      disabled={isThisItemInstalling || isAnotherDeviceInstallBusy}
                      onClick={handleOneClickDeviceInstall}
                      title={installActionTooltip}
                      className={`crt-cta-beam inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer tabular-nums ${
                        footerPlan.isUpdateOnMountedDevice
                          ? 'bg-crt-amber text-crt-bg'
                          : 'bg-crt-phosphor text-crt-bg'
                      }`}
                    >
                      {isThisItemInstalling ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : footerPlan.isUpdateOnMountedDevice ? (
                        <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <HardDrive className="h-3.5 w-3.5 shrink-0" />
                      )}
                      {isThisItemInstalling ? installingButtonLabel : footerPlan.installButtonLabel}
                    </button>
                    <button
                      type="button"
                      disabled={isPreparingPrimary}
                      onClick={() => void handleDownloadRom(primaryDownloadFile.id, 'primary')}
                      title={`Download extracted ROM (${primaryDownloadFile.filename})`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-crt-border bg-crt-surface hover:bg-crt-elevated hover:border-crt-phosphor text-crt-text hover:text-crt-phosphor rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                    >
                      {isPreparingPrimary ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : isPrimaryDownloadStarted ? (
                        <Check className="h-3.5 w-3.5 text-crt-phosphor shrink-0" />
                      ) : (
                        <Download className="h-3.5 w-3.5 shrink-0" />
                      )}
                      {isPreparingPrimary
                        ? 'Preparing...'
                        : isPrimaryDownloadStarted
                          ? 'Download Started'
                          : 'Download ROM'}
                    </button>
                  </>
                )}

                {footerPlan.primaryAction === 'download_rom' && primaryDownloadFile && (
                  <>
                    <button
                      type="button"
                      disabled={isPreparingPrimary}
                      onClick={() => void handleDownloadRom(primaryDownloadFile.id, 'primary')}
                      title={`Download extracted ROM (${primaryDownloadFile.filename})`}
                      className="crt-cta-beam inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                    >
                      {isPreparingPrimary ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : isPrimaryDownloadStarted ? (
                        <Check className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Download className="h-3.5 w-3.5 shrink-0" />
                      )}
                      {isPreparingPrimary
                        ? 'Preparing...'
                        : isPrimaryDownloadStarted
                          ? 'Download Started'
                          : 'Download ROM'}
                    </button>
                    {footerPlan.secondaryAction === 'install_unmounted' &&
                      (onUpgradeOnDevice || onExpressInstallToDevice || onExportToSdCard) && (
                        <button
                          type="button"
                          disabled={isThisItemInstalling || isAnotherDeviceInstallBusy}
                          onClick={handleOneClickDeviceInstall}
                          title={installActionTooltip}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border rounded transition-colors whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer tabular-nums ${
                            updateInfo.readyToUpgradeLocal
                              ? 'border-crt-amber/70 bg-crt-amber/12 text-crt-amber hover:bg-crt-amber/20'
                              : 'border-crt-border bg-crt-surface hover:bg-crt-elevated hover:border-crt-phosphor text-crt-text hover:text-crt-phosphor'
                          }`}
                        >
                          {isThisItemInstalling ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                          ) : updateInfo.readyToUpgradeLocal ? (
                            <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <HardDrive className="h-3.5 w-3.5 shrink-0" />
                          )}
                          {isThisItemInstalling ? installingButtonLabel : footerPlan.installButtonLabel}
                        </button>
                      )}
                  </>
                )}

                {footerPlan.primaryAction === 'retry_failed' && (
                  <button
                    type="button"
                    disabled={retryingKey !== null || retryingItem || !liveRetryAvailability.allowed}
                    title={
                      liveRetryAvailability.blockedReason
                        ? liveRetryAvailability.blockedReason
                        : liveRetryAvailability.willAppendToActiveRun
                          ? `Queue retry into active ${liveRetryAvailability.activeRunLabel}`
                          : 'Re-fetch download links and retry failed files'
                    }
                    onClick={() => void handleRetry(undefined, false)}
                    className="crt-cta-beam inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <RotateCcw
                      className={`h-3.5 w-3.5 shrink-0 ${retryingKey === 'release' || retryingItem ? 'animate-spin' : ''}`}
                    />
                    {retryingKey === 'release' || retryingItem ? 'Retrying...' : 'Retry Download'}
                  </button>
                )}

                {footerPlan.primaryAction === 'queue_release' && (
                  <button
                    type="button"
                    disabled={queueingDownload || !canSync}
                    title={
                      !canSync
                        ? 'Verify login in System Settings before downloading'
                        : item.status === 'queued'
                          ? 'Resume downloading this paused queued release'
                          : 'Queue this release and mirror its files to local storage'
                    }
                    onClick={() => void handleQueueReleaseDownload()}
                    className="crt-cta-beam inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 shrink-0" />
                    {queueingDownload
                      ? 'Queueing...'
                      : item.status === 'queued'
                        ? 'Resume Download'
                        : 'Download Release'}
                  </button>
                )}

                {footerPlan.primaryAction === 'cancel_download' && (
                  <button
                    type="button"
                    disabled={cancelingDownload}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmDelete(false);
                      setConfirmEvict(false);
                      setConfirmUninstall(false);
                      setConfirmCancelDownload(true);
                    }}
                    title={
                      isActivelyDownloading
                        ? 'Stop this active download immediately and discard partial files'
                        : 'Remove this release from the download queue'
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold border border-crt-crimson/60 bg-crt-crimson/12 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    {cancelingDownload ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {cancelingDownload
                      ? isActivelyDownloading
                        ? 'Canceling…'
                        : 'Removing…'
                      : cancelDownloadButtonLabel}
                  </button>
                )}

                {footerPlan.secondaryAction === 'cancel_download' && (
                  <button
                    type="button"
                    disabled={cancelingDownload}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmDelete(false);
                      setConfirmEvict(false);
                      setConfirmUninstall(false);
                      setConfirmCancelDownload(true);
                    }}
                    title={
                      isActivelyDownloading
                        ? 'Stop this active download immediately and discard partial files'
                        : 'Remove this release from the download queue'
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-crt-crimson/55 bg-crt-crimson/10 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    {cancelingDownload ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {cancelDownloadButtonLabel}
                  </button>
                )}

                {footerPlan.primaryAction === 'cancel_download' && (
                  <button
                    type="button"
                    disabled={cancelingDownload}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmDelete(false);
                      setConfirmEvict(false);
                      setConfirmUninstall(false);
                      setConfirmCancelDownload(true);
                    }}
                    title={
                      isActivelyDownloading
                        ? 'Stop this active download immediately and discard partial files'
                        : 'Remove this release from the download queue'
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold border border-crt-crimson/60 bg-crt-crimson/12 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    {cancelingDownload ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {cancelingDownload
                      ? isActivelyDownloading
                        ? 'Canceling…'
                        : 'Removing…'
                      : cancelDownloadButtonLabel}
                  </button>
                )}

                {footerPlan.secondaryAction === 'cancel_download' && (
                  <button
                    type="button"
                    disabled={cancelingDownload}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setConfirmDelete(false);
                      setConfirmEvict(false);
                      setConfirmUninstall(false);
                      setConfirmCancelDownload(true);
                    }}
                    title={
                      isActivelyDownloading
                        ? 'Stop this active download immediately and discard partial files'
                        : 'Remove this release from the download queue'
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-crt-crimson/55 bg-crt-crimson/10 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                  >
                    {cancelingDownload ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {cancelDownloadButtonLabel}
                  </button>
                )}

                {footerPlan.primaryAction === 'status_only' && (
                  <span
                    title={
                      item.status === 'queued' || item.status === 'downloading'
                        ? 'Release is currently queued or downloading'
                        : 'No mirrored ROM archive is currently available on disk'
                    }
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-crt-elevated text-crt-muted border border-crt-border rounded opacity-60 cursor-not-allowed whitespace-nowrap"
                  >
                    <FileArchive className="h-3.5 w-3.5 shrink-0" />
                    {item.status === 'queued'
                      ? 'Queued'
                      : item.status === 'downloading'
                        ? 'Downloading...'
                        : 'ROM Unavailable'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {confirmDelete ? (
                  <>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDelete()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-crt-crimson text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deleting ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="px-3 py-2 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <div ref={moreMenuContainerRef} className="relative">
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={moreMenuOpen}
                      aria-label="More release actions"
                      onClick={() => setMoreMenuOpen((open) => !open)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded transition-colors whitespace-nowrap cursor-pointer ${
                        moreMenuOpen
                          ? 'border-crt-phosphor bg-crt-elevated text-crt-phosphor'
                          : 'border-crt-border bg-crt-surface hover:bg-crt-elevated hover:border-crt-border-strong text-crt-muted hover:text-crt-text'
                      }`}
                    >
                      <MoreHorizontal className="h-4 w-4 shrink-0" />
                      <span>More</span>
                    </button>

                    {moreMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Release actions"
                        className="absolute right-0 bottom-full mb-2 w-60 z-30 border border-crt-border-strong bg-crt-surface rounded-md shadow-2xl py-1.5 text-xs"
                      >
                        {primaryDownloadFile && (
                          <div className="py-0.5">
                            {footerPlan.showReviewDeviceInstallInMore && onExportToSdCard && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMoreMenuOpen(false);
                                  onExportToSdCard(item.id);
                                }}
                                title={INSTALL_OPTIONS_SINGLE_TOOLTIP}
                                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-text hover:bg-crt-elevated hover:text-crt-phosphor transition-colors cursor-pointer"
                              >
                                <SlidersHorizontal className="h-3.5 w-3.5 text-crt-muted shrink-0" />
                                <span className="truncate">Install Options…</span>
                              </button>
                            )}
                            {canBrowsePrimaryArchive && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={browsingFileId === primaryDownloadFile.id}
                                onClick={() => void handleBrowseArchive(primaryDownloadFile.id)}
                                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-text hover:bg-crt-elevated hover:text-crt-phosphor transition-colors disabled:opacity-50 cursor-pointer"
                              >
                                <FolderOpen className="h-3.5 w-3.5 text-crt-muted shrink-0" />
                                <span className="truncate">
                                  {browsingFileId === primaryDownloadFile.id
                                    ? 'Opening Archive...'
                                    : archiveBrowse?.fileId === primaryDownloadFile.id
                                      ? 'Hide Archive Contents'
                                      : 'Inspect Archive'}
                                </span>
                              </button>
                            )}
                            <a
                              role="menuitem"
                              href={`/api/items/${item.id}/download?fileId=${primaryDownloadFile.id}`}
                              download={primaryDownloadFile.filename}
                              onClick={() => setMoreMenuOpen(false)}
                              className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-text hover:bg-crt-elevated hover:text-crt-phosphor transition-colors"
                            >
                              <FileArchive className="h-3.5 w-3.5 text-crt-muted shrink-0" />
                              <span className="truncate">Download Raw Archive</span>
                            </a>
                          </div>
                        )}

                        {primaryDownloadFile && <div className="my-1 border-t border-crt-border" />}

                        <div className="py-0.5">
                          <button
                            type="button"
                            role="menuitem"
                            disabled={fetchingMeta}
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void handleFetchMetadata();
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-text hover:bg-crt-elevated hover:text-crt-phosphor transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 text-crt-muted shrink-0 ${fetchingMeta ? 'animate-spin' : ''}`}
                            />
                            <span className="truncate">
                              {fetchingMeta
                                ? 'Refreshing Metadata...'
                                : item.hasMetadata
                                  ? 'Refresh Metadata'
                                  : 'Fetch Metadata'}
                            </span>
                          </button>

                          {mountedDeviceName && isInstalledOnActiveDevice && onUninstallFromDevice && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={isUninstalling || isThisItemInstalling}
                              onClick={() => {
                                setMoreMenuOpen(false);
                                setConfirmDelete(false);
                                setConfirmUninstall(true);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-crimson hover:bg-crt-crimson/10 transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">Uninstall from {mountedDeviceName}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            role="menuitem"
                            disabled={togglingInstalled}
                            onClick={() => {
                              setMoreMenuOpen(false);
                              void handleToggleInstalled(
                                mountedDeviceName ? !isInstalledOnActiveDevice : !item.installedAt,
                              );
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-text hover:bg-crt-elevated hover:text-crt-phosphor transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <HardDrive className="h-3.5 w-3.5 text-crt-muted shrink-0" />
                            <span className="truncate">
                              {togglingInstalled
                                ? 'Updating Flag...'
                                : mountedDeviceName
                                  ? isInstalledOnActiveDevice
                                    ? `Clear Flag on ${mountedDeviceName}`
                                    : `Mark Installed on ${mountedDeviceName}`
                                  : item.installedAt
                                    ? 'Clear Installed Flag'
                                    : 'Mark as Installed'}
                            </span>
                          </button>

                          {footerPlan.showRetryInMore && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={retryingKey !== null || retryingItem || !liveRetryAvailability.allowed}
                              title={
                                liveRetryAvailability.blockedReason
                                  ? liveRetryAvailability.blockedReason
                                  : liveRetryAvailability.willAppendToActiveRun
                                    ? `Queue retry into active ${liveRetryAvailability.activeRunLabel}`
                                    : 'Retry failed or missing files for this release'
                              }
                              onClick={() => {
                                setMoreMenuOpen(false);
                                void handleRetry(undefined, false);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-text hover:bg-crt-elevated hover:text-crt-phosphor transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <RotateCcw
                                className={`h-3.5 w-3.5 text-crt-muted shrink-0 ${retryingKey === 'release' || retryingItem ? 'animate-spin' : ''}`}
                              />
                              <span className="truncate">
                                {retryingKey === 'release' || retryingItem
                                  ? 'Retrying Failed...'
                                  : 'Retry Failed Files'}
                              </span>
                            </button>
                          )}

                          {hasFailedFiles && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={retryingKey !== null || retryingItem || !dryRunRetryAvailability.allowed}
                              title={
                                dryRunRetryAvailability.blockedReason
                                  ? dryRunRetryAvailability.blockedReason
                                  : 'Verify fresh download links without downloading files'
                              }
                              onClick={() => {
                                setMoreMenuOpen(false);
                                void handleRetry(undefined, true);
                              }}
                              className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-amber hover:bg-crt-elevated transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <FlaskConical
                                className={`h-3.5 w-3.5 shrink-0 ${retryingKey === 'release-dry' ? 'animate-spin' : ''}`}
                              />
                              <span className="truncate">
                                {retryingKey === 'release-dry' ? 'Checking Links...' : 'Dry Run Retry'}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="my-1 border-t border-crt-border" />

                        <div className="py-1">
                          <div className="px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-crt-muted">
                            Sync Rule Override
                          </div>
                          {(
                            [
                              {
                                id: 'default' as const,
                                label: 'Default (Follow Sync Rules)',
                                icon: SlidersHorizontal,
                                tone: 'text-crt-text',
                              },
                              {
                                id: 'pin' as const,
                                label: 'Pin (Always Sync)',
                                icon: Pin,
                                tone: 'text-crt-phosphor',
                              },
                              {
                                id: 'ignore' as const,
                                label: 'Ignore (Skip in Auto-Sync)',
                                icon: Ban,
                                tone: 'text-crt-crimson',
                              },
                            ] as const
                          ).map((opt) => {
                            const Icon = opt.icon;
                            const active = (item.syncOverride || 'default') === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={active}
                                disabled={updatingSyncOverride}
                                onClick={() => void handleChangeSyncOverride(opt.id)}
                                className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-crt-elevated transition-colors disabled:opacity-50 cursor-pointer ${
                                  active ? `${opt.tone} font-medium` : 'text-crt-text'
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? opt.tone : 'text-crt-muted'}`} />
                                  <span className="truncate">{opt.label}</span>
                                </span>
                                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>

                        <div className="my-1 border-t border-crt-border" />

                        {(() => {
                          const hasLocalFiles =
                            item.status === 'downloaded' ||
                            item.status === 'skipped' ||
                            item.status === 'partial' ||
                            item.files.some(
                              (f) => f.status === 'downloaded' || f.status === 'skipped',
                            );
                          const downloadedFilesBytes = item.files
                            .filter((f) => f.status === 'downloaded' || f.status === 'skipped')
                            .reduce((sum, f) => sum + Math.max(0, Number(f.fileSizeBytes || 0)), 0);
                          const reclaimBytes =
                            downloadedFilesBytes > 0
                              ? downloadedFilesBytes
                              : hasLocalFiles
                                ? Math.max(0, Number(item.fileSizeBytes || 0))
                                : 0;

                          return (
                            <div className="py-0.5">
                              {footerPlan.showCancelDownloadInMore && (
                                <>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    disabled={cancelingDownload}
                                    onClick={() => {
                                      setMoreMenuOpen(false);
                                      setConfirmDelete(false);
                                      setConfirmEvict(false);
                                      setConfirmUninstall(false);
                                      setConfirmCancelDownload(true);
                                    }}
                                    title={
                                      isActivelyDownloading
                                        ? 'Stop this active download, discard partial files, and optionally ignore in Auto-Sync'
                                        : 'Remove this release from the download queue and optionally ignore in Auto-Sync'
                                    }
                                    className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-crimson hover:bg-crt-crimson/10 transition-colors disabled:opacity-50 cursor-pointer"
                                  >
                                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">{cancelDownloadButtonLabel}</span>
                                  </button>
                                  <div
                                    role="separator"
                                    className="my-0.5 border-t border-crt-border/70"
                                  />
                                </>
                              )}
                              {hasLocalFiles && (
                                <>
                                  <button
                                    type="button"
                                    role="menuitem"
                                    disabled={evictingLocal || item.status === 'downloading'}
                                    onClick={() => {
                                      setMoreMenuOpen(false);
                                      setConfirmDelete(false);
                                      setConfirmCancelDownload(false);
                                      setConfirmUninstall(false);
                                      setConfirmEvict(true);
                                    }}
                                    title="Delete local mirrored archive files to reclaim disk space while keeping this Catalog entry, cover art, collections, and install history intact"
                                    className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-amber hover:bg-crt-amber/10 transition-colors disabled:opacity-50 cursor-pointer"
                                  >
                                    <HardDrive className="h-3.5 w-3.5 shrink-0" />
                                    <span className="truncate">
                                      {reclaimBytes > 0
                                        ? `Remove Local Files (Free ${formatBytes(reclaimBytes)})`
                                        : 'Remove Local Files'}
                                    </span>
                                  </button>
                                  <div
                                    role="separator"
                                    className="my-0.5 border-t border-crt-border/70"
                                  />
                                </>
                              )}
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMoreMenuOpen(false);
                                  setConfirmEvict(false);
                                  setConfirmCancelDownload(false);
                                  setConfirmUninstall(false);
                                  setConfirmDelete(true);
                                }}
                                title="Permanently delete both local archive files and this Catalog database entry"
                                className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-crt-crimson hover:bg-crt-crimson/10 transition-colors cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">Delete from Catalog &amp; Disk</span>
                              </button>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </footer>
            </>
          );
        })()}
        </div>
      </div>

      {/* Screenshot & Cover Lightbox Overlay (sibling above z-[60..62] CRT glass so zoomed art stays clean) */}
      {(() => {
        const displayLightbox = lightbox ?? renderedLightbox;
        const activeSlide = displayLightbox?.slides[displayLightbox.index] ?? null;
        if (!displayLightbox || !activeSlide || lightboxPhase === 'closed') return null;

        const isClosingLightbox = lightboxPhase === 'closing';
        const isCurrentPixelated =
          lightboxScaleMode === 'native'
            ? Boolean(lightboxDimensions && lightboxDimensions.width <= 640)
            : Boolean(isFullResVerified && lightboxDimensions && lightboxDimensions.width <= 512);

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Full-resolution artwork viewer: ${activeSlide.label}`}
            data-lightbox-state={lightboxPhase}
            className="crt-lightbox-clean crt-lightbox-backdrop fixed inset-0 z-[80] bg-black/92 backdrop-blur-[2px] flex flex-col items-center justify-center p-4 sm:p-8"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isClosingLightbox) {
                setLightbox(null);
              }
            }}
          >
            <div
              data-lightbox-state={lightboxPhase}
              className="crt-lightbox-chrome w-full max-w-6xl flex flex-wrap items-center justify-between gap-3 mb-3"
            >
              <div
                key={`lb-caption-${displayLightbox.index}-${lightboxSlideSeq}`}
                className={`min-w-0 flex items-center gap-3 ${
                  lightboxSlideDir !== 'none' ? 'crt-lightbox-caption-swap' : ''
                }`}
              >
                <span className="font-mono text-xs text-crt-text truncate">
                  {activeSlide.label}
                </span>
                {displayLightbox.slides.length > 1 && (
                  <span className="font-mono text-[11px] tabular-nums text-crt-muted shrink-0">
                    {displayLightbox.index + 1} / {displayLightbox.slides.length}
                  </span>
                )}
                {lightboxDimensions && (
                  <span className="font-mono text-[11px] tabular-nums text-crt-phosphor shrink-0">
                    {lightboxDimensions.width} × {lightboxDimensions.height} px
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isClosingLightbox}
                  onClick={() => {
                    setLightboxSlideDir('none');
                    setOutgoingLightboxSlide(null);
                    setLightboxScaleSeq((seq) => seq + 1);
                    setLightboxScaleMode((prev) => (prev === 'fit' ? 'native' : 'fit'));
                  }}
                  title={
                    lightboxScaleMode === 'fit'
                      ? 'Switch to 1:1 native pixel size'
                      : 'Fit image to viewport'
                  }
                  className="crt-lightbox-control-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 font-mono text-xs border border-crt-border bg-crt-surface hover:bg-crt-elevated hover:border-crt-border-strong text-crt-text rounded cursor-pointer"
                >
                  {lightboxScaleMode === 'fit' ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5 text-crt-phosphor" />
                      1:1 Pixel
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5 text-crt-phosphor" />
                      Fit Screen
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={isClosingLightbox}
                  onClick={() => setLightbox(null)}
                  aria-label="Close image lightbox"
                  className="crt-lightbox-control-btn p-2 border border-crt-border bg-crt-surface hover:bg-crt-elevated hover:border-crt-border-strong text-crt-text rounded cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div
              data-lightbox-state={lightboxPhase}
              className="crt-lightbox-stage relative flex-1 w-full max-w-6xl flex items-center justify-center min-h-0"
            >
              {displayLightbox.slides.length > 1 && (
                <button
                  type="button"
                  disabled={isClosingLightbox}
                  aria-label="Previous image"
                  onClick={() => stepLightboxSlide('prev')}
                  className="crt-lightbox-control-btn absolute left-2 z-20 p-2.5 border border-crt-border bg-crt-surface/90 hover:bg-crt-elevated hover:border-crt-phosphor/60 text-crt-text hover:text-crt-phosphor rounded cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              )}

              {(lightboxLoading || upgradingAssets) && !lightboxDimensions && !outgoingLightboxSlide && (
                <div className="absolute inset-0 z-10 flex items-center justify-center pointer-events-none">
                  <div className="inline-flex items-center gap-2 px-3.5 py-2 border border-crt-border bg-crt-surface/95 rounded font-mono text-xs text-crt-phosphor shadow-lg">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    {!isFullResVerified
                      ? 'Fetching full-resolution screenshot...'
                      : 'Loading full-resolution image...'}
                  </div>
                </div>
              )}

              {/* Outgoing ghost slide for smooth directional Prev/Next crossfade */}
              {outgoingLightboxSlide && lightboxScaleMode === 'fit' && (
                <div
                  key={`lb-out-${outgoingLightboxSlide.seq}`}
                  aria-hidden="true"
                  data-slide-dir={outgoingLightboxSlide.direction}
                  className="crt-lightbox-slide-out pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <img
                    src={outgoingLightboxSlide.src}
                    alt=""
                    className={`w-full h-full max-h-[82vh] object-contain rounded border border-crt-border bg-crt-bg ${
                      outgoingLightboxSlide.pixelated ? '[image-rendering:pixelated]' : ''
                    }`}
                  />
                </div>
              )}

              <div
                key={`lb-slide-${activeSlide.src}-${lightboxSlideSeq}-${lightboxScaleSeq}`}
                data-slide-dir={lightboxSlideDir}
                className={`${
                  lightboxSlideDir !== 'none' ? 'crt-lightbox-slide-in' : ''
                } ${
                  lightboxScaleSeq > 0 && lightboxSlideDir === 'none'
                    ? 'crt-lightbox-scale-settle'
                    : ''
                } ${
                  lightboxScaleMode === 'native'
                    ? 'max-h-[82vh] max-w-full overflow-auto rounded border border-crt-border bg-crt-bg p-1 flex items-center justify-center'
                    : 'w-full h-full max-h-[82vh] flex items-center justify-center'
                }`}
              >
                <img
                  ref={lightboxImgRef}
                  src={activeSlide.src}
                  alt={activeSlide.label}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    setLightboxLoading(false);
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setLightboxDimensions({
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                      });
                    }
                  }}
                  onError={() => setLightboxLoading(false)}
                  className={
                    lightboxScaleMode === 'native'
                      ? `max-w-none block ${isCurrentPixelated ? '[image-rendering:pixelated]' : ''}`
                      : `w-full h-full max-h-[82vh] object-contain rounded border border-crt-border bg-crt-bg ${
                          isCurrentPixelated ? '[image-rendering:pixelated]' : ''
                        }`
                  }
                />
              </div>

              {displayLightbox.slides.length > 1 && (
                <button
                  type="button"
                  disabled={isClosingLightbox}
                  aria-label="Next image"
                  onClick={() => stepLightboxSlide('next')}
                  className="crt-lightbox-control-btn absolute right-2 z-20 p-2.5 border border-crt-border bg-crt-surface/90 hover:bg-crt-elevated hover:border-crt-phosphor/60 text-crt-text hover:text-crt-phosphor rounded cursor-pointer"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </>
  );
}
