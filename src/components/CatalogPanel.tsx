import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  ArrowUpDown,
  ArrowUpToLine,
  Ban,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  EyeOff,
  FileArchive,
  Gamepad2,
  HardDrive,
  Layers,
  LayoutGrid,
  List,
  ListChecks,
  Loader2,
  Pause,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { EphemeralFloatingToast, EphemeralNotice } from './EphemeralNotice';
import { readJsonSafely } from '../utils/http';
import { evaluateRetryAvailability } from '../utils/retryActionState';
import type {
  BulkInstallKnownItemMeta,
  BulkStorageInstallerController,
} from '../hooks/useBulkStorageInstaller';
import {
  CATALOG_SORT_OPTIONS,
  DEFAULT_CATALOG_SORT,
  normalizeCatalogSort,
} from '../shared/catalogSort';
import {
  formatUserRating,
  normalizeCatalogRatingMode,
  normalizeMinRatingFilter,
  type CatalogRatingFilterMode,
} from '../shared/catalogRating';
import {
  GRANULAR_STATUS_VALUES,
  migrateLegacyCatalogDownloadPrefs,
  resolveReadyToQueuePreviewFilters,
  shouldClearReadyToQueueStatusAfterQueueAll,
  toggleCatalogDownloadedFilter,
} from '../shared/catalogDownloadFilter';
import {
  collectRemainingSelectedIdsForIgnore,
  deriveStatusMapFromIdsPayload,
  formatDownloadFilteredTooltip,
  formatInstallSelectedTooltip,
  formatQueueSelectedTooltip,
  isCatalogStatusInstallable,
  isCatalogStatusQueueable,
  summarizeCatalogSelection,
} from '../shared/catalogSelection';
import {
  formatAutoResumeDuration,
  formatInterruptionCauseLabel,
} from '../shared/queueAutoResume';
import type { SmartRomFilterContext } from '../shared/smartRomPicker';
import {
  classifySystemIndexFreshness,
  DEFAULT_INDEX_STALE_MS,
  formatSyncRuleScopeSummary,
  resolveTargetConsoleScope,
} from '../shared/syncRuleMatcher';
import { classifyMultiDeviceUpdateState } from '../shared/deviceInstallUpdates';
import {
  findItemInstallForDevice,
  formatInstalledDevicesBadge,
} from '../shared/deviceProfiles';
import { evaluateDiskSpaceGuardrail } from '../shared/diskGuardrails';
import type {
  ArchiveBrowseListing,
  CatalogDownloadedFilter,
  CatalogFacets,
  CatalogInstalledFilter,
  CatalogSortOption,
  EvictLocalFilesResult,
  FilterMatchMode,
  FsTreeNode,
  ItemStatus,
  OutdatedInstalledSummary,
  RepositoryItemRecord,
  ScraperConfigPublic,
  ServiceStatusSnapshot,
  SyncOverrideMode,
  UserCollectionRecord,
} from '../types';
import {
  buildHttpErrorReport,
  buildNetworkErrorReport,
  recordClientHttpTrace,
  type ErrorBannerReport,
} from '../utils/diagnosticsReport';
import { CollectionPickerPopover } from './CollectionPickerPopover';
import { LocalDiskTreePanel } from './LocalDiskTreePanel';
import {
  isItemInstalledOnMountedDevice,
  resolveItemDeviceInstallState,
} from '../utils/deviceInstallView';
import { formatBytes, formatDateTime } from '../utils/format';
import { reportAchievementEvent } from '../utils/achievementsClient';
import {
  matchSecretSearch,
  normalizeSecretQuery,
  type SecretSearchEffect,
} from '../utils/easterEggs';
import { isFileSystemAccessSupported } from '../utils/sdCardFs';
import {
  formatQuickInstallLabel,
  formatQuickInstallTooltip,
} from '../utils/storageActionCopy';
import { resolveItemTransferProgress } from '../utils/transferProgress';
import { CatalogDeviceScopeDropdown } from './CatalogDeviceScopeDropdown';
import { CatalogStatsPanel } from './CatalogStatsPanel';
import { GameDetailDrawer, type GameDetailNavigation } from './GameDetailDrawer';
import { MultiSelectFilterDropdown, type FilterDropdownOption } from './MultiSelectFilterDropdown';
import { QueueDownloadSplitButton } from './QueueDownloadSplitButton';
import { RatingFilterDropdown } from './RatingFilterDropdown';

interface CatalogPanelProps {
  config: ScraperConfigPublic;
  status: ServiceStatusSnapshot;
  installer: BulkStorageInstallerController;
  catalogRevision?: number;
  activeRetryItemId?: number | null;
  filterPreset?: {
    syncRulesOnly?: boolean;
    downloadedFilter?: CatalogDownloadedFilter;
    installedFilter?: CatalogInstalledFilter;
    statuses?: string[];
    deviceId?: string | 'any' | null;
    sort?: CatalogSortOption;
    nonce: number;
  } | null;
  onOpenDevicesDrawer?: () => void;
  onOpenQueueManager?: () => void;
  onRetryItem: (itemId: number, fileId?: number, options?: { dryRun?: boolean }) => Promise<void>;
  onQueueDownload?: (payload: {
    ids?: number[];
    filters?: Record<string, unknown>;
    syncRules?: boolean;
    priority?: boolean;
  }) => Promise<{
    queuedCount?: number;
    promotedCount?: number;
    skippedCount?: number;
    alreadyQueuedCount?: number;
    alreadyDownloadedCount?: number;
  } | void>;
  onResumeDownloadQueue?: () => Promise<{ queuedCount?: number; skippedCount?: number } | void>;
  onPauseQueueAutoResume?: () => Promise<void>;
  onClearDownloadQueue?: () => Promise<{ clearedCount?: number } | void>;
  onStartCatalogIndex?: (
    scope: 'filtered' | 'full',
    options?: { forceFull?: boolean },
  ) => Promise<void>;
  onStopCatalogIndex?: () => Promise<void>;
  onStartRatingsSync?: (scope?: 'filtered' | 'full') => Promise<void>;
  onStopRatingsSync?: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onEasterEggEffect?: (effect: SecretSearchEffect | 'clear_askew') => void;
  onReportError?: (report: ErrorBannerReport) => void;
}

interface LazyCoverImageProps {
  itemId: number;
  title: string;
  systemName: string;
  hasLocalCover: boolean;
  hasRemoteCover: boolean;
  assetVersion: string;
  failed: boolean;
  compact?: boolean;
  padBottom?: boolean;
  onError: () => void;
}

function LazyCoverImage({
  itemId,
  title,
  systemName,
  hasLocalCover,
  hasRemoteCover,
  assetVersion,
  failed,
  compact = false,
  padBottom = false,
  onError,
}: LazyCoverImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [shouldLoad, setShouldLoad] = useState(() => hasLocalCover);
  const [loaded, setLoaded] = useState(false);

  const canShowImage = (hasLocalCover || hasRemoteCover) && !failed;
  const src = hasLocalCover
    ? `/api/items/${itemId}/asset?kind=cover${assetVersion}`
    : `/api/items/${itemId}/asset?kind=cover&lazy=1${assetVersion}`;

  // Track previous identity/URL so `loaded` only resets when `src` changes on an
  // already-mounted instance, and detect browser-cached images synchronously via `img.complete`
  // before paint so remounts never leave cached artwork stuck at opacity 0.
  const prevIdentityRef = useRef(`${itemId}:${src}`);
  useLayoutEffect(() => {
    const nextIdentity = `${itemId}:${src}`;
    const identityChanged = prevIdentityRef.current !== nextIdentity;
    if (identityChanged) {
      prevIdentityRef.current = nextIdentity;
    }

    if (!canShowImage || !shouldLoad) {
      setLoaded(false);
      return;
    }

    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    } else if (identityChanged) {
      setLoaded(false);
    }
  }, [itemId, src, shouldLoad, canShowImage]);

  useEffect(() => {
    if (hasLocalCover) {
      setShouldLoad(true);
      return;
    }
    if (!hasRemoteCover || failed) {
      setShouldLoad(false);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }
    let active = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active) return;
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: '160px' },
    );
    observer.observe(el);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [hasLocalCover, hasRemoteCover, failed, itemId]);

  if (compact) {
    return (
      <div
        ref={containerRef}
        className="relative w-8 h-10 rounded border border-crt-border bg-crt-bg flex items-center justify-center overflow-hidden shrink-0"
      >
        <Gamepad2 className="h-3.5 w-3.5 text-crt-border-strong" />
        {canShowImage && shouldLoad && (
          <img
            ref={imgRef}
            src={src}
            alt={`${title} cover`}
            decoding="async"
            referrerPolicy="no-referrer"
            data-loaded={loaded ? 'true' : 'false'}
            onLoad={() => setLoaded(true)}
            onError={onError}
            className="crt-cover-lazy absolute inset-0 w-full h-full object-cover"
          />
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative w-full h-full">
      <div
        className={`w-full h-full flex flex-col items-center justify-center p-4 text-center space-y-2 ${
          padBottom ? 'pb-16' : ''
        }`}
      >
        <Gamepad2 className="h-8 w-8 text-crt-border-strong" />
        <span className="font-mono text-[11px] text-crt-muted">{systemName}</span>
      </div>
      {canShowImage && shouldLoad && (
        <img
          ref={imgRef}
          src={src}
          alt={`${title} cover art`}
          decoding="async"
          referrerPolicy="no-referrer"
          data-loaded={loaded ? 'true' : 'false'}
          onLoad={() => setLoaded(true)}
          onError={onError}
          className="crt-cover-lazy absolute inset-0 w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
        />
      )}
    </div>
  );
}

const CATALOG_VIEW_STORAGE_KEY = 'rgt_sync_catalog_view_v1';
const VALID_STATUS_VALUES = GRANULAR_STATUS_VALUES;
const VALID_VIEW_MODES = new Set(['catalog', 'stats', 'filesystem']);

const STATUS_LABELS: Record<string, string> = {
  ready_to_queue: 'Ready to Queue',
  needs_retry: 'Needs Attention',
  partial: 'Partial',
  failed: 'Failed',
  queued: 'Queued',
  downloading: 'Downloading',
};

interface CatalogViewPrefs {
  viewMode: 'catalog' | 'stats' | 'filesystem';
  catalogLayout: 'table' | 'grid';
  sort: CatalogSortOption;
  search: string;
  systems: string[];
  statuses: string[];
  downloadedFilter: CatalogDownloadedFilter;
  installedFilter: CatalogInstalledFilter;
  syncRulesOnly: boolean;
  favoriteOnly: boolean;
  collectionId: number | null;
  syncOverrideFilter: SyncOverrideMode | null;
  minRating: number | null;
  ratingMode: CatalogRatingFilterMode;
  tags: string[];
  tagsMode: FilterMatchMode;
  genres: string[];
  genresMode: FilterMatchMode;
  regions: string[];
  regionsMode: FilterMatchMode;
  languages: string[];
  languagesMode: FilterMatchMode;
  sources: string[];
  sourcesMode: FilterMatchMode;
  fsPath: string;
  fsSearch: string;
}

interface LegacyCatalogViewPrefs extends Partial<CatalogViewPrefs> {
  systemFilter?: string;
  statusFilter?: string;
  tagFilter?: string;
  genreFilter?: string;
  regionFilter?: string;
  languageFilter?: string;
}

const DEFAULT_CATALOG_VIEW_PREFS: CatalogViewPrefs = {
  viewMode: 'catalog',
  catalogLayout: 'table',
  sort: DEFAULT_CATALOG_SORT,
  search: '',
  systems: [],
  statuses: [],
  downloadedFilter: 'all',
  installedFilter: 'all',
  syncRulesOnly: false,
  favoriteOnly: false,
  collectionId: null,
  syncOverrideFilter: null,
  minRating: null,
  ratingMode: 'all',
  tags: [],
  tagsMode: 'any',
  genres: [],
  genresMode: 'any',
  regions: [],
  regionsMode: 'any',
  languages: [],
  languagesMode: 'any',
  sources: [],
  sourcesMode: 'any',
  fsPath: '',
  fsSearch: '',
};

function sanitizeStoredList(arr: unknown, legacySingle?: unknown): string[] {
  const rawList = Array.isArray(arr)
    ? arr
    : typeof legacySingle === 'string' && legacySingle && legacySingle !== 'all'
      ? [legacySingle]
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed === 'all' || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function sanitizeStoredStatuses(arr: unknown, legacySingle?: unknown): string[] {
  const raw = sanitizeStoredList(arr, legacySingle);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const st of raw) {
    const mapped = st === 'skipped' ? 'downloaded' : st;
    if (
      (!VALID_STATUS_VALUES.has(mapped) && mapped !== 'downloaded' && mapped !== 'available') ||
      seen.has(mapped)
    ) {
      continue;
    }
    seen.add(mapped);
    out.push(mapped);
  }
  return out;
}

function sanitizeStoredMatchMode(raw: unknown): FilterMatchMode {
  if (raw === 'all') return 'all';
  if (raw === 'exclude') return 'exclude';
  return 'any';
}

function effectiveMatchMode(values: readonly string[], mode: FilterMatchMode): FilterMatchMode {
  if (values.length === 0) return 'any';
  if (mode === 'exclude') return 'exclude';
  if (mode === 'all' && values.length > 1) return 'all';
  return 'any';
}

function sanitizeStoredInstalledFilter(raw: unknown): CatalogInstalledFilter {
  if (raw === 'only' || raw === 'exclude' || raw === 'outdated') return raw;
  return 'all';
}

function loadInitialCatalogViewPrefs(): CatalogViewPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_CATALOG_VIEW_PREFS };
    }
    const raw = window.localStorage.getItem(CATALOG_VIEW_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CATALOG_VIEW_PREFS };
    const parsed = JSON.parse(raw) as LegacyCatalogViewPrefs;
    const rawStatuses = sanitizeStoredStatuses(parsed.statuses, parsed.statusFilter);
    const { downloadedFilter, statuses } = migrateLegacyCatalogDownloadPrefs(
      rawStatuses,
      parsed.downloadedFilter,
    );
    return {
      viewMode:
        typeof parsed.viewMode === 'string' && VALID_VIEW_MODES.has(parsed.viewMode)
          ? (parsed.viewMode as CatalogViewPrefs['viewMode'])
          : 'catalog',
      catalogLayout: parsed.catalogLayout === 'grid' ? 'grid' : 'table',
      sort: normalizeCatalogSort(parsed.sort),
      search: typeof parsed.search === 'string' ? parsed.search : '',
      systems: sanitizeStoredList(parsed.systems, parsed.systemFilter),
      statuses,
      downloadedFilter,
      installedFilter: sanitizeStoredInstalledFilter(parsed.installedFilter),
      syncRulesOnly: Boolean(parsed.syncRulesOnly),
      favoriteOnly: Boolean(parsed.favoriteOnly),
      collectionId:
        typeof parsed.collectionId === 'number' &&
        Number.isInteger(parsed.collectionId) &&
        parsed.collectionId > 0
          ? parsed.collectionId
          : null,
      syncOverrideFilter:
        parsed.syncOverrideFilter === 'pin' || parsed.syncOverrideFilter === 'ignore'
          ? parsed.syncOverrideFilter
          : null,
      minRating: normalizeMinRatingFilter(parsed.minRating),
      ratingMode: normalizeCatalogRatingMode(parsed.ratingMode),
      tags: sanitizeStoredList(parsed.tags, parsed.tagFilter),
      tagsMode: sanitizeStoredMatchMode(parsed.tagsMode),
      genres: sanitizeStoredList(parsed.genres, parsed.genreFilter),
      genresMode: sanitizeStoredMatchMode(parsed.genresMode),
      regions: sanitizeStoredList(parsed.regions, parsed.regionFilter),
      regionsMode: sanitizeStoredMatchMode(parsed.regionsMode),
      languages: sanitizeStoredList(parsed.languages, parsed.languageFilter),
      languagesMode: sanitizeStoredMatchMode(parsed.languagesMode),
      sources: sanitizeStoredList(parsed.sources),
      sourcesMode: sanitizeStoredMatchMode(parsed.sourcesMode),
      fsPath: typeof parsed.fsPath === 'string' ? parsed.fsPath : '',
      fsSearch: typeof parsed.fsSearch === 'string' ? parsed.fsSearch : '',
    };
  } catch {
    return { ...DEFAULT_CATALOG_VIEW_PREFS };
  }
}

function buildCatalogQueryKey(
  prefs: Pick<
    CatalogViewPrefs,
    | 'viewMode'
    | 'sort'
    | 'search'
    | 'systems'
    | 'statuses'
    | 'downloadedFilter'
    | 'installedFilter'
    | 'syncRulesOnly'
    | 'favoriteOnly'
    | 'collectionId'
    | 'syncOverrideFilter'
    | 'minRating'
    | 'ratingMode'
    | 'tags'
    | 'tagsMode'
    | 'genres'
    | 'genresMode'
    | 'regions'
    | 'regionsMode'
    | 'languages'
    | 'languagesMode'
    | 'sources'
    | 'sourcesMode'
  > & { deviceId?: string | null },
): string {
  return JSON.stringify([
    prefs.viewMode,
    prefs.sort,
    prefs.search,
    prefs.systems,
    prefs.statuses,
    prefs.downloadedFilter,
    prefs.installedFilter,
    prefs.deviceId ?? null,
    prefs.syncRulesOnly,
    prefs.favoriteOnly,
    prefs.collectionId,
    prefs.syncOverrideFilter,
    prefs.minRating,
    prefs.ratingMode,
    prefs.tags,
    effectiveMatchMode(prefs.tags, prefs.tagsMode),
    prefs.genres,
    effectiveMatchMode(prefs.genres, prefs.genresMode),
    prefs.regions,
    effectiveMatchMode(prefs.regions, prefs.regionsMode),
    prefs.languages,
    effectiveMatchMode(prefs.languages, prefs.languagesMode),
    prefs.sources,
    effectiveMatchMode(prefs.sources, prefs.sourcesMode),
  ]);
}

let lastHandledFilterPresetNonce = 0;

let memoryCatalogViewPrefs: CatalogViewPrefs = loadInitialCatalogViewPrefs();
let memoryCatalogFacets: CatalogFacets = {
  tags: [],
  genres: [],
  regions: [],
  languages: [],
  sources: [],
};
let memoryCatalogSnapshot: {
  queryKey: string;
  items: RepositoryItemRecord[];
  totalItems: number;
} | null = null;
let memoryFsSnapshot: {
  fsPath: string;
  nodes: FsTreeNode[];
} | null = null;

export function CatalogPanel({
  config,
  status,
  installer,
  catalogRevision = 0,
  activeRetryItemId = null,
  filterPreset = null,
  onOpenDevicesDrawer,
  onOpenQueueManager,
  onRetryItem,
  onQueueDownload,
  onResumeDownloadQueue,
  onPauseQueueAutoResume,
  onClearDownloadQueue,
  onStartCatalogIndex,
  onStopCatalogIndex,
  onStartRatingsSync,
  onStopRatingsSync,
  onRefreshStatus,
  onEasterEggEffect,
  onReportError,
}: CatalogPanelProps) {
  const initialViewMode: CatalogViewPrefs['viewMode'] = memoryCatalogViewPrefs.viewMode;

  const initialMatchedCatalog =
    memoryCatalogSnapshot?.queryKey ===
    buildCatalogQueryKey({
      ...memoryCatalogViewPrefs,
      viewMode: initialViewMode,
    })
      ? memoryCatalogSnapshot
      : null;
  const initialMatchedFs =
    memoryFsSnapshot?.fsPath === memoryCatalogViewPrefs.fsPath ? memoryFsSnapshot : null;

  const [viewMode, setViewMode] = useState<CatalogViewPrefs['viewMode']>(initialViewMode);
  const [catalogLayout, setCatalogLayout] = useState<'table' | 'grid'>(() => memoryCatalogViewPrefs.catalogLayout);
  const [sort, setSort] = useState<CatalogSortOption>(() => memoryCatalogViewPrefs.sort);
  const [search, setSearch] = useState(() => memoryCatalogViewPrefs.search);
  const [pausingAutoResume, setPausingAutoResume] = useState(false);
  const [, setAutoResumeTick] = useState(0);
  const lastSecretQueryRef = useRef<string>('');
  const askewAppliedRef = useRef<boolean>(false);

  const isQueueAutoResumeScheduled =
    !status.activeRun &&
    status.totals.queuedItems > 0 &&
    status.queueAutoResume?.phase === 'scheduled';

  useEffect(() => {
    if (!isQueueAutoResumeScheduled) return;
    const id = window.setInterval(() => {
      setAutoResumeTick((t) => (t + 1) % 10000);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isQueueAutoResumeScheduled]);

  useEffect(() => {
    if (!onEasterEggEffect) return;
    const normalized = normalizeSecretQuery(search);
    const matched = matchSecretSearch(search, { submitted: false });

    if (matched === 'askew') {
      if (!askewAppliedRef.current) {
        askewAppliedRef.current = true;
        onEasterEggEffect('askew');
      }
      lastSecretQueryRef.current = normalized;
      return;
    }

    if (askewAppliedRef.current) {
      askewAppliedRef.current = false;
      onEasterEggEffect('clear_askew');
    }

    if (!matched) {
      lastSecretQueryRef.current = '';
      return;
    }

    if (lastSecretQueryRef.current !== normalized) {
      lastSecretQueryRef.current = normalized;
      onEasterEggEffect(matched);
    }
  }, [search, onEasterEggEffect]);

  useEffect(() => {
    return () => {
      if (askewAppliedRef.current && onEasterEggEffect) {
        askewAppliedRef.current = false;
        onEasterEggEffect('clear_askew');
      }
    };
  }, [onEasterEggEffect]);
  const [systems, setSystems] = useState<string[]>(() => memoryCatalogViewPrefs.systems);
  const [statuses, setStatuses] = useState<string[]>(() => memoryCatalogViewPrefs.statuses);
  const [downloadedFilter, setDownloadedFilter] = useState<CatalogDownloadedFilter>(
    () => memoryCatalogViewPrefs.downloadedFilter,
  );
  const [installedFilter, setInstalledFilter] = useState<CatalogInstalledFilter>(
    () => memoryCatalogViewPrefs.installedFilter,
  );
  const [syncRulesOnly, setSyncRulesOnly] = useState<boolean>(
    () => memoryCatalogViewPrefs.syncRulesOnly,
  );
  const [favoriteOnly, setFavoriteOnly] = useState<boolean>(
    () => memoryCatalogViewPrefs.favoriteOnly,
  );
  const [collectionId, setCollectionId] = useState<number | null>(
    () => memoryCatalogViewPrefs.collectionId,
  );
  const [syncOverrideFilter, setSyncOverrideFilter] = useState<SyncOverrideMode | null>(
    () => memoryCatalogViewPrefs.syncOverrideFilter,
  );
  const [minRating, setMinRating] = useState<number | null>(
    () => memoryCatalogViewPrefs.minRating,
  );
  const [ratingMode, setRatingMode] = useState<CatalogRatingFilterMode>(
    () => memoryCatalogViewPrefs.ratingMode,
  );
  const [ratingsSyncBusy, setRatingsSyncBusy] = useState(false);
  const [collections, setCollections] = useState<UserCollectionRecord[]>([]);
  const [creatingCollectionQuick, setCreatingCollectionQuick] = useState(false);
  const [newCollectionQuickName, setNewCollectionQuickName] = useState('');
  const [collectionQuickBusy, setCollectionQuickBusy] = useState(false);
  const [collectionQuickError, setCollectionQuickError] = useState<string | null>(null);
  const [renamingCollection, setRenamingCollection] = useState(false);
  const [renameCollectionValue, setRenameCollectionValue] = useState('');
  const [confirmDeleteCollection, setConfirmDeleteCollection] = useState(false);
  const [collectionActionBusy, setCollectionActionBusy] = useState(false);
  const [tags, setTags] = useState<string[]>(() => memoryCatalogViewPrefs.tags);
  const [tagsMode, setTagsMode] = useState<FilterMatchMode>(() => memoryCatalogViewPrefs.tagsMode);
  const [genres, setGenres] = useState<string[]>(() => memoryCatalogViewPrefs.genres);
  const [genresMode, setGenresMode] = useState<FilterMatchMode>(() => memoryCatalogViewPrefs.genresMode);
  const [regions, setRegions] = useState<string[]>(() => memoryCatalogViewPrefs.regions);
  const [regionsMode, setRegionsMode] = useState<FilterMatchMode>(() => memoryCatalogViewPrefs.regionsMode);
  const [languages, setLanguages] = useState<string[]>(() => memoryCatalogViewPrefs.languages);
  const [languagesMode, setLanguagesMode] = useState<FilterMatchMode>(() => memoryCatalogViewPrefs.languagesMode);
  const [sources, setSources] = useState<string[]>(() => memoryCatalogViewPrefs.sources);
  const [sourcesMode, setSourcesMode] = useState<FilterMatchMode>(() => memoryCatalogViewPrefs.sourcesMode);
  const [openFilterId, setOpenFilterId] = useState<string | null>(null);
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  useEffect(() => {
    if (!filterPreset || filterPreset.nonce === lastHandledFilterPresetNonce) return;
    lastHandledFilterPresetNonce = filterPreset.nonce;
    setViewMode('catalog');
    if (typeof filterPreset.syncRulesOnly === 'boolean') {
      setSyncRulesOnly(filterPreset.syncRulesOnly);
    }
    if (filterPreset.downloadedFilter) {
      setDownloadedFilter(filterPreset.downloadedFilter);
      if (filterPreset.downloadedFilter === 'only') {
        setStatuses([]);
      }
    }
    if (filterPreset.installedFilter) {
      setInstalledFilter(filterPreset.installedFilter);
      if (filterPreset.installedFilter === 'outdated') {
        setStatuses([]);
      }
    }
    if (Array.isArray(filterPreset.statuses)) {
      setStatuses(filterPreset.statuses);
    }
    if (filterPreset.deviceId !== undefined) {
      if (filterPreset.deviceId === null || filterPreset.deviceId === 'any') {
        setDeviceScopeSelection('any');
      } else {
        setDeviceScopeSelection(filterPreset.deviceId);
      }
    }
    if (filterPreset.sort) {
      setSort(normalizeCatalogSort(filterPreset.sort));
    }
  }, [filterPreset]);
  const [items, setItems] = useState<RepositoryItemRecord[]>(() => initialMatchedCatalog?.items ?? []);
  const [facets, setFacets] = useState<CatalogFacets>(() => memoryCatalogFacets);
  const [totalItems, setTotalItems] = useState(() => initialMatchedCatalog?.totalItems ?? 0);
  const [loading, setLoading] = useState(() => !initialMatchedCatalog);
  const [refreshing, setRefreshing] = useState(false);
  const hasItemsRef = useRef(items.length > 0);
  hasItemsRef.current = items.length > 0;
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [markingInstalled, setMarkingInstalled] = useState(false);
  const [selectingAllMatching, setSelectingAllMatching] = useState(false);
  const [failedCovers, setFailedCovers] = useState<Set<number>>(new Set());
  const [activeDetailItem, setActiveDetailItem] = useState<RepositoryItemRecord | null>(null);
  const [activeDetailIndex, setActiveDetailIndex] = useState<number | null>(null);
  const [navigatingDetail, setNavigatingDetail] = useState(false);

  const effectiveRetryingId =
    retryingId ??
    (status.activeRun?.triggerType === 'retry'
      ? (activeRetryItemId ?? status.activeTransfer?.itemId ?? null)
      : null);

  // Selection state for Indexed Catalog (supports both current-page and cross-page filtered selection)
  const [selectedCatalogIds, setSelectedCatalogIds] = useState<Set<number>>(new Set());
  const [selectedStatusById, setSelectedStatusById] = useState<Map<number, ItemStatus>>(() => {
    const map = new Map<number, ItemStatus>();
    for (const item of initialMatchedCatalog?.items ?? []) {
      map.set(item.id, item.status);
    }
    return map;
  });
  const [selectedInstalledOnMountedById, setSelectedInstalledOnMountedById] = useState<
    Map<number, boolean>
  >(() => new Map());
  const [incompleteRuleCoverageIds, setIncompleteRuleCoverageIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [confirmCatalogBulk, setConfirmCatalogBulk] = useState(false);
  const [confirmBulkEvict, setConfirmBulkEvict] = useState(false);
  const [bulkEvictIgnoreInSync, setBulkEvictIgnoreInSync] = useState(false);
  const [evictingLocalFiles, setEvictingLocalFiles] = useState(false);
  const [evictProgress, setEvictProgress] = useState<{ done: number; total: number } | null>(null);
  const [confirmBulkCancelQueue, setConfirmBulkCancelQueue] = useState(false);
  const [bulkCancelQueueIgnoreInSync, setBulkCancelQueueIgnoreInSync] = useState(false);
  const [bulkCancelingQueue, setBulkCancelingQueue] = useState(false);
  const [bulkPromotingQueue, setBulkPromotingQueue] = useState(false);
  const [bulkSyncOverrideOpen, setBulkSyncOverrideOpen] = useState(false);
  const [bulkSyncOverrideBusy, setBulkSyncOverrideBusy] = useState(false);
  const bulkSyncOverrideMenuRef = useRef<HTMLDivElement | null>(null);

  // On-demand download queueing & background indexer UI state
  const [queueingIds, setQueueingIds] = useState<Set<number>>(new Set());
  const [queueingBulk, setQueueingBulk] = useState(false);
  const [filteredDownloadConfirm, setFilteredDownloadConfirm] = useState<{
    open: boolean;
    loading: boolean;
    queueableIds: number[];
    alreadyDownloadedCount: number;
    alreadyQueuedCount: number;
    estimatedQueueBytes: number;
    error: string | null;
  }>({
    open: false,
    loading: false,
    queueableIds: [],
    alreadyDownloadedCount: 0,
    alreadyQueuedCount: 0,
    estimatedQueueBytes: 0,
    error: null,
  });
  const [previewingReadyToQueue, setPreviewingReadyToQueue] = useState(false);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const [indexerBusy, setIndexerBusy] = useState(false);

  const includePausedQueued = !(status.activeRun && status.activeRun.triggerType === 'download');
  const effectiveCatalogQueryFilters = useMemo(() => {
    if (previewingReadyToQueue && filteredDownloadConfirm.open) {
      return resolveReadyToQueuePreviewFilters(statuses, downloadedFilter, {
        includePausedQueued,
        syncRulesOnly,
      });
    }
    return { statuses, downloadedFilter };
  }, [
    previewingReadyToQueue,
    filteredDownloadConfirm.open,
    statuses,
    downloadedFilter,
    includePausedQueued,
    syncRulesOnly,
  ]);

  const { sdRootHandle, deviceProfiles, activeDeviceProfile, activeDeviceName } = installer;
  const effectiveMountedDeviceName = activeDeviceName || sdRootHandle?.name || null;
  // 'auto' tracks currently mounted device when connected (or 'any' when disconnected);
  // selecting any saved device ID persists offline inspection even when unplugged.
  const [deviceScopeSelection, setDeviceScopeSelection] = useState<'auto' | 'any' | string>('auto');
  const selectedDeviceId: string | 'any' = useMemo(() => {
    if (deviceScopeSelection === 'any') return 'any';
    if (deviceScopeSelection === 'auto') {
      return activeDeviceProfile?.id ?? 'any';
    }
    const stillExists = deviceProfiles.some((d) => d.id === deviceScopeSelection);
    if (stillExists) return deviceScopeSelection;
    return activeDeviceProfile?.id ?? 'any';
  }, [deviceScopeSelection, activeDeviceProfile?.id, deviceProfiles]);
  const effectiveDeviceId = selectedDeviceId === 'any' ? undefined : selectedDeviceId;
  const [confirmBulkUninstall, setConfirmBulkUninstall] = useState(false);
  const [bulkUninstallBusy, setBulkUninstallBusy] = useState(false);

  // Local Disk Tree state + search filter + selection + in-place archive browsing
  const [fsPath, setFsPath] = useState(() => memoryCatalogViewPrefs.fsPath);
  const [fsSearch, setFsSearch] = useState(() => memoryCatalogViewPrefs.fsSearch);
  const [fsNodes, setFsNodes] = useState<FsTreeNode[]>(() => initialMatchedFs?.nodes ?? []);
  const [fsLoading, setFsLoading] = useState(false);
  const [selectedFsPaths, setSelectedFsPaths] = useState<Set<string>>(new Set());
  const [confirmFsBulk, setConfirmFsBulk] = useState(false);
  const [fsArchivePath, setFsArchivePath] = useState<string | null>(null);
  const [fsArchiveListing, setFsArchiveListing] = useState<ArchiveBrowseListing | null>(null);
  const [fsArchiveSubpath, setFsArchiveSubpath] = useState('');
  const [fsArchiveLoading, setFsArchiveLoading] = useState(false);
  const [fsArchiveError, setFsArchiveError] = useState<string | null>(null);
  const fsArchiveReqSeqRef = useRef(0);

  const filterSelectionKey = useMemo(
    () =>
      JSON.stringify([
        search.trim(),
        systems,
        statuses,
        downloadedFilter,
        installedFilter,
        effectiveDeviceId ?? null,
        syncRulesOnly,
        favoriteOnly,
        collectionId,
        syncOverrideFilter,
        minRating,
        ratingMode,
        tags,
        effectiveMatchMode(tags, tagsMode),
        genres,
        effectiveMatchMode(genres, genresMode),
        regions,
        effectiveMatchMode(regions, regionsMode),
        languages,
        effectiveMatchMode(languages, languagesMode),
        sources,
        effectiveMatchMode(sources, sourcesMode),
      ]),
    [
      search,
      systems,
      statuses,
      downloadedFilter,
      installedFilter,
      effectiveDeviceId,
      syncRulesOnly,
      favoriteOnly,
      collectionId,
      syncOverrideFilter,
      minRating,
      ratingMode,
      tags,
      tagsMode,
      genres,
      genresMode,
      regions,
      regionsMode,
      languages,
      languagesMode,
      sources,
      sourcesMode,
    ],
  );
  const prevFilterSelectionKeyRef = useRef(filterSelectionKey);
  useEffect(() => {
    if (prevFilterSelectionKeyRef.current !== filterSelectionKey) {
      prevFilterSelectionKeyRef.current = filterSelectionKey;
      setSelectedCatalogIds(new Set());
      setConfirmCatalogBulk(false);
      setConfirmBulkUninstall(false);
      setPreviewingReadyToQueue(false);
      setFilteredDownloadConfirm((prev) => (prev.open ? { ...prev, open: false, error: null } : prev));
    }
  }, [filterSelectionKey]);

  // Ephemeral queueNotice auto-dismiss and CRT exit transition are handled by <EphemeralNotice />.

  useEffect(() => {
    const nextPrefs: CatalogViewPrefs = {
      viewMode,
      catalogLayout,
      sort,
      search,
      systems,
      statuses,
      downloadedFilter,
      installedFilter,
      syncRulesOnly,
      favoriteOnly,
      collectionId,
      syncOverrideFilter,
      minRating,
      ratingMode,
      tags,
      tagsMode,
      genres,
      genresMode,
      regions,
      regionsMode,
      languages,
      languagesMode,
      sources,
      sourcesMode,
      fsPath,
      fsSearch,
    };
    memoryCatalogViewPrefs = nextPrefs;
    try {
      window.localStorage?.setItem(CATALOG_VIEW_STORAGE_KEY, JSON.stringify(nextPrefs));
    } catch {
      // Ignore storage quota / sandbox restrictions; in-memory state still persists across tab navigation
    }
  }, [
    viewMode,
    catalogLayout,
    sort,
    search,
    systems,
    statuses,
    downloadedFilter,
    installedFilter,
    syncRulesOnly,
    favoriteOnly,
    collectionId,
    syncOverrideFilter,
    minRating,
    ratingMode,
    tags,
    tagsMode,
    genres,
    genresMode,
    regions,
    regionsMode,
    languages,
    languagesMode,
    sources,
    sourcesMode,
    fsPath,
    fsSearch,
  ]);

  const catalogReqSeqRef = useRef(0);
  const fsReqSeqRef = useRef(0);
  const detailReqSeqRef = useRef(0);
  const activeDetailIdRef = useRef<number | null>(null);
  const lastHandledRevisionRef = useRef(catalogRevision);

  useEffect(() => {
    activeDetailIdRef.current = activeDetailItem?.id ?? null;
  }, [activeDetailItem?.id]);

  useEffect(() => {
    if (viewMode !== 'catalog') {
      setOpenFilterId(null);
    }
  }, [viewMode]);

  const buildCatalogSearchParams = useCallback(
    (limit: number, offset: number): URLSearchParams => {
      const qs = new URLSearchParams({
        search,
        sort,
        limit: String(limit),
        offset: String(offset),
      });
      for (const sys of systems) qs.append('system', sys);
      for (const st of effectiveCatalogQueryFilters.statuses) qs.append('status', st);
      if (effectiveCatalogQueryFilters.downloadedFilter !== 'all') {
        qs.set('downloaded', effectiveCatalogQueryFilters.downloadedFilter);
      }
      if (installedFilter !== 'all') qs.set('installed', installedFilter);
      if (effectiveDeviceId) qs.set('deviceId', effectiveDeviceId);
      if (syncRulesOnly) qs.set('syncRules', 'true');
      if (favoriteOnly) qs.set('favoriteOnly', 'true');
      if (collectionId !== null) qs.set('collectionId', String(collectionId));
      if (syncOverrideFilter) qs.set('syncOverride', syncOverrideFilter);
      if (ratingMode !== 'all') qs.set('ratingMode', ratingMode);
      if (minRating !== null && ratingMode !== 'unrated') qs.set('minRating', minRating.toFixed(1));
      for (const t of tags) qs.append('tag', t);
      const effTagMode = effectiveMatchMode(tags, tagsMode);
      if (effTagMode !== 'any') qs.set('tagMode', effTagMode);
      for (const g of genres) qs.append('genre', g);
      const effGenreMode = effectiveMatchMode(genres, genresMode);
      if (effGenreMode !== 'any') qs.set('genreMode', effGenreMode);
      for (const r of regions) qs.append('region', r);
      const effRegionMode = effectiveMatchMode(regions, regionsMode);
      if (effRegionMode !== 'any') qs.set('regionMode', effRegionMode);
      for (const l of languages) qs.append('language', l);
      const effLanguageMode = effectiveMatchMode(languages, languagesMode);
      if (effLanguageMode !== 'any') qs.set('languageMode', effLanguageMode);
      for (const s of sources) qs.append('source', s);
      const effSourceMode = effectiveMatchMode(sources, sourcesMode);
      if (effSourceMode !== 'any') qs.set('sourceMode', effSourceMode);
      return qs;
    },
    [
      search,
      sort,
      systems,
      effectiveCatalogQueryFilters,
      installedFilter,
      effectiveDeviceId,
      syncRulesOnly,
      favoriteOnly,
      collectionId,
      syncOverrideFilter,
      minRating,
      ratingMode,
      tags,
      tagsMode,
      genres,
      genresMode,
      regions,
      regionsMode,
      languages,
      languagesMode,
      sources,
      sourcesMode,
    ],
  );

  const loadCollections = useCallback(async () => {
    try {
      const res = await fetch('/api/collections');
      if (!res.ok) return;
      const data = (await res.json()) as { collections?: UserCollectionRecord[] };
      if (Array.isArray(data.collections)) {
        setCollections(data.collections);
        setCollectionId((current) => {
          if (current === null) return null;
          return data.collections!.some((c) => c.id === current) ? current : null;
        });
      }
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  const catalogAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      catalogAbortRef.current?.abort();
    };
  }, []);

  const loadCatalog = useCallback(
    async (silent = false, options?: { softRefresh?: boolean }) => {
      const reqId = ++catalogReqSeqRef.current;
      catalogAbortRef.current?.abort();
      const controller = new AbortController();
      catalogAbortRef.current = controller;
      const useSoftRefresh = Boolean(options?.softRefresh && hasItemsRef.current);
      if (!silent) {
        if (useSoftRefresh) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }
      }
      try {
        const qs = buildCatalogSearchParams(150, 0);

        const res = await fetch(`/api/items?${qs.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok || reqId !== catalogReqSeqRef.current) return;
        const data = await res.json();
        if (reqId !== catalogReqSeqRef.current) return;

        const nextItems = (data.items || []) as RepositoryItemRecord[];
        const nextTotal = data.total || 0;
        memoryCatalogSnapshot = {
          queryKey: buildCatalogQueryKey({
            viewMode,
            sort,
            search,
            systems,
            statuses: effectiveCatalogQueryFilters.statuses,
            downloadedFilter: effectiveCatalogQueryFilters.downloadedFilter,
            installedFilter,
            deviceId: effectiveDeviceId ?? null,
            syncRulesOnly,
            favoriteOnly,
            collectionId,
            syncOverrideFilter,
            minRating,
            ratingMode,
            tags,
            tagsMode,
            genres,
            genresMode,
            regions,
            regionsMode,
            languages,
            languagesMode,
            sources,
            sourcesMode,
          }),
          items: nextItems,
          totalItems: nextTotal,
        };
        const nextIncompleteRuleIds = new Set<number>(
          syncRulesOnly && Array.isArray(data.incompleteRuleCoverageIds)
            ? data.incompleteRuleCoverageIds
                .map((id: unknown) => Number(id))
                .filter((id: number) => Number.isInteger(id) && id > 0)
            : [],
        );
        setItems(nextItems);
        setTotalItems(nextTotal);
        setIncompleteRuleCoverageIds(nextIncompleteRuleIds);
        setSelectedStatusById((prev) => {
          let changed = false;
          for (const item of nextItems) {
            const effectiveItemStatus: ItemStatus =
              syncRulesOnly && item.status === 'downloaded' && nextIncompleteRuleIds.has(item.id)
                ? 'partial'
                : item.status;
            if (prev.get(item.id) !== effectiveItemStatus) {
              changed = true;
              break;
            }
          }
          if (!changed) return prev;
          const next = new Map(prev);
          for (const item of nextItems) {
            const effectiveItemStatus: ItemStatus =
              syncRulesOnly && item.status === 'downloaded' && nextIncompleteRuleIds.has(item.id)
                ? 'partial'
                : item.status;
            next.set(item.id, effectiveItemStatus);
          }
          return next;
        });
        if (data.facets) {
          const nextFacets: CatalogFacets = {
            tags: Array.isArray(data.facets.tags) ? data.facets.tags : [],
            genres: Array.isArray(data.facets.genres) ? data.facets.genres : [],
            regions: Array.isArray(data.facets.regions) ? data.facets.regions : [],
            languages: Array.isArray(data.facets.languages) ? data.facets.languages : [],
            sources: Array.isArray(data.facets.sources) ? data.facets.sources : [],
            counts: data.facets.counts && typeof data.facets.counts === 'object' ? data.facets.counts : undefined,
          };
          memoryCatalogFacets = nextFacets;
          setFacets(nextFacets);
        }

        if (!silent) {
          setFailedCovers(new Set());
          setConfirmCatalogBulk(false);
        } else {
          // Clear any cover-load error entry if an item now reports a cover path or remote cover
          setFailedCovers((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set(prev);
            for (const item of nextItems) {
              if (item.coverLocalPath || item.metadata?.coverUrl) next.delete(item.id);
            }
            return next;
          });
        }

        // If all matching items fit on this page, prune deleted IDs; otherwise preserve multi-page selection
        if (nextTotal <= nextItems.length) {
          const visibleIds = new Set(nextItems.map((i) => i.id));
          setSelectedCatalogIds((prev) => {
            if (prev.size === 0) return prev;
            const pruned = new Set<number>();
            prev.forEach((id) => {
              if (visibleIds.has(id)) pruned.add(id);
            });
            return pruned.size === prev.size ? prev : pruned;
          });
        }

        // Also live-update the open slide-over detail drawer if visible
        const openId = activeDetailIdRef.current;
        if (silent && openId !== null) {
          const detailRes = await fetch(`/api/items/${openId}`);
          if (detailRes.ok) {
            const detailData = await detailRes.json();
            if (detailData.item) {
              setActiveDetailItem((current) =>
                current?.id === openId ? (detailData.item as RepositoryItemRecord) : current,
              );
            }
          }
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return;
        }
      } finally {
        if (reqId === catalogReqSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      buildCatalogSearchParams,
      viewMode,
      sort,
      search,
      systems,
      effectiveCatalogQueryFilters,
      installedFilter,
      effectiveDeviceId,
      syncRulesOnly,
      favoriteOnly,
      collectionId,
      syncOverrideFilter,
      minRating,
      ratingMode,
      tags,
      tagsMode,
      genres,
      genresMode,
      regions,
      regionsMode,
      languages,
      languagesMode,
      sources,
      sourcesMode,
    ],
  );

  const loadFsTree = useCallback(async (subpath: string, silent = false) => {
    const reqId = ++fsReqSeqRef.current;
    if (!silent) setFsLoading(true);
    try {
      const res = await fetch(`/api/fs/tree?path=${encodeURIComponent(subpath)}`);
      if (!res.ok) {
        if (subpath !== '' && reqId === fsReqSeqRef.current) {
          setFsPath('');
        }
        return;
      }
      if (reqId !== fsReqSeqRef.current) return;
      const data = await res.json();
      if (reqId !== fsReqSeqRef.current) return;
      const nextNodes = (data.nodes || []) as FsTreeNode[];
      const resolvedPath = data.currentPath || '';
      memoryFsSnapshot = { fsPath: resolvedPath, nodes: nextNodes };
      setFsPath(resolvedPath);
      setFsNodes(nextNodes);
      if (!silent) {
        setSelectedFsPaths(new Set());
        setConfirmFsBulk(false);
      }
    } finally {
      if (reqId === fsReqSeqRef.current) {
        setFsLoading(false);
      }
    }
  }, []);

  const exitFsArchive = useCallback((nextDiskPath?: string) => {
    fsArchiveReqSeqRef.current += 1;
    setFsArchivePath(null);
    setFsArchiveListing(null);
    setFsArchiveSubpath('');
    setFsArchiveLoading(false);
    setFsArchiveError(null);
    setFsSearch('');
    if (nextDiskPath !== undefined) {
      setFsPath(nextDiskPath);
    }
  }, []);

  const openFsArchive = useCallback(async (relativePath: string) => {
    const reqId = ++fsArchiveReqSeqRef.current;
    setFsArchivePath(relativePath);
    setFsArchiveSubpath('');
    setFsArchiveError(null);
    setFsArchiveLoading(true);
    setFsSearch('');
    setSelectedFsPaths(new Set());
    setConfirmFsBulk(false);
    try {
      const res = await fetch(`/api/fs/archive?path=${encodeURIComponent(relativePath)}`);
      const parsed = await readJsonSafely<{
        relativePath?: string;
        listing?: ArchiveBrowseListing;
        error?: string;
      }>(res);
      if (reqId !== fsArchiveReqSeqRef.current) return;
      if (!parsed.ok || !parsed.data?.listing) {
        setFsArchiveListing(null);
        setFsArchiveError(parsed.errorMessage || `Unable to inspect archive (HTTP ${res.status})`);
        return;
      }
      setFsArchiveListing(parsed.data.listing);
    } catch (err) {
      if (reqId !== fsArchiveReqSeqRef.current) return;
      setFsArchiveListing(null);
      setFsArchiveError(err instanceof Error ? err.message : String(err));
    } finally {
      if (reqId === fsArchiveReqSeqRef.current) {
        setFsArchiveLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (viewMode === 'catalog') {
      const hasCached =
        memoryCatalogSnapshot?.queryKey ===
        buildCatalogQueryKey({
          viewMode,
          sort,
          search,
          systems,
          statuses: effectiveCatalogQueryFilters.statuses,
          downloadedFilter: effectiveCatalogQueryFilters.downloadedFilter,
          installedFilter,
          deviceId: effectiveDeviceId ?? null,
          syncRulesOnly,
          favoriteOnly,
          collectionId,
          syncOverrideFilter,
          minRating,
          ratingMode,
          tags,
          tagsMode,
          genres,
          genresMode,
          regions,
          regionsMode,
          languages,
          languagesMode,
          sources,
          sourcesMode,
        });
      void loadCatalog(hasCached);
    } else {
      const hasCachedFs = memoryFsSnapshot?.fsPath === fsPath;
      void loadFsTree(fsPath, hasCachedFs);
    }
  }, [
    viewMode,
    sort,
    loadCatalog,
    loadFsTree,
    fsPath,
    search,
    systems,
    effectiveCatalogQueryFilters,
    installedFilter,
    effectiveDeviceId,
    syncRulesOnly,
    favoriteOnly,
    collectionId,
    syncOverrideFilter,
    minRating,
    ratingMode,
    tags,
    tagsMode,
    genres,
    genresMode,
    regions,
    regionsMode,
    languages,
    languagesMode,
    sources,
    sourcesMode,
  ]);

  // Live background refresh whenever backend emits catalog_updated during sync
  useEffect(() => {
    if (catalogRevision === lastHandledRevisionRef.current) return;
    lastHandledRevisionRef.current = catalogRevision;
    void loadCollections();
    if (viewMode === 'catalog') {
      void loadCatalog(true);
    } else {
      void loadFsTree(fsPath, true);
    }
  }, [catalogRevision, viewMode, fsPath, loadCatalog, loadFsTree, loadCollections]);

  // Patch installed metadata into visible items & open drawer synchronously before
  // the installer transitions to 'completed' so Install buttons switch straight to
  // Reinstall with zero flash or window for accidental duplicate clicks.
  useEffect(() => {
    return installer.subscribeItemsInstalled((updatedItems) => {
      if (updatedItems.length === 0) return;
      const byId = new Map(updatedItems.map((row) => [row.id, row]));
      catalogReqSeqRef.current += 1;
      setItems((prev) => {
        let changed = false;
        const next = prev.map((row) => {
          const updated = byId.get(row.id);
          if (updated) {
            changed = true;
            return updated;
          }
          return row;
        });
        if (changed && memoryCatalogSnapshot) {
          memoryCatalogSnapshot = {
            ...memoryCatalogSnapshot,
            items: memoryCatalogSnapshot.items.map((row) => byId.get(row.id) ?? row),
          };
        }
        return changed ? next : prev;
      });
      setActiveDetailItem((current) => (current ? (byId.get(current.id) ?? current) : current));
    });
  }, [installer]);

  const filteredFsNodes = useMemo(() => {
    const q = fsSearch.trim().toLowerCase();
    if (!q) return fsNodes;
    return fsNodes.filter((n) => n.name.toLowerCase().includes(q) || n.relativePath.toLowerCase().includes(q));
  }, [fsNodes, fsSearch]);

  // Prune FS selection if search filter narrows displayed nodes
  useEffect(() => {
    const visible = new Set(filteredFsNodes.map((n) => n.relativePath));
    setSelectedFsPaths((prev) => {
      let changed = false;
      const next = new Set<string>();
      prev.forEach((p) => {
        if (visible.has(p)) {
          next.add(p);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    setConfirmFsBulk(false);
  }, [filteredFsNodes]);

  const closeDetailDrawer = useCallback(() => {
    detailReqSeqRef.current += 1;
    setNavigatingDetail(false);
    setActiveDetailItem(null);
    setActiveDetailIndex(null);
  }, []);

  const openDetailItem = useCallback(
    async (item: RepositoryItemRecord, indexHint?: number) => {
      const reqSeq = ++detailReqSeqRef.current;
      setNavigatingDetail(false);
      setActiveDetailItem(item);
      const resolvedIdx =
        typeof indexHint === 'number' ? indexHint : items.findIndex((row) => row.id === item.id);
      setActiveDetailIndex(resolvedIdx >= 0 ? resolvedIdx : null);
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
    },
    [items],
  );

  const resolvedDetailIndex = useMemo(() => {
    if (!activeDetailItem) return -1;
    const loadedIdx = items.findIndex((row) => row.id === activeDetailItem.id);
    if (loadedIdx >= 0) return loadedIdx;
    const effectiveTotal = Math.max(totalItems, items.length);
    if (
      activeDetailIndex !== null &&
      activeDetailIndex >= items.length &&
      activeDetailIndex < effectiveTotal
    ) {
      return activeDetailIndex;
    }
    return -1;
  }, [activeDetailItem, activeDetailIndex, items, totalItems]);

  const navigateDetailBy = useCallback(
    async (delta: -1 | 1) => {
      if (!activeDetailItem || resolvedDetailIndex < 0) return;
      const effectiveTotal = Math.max(totalItems, items.length);
      const targetIndex = resolvedDetailIndex + delta;
      if (targetIndex < 0 || targetIndex >= effectiveTotal) return;

      if (targetIndex < items.length && items[targetIndex]) {
        await openDetailItem(items[targetIndex], targetIndex);
        return;
      }

      const reqSeq = ++detailReqSeqRef.current;
      setNavigatingDetail(true);
      try {
        const qs = buildCatalogSearchParams(1, targetIndex);
        const res = await fetch(`/api/items?${qs.toString()}`);
        if (reqSeq !== detailReqSeqRef.current || !res.ok) return;
        const data = await res.json();
        if (reqSeq !== detailReqSeqRef.current) return;
        const fetchedItem = (data.items?.[0] ?? null) as RepositoryItemRecord | null;
        if (typeof data.total === 'number') {
          setTotalItems(data.total);
        }
        if (fetchedItem) {
          setActiveDetailIndex(targetIndex);
          setActiveDetailItem(fetchedItem);
        }
      } catch {
        // Ignore transient network errors; keep current item open
      } finally {
        if (reqSeq === detailReqSeqRef.current) {
          setNavigatingDetail(false);
        }
      }
    },
    [activeDetailItem, buildCatalogSearchParams, items, openDetailItem, resolvedDetailIndex, totalItems],
  );

  const detailNavigation = useMemo<GameDetailNavigation | null>(() => {
    if (!activeDetailItem || resolvedDetailIndex < 0) return null;
    const effectiveTotal = Math.max(totalItems, items.length);
    if (effectiveTotal <= 0) return null;
    const prevIdx = resolvedDetailIndex - 1;
    const nextIdx = resolvedDetailIndex + 1;
    const sortChoice = CATALOG_SORT_OPTIONS.find((opt) => opt.value === sort);
    return {
      currentIndex: resolvedDetailIndex + 1,
      totalCount: effectiveTotal,
      canPrev: prevIdx >= 0,
      canNext: nextIdx < effectiveTotal,
      loading: navigatingDetail,
      prevTitle: prevIdx >= 0 && prevIdx < items.length ? items[prevIdx]?.title ?? null : null,
      nextTitle: nextIdx >= 0 && nextIdx < items.length ? items[nextIdx]?.title ?? null : null,
      orderLabel: sortChoice ? sortChoice.label.replace(/^Sort:\s*/i, 'Catalog Order: ') : undefined,
      onPrev: () => {
        void navigateDetailBy(-1);
      },
      onNext: () => {
        void navigateDetailBy(1);
      },
    };
  }, [activeDetailItem, items, navigateDetailBy, navigatingDetail, resolvedDetailIndex, sort, totalItems]);

  const handleItemUpdated = (updated: RepositoryItemRecord) => {
    setActiveDetailItem(updated);
    setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
    setFailedCovers((prev) => {
      if (!prev.has(updated.id)) return prev;
      const next = new Set(prev);
      next.delete(updated.id);
      return next;
    });
    void loadCatalog(true);
  };

  const currentSmartFilterContext = useMemo<SmartRomFilterContext>(
    () => ({
      tags,
      languages,
      regions,
      search,
      syncIncludeTags: config.allowedReleaseTypes,
    }),
    [tags, languages, regions, search, config.allowedReleaseTypes],
  );

  const knownItemMetaMap = useMemo(() => {
    const resolvePreviousFilename = (item: RepositoryItemRecord): string | null => {
      const mountedInstall = findItemInstallForDevice(
        item,
        activeDeviceProfile?.id ?? null,
        effectiveMountedDeviceName,
      );
      return mountedInstall ? mountedInstall.installedFilename : item.installedFilename;
    };
    const map = new Map<number, BulkInstallKnownItemMeta>();
    for (const item of items) {
      map.set(item.id, {
        title: item.title,
        systemName: item.systemName,
        previousInstalledFilename: resolvePreviousFilename(item),
      });
    }
    if (activeDetailItem && !map.has(activeDetailItem.id)) {
      map.set(activeDetailItem.id, {
        title: activeDetailItem.title,
        systemName: activeDetailItem.systemName,
        previousInstalledFilename: resolvePreviousFilename(activeDetailItem),
      });
    }
    return map;
  }, [items, activeDetailItem, activeDeviceProfile?.id, effectiveMountedDeviceName]);

  const effectiveStatusById = useMemo(() => {
    const map = new Map<number, ItemStatus>(selectedStatusById);
    const resolveEffectiveStatus = (item: RepositoryItemRecord): ItemStatus => {
      if (
        syncRulesOnly &&
        item.status === 'downloaded' &&
        (incompleteRuleCoverageIds.has(item.id) || map.get(item.id) === 'partial')
      ) {
        return 'partial';
      }
      return item.status;
    };
    for (const item of items) {
      map.set(item.id, resolveEffectiveStatus(item));
    }
    if (activeDetailItem) {
      map.set(activeDetailItem.id, resolveEffectiveStatus(activeDetailItem));
    }
    const activeTransfersList =
      status.activeTransfers && status.activeTransfers.length > 0
        ? status.activeTransfers
        : status.activeTransfer
          ? [status.activeTransfer]
          : [];
    for (const transfer of activeTransfersList) {
      if (typeof transfer.itemId === 'number' && transfer.itemId > 0) {
        map.set(transfer.itemId, 'downloading');
      }
    }
    return map;
  }, [
    selectedStatusById,
    items,
    activeDetailItem,
    syncRulesOnly,
    incompleteRuleCoverageIds,
    status.activeTransfers,
    status.activeTransfer,
  ]);

  const [resumingPausedQueue, setResumingPausedQueue] = useState(false);
  const [clearingPausedQueue, setClearingPausedQueue] = useState(false);
  const [confirmClearPausedQueue, setConfirmClearPausedQueue] = useState(false);

  const selectionSummary = useMemo(
    () => summarizeCatalogSelection(selectedCatalogIds, effectiveStatusById, { includePausedQueued }),
    [selectedCatalogIds, effectiveStatusById, includePausedQueued],
  );

  const selectedEvictableSummary = useMemo(() => {
    const ids = selectionSummary.installableIds;
    if (ids.length === 0) {
      return { ids: [] as number[], knownBytes: 0, allKnown: true };
    }
    const visibleById = new Map<number, RepositoryItemRecord>();
    for (const item of items) {
      visibleById.set(item.id, item);
    }
    if (activeDetailItem) {
      visibleById.set(activeDetailItem.id, activeDetailItem);
    }
    let knownBytes = 0;
    let allKnown = true;
    for (const id of ids) {
      const rec = visibleById.get(id);
      if (!rec) {
        allKnown = false;
        continue;
      }
      const downloadedFileBytes = rec.files
        .filter((f) => f.status === 'downloaded' || f.status === 'skipped')
        .reduce((sum, f) => sum + Math.max(0, Number(f.fileSizeBytes || 0)), 0);
      knownBytes += downloadedFileBytes > 0 ? downloadedFileBytes : Math.max(0, Number(rec.fileSizeBytes || 0));
    }
    return { ids, knownBytes, allKnown };
  }, [selectionSummary.installableIds, items, activeDetailItem]);

  const fsSupport = useMemo(() => isFileSystemAccessSupported(), []);

  const handleQuickInstallIds = useCallback(
    (
      ids: number[],
      itemHint?: Pick<RepositoryItemRecord, 'id' | 'title' | 'systemName' | 'installedFilename'>,
    ) => {
      if (ids.length === 0) return;
      if (installer.isBusy && !installer.canAppendToQueue) {
        if (ids.some((id) => installer.job?.itemIds.includes(id))) {
          installer.openModal();
        }
        return;
      }
      const metaMap = new Map(knownItemMetaMap);
      if (itemHint) {
        metaMap.set(itemHint.id, {
          title: itemHint.title,
          systemName: itemHint.systemName,
          previousInstalledFilename: itemHint.installedFilename,
        });
      }
      if (sdRootHandle || fsSupport.supported) {
        void installer.startExpressInstall(ids, currentSmartFilterContext, metaMap);
      } else {
        void installer.openReviewQueue(ids, currentSmartFilterContext, metaMap);
      }
    },
    [installer, knownItemMetaMap, sdRootHandle, fsSupport.supported, currentSmartFilterContext],
  );

  const handleQuickInstallItem = useCallback(
    (item: RepositoryItemRecord) => {
      handleQuickInstallIds([item.id], item);
    },
    [handleQuickInstallIds],
  );

  const handleUpgradeIds = useCallback(
    (
      ids: number[],
      itemHint?: Pick<
        RepositoryItemRecord,
        'id' | 'title' | 'systemName' | 'installedFileId' | 'installedFilename' | 'installedAt' | 'installedDeviceLabel' | 'deviceInstalls'
      >,
    ) => {
      if (ids.length === 0) return;
      if (installer.isBusy && !installer.canAppendToQueue) {
        if (ids.some((id) => installer.job?.itemIds.includes(id))) {
          installer.openModal();
        }
        return;
      }
      const metaMap = new Map(knownItemMetaMap);
      if (itemHint) {
        const mountedInstall = findItemInstallForDevice(
          itemHint,
          activeDeviceProfile?.id ?? null,
          effectiveMountedDeviceName,
        );
        metaMap.set(itemHint.id, {
          title: itemHint.title,
          systemName: itemHint.systemName,
          previousInstalledFilename: mountedInstall
            ? mountedInstall.installedFilename
            : itemHint.installedFilename,
        });
      }
      if (sdRootHandle || fsSupport.supported) {
        void installer.upgradeOutdatedItems(ids, currentSmartFilterContext, metaMap);
      } else {
        void installer.openReviewQueue(ids, currentSmartFilterContext, metaMap);
      }
    },
    [
      installer,
      knownItemMetaMap,
      sdRootHandle,
      fsSupport.supported,
      currentSmartFilterContext,
      activeDeviceProfile?.id,
      effectiveMountedDeviceName,
    ],
  );

  const handleUpgradeItem = useCallback(
    (item: RepositoryItemRecord) => {
      handleUpgradeIds([item.id], item);
    },
    [handleUpgradeIds],
  );

  const activeDetailInstallState = useMemo(
    () =>
      activeDetailItem
        ? resolveItemDeviceInstallState(
            activeDetailItem.id,
            installer.job,
            installer.metrics,
            effectiveMountedDeviceName,
          )
        : null,
    [activeDetailItem, installer.job, installer.metrics, effectiveMountedDeviceName],
  );

  const queueableFilteredCount = useMemo(() => {
    if (typeof facets.counts?.queueableFiltered === 'number') {
      return facets.counts.queueableFiltered;
    }
    return items.filter((item) => isCatalogStatusQueueable(item.status, { includePausedQueued })).length;
  }, [facets.counts?.queueableFiltered, items, includePausedQueued]);

  // Auto-collapse the Download Filtered preview strip if live sync finishes all matching items
  useEffect(() => {
    if (filteredDownloadConfirm.open && !filteredDownloadConfirm.loading && queueableFilteredCount === 0) {
      setPreviewingReadyToQueue(false);
      setFilteredDownloadConfirm((prev) => (prev.open ? { ...prev, open: false, error: null } : prev));
    }
  }, [filteredDownloadConfirm.open, filteredDownloadConfirm.loading, queueableFilteredCount]);

  // Keep cross-page selection statuses fresh as background downloads complete or queue updates arrive
  const hasOffPageSelection = useMemo(() => {
    if (selectedCatalogIds.size === 0) return false;
    const visibleIdSet = new Set(items.map((i) => i.id));
    for (const id of selectedCatalogIds) {
      if (!visibleIdSet.has(id)) return true;
    }
    return false;
  }, [selectedCatalogIds, items]);

  // Keep cached per-device install flags synced with visible items, resetting whenever the mounted device changes
  const lastMountedDeviceIdForSelectionRef = useRef<string | null>(null);
  useEffect(() => {
    const mountedId = activeDeviceProfile?.id ?? null;
    const deviceChanged = lastMountedDeviceIdForSelectionRef.current !== mountedId;
    lastMountedDeviceIdForSelectionRef.current = mountedId;

    if (!mountedId) {
      setSelectedInstalledOnMountedById((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }

    setSelectedInstalledOnMountedById((prev) => {
      if (deviceChanged) {
        const fresh = new Map<number, boolean>();
        for (const item of items) {
          fresh.set(
            item.id,
            Boolean(findItemInstallForDevice(item, mountedId, effectiveMountedDeviceName)),
          );
        }
        return fresh;
      }
      let changed = false;
      for (const item of items) {
        const isInst = Boolean(
          findItemInstallForDevice(item, mountedId, effectiveMountedDeviceName),
        );
        if (prev.get(item.id) !== isInst) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Map(prev);
      for (const item of items) {
        next.set(
          item.id,
          Boolean(findItemInstallForDevice(item, mountedId, effectiveMountedDeviceName)),
        );
      }
      return next;
    });
  }, [items, activeDeviceProfile?.id, effectiveMountedDeviceName]);

  useEffect(() => {
    if (!hasOffPageSelection || viewMode !== 'catalog') return;
    let cancelled = false;
    const mountedId = activeDeviceProfile?.id || null;
    const qs = buildCatalogSearchParams(1, 0);
    if (mountedId) {
      qs.set('mountedDeviceId', mountedId);
    }
    void fetch(`/api/items/ids?${qs.toString()}`)
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          ids?: number[];
          queueableIds?: number[];
          downloadableIds?: number[];
          alreadyQueuedIds?: number[];
          installedOnMountedIds?: number[];
        };
        if (cancelled) return;
        const derived = deriveStatusMapFromIdsPayload(data);
        if (derived.size > 0) {
          setSelectedStatusById((prev) => {
            let changed = false;
            derived.forEach((st, id) => {
              if (prev.get(id) !== st) changed = true;
            });
            if (!changed) return prev;
            const next = new Map(prev);
            derived.forEach((st, id) => next.set(id, st));
            return next;
          });
        }
        if (mountedId && Array.isArray(data.ids)) {
          const installedSet = new Set<number>(
            Array.isArray(data.installedOnMountedIds) ? data.installedOnMountedIds : [],
          );
          const filterIdSet = new Set<number>(data.ids);
          setSelectedInstalledOnMountedById((prev) => {
            let changed = false;
            for (const id of data.ids!) {
              const nextVal = installedSet.has(id);
              if (prev.get(id) !== nextVal) {
                changed = true;
                break;
              }
            }
            if (!changed) return prev;
            const next = new Map(prev);
            for (const id of data.ids!) {
              next.set(id, installedSet.has(id));
            }
            return next;
          });

          // If the user holds selected IDs outside the current filter (cross-filter manual picks),
          // resolve their installed-on-mounted status accurately via lookup as well.
          const visibleIdSet = new Set(items.map((item) => item.id));
          const uncoveredSelectedIds: number[] = [];
          for (const id of selectedCatalogIds) {
            if (!visibleIdSet.has(id) && !filterIdSet.has(id)) {
              uncoveredSelectedIds.push(id);
            }
          }
          if (uncoveredSelectedIds.length > 0 && !cancelled) {
            const lookupRes = await fetch(
              `/api/devices/${encodeURIComponent(mountedId)}/installs/lookup`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'rgt-sync',
                },
                body: JSON.stringify({ ids: uncoveredSelectedIds }),
              },
            );
            if (lookupRes.ok && !cancelled) {
              const lookupData = (await lookupRes.json()) as {
                items?: Array<{ id: number }>;
              };
              const foundSet = new Set<number>(
                Array.isArray(lookupData.items) ? lookupData.items.map((entry) => entry.id) : [],
              );
              setSelectedInstalledOnMountedById((prev) => {
                let changed = false;
                for (const id of uncoveredSelectedIds) {
                  if (prev.get(id) !== foundSet.has(id)) {
                    changed = true;
                    break;
                  }
                }
                if (!changed) return prev;
                const next = new Map(prev);
                for (const id of uncoveredSelectedIds) {
                  next.set(id, foundSet.has(id));
                }
                return next;
              });
            }
          }
        }
      })
      .catch(() => {
        // Non-fatal: visible items still stay synchronized via loadCatalog
      });
    return () => {
      cancelled = true;
    };
  }, [
    catalogRevision,
    hasOffPageSelection,
    viewMode,
    buildCatalogSearchParams,
    activeDeviceProfile?.id,
  ]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectAllMatching = async () => {
    if (selectingAllMatching || totalItems <= 0) return;
    if (totalItems <= items.length) {
      setConfirmCatalogBulk(false);
      setSelectedStatusById((prev) => {
        const next = new Map(prev);
        for (const item of items) {
          next.set(
            item.id,
            syncRulesOnly && item.status === 'downloaded' && incompleteRuleCoverageIds.has(item.id)
              ? 'partial'
              : item.status,
          );
        }
        return next;
      });
      if (activeDeviceProfile?.id) {
        setSelectedInstalledOnMountedById((prev) => {
          const next = new Map(prev);
          for (const item of items) {
            next.set(
              item.id,
              Boolean(
                findItemInstallForDevice(item, activeDeviceProfile.id, effectiveMountedDeviceName),
              ),
            );
          }
          return next;
        });
      }
      setSelectedCatalogIds(new Set(items.map((i) => i.id)));
      return;
    }
    setSelectingAllMatching(true);
    setConfirmCatalogBulk(false);
    try {
      const qs = buildCatalogSearchParams(1, 0);
      if (activeDeviceProfile?.id) {
        qs.set('mountedDeviceId', activeDeviceProfile.id);
      }
      const res = await fetch(`/api/items/ids?${qs.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as {
          ids?: number[];
          queueableIds?: number[];
          downloadableIds?: number[];
          alreadyQueuedIds?: number[];
          queuedOrDownloadingIds?: number[];
          installedOnMountedIds?: number[];
        };
        if (Array.isArray(data.ids) && data.ids.length > 0) {
          const derived = deriveStatusMapFromIdsPayload(data);
          setSelectedStatusById((prev) => {
            const next = new Map(prev);
            derived.forEach((st, id) => next.set(id, st));
            for (const item of items) {
              const keepRulePartial =
                syncRulesOnly &&
                item.status === 'downloaded' &&
                (derived.get(item.id) === 'partial' || incompleteRuleCoverageIds.has(item.id));
              next.set(item.id, keepRulePartial ? 'partial' : item.status);
            }
            return next;
          });
          if (activeDeviceProfile?.id) {
            const installedSet = new Set<number>(
              Array.isArray(data.installedOnMountedIds) ? data.installedOnMountedIds : [],
            );
            setSelectedInstalledOnMountedById((prev) => {
              const next = new Map(prev);
              for (const id of data.ids!) {
                next.set(id, installedSet.has(id));
              }
              for (const item of items) {
                next.set(
                  item.id,
                  Boolean(
                    findItemInstallForDevice(
                      item,
                      activeDeviceProfile.id,
                      effectiveMountedDeviceName,
                    ),
                  ),
                );
              }
              return next;
            });
          }
          setSelectedCatalogIds(new Set(data.ids));
        }
      }
    } finally {
      setSelectingAllMatching(false);
    }
  };

  const selectedInstalledOnMountedIds = useMemo(() => {
    if (!sdRootHandle || !activeDeviceProfile || selectedCatalogIds.size === 0) return [];
    const visibleById = new Map<number, RepositoryItemRecord>();
    for (const item of items) {
      visibleById.set(item.id, item);
    }
    const result: number[] = [];
    for (const id of selectedCatalogIds) {
      const visible = visibleById.get(id);
      if (visible) {
        if (findItemInstallForDevice(visible, activeDeviceProfile.id, effectiveMountedDeviceName)) {
          result.push(id);
        }
      } else if (selectedInstalledOnMountedById.get(id)) {
        result.push(id);
      }
    }
    return result;
  }, [
    items,
    selectedCatalogIds,
    selectedInstalledOnMountedById,
    sdRootHandle,
    activeDeviceProfile,
    effectiveMountedDeviceName,
  ]);

  useEffect(() => {
    if (selectedInstalledOnMountedIds.length === 0) {
      setConfirmBulkUninstall(false);
    }
  }, [selectedInstalledOnMountedIds.length]);

  const handleBulkUninstallFromMounted = async () => {
    if (
      !activeDeviceProfile ||
      selectedInstalledOnMountedIds.length === 0 ||
      bulkUninstallBusy
    ) {
      return;
    }
    setBulkUninstallBusy(true);
    try {
      const res = await installer.uninstallIdsFromMountedDevice(selectedInstalledOnMountedIds);
      setConfirmBulkUninstall(false);
      const targetLabel = effectiveMountedDeviceName || 'mounted device';
      if (res.uninstalledCount > 0) {
        const removedIdSet = new Set(res.uninstalledIds);
        setSelectedInstalledOnMountedById((prev) => {
          const next = new Map(prev);
          for (const id of removedIdSet) next.set(id, false);
          return next;
        });
        setSelectedCatalogIds((prev) => {
          const next = new Set(prev);
          for (const id of removedIdSet) next.delete(id);
          return next;
        });
        if (res.canceled) {
          const remaining = Math.max(0, res.totalRequested - res.uninstalledCount);
          const missingNote =
            res.missingOnDiskCount > 0
              ? `, ${res.missingOnDiskCount.toLocaleString()} already missing on disk`
              : '';
          setQueueNotice(
            `Uninstall canceled after processing ${res.uninstalledCount.toLocaleString()} of ${res.totalRequested.toLocaleString()} game${res.totalRequested === 1 ? '' : 's'} (${res.filesRemovedCount.toLocaleString()} file${res.filesRemovedCount === 1 ? '' : 's'} deleted${missingNote}) from ${targetLabel}. Remaining ${remaining.toLocaleString()} game${remaining === 1 ? '' : 's'} untouched.`,
          );
        } else if (res.filesRemovedCount === 0 && res.missingOnDiskCount > 0) {
          const checkedNote =
            res.checkedFolders && res.checkedFolders.length > 0
              ? ` (checked /${res.checkedFolders.slice(0, 3).join(', /')})`
              : '';
          setQueueNotice(
            `No matching ROM file found on ${targetLabel}${checkedNote}; cleared ${res.uninstalledCount.toLocaleString()} stale catalog install badge${res.uninstalledCount === 1 ? '' : 's'}.`,
          );
        } else {
          const missingNote =
            res.missingOnDiskCount > 0
              ? `, ${res.missingOnDiskCount.toLocaleString()} already missing on disk`
              : '';
          setQueueNotice(
            `Removed ${res.uninstalledCount.toLocaleString()} game${res.uninstalledCount === 1 ? '' : 's'} (${res.filesRemovedCount.toLocaleString()} file${res.filesRemovedCount === 1 ? '' : 's'} deleted${missingNote}) from ${targetLabel}. Local mirror untouched.${res.errors.length > 0 ? ` (${res.errors.length} failed)` : ''}`,
          );
        }
        await loadCatalog(true);
      } else if (res.errors.length > 0) {
        setQueueNotice(`Uninstall notice: ${res.errors[0]}`);
      } else if (res.canceled) {
        setQueueNotice(`Uninstall canceled. No files were removed from ${targetLabel}.`);
      }
    } finally {
      setBulkUninstallBusy(false);
    }
  };

  const handleBulkSetInstalled = async (ids: number[], installed: boolean) => {
    if (ids.length === 0 || markingInstalled) return;
    setMarkingInstalled(true);
    try {
      const res = await fetch('/api/items/installed', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({
          ids,
          installed,
          deviceId: activeDeviceProfile?.id ?? undefined,
          deviceLabel: installed ? effectiveMountedDeviceName : null,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { items?: RepositoryItemRecord[] };
        if (Array.isArray(data.items) && data.items.length > 0) {
          const byId = new Map(data.items.map((row) => [row.id, row]));
          setItems((prev) => prev.map((row) => byId.get(row.id) ?? row));
          setActiveDetailItem((current) => (current ? (byId.get(current.id) ?? current) : current));
        }
        await loadCatalog(true);
      }
    } finally {
      setMarkingInstalled(false);
    }
  };

  const handleBulkSetFavorite = async (ids: number[], favorite: boolean) => {
    if (ids.length === 0) return;
    const res = await fetch('/api/items/favorite', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'rgt-sync',
      },
      body: JSON.stringify({ ids, favorite }),
    });
    const parsed = await readJsonSafely<{ items?: RepositoryItemRecord[]; error?: string }>(res);
    if (!parsed.ok) {
      throw new Error(parsed.errorMessage || 'Failed to update favorite status');
    }
    if (Array.isArray(parsed.data?.items) && parsed.data.items.length > 0) {
      const byId = new Map(parsed.data.items.map((row) => [row.id, row]));
      setItems((prev) => prev.map((row) => byId.get(row.id) ?? row));
      setActiveDetailItem((current) => (current ? (byId.get(current.id) ?? current) : current));
    }
    await Promise.all([loadCatalog(true), onRefreshStatus()]);
  };

  const handleToggleFavoriteItem = async (item: RepositoryItemRecord) => {
    const nextFav = !item.isFavorite;
    // Optimistic update for snappy 1-click feedback
    setItems((prev) =>
      prev.map((row) => (row.id === item.id ? { ...row, isFavorite: nextFav } : row)),
    );
    setActiveDetailItem((current) =>
      current && current.id === item.id ? { ...current, isFavorite: nextFav } : current,
    );
    try {
      await handleBulkSetFavorite([item.id], nextFav);
    } catch (err) {
      setQueueNotice(err instanceof Error ? err.message : String(err));
      await loadCatalog(true);
    }
  };

  useEffect(() => {
    if (!bulkSyncOverrideOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        bulkSyncOverrideMenuRef.current &&
        event.target instanceof Node &&
        !bulkSyncOverrideMenuRef.current.contains(event.target)
      ) {
        setBulkSyncOverrideOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    return () => window.removeEventListener('mousedown', handlePointerDown);
  }, [bulkSyncOverrideOpen]);

  useEffect(() => {
    if (selectedCatalogIds.size === 0) {
      setConfirmBulkCancelQueue(false);
      setBulkCancelQueueIgnoreInSync(false);
      setBulkSyncOverrideOpen(false);
    }
  }, [selectedCatalogIds.size]);

  const handleBulkSetSyncOverride = async (
    ids: number[],
    syncOverride: SyncOverrideMode,
    options?: { skipReload?: boolean },
  ): Promise<number> => {
    const cleanIds = Array.from(
      new Set(ids.filter((id) => Number.isInteger(id) && id > 0)),
    );
    if (cleanIds.length === 0) return 0;
    const OVERRIDE_BATCH_SIZE = 5000;
    let totalUpdated = 0;
    const updatedById = new Map<number, RepositoryItemRecord>();
    for (let offset = 0; offset < cleanIds.length; offset += OVERRIDE_BATCH_SIZE) {
      const batch = cleanIds.slice(offset, offset + OVERRIDE_BATCH_SIZE);
      const res = await fetch('/api/items/sync-override', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ ids: batch, syncOverride }),
      });
      const parsed = await readJsonSafely<{
        updated?: number;
        items?: RepositoryItemRecord[];
        error?: string;
      }>(res);
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage || 'Failed to update sync rule override');
      }
      totalUpdated += parsed.data?.updated ?? batch.length;
      if (Array.isArray(parsed.data?.items) && parsed.data.items.length > 0) {
        for (const row of parsed.data.items) {
          updatedById.set(row.id, row);
        }
      }
    }
    if (updatedById.size > 0) {
      setItems((prev) => prev.map((row) => updatedById.get(row.id) ?? row));
      setActiveDetailItem((current) =>
        current ? (updatedById.get(current.id) ?? current) : current,
      );
    }
    if (!options?.skipReload) {
      await loadCatalog(true);
      await onRefreshStatus();
    }
    return totalUpdated;
  };

  const handleBulkSyncOverrideAction = async (mode: SyncOverrideMode) => {
    const ids = Array.from(selectedCatalogIds);
    if (ids.length === 0 || bulkSyncOverrideBusy) return;
    setBulkSyncOverrideOpen(false);
    setBulkSyncOverrideBusy(true);
    try {
      await handleBulkSetSyncOverride(ids, mode);
      const label =
        mode === 'ignore'
          ? 'Ignore in Auto-Sync'
          : mode === 'pin'
            ? 'Pin in Auto-Sync'
            : 'Default Auto-Sync rules';
      setQueueNotice(
        `Updated ${ids.length.toLocaleString()} release${ids.length === 1 ? '' : 's'} to ${label}.`,
      );
    } catch (err) {
      setQueueNotice(
        `Could not update Auto-Sync override: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBulkSyncOverrideBusy(false);
    }
  };

  const handleBulkPromoteQueued = async (ids: number[]) => {
    if (ids.length === 0 || bulkPromotingQueue) return;
    setBulkPromotingQueue(true);
    try {
      const res = await fetch('/api/queue/promote', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ ids }),
      });
      const parsed = await readJsonSafely<{
        promotedCount?: number;
        skippedActiveIds?: number[];
        error?: string;
      }>(res);
      if (!parsed.ok) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const promotedCount = parsed.data?.promotedCount ?? 0;
      setQueueNotice(
        promotedCount > 0
          ? `Promoted ${promotedCount.toLocaleString()} queued release${promotedCount === 1 ? '' : 's'} to Download Next.`
          : 'No waiting queued releases were eligible to promote.',
      );
      await Promise.all([loadCatalog(true), onRefreshStatus()]);
    } catch (err) {
      setQueueNotice(
        `Could not promote queued downloads: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBulkPromotingQueue(false);
    }
  };

  const handleBulkCancelQueuedDownloads = async (
    ids: number[],
    ignoreInSync: boolean,
    extraIgnoreIds: number[] = [],
  ) => {
    if (ids.length === 0 || bulkCancelingQueue) return;
    setBulkCancelingQueue(true);
    try {
      const res = await fetch('/api/items/cancel-downloads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ ids, ignoreInSync }),
      });
      const parsed = await readJsonSafely<{
        canceledCount?: number;
        canceledIds?: number[];
        activeCanceledCount?: number;
        removedPartialFiles?: number;
        ignoredInSyncCount?: number;
        error?: string;
      }>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`);
      }
      const count = parsed.data.canceledCount ?? 0;
      const activeCount = parsed.data.activeCanceledCount ?? 0;
      const partials = parsed.data.removedPartialFiles ?? 0;
      let ignored = parsed.data.ignoredInSyncCount ?? 0;
      if (ignoreInSync && extraIgnoreIds.length > 0) {
        const extraUpdated = await handleBulkSetSyncOverride(extraIgnoreIds, 'ignore', {
          skipReload: true,
        });
        ignored += extraUpdated;
      }
      const parts = [
        `Removed ${count.toLocaleString()} release${count === 1 ? '' : 's'} from download queue`,
      ];
      if (activeCount > 0) {
        parts.push(`${activeCount} active transfer${activeCount === 1 ? '' : 's'} stopped`);
      }
      if (partials > 0) {
        parts.push(`${partials} partial file${partials === 1 ? '' : 's'} discarded`);
      }
      if (ignored > 0) {
        parts.push(`${ignored.toLocaleString()} marked Ignore in Auto-Sync`);
      }
      setQueueNotice(`${parts.join(' · ')}.`);
      setConfirmBulkCancelQueue(false);
      setBulkCancelQueueIgnoreInSync(false);
      setSelectedCatalogIds(new Set());
      setSelectedStatusById(new Map());
      await Promise.all([loadCatalog(true), onRefreshStatus()]);
    } catch (err) {
      setQueueNotice(
        `Could not remove from queue: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setBulkCancelingQueue(false);
    }
  };

  const handleCreateCollection = async (name: string): Promise<UserCollectionRecord | null> => {
    const res = await fetch('/api/collections', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'rgt-sync',
      },
      body: JSON.stringify({ name }),
    });
    const parsed = await readJsonSafely<{ collection?: UserCollectionRecord; error?: string }>(res);
    if (!parsed.ok || !parsed.data?.collection) {
      throw new Error(parsed.errorMessage || 'Failed to create collection');
    }
    await loadCollections();
    return parsed.data.collection;
  };

  const handleRenameCollection = async (id: number, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setCollectionActionBusy(true);
    try {
      const res = await fetch(`/api/collections/${id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ name: trimmed }),
      });
      const parsed = await readJsonSafely<{ collection?: UserCollectionRecord; error?: string }>(res);
      if (!parsed.ok) {
        setQueueNotice(parsed.errorMessage || 'Failed to rename collection');
        return;
      }
      setRenamingCollection(false);
      await loadCollections();
    } finally {
      setCollectionActionBusy(false);
    }
  };

  const handleDeleteCollection = async (id: number) => {
    setCollectionActionBusy(true);
    try {
      const res = await fetch(`/api/collections/${id}`, {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'rgt-sync' },
      });
      if (res.ok) {
        setConfirmDeleteCollection(false);
        setRenamingCollection(false);
        if (collectionId === id) {
          setCollectionId(null);
        }
        setItems((prev) =>
          prev.map((row) =>
            row.collectionIds.includes(id)
              ? { ...row, collectionIds: row.collectionIds.filter((cid) => cid !== id) }
              : row,
          ),
        );
        setActiveDetailItem((current) =>
          current && current.collectionIds.includes(id)
            ? { ...current, collectionIds: current.collectionIds.filter((cid) => cid !== id) }
            : current,
        );
        await Promise.all([loadCollections(), loadCatalog(true)]);
      }
    } finally {
      setCollectionActionBusy(false);
    }
  };

  const handleAddItemsToCollection = async (colId: number, releaseIds: number[]) => {
    if (releaseIds.length === 0) return;
    const res = await fetch(`/api/collections/${colId}/items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'rgt-sync',
      },
      body: JSON.stringify({ releaseIds }),
    });
    const parsed = await readJsonSafely<{ error?: string }>(res);
    if (!parsed.ok) {
      throw new Error(parsed.errorMessage || 'Failed to add items to collection');
    }
    const idSet = new Set(releaseIds);
    setItems((prev) =>
      prev.map((row) =>
        idSet.has(row.id) && !row.collectionIds.includes(colId)
          ? { ...row, collectionIds: [...row.collectionIds, colId] }
          : row,
      ),
    );
    setActiveDetailItem((current) =>
      current && idSet.has(current.id) && !current.collectionIds.includes(colId)
        ? { ...current, collectionIds: [...current.collectionIds, colId] }
        : current,
    );
    await loadCollections();
    if (collectionId === colId) {
      await loadCatalog(true);
    }
  };

  const handleRemoveItemsFromCollection = async (colId: number, releaseIds: number[]) => {
    if (releaseIds.length === 0) return;
    const res = await fetch(`/api/collections/${colId}/items`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'rgt-sync',
      },
      body: JSON.stringify({ releaseIds }),
    });
    const parsed = await readJsonSafely<{ error?: string }>(res);
    if (!parsed.ok) {
      throw new Error(parsed.errorMessage || 'Failed to remove items from collection');
    }
    const idSet = new Set(releaseIds);
    setItems((prev) =>
      prev.map((row) =>
        idSet.has(row.id)
          ? { ...row, collectionIds: row.collectionIds.filter((cid) => cid !== colId) }
          : row,
      ),
    );
    setActiveDetailItem((current) =>
      current && idSet.has(current.id)
        ? { ...current, collectionIds: current.collectionIds.filter((cid) => cid !== colId) }
        : current,
    );
    await loadCollections();
    if (collectionId === colId) {
      await loadCatalog(true);
    }
  };

  const handleCollectionBatchAction = async (
    col: UserCollectionRecord,
    action: 'queue_missing' | 'install_ready',
    priority = false,
  ) => {
    setCollectionActionBusy(true);
    try {
      const res = await fetch(`/api/items/ids?collectionId=${encodeURIComponent(String(col.id))}`);
      const parsed = await readJsonSafely<{
        queueableIds?: number[];
        downloadableIds?: number[];
        error?: string;
      }>(res);
      if (!parsed.ok || !parsed.data) {
        setQueueNotice(parsed.errorMessage || `Failed to inspect "${col.name}".`);
        return;
      }
      if (action === 'queue_missing') {
        const queueable = parsed.data.queueableIds || [];
        if (queueable.length === 0) {
          setQueueNotice(`All games in "${col.name}" are already downloaded or queued.`);
          return;
        }
        await handleQueueIds(queueable, false, undefined, { priority });
      } else {
        const downloadable = parsed.data.downloadableIds || [];
        if (downloadable.length === 0) {
          setQueueNotice(`No downloaded games in "${col.name}" are ready to install yet.`);
          return;
        }
        handleQuickInstallIds(downloadable);
      }
    } finally {
      setCollectionActionBusy(false);
    }
  };

  const handleRetry = async (
    id: number,
    fileId?: number,
    options?: { dryRun?: boolean },
  ) => {
    setRetryingId(id);
    try {
      await onRetryItem(id, fileId, options);
      await loadCatalog(true);
      if (activeDetailItem?.id === id) {
        const res = await fetch(`/api/items/${id}`);
        if (res.ok) {
          const data = await res.json();
          if (data.item) setActiveDetailItem(data.item as RepositoryItemRecord);
        }
      }
    } finally {
      setRetryingId(null);
    }
  };

  const buildFilterPayload = useCallback(() => {
    return {
      search,
      sort,
      system: systems,
      status: statuses,
      downloaded: downloadedFilter !== 'all' ? downloadedFilter : undefined,
      installed: installedFilter !== 'all' ? installedFilter : undefined,
      syncRules: syncRulesOnly || undefined,
      favoriteOnly: favoriteOnly || undefined,
      collectionId: collectionId ?? undefined,
      syncOverride: syncOverrideFilter ?? undefined,
      minRating: minRating !== null && ratingMode !== 'unrated' ? minRating : undefined,
      ratingMode: ratingMode !== 'all' ? ratingMode : undefined,
      tag: tags,
      tagMode: effectiveMatchMode(tags, tagsMode) !== 'any' ? effectiveMatchMode(tags, tagsMode) : undefined,
      genre: genres,
      genreMode: effectiveMatchMode(genres, genresMode) !== 'any' ? effectiveMatchMode(genres, genresMode) : undefined,
      region: regions,
      regionMode: effectiveMatchMode(regions, regionsMode) !== 'any' ? effectiveMatchMode(regions, regionsMode) : undefined,
      language: languages,
      languageMode:
        effectiveMatchMode(languages, languagesMode) !== 'any'
          ? effectiveMatchMode(languages, languagesMode)
          : undefined,
      source: sources,
      sourceMode: effectiveMatchMode(sources, sourcesMode) !== 'any' ? effectiveMatchMode(sources, sourcesMode) : undefined,
    };
  }, [
    search,
    sort,
    systems,
    statuses,
    downloadedFilter,
    installedFilter,
    syncRulesOnly,
    favoriteOnly,
    collectionId,
    syncOverrideFilter,
    minRating,
    ratingMode,
    tags,
    tagsMode,
    genres,
    genresMode,
    regions,
    regionsMode,
    languages,
    languagesMode,
    sources,
    sourcesMode,
  ]);

  const formatQueueSkipBreakdown = (
    alreadyQueuedCount: number,
    alreadyDownloadedCount: number,
    fallbackSkippedCount: number,
  ): string | null => {
    const parts: string[] = [];
    if (alreadyQueuedCount > 0) {
      parts.push(`${alreadyQueuedCount.toLocaleString()} already queued`);
    }
    if (alreadyDownloadedCount > 0) {
      parts.push(`${alreadyDownloadedCount.toLocaleString()} already downloaded`);
    }
    if (parts.length > 0) {
      return `${parts.join(', ')} skipped`;
    }
    if (fallbackSkippedCount > 0) {
      return `${fallbackSkippedCount.toLocaleString()} already queued/downloaded skipped`;
    }
    return null;
  };

  const handleQueueIds = async (
    ids: number[],
    clearSelection = false,
    selectionContext?: { alreadyQueuedCount?: number; alreadyDownloadedCount?: number },
    options?: { priority?: boolean },
  ) => {
    if (!onQueueDownload || ids.length === 0) return;
    const isPriority = Boolean(options?.priority);
    if (ids.length === 1) {
      setQueueingIds((prev) => new Set(prev).add(ids[0]));
    } else {
      setQueueingBulk(true);
    }
    setQueueNotice(null);
    try {
      const outcome = await onQueueDownload({
        ids,
        syncRules: syncRulesOnly,
        priority: isPriority ? true : undefined,
      });
      const queuedCount = outcome?.queuedCount ?? ids.length;
      const promotedCount = outcome?.promotedCount ?? 0;
      const alreadyQueuedCount =
        (outcome?.alreadyQueuedCount ?? 0) + (selectionContext?.alreadyQueuedCount ?? 0);
      const alreadyDownloadedCount =
        (outcome?.alreadyDownloadedCount ?? 0) + (selectionContext?.alreadyDownloadedCount ?? 0);
      const skippedCount =
        (outcome?.skippedCount ??
          (outcome?.alreadyQueuedCount ?? 0) + (outcome?.alreadyDownloadedCount ?? 0)) +
        (selectionContext?.alreadyQueuedCount ?? 0) +
        (selectionContext?.alreadyDownloadedCount ?? 0);

      if (queuedCount === 0 && promotedCount > 0) {
        setQueueNotice(
          `Moved ${promotedCount.toLocaleString()} queued release${promotedCount === 1 ? '' : 's'} to Up Next (front of queue).`,
        );
      } else if (queuedCount === 0) {
        if (alreadyQueuedCount > 0 && alreadyDownloadedCount > 0) {
          setQueueNotice(
            `No new downloads queued — ${alreadyQueuedCount.toLocaleString()} already queued/downloading and ${alreadyDownloadedCount.toLocaleString()} already downloaded.`,
          );
        } else if (alreadyQueuedCount > 0) {
          setQueueNotice(
            `Already queued — ${alreadyQueuedCount.toLocaleString()} selected release${alreadyQueuedCount === 1 ? ' is' : 's are'} already queued or downloading.`,
          );
        } else {
          setQueueNotice('All selected releases are already downloaded.');
        }
      } else {
        const skipDetail = formatQueueSkipBreakdown(
          alreadyQueuedCount,
          alreadyDownloadedCount,
          skippedCount,
        );
        const priorityPhrase = isPriority ? ' as Up Next (front of queue)' : ' for download';
        const promotedExtra =
          promotedCount > 0
            ? ` and moved ${promotedCount.toLocaleString()} waiting to Up Next`
            : '';
        setQueueNotice(
          skipDetail
            ? `Queued ${queuedCount.toLocaleString()} release${queuedCount === 1 ? '' : 's'}${priorityPhrase}${promotedExtra} (${skipDetail}).`
            : `Queued ${queuedCount.toLocaleString()} release${queuedCount === 1 ? '' : 's'}${priorityPhrase}${promotedExtra}.`,
        );
      }
      if (clearSelection) {
        setSelectedCatalogIds(new Set());
      }
      await loadCatalog(true);
    } catch (err) {
      setQueueNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (ids.length === 1) {
        setQueueingIds((prev) => {
          const next = new Set(prev);
          next.delete(ids[0]);
          return next;
        });
      } else {
        setQueueingBulk(false);
      }
    }
  };

  const handleBatchOutdatedAction = async (
    action: 'upgrade_local' | 'download_remote',
    priority = false,
  ) => {
    try {
      const outdatedUrl = effectiveDeviceId
        ? `/api/items/outdated?deviceId=${encodeURIComponent(effectiveDeviceId)}`
        : '/api/items/outdated';
      const res = await fetch(outdatedUrl);
      const parsed = await readJsonSafely<OutdatedInstalledSummary>(res);
      if (!parsed.ok || !parsed.data) {
        setQueueNotice(parsed.errorMessage || 'Failed to inspect outdated installed games.');
        return;
      }
      if (action === 'upgrade_local') {
        if (parsed.data.localReadyIds.length === 0) {
          setQueueNotice('No local ROM updates are ready to stream yet — download remote updates first.');
          return;
        }
        const metaMap = new Map(knownItemMetaMap);
        for (const entry of parsed.data.items) {
          if (entry.updateState === 'update_ready_local') {
            metaMap.set(entry.id, {
              title: entry.title,
              systemName: entry.systemName,
              previousInstalledFilename: entry.installedFilename,
            });
          }
        }
        if (sdRootHandle || fsSupport.supported) {
          await installer.upgradeOutdatedItems(
            parsed.data.localReadyIds,
            currentSmartFilterContext,
            metaMap,
          );
        } else {
          await installer.openReviewQueue(
            parsed.data.localReadyIds,
            currentSmartFilterContext,
            metaMap,
          );
        }
        return;
      }

      if (parsed.data.remoteOnlyIds.length === 0) {
        setQueueNotice('All outdated installed games already have their latest files downloaded locally.');
        return;
      }
      await handleQueueIds(parsed.data.remoteOnlyIds, false, undefined, { priority });
    } catch (err) {
      setQueueNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenFilteredDownloadConfirm = async () => {
    if (filteredDownloadConfirm.open && !filteredDownloadConfirm.loading) {
      setPreviewingReadyToQueue(false);
      setFilteredDownloadConfirm((prev) => ({ ...prev, open: false }));
      return;
    }
    setPreviewingReadyToQueue(false);
    setFilteredDownloadConfirm({
      open: true,
      loading: true,
      queueableIds: [],
      alreadyDownloadedCount: 0,
      alreadyQueuedCount: 0,
      estimatedQueueBytes: 0,
      error: null,
    });
    try {
      const qs = buildCatalogSearchParams(1, 0);
      const res = await fetch(`/api/items/ids?${qs.toString()}`);
      const parsed = await readJsonSafely<{
        queueableIds?: number[];
        alreadyDownloadedCount?: number;
        alreadyQueuedCount?: number;
        estimatedQueueBytes?: number;
        error?: string;
      }>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || `Failed to inspect filtered releases (HTTP ${res.status})`);
      }
      setFilteredDownloadConfirm({
        open: true,
        loading: false,
        queueableIds: parsed.data.queueableIds || [],
        alreadyDownloadedCount: parsed.data.alreadyDownloadedCount || 0,
        alreadyQueuedCount: parsed.data.alreadyQueuedCount || 0,
        estimatedQueueBytes: parsed.data.estimatedQueueBytes || 0,
        error: null,
      });
    } catch (err) {
      setFilteredDownloadConfirm((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  };

  const handleConfirmDownloadFiltered = async (priority = false) => {
    if (!onQueueDownload || queueingBulk || filteredDownloadConfirm.queueableIds.length === 0) return;
    const wasPreviewing = previewingReadyToQueue;
    const previewChangedQuery =
      wasPreviewing &&
      (effectiveCatalogQueryFilters.statuses.join(',') !== statuses.join(',') ||
        effectiveCatalogQueryFilters.downloadedFilter !== downloadedFilter);
    setQueueingBulk(true);
    setQueueNotice(null);
    try {
      const outcome = await onQueueDownload({
        filters: buildFilterPayload(),
        priority: priority ? true : undefined,
      });
      const queuedCount = outcome?.queuedCount ?? filteredDownloadConfirm.queueableIds.length;
      const alreadyQueuedCount =
        outcome?.alreadyQueuedCount ?? filteredDownloadConfirm.alreadyQueuedCount;
      const alreadyDownloadedCount =
        outcome?.alreadyDownloadedCount ?? filteredDownloadConfirm.alreadyDownloadedCount;
      const skippedCount =
        outcome?.skippedCount ?? alreadyQueuedCount + alreadyDownloadedCount;
      const shouldClearManualReadyFilter = shouldClearReadyToQueueStatusAfterQueueAll(
        statuses,
        queuedCount,
      );
      setPreviewingReadyToQueue(false);
      setFilteredDownloadConfirm((prev) => ({ ...prev, open: false }));
      if (shouldClearManualReadyFilter) {
        setStatuses([]);
      }
      if (queuedCount === 0) {
        if (alreadyQueuedCount > 0 && alreadyDownloadedCount > 0) {
          setQueueNotice(
            `No new downloads queued — ${alreadyQueuedCount.toLocaleString()} already queued/downloading and ${alreadyDownloadedCount.toLocaleString()} already downloaded.`,
          );
        } else if (alreadyQueuedCount > 0) {
          setQueueNotice(
            `All ${alreadyQueuedCount.toLocaleString()} matching release${alreadyQueuedCount === 1 ? ' is' : 's are'} already queued or downloading.`,
          );
        } else {
          setQueueNotice('All matching releases are already downloaded.');
        }
      } else {
        const skipDetail = formatQueueSkipBreakdown(
          alreadyQueuedCount,
          alreadyDownloadedCount,
          skippedCount,
        );
        const estLabel =
          filteredDownloadConfirm.estimatedQueueBytes > 0
            ? ` (~${formatBytes(filteredDownloadConfirm.estimatedQueueBytes)})`
            : '';
        const priorityPhrase = priority ? ' as Up Next (front of queue)' : ' for download';
        setQueueNotice(
          skipDetail
            ? `Queued ${queuedCount.toLocaleString()} filtered release${queuedCount === 1 ? '' : 's'}${estLabel}${priority ? ' as Up Next' : ''} (${skipDetail}).`
            : `Queued ${queuedCount.toLocaleString()} filtered release${queuedCount === 1 ? '' : 's'}${estLabel}${priorityPhrase}.`,
        );
      }
      // If preview mode exited or manual ready_to_queue was cleared, React's filter effect
      // immediately loads the restored view cleanly without flashing a 0-item empty list.
      if (!previewChangedQuery && !shouldClearManualReadyFilter) {
        await loadCatalog(true);
      }
    } catch (err) {
      setFilteredDownloadConfirm((prev) => ({
        ...prev,
        error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setQueueingBulk(false);
    }
  };

  const handleEvictCatalogLocalFiles = async (
    ids: number[],
    options?: { ignoreInSync?: boolean; clearSelection?: boolean; extraIgnoreIds?: number[] },
  ): Promise<EvictLocalFilesResult | undefined> => {
    if (ids.length === 0) return undefined;
    const EVICT_BATCH_SIZE = 150;
    setEvictingLocalFiles(true);
    setEvictProgress(ids.length > EVICT_BATCH_SIZE ? { done: 0, total: ids.length } : null);
    const aggregated: EvictLocalFilesResult = {
      evictedItemsCount: 0,
      deletedFilesCount: 0,
      freedBytes: 0,
      skippedActiveIds: [],
      ignoredInSyncCount: 0,
      items: [],
    };
    let processedCount = 0;
    try {
      for (let offset = 0; offset < ids.length; offset += EVICT_BATCH_SIZE) {
        const batch = ids.slice(offset, offset + EVICT_BATCH_SIZE);
        const batchStartedAt = performance.now();
        let res: Response;
        try {
          res = await fetch('/api/items/evict-files', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'rgt-sync',
            },
            body: JSON.stringify({
              ids: batch,
              ignoreInSync: options?.ignoreInSync === true,
            }),
          });
        } catch (netErr) {
          const report = buildNetworkErrorReport({
            action: 'Free Space',
            method: 'POST',
            endpoint: '/api/items/evict-files',
            error: netErr,
            durationMs: performance.now() - batchStartedAt,
          });
          onReportError?.(report);
          throw netErr;
        }
        const parsed = await readJsonSafely<EvictLocalFilesResult & { error?: string }>(res);
        const batchDurationMs = performance.now() - batchStartedAt;
        if (!parsed.ok || !parsed.data) {
          const errMsg = parsed.data?.error || parsed.errorMessage || `HTTP ${res.status}`;
          onReportError?.(
            buildHttpErrorReport({
              action: 'Free Space',
              method: 'POST',
              endpoint: '/api/items/evict-files',
              parsed,
              durationMs: batchDurationMs,
              fallbackMessage: errMsg,
            }),
          );
          const partialPrefix =
            aggregated.evictedItemsCount > 0
              ? `Partially freed ${formatBytes(aggregated.freedBytes)} from ${aggregated.evictedItemsCount.toLocaleString()} games before error: `
              : 'Could not free local disk space: ';
          setQueueNotice(`${partialPrefix}${errMsg}`);
          if (aggregated.evictedItemsCount > 0) {
            await Promise.all([loadCatalog(false, { softRefresh: true }), onRefreshStatus()]);
          }
          throw new Error(errMsg);
        }
        recordClientHttpTrace({
          method: 'POST',
          endpoint: '/api/items/evict-files',
          status: res.status,
          ok: true,
          durationMs: batchDurationMs,
          action: 'Free Space',
        });
        const batchData = parsed.data;
        aggregated.evictedItemsCount += batchData.evictedItemsCount;
        aggregated.deletedFilesCount += batchData.deletedFilesCount;
        aggregated.freedBytes += batchData.freedBytes;
        aggregated.ignoredInSyncCount += batchData.ignoredInSyncCount;
        if (batchData.skippedActiveIds.length > 0) {
          aggregated.skippedActiveIds.push(...batchData.skippedActiveIds);
        }
        if (activeDetailItem) {
          const updatedActive = batchData.items.find((u) => u.id === activeDetailItem.id);
          if (updatedActive) {
            setActiveDetailItem(updatedActive);
          }
        }
        if (ids.length <= EVICT_BATCH_SIZE) {
          aggregated.items = batchData.items;
        }
        processedCount += batch.length;
        if (ids.length > EVICT_BATCH_SIZE) {
          setEvictProgress({ done: processedCount, total: ids.length });
        }
      }
      if (options?.ignoreInSync) {
        const remainingToIgnore = collectRemainingSelectedIdsForIgnore(
          options.extraIgnoreIds ?? [],
          ids,
          aggregated.skippedActiveIds,
        );
        if (remainingToIgnore.length > 0) {
          const extraIgnored = await handleBulkSetSyncOverride(remainingToIgnore, 'ignore', {
            skipReload: true,
          });
          aggregated.ignoredInSyncCount += extraIgnored;
        }
      }
      if (options?.clearSelection) {
        setSelectedCatalogIds(new Set());
        setSelectedStatusById(new Map());
        setConfirmBulkEvict(false);
        setBulkEvictIgnoreInSync(false);
      }
      const freedText = aggregated.freedBytes > 0 ? formatBytes(aggregated.freedBytes) : null;
      const ignoreSuffix =
        aggregated.ignoredInSyncCount > 0
          ? ` · ${aggregated.ignoredInSyncCount.toLocaleString()} ignored in Auto-Sync`
          : '';
      const skippedSuffix =
        aggregated.skippedActiveIds.length > 0
          ? ` (${aggregated.skippedActiveIds.length} actively downloading skipped)`
          : '';
      setQueueNotice(
        freedText
          ? `Freed ${freedText} from ${aggregated.evictedItemsCount.toLocaleString()} game${
              aggregated.evictedItemsCount === 1 ? '' : 's'
            } (metadata & install history preserved${ignoreSuffix})${skippedSuffix}.`
          : `Removed local files from ${aggregated.evictedItemsCount.toLocaleString()} game${
              aggregated.evictedItemsCount === 1 ? '' : 's'
            } (metadata & install history preserved${ignoreSuffix})${skippedSuffix}.`,
      );
      await Promise.all([loadCatalog(false, { softRefresh: true }), onRefreshStatus()]);
      return aggregated;
    } finally {
      setEvictingLocalFiles(false);
      setEvictProgress(null);
    }
  };

  const handleDeleteCatalogItems = async (ids: number[]) => {
    if (ids.length === 0) return;
    setDeletingKey(ids.length === 1 ? `item-${ids[0]}` : 'catalog-bulk');
    try {
      const res = await fetch('/api/items', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ ids }),
      });
      if (res.ok) {
        setSelectedCatalogIds(new Set());
        setConfirmCatalogBulk(false);
        setConfirmBulkEvict(false);
        if (activeDetailItem && ids.includes(activeDetailItem.id)) {
          closeDetailDrawer();
        }
        await Promise.all([loadCatalog(false, { softRefresh: true }), loadCollections(), onRefreshStatus()]);
      }
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteFsPaths = async (paths: string[]) => {
    if (paths.length === 0) return;
    setDeletingKey(paths.length === 1 ? `fs-${paths[0]}` : 'fs-bulk');
    try {
      const res = await fetch('/api/fs/entry', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ paths }),
      });
      if (res.ok) {
        setSelectedFsPaths(new Set());
        setConfirmFsBulk(false);
        await Promise.all([loadFsTree(fsPath), onRefreshStatus()]);
      }
    } finally {
      setDeletingKey(null);
    }
  };

  const allCatalogSelected = items.length > 0 && items.every((i) => selectedCatalogIds.has(i.id));
  const toggleAllCatalog = () => {
    setConfirmCatalogBulk(false);
    if (allCatalogSelected) {
      setSelectedCatalogIds(new Set());
    } else {
      setSelectedCatalogIds(new Set(items.map((i) => i.id)));
    }
  };

  const toggleCatalogItem = (id: number) => {
    setConfirmCatalogBulk(false);
    setSelectedCatalogIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllFsVisible = (visibleNodes: FsTreeNode[]) => {
    setConfirmFsBulk(false);
    const allSelected =
      visibleNodes.length > 0 && visibleNodes.every((n) => selectedFsPaths.has(n.relativePath));
    if (allSelected) {
      setSelectedFsPaths(new Set());
    } else {
      setSelectedFsPaths(new Set(visibleNodes.map((n) => n.relativePath)));
    }
  };

  const toggleFsNode = (relPath: string) => {
    setConfirmFsBulk(false);
    setSelectedFsPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const systemOptions = useMemo<FilterDropdownOption[]>(() => {
    const counts = facets.counts?.systems;
    const selectedSet = new Set(systems);
    return status.systems
      .map((sys) => {
        const filteredCount = counts
          ? (counts[sys.systemName] ?? counts[sys.systemName.toLowerCase()] ?? 0)
          : sys.totalItems;
        return {
          value: sys.systemName,
          label: sys.systemName,
          count: filteredCount,
        };
      })
      .filter((opt) => !counts || opt.count > 0 || selectedSet.has(opt.value));
  }, [status.systems, facets.counts?.systems, systems]);

  const tagOptions = useMemo<FilterDropdownOption[]>(
    () =>
      facets.tags.map((val) => ({
        value: val,
        label: val,
        count: facets.counts?.tags?.[val],
      })),
    [facets.tags, facets.counts],
  );

  const genreOptions = useMemo<FilterDropdownOption[]>(
    () =>
      facets.genres.map((val) => ({
        value: val,
        label: val,
        count: facets.counts?.genres?.[val],
      })),
    [facets.genres, facets.counts],
  );

  const regionOptions = useMemo<FilterDropdownOption[]>(
    () =>
      facets.regions.map((val) => ({
        value: val,
        label: val,
        count: facets.counts?.regions?.[val],
      })),
    [facets.regions, facets.counts],
  );

  const languageOptions = useMemo<FilterDropdownOption[]>(
    () =>
      facets.languages.map((val) => ({
        value: val,
        label: val,
        count: facets.counts?.languages?.[val],
      })),
    [facets.languages, facets.counts],
  );

  const sourceOptions = useMemo<FilterDropdownOption[]>(
    () =>
      facets.sources.map((val) => ({
        value: val,
        label: val,
        count: facets.counts?.sources?.[val],
      })),
    [facets.sources, facets.counts],
  );

  const handleStatusesChange = useCallback(
    (next: string[]) => {
      setStatuses(next);
      if (next.length > 0 && downloadedFilter === 'only') {
        setDownloadedFilter('all');
      }
    },
    [downloadedFilter],
  );

  const isViewingReadyToQueueOnly =
    statuses.length === 1 && statuses[0] === 'ready_to_queue';

  const statusOptions = useMemo<FilterDropdownOption[]>(() => {
    const counts = facets.counts?.statuses;
    const base: FilterDropdownOption[] = [
      {
        value: 'ready_to_queue',
        label: 'Ready to Queue (Not Queued)',
        count: counts ? (counts.ready_to_queue ?? 0) : undefined,
      },
      {
        value: 'needs_retry',
        label: 'Needs Attention (Failed & Partial)',
        count: counts ? (counts.needs_retry ?? 0) : status.totals.failedItems,
      },
      {
        value: 'partial',
        label: 'Partial',
        count: counts ? (counts.partial ?? 0) : undefined,
      },
      {
        value: 'failed',
        label: 'Failed',
        count: counts ? (counts.failed ?? 0) : undefined,
      },
    ];
    if ((counts?.queued ?? 0) > 0 || statuses.includes('queued')) {
      base.push({ value: 'queued', label: 'Queued', count: counts?.queued });
    }
    if ((counts?.downloading ?? 0) > 0 || statuses.includes('downloading')) {
      base.push({ value: 'downloading', label: 'Downloading', count: counts?.downloading });
    }
    return base;
  }, [facets.counts, status.totals.failedItems, statuses]);

  const activeFilterTokens = useMemo(() => {
    const tokens: {
      key: string;
      groupLabel: string;
      valueLabel: string;
      matchAll: boolean;
      onRemove: () => void;
    }[] = [];

    const trimmedSearch = search.trim();
    if (trimmedSearch) {
      tokens.push({
        key: 'search',
        groupLabel: 'Search',
        valueLabel: `"${trimmedSearch}"`,
        matchAll: false,
        onRemove: () => setSearch(''),
      });
    }

    for (const val of systems) {
      tokens.push({
        key: `sys:${val}`,
        groupLabel: 'System',
        valueLabel: val,
        matchAll: false,
        onRemove: () => setSystems((prev) => prev.filter((v) => v !== val)),
      });
    }

    for (const val of tags) {
      tokens.push({
        key: `tag:${val}`,
        groupLabel: 'Type',
        valueLabel: val,
        matchAll: tagsMode === 'all' && tags.length > 1,
        onRemove: () => setTags((prev) => prev.filter((v) => v !== val)),
      });
    }

    for (const val of genres) {
      tokens.push({
        key: `genre:${val}`,
        groupLabel: 'Genre',
        valueLabel: val,
        matchAll: genresMode === 'all' && genres.length > 1,
        onRemove: () => setGenres((prev) => prev.filter((v) => v !== val)),
      });
    }

    for (const val of regions) {
      tokens.push({
        key: `region:${val}`,
        groupLabel: 'Region',
        valueLabel: val,
        matchAll: regionsMode === 'all' && regions.length > 1,
        onRemove: () => setRegions((prev) => prev.filter((v) => v !== val)),
      });
    }

    for (const val of languages) {
      tokens.push({
        key: `lang:${val}`,
        groupLabel: 'Language',
        valueLabel: val,
        matchAll: languagesMode === 'all' && languages.length > 1,
        onRemove: () => setLanguages((prev) => prev.filter((v) => v !== val)),
      });
    }

    for (const val of sources) {
      tokens.push({
        key: `source:${val}`,
        groupLabel: 'Source',
        valueLabel: val,
        matchAll: sourcesMode === 'all' && sources.length > 1,
        onRemove: () => setSources((prev) => prev.filter((v) => v !== val)),
      });
    }

    if (downloadedFilter === 'only') {
      tokens.push({
        key: 'downloaded',
        groupLabel: 'Download',
        valueLabel: 'Downloaded',
        matchAll: false,
        onRemove: () => setDownloadedFilter('all'),
      });
    } else if (downloadedFilter === 'exclude') {
      tokens.push({
        key: 'downloaded',
        groupLabel: 'Download',
        valueLabel: 'Not Downloaded',
        matchAll: false,
        onRemove: () => setDownloadedFilter('all'),
      });
    }

    for (const val of statuses) {
      tokens.push({
        key: `status:${val}`,
        groupLabel: 'Status',
        valueLabel: STATUS_LABELS[val] || val,
        matchAll: false,
        onRemove: () => setStatuses((prev) => prev.filter((v) => v !== val)),
      });
    }

    if (installedFilter === 'only') {
      tokens.push({
        key: 'installed',
        groupLabel: 'Install',
        valueLabel: 'Installed',
        matchAll: false,
        onRemove: () => setInstalledFilter('all'),
      });
    } else if (installedFilter === 'exclude') {
      tokens.push({
        key: 'installed',
        groupLabel: 'Install',
        valueLabel: 'Not Installed',
        matchAll: false,
        onRemove: () => setInstalledFilter('all'),
      });
    } else if (installedFilter === 'outdated') {
      tokens.push({
        key: 'installed',
        groupLabel: 'Install',
        valueLabel: 'Updates Available',
        matchAll: false,
        onRemove: () => setInstalledFilter('all'),
      });
    }

    if (syncRulesOnly) {
      tokens.push({
        key: 'syncRules',
        groupLabel: 'Sync Rules',
        valueLabel: formatSyncRuleScopeSummary(
          config.systemFilter,
          config.allowedReleaseTypes,
          config.genreFilterMode,
          config.genreFilterList,
        ),
        matchAll: false,
        onRemove: () => setSyncRulesOnly(false),
      });
    }

    if (favoriteOnly) {
      tokens.push({
        key: 'favoriteOnly',
        groupLabel: 'Curated',
        valueLabel: 'Favorites',
        matchAll: false,
        onRemove: () => setFavoriteOnly(false),
      });
    }

    if (collectionId !== null) {
      const col = collections.find((c) => c.id === collectionId);
      tokens.push({
        key: `collection:${collectionId}`,
        groupLabel: 'Collection',
        valueLabel: col ? col.name : `#${collectionId}`,
        matchAll: false,
        onRemove: () => {
          setCollectionId(null);
          setRenamingCollection(false);
          setConfirmDeleteCollection(false);
        },
      });
    }

    if (syncOverrideFilter === 'pin' || syncOverrideFilter === 'ignore') {
      tokens.push({
        key: `syncOverride:${syncOverrideFilter}`,
        groupLabel: 'Sync Override',
        valueLabel: syncOverrideFilter === 'pin' ? 'Pinned' : 'Ignored',
        matchAll: false,
        onRemove: () => setSyncOverrideFilter(null),
      });
    }

    if (ratingMode === 'unrated') {
      tokens.push({
        key: 'rating:unrated',
        groupLabel: 'Score',
        valueLabel: 'Unrated',
        matchAll: false,
        onRemove: () => {
          setRatingMode('all');
          setMinRating(null);
        },
      });
    } else if (minRating !== null) {
      tokens.push({
        key: `rating:min:${minRating}`,
        groupLabel: 'Score',
        valueLabel: `≥ ${formatUserRating(minRating)}★`,
        matchAll: false,
        onRemove: () => {
          setMinRating(null);
          setRatingMode('all');
        },
      });
    } else if (ratingMode === 'rated') {
      tokens.push({
        key: 'rating:rated',
        groupLabel: 'Score',
        valueLabel: 'Rated',
        matchAll: false,
        onRemove: () => setRatingMode('all'),
      });
    }

    return tokens;
  }, [
    search,
    systems,
    tags,
    tagsMode,
    genres,
    genresMode,
    regions,
    regionsMode,
    languages,
    languagesMode,
    sources,
    sourcesMode,
    downloadedFilter,
    statuses,
    installedFilter,
    syncRulesOnly,
    favoriteOnly,
    collectionId,
    collections,
    syncOverrideFilter,
    minRating,
    ratingMode,
    config.systemFilter,
    config.allowedReleaseTypes,
  ]);

  const activeCollection = useMemo(
    () => (collectionId !== null ? collections.find((c) => c.id === collectionId) ?? null : null),
    [collectionId, collections],
  );

  useEffect(() => {
    setRenamingCollection(false);
    setConfirmDeleteCollection(false);
  }, [collectionId]);

  const activeFilterCount = activeFilterTokens.length;
  const hasActiveFilters = activeFilterCount > 0;
  const secondaryFilterCount =
    genres.length +
    regions.length +
    languages.length +
    sources.length +
    statuses.length +
    (syncOverrideFilter === 'pin' || syncOverrideFilter === 'ignore' ? 1 : 0);

  const groupedActiveFilters = useMemo(() => {
    const groups: {
      key: string;
      groupLabel: string;
      valueLabel: string;
      matchAll?: boolean;
      exclude?: boolean;
      tooltip: string;
      onEdit?: () => void;
      onClear: () => void;
    }[] = [];

    const addMultiGroup = (opts: {
      key: string;
      singular: string;
      plural: string;
      values: string[];
      displayValues?: string[];
      matchMode?: FilterMatchMode;
      filterId: string;
      isSecondary?: boolean;
      onClear: () => void;
    }) => {
      if (opts.values.length === 0) return;
      const labels = opts.displayValues ?? opts.values;
      const groupLabel = labels.length === 1 ? opts.singular : opts.plural;
      const valueLabel =
        labels.length === 1
          ? labels[0]
          : labels.length === 2
            ? `${labels[0]}, ${labels[1]}`
            : `${labels.length} selected`;
      const isExclude = opts.matchMode === 'exclude';
      const isMatchAll = Boolean(opts.matchMode === 'all' && labels.length > 1);
      groups.push({
        key: opts.key,
        groupLabel,
        valueLabel,
        matchAll: isMatchAll,
        exclude: isExclude,
        tooltip: isExclude
          ? `${groupLabel} — excluding (${labels.length}): ${labels.join(', ')} — click to edit`
          : `${groupLabel} (${labels.length}): ${labels.join(', ')} — click to edit`,
        onEdit: () => {
          if (opts.isSecondary) setShowMoreFilters(true);
          setOpenFilterId(opts.filterId);
        },
        onClear: opts.onClear,
      });
    };

    const trimmedSearch = search.trim();
    if (trimmedSearch) {
      groups.push({
        key: 'search',
        groupLabel: 'Search',
        valueLabel: `"${trimmedSearch}"`,
        tooltip: `Search query: "${trimmedSearch}"`,
        onClear: () => setSearch(''),
      });
    }

    addMultiGroup({
      key: 'systems',
      singular: 'System',
      plural: 'Systems',
      values: systems,
      filterId: 'systems',
      onClear: () => setSystems([]),
    });

    addMultiGroup({
      key: 'tags',
      singular: 'Type',
      plural: 'Types',
      values: tags,
      matchMode: tagsMode,
      filterId: 'tags',
      onClear: () => {
        setTags([]);
        setTagsMode('any');
      },
    });

    addMultiGroup({
      key: 'genres',
      singular: 'Genre',
      plural: 'Genres',
      values: genres,
      matchMode: genresMode,
      filterId: 'genres',
      isSecondary: true,
      onClear: () => {
        setGenres([]);
        setGenresMode('any');
      },
    });

    addMultiGroup({
      key: 'regions',
      singular: 'Region',
      plural: 'Regions',
      values: regions,
      matchMode: regionsMode,
      filterId: 'regions',
      isSecondary: true,
      onClear: () => {
        setRegions([]);
        setRegionsMode('any');
      },
    });

    addMultiGroup({
      key: 'languages',
      singular: 'Language',
      plural: 'Languages',
      values: languages,
      matchMode: languagesMode,
      filterId: 'languages',
      isSecondary: true,
      onClear: () => {
        setLanguages([]);
        setLanguagesMode('any');
      },
    });

    addMultiGroup({
      key: 'sources',
      singular: 'Source',
      plural: 'Sources',
      values: sources,
      matchMode: sourcesMode,
      filterId: 'sources',
      isSecondary: true,
      onClear: () => {
        setSources([]);
        setSourcesMode('any');
      },
    });

    addMultiGroup({
      key: 'statuses',
      singular: 'Status',
      plural: 'Statuses',
      values: statuses,
      displayValues: statuses.map((s) => STATUS_LABELS[s] || s),
      filterId: 'statuses',
      isSecondary: true,
      onClear: () => setStatuses([]),
    });

    if (downloadedFilter === 'only' || downloadedFilter === 'exclude') {
      const label = downloadedFilter === 'only' ? 'Downloaded' : 'Not Downloaded';
      groups.push({
        key: 'downloaded',
        groupLabel: 'Local',
        valueLabel: label,
        tooltip: `Local download filter: ${label}`,
        onClear: () => setDownloadedFilter('all'),
      });
    }

    if (installedFilter === 'only' || installedFilter === 'exclude' || installedFilter === 'outdated') {
      const label =
        installedFilter === 'only'
          ? 'Installed'
          : installedFilter === 'exclude'
            ? 'Not Installed'
            : 'Updates Available';
      groups.push({
        key: 'installed',
        groupLabel: 'Device',
        valueLabel: label,
        tooltip: `Device install filter: ${label}`,
        onClear: () => setInstalledFilter('all'),
      });
    }

    if (syncRulesOnly) {
      const summary = formatSyncRuleScopeSummary(
        config.systemFilter,
        config.allowedReleaseTypes,
        config.genreFilterMode,
        config.genreFilterList,
      );
      groups.push({
        key: 'syncRules',
        groupLabel: 'Sync Rules',
        valueLabel: summary,
        tooltip: `Matching Sync Rules: ${summary}`,
        onClear: () => setSyncRulesOnly(false),
      });
    }

    if (favoriteOnly) {
      groups.push({
        key: 'favoriteOnly',
        groupLabel: 'Curated',
        valueLabel: 'Favorites',
        tooltip: 'Showing favorited releases only',
        onClear: () => setFavoriteOnly(false),
      });
    }

    if (collectionId !== null) {
      const col = collections.find((c) => c.id === collectionId);
      const name = col ? col.name : `#${collectionId}`;
      groups.push({
        key: `collection:${collectionId}`,
        groupLabel: 'Collection',
        valueLabel: name,
        tooltip: `Collection: ${name}`,
        onClear: () => {
          setCollectionId(null);
          setRenamingCollection(false);
          setConfirmDeleteCollection(false);
        },
      });
    }

    if (syncOverrideFilter === 'pin' || syncOverrideFilter === 'ignore') {
      const label = syncOverrideFilter === 'pin' ? 'Pinned' : 'Ignored';
      groups.push({
        key: `syncOverride:${syncOverrideFilter}`,
        groupLabel: 'Override',
        valueLabel: label,
        tooltip: `Sync override filter: ${label}`,
        onEdit: () => setShowMoreFilters(true),
        onClear: () => setSyncOverrideFilter(null),
      });
    }

    if (ratingMode === 'unrated') {
      groups.push({
        key: 'rating:unrated',
        groupLabel: 'Score',
        valueLabel: 'Unrated',
        tooltip: 'Showing unrated games only — click to adjust',
        onEdit: () => setOpenFilterId('rating'),
        onClear: () => {
          setRatingMode('all');
          setMinRating(null);
        },
      });
    } else if (minRating !== null) {
      const scoreText = formatUserRating(minRating);
      groups.push({
        key: `rating:min:${scoreText}`,
        groupLabel: 'Score',
        valueLabel: `≥ ${scoreText}★`,
        tooltip: `Users Score at least ${scoreText} / 5.0 — click to adjust`,
        onEdit: () => setOpenFilterId('rating'),
        onClear: () => {
          setMinRating(null);
          setRatingMode('all');
        },
      });
    } else if (ratingMode === 'rated') {
      groups.push({
        key: 'rating:rated',
        groupLabel: 'Score',
        valueLabel: 'Rated',
        tooltip: 'Showing games with a Users Score — click to adjust',
        onEdit: () => setOpenFilterId('rating'),
        onClear: () => setRatingMode('all'),
      });
    }

    return groups;
  }, [
    search,
    systems,
    tags,
    tagsMode,
    genres,
    genresMode,
    regions,
    regionsMode,
    languages,
    languagesMode,
    sources,
    sourcesMode,
    downloadedFilter,
    statuses,
    installedFilter,
    syncRulesOnly,
    favoriteOnly,
    collectionId,
    collections,
    syncOverrideFilter,
    minRating,
    ratingMode,
    config.systemFilter,
    config.allowedReleaseTypes,
  ]);

  const hasMountedFiltersRef = useRef(false);

  useEffect(() => {
    if (!hasMountedFiltersRef.current) {
      hasMountedFiltersRef.current = true;
      return;
    }
    if (activeFilterCount >= 3) {
      reportAchievementEvent('filter_combo', activeFilterCount);
    }
  }, [activeFilterCount]);

  const clearCatalogFilters = () => {
    setSearch('');
    setSystems([]);
    setStatuses([]);
    setDownloadedFilter('all');
    setInstalledFilter('all');
    setSyncRulesOnly(false);
    setFavoriteOnly(false);
    setCollectionId(null);
    setSyncOverrideFilter(null);
    setMinRating(null);
    setRatingMode('all');
    setTags([]);
    setTagsMode('any');
    setGenres([]);
    setGenresMode('any');
    setRegions([]);
    setRegionsMode('any');
    setLanguages([]);
    setLanguagesMode('any');
    setSources([]);
    setSourcesMode('any');
    setOpenFilterId(null);
    setRenamingCollection(false);
    setConfirmDeleteCollection(false);
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="relative crt-panel-living border border-crt-border bg-crt-surface rounded-md p-4 space-y-3">
        <div aria-hidden="true" className="crt-edge-beam">
          <span />
        </div>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-crt-bg border border-crt-border rounded-md self-start">
              <button
                type="button"
                onClick={() => setViewMode('catalog')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'catalog'
                    ? 'bg-crt-elevated text-crt-phosphor border border-crt-border-strong'
                    : 'text-crt-muted hover:text-crt-text border border-transparent'
                }`}
              >
                Indexed Catalog ({viewMode === 'catalog' ? totalItems : status.totals.totalCatalogItems})
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('stats');
                  reportAchievementEvent('catalog_stats_view');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'stats'
                    ? 'bg-crt-elevated text-crt-phosphor border border-crt-border-strong'
                    : 'text-crt-muted hover:text-crt-text border border-transparent'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                <span>Stats</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('filesystem')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === 'filesystem'
                    ? 'bg-crt-elevated text-crt-phosphor border border-crt-border-strong'
                    : 'text-crt-muted hover:text-crt-text border border-transparent'
                }`}
              >
                Local Disk Tree
              </button>
            </div>

            {viewMode === 'catalog' && (
              <div className="flex items-center gap-1 p-1 bg-crt-bg border border-crt-border rounded-md self-start">
                <button
                  type="button"
                  onClick={() => {
                    if (catalogLayout !== 'table') {
                      reportAchievementEvent('view_mode_grid');
                      reportAchievementEvent('view_mode_table');
                    }
                    setCatalogLayout('table');
                  }}
                  aria-label="Table view"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    catalogLayout === 'table'
                      ? 'bg-crt-elevated text-crt-phosphor border border-crt-border-strong'
                      : 'text-crt-muted hover:text-crt-text border border-transparent'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  Table
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (catalogLayout !== 'grid') {
                      reportAchievementEvent('view_mode_table');
                      reportAchievementEvent('view_mode_grid');
                    }
                    setCatalogLayout('grid');
                  }}
                  aria-label="Box-Art Grid view"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    catalogLayout === 'grid'
                      ? 'bg-crt-elevated text-crt-phosphor border border-crt-border-strong'
                      : 'text-crt-muted hover:text-crt-text border border-transparent'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  Grid
                </button>
              </div>
            )}
          </div>

          {viewMode === 'catalog' ? (
            <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
              {onQueueDownload && totalItems > 0 && queueableFilteredCount > 0 && (
                <button
                  type="button"
                  disabled={!status.auth.hasCompletedLogin}
                  aria-expanded={filteredDownloadConfirm.open}
                  onClick={() => void handleOpenFilteredDownloadConfirm()}
                  title={formatDownloadFilteredTooltip({
                    hasCompletedLogin: status.auth.hasCompletedLogin,
                    hasActiveFilters,
                    queueableCount: queueableFilteredCount,
                    totalMatching: totalItems,
                  })}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                    filteredDownloadConfirm.open
                      ? 'border-crt-phosphor bg-crt-phosphor/20 text-crt-phosphor'
                      : 'border-crt-phosphor/70 bg-crt-phosphor/12 text-crt-phosphor hover:bg-crt-phosphor/20'
                  }`}
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  <span className="tabular-nums">
                    {hasActiveFilters
                      ? `Download Filtered (${queueableFilteredCount.toLocaleString()})`
                      : `Download All (${queueableFilteredCount.toLocaleString()})`}
                  </span>
                </button>
              )}
              {totalItems > 0 && selectedCatalogIds.size < totalItems && (
                <button
                  type="button"
                  disabled={selectingAllMatching}
                  onClick={() => void handleSelectAllMatching()}
                  title={
                    hasActiveFilters
                      ? `Select all ${totalItems.toLocaleString()} catalog releases matching your active filters across all pages`
                      : `Select all ${totalItems.toLocaleString()} indexed catalog releases across all pages`
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text hover:border-crt-border-strong rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {selectingAllMatching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  ) : null}
                  <span className="tabular-nums">
                    Select All ({totalItems.toLocaleString()})
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadCatalog(false, { softRefresh: true })}
                aria-label="Refresh catalog"
                title="Reload this view and filter counts from your local database (does not fetch new games from RetroGameTalk)"
                className="inline-flex items-center justify-center h-8 w-8 text-xs border border-crt-border bg-crt-bg hover:bg-crt-elevated text-crt-muted hover:text-crt-text rounded transition-colors shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          ) : viewMode === 'filesystem' ? (
            <div className="flex items-center gap-2 self-start lg:self-auto">
              <button
                type="button"
                disabled={fsLoading || fsArchiveLoading}
                onClick={() => {
                  if (fsArchivePath) {
                    void openFsArchive(fsArchivePath);
                  } else {
                    void loadFsTree(fsPath);
                  }
                }}
                title={
                  fsArchivePath
                    ? 'Re-read this archive from local disk'
                    : 'Re-scan this folder on local disk for file changes'
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-border bg-crt-bg hover:bg-crt-elevated hover:border-crt-border-strong text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 ${fsLoading || fsArchiveLoading ? 'animate-spin' : ''}`}
                />
                <span>Rescan Disk</span>
              </button>
            </div>
          ) : (
            <div className="text-xs font-mono text-crt-muted">
              D3 growth, velocity &amp; system coverage insights
            </div>
          )}
        </div>

        {/* Catalog Filter Rows */}
        {viewMode === 'catalog' && (
          <div className="space-y-2.5 pt-2.5 border-t border-crt-border">
            {/* Row 2: Search, Primary Facets, Progressive Disclosure & Sort */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-3.5 w-3.5 text-crt-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && onEasterEggEffect) {
                      const submittedEffect = matchSecretSearch(search, { submitted: true });
                      if (submittedEffect && submittedEffect !== 'askew') {
                        e.preventDefault();
                        lastSecretQueryRef.current = normalizeSecretQuery(search);
                        onEasterEggEffect(submittedEffect);
                      }
                    }
                  }}
                  placeholder="Search title, publisher, file..."
                  className={`w-full pl-8 ${search ? 'pr-7' : 'pr-3'} py-1.5 text-xs bg-crt-bg border rounded text-crt-text placeholder:text-crt-muted focus:outline-none focus:border-crt-phosphor ${
                    search.trim() ? 'border-crt-phosphor/60' : 'border-crt-border'
                  }`}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search query"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-crt-muted hover:text-crt-text p-0.5 rounded cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <MultiSelectFilterDropdown
                id="systems"
                label="Systems"
                allLabel="All Systems"
                options={systemOptions}
                selected={systems}
                onChange={setSystems}
                open={openFilterId === 'systems'}
                onOpenChange={(open) => setOpenFilterId(open ? 'systems' : null)}
                searchPlaceholder="Filter consoles..."
              />

              <MultiSelectFilterDropdown
                id="tags"
                label="Types"
                allLabel="All Types"
                options={tagOptions}
                selected={tags}
                onChange={setTags}
                matchMode={tagsMode}
                onMatchModeChange={setTagsMode}
                open={openFilterId === 'tags'}
                onOpenChange={(open) => setOpenFilterId(open ? 'tags' : null)}
                searchPlaceholder="Filter ROM types..."
              />

              <button
                type="button"
                aria-expanded={showMoreFilters}
                onClick={() => setShowMoreFilters((prev) => !prev)}
                title={
                  showMoreFilters
                    ? 'Hide additional metadata filters (Genres, Regions, Languages, Sources, Status)'
                    : 'Show additional metadata filters (Genres, Regions, Languages, Sources, Status)'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  secondaryFilterCount > 0
                    ? 'bg-crt-phosphor/12 text-crt-phosphor border-crt-phosphor/55 font-medium'
                    : showMoreFilters
                      ? 'bg-crt-elevated text-crt-text border-crt-border-strong'
                      : 'bg-crt-bg text-crt-muted border-crt-border hover:border-crt-border-strong hover:text-crt-text'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                <span>More Filters</span>
                {secondaryFilterCount > 0 && (
                  <span className="font-mono text-[11px] tabular-nums">
                    ({secondaryFilterCount})
                  </span>
                )}
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform ${
                    showMoreFilters ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <select
                value={sort}
                onChange={(e) => setSort(normalizeCatalogSort(e.target.value))}
                aria-label="Sort catalog releases"
                className={`px-2.5 py-1.5 text-xs bg-crt-bg border rounded focus:outline-none focus:border-crt-phosphor shrink-0 cursor-pointer ${
                  sort !== DEFAULT_CATALOG_SORT
                    ? 'border-crt-phosphor/60 text-crt-phosphor font-medium'
                    : 'border-crt-border text-crt-text hover:border-crt-border-strong'
                }`}
              >
                {CATALOG_SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Progressive Disclosure Tray: Secondary Metadata & Sync Override Filters */}
            {showMoreFilters && (
              <div className="rounded-md border border-crt-border/80 bg-crt-bg/65 px-3 py-2 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-mono uppercase tracking-wider text-crt-muted/80 mr-0.5 whitespace-nowrap shrink-0">
                  Metadata
                </span>

                <MultiSelectFilterDropdown
                  id="genres"
                  label="Genres"
                  allLabel="All Genres"
                  options={genreOptions}
                  selected={genres}
                  onChange={setGenres}
                  matchMode={genresMode}
                  onMatchModeChange={setGenresMode}
                  open={openFilterId === 'genres'}
                  onOpenChange={(open) => setOpenFilterId(open ? 'genres' : null)}
                  searchPlaceholder="Filter genres..."
                />

                <MultiSelectFilterDropdown
                  id="regions"
                  label="Regions"
                  allLabel="All Regions"
                  options={regionOptions}
                  selected={regions}
                  onChange={setRegions}
                  matchMode={regionsMode}
                  onMatchModeChange={setRegionsMode}
                  open={openFilterId === 'regions'}
                  onOpenChange={(open) => setOpenFilterId(open ? 'regions' : null)}
                  searchPlaceholder="Filter regions..."
                />

                <MultiSelectFilterDropdown
                  id="languages"
                  label="Languages"
                  allLabel="All Languages"
                  options={languageOptions}
                  selected={languages}
                  onChange={setLanguages}
                  matchMode={languagesMode}
                  onMatchModeChange={setLanguagesMode}
                  open={openFilterId === 'languages'}
                  onOpenChange={(open) => setOpenFilterId(open ? 'languages' : null)}
                  searchPlaceholder="Filter languages..."
                />

                <MultiSelectFilterDropdown
                  id="sources"
                  label="Sources"
                  allLabel="All Sources"
                  options={sourceOptions}
                  selected={sources}
                  onChange={setSources}
                  matchMode={sourcesMode}
                  onMatchModeChange={setSourcesMode}
                  open={openFilterId === 'sources'}
                  onOpenChange={(open) => setOpenFilterId(open ? 'sources' : null)}
                  searchPlaceholder="Filter release sources..."
                />

                <MultiSelectFilterDropdown
                  id="statuses"
                  label="Status"
                  allLabel="All Statuses"
                  options={statusOptions}
                  selected={statuses}
                  onChange={handleStatusesChange}
                  open={openFilterId === 'statuses'}
                  onOpenChange={(open) => setOpenFilterId(open ? 'statuses' : null)}
                  showTotalOptionCount={false}
                  searchPlaceholder="Filter statuses..."
                />

                {((facets.counts?.syncOverrides?.pinned ?? 0) > 0 ||
                  syncOverrideFilter === 'pin') && (
                  <button
                    type="button"
                    aria-pressed={syncOverrideFilter === 'pin'}
                    onClick={() =>
                      setSyncOverrideFilter((prev) => (prev === 'pin' ? null : 'pin'))
                    }
                    title="Filter games pinned to always sync"
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      syncOverrideFilter === 'pin'
                        ? 'bg-crt-phosphor/15 text-crt-phosphor border-crt-phosphor/70 font-medium'
                        : 'bg-crt-surface text-crt-text border-crt-border hover:border-crt-border-strong'
                    }`}
                  >
                    <Pin className="h-3.5 w-3.5 shrink-0 text-crt-phosphor" />
                    <span>Pinned</span>
                    <span className="font-mono text-[11px] tabular-nums text-crt-muted">
                      ({(facets.counts?.syncOverrides?.pinned ?? 0).toLocaleString()})
                    </span>
                  </button>
                )}

                {((facets.counts?.syncOverrides?.ignored ?? 0) > 0 ||
                  syncOverrideFilter === 'ignore') && (
                  <button
                    type="button"
                    aria-pressed={syncOverrideFilter === 'ignore'}
                    onClick={() =>
                      setSyncOverrideFilter((prev) => (prev === 'ignore' ? null : 'ignore'))
                    }
                    title={
                      syncRulesOnly
                        ? 'Filter ignored releases that would otherwise match your Sync Rules'
                        : 'Filter games ignored by automatic sync'
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      syncOverrideFilter === 'ignore'
                        ? 'bg-crt-crimson/15 text-crt-crimson border-crt-crimson/70 font-medium'
                        : 'bg-crt-surface text-crt-text border-crt-border hover:border-crt-border-strong'
                    }`}
                  >
                    <Ban className="h-3.5 w-3.5 shrink-0 text-crt-crimson" />
                    <span>Ignored</span>
                    <span className="font-mono text-[11px] tabular-nums text-crt-muted">
                      ({(facets.counts?.syncOverrides?.ignored ?? 0).toLocaleString()})
                    </span>
                  </button>
                )}

                {secondaryFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setGenres([]);
                      setGenresMode('any');
                      setRegions([]);
                      setRegionsMode('any');
                      setLanguages([]);
                      setLanguagesMode('any');
                      setSources([]);
                      setSourcesMode('any');
                      setStatuses([]);
                      setSyncOverrideFilter(null);
                    }}
                    className="ml-auto text-[11px] font-mono text-crt-muted hover:text-crt-amber hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Reset extra
                  </button>
                )}
              </div>
            )}

            {/* Row 3: Unified Quick-Filter Tracks (Local · Device · Scope & Curated) */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Group 1: Local Download State Track */}
              <div
                role="group"
                aria-label="Filter by local download state"
                className="inline-flex items-center p-0.5 bg-crt-bg border border-crt-border rounded-md shrink-0"
              >
                <button
                  type="button"
                  aria-pressed={downloadedFilter === 'only'}
                  onClick={() => {
                    const next = toggleCatalogDownloadedFilter(downloadedFilter, 'only');
                    setDownloadedFilter(next);
                    if (next === 'only') {
                      setStatuses([]);
                    }
                  }}
                  title={
                    downloadedFilter === 'only'
                      ? 'Click to clear Downloaded filter and show all matching games'
                      : 'Show only matching games already downloaded locally'
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    downloadedFilter === 'only'
                      ? 'bg-crt-phosphor/16 text-crt-phosphor font-medium'
                      : 'text-crt-muted hover:text-crt-text hover:bg-crt-elevated/50'
                  }`}
                >
                  <Download className="h-3.5 w-3.5 shrink-0 opacity-85" />
                  <span>Downloaded</span>
                  {facets.counts?.downloaded && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        downloadedFilter === 'only' ? 'text-crt-phosphor/90' : 'text-crt-muted/80'
                      }`}
                    >
                      {facets.counts.downloaded.downloaded.toLocaleString()}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={downloadedFilter === 'exclude'}
                  onClick={() =>
                    setDownloadedFilter((prev) => toggleCatalogDownloadedFilter(prev, 'exclude'))
                  }
                  title={
                    downloadedFilter === 'exclude'
                      ? 'Click to clear Not Downloaded filter and show all matching games'
                      : 'Show all matching un-downloaded games (Available, Queued, Failed)'
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    downloadedFilter === 'exclude'
                      ? 'bg-crt-amber/16 text-crt-amber font-medium'
                      : 'text-crt-muted hover:text-crt-text hover:bg-crt-elevated/50'
                  }`}
                >
                  <span>Not Downloaded</span>
                  {facets.counts?.downloaded && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        downloadedFilter === 'exclude' ? 'text-crt-amber/90' : 'text-crt-muted/80'
                      }`}
                    >
                      {facets.counts.downloaded.notDownloaded.toLocaleString()}
                    </span>
                  )}
                </button>
              </div>

              {/* Group 2: Device Scope + Install State Track */}
              <div
                role="group"
                aria-label="Filter by storage device installation"
                className="inline-flex items-center p-0.5 bg-crt-bg border border-crt-border rounded-md shrink-0"
              >
                {deviceProfiles.length > 0 && (
                  <>
                    <CatalogDeviceScopeDropdown
                      embedded
                      devices={deviceProfiles}
                      mountedDeviceId={activeDeviceProfile?.id ?? null}
                      selectedDeviceId={selectedDeviceId}
                      onSelectDevice={(next) => {
                        if (next === 'any') {
                          setDeviceScopeSelection('any');
                        } else if (activeDeviceProfile && next === activeDeviceProfile.id) {
                          setDeviceScopeSelection('auto');
                        } else {
                          setDeviceScopeSelection(next);
                        }
                      }}
                      onManageDevices={() => onOpenDevicesDrawer?.()}
                    />
                    <span
                      aria-hidden="true"
                      className="h-4 w-px bg-crt-border/80 mx-0.5 shrink-0"
                    />
                  </>
                )}
                <button
                  type="button"
                  aria-pressed={installedFilter === 'only'}
                  onClick={() =>
                    setInstalledFilter((prev) => (prev === 'only' ? 'all' : 'only'))
                  }
                  title={
                    installedFilter === 'only'
                      ? 'Click to clear Installed filter and show all matching games'
                      : 'Show only matching games installed to the scoped storage device'
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    installedFilter === 'only'
                      ? 'bg-crt-phosphor/16 text-crt-phosphor font-medium'
                      : 'text-crt-muted hover:text-crt-text hover:bg-crt-elevated/50'
                  }`}
                >
                  {deviceProfiles.length === 0 && (
                    <HardDrive className="h-3.5 w-3.5 shrink-0 opacity-85" />
                  )}
                  <span>Installed</span>
                  {facets.counts?.installed && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        installedFilter === 'only' ? 'text-crt-phosphor/90' : 'text-crt-muted/80'
                      }`}
                    >
                      {facets.counts.installed.installed.toLocaleString()}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-pressed={installedFilter === 'exclude'}
                  onClick={() =>
                    setInstalledFilter((prev) => (prev === 'exclude' ? 'all' : 'exclude'))
                  }
                  title={
                    installedFilter === 'exclude'
                      ? 'Click to clear Not Installed filter and show all matching games'
                      : 'Show only matching games not yet installed to the scoped storage device'
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    installedFilter === 'exclude'
                      ? 'bg-crt-amber/16 text-crt-amber font-medium'
                      : 'text-crt-muted hover:text-crt-text hover:bg-crt-elevated/50'
                  }`}
                >
                  <span>Not Installed</span>
                  {facets.counts?.installed && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        installedFilter === 'exclude' ? 'text-crt-amber/90' : 'text-crt-muted/80'
                      }`}
                    >
                      {facets.counts.installed.notInstalled.toLocaleString()}
                    </span>
                  )}
                </button>
                {((facets.counts?.installed?.outdated ?? 0) > 0 ||
                  installedFilter === 'outdated') && (
                  <button
                    type="button"
                    aria-pressed={installedFilter === 'outdated'}
                    onClick={() =>
                      setInstalledFilter((prev) => (prev === 'outdated' ? 'all' : 'outdated'))
                    }
                    title={
                      installedFilter === 'outdated'
                        ? 'Click to clear Updates filter and show all matching games'
                        : 'Show installed games with newer local or RetroGameTalk versions available'
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      installedFilter === 'outdated'
                        ? 'bg-crt-amber/20 text-crt-amber font-medium'
                        : 'text-crt-amber/90 hover:text-crt-amber hover:bg-crt-amber/10'
                    }`}
                  >
                    <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Updates</span>
                    {facets.counts?.installed && (
                      <span className="font-mono text-[11px] tabular-nums">
                        {facets.counts.installed.outdated.toLocaleString()}
                      </span>
                    )}
                  </button>
                )}
              </div>

              {/* Group 3: Sync Rules & Curated (Favorites + Collections) */}
              <div className="flex flex-wrap items-center gap-2 xl:ml-auto">
                <button
                  type="button"
                  aria-pressed={syncRulesOnly}
                  onClick={() => setSyncRulesOnly((prev) => !prev)}
                  title={
                    syncRulesOnly
                      ? 'Click to clear Sync Rules filter and show all consoles and release types'
                      : `Show only releases matching active Sync Rules (${formatSyncRuleScopeSummary(
                          config.systemFilter,
                          config.allowedReleaseTypes,
                          config.genreFilterMode,
                          config.genreFilterList,
                        )})`
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    syncRulesOnly
                      ? 'bg-crt-phosphor/15 text-crt-phosphor border-crt-phosphor/65 font-medium'
                      : 'bg-crt-bg text-crt-muted border-crt-border hover:border-crt-border-strong hover:text-crt-text'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-85" />
                  <span>Sync Rules</span>
                  {typeof facets.counts?.syncRulesMatched === 'number' && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        syncRulesOnly ? 'text-crt-phosphor/90' : 'text-crt-muted/80'
                      }`}
                    >
                      {facets.counts.syncRulesMatched.toLocaleString()}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  aria-pressed={favoriteOnly}
                  aria-label={`Filter favorited games (${(facets.counts?.favorites ?? status.totals.favoriteItems ?? 0).toLocaleString()})`}
                  onClick={() => setFavoriteOnly((prev) => !prev)}
                  title={
                    favoriteOnly
                      ? 'Click to clear Favorites filter and show all matching games'
                      : `Show only favorited games (${(facets.counts?.favorites ?? status.totals.favoriteItems ?? 0).toLocaleString()})`
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    favoriteOnly
                      ? 'bg-crt-amber/15 text-crt-amber border-crt-amber/65 font-medium'
                      : 'bg-crt-bg text-crt-muted border-crt-border hover:border-crt-border-strong hover:text-crt-text'
                  }`}
                >
                  <Star
                    className={`h-3.5 w-3.5 shrink-0 ${
                      favoriteOnly ? 'text-crt-amber fill-crt-amber' : ''
                    }`}
                  />
                  <span className="font-mono text-[11px] tabular-nums">
                    {(facets.counts?.favorites ?? status.totals.favoriteItems ?? 0).toLocaleString()}
                  </span>
                </button>

                <select
                  aria-label="Filter by collection"
                  value={
                    collectionId !== null
                      ? `col:${collectionId}`
                      : favoriteOnly
                        ? '__favorites__'
                        : '__all__'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__new__') {
                      setCreatingCollectionQuick(true);
                      setCollectionQuickError(null);
                      return;
                    }
                    if (val === '__all__') {
                      setCollectionId(null);
                      setFavoriteOnly(false);
                      return;
                    }
                    if (val === '__favorites__') {
                      setCollectionId(null);
                      setFavoriteOnly(true);
                      return;
                    }
                    if (val.startsWith('col:')) {
                      const nextId = Number.parseInt(val.slice(4), 10);
                      if (Number.isInteger(nextId) && nextId > 0) {
                        setCollectionId(nextId);
                      }
                    }
                  }}
                  className={`px-2.5 py-1.5 text-xs bg-crt-bg border rounded-md focus:outline-none focus:border-crt-phosphor shrink-0 max-w-[13rem] cursor-pointer ${
                    collectionId !== null
                      ? 'border-crt-phosphor/60 text-crt-phosphor font-medium'
                      : 'border-crt-border text-crt-text hover:border-crt-border-strong'
                  }`}
                >
                  <option value="__all__">Collections</option>
                  <option value="__favorites__">
                    ★ Favorites ({(facets.counts?.favorites ?? status.totals.favoriteItems ?? 0).toLocaleString()})
                  </option>
                  {collections.map((col) => {
                    const filteredCount = facets.counts?.collections?.[String(col.id)];
                    const displayCount = typeof filteredCount === 'number' ? filteredCount : col.itemCount;
                    return (
                      <option key={col.id} value={`col:${col.id}`}>
                        {col.name} ({displayCount.toLocaleString()})
                      </option>
                    );
                  })}
                  <option value="__new__">+ New Collection…</option>
                </select>

                <RatingFilterDropdown
                  minRating={minRating}
                  ratingMode={ratingMode}
                  counts={facets.counts?.ratings}
                  ratingsSync={status.ratingsSync}
                  indexerPhase={status.indexer?.active ? (status.indexer.phase ?? 'metadata') : null}
                  open={openFilterId === 'rating'}
                  onOpenChange={(open) => setOpenFilterId(open ? 'rating' : null)}
                  onChange={({ minRating: nextMin, ratingMode: nextMode }) => {
                    setMinRating(nextMin);
                    setRatingMode(nextMode);
                  }}
                  onStartRatingsSync={
                    onStartRatingsSync
                      ? async (scope = 'filtered') => {
                          setRatingsSyncBusy(true);
                          try {
                            await onStartRatingsSync(scope);
                          } finally {
                            setRatingsSyncBusy(false);
                          }
                        }
                      : undefined
                  }
                  onStopRatingsSync={
                    (onStopCatalogIndex ?? onStopRatingsSync)
                      ? async () => {
                          setRatingsSyncBusy(true);
                          try {
                            if (onStopCatalogIndex) {
                              await onStopCatalogIndex();
                            } else if (onStopRatingsSync) {
                              await onStopRatingsSync();
                            }
                          } finally {
                            setRatingsSyncBusy(false);
                          }
                        }
                      : undefined
                  }
                  syncBusy={ratingsSyncBusy || indexerBusy}
                />
              </div>
            </div>

            {creatingCollectionQuick && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = newCollectionQuickName.trim();
                  if (!trimmed || collectionQuickBusy) return;
                  setCollectionQuickBusy(true);
                  setCollectionQuickError(null);
                  try {
                    const created = await handleCreateCollection(trimmed);
                    if (created) {
                      setNewCollectionQuickName('');
                      setCreatingCollectionQuick(false);
                      setCollectionId(created.id);
                    }
                  } catch (err) {
                    setCollectionQuickError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setCollectionQuickBusy(false);
                  }
                }}
                className="border border-crt-phosphor/45 bg-crt-bg rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs"
              >
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <Layers className="h-3.5 w-3.5 text-crt-phosphor shrink-0" />
                  <input
                    type="text"
                    autoFocus
                    maxLength={80}
                    value={newCollectionQuickName}
                    onChange={(e) => setNewCollectionQuickName(e.target.value)}
                    placeholder="New collection name (e.g. Miyoo Mini Travel, Top SNES RPGs)…"
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-crt-surface border border-crt-border-strong focus:border-crt-phosphor rounded text-crt-text placeholder:text-crt-muted focus:outline-none"
                  />
                </div>
                {collectionQuickError && (
                  <span className="font-mono text-[11px] text-crt-crimson">
                    {collectionQuickError}
                  </span>
                )}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="submit"
                    disabled={!newCollectionQuickName.trim() || collectionQuickBusy}
                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded cursor-pointer disabled:opacity-45"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {collectionQuickBusy ? 'Creating…' : 'Create Collection'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingCollectionQuick(false);
                      setNewCollectionQuickName('');
                      setCollectionQuickError(null);
                    }}
                    className="px-2.5 py-1 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            {/* Compact Grouped Active Filter Summary Strip */}
            {hasActiveFilters && (
              <div className="pt-2 border-t border-crt-border/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="text-[11px] font-mono text-crt-muted/85 mr-0.5 whitespace-nowrap shrink-0">
                    Filters:
                  </span>
                  {groupedActiveFilters.map((group) => (
                    <div
                      key={group.key}
                      className={`inline-flex items-center rounded border text-[11px] font-mono whitespace-nowrap shrink-0 overflow-hidden ${
                        group.exclude
                          ? 'border-crt-crimson/45 bg-crt-crimson/10'
                          : 'border-crt-border bg-crt-bg/85'
                      }`}
                    >
                      {group.onEdit ? (
                        <button
                          type="button"
                          onClick={group.onEdit}
                          title={group.tooltip}
                          className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 hover:bg-crt-elevated/70 transition-colors cursor-pointer"
                        >
                          <span className="text-crt-muted">
                            {group.groupLabel}
                            {group.exclude ? ' [NOT]' : group.matchAll ? ' [ALL]' : ''}:
                          </span>
                          <span
                            className={`truncate max-w-[14rem] ${
                              group.exclude ? 'text-crt-crimson' : 'text-crt-phosphor'
                            }`}
                          >
                            {group.valueLabel}
                          </span>
                        </button>
                      ) : (
                        <span
                          title={group.tooltip}
                          className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5"
                        >
                          <span className="text-crt-muted">{group.groupLabel}:</span>
                          <span className="text-crt-phosphor truncate max-w-[14rem]">
                            {group.valueLabel}
                          </span>
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={group.onClear}
                        aria-label={`Clear ${group.groupLabel} filter`}
                        title={`Clear ${group.groupLabel} filter`}
                        className={`px-1.5 py-0.5 text-crt-muted hover:text-crt-crimson hover:bg-crt-crimson/10 border-l transition-colors cursor-pointer ${
                          group.exclude ? 'border-crt-crimson/35' : 'border-crt-border/70'
                        }`}
                      >
                        <X className="h-3 w-3 shrink-0" />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={clearCatalogFilters}
                  title={`Clear all ${activeFilterCount} active filter selection${activeFilterCount === 1 ? '' : 's'}`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono text-crt-amber/90 hover:text-crt-amber hover:underline transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <X className="h-3 w-3 shrink-0" />
                  <span className="tabular-nums">Clear all ({activeFilterCount})</span>
                </button>
              </div>
            )}
            {/* Auto-Resume / Paused Download Queue Inline Banner */}
            {!status.activeRun && status.totals.queuedItems > 0 && (onResumeDownloadQueue || onClearDownloadQueue) && (() => {
              const autoResume = status.queueAutoResume;
              const isScheduled = autoResume?.phase === 'scheduled';
              const isCircuitOpen = autoResume?.phase === 'circuit_open';
              const isBlockedAuth = autoResume?.phase === 'blocked_auth';
              const remainingMs =
                isScheduled && autoResume?.resumeAt
                  ? Math.max(0, Date.parse(autoResume.resumeAt) - Date.now())
                  : 0;
              const causeLabel = formatInterruptionCauseLabel(autoResume?.lastInterruptionCause ?? null);
              const attemptSuffix =
                autoResume && autoResume.attempt > 1
                  ? ` (backoff ${autoResume.attempt}/${autoResume.maxAttempts})`
                  : autoResume && autoResume.attempt > 0
                    ? ` (${autoResume.attempt}/${autoResume.maxAttempts})`
                    : '';

              return (
              <div
                className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${
                  isScheduled
                    ? 'border-crt-phosphor/45'
                    : isCircuitOpen
                      ? 'border-crt-crimson/45'
                      : 'border-crt-amber/40'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0 font-mono">
                  <span
                    className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap ${
                      isScheduled
                        ? 'text-crt-phosphor'
                        : isCircuitOpen
                          ? 'text-crt-crimson'
                          : 'text-crt-amber'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${
                        isScheduled
                          ? 'bg-crt-phosphor animate-pulse'
                          : isCircuitOpen
                            ? 'bg-crt-crimson'
                            : 'bg-crt-amber'
                      }`}
                    />
                    {isScheduled
                      ? 'Auto-Resuming'
                      : isCircuitOpen
                        ? 'Auto-Resume Paused'
                        : 'Paused Queue'}
                  </span>
                  {onOpenQueueManager ? (
                    <button
                      type="button"
                      onClick={onOpenQueueManager}
                      title="Open Download Queue Manager to inspect, promote, or remove waiting releases"
                      className="text-crt-text hover:text-crt-phosphor hover:underline underline-offset-2 tabular-nums cursor-pointer transition-colors text-left"
                    >
                      {status.totals.queuedItems.toLocaleString()} release
                      {status.totals.queuedItems === 1 ? '' : 's'} waiting
                    </button>
                  ) : (
                    <span className="text-crt-text tabular-nums">
                      {status.totals.queuedItems.toLocaleString()} release
                      {status.totals.queuedItems === 1 ? '' : 's'} waiting
                    </span>
                  )}
                  <span className="text-crt-muted hidden md:inline tabular-nums">
                    {isScheduled
                      ? `· ${causeLabel} — resuming in ${formatAutoResumeDuration(remainingMs)}${attemptSuffix}`
                      : isCircuitOpen
                        ? '· Backoff limit reached after repeated interruptions — resume manually or clear'
                        : isBlockedAuth
                          ? '· Verify repository login in System Settings to auto-resume'
                          : autoResume?.phase === 'user_paused'
                            ? '· Paused by user — resume all, clear, or re-queue filtered games'
                            : '· Interrupted or stopped — resume all, clear, or re-queue filtered games'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {onResumeDownloadQueue && (
                    <button
                      type="button"
                      disabled={
                        !status.auth.hasCompletedLogin ||
                        resumingPausedQueue ||
                        clearingPausedQueue ||
                        pausingAutoResume
                      }
                      onClick={async () => {
                        setResumingPausedQueue(true);
                        setConfirmClearPausedQueue(false);
                        try {
                          await onResumeDownloadQueue();
                          await loadCatalog(false, { softRefresh: true });
                        } finally {
                          setResumingPausedQueue(false);
                        }
                      }}
                      title={
                        !status.auth.hasCompletedLogin
                          ? 'Verify login in System Settings before resuming downloads'
                          : isScheduled
                            ? `Skip countdown and resume ${status.totals.queuedItems.toLocaleString()} queued release${status.totals.queuedItems === 1 ? '' : 's'} now`
                            : `Resume downloading ${status.totals.queuedItems.toLocaleString()} paused queued release${status.totals.queuedItems === 1 ? '' : 's'}`
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer tabular-nums"
                    >
                      {resumingPausedQueue ? (
                        <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                      ) : (
                        <Play className="h-3 w-3 shrink-0" />
                      )}
                      <span>
                        {resumingPausedQueue
                          ? 'Resuming...'
                          : isScheduled
                            ? `Resume Now (${status.totals.queuedItems.toLocaleString()})`
                            : `Resume Queue (${status.totals.queuedItems.toLocaleString()})`}
                      </span>
                    </button>
                  )}
                  {isScheduled && onPauseQueueAutoResume && (
                    <button
                      type="button"
                      disabled={pausingAutoResume || resumingPausedQueue || clearingPausedQueue}
                      onClick={async () => {
                        setPausingAutoResume(true);
                        setConfirmClearPausedQueue(false);
                        try {
                          await onPauseQueueAutoResume();
                        } finally {
                          setPausingAutoResume(false);
                        }
                      }}
                      title="Cancel automatic resume and keep the queue paused"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono border border-crt-border bg-crt-bg text-crt-muted hover:text-crt-amber hover:border-crt-amber/70 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
                    >
                      {pausingAutoResume ? (
                        <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                      ) : (
                        <Pause className="h-3 w-3 shrink-0" />
                      )}
                      <span>Pause</span>
                    </button>
                  )}
                  {onOpenQueueManager && (
                    <button
                      type="button"
                      onClick={onOpenQueueManager}
                      title="Inspect, filter, promote, or remove items in the download queue"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono border border-crt-phosphor/55 bg-crt-bg text-crt-text hover:text-crt-phosphor hover:border-crt-phosphor rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                    >
                      <ListChecks className="h-3 w-3 shrink-0" />
                      <span>Manage Queue ({status.totals.queuedItems.toLocaleString()})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const viewingQueuedOnly = statuses.length === 1 && statuses[0] === 'queued';
                      if (viewingQueuedOnly) {
                        setStatuses([]);
                      } else {
                        setDownloadedFilter('all');
                        setStatuses(['queued']);
                      }
                    }}
                    className={`px-2 py-1 text-[11px] font-mono border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statuses.length === 1 && statuses[0] === 'queued'
                        ? 'border-crt-amber/70 bg-crt-amber/12 text-crt-amber'
                        : 'border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text hover:border-crt-border-strong'
                    }`}
                  >
                    {statuses.length === 1 && statuses[0] === 'queued' ? 'Showing Queued' : 'View Queued'}
                  </button>
                  {onClearDownloadQueue && (
                    confirmClearPausedQueue ? (
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={clearingPausedQueue}
                          onClick={async () => {
                            setClearingPausedQueue(true);
                            setConfirmClearPausedQueue(false);
                            try {
                              await onClearDownloadQueue();
                              await loadCatalog(false, { softRefresh: true });
                            } finally {
                              setClearingPausedQueue(false);
                            }
                          }}
                          className="px-2 py-1 text-[11px] font-semibold border border-crt-crimson/70 bg-crt-crimson/15 text-crt-crimson hover:bg-crt-crimson/25 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                        >
                          {clearingPausedQueue ? 'Clearing...' : 'Confirm Clear'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearPausedQueue(false)}
                          className="px-2 py-1 text-[11px] font-mono border border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={resumingPausedQueue || clearingPausedQueue}
                        onClick={() => setConfirmClearPausedQueue(true)}
                        title="Reset paused queued releases back to available"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono border border-crt-border bg-crt-bg text-crt-muted hover:text-crt-crimson hover:border-crt-crimson/60 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3 shrink-0" />
                        <span>Clear Queue</span>
                      </button>
                    )
                  )}
                </div>
              </div>
              );
            })()}
            {/* Mellow Smooth Accordion: Download Filtered Confirmation Strip */}
            <div
              aria-hidden={!filteredDownloadConfirm.open}
              inert={!filteredDownloadConfirm.open || undefined}
              data-open={filteredDownloadConfirm.open ? 'true' : 'false'}
              className={`crt-accordion-grid transition-opacity duration-250 motion-reduce:transition-none ${
                filteredDownloadConfirm.open ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="crt-accordion-inner">
                {(() => {
                  const filteredDiskEval =
                    !filteredDownloadConfirm.loading &&
                    !filteredDownloadConfirm.error &&
                    filteredDownloadConfirm.queueableIds.length > 0
                      ? evaluateDiskSpaceGuardrail({
                          diskFreeBytes: status.storage.diskFreeBytes,
                          estimatedBytes: filteredDownloadConfirm.estimatedQueueBytes,
                          minFreeDiskGb: config.minFreeDiskGb,
                        })
                      : null;
                  const showDiskWarning = Boolean(
                    filteredDiskEval?.exceedsUsable && filteredDiskEval.warningMessage,
                  );

                  return (
                    <div
                      className={`mt-1 border rounded-md px-3.5 py-2.5 space-y-2 text-xs ${
                        showDiskWarning
                          ? 'border-crt-amber/60 bg-crt-amber/5'
                          : 'border-crt-phosphor/45 bg-crt-bg'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        {filteredDownloadConfirm.loading ? (
                          <div className="inline-flex items-center gap-2 font-mono text-crt-muted">
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-crt-phosphor" />
                            <span>Calculating queueable releases and estimated archive footprint…</span>
                          </div>
                        ) : filteredDownloadConfirm.error ? (
                          <span className="font-mono text-crt-crimson">{filteredDownloadConfirm.error}</span>
                        ) : filteredDownloadConfirm.queueableIds.length === 0 ? (
                          <span className="font-mono text-crt-muted">
                            {filteredDownloadConfirm.alreadyQueuedCount > 0 &&
                            filteredDownloadConfirm.alreadyDownloadedCount > 0
                              ? `All matching releases are already handled (${filteredDownloadConfirm.alreadyQueuedCount.toLocaleString()} queued/downloading, ${filteredDownloadConfirm.alreadyDownloadedCount.toLocaleString()} downloaded).`
                              : filteredDownloadConfirm.alreadyQueuedCount > 0
                                ? `All ${filteredDownloadConfirm.alreadyQueuedCount.toLocaleString()} matching release${filteredDownloadConfirm.alreadyQueuedCount === 1 ? ' is' : 's are'} already queued or downloading.`
                                : `All ${filteredDownloadConfirm.alreadyDownloadedCount.toLocaleString()} matching release${filteredDownloadConfirm.alreadyDownloadedCount === 1 ? ' is' : 's are'} already downloaded on disk.`}
                          </span>
                        ) : (
                          <div className="font-mono text-crt-text tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1">
                            {isViewingReadyToQueueOnly ||
                            (filteredDownloadConfirm.alreadyQueuedCount === 0 &&
                              filteredDownloadConfirm.alreadyDownloadedCount === 0) ? (
                              <span className="inline-flex items-center gap-1.5">
                                <span className="text-crt-phosphor font-semibold">
                                  {filteredDownloadConfirm.queueableIds.length.toLocaleString()} ready to queue
                                </span>
                                <span className="text-crt-muted">(shown below)</span>
                              </span>
                            ) : previewingReadyToQueue ? (
                              <button
                                type="button"
                                onClick={() => setPreviewingReadyToQueue(false)}
                                title="Return the catalog below to your previous filtered view"
                                className="inline-flex items-center gap-1.5 text-crt-phosphor font-semibold hover:brightness-125 transition-colors cursor-pointer group"
                              >
                                <span>
                                  Previewing {filteredDownloadConfirm.queueableIds.length.toLocaleString()} ready to queue below
                                </span>
                                <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-crt-phosphor/60 bg-crt-phosphor/20 group-hover:bg-crt-phosphor/30">
                                  Back to list
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setPreviewingReadyToQueue(true)}
                                title={`Temporarily preview only these ${filteredDownloadConfirm.queueableIds.length.toLocaleString()} games below without changing your filters`}
                                className="inline-flex items-center gap-1.5 text-crt-phosphor font-semibold hover:brightness-125 transition-colors cursor-pointer group"
                              >
                                <span className="underline decoration-crt-phosphor/60 decoration-dotted underline-offset-2 group-hover:decoration-solid">
                                  {filteredDownloadConfirm.queueableIds.length.toLocaleString()} ready to queue
                                </span>
                                <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-crt-phosphor/45 bg-crt-phosphor/10 group-hover:bg-crt-phosphor/20">
                                  View list
                                </span>
                              </button>
                            )}
                            {filteredDownloadConfirm.estimatedQueueBytes > 0 && (
                              <>
                                <span aria-hidden="true" className="text-crt-muted">·</span>
                                <span>~{formatBytes(filteredDownloadConfirm.estimatedQueueBytes)} est.</span>
                              </>
                            )}
                            {filteredDownloadConfirm.alreadyQueuedCount > 0 && (
                              <>
                                <span aria-hidden="true" className="text-crt-muted">·</span>
                                {onOpenQueueManager ? (
                                  <button
                                    type="button"
                                    onClick={onOpenQueueManager}
                                    title="Open Queue Manager to inspect queued downloads"
                                    className="text-crt-muted hover:text-crt-phosphor underline decoration-dotted underline-offset-2 transition-colors cursor-pointer"
                                  >
                                    {filteredDownloadConfirm.alreadyQueuedCount.toLocaleString()} already queued skipped
                                  </button>
                                ) : (
                                  <span className="text-crt-muted">
                                    {filteredDownloadConfirm.alreadyQueuedCount.toLocaleString()} already queued skipped
                                  </span>
                                )}
                              </>
                            )}
                            {filteredDownloadConfirm.alreadyDownloadedCount > 0 && (
                              <>
                                <span aria-hidden="true" className="text-crt-muted">·</span>
                                <span className="text-crt-muted">
                                  {filteredDownloadConfirm.alreadyDownloadedCount.toLocaleString()} already downloaded skipped
                                </span>
                              </>
                            )}
                          </div>
                        )}

                        <div className="flex items-center gap-2 shrink-0 ml-auto">
                          <button
                            type="button"
                            disabled={queueingBulk}
                            onClick={() => {
                              setPreviewingReadyToQueue(false);
                              setFilteredDownloadConfirm((prev) => ({ ...prev, open: false }));
                            }}
                            className="px-3 py-1.5 text-xs font-medium border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            Cancel
                          </button>
                          {!filteredDownloadConfirm.loading &&
                            filteredDownloadConfirm.queueableIds.length > 0 && (
                              <QueueDownloadSplitButton
                                label={`Queue ${filteredDownloadConfirm.queueableIds.length.toLocaleString()} Download${
                                  filteredDownloadConfirm.queueableIds.length === 1 ? '' : 's'
                                }`}
                                loadingLabel="Queueing..."
                                loading={queueingBulk}
                                showPriorityMenu={
                                  status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                                }
                                waitingQueueCount={status.totals.queuedItems}
                                onQueue={(priority) => void handleConfirmDownloadFiltered(priority)}
                                variant={showDiskWarning ? 'amber-solid' : 'phosphor-solid'}
                                size="md"
                                beam
                              />
                            )}
                        </div>
                      </div>

                      {showDiskWarning && filteredDiskEval?.warningMessage && (
                        <div className="pt-2 border-t border-crt-amber/30 flex items-start gap-2 font-mono text-[11px] text-crt-amber tabular-nums">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>
                            {filteredDiskEval.warningMessage} Active downloads will pause automatically if free space reaches the safety reserve.
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Mellow Smooth Accordion: Background Catalog Indexer Banner */}
            {status.auth.hasCompletedLogin && status.indexer && (() => {
              const indexer = status.indexer;
              const targetSystems = resolveTargetConsoleScope(
                config.systemFilter,
                config.discoveredSystems,
              );
              const catalogCountsBySystem: Record<string, number> = {};
              for (const sys of status.systems || []) {
                if (sys?.systemName) {
                  catalogCountsBySystem[sys.systemName] = Number(sys.totalItems || 0);
                }
              }
              const targetFreshness = classifySystemIndexFreshness(
                targetSystems,
                config.systemIndexState,
                Date.now(),
                DEFAULT_INDEX_STALE_MS,
                catalogCountsBySystem,
              );
              const staleTargetCount = targetFreshness.stale.length;
              const unindexedTargetCount = targetFreshness.unindexed.length;
              const targetAttentionCount = staleTargetCount + unindexedTargetCount;
              const allTargetsIndexed =
                targetSystems.length > 0 && unindexedTargetCount === 0;
              const canUpdateTargets = Boolean(onStartCatalogIndex) && targetSystems.length > 0;
              const isScoresPhase = indexer.active && indexer.phase === 'scores';
              const isOpen =
                indexer.active ||
                indexer.remainingUnindexedSystems > 0 ||
                canUpdateTargets;
              const freshnessTooltip = `Fresh = catalog metadata checked against RetroGameTalk within 12h (${targetFreshness.fresh.length}/${targetSystems.length}). Stale = last checked >12h ago (${staleTargetCount}).${
                targetFreshness.oldestIndexedAt
                  ? ` Oldest target check: ${new Date(targetFreshness.oldestIndexedAt).toLocaleString()}.`
                  : ''
              }`;
              const updateTargetBadgeParts: string[] = [];
              if (unindexedTargetCount > 0) updateTargetBadgeParts.push(`${unindexedTargetCount} new`);
              if (staleTargetCount > 0) updateTargetBadgeParts.push(`${staleTargetCount} stale`);
              const updateTargetSuffix =
                updateTargetBadgeParts.length > 0 ? ` (${updateTargetBadgeParts.join(' · ')})` : '';
              return (
                <div
                  aria-hidden={!isOpen}
                  inert={!isOpen || undefined}
                  data-open={isOpen ? 'true' : 'false'}
                  className={`crt-accordion-grid transition-opacity duration-300 motion-reduce:transition-none ${
                    isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <div className="crt-accordion-inner">
                    <div className="pt-2 border-t border-crt-border/55 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                          {indexer.active ? (
                            <>
                              <span
                                className={`font-medium ${
                                  indexer.waitingForSync || isScoresPhase
                                    ? 'text-crt-amber'
                                    : 'text-crt-phosphor'
                                }`}
                              >
                                {indexer.waitingForSync
                                  ? 'Waiting for sync scan'
                                  : isScoresPhase
                                    ? 'Syncing Users Scores'
                                    : indexer.mode === 'delta'
                                      ? 'Checking Catalog Updates'
                                      : 'Indexing Catalog'}{' '}
                                {indexer.systemsCompleted + (indexer.currentSystem ? 1 : 0)}/
                                {Math.max(1, indexer.systemsTotal)}
                              </span>
                              {indexer.currentSystem && (
                                <>
                                  <span aria-hidden="true" className="text-crt-muted">·</span>
                                  <span className="text-crt-text">{indexer.currentSystem}</span>
                                </>
                              )}
                              {!indexer.waitingForSync &&
                                indexer.totalPages > (!isScoresPhase && indexer.mode === 'delta' ? 1 : 0) && (
                                <>
                                  <span aria-hidden="true" className="text-crt-muted">·</span>
                                  <span className="text-crt-muted">
                                    Page {indexer.currentPage}/{indexer.totalPages}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true" className="text-crt-muted">·</span>
                              <span className="text-crt-muted">
                                {indexer.waitingForSync
                                  ? 'Resumes automatically once sync scan finishes'
                                  : isScoresPhase
                                    ? `${(indexer.ratedCount ?? 0).toLocaleString()} rated`
                                    : `${indexer.indexedCount.toLocaleString()} ${
                                        indexer.mode === 'delta' ? 'updated' : 'indexed'
                                      }`}
                              </span>
                            </>
                          ) : (
                            <>
                              {targetAttentionCount > 0 ? (
                                <span
                                  className="inline-flex items-center gap-1.5 text-crt-amber"
                                  title={freshnessTooltip}
                                >
                                  <span className="h-1.5 w-1.5 rounded-full bg-crt-amber shrink-0" />
                                  {unindexedTargetCount > 0 && staleTargetCount > 0
                                    ? `${unindexedTargetCount} target console${unindexedTargetCount === 1 ? '' : 's'} unindexed · ${staleTargetCount} stale (>12h)`
                                    : unindexedTargetCount > 0
                                      ? `${unindexedTargetCount} target console${unindexedTargetCount === 1 ? '' : 's'} unindexed`
                                      : `${staleTargetCount}/${targetSystems.length} target console${targetSystems.length === 1 ? '' : 's'} stale (>12h)`}
                                </span>
                              ) : targetSystems.length > 0 ? (
                                <span className="text-crt-muted/90" title={freshnessTooltip}>
                                  {indexer.remainingUnindexedSystems > 0
                                    ? `Target consoles fresh (${targetFreshness.fresh.length}/${targetSystems.length})`
                                    : 'All consoles indexed & fresh (<12h)'}
                                </span>
                              ) : null}
                              {indexer.remainingUnindexedSystems > 0 && (
                                <>
                                  {targetSystems.length > 0 && (
                                    <span aria-hidden="true" className="text-crt-muted/70">·</span>
                                  )}
                                  <span className="text-crt-muted/80">
                                    {indexer.remainingUnindexedSystems} more console
                                    {indexer.remainingUnindexedSystems === 1 ? '' : 's'} available
                                  </span>
                                </>
                              )}
                            </>
                          )}
                        </div>
                        {indexer.active && (
                          <div className="h-1 w-full max-w-md bg-crt-bg border border-crt-border rounded-sm overflow-hidden">
                            <div
                              className={`h-full crt-indexer-bar ${
                                isScoresPhase ? 'bg-crt-amber' : 'bg-crt-phosphor'
                              }`}
                              style={{
                                width: `${Math.min(
                                  100,
                                  Math.max(
                                    6,
                                    Math.round(
                                      ((indexer.systemsCompleted +
                                        (indexer.totalPages > 0
                                          ? indexer.currentPage / indexer.totalPages
                                          : 0)) /
                                        Math.max(1, indexer.systemsTotal)) *
                                        100,
                                    ),
                                  ),
                                )}%`,
                              }}
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1 shrink-0">
                        {indexer.active && onStopCatalogIndex && (
                          <button
                            type="button"
                            disabled={indexerBusy}
                            onClick={async () => {
                              setIndexerBusy(true);
                              try {
                                await onStopCatalogIndex();
                              } finally {
                                setIndexerBusy(false);
                              }
                            }}
                            title={
                              isScoresPhase
                                ? 'Pause background Users Score sync (already fetched scores stay saved)'
                                : 'Pause background catalog indexing (already indexed games stay saved)'
                            }
                            className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono border border-crt-amber/55 text-crt-amber hover:bg-crt-amber/10 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <Pause className="h-3 w-3" />
                            Pause
                          </button>
                        )}
                        {!indexer.active && canUpdateTargets && onStartCatalogIndex && (
                          <button
                            type="button"
                            disabled={indexerBusy}
                            onClick={async () => {
                              setIndexerBusy(true);
                              try {
                                await onStartCatalogIndex('filtered');
                              } finally {
                                setIndexerBusy(false);
                              }
                            }}
                            title={
                              allTargetsIndexed
                                ? `${staleTargetCount > 0 ? `${staleTargetCount} target console${staleTargetCount === 1 ? '' : 's'} last checked >12h ago. ` : 'All target consoles checked within 12h. '}Check RetroGameTalk for new or modified games since each was last indexed (fast delta update; does not download ROMs)`
                                : 'Index unindexed or incomplete target consoles and delta-check any stale ones from RetroGameTalk (does not download ROMs)'
                            }
                            className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                              targetAttentionCount > 0
                                ? 'border border-crt-amber/60 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/18'
                                : 'border border-transparent text-crt-muted hover:text-crt-text hover:bg-crt-elevated/70 hover:border-crt-border'
                            }`}
                          >
                            <RefreshCw className={`h-3 w-3 ${indexerBusy ? 'animate-spin' : ''}`} />
                            {allTargetsIndexed
                              ? `Update Targets${updateTargetSuffix}`
                              : `Index Targets${updateTargetSuffix}`}
                          </button>
                        )}
                        {!indexer.active && canUpdateTargets && allTargetsIndexed && onStartCatalogIndex && (
                          <button
                            type="button"
                            disabled={indexerBusy}
                            onClick={async () => {
                              setIndexerBusy(true);
                              try {
                                await onStartCatalogIndex('filtered', { forceFull: true });
                              } finally {
                                setIndexerBusy(false);
                              }
                            }}
                            title="Re-scan every page of all target consoles from scratch to rebuild local catalog metadata (slower; does not download ROMs)"
                            className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono border border-transparent text-crt-muted hover:text-crt-text hover:bg-crt-elevated/70 hover:border-crt-border rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3 shrink-0" />
                            Full Re-index
                          </button>
                        )}
                        {(!indexer.active || indexer.scope === 'filtered' || isScoresPhase) &&
                          indexer.remainingUnindexedSystems > 0 &&
                          onStartCatalogIndex && (
                            <button
                              type="button"
                              disabled={indexerBusy}
                              onClick={async () => {
                                setIndexerBusy(true);
                                try {
                                  await onStartCatalogIndex('full');
                                } finally {
                                  setIndexerBusy(false);
                                }
                              }}
                              title="Fetch game metadata from RetroGameTalk for remaining unindexed consoles (does not download ROMs)"
                              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono border border-transparent text-crt-muted hover:text-crt-phosphor hover:bg-crt-phosphor/10 hover:border-crt-phosphor/40 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              Index Remaining ({indexer.remainingUnindexedSystems})
                            </button>
                          )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            <EphemeralNotice
              message={queueNotice}
              tone="phosphor"
              autoDismissMs={4500}
              onDismiss={() => setQueueNotice(null)}
            />

            {activeCollection && (() => {
              const missingCount = activeCollection.queueableCount;
              return (
                <div className="border border-crt-phosphor/40 bg-crt-phosphor/8 rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                    <Layers className="h-4 w-4 text-crt-phosphor shrink-0" />
                    {renamingCollection ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleRenameCollection(activeCollection.id, renameCollectionValue);
                        }}
                        className="flex items-center gap-1.5 flex-wrap"
                      >
                        <input
                          type="text"
                          autoFocus
                          maxLength={80}
                          value={renameCollectionValue}
                          onChange={(e) => setRenameCollectionValue(e.target.value)}
                          aria-label="Rename collection"
                          className="px-2 py-0.5 text-xs bg-crt-bg border border-crt-phosphor rounded text-crt-text focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={!renameCollectionValue.trim() || collectionActionBusy}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-crt-phosphor text-crt-bg rounded cursor-pointer disabled:opacity-45"
                        >
                          <Check className="h-3 w-3" />
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenamingCollection(false)}
                          className="px-2 py-0.5 text-[11px] border border-crt-border text-crt-muted hover:text-crt-text rounded cursor-pointer"
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <span className="truncate">
                        <span className="font-semibold text-crt-phosphor">
                          {activeCollection.name}
                        </span>
                        <span className="text-crt-text/85">
                          {' · '}
                          {activeCollection.itemCount.toLocaleString()}{' '}
                          {activeCollection.itemCount === 1 ? 'game' : 'games'}
                          {' · '}
                          {activeCollection.downloadedCount.toLocaleString()} downloaded
                          {' · '}
                          {activeCollection.installedCount.toLocaleString()} installed
                          {activeCollection.estimatedBytes > 0
                            ? ` · ${formatBytes(activeCollection.estimatedBytes)}`
                            : ''}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!confirmDeleteCollection && missingCount > 0 && onQueueDownload && (
                      <QueueDownloadSplitButton
                        label={`Queue Missing (${missingCount.toLocaleString()})`}
                        loadingLabel="Queueing..."
                        loading={collectionActionBusy || queueingBulk}
                        disabled={!status.auth.hasCompletedLogin}
                        title={
                          !status.auth.hasCompletedLogin
                            ? 'Verify login in System Settings before downloading'
                            : `Queue ${missingCount} un-downloaded game(s) from ${activeCollection.name}`
                        }
                        showPriorityMenu={
                          status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                        }
                        waitingQueueCount={status.totals.queuedItems}
                        onQueue={(priority) =>
                          void handleCollectionBatchAction(
                            activeCollection,
                            'queue_missing',
                            priority,
                          )
                        }
                        variant="phosphor-outline"
                        size="sm"
                      />
                    )}
                    {!confirmDeleteCollection && activeCollection.downloadedCount > 0 && (
                      <button
                        type="button"
                        disabled={
                          collectionActionBusy ||
                          (installer.isBusy && !installer.canAppendToQueue)
                        }
                        onClick={() =>
                          void handleCollectionBatchAction(activeCollection, 'install_ready')
                        }
                        title={
                          installer.canAppendToQueue && effectiveMountedDeviceName
                            ? `Add ${activeCollection.downloadedCount} downloaded game(s) from "${activeCollection.name}" to the active install queue on ${effectiveMountedDeviceName}`
                            : effectiveMountedDeviceName
                              ? `Install ${activeCollection.downloadedCount} downloaded game(s) from "${activeCollection.name}" directly to ${effectiveMountedDeviceName}`
                              : `Mount a storage device and install ${activeCollection.downloadedCount} downloaded game(s) from "${activeCollection.name}"`
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold bg-crt-phosphor text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <HardDrive className="h-3.5 w-3.5 shrink-0" />
                        {formatQuickInstallLabel({
                          mountedDeviceName: effectiveMountedDeviceName,
                          count: activeCollection.downloadedCount,
                        })}
                      </button>
                    )}
                    {!confirmDeleteCollection && !renamingCollection && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenameCollectionValue(activeCollection.name);
                          setRenamingCollection(true);
                        }}
                        title="Rename this collection"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-crt-border bg-crt-surface text-crt-muted hover:text-crt-text hover:border-crt-border-strong rounded transition-colors cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        Rename
                      </button>
                    )}
                    {confirmDeleteCollection ? (
                      <>
                        <button
                          type="button"
                          disabled={collectionActionBusy}
                          onClick={() => void handleDeleteCollection(activeCollection.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-crt-crimson text-crt-bg hover:brightness-110 rounded cursor-pointer disabled:opacity-45"
                        >
                          <Trash2 className="h-3 w-3" />
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCollection(false)}
                          className="px-2 py-1 text-[11px] border border-crt-border text-crt-muted hover:text-crt-text rounded cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCollection(true)}
                        title="Delete this collection (keeps all game files on disk)"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-crt-crimson/50 text-crt-crimson hover:bg-crt-crimson/10 rounded transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {installedFilter === 'outdated' && (() => {
              const globalOutdatedTotal = status.totals.outdatedInstalledItems ?? 0;
              const globalLocalReady = status.totals.outdatedLocalReadyItems ?? 0;
              const globalRemoteOnly = Math.max(0, globalOutdatedTotal - globalLocalReady);
              if (globalOutdatedTotal === 0 && totalItems === 0) return null;
              return (
                <div className="border border-crt-amber/40 bg-crt-amber/8 rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                  <div className="flex items-center gap-2 min-w-0 text-crt-amber">
                    <ArrowUpCircle className="h-4 w-4 shrink-0" />
                    <span className="truncate">
                      <span className="font-semibold">
                        Installed ROM Updates
                        {effectiveDeviceId && effectiveMountedDeviceName
                          ? ` on ${effectiveMountedDeviceName}`
                          : ''}
                      </span>
                      <span className="text-crt-text/85">
                        {' · '}
                        {globalLocalReady.toLocaleString()} ready locally
                        {globalRemoteOnly > 0
                          ? ` · ${globalRemoteOnly.toLocaleString()} newer on RGT`
                          : ''}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {globalLocalReady > 0 && (
                      <button
                        type="button"
                        disabled={installer.isBusy && !installer.canAppendToQueue}
                        onClick={() => void handleBatchOutdatedAction('upgrade_local')}
                        title={
                          installer.canAppendToQueue && effectiveMountedDeviceName
                            ? `Add ready ROM updates to the active install queue on ${effectiveMountedDeviceName} (replaces superseded copies)`
                            : effectiveMountedDeviceName
                              ? `Upgrade ready ROMs directly on ${effectiveMountedDeviceName} (replaces superseded copies)`
                              : `Mount a storage device and upgrade ready ROMs`
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold bg-crt-amber text-crt-bg hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
                        {formatQuickInstallLabel({
                          mountedDeviceName: effectiveMountedDeviceName,
                          isUpdateAvailable: true,
                          count: globalLocalReady,
                        })}
                      </button>
                    )}
                    {globalRemoteOnly > 0 && onQueueDownload && (
                      <QueueDownloadSplitButton
                        label={`Download Updates (${globalRemoteOnly.toLocaleString()})`}
                        loadingLabel="Queueing..."
                        loading={queueingBulk}
                        disabled={!status.auth.hasCompletedLogin}
                        title={
                          !status.auth.hasCompletedLogin
                            ? 'Verify login in System Settings before downloading'
                            : `Queue ${globalRemoteOnly} updated release${globalRemoteOnly === 1 ? '' : 's'} from RetroGameTalk`
                        }
                        showPriorityMenu={
                          status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                        }
                        waitingQueueCount={status.totals.queuedItems}
                        onQueue={(priority) =>
                          void handleBatchOutdatedAction('download_remote', priority)
                        }
                        variant="amber-outline"
                        size="sm"
                      />
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* Contextual Bulk Selection Bar (Indexed Catalog) */}
        {viewMode === 'catalog' && selectedCatalogIds.size > 0 && (
          <div className="pt-3 border-t border-crt-border flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-crt-phosphor tabular-nums whitespace-nowrap shrink-0">
                {selectedCatalogIds.size} item{selectedCatalogIds.size === 1 ? '' : 's'} selected
                {selectedCatalogIds.size > items.length ? ' across all pages' : ''}
              </span>
              {totalItems > selectedCatalogIds.size && (
                <button
                  type="button"
                  disabled={selectingAllMatching}
                  onClick={() => void handleSelectAllMatching()}
                  className="text-xs font-mono text-crt-amber hover:underline whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                >
                  {selectingAllMatching
                    ? 'Selecting all...'
                    : `Select all ${totalItems} matching`}
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!confirmCatalogBulk && !confirmBulkUninstall && !confirmBulkEvict && !confirmBulkCancelQueue && (
                <>
                  {onQueueDownload && selectionSummary.queueableIds.length > 0 && (
                    <QueueDownloadSplitButton
                      label={`Queue Downloads (${selectionSummary.queueableIds.length.toLocaleString()})`}
                      loadingLabel="Queueing..."
                      loading={queueingBulk}
                      disabled={!status.auth.hasCompletedLogin}
                      title={formatQueueSelectedTooltip(
                        selectionSummary,
                        status.auth.hasCompletedLogin,
                      )}
                      showPriorityMenu={
                        status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                      }
                      waitingQueueCount={status.totals.queuedItems}
                      onQueue={(priority) =>
                        void handleQueueIds(
                          selectionSummary.queueableIds,
                          true,
                          {
                            alreadyQueuedCount: selectionSummary.alreadyQueuedCount,
                            alreadyDownloadedCount: selectionSummary.alreadyDownloadedCount,
                          },
                          { priority },
                        )
                      }
                      variant="phosphor-solid"
                      size="md"
                      beam
                      menuAlign="left"
                    />
                  )}
                  {selectionSummary.queuedOnlyIds.length > 0 && (
                    <button
                      type="button"
                      disabled={bulkPromotingQueue || bulkCancelingQueue}
                      title="Move selected queued releases to the front of the queue to download next"
                      onClick={() => void handleBulkPromoteQueued(selectionSummary.queuedOnlyIds)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-crt-phosphor/65 bg-crt-phosphor/10 text-crt-phosphor hover:bg-crt-phosphor/20 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer tabular-nums"
                    >
                      {bulkPromotingQueue ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : (
                        <ArrowUpToLine className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        Promote to Next ({selectionSummary.queuedOnlyIds.length.toLocaleString()})
                      </span>
                    </button>
                  )}
                  {selectionSummary.queuedOrDownloadingIds.length > 0 && (
                    <button
                      type="button"
                      disabled={bulkCancelingQueue}
                      title="Remove selected queued or actively downloading releases from the download queue (optionally ignore in future Auto-Syncs)"
                      onClick={() => {
                        setConfirmCatalogBulk(false);
                        setConfirmBulkUninstall(false);
                        setConfirmBulkEvict(false);
                        setBulkCancelQueueIgnoreInSync(false);
                        setConfirmBulkCancelQueue(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-crimson/60 bg-crt-crimson/10 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer tabular-nums"
                    >
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Remove from Queue ({selectionSummary.queuedOrDownloadingIds.length.toLocaleString()})
                      </span>
                    </button>
                  )}
                  {selectionSummary.installableIds.length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={installer.isBusy && !installer.canAppendToQueue}
                        title={formatInstallSelectedTooltip(
                          'express',
                          selectionSummary,
                          installer.isBusy && !installer.canAppendToQueue,
                          effectiveMountedDeviceName,
                          installer.canAppendToQueue,
                        )}
                        onClick={() => handleQuickInstallIds(selectionSummary.installableIds)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold border border-crt-phosphor/70 bg-crt-phosphor/10 text-crt-phosphor hover:bg-crt-phosphor/20 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <HardDrive className="h-3.5 w-3.5 shrink-0" />
                        {formatQuickInstallLabel({
                          mountedDeviceName: effectiveMountedDeviceName,
                          count: selectionSummary.installableIds.length,
                        })}
                      </button>
                      <button
                        type="button"
                        disabled={installer.isBusy}
                        title={formatInstallSelectedTooltip(
                          'review',
                          selectionSummary,
                          installer.isBusy,
                          effectiveMountedDeviceName,
                        )}
                        onClick={() =>
                          void installer.openReviewQueue(
                            selectionSummary.installableIds,
                            currentSmartFilterContext,
                            knownItemMetaMap,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-crt-border text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                        Install Options ({selectionSummary.installableIds.length.toLocaleString()})
                      </button>
                      <button
                        type="button"
                        disabled={evictingLocalFiles}
                        title="Remove local mirrored archive files to reclaim disk space while keeping Catalog entries, cover art, collections, and device install history intact"
                        onClick={() => {
                          setConfirmCatalogBulk(false);
                          setConfirmBulkUninstall(false);
                          setConfirmBulkCancelQueue(false);
                          setConfirmBulkEvict(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-amber/60 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/20 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer tabular-nums"
                      >
                        <HardDrive className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Free Space ({selectedEvictableSummary.ids.length.toLocaleString()}
                          {selectedEvictableSummary.knownBytes > 0
                            ? ` · ${selectedEvictableSummary.allKnown ? '' : '≥'}${formatBytes(selectedEvictableSummary.knownBytes)}`
                            : ''}
                          )
                        </span>
                      </button>
                    </>
                  )}
                  {sdRootHandle &&
                    activeDeviceProfile &&
                    selectedInstalledOnMountedIds.length > 0 && (
                      <button
                        type="button"
                        disabled={installer.isBusy || bulkUninstallBusy}
                        title={`Delete ROM files for ${selectedInstalledOnMountedIds.length.toLocaleString()} selected game${selectedInstalledOnMountedIds.length === 1 ? '' : 's'} from ${effectiveMountedDeviceName || 'mounted device'} (local mirror stays untouched)`}
                        onClick={() => {
                          setConfirmCatalogBulk(false);
                          setConfirmBulkEvict(false);
                          setConfirmBulkCancelQueue(false);
                          setConfirmBulkUninstall(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-amber/60 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/20 rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Uninstall from {effectiveMountedDeviceName || 'Device'} (
                          {selectedInstalledOnMountedIds.length.toLocaleString()})
                        </span>
                      </button>
                    )}
                  <div ref={bulkSyncOverrideMenuRef} className="relative">
                    <button
                      type="button"
                      disabled={bulkSyncOverrideBusy}
                      onClick={() => setBulkSyncOverrideOpen((prev) => !prev)}
                      title="Bulk set Auto-Sync override (Ignore, Pin, or Default) for all selected releases"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-border text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
                    >
                      {bulkSyncOverrideBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                      ) : (
                        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>Auto-Sync</span>
                      <ChevronDown className="h-3 w-3 opacity-75 shrink-0" />
                    </button>
                    {bulkSyncOverrideOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 mt-1.5 w-52 bg-crt-surface border border-crt-border-strong rounded shadow-xl py-1 z-30 text-xs font-mono"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleBulkSyncOverrideAction('ignore')}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 text-crt-crimson hover:bg-crt-crimson/10 transition-colors cursor-pointer"
                        >
                          <EyeOff className="h-3.5 w-3.5 shrink-0" />
                          <span>Ignore in Auto-Sync</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleBulkSyncOverrideAction('pin')}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 text-crt-phosphor hover:bg-crt-phosphor/10 transition-colors cursor-pointer"
                        >
                          <Pin className="h-3.5 w-3.5 shrink-0" />
                          <span>Pin in Auto-Sync</span>
                        </button>
                        <div className="my-0.5 border-t border-crt-border/70" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleBulkSyncOverrideAction('default')}
                          className="w-full px-3 py-2 text-left flex items-center gap-2 text-crt-muted hover:text-crt-text hover:bg-crt-elevated/60 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          <span>Reset to Default</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <CollectionPickerPopover
                    mode="bulk"
                    align="right"
                    collections={collections}
                    selectedCount={selectedCatalogIds.size}
                    onAddToCollection={(colId) =>
                      handleAddItemsToCollection(colId, Array.from(selectedCatalogIds))
                    }
                    onRemoveFromCollection={(colId) =>
                      handleRemoveItemsFromCollection(colId, Array.from(selectedCatalogIds))
                    }
                    onCreateCollection={handleCreateCollection}
                    onBulkSetFavorite={(fav) =>
                      handleBulkSetFavorite(Array.from(selectedCatalogIds), fav)
                    }
                    onBulkSetSyncOverride={async (mode) => {
                      await handleBulkSetSyncOverride(Array.from(selectedCatalogIds), mode);
                    }}
                  />
                  {(selectedCatalogIds.size > items.length ||
                    items.some((i) => selectedCatalogIds.has(i.id) && !i.installedAt)) && (
                    <button
                      type="button"
                      disabled={markingInstalled}
                      onClick={() => void handleBulkSetInstalled(Array.from(selectedCatalogIds), true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-crt-border text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Flag Installed
                    </button>
                  )}
                  {(selectedCatalogIds.size > items.length ||
                    items.some((i) => selectedCatalogIds.has(i.id) && Boolean(i.installedAt))) && (
                    <button
                      type="button"
                      disabled={markingInstalled}
                      onClick={() => void handleBulkSetInstalled(Array.from(selectedCatalogIds), false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:border-crt-amber hover:text-crt-amber rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clear Installed
                    </button>
                  )}
                </>
              )}
              {confirmBulkCancelQueue ? (
                <>
                  <span className="text-xs font-mono text-crt-crimson tabular-nums">
                    Remove {selectionSummary.queuedOrDownloadingIds.length.toLocaleString()} release
                    {selectionSummary.queuedOrDownloadingIds.length === 1 ? '' : 's'} from download queue?
                    Active transfers stop immediately; catalog metadata stays intact.
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-mono text-crt-text cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={bulkCancelQueueIgnoreInSync}
                      disabled={bulkCancelingQueue}
                      onChange={(e) => setBulkCancelQueueIgnoreInSync(e.target.checked)}
                      className="h-3.5 w-3.5 accent-crt-crimson cursor-pointer"
                    />
                    <span>
                      {selectedCatalogIds.size > selectionSummary.queuedOrDownloadingIds.length
                        ? `Also ignore all ${selectedCatalogIds.size.toLocaleString()} selected in future Auto-Syncs`
                        : 'Also ignore in future Auto-Syncs'}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={
                      bulkCancelingQueue || selectionSummary.queuedOrDownloadingIds.length === 0
                    }
                    onClick={() =>
                      void handleBulkCancelQueuedDownloads(
                        selectionSummary.queuedOrDownloadingIds,
                        bulkCancelQueueIgnoreInSync,
                        bulkCancelQueueIgnoreInSync
                          ? collectRemainingSelectedIdsForIgnore(
                              selectedCatalogIds,
                              selectionSummary.queuedOrDownloadingIds,
                            )
                          : [],
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-crt-bg bg-crt-crimson hover:brightness-110 rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                  >
                    {bulkCancelingQueue ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {bulkCancelingQueue
                        ? 'Removing…'
                        : bulkCancelQueueIgnoreInSync
                          ? `Remove & Ignore (${selectionSummary.queuedOrDownloadingIds.length.toLocaleString()})`
                          : `Confirm Remove (${selectionSummary.queuedOrDownloadingIds.length.toLocaleString()})`}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={bulkCancelingQueue}
                    onClick={() => {
                      setConfirmBulkCancelQueue(false);
                      setBulkCancelQueueIgnoreInSync(false);
                    }}
                    className="px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              ) : confirmBulkEvict ? (
                <>
                  <span className="text-xs font-mono text-crt-amber tabular-nums">
                    Remove local files
                    {selectedEvictableSummary.knownBytes > 0
                      ? ` (${selectedEvictableSummary.allKnown ? '' : '≥'}${formatBytes(selectedEvictableSummary.knownBytes)})`
                      : ''}{' '}
                    from {selectedEvictableSummary.ids.length.toLocaleString()} game
                    {selectedEvictableSummary.ids.length === 1 ? '' : 's'}? Metadata &amp; install history stay intact.
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-mono text-crt-text cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={bulkEvictIgnoreInSync}
                      disabled={evictingLocalFiles}
                      onChange={(e) => setBulkEvictIgnoreInSync(e.target.checked)}
                      className="h-3.5 w-3.5 accent-crt-amber cursor-pointer"
                    />
                    <span>
                      {selectedCatalogIds.size > selectedEvictableSummary.ids.length
                        ? `Ignore all ${selectedCatalogIds.size.toLocaleString()} selected in Auto-Sync`
                        : 'Ignore in Auto-Sync'}
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={evictingLocalFiles || selectedEvictableSummary.ids.length === 0}
                    onClick={() =>
                      void handleEvictCatalogLocalFiles(selectedEvictableSummary.ids, {
                        ignoreInSync: bulkEvictIgnoreInSync,
                        clearSelection: true,
                        extraIgnoreIds: bulkEvictIgnoreInSync
                          ? collectRemainingSelectedIdsForIgnore(
                              selectedCatalogIds,
                              selectedEvictableSummary.ids,
                            )
                          : undefined,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-crt-bg bg-crt-amber hover:brightness-110 rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                  >
                    {evictingLocalFiles ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <HardDrive className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {evictingLocalFiles
                      ? evictProgress
                        ? `Freeing ${evictProgress.done.toLocaleString()}/${evictProgress.total.toLocaleString()}…`
                        : 'Freeing Space...'
                      : selectedEvictableSummary.knownBytes > 0
                        ? `Confirm Free ${selectedEvictableSummary.allKnown ? '' : '≥'}${formatBytes(selectedEvictableSummary.knownBytes)} (${selectedEvictableSummary.ids.length.toLocaleString()})`
                        : `Confirm Free Space (${selectedEvictableSummary.ids.length.toLocaleString()})`}
                  </button>
                  <button
                    type="button"
                    disabled={evictingLocalFiles}
                    onClick={() => {
                      setConfirmBulkEvict(false);
                      setBulkEvictIgnoreInSync(false);
                    }}
                    className="px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              ) : confirmBulkUninstall ? (
                <>
                  <span className="text-xs font-mono text-crt-amber">
                    Remove {selectedInstalledOnMountedIds.length.toLocaleString()} game
                    {selectedInstalledOnMountedIds.length === 1 ? '' : 's'} from{' '}
                    {effectiveMountedDeviceName || 'Device'}? Local mirror is untouched.
                  </span>
                  <button
                    type="button"
                    disabled={bulkUninstallBusy}
                    onClick={() => void handleBulkUninstallFromMounted()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-crt-bg bg-crt-amber hover:brightness-110 rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {bulkUninstallBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {bulkUninstallBusy
                      ? installer.uninstallProgress?.canceling
                        ? `Stopping (${installer.uninstallProgress.completed.toLocaleString()} / ${installer.uninstallProgress.total.toLocaleString()})...`
                        : installer.uninstallProgress && installer.uninstallProgress.total > 0
                          ? `Removing ${installer.uninstallProgress.completed.toLocaleString()} / ${installer.uninstallProgress.total.toLocaleString()}...`
                          : 'Removing...'
                      : `Confirm Uninstall (${selectedInstalledOnMountedIds.length.toLocaleString()})`}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(bulkUninstallBusy && installer.uninstallProgress?.canceling)}
                    onClick={() => {
                      if (bulkUninstallBusy) {
                        installer.cancelUninstall();
                      } else {
                        setConfirmBulkUninstall(false);
                      }
                    }}
                    className={`px-3 py-1.5 text-xs rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      bulkUninstallBusy
                        ? 'border border-crt-crimson/70 bg-crt-crimson/10 text-crt-crimson hover:bg-crt-crimson/20 font-medium'
                        : 'border border-crt-border text-crt-muted hover:text-crt-text'
                    }`}
                  >
                    {bulkUninstallBusy && installer.uninstallProgress?.canceling
                      ? 'Canceling...'
                      : bulkUninstallBusy
                        ? 'Cancel Uninstall'
                        : 'Cancel'}
                  </button>
                </>
              ) : confirmCatalogBulk ? (
                <>
                  <button
                    type="button"
                    disabled={deletingKey === 'catalog-bulk'}
                    onClick={() => void handleDeleteCatalogItems(Array.from(selectedCatalogIds))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-crt-bg bg-crt-crimson hover:brightness-110 rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    {deletingKey === 'catalog-bulk' ? 'Deleting...' : `Confirm Delete (${selectedCatalogIds.size})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCatalogBulk(false)}
                    className="px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    title="Permanently delete selected releases from both Catalog and Disk"
                    onClick={() => {
                      setConfirmBulkUninstall(false);
                      setConfirmBulkEvict(false);
                      setConfirmBulkCancelQueue(false);
                      setConfirmCatalogBulk(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs border border-crt-crimson/60 text-crt-crimson hover:bg-crt-crimson/10 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    Delete Selected ({selectedCatalogIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCatalogIds(new Set());
                      setConfirmBulkEvict(false);
                      setBulkEvictIgnoreInSync(false);
                    }}
                    className="px-3 py-1.5 text-xs border border-crt-border text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Clear Selection
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main Content View */}
      {viewMode === 'catalog' ? (
        <div className="relative crt-panel-living border border-crt-border bg-crt-surface rounded-md overflow-hidden">
          <div aria-hidden="true" className="crt-edge-beam">
            <span />
          </div>
          {loading ? (
            <div className="p-6 space-y-3">
              {[0, 1, 2, 3, 4].map((row) => (
                <div key={row} className="h-10 bg-crt-bg border border-crt-border rounded animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <FileArchive className="h-6 w-6 text-crt-muted mx-auto" />
              <p className="text-sm font-medium text-crt-text">
                {isViewingReadyToQueueOnly
                  ? 'All matching releases are already queued or downloaded'
                  : hasActiveFilters
                    ? 'No catalog releases match your active filters'
                    : 'No mirrored repository items yet'}
              </p>
              <p className="text-xs text-crt-muted max-w-md mx-auto">
                {isViewingReadyToQueueOnly
                  ? 'There are no unqueued releases remaining under your current filters.'
                  : hasActiveFilters
                    ? 'Adjust or reset your active search and dropdown filters to display all indexed releases.'
                    : 'Run an Incremental Sync from the Sync tab to crawl retrogametalk.com/repo and mirror releases locally.'}
              </p>
              {isViewingReadyToQueueOnly ? (
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStatuses([])}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-crt-phosphor/60 bg-crt-phosphor/10 text-crt-phosphor hover:bg-crt-phosphor/20 rounded transition-colors cursor-pointer"
                  >
                    Show All Matching Releases
                  </button>
                  {onOpenQueueManager && status.totals.queuedItems > 0 && (
                    <button
                      type="button"
                      onClick={onOpenQueueManager}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-crt-border bg-crt-bg text-crt-text hover:border-crt-phosphor/60 hover:text-crt-phosphor rounded transition-colors cursor-pointer"
                    >
                      Open Queue Manager ({status.totals.queuedItems.toLocaleString()})
                    </button>
                  )}
                </div>
              ) : hasActiveFilters ? (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={clearCatalogFilters}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium border border-crt-amber/60 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/20 rounded transition-colors cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    Clear All Filters ({activeFilterCount})
                  </button>
                </div>
              ) : null}
            </div>
          ) : catalogLayout === 'table' ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-crt-border bg-crt-bg text-[11px] font-mono text-crt-muted">
                    <th className="py-2.5 pl-4 pr-2 w-9">
                      <input
                        type="checkbox"
                        checked={allCatalogSelected}
                        onChange={toggleAllCatalog}
                        aria-label="Select all filtered catalog items"
                        className="accent-crt-phosphor cursor-pointer"
                      />
                    </th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => setSort((cur) => (cur === 'system_asc' ? 'system_desc' : 'system_asc'))}
                        className={`inline-flex items-center gap-1 font-medium whitespace-nowrap shrink-0 transition-colors hover:text-crt-text cursor-pointer focus-visible:outline-none focus-visible:text-crt-phosphor ${
                          sort === 'system_asc' || sort === 'system_desc' ? 'text-crt-phosphor' : ''
                        }`}
                        title="Sort by console system"
                      >
                        <span>System</span>
                        {sort === 'system_asc' ? (
                          <ArrowUp className="h-3 w-3 shrink-0" />
                        ) : sort === 'system_desc' ? (
                          <ArrowDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">
                      <button
                        type="button"
                        onClick={() => setSort((cur) => (cur === 'title_asc' ? 'title_desc' : 'title_asc'))}
                        className={`inline-flex items-center gap-1 font-medium whitespace-nowrap shrink-0 transition-colors hover:text-crt-text cursor-pointer focus-visible:outline-none focus-visible:text-crt-phosphor ${
                          sort === 'title_asc' || sort === 'title_desc' ? 'text-crt-phosphor' : ''
                        }`}
                        title="Sort alphabetically by title"
                      >
                        <span>Release &amp; Mirrored Path</span>
                        {sort === 'title_asc' ? (
                          <ArrowUp className="h-3 w-3 shrink-0" />
                        ) : sort === 'title_desc' ? (
                          <ArrowDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setSort((cur) => (cur === 'rating_desc' ? 'rating_asc' : 'rating_desc'))
                        }
                        className={`inline-flex items-center justify-end gap-1 font-medium whitespace-nowrap shrink-0 transition-colors hover:text-crt-text cursor-pointer focus-visible:outline-none focus-visible:text-crt-phosphor ${
                          sort === 'rating_desc' || sort === 'rating_asc' || sort === 'votes_desc'
                            ? 'text-crt-amber'
                            : ''
                        }`}
                        title="Sort by RetroGameTalk Users Score (use Sort menu for Most Voted)"
                      >
                        <span>{sort === 'votes_desc' ? 'Most Voted' : 'Score'}</span>
                        {sort === 'rating_asc' ? (
                          <ArrowUp className="h-3 w-3 shrink-0" />
                        ) : sort === 'rating_desc' || sort === 'votes_desc' ? (
                          <ArrowDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => setSort((cur) => (cur === 'size_desc' ? 'size_asc' : 'size_desc'))}
                        className={`inline-flex items-center justify-end gap-1 font-medium whitespace-nowrap shrink-0 transition-colors hover:text-crt-text cursor-pointer focus-visible:outline-none focus-visible:text-crt-phosphor ${
                          sort === 'size_desc' || sort === 'size_asc' ? 'text-crt-phosphor' : ''
                        }`}
                        title="Sort by file size"
                      >
                        <span>Size</span>
                        {sort === 'size_asc' ? (
                          <ArrowUp className="h-3 w-3 shrink-0" />
                        ) : sort === 'size_desc' ? (
                          <ArrowDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                      </button>
                    </th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => setSort((cur) => (cur === 'submitted_desc' ? 'submitted_asc' : 'submitted_desc'))}
                        className={`inline-flex items-center justify-end gap-1 font-medium whitespace-nowrap shrink-0 transition-colors hover:text-crt-text cursor-pointer focus-visible:outline-none focus-visible:text-crt-phosphor ${
                          sort === 'submitted_desc' || sort === 'submitted_asc' || sort === 'downloaded_desc' || sort === 'discovered_desc'
                            ? 'text-crt-phosphor'
                            : ''
                        }`}
                        title="Toggle newest/oldest site submissions"
                      >
                        <span>
                          {sort === 'downloaded_desc'
                            ? 'Downloaded'
                            : sort === 'discovered_desc'
                              ? 'Discovered'
                              : 'Submitted'}
                        </span>
                        {sort === 'submitted_asc' ? (
                          <ArrowUp className="h-3 w-3 shrink-0" />
                        ) : sort === 'submitted_desc' || sort === 'downloaded_desc' || sort === 'discovered_desc' ? (
                          <ArrowDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-50" />
                        )}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-crt-border text-xs">
                  {items.map((item, idx) => {
                    const checked = selectedCatalogIds.has(item.id);
                    const isDeletingThis = deletingKey === `item-${item.id}`;
                    const showCoverThumb = Boolean(item.coverLocalPath) && !failedCovers.has(item.id);
                    const assetVersion = item.metadata?.fetchedAt
                      ? `&v=${encodeURIComponent(item.metadata.fetchedAt)}`
                      : '';
                    const subMeta = [
                      item.genres.length > 0 ? item.genres.join(', ') : null,
                      item.regions.length > 0 ? item.regions.join(', ') : null,
                      item.releaseYear,
                      `${item.filesCount} file${item.filesCount === 1 ? '' : 's'}`,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    const tagsDisplay =
                      item.releaseTags.length > 0 ? item.releaseTags.join(' · ') : item.releaseType;
                    const transfer = resolveItemTransferProgress(
                      item.status,
                      item.id,
                      status.activeTransfer,
                      item.files,
                      status.activeTransfers,
                    );
                    const itemInstall = resolveItemDeviceInstallState(
                      item.id,
                      installer.job,
                      installer.metrics,
                      effectiveMountedDeviceName,
                    );
                    const canQuickInstall = isCatalogStatusInstallable(item.status);
                    const isReinstallOnMounted = isItemInstalledOnMountedDevice({
                      mountedDeviceName: effectiveMountedDeviceName,
                      activeDeviceId: activeDeviceProfile?.id ?? null,
                      deviceInstalls: item.deviceInstalls,
                      installedAt: item.installedAt,
                      installedDeviceLabel: item.installedDeviceLabel,
                      liveInstallState: itemInstall,
                      installerIsBusy: installer.isBusy,
                    });
                    const installedDevicesBadge = formatInstalledDevicesBadge(item);
                    const updateInfo = classifyMultiDeviceUpdateState(item, {
                      deviceId: effectiveDeviceId,
                    });
                    const mountedUpdateInfo =
                      effectiveMountedDeviceName && activeDeviceProfile?.id
                        ? classifyMultiDeviceUpdateState(item, {
                            deviceId: activeDeviceProfile.id,
                          })
                        : updateInfo;
                    const displayUpdateLabel = updateInfo.badgeLabel || updateInfo.summaryLabel;
                    const isOtherInstallBusy =
                      installer.isBusy && !installer.canAppendToQueue && !itemInstall.isActive;
                    const canQueueMoreHere = installer.canAppendToQueue && !itemInstall.isActive;

                    return (
                      <tr
                        key={item.id}
                        onClick={() => void openDetailItem(item, idx)}
                        className={`crt-table-row cursor-pointer transition-colors ${
                          checked ? 'bg-crt-phosphor/5' : 'hover:bg-crt-elevated'
                        }`}
                      >
                        <td className="pl-4 pr-2 py-2" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCatalogItem(item.id)}
                              aria-label={`Select ${item.title}`}
                              className="accent-crt-phosphor cursor-pointer"
                            />
                            <button
                              type="button"
                              onClick={() => void handleToggleFavoriteItem(item)}
                              aria-label={
                                item.isFavorite
                                  ? `Remove ${item.title} from Favorites`
                                  : `Add ${item.title} to Favorites`
                              }
                              aria-pressed={item.isFavorite}
                              title={item.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                              className={`p-0.5 rounded transition-colors cursor-pointer ${
                                item.isFavorite
                                  ? 'text-crt-amber hover:text-crt-amber/80'
                                  : 'text-crt-border-strong hover:text-crt-amber'
                              }`}
                            >
                              <Star
                                className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-crt-amber' : ''}`}
                              />
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-crt-text whitespace-nowrap">
                          {item.systemName}
                        </td>
                        <td className="px-3 py-2 max-w-md">
                          <div className="flex items-center gap-3 min-w-0">
                            <LazyCoverImage
                              itemId={item.id}
                              title={item.title}
                              systemName={item.systemName}
                              hasLocalCover={Boolean(item.coverLocalPath)}
                              hasRemoteCover={Boolean(item.metadata?.coverUrl)}
                              assetVersion={assetVersion}
                              failed={failedCovers.has(item.id)}
                              compact
                              onError={() =>
                                setFailedCovers((prev) => {
                                  const next = new Set(prev);
                                  next.add(item.id);
                                  return next;
                                })
                              }
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-medium text-crt-text truncate">
                                  {item.title}
                                </span>
                                {item.syncOverride === 'pin' && (
                                  <span
                                    title="Pinned: always included in automatic sync"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.25 text-[10px] font-mono border border-crt-phosphor/50 bg-crt-phosphor/10 text-crt-phosphor rounded shrink-0"
                                  >
                                    <Pin className="h-2.5 w-2.5" />
                                    Pin
                                  </span>
                                )}
                                {item.syncOverride === 'ignore' && (
                                  <span
                                    title="Ignored: skipped during automatic sync"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.25 text-[10px] font-mono border border-crt-crimson/45 bg-crt-crimson/10 text-crt-crimson rounded shrink-0"
                                  >
                                    <Ban className="h-2.5 w-2.5" />
                                    Ignored
                                  </span>
                                )}
                              </div>
                              {subMeta && (
                                <div className="text-[11px] text-crt-muted truncate">{subMeta}</div>
                              )}
                              <div className="font-mono text-[11px] text-crt-muted/80 truncate">
                                {item.remotePath}
                              </div>
                              {item.errorMessage && (
                                <div className="font-mono text-[11px] text-crt-crimson truncate">
                                  {item.errorMessage}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2 font-mono text-crt-muted max-w-xs">
                          <span className="line-clamp-2">{tagsDisplay}</span>
                        </td>
                        <td className="px-3 py-2 font-mono text-right tabular-nums whitespace-nowrap">
                          {item.userRating !== null && item.userRating !== undefined && item.userRating > 0 ? (
                            <span
                              title={[
                                item.userRatingVotes
                                  ? `Users Score: ${formatUserRating(item.userRating)} / 5.0 (${item.userRatingVotes.toLocaleString()} votes)`
                                  : `Users Score: ${formatUserRating(item.userRating)} / 5.0`,
                                item.votedRank ? `#${item.votedRank.toLocaleString()} Most Voted in ${item.systemName}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                              className="inline-flex items-center justify-end gap-1 text-crt-amber font-medium"
                            >
                              {sort === 'votes_desc' && item.votedRank && (
                                <span className="text-[10px] text-crt-muted font-normal mr-0.5">
                                  #{item.votedRank}
                                </span>
                              )}
                              <Star className="h-3 w-3 fill-crt-amber shrink-0" />
                              <span>{formatUserRating(item.userRating)}</span>
                            </span>
                          ) : (
                            <span className="text-crt-muted/50">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono text-right text-crt-text tabular-nums whitespace-nowrap">
                          {transfer.active
                            ? transfer.totalBytes
                              ? formatBytes(transfer.totalBytes)
                              : item.fileSizeBytes > 0
                                ? formatBytes(item.fileSizeBytes)
                                : transfer.bytesReceived > 0
                                  ? formatBytes(transfer.bytesReceived)
                                  : 'Pending'
                            : item.sizeIsEstimated && item.fileSizeBytes > 0
                              ? `~${formatBytes(item.fileSizeBytes)}`
                              : formatBytes(item.fileSizeBytes)}
                        </td>
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          {transfer.active ? (
                            <div className="min-w-[180px] max-w-[230px] space-y-1.5">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                                  <span
                                    className={`inline-flex items-center gap-1 font-medium ${
                                      transfer.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                                    }`}
                                    title={transfer.filename || undefined}
                                  >
                                    <Download className="h-3 w-3 shrink-0" />
                                    <span>
                                      {transfer.mode === 'preparing'
                                        ? 'Preparing'
                                        : transfer.fileSequenceLabel
                                          ? transfer.percent !== null
                                            ? `${transfer.fileSequenceLabel} · ${transfer.percent}%`
                                            : transfer.fileSequenceLabel
                                          : transfer.percent !== null
                                            ? `Downloading · ${transfer.percent}%`
                                            : 'Downloading'}
                                    </span>
                                  </span>
                                  {transfer.speedLabel && (
                                    <span className="text-crt-muted">{transfer.speedLabel}</span>
                                  )}
                                </div>
                                <div
                                  role="progressbar"
                                  aria-label={`Current file download progress for ${item.title}`}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-valuenow={transfer.percent ?? undefined}
                                  className="h-1.5 w-full bg-crt-bg border border-crt-border rounded-sm overflow-hidden"
                                >
                                  {transfer.mode === 'determinate' ? (
                                    <div
                                      className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-200"
                                      style={{ width: `${transfer.percent}%` }}
                                    />
                                  ) : (
                                    <div
                                      className={`h-full crt-progress-indeterminate ${
                                        transfer.mode === 'preparing' ? 'bg-crt-amber' : 'bg-crt-phosphor'
                                      }`}
                                    />
                                  )}
                                </div>
                                <div className="text-[10px] text-crt-muted tabular-nums truncate">
                                  {transfer.bytesLabel}
                                </div>
                              </div>

                              {transfer.overall.show && (
                                <div className="pt-1 border-t border-crt-border/70 space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums">
                                    <span className="text-crt-muted">
                                      Overall · {transfer.overall.completedFiles}/{transfer.overall.totalFiles} files
                                    </span>
                                    <span className="text-crt-phosphor font-semibold">
                                      {transfer.overall.percent}%
                                    </span>
                                  </div>
                                  <div
                                    role="progressbar"
                                    aria-label={`Overall catalog item progress for ${item.title}`}
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={transfer.overall.percent}
                                    className="h-1 w-full bg-crt-bg border border-crt-border rounded-sm overflow-hidden"
                                  >
                                    <div
                                      className="h-full bg-crt-phosphor/80 crt-progress-beam transition-all duration-200"
                                      style={{ width: `${transfer.overall.percent}%` }}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : itemInstall.isActive ? (
                            <div className="min-w-[180px] max-w-[230px] space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                                <span
                                  className={`inline-flex items-center gap-1 font-medium truncate ${
                                    itemInstall.mode === 'preparing'
                                      ? 'text-crt-amber'
                                      : 'text-crt-phosphor'
                                  }`}
                                  title={itemInstall.destinationPath || itemInstall.stageLabel}
                                >
                                  <HardDrive className="h-3 w-3 shrink-0" />
                                  <span className="truncate">
                                    {itemInstall.stage === 'queued'
                                      ? 'Queued'
                                      : itemInstall.stage === 'finalizing'
                                        ? 'Finalizing…'
                                        : itemInstall.stage === 'converting_chd'
                                          ? itemInstall.percent !== null
                                            ? `Converting .chd · ${itemInstall.percent}%`
                                            : 'Converting .chd…'
                                          : itemInstall.stage === 'extracting'
                                            ? 'Extracting…'
                                            : itemInstall.stage === 'inspecting' ||
                                                itemInstall.stage === 'scanning_device'
                                              ? 'Preparing…'
                                              : itemInstall.percent !== null
                                                ? `Installing · ${itemInstall.percent}%`
                                                : 'Installing…'}
                                  </span>
                                </span>
                                {itemInstall.speedLabel && (
                                  <span className="text-crt-muted shrink-0">
                                    {itemInstall.speedLabel}
                                  </span>
                                )}
                              </div>
                              <div
                                role="progressbar"
                                aria-label={`Device install progress for ${item.title}`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={itemInstall.percent ?? undefined}
                                className="h-1.5 w-full bg-crt-bg border border-crt-border rounded-sm overflow-hidden"
                              >
                                {itemInstall.mode === 'determinate' &&
                                itemInstall.percent !== null ? (
                                  <div
                                    className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-150"
                                    style={{ width: `${itemInstall.percent}%` }}
                                  />
                                ) : (
                                  <div
                                    className={`h-full crt-progress-indeterminate ${
                                      itemInstall.mode === 'preparing'
                                        ? 'bg-crt-amber'
                                        : 'bg-crt-phosphor'
                                    }`}
                                  />
                                )}
                              </div>
                              <div className="text-[10px] text-crt-muted tabular-nums truncate">
                                {itemInstall.bytesLabel}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span
                                className={`inline-flex items-center gap-1.5 ${
                                  item.status === 'downloaded'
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
                                {item.status === 'available' && <Cloud className="h-3.5 w-3.5" />}
                                {item.status === 'skipped' && <SkipForward className="h-3.5 w-3.5" />}
                                {item.status === 'failed' && <XCircle className="h-3.5 w-3.5" />}
                                {item.status === 'partial' && <AlertCircle className="h-3.5 w-3.5" />}
                                {item.status}
                              </span>
                              {installedDevicesBadge && (
                                <div
                                  title={updateInfo.tooltip || installedDevicesBadge.tooltip}
                                  className="space-y-0.5"
                                >
                                  <div className="flex items-center gap-1.5 text-[11px] text-crt-text/90">
                                    <HardDrive className="h-3 w-3 text-crt-phosphor shrink-0" />
                                    <span className="truncate max-w-[160px]">
                                      {installedDevicesBadge.label}
                                    </span>
                                  </div>
                                  {updateInfo.hasUpdate && displayUpdateLabel && (
                                    <div className="flex items-center gap-1 text-[11px] text-crt-amber font-medium">
                                      <ArrowUpCircle className="h-3 w-3 shrink-0" />
                                      <span className="truncate max-w-[180px]">
                                        {displayUpdateLabel}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td
                          className="px-4 py-2 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-2">
                            {(item.status === 'available' || (item.status === 'queued' && includePausedQueued)) && onQueueDownload ? (
                              <QueueDownloadSplitButton
                                label={item.status === 'queued' ? 'Resume' : 'Download'}
                                loadingLabel="Queueing..."
                                loading={queueingIds.has(item.id)}
                                disabled={!status.auth.hasCompletedLogin}
                                title={
                                  !status.auth.hasCompletedLogin
                                    ? 'Verify login in System Settings before downloading'
                                    : item.status === 'queued'
                                      ? 'Resume downloading this paused queued release'
                                      : 'Queue this release for download'
                                }
                                showPriorityMenu={
                                  status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                                }
                                waitingQueueCount={status.totals.queuedItems}
                                onQueue={(priority) =>
                                  void handleQueueIds([item.id], false, undefined, { priority })
                                }
                                variant="phosphor-outline"
                                size="sm"
                              />
                            ) : (
                              <>
                                {!canQuickInstall &&
                                  item.status !== 'failed' &&
                                  item.status !== 'partial' && (
                                    <span
                                      className="font-mono text-[11px] text-crt-muted tabular-nums"
                                      title={
                                        sort === 'downloaded_desc'
                                          ? 'Downloaded to disk'
                                          : sort === 'discovered_desc'
                                            ? 'Indexed into catalog'
                                            : item.publishedAt
                                              ? 'Site submission date'
                                              : item.remoteUpdatedAt
                                                ? 'Site updated date'
                                                : 'Indexed into catalog'
                                      }
                                    >
                                      {formatDateTime(
                                        sort === 'downloaded_desc'
                                          ? item.downloadedAt || item.discoveredAt
                                          : sort === 'discovered_desc'
                                            ? item.discoveredAt
                                            : item.publishedAt || item.remoteUpdatedAt || item.downloadedAt || item.discoveredAt,
                                      )}
                                    </span>
                                  )}

                                {canQuickInstall && item.status !== 'partial' && (
                                  <span
                                    className="hidden xl:inline font-mono text-[11px] text-crt-muted tabular-nums"
                                    title={
                                      sort === 'downloaded_desc'
                                        ? 'Downloaded to disk'
                                        : sort === 'discovered_desc'
                                          ? 'Indexed into catalog'
                                          : item.publishedAt
                                            ? 'Site submission date'
                                            : item.remoteUpdatedAt
                                              ? 'Site updated date'
                                              : 'Indexed into catalog'
                                    }
                                  >
                                    {formatDateTime(
                                      sort === 'downloaded_desc'
                                        ? item.downloadedAt || item.discoveredAt
                                        : sort === 'discovered_desc'
                                          ? item.discoveredAt
                                          : item.publishedAt || item.remoteUpdatedAt || item.downloadedAt || item.discoveredAt,
                                    )}
                                  </span>
                                )}

                                {updateInfo.needsLocalDownload && onQueueDownload ? (
                                  <QueueDownloadSplitButton
                                    label="Download Update"
                                    loadingLabel="Queueing..."
                                    loading={queueingIds.has(item.id)}
                                    disabled={!status.auth.hasCompletedLogin}
                                    title={
                                      !status.auth.hasCompletedLogin
                                        ? 'Verify login in System Settings before downloading'
                                        : updateInfo.tooltip || 'Download latest update from RetroGameTalk'
                                    }
                                    showPriorityMenu={
                                      status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                                    }
                                    waitingQueueCount={status.totals.queuedItems}
                                    onQueue={(priority) =>
                                      void handleQueueIds([item.id], false, undefined, { priority })
                                    }
                                    variant="amber-outline"
                                    size="sm"
                                  />
                                ) : canQuickInstall ? (
                                  <button
                                    type="button"
                                    disabled={isOtherInstallBusy}
                                    title={
                                      mountedUpdateInfo.readyToUpgradeLocal
                                        ? !canQueueMoreHere && mountedUpdateInfo.tooltip
                                          ? mountedUpdateInfo.tooltip
                                          : formatQuickInstallTooltip({
                                              mountedDeviceName: effectiveMountedDeviceName,
                                              isReinstall: isReinstallOnMounted,
                                              isUpdateAvailable: true,
                                              isActive: itemInstall.isActive,
                                              isOtherBusy: isOtherInstallBusy,
                                              canQueueMore: canQueueMoreHere,
                                            })
                                        : formatQuickInstallTooltip({
                                            mountedDeviceName: effectiveMountedDeviceName,
                                            isReinstall: isReinstallOnMounted,
                                            isActive: itemInstall.isActive,
                                            isOtherBusy: isOtherInstallBusy,
                                            canQueueMore: canQueueMoreHere,
                                          })
                                    }
                                    onClick={() =>
                                      mountedUpdateInfo.readyToUpgradeLocal
                                        ? handleUpgradeItem(item)
                                        : handleQuickInstallItem(item)
                                    }
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border rounded transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer tabular-nums ${
                                      itemInstall.isActive
                                        ? 'border-crt-phosphor bg-crt-phosphor/15 text-crt-phosphor'
                                        : mountedUpdateInfo.readyToUpgradeLocal
                                          ? 'border-crt-amber/70 bg-crt-amber/12 text-crt-amber hover:bg-crt-amber/20'
                                          : isReinstallOnMounted
                                            ? 'border-crt-border text-crt-muted hover:border-crt-phosphor hover:text-crt-phosphor'
                                            : 'border-crt-phosphor/60 text-crt-phosphor hover:bg-crt-phosphor/10'
                                    }`}
                                  >
                                    {itemInstall.isActive ? (
                                      <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                                    ) : mountedUpdateInfo.readyToUpgradeLocal ? (
                                      <ArrowUpCircle className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <HardDrive className="h-3 w-3 shrink-0" />
                                    )}
                                    {itemInstall.isActive
                                      ? itemInstall.percent !== null
                                        ? `${itemInstall.percent}%`
                                        : itemInstall.stage === 'queued'
                                          ? 'Queued'
                                          : mountedUpdateInfo.readyToUpgradeLocal
                                            ? 'Updating'
                                            : 'Installing'
                                      : formatQuickInstallLabel({
                                          mountedDeviceName: effectiveMountedDeviceName,
                                          isReinstall: isReinstallOnMounted,
                                          isUpdateAvailable: mountedUpdateInfo.readyToUpgradeLocal,
                                          compact: true,
                                        })}
                                  </button>
                                ) : null}

                                {(item.status === 'failed' || item.status === 'partial') && (() => {
                                  const catalogRetryAvailability = evaluateRetryAvailability({
                                    activeRun: status.activeRun,
                                    hasCompletedLogin: status.auth.hasCompletedLogin,
                                    isDryRun: false,
                                  });
                                  return (
                                    <button
                                      type="button"
                                      disabled={effectiveRetryingId === item.id || !catalogRetryAvailability.allowed}
                                      title={
                                        catalogRetryAvailability.blockedReason
                                          ? catalogRetryAvailability.blockedReason
                                          : catalogRetryAvailability.willAppendToActiveRun
                                            ? `Queue retry into active ${catalogRetryAvailability.activeRunLabel}`
                                            : 'Re-fetch download link and retry failed/missing files'
                                      }
                                      onClick={() => void handleRetry(item.id)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-crt-border hover:border-crt-phosphor text-crt-text rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                      <RotateCcw className={`h-3 w-3 ${effectiveRetryingId === item.id ? 'animate-spin' : ''}`} />
                                      {effectiveRetryingId === item.id ? 'Retrying...' : 'Retry'}
                                    </button>
                                  );
                                })()}
                              </>
                            )}
                            <button
                              type="button"
                              disabled={isDeletingThis}
                              onClick={() => void handleDeleteCatalogItems([item.id])}
                              aria-label={`Delete ${item.title}`}
                              title="Delete release and local mirrored files"
                              className="p-1.5 border border-crt-border hover:border-crt-crimson text-crt-muted hover:text-crt-crimson rounded transition-colors disabled:opacity-50 cursor-pointer"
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
          ) : (
            <div>
              {/* Grid Header Bar */}
              <div className="px-4 py-2.5 border-b border-crt-border bg-crt-bg flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-crt-muted">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-crt-text">
                    <input
                      type="checkbox"
                      checked={allCatalogSelected}
                      onChange={toggleAllCatalog}
                      aria-label="Select all visible catalog items"
                      className="accent-crt-phosphor cursor-pointer"
                    />
                    <span>Select visible ({items.length})</span>
                  </label>
                  {totalItems > items.length && selectedCatalogIds.size < totalItems && (
                    <button
                      type="button"
                      disabled={selectingAllMatching}
                      onClick={() => void handleSelectAllMatching()}
                      className="text-crt-phosphor hover:underline whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {selectingAllMatching
                        ? 'Selecting all...'
                        : `Select all ${totalItems} matching`}
                    </button>
                  )}
                </div>
                <span>Click any release to inspect artwork, specs &amp; ROMs</span>
              </div>

              {/* Box-Art Grid */}
              <div className="p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                {items.map((item, idx) => {
                  const checked = selectedCatalogIds.has(item.id);
                  const showCover = Boolean(item.coverLocalPath) && !failedCovers.has(item.id);
                  const assetVersion = item.metadata?.fetchedAt
                    ? `&v=${encodeURIComponent(item.metadata.fetchedAt)}`
                    : '';
                  const subline = [
                    item.systemName,
                    item.releaseYear,
                    item.regions.length > 0 ? item.regions.join('/') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const tagsDisplay =
                    item.releaseTags.length > 0 ? item.releaseTags.join(' · ') : item.releaseType;
                  const transfer = resolveItemTransferProgress(
                    item.status,
                    item.id,
                    status.activeTransfer,
                    item.files,
                    status.activeTransfers,
                  );
                  const itemInstall = resolveItemDeviceInstallState(
                    item.id,
                    installer.job,
                    installer.metrics,
                    effectiveMountedDeviceName,
                  );
                  const canQuickInstall = isCatalogStatusInstallable(item.status);
                  const isReinstallOnMounted = isItemInstalledOnMountedDevice({
                    mountedDeviceName: effectiveMountedDeviceName,
                    activeDeviceId: activeDeviceProfile?.id ?? null,
                    deviceInstalls: item.deviceInstalls,
                    installedAt: item.installedAt,
                    installedDeviceLabel: item.installedDeviceLabel,
                    liveInstallState: itemInstall,
                    installerIsBusy: installer.isBusy,
                  });
                  const installedDevicesBadge = formatInstalledDevicesBadge(item);
                  const updateInfo = classifyMultiDeviceUpdateState(item, {
                    deviceId: effectiveDeviceId,
                  });
                  const mountedUpdateInfo =
                    effectiveMountedDeviceName && activeDeviceProfile?.id
                      ? classifyMultiDeviceUpdateState(item, {
                          deviceId: activeDeviceProfile.id,
                        })
                      : updateInfo;
                  const displayUpdateLabel = updateInfo.badgeLabel || updateInfo.summaryLabel;
                  const isOtherInstallBusy =
                    installer.isBusy && !installer.canAppendToQueue && !itemInstall.isActive;
                  const canQueueMoreHere = installer.canAppendToQueue && !itemInstall.isActive;

                  return (
                    <div
                      key={item.id}
                      onClick={() => void openDetailItem(item, idx)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void openDetailItem(item, idx);
                        }
                      }}
                      className={`crt-catalog-card group relative border rounded-md overflow-hidden bg-crt-bg cursor-pointer transition-colors flex flex-col text-left focus:outline-none focus:border-crt-phosphor ${
                        checked
                          ? 'border-crt-phosphor bg-crt-phosphor/5'
                          : 'border-crt-border hover:border-crt-border-strong'
                      }`}
                    >
                      {/* Cover Art Container */}
                      <div className="relative aspect-[3/4] bg-crt-surface border-b border-crt-border overflow-hidden">
                        <div aria-hidden="true" className="crt-card-holo" />
                        <LazyCoverImage
                          itemId={item.id}
                          title={item.title}
                          systemName={item.systemName}
                          hasLocalCover={Boolean(item.coverLocalPath)}
                          hasRemoteCover={Boolean(item.metadata?.coverUrl)}
                          assetVersion={assetVersion}
                          failed={failedCovers.has(item.id)}
                          padBottom={transfer.active || itemInstall.isActive}
                          onError={() =>
                            setFailedCovers((prev) => {
                              const next = new Set(prev);
                              next.add(item.id);
                              return next;
                            })
                          }
                        />

                        {transfer.active && (
                          <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-crt-bg via-crt-bg/92 to-transparent pt-10 px-3 pb-2.5 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                              <span
                                className={`inline-flex items-center gap-1.5 font-medium truncate ${
                                  transfer.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                                }`}
                              >
                                <Download className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {transfer.filename ||
                                    (transfer.mode === 'preparing' ? 'Preparing release…' : 'Downloading…')}
                                </span>
                              </span>
                              {transfer.fileSequenceLabel && (
                                <span className="text-[10px] text-crt-muted whitespace-nowrap shrink-0 tabular-nums">
                                  {transfer.fileSequenceLabel}
                                </span>
                              )}
                            </div>

                            <div
                              role="progressbar"
                              aria-label={`Current file download progress for ${item.title}`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={transfer.percent ?? undefined}
                              className="h-1.5 w-full bg-crt-surface/90 border border-crt-border rounded-sm overflow-hidden"
                            >
                              {transfer.mode === 'determinate' ? (
                                <div
                                  className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-200"
                                  style={{ width: `${transfer.percent}%` }}
                                />
                              ) : (
                                <div
                                  className={`h-full crt-progress-indeterminate ${
                                    transfer.mode === 'preparing' ? 'bg-crt-amber' : 'bg-crt-phosphor'
                                  }`}
                                />
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-crt-muted">
                              <span className="truncate text-crt-text/90">{transfer.bytesLabel}</span>
                              <span className="whitespace-nowrap shrink-0">
                                {transfer.speedLabel && <span>{transfer.speedLabel}</span>}
                                {transfer.speedLabel && transfer.percent !== null && (
                                  <span aria-hidden="true"> · </span>
                                )}
                                {transfer.percent !== null && (
                                  <span className="text-crt-phosphor font-semibold">{transfer.percent}%</span>
                                )}
                              </span>
                            </div>
                          </div>
                        )}

                        {!transfer.active && itemInstall.isActive && (
                          <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-crt-bg via-crt-bg/92 to-transparent pt-10 px-3 pb-2.5 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                              <span
                                className={`inline-flex items-center gap-1.5 font-medium truncate ${
                                  itemInstall.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                                }`}
                              >
                                <HardDrive className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {itemInstall.filename || itemInstall.stageLabel}
                                </span>
                              </span>
                              {itemInstall.fileSequenceLabel && (
                                <span className="text-[10px] text-crt-muted whitespace-nowrap shrink-0 tabular-nums">
                                  {itemInstall.fileSequenceLabel}
                                </span>
                              )}
                            </div>

                            <div
                              role="progressbar"
                              aria-label={`Device install progress for ${item.title}`}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={itemInstall.percent ?? undefined}
                              className="h-1.5 w-full bg-crt-surface/90 border border-crt-border rounded-sm overflow-hidden"
                            >
                              {itemInstall.mode === 'determinate' && itemInstall.percent !== null ? (
                                <div
                                  className="h-full bg-crt-phosphor crt-progress-beam transition-all duration-150"
                                  style={{ width: `${itemInstall.percent}%` }}
                                />
                              ) : (
                                <div
                                  className={`h-full crt-progress-indeterminate ${
                                    itemInstall.mode === 'preparing' ? 'bg-crt-amber' : 'bg-crt-phosphor'
                                  }`}
                                />
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-crt-muted">
                              <span className="truncate text-crt-text/90">{itemInstall.bytesLabel}</span>
                              <span className="whitespace-nowrap shrink-0">
                                {itemInstall.speedLabel && <span>{itemInstall.speedLabel}</span>}
                                {itemInstall.speedLabel && itemInstall.percent !== null && (
                                  <span aria-hidden="true"> · </span>
                                )}
                                {itemInstall.percent !== null && (
                                  <span className="text-crt-phosphor font-semibold">
                                    {itemInstall.percent}%
                                  </span>
                                )}
                              </span>
                            </div>
                          </div>
                        )}

                        <div
                          className="absolute top-2 left-2 z-10 p-1 rounded bg-crt-bg/85 border border-crt-border"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCatalogItem(item.id)}
                            aria-label={`Select ${item.title}`}
                            className="accent-crt-phosphor cursor-pointer block"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleToggleFavoriteItem(item);
                          }}
                          aria-label={
                            item.isFavorite
                              ? `Remove ${item.title} from Favorites`
                              : `Add ${item.title} to Favorites`
                          }
                          aria-pressed={item.isFavorite}
                          title={item.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
                          className={`absolute top-2 right-2 z-10 p-1.5 rounded border transition-all cursor-pointer ${
                            item.isFavorite
                              ? 'bg-crt-bg/90 border-crt-amber/70 text-crt-amber opacity-100'
                              : 'bg-crt-bg/80 border-crt-border text-crt-muted hover:text-crt-amber hover:border-crt-amber/60 opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${item.isFavorite ? 'fill-crt-amber' : ''}`}
                          />
                        </button>
                      </div>

                      {/* Card Body */}
                      <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                        <div className="space-y-1">
                          <h3 className="font-display text-sm font-semibold text-crt-text leading-snug line-clamp-2 group-hover:text-crt-phosphor transition-colors">
                            {item.title}
                          </h3>
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <p className="font-mono text-[11px] text-crt-muted truncate">{subline}</p>
                            {item.userRating !== null && item.userRating !== undefined && item.userRating > 0 && (
                              <span
                                title={[
                                  item.userRatingVotes
                                    ? `Users Score: ${formatUserRating(item.userRating)} / 5.0 (${item.userRatingVotes.toLocaleString()} votes)`
                                    : `Users Score: ${formatUserRating(item.userRating)} / 5.0`,
                                  item.votedRank ? `#${item.votedRank.toLocaleString()} Most Voted in ${item.systemName}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                                className="inline-flex items-center gap-0.5 font-mono text-[11px] font-medium text-crt-amber tabular-nums shrink-0"
                              >
                                {sort === 'votes_desc' && item.votedRank && (
                                  <span className="text-[10px] text-crt-muted font-normal mr-0.5">
                                    #{item.votedRank}
                                  </span>
                                )}
                                <Star className="h-3 w-3 fill-crt-amber shrink-0" />
                                <span>{formatUserRating(item.userRating)}</span>
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="font-mono text-[11px] text-crt-phosphor/90 truncate">
                              {tagsDisplay}
                            </p>
                            {item.syncOverride === 'pin' && (
                              <span
                                title="Pinned: always included in automatic sync"
                                className="inline-flex items-center gap-0.5 px-1 py-0.25 text-[10px] font-mono border border-crt-phosphor/50 bg-crt-phosphor/10 text-crt-phosphor rounded shrink-0"
                              >
                                <Pin className="h-2.5 w-2.5" />
                                Pin
                              </span>
                            )}
                            {item.syncOverride === 'ignore' && (
                              <span
                                title="Ignored: skipped during automatic sync"
                                className="inline-flex items-center gap-0.5 px-1 py-0.25 text-[10px] font-mono border border-crt-crimson/45 bg-crt-crimson/10 text-crt-crimson rounded shrink-0"
                              >
                                <Ban className="h-2.5 w-2.5" />
                                Ignored
                              </span>
                            )}
                          </div>
                          {installedDevicesBadge && (
                            <div
                              title={updateInfo.tooltip || installedDevicesBadge.tooltip}
                              className="space-y-0.5 pt-0.5"
                            >
                              <p className="flex items-center gap-1.5 font-mono text-[11px] text-crt-text/90 truncate">
                                <HardDrive className="h-3 w-3 text-crt-phosphor shrink-0" />
                                <span className="truncate">{installedDevicesBadge.label}</span>
                              </p>
                              {updateInfo.hasUpdate && displayUpdateLabel && (
                                <p className="flex items-center gap-1 font-mono text-[11px] text-crt-amber font-medium truncate">
                                  <ArrowUpCircle className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{displayUpdateLabel}</span>
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {transfer.active ? (
                          transfer.overall.show ? (
                            <div className="pt-2 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-crt-muted truncate">
                                  Overall · {transfer.overall.completedFiles}/{transfer.overall.totalFiles} files
                                </span>
                                <span className="text-crt-phosphor font-semibold shrink-0">
                                  {transfer.overall.percent}%
                                </span>
                              </div>
                              <div
                                role="progressbar"
                                aria-label={`Overall catalog item progress for ${item.title}`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={transfer.overall.percent}
                                className="h-1.5 w-full bg-crt-surface border border-crt-border rounded-sm overflow-hidden"
                              >
                                <div
                                  className="h-full bg-crt-phosphor/80 crt-progress-beam transition-all duration-200"
                                  style={{ width: `${transfer.overall.percent}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <div className="pt-2 border-t border-crt-border flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                              <span className="text-crt-text truncate">
                                {transfer.totalBytes
                                  ? formatBytes(transfer.totalBytes)
                                  : item.fileSizeBytes > 0
                                    ? formatBytes(item.fileSizeBytes)
                                    : transfer.bytesReceived > 0
                                      ? formatBytes(transfer.bytesReceived)
                                      : 'Pending'}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 shrink-0 ${
                                  transfer.mode === 'preparing' ? 'text-crt-amber' : 'text-crt-phosphor'
                                }`}
                              >
                                <Download className="h-3 w-3 shrink-0" />
                                <span>
                                  {transfer.percent !== null
                                    ? `${transfer.percent}%`
                                    : transfer.mode === 'preparing'
                                      ? 'preparing'
                                      : 'downloading'}
                                </span>
                              </span>
                            </div>
                          )
                        ) : itemInstall.isActive ? (
                          <div className="pt-2 border-t border-crt-border flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                            <span className="text-crt-text truncate">
                              {item.sizeIsEstimated && item.fileSizeBytes > 0 ? '~' : ''}
                              {formatBytes(item.fileSizeBytes)} · {item.filesCount}f
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                installer.openModal();
                              }}
                              title="View or cancel active device installation"
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-crt-phosphor bg-crt-phosphor/15 text-crt-phosphor rounded transition-colors shrink-0 cursor-pointer"
                            >
                              <Loader2 className="h-3 w-3 animate-spin shrink-0" />
                              <span>
                                {itemInstall.percent !== null
                                  ? `${itemInstall.percent}%`
                                  : itemInstall.stage === 'queued'
                                    ? 'Queued'
                                    : itemInstall.stage === 'finalizing'
                                      ? 'Finalizing'
                                      : 'Installing'}
                              </span>
                            </button>
                          </div>
                        ) : (
                          <div className="pt-2 border-t border-crt-border flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                            <span className="text-crt-text truncate">
                              {item.sizeIsEstimated && item.fileSizeBytes > 0 ? '~' : ''}
                              {formatBytes(item.fileSizeBytes)} · {item.filesCount}f
                            </span>
                            {updateInfo.needsLocalDownload && onQueueDownload ? (
                              <QueueDownloadSplitButton
                                label="Download Update"
                                loadingLabel="Queueing"
                                loading={queueingIds.has(item.id)}
                                disabled={!status.auth.hasCompletedLogin}
                                title={
                                  !status.auth.hasCompletedLogin
                                    ? 'Verify login in System Settings before downloading'
                                    : updateInfo.tooltip || 'Download latest update from RetroGameTalk'
                                }
                                showPriorityMenu={
                                  status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                                }
                                waitingQueueCount={status.totals.queuedItems}
                                onQueue={(priority) =>
                                  void handleQueueIds([item.id], false, undefined, { priority })
                                }
                                variant="amber-outline"
                                size="xs"
                              />
                            ) : (item.status === 'available' || (item.status === 'queued' && includePausedQueued)) && onQueueDownload ? (
                              <QueueDownloadSplitButton
                                label={item.status === 'queued' ? 'Resume' : 'Download'}
                                loadingLabel="Queueing"
                                loading={queueingIds.has(item.id)}
                                disabled={!status.auth.hasCompletedLogin}
                                title={
                                  !status.auth.hasCompletedLogin
                                    ? 'Verify login in System Settings before downloading'
                                    : item.status === 'queued'
                                      ? 'Resume downloading this paused queued release'
                                      : 'Queue this release for download'
                                }
                                showPriorityMenu={
                                  status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
                                }
                                waitingQueueCount={status.totals.queuedItems}
                                onQueue={(priority) =>
                                  void handleQueueIds([item.id], false, undefined, { priority })
                                }
                                variant="phosphor-outline"
                                size="xs"
                              />
                            ) : canQuickInstall ? (
                              <button
                                type="button"
                                disabled={isOtherInstallBusy}
                                title={
                                  mountedUpdateInfo.readyToUpgradeLocal
                                    ? !canQueueMoreHere && mountedUpdateInfo.tooltip
                                      ? mountedUpdateInfo.tooltip
                                      : formatQuickInstallTooltip({
                                          mountedDeviceName: effectiveMountedDeviceName,
                                          isReinstall: isReinstallOnMounted,
                                          isUpdateAvailable: true,
                                          isActive: false,
                                          isOtherBusy: isOtherInstallBusy,
                                          canQueueMore: canQueueMoreHere,
                                        })
                                    : formatQuickInstallTooltip({
                                        mountedDeviceName: effectiveMountedDeviceName,
                                        isReinstall: isReinstallOnMounted,
                                        isActive: false,
                                        isOtherBusy: isOtherInstallBusy,
                                        canQueueMore: canQueueMoreHere,
                                      })
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (mountedUpdateInfo.readyToUpgradeLocal) {
                                    handleUpgradeItem(item);
                                  } else {
                                    handleQuickInstallItem(item);
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded transition-colors shrink-0 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
                                  mountedUpdateInfo.readyToUpgradeLocal
                                    ? 'border-crt-amber/70 bg-crt-amber/12 text-crt-amber hover:bg-crt-amber/20'
                                    : isReinstallOnMounted
                                      ? 'border-crt-border text-crt-muted hover:border-crt-phosphor hover:text-crt-phosphor'
                                      : 'border-crt-phosphor/60 text-crt-phosphor hover:bg-crt-phosphor/10'
                                }`}
                              >
                                {mountedUpdateInfo.readyToUpgradeLocal ? (
                                  <ArrowUpCircle className="h-3 w-3 shrink-0" />
                                ) : (
                                  <HardDrive className="h-3 w-3 shrink-0" />
                                )}
                                {formatQuickInstallLabel({
                                  mountedDeviceName: effectiveMountedDeviceName,
                                  isReinstall: isReinstallOnMounted,
                                  isUpdateAvailable: mountedUpdateInfo.readyToUpgradeLocal,
                                  compact: true,
                                })}
                              </button>
                            ) : (
                              <span
                                className={`inline-flex items-center gap-1 shrink-0 ${
                                  item.status === 'downloaded'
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
                                {item.status === 'downloaded' && <CheckCircle2 className="h-3 w-3" />}
                                {item.status === 'available' && <Cloud className="h-3 w-3" />}
                                {item.status === 'skipped' && <SkipForward className="h-3 w-3" />}
                                {item.status === 'failed' && <XCircle className="h-3 w-3" />}
                                {item.status === 'partial' && <AlertCircle className="h-3 w-3" />}
                                {item.status}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : viewMode === 'stats' ? (
        <CatalogStatsPanel
          status={status}
          minFreeDiskGb={config.minFreeDiskGb}
          catalogRevision={catalogRevision}
          onStartCatalogIndex={onStartCatalogIndex}
          onInspectSystem={(slug) => {
            setSystems([slug]);
            setViewMode('catalog');
          }}
          onReclaimSpace={() => {
            setDownloadedFilter('only');
            setStatuses([]);
            setSort('size_desc');
            setViewMode('catalog');
          }}
        />
      ) : (
        <LocalDiskTreePanel
          downloadDir={status.storage.downloadDir}
          fsPath={fsPath}
          fsSearch={fsSearch}
          fsNodes={fsNodes}
          fsLoading={fsLoading}
          selectedFsPaths={selectedFsPaths}
          confirmFsBulk={confirmFsBulk}
          deletingKey={deletingKey}
          fsArchivePath={fsArchivePath}
          fsArchiveListing={fsArchiveListing}
          fsArchiveSubpath={fsArchiveSubpath}
          fsArchiveLoading={fsArchiveLoading}
          fsArchiveError={fsArchiveError}
          onPathChange={setFsPath}
          onSearchChange={setFsSearch}
          onToggleNode={toggleFsNode}
          onToggleAllVisible={toggleAllFsVisible}
          onClearSelection={() => {
            setSelectedFsPaths(new Set());
            setConfirmFsBulk(false);
          }}
          onConfirmBulkChange={setConfirmFsBulk}
          onDeletePaths={handleDeleteFsPaths}
          onOpenArchive={openFsArchive}
          onExitArchive={exitFsArchive}
          onArchiveSubpathChange={setFsArchiveSubpath}
        />
      )}

      {/* Slide-Over Game Detail Drawer */}
      <GameDetailDrawer
        item={activeDetailItem}
        activeRun={Boolean(status.activeRun)}
        activeRunRecord={status.activeRun}
        activeTransfer={status.activeTransfer}
        activeTransfers={status.activeTransfers}
        canSync={Boolean(status.auth.hasCompletedLogin)}
        retryingItem={effectiveRetryingId === activeDetailItem?.id}
        mountedDeviceName={effectiveMountedDeviceName}
        mountedDeviceId={activeDeviceProfile?.id ?? null}
        isInstallingToDevice={Boolean(activeDetailInstallState?.isActive)}
        isAnotherDeviceInstallBusy={Boolean(
          installer.isBusy && !installer.canAppendToQueue && !activeDetailInstallState?.isActive,
        )}
        canQueueDeviceInstall={Boolean(
          installer.canAppendToQueue && !activeDetailInstallState?.isActive,
        )}
        deviceInstallState={activeDetailInstallState}
        uninstallingFromDevice={Boolean(
          activeDetailItem && installer.uninstallingItemIds.has(activeDetailItem.id),
        )}
        waitingQueueCount={status.totals.queuedItems}
        hasActiveDownloadQueue={
          status.totals.queuedItems > 0 || status.activeRun?.triggerType === 'download' || (status.activeTransfers?.length ?? 0) > 0 || Boolean(status.activeTransfer)
        }
        navigation={detailNavigation}
        onClose={closeDetailDrawer}
        onItemUpdated={handleItemUpdated}
        onRetryItem={handleRetry}
        onQueueDownload={
          onQueueDownload
            ? (ids, opts) => handleQueueIds(ids, false, undefined, opts)
            : undefined
        }
        onExpressInstallToDevice={(id) =>
          handleQuickInstallIds(
            [id],
            activeDetailItem && activeDetailItem.id === id ? activeDetailItem : undefined,
          )
        }
        onUpgradeOnDevice={(id) =>
          handleUpgradeIds(
            [id],
            activeDetailItem && activeDetailItem.id === id ? activeDetailItem : undefined,
          )
        }
        onExportToSdCard={(id) =>
          void installer.openReviewQueue([id], currentSmartFilterContext, knownItemMetaMap)
        }
        onUninstallFromDevice={async (targetItem) => {
          const res = await installer.uninstallItemsFromMountedDevice([targetItem]);
          if (res.uninstalledCount > 0) {
            await loadCatalog(true);
          }
          return res;
        }}
        onCancelDeviceInstall={installer.cancelInstall}
        onDismissDeviceInstall={installer.dismissJob}
        onViewDeviceInstallQueue={installer.openModal}
        collections={collections}
        onToggleFavorite={handleToggleFavoriteItem}
        onSetSyncOverride={async (targetItem, mode) => {
          await handleBulkSetSyncOverride([targetItem.id], mode);
        }}
        onAddItemToCollection={(colId, itemId) => handleAddItemsToCollection(colId, [itemId])}
        onRemoveItemFromCollection={(colId, itemId) =>
          handleRemoveItemsFromCollection(colId, [itemId])
        }
        onCreateCollection={handleCreateCollection}
        onEvictLocalFiles={(id, opts) =>
          handleEvictCatalogLocalFiles([id], { ignoreInSync: opts?.ignoreInSync })
        }
        onDeleteItem={async (id) => {
          await handleDeleteCatalogItems([id]);
        }}
      />

      <EphemeralFloatingToast
        message={installer.mountError && !installer.modalOpen ? installer.mountError : null}
        tone="amber"
        onDismiss={installer.clearMountError}
        className="bottom-4 right-4 z-40 px-4 py-3 rounded shadow-lg"
      />
    </div>
  );
}
