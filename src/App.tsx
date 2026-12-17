import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FlaskConical,
  LogOut,
  Trophy,
} from 'lucide-react';
import { AppAuthGate } from './components/AppAuthGate';
import { AppErrorBanner } from './components/AppErrorBanner';
import { BrandMark } from './components/BrandMark';
import { BulkInstallDock } from './components/BulkInstallDock';
import { CrtArcadeModal } from './components/CrtArcadeModal';
import { CatalogPanel } from './components/CatalogPanel';
import { CrtDisplayControl } from './components/CrtDisplayControl';
import { DeviceExportPanel } from './components/DeviceExportPanel';
import { DevicesFleetDrawer } from './components/DevicesFleetDrawer';
import { DownloadQueueDrawer } from './components/DownloadQueueDrawer';
import { EphemeralFloatingToast } from './components/EphemeralNotice';
import { GameDetailDrawer } from './components/GameDetailDrawer';
import { HeaderSoundDeck } from './components/HeaderSoundDeck';
import { IdentifyDeviceModal } from './components/IdentifyDeviceModal';
import { LivingNavIcon } from './components/LivingNavIcon';
import { MirroredSystemsSidebar } from './components/MirroredSystemsSidebar';
import { OverviewPanel } from './components/OverviewPanel';
import { SdCardExportModal } from './components/SdCardExportModal';
import { ServiceTelemetrySidebar } from './components/ServiceTelemetrySidebar';
import { StorageDeviceSidebarDock } from './components/StorageDeviceSidebarDock';
import { SyncCommandButton } from './components/SyncCommandButton';
import { SyncRulesPanel } from './components/SyncRulesPanel';
import { SystemSettingsPanel } from './components/SystemSettingsPanel';
import { TrophyCaseDrawer } from './components/TrophyCaseDrawer';
import { TrophyToastStack } from './components/TrophyToastStack';
import {
  type BulkInstallKnownItemMeta,
  useBulkStorageInstaller,
} from './hooks/useBulkStorageInstaller';
import { useSoundtrackPlayer } from './hooks/useSoundtrackPlayer';
import {
  computeOperatorRank,
  isArcadeCabinetStyleUnlocked,
  isChimePackUnlocked,
  isCrestStyleUnlocked,
  isPaletteUnlocked,
  loadRewardCosmeticPrefs,
  type RewardCosmeticPrefs,
  saveRewardCosmeticPrefs,
  type TrophyCrestStyleId,
} from './shared/achievementRewards';
import {
  type AchievementRecord,
  type AchievementsSnapshot,
  type AchievementUnlockEvent,
  coalesceToastBatch,
  type TrophyToastItem,
} from './shared/achievements';
import {
  computeCrtCssVariables,
  CRT_PRESETS,
  type CrtDisplaySettings,
  type CrtPalette,
  isRetroVisionaryCrtConfig,
  isSyncSpeedWaveActive,
  loadInitialCrtDisplaySettings,
  saveCrtDisplaySettings,
} from './shared/crtDisplay';
import {
  buildGitCommitUrl,
  isSemverTagRef,
  resolveGitRefDestination,
} from './shared/gitUrl';
import {
  buildHttpErrorReport,
  buildNetworkErrorReport,
  normalizeErrorBannerInput,
  recordClientHttpTrace,
  type ErrorBannerInput,
  type ErrorBannerReport,
} from './utils/diagnosticsReport';
import { syncDocumentFavicon } from './utils/favicon';
import type {
  ActivityLogRecord,
  ActiveTransferState,
  AppAuthStatus,
  CatalogDownloadedFilter,
  CatalogInstalledFilter,
  CatalogSortOption,
  ConfigDirtyState,
  ConfigFocusRequest,
  ConfigPanelHandle,
  ConfigPatchPayload,
  ConfigSectionTarget,
  EvictLocalFilesResult,
  LogLevel,
  NavSection,
  OutdatedInstalledSummary,
  RepositoryItemRecord,
  ScraperConfigPublic,
  ServiceStatusSnapshot,
  SyncPreflightSummary,
  SyncRunRecord,
  SyncScope,
} from './types';
import { resolveItemDeviceInstallState } from './utils/deviceInstallView';
import { isFileSystemAccessSupported } from './utils/sdCardFs';
import {
  fetchAchievementsSnapshot,
  loadAchievementsQuietMode,
  markAchievementsSeenApi,
  reportAchievementEvent,
  saveAchievementsQuietMode,
  subscribeAchievementClientUpdates,
} from './utils/achievementsClient';
import {
  advanceKonamiProgress,
  type ArcadeLaunchTarget,
  isTextInputTarget,
  recordHeaderTap,
  type SecretSearchEffect,
} from './utils/easterEggs';
import { formatLocalDateTimeWithAge } from './utils/format';
import { readJsonSafely } from './utils/http';
import { retroSynth } from './utils/retroSynth';

const SYNC_SCOPE_STORAGE_KEY = 'rgt_sync_scope_v1';
const SYNC_DRY_RUN_STORAGE_KEY = 'rgt_sync_dry_run_v1';

interface AppHistoryState {
  section: NavSection;
  target: ConfigSectionTarget | null;
  scrollY: number;
  index: number;
}

interface PendingNavIntent {
  section: NavSection;
  target: ConfigSectionTarget | null;
  historyDelta: number;
  openFailedQueue?: boolean;
}

function BuildFooterMeta({
  build,
  className,
}: {
  build: ServiceStatusSnapshot['build'];
  className: string;
}) {
  const [activeTarget, setActiveTarget] = useState<'version' | 'sha' | null>(null);
  const tooltipId = useId();
  const refDest = resolveGitRefDestination(build.gitUrl, build.gitRef, build.version);
  const branchUrl = refDest?.url ?? null;
  const commitUrl = buildGitCommitUrl(build.gitUrl, build.gitSha);
  const hasRealSha = Boolean(build.gitSha && build.gitSha !== 'unknown');
  const shortSha = hasRealSha ? build.gitSha.slice(0, 7) : 'local';
  const displaySha = hasRealSha ? build.gitSha.slice(0, 12) : 'local (untracked)';
  const isSemverRelease = isSemverTagRef(build.gitRef, build.version);
  const showDistinctGitRef = Boolean(build.gitRef && build.gitRef !== build.version);
  const builtInfo = formatLocalDateTimeWithAge(build.builtAt);
  const activeLinkHint =
    activeTarget === 'version' && refDest
      ? refDest.kind === 'release'
        ? `Click to open release ${refDest.refName}`
        : refDest.kind === 'pr'
          ? `Click to open pull request ${refDest.refName}`
          : `Click to open branch ${refDest.refName}`
      : activeTarget === 'sha' && commitUrl
        ? 'Click to open commit in repository'
        : null;

  return (
    <div
      className={`relative ${className}`}
      onMouseLeave={() => setActiveTarget(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setActiveTarget(null);
      }}
    >
      {branchUrl ? (
        <a
          href={branchUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-describedby={activeTarget === 'version' ? tooltipId : undefined}
          onMouseEnter={() => setActiveTarget('version')}
          onFocus={() => setActiveTarget('version')}
          onBlur={() => setActiveTarget((prev) => (prev === 'version' ? null : prev))}
          className="truncate hover:text-crt-phosphor hover:underline underline-offset-2 focus-visible:outline-none focus-visible:text-crt-phosphor focus-visible:underline transition-colors"
        >
          {build.version}
        </a>
      ) : (
        <span
          tabIndex={0}
          aria-describedby={activeTarget === 'version' ? tooltipId : undefined}
          onMouseEnter={() => setActiveTarget('version')}
          onFocus={() => setActiveTarget('version')}
          onBlur={() => setActiveTarget((prev) => (prev === 'version' ? null : prev))}
          className="truncate cursor-default hover:text-crt-phosphor focus-visible:outline-none focus-visible:text-crt-phosphor focus-visible:underline underline-offset-2 transition-colors"
        >
          {build.version}
        </span>
      )}

      {commitUrl ? (
        <a
          href={commitUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-describedby={activeTarget === 'sha' ? tooltipId : undefined}
          onMouseEnter={() => setActiveTarget('sha')}
          onFocus={() => setActiveTarget('sha')}
          onBlur={() => setActiveTarget((prev) => (prev === 'sha' ? null : prev))}
          className="tabular-nums shrink-0 hover:text-crt-phosphor hover:underline underline-offset-2 focus-visible:outline-none focus-visible:text-crt-phosphor focus-visible:underline transition-colors"
        >
          {shortSha}
        </a>
      ) : (
        <span
          tabIndex={0}
          aria-describedby={activeTarget === 'sha' ? tooltipId : undefined}
          onMouseEnter={() => setActiveTarget('sha')}
          onFocus={() => setActiveTarget('sha')}
          onBlur={() => setActiveTarget((prev) => (prev === 'sha' ? null : prev))}
          className="tabular-nums shrink-0 cursor-default hover:text-crt-phosphor focus-visible:outline-none focus-visible:text-crt-phosphor focus-visible:underline underline-offset-2 transition-colors"
        >
          {shortSha}
        </span>
      )}

      {activeTarget && (
        <div
          id={tooltipId}
          role="tooltip"
          className={`pointer-events-none absolute bottom-full mb-2.5 lg:bottom-0 lg:mb-0 lg:left-full lg:right-auto lg:ml-3 z-40 w-72 max-w-[calc(100vw-2.5rem)] rounded-md border border-crt-border-strong bg-crt-surface/98 p-3.5 shadow-2xl backdrop-blur-md text-left ${
            activeTarget === 'sha' ? 'right-0' : 'left-0'
          }`}
        >
          <div aria-hidden="true" className="crt-edge-beam">
            <span />
          </div>

          <div className="space-y-0.5 min-w-0">
            <div className="font-display text-sm font-semibold text-crt-text leading-snug">
              Build &amp; Release Provenance
            </div>
            <div className="text-[11px] font-mono text-crt-muted truncate">
              {activeTarget === 'version'
                ? refDest?.kind === 'release'
                  ? 'Version / Release Tag'
                  : refDest?.kind === 'pr'
                    ? 'Version / Pull Request Ref'
                    : 'Version / Git Ref'
                : 'Commit / Revision Hash'}
            </div>
          </div>

          <dl className="mt-2.5 pt-2.5 border-t border-crt-border space-y-1.5 text-[11px] font-mono tabular-nums">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-crt-muted shrink-0">Version</dt>
              <dd
                className={`text-right truncate ${
                  activeTarget === 'version'
                    ? 'text-crt-phosphor font-semibold'
                    : 'text-crt-text'
                }`}
              >
                {build.version}
              </dd>
            </div>

            {showDistinctGitRef && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-crt-muted shrink-0">Git Ref</dt>
                <dd className="text-right text-crt-text truncate">{build.gitRef}</dd>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <dt className="text-crt-muted shrink-0">Revision</dt>
              <dd
                className={`text-right truncate ${
                  activeTarget === 'sha'
                    ? 'text-crt-phosphor font-semibold'
                    : 'text-crt-text'
                }`}
              >
                {displaySha}
              </dd>
            </div>

            <div className="flex items-baseline justify-between gap-3">
              <dt className="text-crt-muted shrink-0">
                {isSemverRelease ? 'Released' : 'Built'}
              </dt>
              <dd className="text-right text-crt-text">
                {builtInfo ? (
                  <span>
                    {builtInfo.formatted}
                    <span aria-hidden="true" className="text-crt-muted">
                      {' · '}
                    </span>
                    <span className="text-crt-phosphor">{builtInfo.relative}</span>
                  </span>
                ) : (
                  <span className="text-crt-muted/80">Not reported in status</span>
                )}
              </dd>
            </div>
          </dl>

          {activeLinkHint && (
            <div className="mt-2.5 pt-2 border-t border-crt-border text-[10px] font-mono text-crt-phosphor/90 truncate">
              {activeLinkHint}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function isConfigSection(section: NavSection): boolean {
  return section === 'sync-rules' || section === 'device-export' || section === 'settings';
}

function resolveSectionForTarget(target: ConfigSectionTarget): NavSection {
  switch (target) {
    case 'schedule':
    case 'systems':
    case 'releaseTypes':
    case 'genres':
      return 'sync-rules';
    case 'romNaming':
    case 'storageMappings':
      return 'device-export';
    case 'auth':
    case 'pacing':
      return 'settings';
  }
}

const CONFIG_TARGET_HASH_SLUG: Record<ConfigSectionTarget, string> = {
  schedule: 'schedule',
  systems: 'systems',
  releaseTypes: 'release-types',
  genres: 'genres',
  romNaming: 'rom-naming',
  storageMappings: 'storage-mappings',
  auth: 'auth',
  pacing: 'pacing',
};

const HASH_SLUG_TO_CONFIG_TARGET: Record<string, ConfigSectionTarget> = {
  schedule: 'schedule',
  systems: 'systems',
  'release-types': 'releaseTypes',
  genres: 'genres',
  releasetypes: 'releaseTypes',
  'rom-naming': 'romNaming',
  romnaming: 'romNaming',
  'storage-mappings': 'storageMappings',
  storagemappings: 'storageMappings',
  auth: 'auth',
  pacing: 'pacing',
};

function parseLocationHash(rawHash: string): {
  section: NavSection;
  target: ConfigSectionTarget | null;
} {
  const cleaned = rawHash.replace(/^#\/?/, '').trim().toLowerCase();
  if (!cleaned) {
    return { section: 'monitor', target: null };
  }
  const [head, sub] = cleaned.split('/');
  if (head === 'monitor' || head === 'sync') {
    return { section: 'monitor', target: null };
  }
  if (head === 'catalog') {
    return { section: 'catalog', target: null };
  }
  if (head === 'sync-rules' || head === 'syncrules') {
    const candidate = sub ? (HASH_SLUG_TO_CONFIG_TARGET[sub] ?? null) : null;
    const validTarget =
      candidate && resolveSectionForTarget(candidate) === 'sync-rules' ? candidate : null;
    return { section: 'sync-rules', target: validTarget };
  }
  if (head === 'device-export' || head === 'deviceexport' || head === 'export') {
    const candidate = sub ? (HASH_SLUG_TO_CONFIG_TARGET[sub] ?? null) : null;
    const validTarget =
      candidate && resolveSectionForTarget(candidate) === 'device-export' ? candidate : null;
    return { section: 'device-export', target: validTarget };
  }
  if (head === 'settings' || head === 'system-settings') {
    const candidate = sub ? (HASH_SLUG_TO_CONFIG_TARGET[sub] ?? null) : null;
    const validTarget =
      candidate && resolveSectionForTarget(candidate) === 'settings' ? candidate : null;
    return { section: 'settings', target: validTarget };
  }
  // Legacy bookmark & history redirects
  if (head === 'schedule') {
    return { section: 'sync-rules', target: 'schedule' };
  }
  if (head === 'operations') {
    const legacyTarget = sub ? (HASH_SLUG_TO_CONFIG_TARGET[sub] ?? null) : null;
    if (legacyTarget) {
      return {
        section: resolveSectionForTarget(legacyTarget),
        target: legacyTarget,
      };
    }
    return { section: 'settings', target: null };
  }
  return { section: 'monitor', target: null };
}

function formatLocationHash(
  section: NavSection,
  target: ConfigSectionTarget | null = null,
): string {
  if (target && resolveSectionForTarget(target) === section) {
    return `#${section}/${CONFIG_TARGET_HASH_SLUG[target]}`;
  }
  return `#${section}`;
}

function isAppHistoryState(raw: unknown): raw is AppHistoryState {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<AppHistoryState>;
  return (
    (candidate.section === 'monitor' ||
      candidate.section === 'catalog' ||
      candidate.section === 'sync-rules' ||
      candidate.section === 'device-export' ||
      candidate.section === 'settings') &&
    typeof candidate.index === 'number'
  );
}

function loadInitialSyncScope(): SyncScope {
  try {
    const raw = window.localStorage?.getItem(SYNC_SCOPE_STORAGE_KEY);
    return raw === 'full' ? 'full' : 'incremental';
  } catch {
    return 'incremental';
  }
}

function loadInitialDryRunEnabled(): boolean {
  try {
    const raw = window.localStorage?.getItem(SYNC_DRY_RUN_STORAGE_KEY);
    return raw === 'true';
  } catch {
    return false;
  }
}

export default function App() {
  const initialRouteRef = useRef<{
    section: NavSection;
    target: ConfigSectionTarget | null;
  } | null>(null);
  if (!initialRouteRef.current) {
    initialRouteRef.current = parseLocationHash(
      typeof window !== 'undefined' ? window.location.hash : '',
    );
  }

  const [section, setSection] = useState<NavSection>(() => initialRouteRef.current!.section);
  const [configFocus, setConfigFocus] = useState<ConfigFocusRequest | null>(() =>
    initialRouteRef.current!.target
      ? { target: initialRouteRef.current!.target, nonce: 1 }
      : null,
  );
  const configFocusNonceRef = useRef(initialRouteRef.current.target ? 1 : 0);
  const [failedQueueFocusNonce, setFailedQueueFocusNonce] = useState<number | null>(null);
  const failedQueueFocusCounterRef = useRef(0);
  const configPanelRef = useRef<ConfigPanelHandle | null>(null);
  const [configDirty, setConfigDirty] = useState<ConfigDirtyState>({
    isDirty: false,
    changedSections: [],
  });
  const [pendingNavIntent, setPendingNavIntent] = useState<PendingNavIntent | null>(null);
  const [navGuardSaving, setNavGuardSaving] = useState(false);
  const [navGuardError, setNavGuardError] = useState<string | null>(null);

  const sectionRef = useRef<NavSection>(initialRouteRef.current.section);
  const configDirtyRef = useRef(false);
  const currentHistoryStateRef = useRef<AppHistoryState>({
    section: initialRouteRef.current.section,
    target: initialRouteRef.current.target,
    scrollY: 0,
    index: 0,
  });
  const historyIndexRef = useRef(0);
  const ignoringNextPopstateRef = useRef(false);
  const pendingScrollRestoreRef = useRef<{ section: NavSection; scrollY: number } | null>(null);

  sectionRef.current = section;
  configDirtyRef.current = configDirty.isDirty;

  const [status, setStatus] = useState<ServiceStatusSnapshot | null>(null);
  const [config, setConfig] = useState<ScraperConfigPublic | null>(null);
  const [runs, setRuns] = useState<SyncRunRecord[]>([]);
  const [logs, setLogs] = useState<ActivityLogRecord[]>([]);
  const [preflight, setPreflight] = useState<SyncPreflightSummary | null>(null);
  const [catalogPresetIntent, setCatalogPresetIntent] = useState<{
    syncRulesOnly?: boolean;
    downloadedFilter?: CatalogDownloadedFilter;
    installedFilter?: CatalogInstalledFilter;
    statuses?: string[];
    deviceId?: string | 'any' | null;
    sort?: CatalogSortOption;
    nonce: number;
  } | null>(null);
  const [devicesDrawerOpen, setDevicesDrawerOpen] = useState(false);
  const [queueManagerOpen, setQueueManagerOpen] = useState(false);
  const [queueInspectItem, setQueueInspectItem] = useState<RepositoryItemRecord | null>(null);
  const queueInspectReqSeqRef = useRef(0);
  const [selectedScope, setSelectedScope] = useState<SyncScope>(() => loadInitialSyncScope());
  const [dryRunEnabled, setDryRunEnabled] = useState<boolean>(() => loadInitialDryRunEnabled());
  const [crtSettings, setCrtSettings] = useState<CrtDisplaySettings>(() =>
    loadInitialCrtDisplaySettings(),
  );
  const [sseConnected, setSseConnected] = useState(false);

  // Console Achievements & Trophy Case state
  const [achievementsSnapshot, setAchievementsSnapshot] = useState<AchievementsSnapshot | null>(
    null,
  );
  const [achievementsLoading, setAchievementsLoading] = useState(false);
  const [trophyDrawerOpen, setTrophyDrawerOpen] = useState(false);
  const [focusedTrophyId, setFocusedTrophyId] = useState<string | null>(null);
  const [trophyToastQueue, setTrophyToastQueue] = useState<TrophyToastItem[]>([]);
  const [quietMode, setQuietMode] = useState<boolean>(() => loadAchievementsQuietMode());
  const quietModeRef = useRef<boolean>(quietMode);
  quietModeRef.current = quietMode;
  const toastedIdsRef = useRef<Set<string>>(new Set());

  const enqueueUnlockedTrophies = useCallback((unlocks: AchievementRecord[]) => {
    if (!unlocks || unlocks.length === 0) return;
    const fresh: AchievementRecord[] = [];
    for (const item of unlocks) {
      if (item.silent) continue;
      if (toastedIdsRef.current.has(item.id)) continue;
      toastedIdsRef.current.add(item.id);
      fresh.push(item);
    }
    if (fresh.length === 0 || quietModeRef.current) return;
    const batch = coalesceToastBatch(fresh);
    if (batch.length > 0) {
      setTrophyToastQueue((prev) => [...prev, ...batch]);
    }
  }, []);

  const refreshAchievements = useCallback(async () => {
    const snap = await fetchAchievementsSnapshot();
    if (snap) {
      setAchievementsSnapshot(snap);
    }
    return snap;
  }, []);

  const [trophyDrawerInitialTab, setTrophyDrawerInitialTab] = useState<'trophies' | 'rewards'>(
    'trophies',
  );

  const handleOpenTrophyDrawer = useCallback(
    (focusId?: string, initialTab: 'trophies' | 'rewards' = 'trophies') => {
      setFocusedTrophyId(focusId ?? null);
      setTrophyDrawerInitialTab(focusId ? 'trophies' : initialTab);
      setTrophyDrawerOpen(true);
      setAchievementsLoading(true);
      void refreshAchievements().finally(() => {
        setAchievementsLoading(false);
      });
      void markAchievementsSeenApi().then((updatedSummary) => {
        if (updatedSummary) {
          setAchievementsSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  summary: updatedSummary,
                  items: prev.items.map((item) => (item.unlocked ? { ...item, seen: true } : item)),
                }
              : prev,
          );
        }
      });
    },
    [refreshAchievements],
  );

  const handleToggleQuietMode = useCallback((next: boolean) => {
    setQuietMode(next);
    quietModeRef.current = next;
    saveAchievementsQuietMode(next);
    if (next) {
      setTrophyToastQueue([]);
    }
  }, []);

  const handleConsumeCurrentTrophyToast = useCallback(() => {
    setTrophyToastQueue((prev) => prev.slice(1));
  }, []);

  const crtSettingsRef = useRef<CrtDisplaySettings>(crtSettings);
  crtSettingsRef.current = crtSettings;

  const handleCrtSettingsChange = useCallback((next: CrtDisplaySettings) => {
    const prev = crtSettingsRef.current;
    if (next.palette !== prev.palette) {
      if (next.palette === 'amber') {
        reportAchievementEvent('crt_palette_amber');
      } else if (next.palette === 'cyan') {
        reportAchievementEvent('crt_palette_cyan');
      }
    }
    if (next.uiMotion !== prev.uiMotion && next.uiMotion === 'ultra') {
      reportAchievementEvent('crt_motion_ultra');
    }
    if (
      next.scanlines !== prev.scanlines ||
      next.apertureGrille !== prev.apertureGrille ||
      next.vignette !== prev.vignette ||
      next.gaussGlow !== prev.gaussGlow ||
      next.chromaticAberration !== prev.chromaticAberration
    ) {
      reportAchievementEvent('crt_slider_tuned');
    }
    crtSettingsRef.current = next;
    setCrtSettings(next);
  }, []);

  const [rewardCosmetics, setRewardCosmetics] = useState<RewardCosmeticPrefs>(() =>
    loadRewardCosmeticPrefs(),
  );

  const handleUpdateRewardCosmetics = useCallback((patch: Partial<RewardCosmeticPrefs>) => {
    setRewardCosmetics((prev) => {
      const next: RewardCosmeticPrefs = { ...prev, ...patch };
      saveRewardCosmeticPrefs(next);
      return next;
    });
  }, []);

  const earnedPoints = achievementsSnapshot?.summary.earnedPoints ?? 0;
  const achievementsLoaded = achievementsSnapshot !== null;
  const operatorRank = computeOperatorRank(earnedPoints);

  const effectiveChimePack =
    !achievementsLoaded || isChimePackUnlocked(rewardCosmetics.chimePack, earnedPoints)
      ? rewardCosmetics.chimePack
      : 'classic_8bit';
  const effectiveCrestStyle: TrophyCrestStyleId =
    achievementsLoaded && isCrestStyleUnlocked(rewardCosmetics.crestStyle, earnedPoints)
      ? rewardCosmetics.crestStyle
      : 'standard';
  const effectiveArcadeCabinetStyle =
    !achievementsLoaded ||
    isArcadeCabinetStyleUnlocked(rewardCosmetics.arcadeCabinetStyle, earnedPoints)
      ? rewardCosmetics.arcadeCabinetStyle
      : 'standard';

  useEffect(() => {
    retroSynth.setChimePack(effectiveChimePack);
  }, [effectiveChimePack]);

  // If a locked collector palette was persisted from another DB state, gracefully fall back once snapshot loads
  const effectiveCrtSettings: CrtDisplaySettings =
    achievementsLoaded && !isPaletteUnlocked(crtSettings.palette, earnedPoints)
      ? { ...crtSettings, palette: 'green' }
      : crtSettings;

  const handleApplyBvmPreset = useCallback(() => {
    const prev = crtSettingsRef.current;
    handleCrtSettingsChange({
      ...prev,
      enabled: true,
      ...CRT_PRESETS.bvm.values,
    });
  }, [handleCrtSettingsChange]);

  const handleSelectRewardPalette = useCallback(
    (palette: CrtPalette) => {
      const prev = crtSettingsRef.current;
      handleCrtSettingsChange({ ...prev, palette });
    },
    [handleCrtSettingsChange],
  );

  // Hidden Retro Gaming Easter Egg Suite state
  const [arcadeOpen, setArcadeOpen] = useState(false);
  const soundtrack = useSoundtrackPlayer({
    earnedPoints,
    achievementsLoaded,
    arcadeOpen,
  });
  const [arcadeInitialTarget, setArcadeInitialTarget] = useState<ArcadeLaunchTarget>('launcher');
  const [arcadeKonamiBonus, setArcadeKonamiBonus] = useState(false);
  const [barrelRollActive, setBarrelRollActive] = useState(false);
  const [askewActive, setAskewActive] = useState(false);
  const [cartridgeBlowActive, setCartridgeBlowActive] = useState(false);
  const [vsyncGlitchActive, setVsyncGlitchActive] = useState(false);
  const [easterToast, setEasterToast] = useState<string | null>(null);
  const konamiProgressRef = useRef(0);
  const brandTapTimesRef = useRef<number[]>([]);
  const barrelRollTimerRef = useRef<number | null>(null);
  const cartridgeBlowTimerRef = useRef<number | null>(null);
  const vsyncGlitchTimerRef = useRef<number | null>(null);
  const easterToastTimerRef = useRef<number | null>(null);
  const visionaryPendingSecRef = useRef(0);

  const showEasterToast = useCallback((message: string, durationMs = 3000) => {
    setEasterToast(message);
    if (easterToastTimerRef.current !== null) {
      window.clearTimeout(easterToastTimerRef.current);
    }
    easterToastTimerRef.current = window.setTimeout(() => {
      easterToastTimerRef.current = null;
      setEasterToast(null);
    }, durationMs);
  }, []);

  const openArcadeCabinet = useCallback(
    (konamiBonus: boolean, target: ArcadeLaunchTarget = 'launcher') => {
      setArcadeKonamiBonus(konamiBonus);
      setArcadeInitialTarget(target);
      setArcadeOpen(true);
      if (konamiBonus) {
        retroSynth.konamiUnlock();
        reportAchievementEvent('arcade_konami');
      } else {
        retroSynth.powerupCatch();
        reportAchievementEvent('arcade_opened');
      }
    },
    [],
  );

  const triggerBarrelRoll = useCallback(() => {
    retroSynth.barrelRoll();
    reportAchievementEvent('easter_barrel_roll');
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      showEasterToast('Do a barrel roll! · Reduced motion active');
      return;
    }
    setBarrelRollActive(false);
    if (barrelRollTimerRef.current !== null) {
      window.clearTimeout(barrelRollTimerRef.current);
    }
    window.requestAnimationFrame(() => {
      setBarrelRollActive(true);
      barrelRollTimerRef.current = window.setTimeout(() => {
        barrelRollTimerRef.current = null;
        setBarrelRollActive(false);
      }, 1400);
    });
  }, [showEasterToast]);

  const triggerCartridgeBlow = useCallback(() => {
    retroSynth.cartridgeBlow();
    reportAchievementEvent('easter_blow_cartridge');
    setCartridgeBlowActive(false);
    if (cartridgeBlowTimerRef.current !== null) {
      window.clearTimeout(cartridgeBlowTimerRef.current);
    }
    window.requestAnimationFrame(() => {
      setCartridgeBlowActive(true);
      cartridgeBlowTimerRef.current = window.setTimeout(() => {
        cartridgeBlowTimerRef.current = null;
        setCartridgeBlowActive(false);
      }, 950);
    });
    showEasterToast('Cartridge contacts cleaned · Signal locked', 3200);
  }, [showEasterToast]);

  const triggerVsyncGlitch = useCallback(() => {
    retroSynth.vsyncGlitch();
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      showEasterToast('V-SYNC lost · Reduced motion active', 2800);
      return;
    }
    setVsyncGlitchActive(false);
    if (vsyncGlitchTimerRef.current !== null) {
      window.clearTimeout(vsyncGlitchTimerRef.current);
    }
    window.requestAnimationFrame(() => {
      setVsyncGlitchActive(true);
      vsyncGlitchTimerRef.current = window.setTimeout(() => {
        vsyncGlitchTimerRef.current = null;
        setVsyncGlitchActive(false);
      }, 2250);
    });
    showEasterToast('V-SYNC lost · Recalibrating vertical hold...', 2600);
  }, [showEasterToast]);

  const handleEasterEggEffect = useCallback(
    (effect: SecretSearchEffect | 'clear_askew') => {
      switch (effect) {
        case 'arcade_launcher':
          openArcadeCabinet(false, 'launcher');
          break;
        case 'breakout':
          openArcadeCabinet(false, 'breakout');
          break;
        case 'invaders':
          openArcadeCabinet(false, 'invaders');
          break;
        case 'snake':
          openArcadeCabinet(false, 'snake');
          break;
        case 'tetromino':
          openArcadeCabinet(false, 'tetromino');
          break;
        case 'konami_breakout':
          openArcadeCabinet(true, 'launcher');
          break;
        case 'barrel_roll':
          triggerBarrelRoll();
          break;
        case 'askew':
          setAskewActive(true);
          break;
        case 'clear_askew':
          setAskewActive(false);
          break;
        case 'blow_cartridge':
          triggerCartridgeBlow();
          break;
        case 'vsync_glitch':
          triggerVsyncGlitch();
          break;
      }
    },
    [openArcadeCabinet, triggerBarrelRoll, triggerCartridgeBlow, triggerVsyncGlitch],
  );

  // Global Konami Code listener (ignored inside inputs/textareas/selects and while arcade is open)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (arcadeOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTextInputTarget(e.target)) {
        konamiProgressRef.current = 0;
        return;
      }
      const { nextProgress, unlocked } = advanceKonamiProgress(konamiProgressRef.current, e.key);
      konamiProgressRef.current = nextProgress;
      if (unlocked) {
        e.preventDefault();
        openArcadeCabinet(true, 'launcher');
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [arcadeOpen, openArcadeCabinet]);

  // Cumulative foreground CRT session timer for 'Retro Visionary' (30 min in Ultra motion or 100% scanlines)
  const retroVisionaryUnlocked = Boolean(
    achievementsSnapshot?.items.find((item) => item.id === 'retro_visionary')?.unlocked,
  );
  const retroVisionaryQualifying = isRetroVisionaryCrtConfig(crtSettings);

  useEffect(() => {
    const flushPending = (minSeconds: number) => {
      const pending = visionaryPendingSecRef.current;
      if (pending >= minSeconds) {
        visionaryPendingSecRef.current = 0;
        reportAchievementEvent('crt_visionary_seconds', pending);
      }
    };

    if (retroVisionaryUnlocked || !retroVisionaryQualifying) {
      flushPending(5);
      return;
    }

    let lastTickAt = Date.now();
    const tickInterval = window.setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === 'visible') {
        const elapsedSec = Math.min(15, Math.max(1, Math.round((now - lastTickAt) / 1000)));
        visionaryPendingSecRef.current += elapsedSec;
        if (visionaryPendingSecRef.current >= 30) {
          flushPending(30);
        }
      }
      lastTickAt = now;
    }, 5000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPending(5);
      } else {
        lastTickAt = Date.now();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(tickInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushPending(5);
    };
  }, [retroVisionaryQualifying, retroVisionaryUnlocked]);

  useEffect(() => {
    return () => {
      if (barrelRollTimerRef.current !== null) {
        window.clearTimeout(barrelRollTimerRef.current);
      }
      if (cartridgeBlowTimerRef.current !== null) {
        window.clearTimeout(cartridgeBlowTimerRef.current);
      }
      if (vsyncGlitchTimerRef.current !== null) {
        window.clearTimeout(vsyncGlitchTimerRef.current);
      }
      if (easterToastTimerRef.current !== null) {
        window.clearTimeout(easterToastTimerRef.current);
      }
    };
  }, []);
  const [appAuth, setAppAuth] = useState<AppAuthStatus | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [errorBanner, setErrorBannerState] = useState<ErrorBannerReport | null>(null);
  const sseConnectedRef = useRef(sseConnected);
  sseConnectedRef.current = sseConnected;
  const setErrorBanner = useCallback((input: ErrorBannerInput | null) => {
    if (input === null) {
      setErrorBannerState(null);
      return;
    }
    setErrorBannerState(normalizeErrorBannerInput(input, { sseConnected: sseConnectedRef.current }));
  }, []);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [logsClearedRevision, setLogsClearedRevision] = useState(0);
  const [activeRetryItemId, setActiveRetryItemId] = useState<number | null>(null);
  const activeRetryRunRef = useRef<{ runId: number; itemId: number } | null>(null);
  const prevActiveRunRef = useRef<SyncRunRecord | null>(null);

  const checkAppAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/app-auth/status', { cache: 'no-store' });
      const parsed = await readJsonSafely<AppAuthStatus>(res);
      if (parsed.ok && parsed.data && typeof parsed.data.enabled === 'boolean') {
        setAppAuth(parsed.data);
        return;
      }
      setAppAuth({ enabled: false, authenticated: true, usernameRequired: false });
    } catch {
      setAppAuth({ enabled: false, authenticated: true, usernameRequired: false });
    }
  }, []);

  useEffect(() => {
    void checkAppAuthStatus();
  }, [checkAppAuthStatus]);

  const handleSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch('/api/app-auth/logout', {
        method: 'POST',
        headers: { 'X-Requested-With': 'rgt-sync' },
      });
    } catch {
      // Proceed with local lock state reset
    } finally {
      setStatus(null);
      setConfig(null);
      setRuns([]);
      setLogs([]);
      setPreflight(null);
      setSseConnected(false);
      setErrorBanner(null);
      setAppAuth((prev) =>
        prev ? { ...prev, authenticated: !prev.enabled } : { enabled: true, authenticated: false, usernameRequired: false },
      );
      setSigningOut(false);
    }
  }, [signingOut]);

  const bulkInstaller = useBulkStorageInstaller({
    config,
    capabilities: status?.capabilities ?? null,
    debugLogging: Boolean(status?.debugLogging),
    onItemsInstalled: () => {
      setCatalogRevision((rev) => rev + 1);
    },
  });

  // Keep per-device outdated counts synchronized when syncs, downloads, or installs mutate server totals
  const deviceUpdateSyncKey = status
    ? `${status.totals.outdatedInstalledItems}:${status.totals.outdatedLocalReadyItems}:${status.totals.installedItems}:${status.totals.downloadedItems}`
    : null;
  const prevDeviceUpdateSyncKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deviceUpdateSyncKey) return;
    if (prevDeviceUpdateSyncKeyRef.current === null) {
      prevDeviceUpdateSyncKeyRef.current = deviceUpdateSyncKey;
      return;
    }
    if (prevDeviceUpdateSyncKeyRef.current !== deviceUpdateSyncKey) {
      prevDeviceUpdateSyncKeyRef.current = deviceUpdateSyncKey;
      void bulkInstaller.refreshDeviceProfiles();
    }
  }, [deviceUpdateSyncKey, bulkInstaller.refreshDeviceProfiles]);

  const preflightInFlightRef = useRef(false);
  const preflightQueuedRef = useRef(false);

  const loadPreflightSummary = useCallback(async () => {
    if (preflightInFlightRef.current) {
      preflightQueuedRef.current = true;
      return;
    }
    preflightInFlightRef.current = true;
    try {
      const res = await fetch('/api/sync/preflight');
      if (res.ok) {
        const next = (await res.json()) as SyncPreflightSummary;
        setPreflight(next);
      }
    } catch {
      // Non-fatal readiness refresh error
    } finally {
      preflightInFlightRef.current = false;
      if (preflightQueuedRef.current) {
        preflightQueuedRef.current = false;
        void loadPreflightSummary();
      }
    }
  }, []);

  const refreshSystemIndexState = useCallback(async () => {
    try {
      const res = await fetch('/api/config');
      if (!res.ok) return;
      const d = (await res.json()) as { config?: ScraperConfigPublic };
      if (!d?.config) return;
      const nextConfig = d.config;
      setConfig((prev) =>
        prev
          ? {
              ...prev,
              systemIndexState: nextConfig.systemIndexState,
              discoveredSystems: nextConfig.discoveredSystems,
            }
          : nextConfig,
      );
    } catch {
      // Non-fatal index-cursor refresh error
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    try {
      const [statusRes, configRes, runsRes, logsRes, preflightRes] = await Promise.all([
        fetch('/api/status'),
        fetch('/api/config'),
        fetch('/api/runs?limit=20'),
        fetch('/api/logs?limit=300'),
        fetch('/api/sync/preflight'),
      ]);

      if (statusRes.status === 401 || configRes.status === 401) {
        setAppAuth((prev) =>
          prev
            ? { ...prev, enabled: true, authenticated: false }
            : { enabled: true, authenticated: false, usernameRequired: false },
        );
        return;
      }

      let loadedStatus: ServiceStatusSnapshot | null = null;
      if (statusRes.ok) {
        loadedStatus = (await statusRes.json()) as ServiceStatusSnapshot;
        setStatus(loadedStatus);
        prevActiveRunRef.current = loadedStatus.activeRun;
      }
      if (configRes.ok) {
        const d = await configRes.json();
        setConfig(d.config);
      }
      if (runsRes.ok) {
        const d = await runsRes.json();
        const nextRuns = (d.runs || []) as SyncRunRecord[];
        setRuns(nextRuns);
        if (loadedStatus && !loadedStatus.activeRun && activeRetryRunRef.current) {
          const trackedId = activeRetryRunRef.current.runId;
          const finishedRun = nextRuns.find((r) => r.id === trackedId);
          if (finishedRun && finishedRun.triggerType === 'retry' && finishedRun.status === 'failed' && finishedRun.errorSummary) {
            setErrorBanner(finishedRun.errorSummary);
          }
          activeRetryRunRef.current = null;
          setActiveRetryItemId(null);
        }
      } else if (loadedStatus && !loadedStatus.activeRun) {
        activeRetryRunRef.current = null;
        setActiveRetryItemId(null);
      }
      if (logsRes.ok) {
        const d = await logsRes.json();
        setLogs(d.logs || []);
      }
      if (preflightRes.ok) {
        const nextPreflight = (await preflightRes.json()) as SyncPreflightSummary;
        setPreflight(nextPreflight);
      }
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Load Service Status',
          method: 'GET',
          endpoint: '/api/status',
          error: err,
          durationMs: 0,
          sseConnected: sseConnectedRef.current,
        }),
      );
    }
  }, [setErrorBanner]);

  const appAuthReadyAndUnlocked = Boolean(appAuth && (!appAuth.enabled || appAuth.authenticated));

  useEffect(() => {
    if (!appAuthReadyAndUnlocked) {
      setSseConnected(false);
      return;
    }

    void loadInitialData();

    const source = new EventSource('/api/events');
    source.onopen = () => setSseConnected(true);
    source.onerror = () => setSseConnected(false);

    const INDEX_CURSOR_REFRESH_REASONS = new Set([
      'indexer_cursor_updated',
      'indexer_system_completed',
      'indexer_finished',
      'sync_system_indexed',
      'sync_rules_updated',
    ]);

    let catalogBumpTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingItemsRefresh = false;
    let pendingIndexStateRefresh = false;
    let prevIndexerActive: boolean | null = null;
    let prevIndexerCompleted: number | null = null;
    let prevIndexerPhase: string | null = null;

    const scheduleCatalogRefresh = (
      refreshIndexState = false,
      refreshItems = true,
      delayMs = 500,
    ) => {
      if (refreshIndexState) {
        pendingIndexStateRefresh = true;
      }
      if (refreshItems) {
        pendingItemsRefresh = true;
      }
      if (catalogBumpTimer) return;
      catalogBumpTimer = setTimeout(() => {
        catalogBumpTimer = null;
        const shouldRefreshItems = pendingItemsRefresh;
        const shouldRefreshIndexState = pendingIndexStateRefresh;
        pendingItemsRefresh = false;
        pendingIndexStateRefresh = false;
        if (shouldRefreshItems) {
          setCatalogRevision((rev) => rev + 1);
        }
        void loadPreflightSummary();
        if (shouldRefreshIndexState) {
          void refreshSystemIndexState();
        }
      }, delayMs);
    };

    source.addEventListener('status', (ev) => {
      try {
        const nextStatus = JSON.parse((ev as MessageEvent).data) as ServiceStatusSnapshot;
        const prevRun = prevActiveRunRef.current;
        prevActiveRunRef.current = nextStatus.activeRun;

        const nextIndexerActive = Boolean(nextStatus.indexer?.active);
        const nextIndexerCompleted = Number(nextStatus.indexer?.systemsCompleted ?? 0);
        const nextIndexerPhase = nextStatus.indexer?.phase ?? null;
        if (prevIndexerActive !== null) {
          const indexerJustFinished = prevIndexerActive && !nextIndexerActive;
          const indexerProgressed =
            (prevIndexerPhase !== null && nextIndexerPhase !== prevIndexerPhase) ||
            (prevIndexerCompleted !== null && nextIndexerCompleted !== prevIndexerCompleted);
          if (indexerJustFinished) {
            scheduleCatalogRefresh(true, false, 350);
          } else if (indexerProgressed) {
            // Console cursor / freshness progressed; refresh preflight + index state without
            // forcing a full Catalog /api/items reload unless catalog_updated reports changed items.
            scheduleCatalogRefresh(true, false, 1_200);
          }
        }
        prevIndexerActive = nextIndexerActive;
        prevIndexerCompleted = nextIndexerCompleted;
        prevIndexerPhase = nextIndexerPhase;

        setStatus(nextStatus);
        setConfig((prev) =>
          prev && prev.lastWatermarkAt !== nextStatus.lastWatermarkAt
            ? { ...prev, lastWatermarkAt: nextStatus.lastWatermarkAt }
            : prev,
        );
        if (nextStatus.activeRun) {
          setRuns((prev) => {
            const idx = prev.findIndex((r) => r.id === nextStatus.activeRun!.id);
            if (idx === -1) return [nextStatus.activeRun!, ...prev];
            const copy = [...prev];
            copy[idx] = nextStatus.activeRun!;
            return copy;
          });
        } else {
          setStopRequested(false);
          if (prevRun) {
            if (activeRetryRunRef.current?.runId === prevRun.id) {
              activeRetryRunRef.current = null;
            }
            setActiveRetryItemId(null);
            scheduleCatalogRefresh();
          }
          // Refresh runs when an active run finishes
          void fetch('/api/runs?limit=20')
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.runs) {
                const nextRuns = d.runs as SyncRunRecord[];
                setRuns(nextRuns);
                if (prevRun) {
                  const finishedRun = nextRuns.find((r) => r.id === prevRun.id);
                  if (
                    finishedRun &&
                    finishedRun.triggerType === 'retry' &&
                    finishedRun.status === 'failed' &&
                    finishedRun.errorSummary
                  ) {
                    setErrorBanner(finishedRun.errorSummary);
                  }
                }
              }
            })
            .catch(() => undefined);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    let lastLiveTransferSampleMs = 0;
    source.addEventListener('transfer', (ev) => {
      try {
        const transfer = JSON.parse((ev as MessageEvent).data) as ActiveTransferState | null;
        if (!transfer) {
          setStatus((prev) =>
            prev && (prev.activeTransfer || (prev.activeTransfers && prev.activeTransfers.length > 0))
              ? { ...prev, activeTransfer: null, activeTransfers: [] }
              : prev,
          );
          return;
        }
        const { parallelTransfers, ...primaryTransfer } = transfer;
        const nextActiveTransfers =
          Array.isArray(parallelTransfers) && parallelTransfers.length > 0
            ? parallelTransfers
            : [primaryTransfer];
        const now = Date.now();
        const isDone =
          primaryTransfer.totalBytes !== null &&
          primaryTransfer.totalBytes > 0 &&
          primaryTransfer.bytesReceived >= primaryTransfer.totalBytes;
        const shouldSample =
          primaryTransfer.bytesPerSec > 0 && (now - lastLiveTransferSampleMs >= 450 || isDone);
        if (shouldSample) {
          lastLiveTransferSampleMs = now;
        }
        setStatus((prev) => {
          if (!prev) return prev;
          if (!shouldSample) {
            return {
              ...prev,
              activeTransfer: primaryTransfer,
              activeTransfers: nextActiveTransfers,
            };
          }
          const nextHistory = [
            ...(prev.transferHistory || []),
            {
              timestamp: new Date(now).toISOString(),
              bytesPerSec: Math.round(primaryTransfer.bytesPerSec),
              bytesReceived: primaryTransfer.bytesReceived,
              totalBytes: primaryTransfer.totalBytes,
              filename: primaryTransfer.filename,
              systemName: primaryTransfer.systemName,
              activeWorkers: primaryTransfer.activeWorkers ?? nextActiveTransfers.length,
              activeChunks: primaryTransfer.activeChunks ?? undefined,
            },
          ].slice(-90);
          return {
            ...prev,
            activeTransfer: primaryTransfer,
            activeTransfers: nextActiveTransfers,
            transferHistory: nextHistory,
          };
        });
      } catch {
        // Ignore
      }
    });

    source.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse((ev as MessageEvent).data) as ActivityLogRecord;
        setLogs((prev) => [entry, ...prev].slice(0, 300));
      } catch {
        // Ignore
      }
    });

    source.addEventListener('logs_cleared', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as { level?: string };
        const lvl = payload.level || 'all';
        setLogs((prev) => (lvl === 'all' ? [] : prev.filter((l) => l.level !== lvl)));
        setLogsClearedRevision((r) => r + 1);
      } catch {
        // Ignore
      }
    });

    source.addEventListener('catalog_updated', (ev) => {
      let shouldRefreshIndexState = false;
      let shouldRefreshItems = true;
      let delayMs = 500;
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          reason?: string;
          catalogChanged?: boolean;
        };
        if (payload?.reason && INDEX_CURSOR_REFRESH_REASONS.has(payload.reason)) {
          shouldRefreshIndexState = true;
        }
        if (payload?.reason === 'indexer_cursor_updated' || payload?.catalogChanged === false) {
          shouldRefreshItems = false;
          delayMs = 1_000;
        } else if (payload?.reason === 'indexer_page' || payload?.reason === 'ratings_updated') {
          delayMs = 1_500;
        }
      } catch {
        // Ignore malformed payload; still refresh catalog + preflight
      }
      scheduleCatalogRefresh(shouldRefreshIndexState, shouldRefreshItems, delayMs);
    });

    source.addEventListener('runs_cleared', () => {
      setRuns((prev) => prev.filter((r) => r.status === 'running'));
    });

    source.addEventListener('achievement_unlocked', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as AchievementUnlockEvent;
        if (payload?.unlocks?.length) {
          enqueueUnlockedTrophies(payload.unlocks);
        }
        void refreshAchievements();
      } catch {
        // Ignore malformed achievement event
      }
    });

    return () => {
      if (catalogBumpTimer) clearTimeout(catalogBumpTimer);
      source.close();
    };
  }, [
    appAuthReadyAndUnlocked,
    loadInitialData,
    loadPreflightSummary,
    refreshSystemIndexState,
    enqueueUnlockedTrophies,
    refreshAchievements,
  ]);

  // Quietly load trophy progress on initial mount (never triggers toasts on startup)
  // and listen for client-reported achievement unlocks
  useEffect(() => {
    if (!appAuthReadyAndUnlocked) return;
    void refreshAchievements();
    return subscribeAchievementClientUpdates((result) => {
      if (result.snapshot) {
        setAchievementsSnapshot(result.snapshot);
      }
      if (result.newlyUnlocked.length > 0) {
        enqueueUnlockedTrophies(result.newlyUnlocked);
      }
    });
  }, [appAuthReadyAndUnlocked, refreshAchievements, enqueueUnlockedTrophies]);

  const handleStartRun = async (scope: SyncScope, dryRun = dryRunEnabled) => {
    setActionPending(true);
    setStopRequested(false);
    setErrorBanner(null);
    const endpoint = '/api/runs/start';
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: scope,
          dryRun,
          refreshStaleIndexes: scope === 'full' ? true : undefined,
        }),
      });
      const parsed = await readJsonSafely<{ run?: SyncRunRecord; error?: string }>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok) {
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Start Sync',
            method: 'POST',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: `Failed to start run (HTTP ${res.status})`,
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Start Sync' });
      await loadInitialData();
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Start Sync',
          method: 'POST',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    } finally {
      setActionPending(false);
    }
  };

  const handleStopRun = async () => {
    if (stopRequested) return;
    setStopRequested(true);
    setActionPending(true);
    setErrorBanner(null);
    const endpoint = '/api/runs/stop';
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint, { method: 'POST' });
      const parsed = await readJsonSafely<{ error?: string }>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok) {
        setStopRequested(false);
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Stop Run',
            method: 'POST',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: `Failed to stop run (HTTP ${res.status})`,
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Stop Run' });
    } catch (err) {
      setStopRequested(false);
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Stop Run',
          method: 'POST',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    } finally {
      setActionPending(false);
    }
  };

  const handleClearLogs = async (level: 'all' | LogLevel) => {
    setErrorBanner(null);
    const endpoint = `/api/logs?level=${encodeURIComponent(level)}`;
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint, { method: 'DELETE' });
      const parsed = await readJsonSafely<{ error?: string }>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok) {
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Clear Logs',
            method: 'DELETE',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: `Failed to clear logs (HTTP ${res.status})`,
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'DELETE', endpoint, status: res.status, ok: true, durationMs, action: 'Clear Logs' });
      setLogs((prev) => (level === 'all' ? [] : prev.filter((l) => l.level !== level)));
      setLogsClearedRevision((r) => r + 1);
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Clear Logs',
          method: 'DELETE',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    }
  };

  const handleClearRuns = async () => {
    setErrorBanner(null);
    const endpoint = '/api/runs';
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint, { method: 'DELETE' });
      const parsed = await readJsonSafely<{ error?: string }>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok) {
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Clear Sync Runs',
            method: 'DELETE',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: `Failed to clear sync runs (HTTP ${res.status})`,
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'DELETE', endpoint, status: res.status, ok: true, durationMs, action: 'Clear Sync Runs' });
      setRuns((prev) => prev.filter((r) => r.status === 'running'));
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Clear Sync Runs',
          method: 'DELETE',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    }
  };

  const handleRetryItem = async (
    itemId: number,
    fileId?: number,
    options?: { dryRun?: boolean },
  ) => {
    setErrorBanner(null);
    const params = new URLSearchParams();
    if (fileId) params.set('fileId', String(fileId));
    if (options?.dryRun) params.set('dryRun', 'true');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const endpoint = `/api/items/${itemId}/retry${qs}`;
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, dryRun: Boolean(options?.dryRun) }),
      });
      const parsed = await readJsonSafely<{ run?: SyncRunRecord; error?: string }>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok) {
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Retry Release',
            method: 'POST',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: `Retry failed (HTTP ${res.status})`,
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Retry Release' });
      if (parsed.data?.run) {
        activeRetryRunRef.current = { runId: parsed.data.run.id, itemId };
        setActiveRetryItemId(itemId);
      }
      await loadInitialData();
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Retry Release',
          method: 'POST',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    }
  };

  const handleRetryAllFailed = async (options?: {
    system?: string;
    ids?: number[];
    dryRun?: boolean;
  }) => {
    setErrorBanner(null);
    const endpoint = '/api/items/retry-failed';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(options || {}),
      });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Retry Failed Releases',
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{ run?: SyncRunRecord; error?: string }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action: 'Retry Failed Releases',
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Batch retry failed (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Retry Failed Releases' });
    await loadInitialData();
  };

  const handleSaveConfig = async (
    patch: ConfigPatchPayload,
  ): Promise<{
    config: ScraperConfigPublic;
    liveSyncReload: import('./types').LiveSyncReloadReceipt | null;
    liveIndexerReload: import('./types').LiveIndexerReloadReceipt | null;
  }> => {
    const endpoint = '/api/config';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify(patch),
      });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Save Configuration',
        method: 'PUT',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{
      config?: ScraperConfigPublic;
      liveSyncReload?: import('./types').LiveSyncReloadReceipt | null;
      liveIndexerReload?: import('./types').LiveIndexerReloadReceipt | null;
      error?: string;
    }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok || !parsed.data?.config) {
      const report = buildHttpErrorReport({
        action: 'Save Configuration',
        method: 'PUT',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Save failed (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'PUT', endpoint, status: res.status, ok: true, durationMs, action: 'Save Configuration' });
    setConfig(parsed.data.config);
    await loadInitialData();
    return {
      config: parsed.data.config,
      liveSyncReload: parsed.data.liveSyncReload ?? null,
      liveIndexerReload: parsed.data.liveIndexerReload ?? null,
    };
  };

  const handleSaveConfigVoid = async (
    patch: ConfigPatchPayload,
  ): Promise<void> => {
    await handleSaveConfig(patch);
  };

  const handleQueueDownload = async (payload: {
    ids?: number[];
    filters?: Record<string, unknown>;
    syncRules?: boolean;
    priority?: boolean;
  }): Promise<{
    queuedCount?: number;
    promotedCount?: number;
    skippedCount?: number;
    alreadyQueuedCount?: number;
    alreadyDownloadedCount?: number;
  } | void> => {
    setErrorBanner(null);
    const endpoint = '/api/items/download';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Queue Downloads',
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{
      run?: SyncRunRecord;
      queuedCount?: number;
      promotedCount?: number;
      skippedCount?: number;
      alreadyQueuedCount?: number;
      alreadyDownloadedCount?: number;
      error?: string;
    }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action: 'Queue Downloads',
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Failed to queue downloads (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Queue Downloads' });
    await loadInitialData();
    return {
      queuedCount: parsed.data?.queuedCount,
      promotedCount: parsed.data?.promotedCount,
      skippedCount: parsed.data?.skippedCount,
      alreadyQueuedCount: parsed.data?.alreadyQueuedCount,
      alreadyDownloadedCount: parsed.data?.alreadyDownloadedCount,
    };
  };

  const handleResumeDownloadQueue = async (): Promise<{
    queuedCount?: number;
    skippedCount?: number;
  } | void> => {
    setErrorBanner(null);
    const endpoint = '/api/queue/resume';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, { method: 'POST' });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Resume Queue',
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{
      run?: SyncRunRecord;
      queuedCount?: number;
      skippedCount?: number;
      error?: string;
    }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action: 'Resume Queue',
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Failed to resume download queue (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Resume Queue' });
    await loadInitialData();
    return {
      queuedCount: parsed.data?.queuedCount,
      skippedCount: parsed.data?.skippedCount,
    };
  };

  const handleClearDownloadQueue = async (): Promise<{ clearedCount?: number } | void> => {
    setErrorBanner(null);
    const endpoint = '/api/queue/clear';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, { method: 'POST' });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Clear Queue',
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{
      ok?: boolean;
      clearedCount?: number;
      error?: string;
    }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action: 'Clear Queue',
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Failed to clear paused queue (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Clear Queue' });
    await loadInitialData();
    return {
      clearedCount: parsed.data?.clearedCount,
    };
  };

  const handlePauseQueueAutoResume = async (): Promise<void> => {
    setErrorBanner(null);
    const endpoint = '/api/queue/pause-auto-resume';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, { method: 'POST' });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Pause Auto-Resume',
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{ ok?: boolean; error?: string }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action: 'Pause Auto-Resume',
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Failed to pause auto-resume (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Pause Auto-Resume' });
    await loadInitialData();
  };

  const handleStartCatalogIndex = async (
    scope: 'filtered' | 'full' = 'filtered',
    options?: { forceFull?: boolean },
  ) => {
    setErrorBanner(null);
    const endpoint = '/api/catalog/index';
    const action = options?.forceFull
      ? 'Full Re-index'
      : scope === 'full'
        ? 'Index All Consoles'
        : 'Update Target Consoles';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, forceFull: Boolean(options?.forceFull) }),
      });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action,
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{
      started?: boolean;
      targets?: string[];
      mode?: 'delta' | 'full' | 'mixed' | 'scores' | null;
      status?: ServiceStatusSnapshot;
      error?: string;
    }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action,
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Failed to start catalog indexing (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action });
    if (parsed.data?.status) {
      setStatus(parsed.data.status);
    } else {
      await loadInitialData();
    }
  };

  const handleStopCatalogIndex = async () => {
    setErrorBanner(null);
    const endpoint = '/api/catalog/index/stop';
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint, { method: 'POST' });
      const parsed = await readJsonSafely<{ status?: ServiceStatusSnapshot; error?: string }>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok) {
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Pause Catalog Indexer',
            method: 'POST',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: `Failed to pause catalog indexing (HTTP ${res.status})`,
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Pause Catalog Indexer' });
      if (parsed.data?.status) {
        setStatus(parsed.data.status);
      } else {
        await loadInitialData();
      }
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Pause Catalog Indexer',
          method: 'POST',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    }
  };

  const handleStartRatingsSync = async (scope: 'filtered' | 'full' = 'filtered') => {
    setErrorBanner(null);
    const endpoint = '/api/catalog/sync-ratings';
    const startedAt = performance.now();
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope }),
      });
    } catch (err) {
      const report = buildNetworkErrorReport({
        action: 'Refresh Users Scores',
        method: 'POST',
        endpoint,
        error: err,
        durationMs: performance.now() - startedAt,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    const parsed = await readJsonSafely<{
      started?: boolean;
      targets?: string[];
      status?: ServiceStatusSnapshot;
      error?: string;
    }>(res);
    const durationMs = performance.now() - startedAt;
    if (!parsed.ok) {
      const report = buildHttpErrorReport({
        action: 'Refresh Users Scores',
        method: 'POST',
        endpoint,
        parsed,
        durationMs,
        fallbackMessage: `Failed to start Users Score sync (HTTP ${res.status})`,
        sseConnected: sseConnectedRef.current,
      });
      setErrorBanner(report);
      throw new Error(report.message);
    }
    recordClientHttpTrace({ method: 'POST', endpoint, status: res.status, ok: true, durationMs, action: 'Refresh Users Scores' });
    if (parsed.data?.status) {
      setStatus(parsed.data.status);
    } else {
      await loadInitialData();
    }
  };

  const handleStopRatingsSync = async () => {
    await handleStopCatalogIndex();
  };

  const navItems: { id: NavSection; label: string }[] = [
    { id: 'monitor', label: 'Sync' },
    { id: 'catalog', label: 'Catalog' },
    { id: 'sync-rules', label: 'Sync Rules' },
    { id: 'device-export', label: 'Device Export' },
    { id: 'settings', label: 'System Settings' },
  ];

  const syncAllowed = Boolean(status?.auth.hasCompletedLogin);

  useEffect(() => {
    try {
      window.localStorage?.setItem(SYNC_SCOPE_STORAGE_KEY, selectedScope);
    } catch {
      // Ignore storage restrictions
    }
  }, [selectedScope]);

  useEffect(() => {
    try {
      window.localStorage?.setItem(SYNC_DRY_RUN_STORAGE_KEY, String(dryRunEnabled));
    } catch {
      // Ignore storage restrictions
    }
  }, [dryRunEnabled]);

  useEffect(() => {
    saveCrtDisplaySettings(crtSettings);
  }, [crtSettings]);

  const commitNavigation = useCallback(
    (
      nextSection: NavSection,
      target: ConfigSectionTarget | null = null,
      options?: { openFailedQueue?: boolean },
    ) => {
      const normalizedTarget =
        target && resolveSectionForTarget(target) === nextSection ? target : null;
      const shouldOpenFailedQueue = Boolean(options?.openFailedQueue && nextSection === 'monitor');

      if (typeof window !== 'undefined') {
        const currentEntry: AppHistoryState = {
          ...currentHistoryStateRef.current,
          scrollY: window.scrollY,
        };
        window.history.replaceState(currentEntry, '', window.location.href);

        const nextIndex = historyIndexRef.current + 1;
        historyIndexRef.current = nextIndex;
        const nextEntry: AppHistoryState = {
          section: nextSection,
          target: normalizedTarget,
          scrollY: 0,
          index: nextIndex,
        };
        currentHistoryStateRef.current = nextEntry;
        window.history.pushState(
          nextEntry,
          '',
          formatLocationHash(nextEntry.section, nextEntry.target),
        );
      }

      if (shouldOpenFailedQueue) {
        setConfigFocus(null);
        pendingScrollRestoreRef.current = null;
        failedQueueFocusCounterRef.current += 1;
        setFailedQueueFocusNonce(failedQueueFocusCounterRef.current);
      } else if (normalizedTarget) {
        setFailedQueueFocusNonce(null);
        pendingScrollRestoreRef.current = null;
        configFocusNonceRef.current += 1;
        setConfigFocus({
          target: normalizedTarget,
          nonce: configFocusNonceRef.current,
        });
      } else {
        setFailedQueueFocusNonce(null);
        setConfigFocus(null);
        pendingScrollRestoreRef.current = { section: nextSection, scrollY: 0 };
      }
      setSection(nextSection);
    },
    [],
  );

  const requestSectionChange = useCallback(
    (nextSection: NavSection, target: ConfigSectionTarget | null = null) => {
      if (nextSection === section && !target) return;
      if (isConfigSection(section) && nextSection !== section && configDirty.isDirty) {
        setNavGuardError(null);
        setPendingNavIntent({
          section: nextSection,
          target,
          historyDelta: 0,
        });
        return;
      }
      commitNavigation(nextSection, target);
    },
    [section, configDirty.isDirty, commitNavigation],
  );

  const navigateToConfigTarget = useCallback(
    (target?: ConfigSectionTarget) => {
      const resolvedTarget = target ?? 'auth';
      const targetSection = resolveSectionForTarget(resolvedTarget);
      requestSectionChange(targetSection, resolvedTarget);
    },
    [requestSectionChange],
  );

  const handleOpenRuleMatchesInCatalog = useCallback(
    (onlyNotDownloaded = true) => {
      setCatalogPresetIntent((prev) => ({
        syncRulesOnly: true,
        downloadedFilter: onlyNotDownloaded ? 'exclude' : 'all',
        installedFilter: 'all',
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      requestSectionChange('catalog');
    },
    [requestSectionChange],
  );

  const handleViewOutdatedInCatalog = useCallback(
    (deviceId?: string | null) => {
      setCatalogPresetIntent((prev) => ({
        syncRulesOnly: false,
        downloadedFilter: 'all',
        installedFilter: 'outdated',
        statuses: [],
        deviceId: deviceId ? deviceId : 'any',
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      requestSectionChange('catalog');
    },
    [requestSectionChange],
  );

  const handleViewQueuedInCatalog = useCallback(() => {
    setCatalogPresetIntent((prev) => ({
      syncRulesOnly: false,
      downloadedFilter: 'all',
      installedFilter: 'all',
      statuses: ['queued'],
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    requestSectionChange('catalog');
  }, [requestSectionChange]);

  const handleOpenReclaimSpaceInCatalog = useCallback(() => {
    setCatalogPresetIntent((prev) => ({
      syncRulesOnly: false,
      downloadedFilter: 'only',
      installedFilter: 'all',
      statuses: [],
      sort: 'size_desc',
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    requestSectionChange('catalog');
  }, [requestSectionChange]);

  const handleOpenFailedQueue = useCallback(() => {
    if (isConfigSection(section) && configDirty.isDirty) {
      setNavGuardError(null);
      setPendingNavIntent({
        section: 'monitor',
        target: null,
        historyDelta: 0,
        openFailedQueue: true,
      });
      return;
    }
    if (section === 'monitor') {
      failedQueueFocusCounterRef.current += 1;
      setFailedQueueFocusNonce(failedQueueFocusCounterRef.current);
      return;
    }
    commitNavigation('monitor', null, { openFailedQueue: true });
  }, [section, configDirty.isDirty, commitNavigation]);

  const handleOpenQueueManager = useCallback(() => {
    setQueueManagerOpen(true);
  }, []);

  const handleInspectQueueItem = useCallback(async (itemId: number) => {
    if (!Number.isInteger(itemId) || itemId <= 0) return;
    const reqId = ++queueInspectReqSeqRef.current;
    try {
      const res = await fetch(`/api/items/${itemId}`);
      if (!res.ok) return;
      const data = (await res.json()) as { item?: RepositoryItemRecord };
      if (reqId === queueInspectReqSeqRef.current && data.item) {
        setQueueInspectItem(data.item);
      }
    } catch {
      // Ignore transient network errors while inspecting a queued game
    }
  }, []);

  const handleCloseQueueInspectItem = useCallback(() => {
    queueInspectReqSeqRef.current += 1;
    setQueueInspectItem(null);
  }, []);

  useEffect(() => {
    if (!queueInspectItem) return;
    let cancelled = false;
    const targetId = queueInspectItem.id;
    void (async () => {
      try {
        const res = await fetch(`/api/items/${targetId}`);
        if (cancelled) return;
        if (res.status === 404) {
          setQueueInspectItem((current) => (current?.id === targetId ? null : current));
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as { item?: RepositoryItemRecord };
        if (!cancelled && data.item) {
          setQueueInspectItem((current) => (current?.id === targetId ? data.item! : current));
        }
      } catch {
        // Ignore transient poll errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalogRevision, queueInspectItem?.id]);

  const handleDeleteQueueInspectItem = useCallback(
    async (id: number) => {
      const res = await fetch('/api/items', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'RetroGameTalkSync',
        },
        body: JSON.stringify({ ids: [id] }),
      });
      if (res.ok) {
        handleCloseQueueInspectItem();
        await loadInitialData();
      }
    },
    [handleCloseQueueInspectItem, loadInitialData],
  );

  const handleEvictQueueInspectLocalFiles = useCallback(
    async (
      id: number,
      options?: { ignoreInSync?: boolean },
    ): Promise<EvictLocalFilesResult> => {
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
      const data = (await res.json().catch(() => ({}))) as EvictLocalFilesResult & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Failed to remove local files (HTTP ${res.status})`);
      }
      if (Array.isArray(data.items) && data.items[0]) {
        setQueueInspectItem((current) => (current?.id === id ? data.items[0] : current));
      }
      await loadInitialData();
      return data;
    },
    [loadInitialData],
  );

  const handleUpdateOutdatedOnDevice = useCallback(async () => {
    if (bulkInstaller.isBusy && !bulkInstaller.canAppendToQueue) {
      bulkInstaller.openModal();
      return;
    }
    const activeDeviceId = bulkInstaller.activeDeviceProfile?.id;
    const endpoint = activeDeviceId
      ? `/api/items/outdated?deviceId=${encodeURIComponent(activeDeviceId)}`
      : '/api/items/outdated';
    const startedAt = performance.now();
    try {
      const res = await fetch(endpoint);
      const parsed = await readJsonSafely<OutdatedInstalledSummary>(res);
      const durationMs = performance.now() - startedAt;
      if (!parsed.ok || !parsed.data) {
        setErrorBanner(
          buildHttpErrorReport({
            action: 'Check Outdated Games',
            method: 'GET',
            endpoint,
            parsed,
            durationMs,
            fallbackMessage: 'Failed to load outdated installed games.',
            sseConnected: sseConnectedRef.current,
          }),
        );
        return;
      }
      recordClientHttpTrace({ method: 'GET', endpoint, status: res.status, ok: true, durationMs, action: 'Check Outdated Games' });
      if (parsed.data.localReadyIds.length === 0) {
        handleViewOutdatedInCatalog(activeDeviceId ?? null);
        return;
      }
      const metaMap = new Map<
        number,
        { title: string; systemName: string; previousInstalledFilename?: string | null }
      >();
      for (const entry of parsed.data.items) {
        if (entry.updateState === 'update_ready_local') {
          metaMap.set(entry.id, {
            title: entry.title,
            systemName: entry.systemName,
            previousInstalledFilename: entry.installedFilename,
          });
        }
      }
      await bulkInstaller.upgradeOutdatedItems(
        parsed.data.localReadyIds,
        { syncIncludeTags: config?.allowedReleaseTypes },
        metaMap,
      );
    } catch (err) {
      setErrorBanner(
        buildNetworkErrorReport({
          action: 'Check Outdated Games',
          method: 'GET',
          endpoint,
          error: err,
          durationMs: performance.now() - startedAt,
          sseConnected: sseConnectedRef.current,
        }),
      );
    }
  }, [bulkInstaller, config?.allowedReleaseTypes, handleViewOutdatedInCatalog, setErrorBanner]);

  const handlePreviewMountedDevicePaths = useCallback(() => {
    navigateToConfigTarget('storageMappings');
  }, [navigateToConfigTarget]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }

    const existingState = window.history.state;
    if (isAppHistoryState(existingState)) {
      currentHistoryStateRef.current = existingState;
      historyIndexRef.current = existingState.index;
      if (existingState.scrollY > 0) {
        pendingScrollRestoreRef.current = {
          section: existingState.section,
          scrollY: existingState.scrollY,
        };
      }
    } else {
      const parsed = parseLocationHash(window.location.hash);
      const initialEntry: AppHistoryState = {
        section: parsed.section,
        target: parsed.target,
        scrollY: 0,
        index: 0,
      };
      currentHistoryStateRef.current = initialEntry;
      historyIndexRef.current = 0;
      window.history.replaceState(
        initialEntry,
        '',
        formatLocationHash(initialEntry.section, initialEntry.target),
      );
    }

    const onPopState = (ev: PopStateEvent) => {
      if (ignoringNextPopstateRef.current) {
        ignoringNextPopstateRef.current = false;
        return;
      }

      const rawState = ev.state;
      let nextState: AppHistoryState;
      let hasIndexedState = false;

      if (isAppHistoryState(rawState)) {
        hasIndexedState = true;
        nextState = {
          section: rawState.section,
          target: rawState.target ?? null,
          scrollY: typeof rawState.scrollY === 'number' ? rawState.scrollY : 0,
          index: rawState.index,
        };
      } else {
        const parsed = parseLocationHash(window.location.hash);
        const nextIdx = historyIndexRef.current + 1;
        nextState = {
          section: parsed.section,
          target: parsed.target,
          scrollY: 0,
          index: nextIdx,
        };
      }

      if (
        isConfigSection(sectionRef.current) &&
        nextState.section !== sectionRef.current &&
        configDirtyRef.current
      ) {
        const currentIndex = currentHistoryStateRef.current.index;
        const revertDelta = hasIndexedState
          ? nextState.index < currentIndex
            ? Math.max(1, currentIndex - nextState.index)
            : Math.min(-1, currentIndex - nextState.index)
          : -1;
        ignoringNextPopstateRef.current = true;
        window.history.go(revertDelta);
        setNavGuardError(null);
        setPendingNavIntent({
          section: nextState.section,
          target: nextState.target,
          historyDelta: -revertDelta,
        });
        return;
      }

      if (!hasIndexedState) {
        historyIndexRef.current = nextState.index;
        window.history.replaceState(
          nextState,
          '',
          formatLocationHash(nextState.section, nextState.target),
        );
      } else {
        historyIndexRef.current = Math.max(historyIndexRef.current, nextState.index);
      }

      currentHistoryStateRef.current = nextState;

      if (
        nextState.target &&
        resolveSectionForTarget(nextState.target) === nextState.section &&
        nextState.scrollY === 0
      ) {
        pendingScrollRestoreRef.current = null;
        configFocusNonceRef.current += 1;
        setConfigFocus({
          target: nextState.target,
          nonce: configFocusNonceRef.current,
        });
      } else {
        setConfigFocus(null);
        pendingScrollRestoreRef.current = {
          section: nextState.section,
          scrollY: nextState.scrollY,
        };
      }
      setSection(nextState.section);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const hasLoadedWorkspace = Boolean(status && config);
  useEffect(() => {
    if (!hasLoadedWorkspace) return;
    const pending = pendingScrollRestoreRef.current;
    if (!pending || pending.section !== section) return;
    pendingScrollRestoreRef.current = null;

    let rafInner = 0;
    const rafOuter = window.requestAnimationFrame(() => {
      rafInner = window.requestAnimationFrame(() => {
        window.scrollTo({ top: pending.scrollY, behavior: 'auto' });
      });
    });
    return () => {
      window.cancelAnimationFrame(rafOuter);
      if (rafInner) window.cancelAnimationFrame(rafInner);
    };
  }, [section, hasLoadedWorkspace]);

  useEffect(() => {
    if (!pendingNavIntent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !navGuardSaving) {
        setPendingNavIntent(null);
        setNavGuardError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingNavIntent, navGuardSaving]);

  const handleGuardSaveAndLeave = async () => {
    if (!pendingNavIntent) return;
    const currentLabel = navItems.find((n) => n.id === section)?.label ?? 'this page';
    setNavGuardSaving(true);
    setNavGuardError(null);
    const saved = await configPanelRef.current?.save();
    setNavGuardSaving(false);
    if (!saved) {
      setNavGuardError(
        `Fix the validation or save error shown in ${currentLabel} before leaving.`,
      );
      return;
    }
    const intent = pendingNavIntent;
    setPendingNavIntent(null);
    configDirtyRef.current = false;
    if (intent.historyDelta !== 0) {
      window.history.go(intent.historyDelta);
    } else {
      commitNavigation(intent.section, intent.target, {
        openFailedQueue: Boolean(intent.openFailedQueue),
      });
    }
  };

  const handleGuardDiscardAndLeave = () => {
    if (!pendingNavIntent || navGuardSaving) return;
    const intent = pendingNavIntent;
    configPanelRef.current?.discard();
    setPendingNavIntent(null);
    setNavGuardError(null);
    configDirtyRef.current = false;
    if (intent.historyDelta !== 0) {
      window.history.go(intent.historyDelta);
    } else {
      commitNavigation(intent.section, intent.target, {
        openFailedQueue: Boolean(intent.openFailedQueue),
      });
    }
  };

  const crtCssVars = computeCrtCssVariables(effectiveCrtSettings);
  const isUltraMotion = effectiveCrtSettings.uiMotion === 'ultra';
  const isHighOrUltraMotion =
    effectiveCrtSettings.uiMotion === 'high' || effectiveCrtSettings.uiMotion === 'ultra';
  const showScanlines =
    effectiveCrtSettings.enabled && (effectiveCrtSettings.scanlines > 0 || isUltraMotion);
  const showGrille =
    effectiveCrtSettings.enabled && (effectiveCrtSettings.apertureGrille > 0 || isUltraMotion);
  const showVignette =
    effectiveCrtSettings.enabled &&
    (effectiveCrtSettings.vignette > 0 || effectiveCrtSettings.gaussGlow > 0 || isUltraMotion);
  const showHumBar = effectiveCrtSettings.enabled && isHighOrUltraMotion;
  const showDegauss = effectiveCrtSettings.enabled && isUltraMotion;
  const isDryRunActive = status?.activeRun
    ? Boolean(status.activeRun.dryRun || status.activeRun.mode === 'dry_run')
    : dryRunEnabled;

  useEffect(() => {
    syncDocumentFavicon(effectiveCrtSettings.palette, isDryRunActive);
  }, [effectiveCrtSettings.palette, isDryRunActive]);

  return (
    <div
      data-crt-palette={effectiveCrtSettings.palette}
      data-crt-motion={effectiveCrtSettings.uiMotion}
      data-crt-sync-wave={isSyncSpeedWaveActive(effectiveCrtSettings) ? 'on' : 'off'}
      data-sync-running={status?.activeRun ? 'true' : 'false'}
      style={crtCssVars}
      className={`min-h-screen crt-canvas text-crt-text flex flex-col ${effectiveCrtSettings.enabled ? 'crt-fx-active' : ''}`}
    >
      {showGrille && <div aria-hidden="true" className="crt-layer-grille" />}
      {showScanlines && <div aria-hidden="true" className="crt-layer-scanlines" />}
      {showHumBar && (
        <div aria-hidden="true" className="crt-layer-humbar">
          <div className="crt-layer-humbar-band" />
        </div>
      )}
      {showVignette && <div aria-hidden="true" className="crt-layer-vignette" />}
      {showDegauss && <div aria-hidden="true" className="crt-layer-degauss" />}
      {appAuth === null ? (
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="text-xs font-mono text-crt-muted animate-pulse">
            Checking console session...
          </div>
        </main>
      ) : appAuth.enabled && !appAuth.authenticated ? (
        <AppAuthGate
          usernameRequired={appAuth.usernameRequired}
          onUnlocked={() =>
            setAppAuth((prev) =>
              prev ? { ...prev, authenticated: true } : { enabled: true, authenticated: true, usernameRequired: false },
            )
          }
        />
      ) : (
      <div
        className={`crt-easter-shell flex-1 flex flex-col ${
          askewActive ? 'crt-easter-askew' : ''
        } ${barrelRollActive ? 'crt-easter-barrel-roll' : ''} ${
          cartridgeBlowActive ? 'crt-easter-cartridge-blow' : ''
        } ${vsyncGlitchActive ? 'crt-easter-vsync-glitch' : ''}`}
      >
      {/* Sticky Top Header & Full Sync Confirmation Container */}
      <div className="sticky top-0 z-30">
        <header className="relative bg-crt-bg/95 backdrop-blur border-b border-crt-border px-4 lg:px-6 py-3 flex flex-wrap lg:flex-nowrap items-center justify-between gap-4">
          <div aria-hidden="true" className="crt-header-beam">
            <span />
          </div>
        {/* Zone 1: Native CSS Animated CRT Brand Banner */}
        <a
          href="#monitor"
          onClick={(e) => {
            e.preventDefault();
            const tap = recordHeaderTap(brandTapTimesRef.current, Date.now());
            brandTapTimesRef.current = tap.nextTimestamps;
            if (tap.triggered) {
              openArcadeCabinet(false);
              return;
            }
            requestSectionChange('monitor');
          }}
          aria-label="RetroGameTalk Sync"
          className="order-1 crt-brand-link inline-flex items-center shrink-0 min-h-10 sm:min-h-[52px] rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-crt-phosphor"
        >
          <BrandMark
            isSyncRunning={Boolean(status?.activeRun)}
            isDryRun={
              status?.activeRun
                ? Boolean(status.activeRun.dryRun || status.activeRun.mode === 'dry_run')
                : dryRunEnabled
            }
          />
        </a>

        {/* Zone 2: Center-Stage Recessed CRT Stereo Sound Deck */}
        <div className="order-3 lg:order-2 w-full lg:w-auto lg:flex-1 flex justify-center min-w-0">
          <HeaderSoundDeck
            controller={soundtrack}
            uiMotion={effectiveCrtSettings.uiMotion}
            onOpenRewards={() => handleOpenTrophyDrawer(undefined, 'rewards')}
          />
        </div>

        {/* Zone 3: Trophy Case Trigger + Sync Scope + Independent Dry Run Toggle + Reserved-Width Run/Stop Action */}
        <div className="order-2 lg:order-3 flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0 ml-auto lg:ml-0">
          {/* Compact Trophy Case Drawer Button */}
          <button
            type="button"
            onClick={() => handleOpenTrophyDrawer()}
            aria-label={
              achievementsSnapshot
                ? `Open Trophy Case (${achievementsSnapshot.summary.unlockedCount} of ${achievementsSnapshot.summary.totalCount} unlocked, Level ${operatorRank.current.level} ${operatorRank.current.title})`
                : 'Open Trophy Case'
            }
            title={
              achievementsSnapshot
                ? `Lv.${operatorRank.current.level} ${operatorRank.current.title} · ${achievementsSnapshot.summary.unlockedCount}/${achievementsSnapshot.summary.totalCount} trophies (${achievementsSnapshot.summary.earnedPoints.toLocaleString()} pts)`
                : 'Open Trophy Case'
            }
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[5px] border font-mono text-xs tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              (achievementsSnapshot?.summary.unseenCount ?? 0) > 0
                ? 'border-crt-phosphor/70 bg-crt-phosphor/10 text-crt-phosphor hover:bg-crt-phosphor/18'
                : 'border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text hover:border-crt-border-strong'
            } ${
              effectiveCrestStyle === 'platinum_aura'
                ? 'crt-crest-platinum'
                : effectiveCrestStyle === 'gold_trim'
                  ? 'crt-crest-gold'
                  : ''
            }`}
          >
            <Trophy
              className={`h-3.5 w-3.5 shrink-0 ${
                (achievementsSnapshot?.summary.unseenCount ?? 0) > 0 ||
                effectiveCrestStyle === 'platinum_aura'
                  ? 'text-crt-phosphor'
                  : 'text-crt-amber'
              }`}
            />
            <span>
              {achievementsSnapshot
                ? `${achievementsSnapshot.summary.unlockedCount}/${achievementsSnapshot.summary.totalCount}`
                : '—/65'}
            </span>
          </button>

          {/* 2-Way Sync Scope Selector */}
          <div
            role="group"
            aria-label="Sync scope"
            className="flex items-center gap-0.5 p-0.5 bg-crt-bg border border-crt-border rounded-[5px] shrink-0"
          >
            {(['incremental', 'full'] as const).map((scope) => {
              const label = scope === 'incremental' ? 'Incremental' : 'Full';
              const active = selectedScope === scope;
              return (
                <button
                  key={scope}
                  type="button"
                  disabled={Boolean(status?.activeRun) || !syncAllowed}
                  title={
                    !syncAllowed
                      ? 'Verify login in System Settings before running a sync'
                      : scope === 'incremental'
                        ? 'Mirror releases added or updated since the Incremental Cutoff'
                        : 'Refresh any stale/unindexed consoles and mirror every release matching your Sync Rules'
                  }
                  onClick={() => setSelectedScope(scope)}
                  className={`px-3 py-1 font-display text-xs font-medium tracking-[0.02em] rounded-[4px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-crt-elevated text-crt-phosphor border border-crt-border-strong'
                      : 'text-crt-muted hover:text-crt-text border border-transparent'
                  } disabled:opacity-45 disabled:cursor-not-allowed`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Independent Dry Run Simulation Toggle */}
          <button
            type="button"
            aria-pressed={dryRunEnabled}
            disabled={Boolean(status?.activeRun) || !syncAllowed}
            title={
              !syncAllowed
                ? 'Verify login in System Settings before running a sync'
                : dryRunEnabled
                  ? `Dry Run ON: ${selectedScope === 'full' ? 'Full Sync' : 'Incremental Sync'} will simulate discovery without downloading files or modifying catalog records`
                  : `Toggle Dry Run ON to preview what ${selectedScope === 'full' ? 'Full Sync' : 'Incremental Sync'} would download without writing to disk`
            }
            onClick={() => setDryRunEnabled((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 font-display text-xs font-medium tracking-[0.02em] rounded-[5px] border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              dryRunEnabled
                ? 'border-crt-amber/75 bg-crt-amber/12 text-crt-amber'
                : 'border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text hover:border-crt-border-strong'
            } disabled:opacity-45 disabled:cursor-not-allowed`}
          >
            <span
              aria-hidden="true"
              className={`h-3.5 w-3.5 rounded-[3px] border flex items-center justify-center transition-colors shrink-0 ${
                dryRunEnabled
                  ? 'border-crt-amber bg-crt-amber text-crt-bg'
                  : 'border-crt-border-strong bg-crt-surface'
              }`}
            >
              {dryRunEnabled && <Check className="h-2.5 w-2.5 stroke-[3]" />}
            </span>
            <FlaskConical
              className={`h-3.5 w-3.5 shrink-0 ${dryRunEnabled ? 'crt-dryrun-flask-active' : ''}`}
            />
            <span>Dry Run</span>
          </button>

          <div className="w-[208px] flex justify-end shrink-0">
            {status?.activeRun ? (
              <SyncCommandButton
                mode={stopRequested ? 'stopping' : 'stop'}
                disabled={actionPending || stopRequested}
                title={
                  stopRequested
                    ? 'Waiting for active transfer or scrape step to halt cleanly'
                    : 'Gracefully halt the active run after the current step completes'
                }
                onClick={() => void handleStopRun()}
                label={
                  stopRequested
                    ? 'Stopping...'
                    : status.activeRun.dryRun || status.activeRun.mode === 'dry_run'
                      ? 'Stop Dry Run'
                      : status.activeRun.triggerType === 'retry'
                        ? 'Stop Retry'
                        : status.activeRun.triggerType === 'download'
                          ? 'Stop Queue'
                          : status.activeRun.mode === 'full'
                            ? 'Stop Full Sync'
                            : 'Stop Incremental'
                }
              />
            ) : (
              <SyncCommandButton
                mode={
                  dryRunEnabled
                    ? 'dry_run'
                    : selectedScope === 'full'
                      ? 'full'
                      : 'incremental'
                }
                disabled={actionPending || !status || !syncAllowed}
                title={
                  !syncAllowed
                    ? 'Login required: test and verify credentials in System Settings before syncing'
                    : dryRunEnabled
                      ? `Simulate ${selectedScope === 'full' ? 'Full Sync' : 'Incremental Sync'} (0 bytes written to disk)`
                      : selectedScope === 'full'
                        ? 'Refresh any stale or unindexed consoles and mirror every release matching your Sync Rules'
                        : 'Mirror releases added or updated since the Incremental Cutoff'
                }
                onClick={() => void handleStartRun(selectedScope, dryRunEnabled)}
                label={
                  dryRunEnabled
                    ? selectedScope === 'full'
                      ? 'Dry Run Full'
                      : 'Dry Run Incremental'
                    : selectedScope === 'full'
                      ? 'Full Sync'
                      : 'Incremental Sync'
                }
              />
            )}
          </div>
        </div>
      </header>

      {/* Non-blocking Background Storage Device Installer Progress Dock */}
      <BulkInstallDock installer={bulkInstaller} />
      </div>

      {/* Main Workspace: Sidebar + Content Viewport */}
      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Left Rail Sidebar (240px on Desktop) */}
        <aside className="crt-sidebar-rail relative lg:z-20 lg:w-60 shrink-0 border-b lg:border-b-0 lg:border-r border-crt-border bg-crt-surface/70 p-4 flex flex-col justify-between gap-6">
          <div className="space-y-6">
            {/* Mobile & Desktop Section Switcher */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1.5">
              {navItems.map((item) => {
                const active = section === item.id;
                const showDirtyBadge =
                  active && isConfigSection(item.id) && configDirty.isDirty;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-nav-active={active ? 'true' : 'false'}
                    onClick={() => requestSectionChange(item.id)}
                    className={`crt-nav-btn flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-crt-elevated border-crt-border-strong text-crt-phosphor'
                        : 'bg-transparent border-transparent text-crt-muted hover:text-crt-text hover:bg-crt-bg'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <LivingNavIcon section={item.id} />
                      <span>{item.label}</span>
                    </span>
                    {showDirtyBadge && (
                      <span
                        title={`Unsaved changes: ${configDirty.changedSections.join(', ')}`}
                        className="text-[10px] font-mono text-crt-amber shrink-0"
                      >
                        Unsaved
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Persistent Recessed Storage Device Drive Bay */}
            <StorageDeviceSidebarDock
              installer={bulkInstaller}
              outdatedInstalledCount={status?.totals.outdatedInstalledItems ?? 0}
              outdatedLocalReadyCount={status?.totals.outdatedLocalReadyItems ?? 0}
              onPreviewDevicePaths={handlePreviewMountedDevicePaths}
              onOpenDevicesDrawer={() => setDevicesDrawerOpen(true)}
              onUpdateOutdatedOnDevice={() => void handleUpdateOutdatedOnDevice()}
              onViewOutdatedInCatalog={handleViewOutdatedInCatalog}
            />

            {/* Real Daemon & Storage Telemetry Readout */}
            {status && (
              <ServiceTelemetrySidebar
                status={status}
                config={config}
                runs={runs}
                sseConnected={sseConnected}
                onReclaimSpaceInCatalog={handleOpenReclaimSpaceInCatalog}
                onOpenFailedQueue={handleOpenFailedQueue}
                onOpenQueueManager={handleOpenQueueManager}
              />
            )}

            {/* Discovered Systems Breakdown */}
            {status && status.systems.length > 0 && (
              <MirroredSystemsSidebar
                systems={status.systems}
                totalBytesOnDisk={status.storage.totalBytesOnDisk}
                storageFolderConfig={bulkInstaller.effectiveStorageFolderConfig}
              />
            )}

            {/* Permanent CRT Display & Living UI Motion Controls */}
            <CrtDisplayControl
              settings={effectiveCrtSettings}
              earnedPoints={earnedPoints}
              onChange={handleCrtSettingsChange}
            />
          </div>

          {/* Optional App Auth Sign Out & Inconspicuous Build Footer */}
          <div className="space-y-2.5">
            {appAuth?.enabled && appAuth.authenticated && (
              <div className="border-t border-crt-border pt-3">
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => void handleSignOut()}
                  title="Lock console and clear active session cookie"
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-mono border border-crt-border hover:border-crt-crimson/60 text-crt-muted hover:text-crt-text hover:bg-crt-crimson/10 rounded transition-colors cursor-pointer disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{signingOut ? 'Locking...' : 'Sign Out'}</span>
                </button>
              </div>
            )}

            {status?.build && (
              <div className="hidden lg:block border-t border-crt-border pt-3">
                <BuildFooterMeta
                  build={status.build}
                  className="flex items-center justify-between gap-2 px-1 text-[11px] font-mono text-crt-muted/60 hover:text-crt-muted transition-colors"
                />
              </div>
            )}
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 p-5 lg:p-7 min-w-0">
          <AppErrorBanner
            error={errorBanner}
            status={status}
            logs={logs}
            sseConnected={sseConnected}
            onDismiss={() => setErrorBanner(null)}
            className="mb-5"
          />

          {!status || !config ? (
            <div className="space-y-4">
              <div className="h-28 border border-crt-border bg-crt-surface rounded-md animate-pulse" />
              <div className="h-24 border border-crt-border bg-crt-surface rounded-md animate-pulse" />
              <div className="h-64 border border-crt-border bg-crt-surface rounded-md animate-pulse" />
            </div>
          ) : (
            <>
              {section === 'monitor' && (
                <OverviewPanel
                  config={config}
                  status={status}
                  installer={bulkInstaller}
                  runs={runs}
                  logs={logs}
                  preflight={preflight}
                  logsClearedRevision={logsClearedRevision}
                  catalogRevision={catalogRevision}
                  activeRetryItemId={activeRetryItemId}
                  failedQueueFocusNonce={failedQueueFocusNonce}
                  uiMotion={effectiveCrtSettings.uiMotion}
                  syncSpeedWave={effectiveCrtSettings.syncSpeedWave}
                  crtPalette={effectiveCrtSettings.palette}
                  onSaveConfig={handleSaveConfigVoid}
                  onClearLogs={handleClearLogs}
                  onClearRuns={handleClearRuns}
                  onNavigateToOperations={navigateToConfigTarget}
                  onQueueRuleMatches={async () => {
                    await handleQueueDownload({
                      filters: {
                        syncRules: true,
                        downloaded: 'exclude',
                      },
                    });
                  }}
                  onPreviewRuleMatchesInCatalog={handleOpenRuleMatchesInCatalog}
                  onQueueDownload={(ids, opts) =>
                    handleQueueDownload({ ids, priority: opts?.priority })
                  }
                  onResumeDownloadQueue={handleResumeDownloadQueue}
                  onPauseQueueAutoResume={handlePauseQueueAutoResume}
                  onClearDownloadQueue={handleClearDownloadQueue}
                  onViewQueuedInCatalog={handleViewQueuedInCatalog}
                  onOpenQueueManager={handleOpenQueueManager}
                  onReclaimSpaceInCatalog={handleOpenReclaimSpaceInCatalog}
                  onRetryItem={handleRetryItem}
                  onRetryAllFailed={handleRetryAllFailed}
                  onStartCatalogIndex={handleStartCatalogIndex}
                  onStopCatalogIndex={handleStopCatalogIndex}
                  onRefreshStatus={loadInitialData}
                />
              )}
              {section === 'catalog' && (
                <CatalogPanel
                  config={config}
                  status={status}
                  installer={bulkInstaller}
                  catalogRevision={catalogRevision}
                  activeRetryItemId={activeRetryItemId}
                  filterPreset={catalogPresetIntent}
                  onOpenDevicesDrawer={() => setDevicesDrawerOpen(true)}
                  onOpenQueueManager={handleOpenQueueManager}
                  onRetryItem={handleRetryItem}
                  onQueueDownload={handleQueueDownload}
                  onResumeDownloadQueue={handleResumeDownloadQueue}
                  onPauseQueueAutoResume={handlePauseQueueAutoResume}
                  onClearDownloadQueue={handleClearDownloadQueue}
                  onStartCatalogIndex={handleStartCatalogIndex}
                  onStopCatalogIndex={handleStopCatalogIndex}
                  onStartRatingsSync={handleStartRatingsSync}
                  onStopRatingsSync={handleStopRatingsSync}
                  onRefreshStatus={loadInitialData}
                  onEasterEggEffect={handleEasterEggEffect}
                  onReportError={setErrorBanner}
                />
              )}
              {section === 'sync-rules' && (
                <SyncRulesPanel
                  ref={configPanelRef}
                  config={config}
                  status={status}
                  preflight={preflight}
                  focusRequest={configFocus}
                  onDirtyChange={setConfigDirty}
                  onSaveConfig={handleSaveConfig}
                  onStartCatalogIndex={handleStartCatalogIndex}
                  onStopCatalogIndex={handleStopCatalogIndex}
                  onPreviewRuleMatchesInCatalog={() => handleOpenRuleMatchesInCatalog(false)}
                  onOpenQueueManager={handleOpenQueueManager}
                  onNavigateToAuth={() => requestSectionChange('settings', 'auth')}
                />
              )}
              {section === 'device-export' && (
                <DeviceExportPanel
                  ref={configPanelRef}
                  config={config}
                  status={status}
                  installer={bulkInstaller}
                  focusRequest={configFocus}
                  onDirtyChange={setConfigDirty}
                  onOpenDevicesDrawer={() => setDevicesDrawerOpen(true)}
                  onSaveConfig={handleSaveConfigVoid}
                />
              )}
              {section === 'settings' && (
                <SystemSettingsPanel
                  ref={configPanelRef}
                  config={config}
                  status={status}
                  focusRequest={configFocus}
                  onDirtyChange={setConfigDirty}
                  onSaveConfig={handleSaveConfig}
                  onRefreshConfig={loadInitialData}
                />
              )}

              {status.build && (
                <BuildFooterMeta
                  build={status.build}
                  className="lg:hidden mt-8 pt-3 border-t border-crt-border/50 flex items-center justify-between gap-2 text-[11px] font-mono text-crt-muted/60"
                />
              )}
            </>
          )}
        </main>
      </div>
      </div>
      )}

      {/* Hidden Playable 4-in-1 CRT Multi-Cart Arcade Cabinet */}
      <CrtArcadeModal
        open={arcadeOpen}
        initialTarget={arcadeInitialTarget}
        konamiBonus={arcadeKonamiBonus}
        consoleLabels={(status?.systems ?? []).map((sys) => sys.systemName)}
        earnedPoints={earnedPoints}
        cabinetStyle={effectiveArcadeCabinetStyle}
        onSelectCabinetStyle={(style) =>
          handleUpdateRewardCosmetics({ arcadeCabinetStyle: style })
        }
        onClose={() => setArcadeOpen(false)}
      />

      {/* Searchable Storage Devices Fleet Slide-Over Drawer */}
      <DevicesFleetDrawer
        open={devicesDrawerOpen}
        installer={bulkInstaller}
        onBrowseDeviceInCatalog={(deviceId) => {
          setCatalogPresetIntent({
            installedFilter: 'only',
            deviceId,
            nonce: Date.now(),
          });
          requestSectionChange('catalog');
        }}
        onBrowseDeviceUpdatesInCatalog={(deviceId) => {
          handleViewOutdatedInCatalog(deviceId);
        }}
        onClose={() => setDevicesDrawerOpen(false)}
      />

      {/* Global Download Queue Manager Slide-Over Drawer (accessible from every screen) */}
      {status && (
        <DownloadQueueDrawer
          open={queueManagerOpen}
          status={status}
          catalogRevision={catalogRevision}
          hasNestedDetailOpen={Boolean(queueInspectItem)}
          onClose={() => setQueueManagerOpen(false)}
          onInspectItem={handleInspectQueueItem}
          onRefreshStatus={loadInitialData}
        />
      )}

      {/* Nested Game Detail Drawer for inspecting releases clicked inside the global Queue Manager */}
      {status && config && (() => {
        const inspectTransfers: ActiveTransferState[] = queueInspectItem
          ? (status.activeTransfers && status.activeTransfers.length > 0
              ? status.activeTransfers
              : status.activeTransfer
                ? [status.activeTransfer]
                : []
            ).filter((t) => t.itemId === queueInspectItem.id)
          : [];
        const mountedDeviceName =
          bulkInstaller.activeDeviceName || bulkInstaller.sdRootHandle?.name || null;
        const inspectInstallState = queueInspectItem
          ? resolveItemDeviceInstallState(
              queueInspectItem.id,
              bulkInstaller.job,
              bulkInstaller.metrics,
              mountedDeviceName,
            )
          : null;
        const inspectMetaMap = new Map<number, BulkInstallKnownItemMeta>();
        if (queueInspectItem) {
          inspectMetaMap.set(queueInspectItem.id, {
            title: queueInspectItem.title,
            systemName: queueInspectItem.systemName,
            previousInstalledFilename: queueInspectItem.installedFilename,
          });
        }
        const inspectSmartCtx = { syncIncludeTags: config.allowedReleaseTypes };
        const fsSupported = isFileSystemAccessSupported().supported;
        return (
          <GameDetailDrawer
            item={queueInspectItem}
            activeRun={Boolean(status.activeRun)}
            activeRunRecord={status.activeRun}
            activeTransfer={inspectTransfers[0] ?? null}
            activeTransfers={inspectTransfers}
            canSync={Boolean(status.auth.hasCompletedLogin)}
            retryingItem={activeRetryItemId === queueInspectItem?.id}
            mountedDeviceName={mountedDeviceName}
            mountedDeviceId={bulkInstaller.activeDeviceProfile?.id ?? null}
            isInstallingToDevice={Boolean(inspectInstallState?.isActive)}
            isAnotherDeviceInstallBusy={Boolean(
              bulkInstaller.isBusy &&
                !bulkInstaller.canAppendToQueue &&
                !inspectInstallState?.isActive,
            )}
            canQueueDeviceInstall={Boolean(
              bulkInstaller.canAppendToQueue && !inspectInstallState?.isActive,
            )}
            deviceInstallState={inspectInstallState}
            uninstallingFromDevice={Boolean(
              queueInspectItem && bulkInstaller.uninstallingItemIds.has(queueInspectItem.id),
            )}
            waitingQueueCount={status.totals.queuedItems}
            hasActiveDownloadQueue={
              status.totals.queuedItems > 0 ||
              status.activeRun?.triggerType === 'download' ||
              (status.activeTransfers?.length ?? 0) > 0 ||
              Boolean(status.activeTransfer)
            }
            onClose={handleCloseQueueInspectItem}
            onItemUpdated={(updated) => setQueueInspectItem(updated)}
            onRetryItem={handleRetryItem}
            onQueueDownload={(ids, opts) =>
              handleQueueDownload({ ids, priority: opts?.priority })
            }
            onExpressInstallToDevice={(id) => {
              if (bulkInstaller.isBusy && !bulkInstaller.canAppendToQueue) {
                if (bulkInstaller.job?.itemIds.includes(id)) {
                  bulkInstaller.openModal();
                }
                return;
              }
              if (bulkInstaller.sdRootHandle || fsSupported) {
                void bulkInstaller.startExpressInstall([id], inspectSmartCtx, inspectMetaMap);
              } else {
                void bulkInstaller.openReviewQueue([id], inspectSmartCtx, inspectMetaMap);
              }
            }}
            onUpgradeOnDevice={(id) => {
              if (bulkInstaller.isBusy && !bulkInstaller.canAppendToQueue) {
                if (bulkInstaller.job?.itemIds.includes(id)) {
                  bulkInstaller.openModal();
                }
                return;
              }
              if (bulkInstaller.sdRootHandle || fsSupported) {
                void bulkInstaller.upgradeOutdatedItems([id], inspectSmartCtx, inspectMetaMap);
              } else {
                void bulkInstaller.openReviewQueue([id], inspectSmartCtx, inspectMetaMap);
              }
            }}
            onExportToSdCard={(id) => {
              void bulkInstaller.openReviewQueue([id], inspectSmartCtx, inspectMetaMap);
            }}
            onUninstallFromDevice={async (targetItem) => {
              const res = await bulkInstaller.uninstallItemsFromMountedDevice([targetItem]);
              if (res.uninstalledCount > 0) {
                const updated = res.updatedItems.find((row) => row.id === targetItem.id);
                if (updated) {
                  setQueueInspectItem((current) =>
                    current?.id === targetItem.id ? updated : current,
                  );
                }
                await loadInitialData();
              }
              return res;
            }}
            onCancelDeviceInstall={bulkInstaller.cancelInstall}
            onDismissDeviceInstall={bulkInstaller.dismissJob}
            onViewDeviceInstallQueue={bulkInstaller.openModal}
            onEvictLocalFiles={handleEvictQueueInspectLocalFiles}
            onDeleteItem={handleDeleteQueueInspectItem}
          />
        );
      })()}

      {/* Identify / Link Unmarked Storage Device Modal */}
      <IdentifyDeviceModal installer={bulkInstaller} />

      {/* Console Achievements Trophy Case Slide-Over Drawer */}
      <TrophyCaseDrawer
        open={trophyDrawerOpen}
        initialTab={trophyDrawerInitialTab}
        snapshot={achievementsSnapshot}
        loading={achievementsLoading}
        focusedTrophyId={focusedTrophyId}
        quietMode={quietMode}
        crtSettings={effectiveCrtSettings}
        rewardCosmetics={rewardCosmetics}
        effectiveCrestStyle={effectiveCrestStyle}
        soundtrack={soundtrack}
        onSelectPalette={handleSelectRewardPalette}
        onApplyBvmPreset={handleApplyBvmPreset}
        onUpdateRewardCosmetics={handleUpdateRewardCosmetics}
        onToggleQuietMode={handleToggleQuietMode}
        onClose={() => {
          setTrophyDrawerOpen(false);
          setFocusedTrophyId(null);
        }}
      />

      {/* Console-Style Serialized Trophy Unlock Toast Stack */}
      <TrophyToastStack
        queue={trophyToastQueue}
        onConsumeCurrent={handleConsumeCurrentTrophyToast}
        onSelectTrophy={(trophyId) => handleOpenTrophyDrawer(trophyId)}
      />

      {/* Temporary V-SYNC Vertical Scanline Jitter Overlay */}
      {vsyncGlitchActive && (
        <div aria-hidden="true" className="crt-easter-vsync-overlay" />
      )}

      {/* Mellow Phosphor Easter Egg Toast */}
      <EphemeralFloatingToast
        message={easterToast}
        tone="phosphor"
        pointerEventsNone
        icon={<span className="h-2 w-2 rounded-full bg-crt-phosphor shrink-0" />}
        className="py-2"
      />

      {/* App-Wide Storage Device Installer Modal (can be closed & reopened while transfers run) */}
      {config && (
        <SdCardExportModal
          installer={bulkInstaller}
          config={config}
          onEditFolderMappings={() => {
            bulkInstaller.closeModal();
            requestSectionChange('device-export', 'storageMappings');
          }}
        />
      )}

      {/* Unsaved Configuration Changes Guard Modal */}
      {pendingNavIntent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unsaved-ops-title"
          onClick={() => {
            if (!navGuardSaving) {
              setPendingNavIntent(null);
              setNavGuardError(null);
            }
          }}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md border border-crt-border-strong bg-crt-surface rounded-md p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-crt-amber shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <h2
                  id="unsaved-ops-title"
                  className="font-display text-base font-semibold text-crt-text"
                >
                  Unsaved Configuration Changes
                </h2>
                <p className="text-xs text-crt-muted leading-relaxed">
                  You have unsaved edits in{' '}
                  <span className="font-mono text-crt-text">
                    {configDirty.changedSections.join(', ')}
                  </span>
                  . Save before switching to{' '}
                  <span className="text-crt-text font-medium">
                    {navItems.find((n) => n.id === pendingNavIntent.section)?.label ??
                      pendingNavIntent.section}
                  </span>
                  ?
                </p>
              </div>
            </div>

            {navGuardError && (
              <p className="text-xs font-mono text-crt-crimson border border-crt-crimson/40 bg-crt-crimson/10 rounded px-3 py-2">
                {navGuardError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={navGuardSaving}
                onClick={() => {
                  setPendingNavIntent(null);
                  setNavGuardError(null);
                }}
                className="px-3 py-1.5 text-xs font-medium border border-crt-border bg-crt-bg text-crt-muted hover:text-crt-text rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                disabled={navGuardSaving}
                onClick={handleGuardDiscardAndLeave}
                className="px-3 py-1.5 text-xs font-medium border border-crt-crimson/45 bg-crt-crimson/10 text-crt-crimson hover:bg-crt-crimson/20 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                Discard &amp; Leave
              </button>
              <button
                type="button"
                disabled={navGuardSaving}
                onClick={() => void handleGuardSaveAndLeave()}
                className="crt-cta-beam px-4 py-1.5 text-xs font-semibold text-crt-bg bg-crt-phosphor hover:brightness-110 rounded transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                {navGuardSaving ? 'Saving...' : 'Save & Leave'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
