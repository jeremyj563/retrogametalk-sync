export type { CatalogRatingFilterMode } from './shared/catalogRating';
export type { CatalogSortOption } from './shared/catalogSort';
export type {
  RomNamingPreviewSample,
  RomNamingTypeKey,
  RomNamingTypeOverrides,
} from './shared/romNaming';
export type {
  StorageFolderMappingConfig,
  StorageRomCategoryKey,
  SystemTypeFolderOverride,
  SystemTypeSubfolderMode,
} from './shared/storageFolderMappings';
export type {
  ChdCacheStats,
  ChdConversionMode,
  ChdJobSnapshot,
  ChdJobStatus,
  DiscExportConfig,
  M3uLayoutMode,
  RuntimeCapabilities,
} from './shared/discExport';
export type { LiveIndexerReloadReceipt } from './shared/catalogIndexerPlan';
export type { LiveSyncReloadReceipt, SyncOverrideMode } from './shared/syncRuleMatcher';
export type { GenreFilterMode } from './shared/genreFilter';
export type NavSection =
  | 'monitor'
  | 'catalog'
  | 'sync-rules'
  | 'device-export'
  | 'settings';

export type ConfigSectionTarget =
  | 'schedule'
  | 'systems'
  | 'releaseTypes'
  | 'genres'
  | 'romNaming'
  | 'storageMappings'
  | 'auth'
  | 'pacing';

export type OperationsSectionTarget = ConfigSectionTarget;

export interface ConfigFocusRequest {
  target: ConfigSectionTarget;
  nonce: number;
}

export type OperationsFocusRequest = ConfigFocusRequest;

export interface ConfigDirtyState {
  isDirty: boolean;
  changedSections: string[];
}

export interface ConfigPanelHandle {
  save: () => Promise<boolean>;
  discard: () => void;
}
export type RunTrigger = 'scheduled' | 'manual' | 'retry' | 'download';
export type SyncScope = 'incremental' | 'full';
export type RunMode = SyncScope | 'dry_run';
export type RunStatus = 'running' | 'completed' | 'stopped' | 'failed';
export type FileItemStatus = 'available' | 'queued' | 'downloading' | 'downloaded' | 'skipped' | 'failed';
export type ItemStatus = FileItemStatus | 'partial';
export type LogLevel = 'debug' | 'info' | 'download' | 'throttle' | 'warn' | 'error';

export interface SystemIndexCursor {
  lastIndexedAt: string;
  totalWpPosts: number;
  totalPages: number;
  pagesIndexed: number;
  fullyIndexed: boolean;
  scope: 'filtered' | 'full';
}

export type CatalogIndexerPhase = 'metadata' | 'scores';

export interface CatalogIndexerStatus {
  active: boolean;
  scope: 'filtered' | 'full' | null;
  mode?: 'delta' | 'full' | 'mixed' | 'scores' | null;
  phase?: CatalogIndexerPhase | null;
  auto?: boolean;
  currentSystem: string | null;
  systemsCompleted: number;
  systemsTotal: number;
  currentPage: number;
  totalPages: number;
  indexedCount: number;
  ratedCount?: number;
  ratingsUpdatedCount?: number;
  remainingUnindexedSystems: number;
  waitingForSync?: boolean;
  lastError: string | null;
}

export interface RatingsSyncStatus {
  active: boolean;
  auto?: boolean;
  scope: 'filtered' | 'full' | null;
  currentSystem: string | null;
  systemsCompleted: number;
  systemsTotal: number;
  currentPage: number;
  totalPages: number;
  updatedCount: number;
  ratedCount: number;
  waitingForSync?: boolean;
  lastError: string | null;
}

export interface ScraperConfigPublic {
  baseUrl: string;
  loginUrl: string;
  username: string;
  password: string;
  hasPassword: boolean;
  dataDir: string;
  downloadDir: string;
  cronSchedule: string;
  scheduleEnabled: boolean;
  baseDelayMs: number;
  minDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
  maxRetries: number;
  maxConcurrency: number;
  adaptiveBurstEnabled: boolean;
  adaptiveBurstMax: number;
  downloadChunkConcurrency: number;
  downloadChunkMinSizeMb: number;
  minFreeDiskGb: number;
  requestTimeoutMs: number;
  userAgent: string;
  systemFilter: string;
  allowedReleaseTypes: string[];
  genreFilterMode?: import('./shared/genreFilter').GenreFilterMode;
  genreFilterList?: string[];
  discoveredSystems: string[];
  lastWatermarkAt: string | null;
  romNamingTemplate: string;
  romNamingTypeOverrides?: import('./shared/romNaming').RomNamingTypeOverrides;
  romSanitizeFat32: boolean;
  romMaxFilenameLen: number;
  storageFolderConfig: import('./shared/storageFolderMappings').StorageFolderMappingConfig;
  discExportConfig?: import('./shared/discExport').DiscExportConfig;
  autoDownloadNewReleases: boolean;
  systemIndexState?: Record<string, SystemIndexCursor>;
  hasPeerSyncToken?: boolean;
  lastPeerUrl?: string;
  updatedAt: string;
  envOverrides: string[];
}

export interface ConfigSaveResult {
  config: ScraperConfigPublic;
  liveSyncReload?: import('./shared/syncRuleMatcher').LiveSyncReloadReceipt | null;
  liveIndexerReload?: import('./shared/catalogIndexerPlan').LiveIndexerReloadReceipt | null;
}

export type ConfigPatchPayload = Partial<ScraperConfigPublic> & {
  password?: string;
  clearPassword?: boolean;
};

export interface EvictLocalFilesResult {
  evictedItemsCount: number;
  deletedFilesCount: number;
  freedBytes: number;
  skippedActiveIds: number[];
  ignoredInSyncCount: number;
  items: RepositoryItemRecord[];
}

export interface CancelDownloadResult {
  item: RepositoryItemRecord;
  wasActive: boolean;
  wasQueued: boolean;
  removedPartialFiles: number;
  ignoredInSync: boolean;
}

export type DownloadQueueSort =
  | 'queue_order'
  | 'size_desc'
  | 'size_asc'
  | 'title_asc'
  | 'newest';

export interface DownloadQueueSystemFacet {
  systemName: string;
  count: number;
  estimatedBytes: number;
}

export interface DownloadQueueItemRecord extends RepositoryItemRecord {
  queueState: 'downloading' | 'queued';
  isPriority: boolean;
  queuePriorityAt: string | null;
  queuePosition: number | null;
  liveProgressPct: number | null;
  liveBytesReceived: number | null;
  liveTotalBytes: number | null;
  liveBytesPerSec: number | null;
}

export interface DownloadQueuePageResult {
  items: DownloadQueueItemRecord[];
  total: number;
  filteredTotal: number;
  activeCount: number;
  waitingCount: number;
  priorityCount: number;
  estimatedRemainingBytes: number;
  filteredEstimatedBytes: number;
  page: number;
  pageSize: number;
  isQueueActive: boolean;
  systems: DownloadQueueSystemFacet[];
}

export interface BulkCancelDownloadsResult {
  canceledCount: number;
  canceledIds: number[];
  activeCanceledCount: number;
  queuedCanceledCount: number;
  removedPartialFiles: number;
  ignoredInSyncCount: number;
}

export interface PromoteQueueItemsResult {
  promotedCount: number;
  promotedIds: number[];
  skippedActiveIds: number[];
  skippedNotQueuedIds: number[];
}

export interface AppAuthStatus {
  enabled: boolean;
  authenticated: boolean;
  usernameRequired: boolean;
}

export interface ConfigBackupImportResult {
  ok: boolean;
  config: ScraperConfigPublic;
  liveSyncReload?: import('./shared/syncRuleMatcher').LiveSyncReloadReceipt | null;
  liveIndexerReload?: import('./shared/catalogIndexerPlan').LiveIndexerReloadReceipt | null;
  appliedFields: string[];
  skippedEnvLocked: string[];
  changesCount: number;
}

export interface DryRunSampleRelease {
  id?: number;
  title: string;
  systemName: string;
  releaseType: string;
  fileSizeBytes: number;
  status: string;
}

export interface DryRunConsoleBreakdown {
  systemName: string;
  pendingCount: number;
  estimatedBytes: number;
}

export interface SyncRunSummarySnapshot {
  strategy: 'index_first' | 'legacy_crawl' | 'incremental_delta';
  ruleScopeLabel: string;
  totalRuleMatched: number;
  wouldDownloadCount: number;
  alreadyOnDiskCount: number;
  excludedByRulesCount: number;
  estimatedDownloadBytes: number;
  refreshedConsoles: string[];
  newDeltaDiscoveredCount: number;
  consoleBreakdown: DryRunConsoleBreakdown[];
  sampleReleases: DryRunSampleRelease[];
}

export interface SyncPreflightSummary {
  generatedAt: string;
  ruleScopeLabel: string;
  hasCustomSystemFilter: boolean;
  hasCustomTypeFilter: boolean;
  targetSystemsCount: number;
  targetSystems: string[];
  freshConsoles: string[];
  staleConsoles: string[];
  unindexedConsoles: string[];
  oldestIndexedAt: string | null;
  totalCataloged: number;
  totalRuleMatched: number;
  pendingDownloadCount: number;
  availablePendingCount: number;
  retryablePendingCount: number;
  queuedCount: number;
  alreadyDownloadedCount: number;
  excludedByRulesCount: number;
  estimatedPendingBytes: number;
  topPendingConsoles: DryRunConsoleBreakdown[];
  samplePendingReleases: DryRunSampleRelease[];
  autoDownloadNewReleases: boolean;
  lastWatermarkAt: string | null;
  scheduleEnabled: boolean;
}

export interface SyncRunRecord {
  id: number;
  triggerType: RunTrigger;
  mode: RunMode;
  dryRun: boolean;
  status: RunStatus;
  startedAt: string;
  finishedAt: string | null;
  pagesCrawled: number;
  newFound: number;
  downloadedCount: number;
  skippedCount: number;
  failedCount: number;
  bytesDownloaded: number;
  rateLimitHits: number;
  avgDelayMs: number;
  errorSummary: string | null;
  summary?: SyncRunSummarySnapshot | null;
}

export interface ReleaseMetadata {
  wpPostId?: number | null;
  wpPostType?: string | null;
  title: string;
  subtitle: string | null;
  consoleName: string | null;
  publisher: string | null;
  developer?: string | null;
  releaseYear: string | null;
  genres: string[];
  regions: string[];
  languages: string[];
  sources?: string[];
  formats?: string[];
  releaseTags?: string[];
  downloadsCount: string | null;
  userRating?: number | null;
  userRatingVotes?: number | null;
  releasedAgo: string | null;
  updatedDate: string | null;
  publishedAt?: string | null;
  remoteUpdatedAt?: string | null;
  specs: { label: string; value: string }[];
  descriptionHtml: string;
  descriptionText: string;
  coverUrl: string | null;
  coverLocalRelPath: string | null;
  screenshotUrls: string[];
  screenshotLocalRelPaths: string[];
  screenshotsFullResVersion?: number;
  detailHydrated?: boolean;
  downloadHints?: { filename: string; fileSize: string }[];
  sourcePageUrl: string;
  fetchedAt: string;
}

export type FilterMatchMode = 'any' | 'all' | 'exclude';
export type CatalogDownloadedFilter = 'all' | 'only' | 'exclude';
export type CatalogInstalledFilter = 'all' | 'only' | 'exclude' | 'outdated';

export interface CatalogFacetCounts {
  systems?: Record<string, number>;
  tags: Record<string, number>;
  genres: Record<string, number>;
  regions: Record<string, number>;
  languages: Record<string, number>;
  sources: Record<string, number>;
  statuses: Record<string, number>;
  collections?: Record<string, number>;
  downloaded?: {
    downloaded: number;
    notDownloaded: number;
  };
  installed?: {
    installed: number;
    notInstalled: number;
    outdated: number;
  };
  syncRulesMatched?: number;
  queueableFiltered?: number;
  favorites?: number;
  syncOverrides?: {
    pinned: number;
    ignored: number;
  };
  ratings?: {
    rated: number;
    unrated: number;
    total: number;
    atLeast48: number;
    atLeast45: number;
    atLeast40: number;
    atLeast35: number;
    atLeast30: number;
  };
}

export interface CatalogFacets {
  tags: string[];
  genres: string[];
  regions: string[];
  languages: string[];
  sources: string[];
  counts?: CatalogFacetCounts;
}

export interface ReleaseFileRecord {
  id: number;
  releaseId: number;
  remoteUrl: string;
  downloadUrl: string;
  remotePath: string;
  localPath: string;
  filename: string;
  displayLabel: string;
  fileRole: string;
  fileSizeBytes: number;
  status: FileItemStatus;
  errorMessage: string | null;
  lastRunId: number | null;
  discoveredAt: string;
  downloadedAt: string | null;
}

export interface DeviceRomNamingOverrides {
  romNamingTemplate?: string | null;
  romNamingTypeOverrides?: import('./shared/romNaming').RomNamingTypeOverrides | null;
  romSanitizeFat32?: boolean | null;
  romMaxFilenameLen?: number | null;
}

export type DeviceIconKey =
  | 'handheld'
  | 'vertical'
  | 'clamshell'
  | 'sdcard'
  | 'console'
  | 'desktop'
  | 'drive';

export type DeviceColorKey =
  | 'phosphor'
  | 'amber'
  | 'cyan'
  | 'crimson'
  | 'violet'
  | 'slate';

export interface StorageDeviceProfile {
  id: string;
  name: string;
  volumeLabel: string;
  iconKey: DeviceIconKey;
  colorKey: DeviceColorKey;
  isPinned: boolean;
  isArchived: boolean;
  markerVerifiedAt: string | null;
  folderConfig: import('./shared/storageFolderMappings').StorageFolderMappingConfig | null;
  romNaming: DeviceRomNamingOverrides | null;
  lastMountedAt: string | null;
  installedCount: number;
  outdatedCount?: number;
  outdatedLocalReadyCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReleaseDeviceInstallRecord {
  releaseId: number;
  deviceId: string;
  deviceName: string;
  volumeLabel: string;
  iconKey?: DeviceIconKey;
  colorKey?: DeviceColorKey;
  isArchived?: boolean;
  installedAt: string;
  installedFileId: number | null;
  installedFilename: string | null;
  installedPaths: string[];
}

export interface RepositoryItemRecord {
  id: number;
  wpPostId: number | null;
  wpPostType: string | null;
  remoteUrl: string;
  remotePath: string;
  localPath: string;
  systemName: string;
  releaseType: string;
  releaseTags: string[];
  title: string;
  fileSizeBytes: number;
  sizeIsEstimated?: boolean;
  publishedAt: string | null;
  remoteUpdatedAt: string | null;
  remoteCheckedAt?: string | null;
  status: ItemStatus;
  errorMessage: string | null;
  lastRunId: number | null;
  discoveredAt: string;
  downloadedAt: string | null;
  publisher: string | null;
  developer: string | null;
  releaseYear: string | null;
  genres: string[];
  regions: string[];
  languages: string[];
  sources: string[];
  coverLocalPath: string | null;
  screenshotsCount: number;
  hasMetadata: boolean;
  metadata: ReleaseMetadata | null;
  userRating?: number | null;
  userRatingVotes?: number | null;
  votedRank?: number | null;
  rgtDownloads?: number | null;
  ratingSyncedAt?: string | null;
  installedAt: string | null;
  installedDeviceLabel: string | null;
  installedFileId: number | null;
  installedFilename: string | null;
  deviceInstalls?: ReleaseDeviceInstallRecord[];
  isFavorite: boolean;
  syncOverride: import('./shared/syncRuleMatcher').SyncOverrideMode;
  collectionIds: number[];
  filesCount: number;
  files: ReleaseFileRecord[];
}

export interface UserCollectionRecord {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
  itemCount: number;
  downloadedCount: number;
  installedCount: number;
  queueableCount: number;
  estimatedBytes: number;
  createdAt: string;
  updatedAt: string;
}

export interface OutdatedInstalledItemSummary {
  id: number;
  title: string;
  systemName: string;
  updateState: 'update_ready_local' | 'update_available_remote';
  installedAt: string;
  installedDeviceLabel: string | null;
  installedFileId: number | null;
  installedFilename: string | null;
  latestLocalDownloadedAt: string | null;
  remoteUpdatedAt: string | null;
  outdatedDeviceIds?: string[];
  outdatedDeviceNames?: string[];
}

export interface OutdatedInstalledSummary {
  total: number;
  localReadyCount: number;
  remoteOnlyCount: number;
  localReadyIds: number[];
  remoteOnlyIds: number[];
  items: OutdatedInstalledItemSummary[];
}

export interface ActivityLogRecord {
  id: number;
  runId: number | null;
  level: LogLevel;
  message: string;
  detail: string | null;
  createdAt: string;
}

export interface RateLimitSample {
  timestamp: string;
  delayMs: number;
  latencyMs: number;
  throttled: boolean;
}

export interface RateLimiterTelemetry {
  currentDelayMs: number;
  minDelayMs: number;
  maxDelayMs: number;
  baseDelayMs: number;
  backoffMultiplier: number;
  consecutiveSuccesses: number;
  rateLimitHits: number;
  cooldownUntilMs: number | null;
  avgLatencyMs: number;
  totalRequests: number;
  history: RateLimitSample[];
}

export interface ActiveSyncItemSummary {
  itemId: number;
  title: string;
  systemName: string;
  hasCover: boolean;
}

export interface ActiveTransferState {
  workerKey?: string;
  itemId: number | null;
  itemTitle?: string;
  hasCover?: boolean;
  fileId?: number | null;
  fileIndex?: number | null;
  totalFiles?: number | null;
  completedFiles?: number | null;
  filename: string;
  systemName: string;
  remoteUrl: string;
  localPath: string;
  bytesReceived: number;
  totalBytes: number | null;
  bytesPerSec: number;
  activeChunks?: number | null;
  activeWorkers?: number | null;
  resumed?: boolean;
  statusLabel?: string | null;
  statusDetail?: string | null;
  parallelTransfers?: ActiveTransferState[];
}

export interface TransferSpeedSample {
  timestamp: string;
  bytesPerSec: number;
  bytesReceived: number;
  totalBytes: number | null;
  filename: string;
  systemName: string;
  activeWorkers?: number;
  activeChunks?: number;
}

export interface ReleaseTypeBreakdown {
  typeName: string;
  downloadedItems: number;
  totalItems: number;
  totalBytes: number;
}

export interface SystemBreakdown {
  systemName: string;
  totalItems: number;
  availableItems: number;
  downloadedItems: number;
  skippedItems: number;
  failedItems: number;
  queuedItems: number;
  installedItems: number;
  mirroredFiles: number;
  totalBytes: number;
  lastActivityAt: string | null;
}

export interface ActiveRunProgress {
  processed: number;
  total: number;
  scope: 'queue' | 'system';
  systemName: string | null;
}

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
  history?: AdaptiveBurstHistorySample[];
  hourlyProfile?: AdaptiveBurstHourlyProfile;
}

export interface ServiceStatusSnapshot {
  podId: string;
  uptimeSeconds: number;
  schemaVersion: number;
  debugLogging: boolean;
  build: {
    version: string;
    gitSha: string;
    gitUrl: string | null;
    gitRef: string | null;
    builtAt: string | null;
  };
  activeRun: SyncRunRecord | null;
  activeTransfer: ActiveTransferState | null;
  activeTransfers?: ActiveTransferState[];
  activeSyncItem?: ActiveSyncItemSummary | null;
  runProgress?: ActiveRunProgress | null;
  transferHistory: TransferSpeedSample[];
  currentPhase: string;
  nextScheduledRunAt: string | null;
  scheduleEnabled: boolean;
  cronSchedule: string;
  lastWatermarkAt: string | null;
  rateLimiter: RateLimiterTelemetry;
  adaptiveBurst?: AdaptiveBurstTelemetry;
  auth: {
    configured: boolean;
    authenticated: boolean;
    hasCompletedLogin: boolean;
    lastAuthenticatedAt: string | null;
    cookieCount: number;
    lastCheckedAt: string | null;
    lastMessage: string | null;
  };
  storage: {
    downloadDir: string;
    dataDir: string;
    writable: boolean;
    availability?: import('./shared/storageGuardrails').StorageAvailability;
    errorCode?: string | null;
    errorMessage?: string | null;
    totalFilesOnDisk: number;
    totalBytesOnDisk: number;
    sqliteBytes: number;
    diskFreeBytes: number | null;
    diskTotalBytes: number | null;
  };
  capabilities?: import('./shared/discExport').RuntimeCapabilities;
  indexer?: CatalogIndexerStatus;
  ratingsSync?: RatingsSyncStatus;
  queueAutoResume?: import('./shared/queueAutoResume').QueueAutoResumeStatus | null;
  peerPull?: import('./shared/peerSync').PeerPullStatusSnapshot;
  totals: {
    totalCatalogItems: number;
    availableItems: number;
    downloadedItems: number;
    skippedItems: number;
    failedItems: number;
    queuedItems: number;
    queuedEstimatedBytes?: number;
    queuedSizedItems?: number;
    queuedUnsizedItems?: number;
    installedItems: number;
    outdatedInstalledItems?: number;
    outdatedLocalReadyItems?: number;
    favoriteItems?: number;
    totalBytesMirrored: number;
    totalRuns: number;
  };
  systems: SystemBreakdown[];
  releaseTypes: ReleaseTypeBreakdown[];
}

export interface AuthTestResult {
  success: boolean;
  statusCode: number | null;
  authenticated: boolean;
  cookieCount: number;
  discoveredSystems: string[];
  sampleReleaseUrls: string[];
  message: string;
  latencyMs: number;
}

export interface FsTreeNode {
  name: string;
  relativePath: string;
  type: 'directory' | 'file';
  sizeBytes: number;
  modifiedAt: string;
  childrenCount?: number;
  isArchive?: boolean;
  archiveFormat?: ArchiveFormat;
}

export type ArchiveFormat = 'zip' | '7z' | 'rar' | 'tar' | 'raw';
export type {
  ArchiveBrowseEntry,
  ArchiveBrowseListing,
  ArchiveEntryCategory,
  ArchiveTextPreviewResult,
} from './shared/archiveTree';

export interface PlayableExportTarget {
  id: string;
  kind: 'rom' | 'disc_set' | 'patch_only';
  displayName: string;
  primaryEntry: string;
  entryPaths: string[];
  extension: string;
  sizeBytes: number;
  suggestedFilename: string;
  suggestedArchiveName: string;
  detectedVersion: string | null;
  roleBadge: string | null;
}

export interface ArchiveInspectResult {
  itemId: number;
  fileId: number;
  sourceFilename: string;
  fileRole?: string;
  fileDisplayLabel?: string;
  fileDownloadedAt?: string | null;
  archiveFormat: ArchiveFormat;
  playableTargets: PlayableExportTarget[];
  ignoredEntriesCount: number;
  ignoredSample: string[];
  patchOnly: boolean;
  notes: string[];
}

export interface CatalogGrowthPoint {
  date: string;
  indexedAdded: number;
  downloadedAdded: number;
  bytesAdded: number;
  cumulativeIndexed: number;
  cumulativeDownloaded: number;
  cumulativeBytes: number;
}

export interface DownloadTrendDailyPoint {
  date: string;
  filesDownloaded: number;
  bytesDownloaded: number;
  failedItems: number;
}

export interface DownloadTrendRunPoint {
  id: number;
  startedAt: string;
  triggerType: RunTrigger;
  mode: RunMode;
  dryRun: boolean;
  status: RunStatus;
  downloadedCount: number;
  skippedCount: number;
  failedCount: number;
  bytesDownloaded: number;
  durationSec: number;
  avgBytesPerSec: number;
  rateLimitHits: number;
  avgDelayMs: number;
}

export interface SystemCoverageStat {
  systemName: string;
  totalItems: number;
  downloadedItems: number;
  availableItems: number;
  queuedItems: number;
  failedItems: number;
  installedItems: number;
  mirroredBytes: number;
  estimatedAvailableBytes: number;
  indexedPages: number;
  totalPages: number;
  fullyIndexed: boolean;
}

export interface SizeBucketStat {
  bucketKey: string;
  label: string;
  minBytes: number;
  maxBytes: number | null;
  downloadedCount: number;
  availableCount: number;
  downloadedBytes: number;
  availableBytes: number;
}

export interface CompositionStat {
  label: string;
  totalCount: number;
  downloadedCount: number;
  mirroredBytes: number;
}

export interface CatalogStatsSnapshot {
  generatedAt: string;
  summary: {
    totalCatalogItems: number;
    downloadedItems: number;
    availableItems: number;
    queuedItems: number;
    failedItems: number;
    installedItems: number;
    mirroredBytes: number;
    estimatedAvailableBytes: number;
    avgMirroredFileBytes: number;
    installedBytes: number;
    systemsTracked: number;
    fullyIndexedSystems: number;
  };
  growthTimeline: CatalogGrowthPoint[];
  downloadTrends: {
    daily: DownloadTrendDailyPoint[];
    runs: DownloadTrendRunPoint[];
  };
  systemCoverage: SystemCoverageStat[];
  sizeDistribution: SizeBucketStat[];
  releaseComposition: {
    tags: CompositionStat[];
    regions: CompositionStat[];
    languages: CompositionStat[];
    sources: CompositionStat[];
  };
}

