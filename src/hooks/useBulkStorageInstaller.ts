import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { composeEffectiveStorageFolderConfig } from '../shared/deviceExportUi';
import {
  findItemInstallForDevice,
  generateUuidDeviceProfileId,
  mergeProfileFolderConfig,
  resolveSuggestedDeviceIdentity,
  shouldAutoMatchStoredHandleWithoutMarker,
  sortDeviceProfilesForFleet,
  type DeviceUninstallTargetRecord,
} from '../shared/deviceProfiles';
import { classifyReleaseTagToTypeKey } from '../shared/releaseTypeFilter';
import {
  disambiguateCollidingRomFilenames,
  sanitizeFat32Filename,
  type RomCollisionCandidate,
} from '../shared/romNaming';
import {
  selectSmartPrimaryTargetsForItem,
  type SmartInspectItemInput,
  type SmartRomFilterContext,
} from '../shared/smartRomPicker';
import {
  discoverStorageFolderMappings,
  type DeviceAutoConfigResult,
} from '../shared/storageAutoConfig';
import {
  isDiscTargetEligibleForChd,
  normalizeDiscExportConfig,
  replaceExtensionWithChd,
  resolveChdConversionMode,
} from '../shared/discExport';
import {
  planMultiDiscExportLayout,
  type MultiDiscInputEntry,
  type PlannedDiscEntry,
  type PlannedMultiDiscGroup,
} from '../shared/multiDiscPlaylist';
import {
  classifyStorageRomCategory,
  resolveTargetStorageFolder,
  type StorageFolderMappingConfig,
  type StorageRomCategoryKey,
} from '../shared/storageFolderMappings';
import type {
  ArchiveInspectResult,
  DeviceColorKey,
  DeviceIconKey,
  DeviceRomNamingOverrides,
  PlayableExportTarget,
  RepositoryItemRecord,
  RuntimeCapabilities,
  ScraperConfigPublic,
  StorageDeviceProfile,
} from '../types';
import { formatBytes } from '../utils/format';
import { readJsonSafely } from '../utils/http';
import { reportAchievementEvent } from '../utils/achievementsClient';
import { prepareAndWaitForChdJob } from '../utils/chdClient';
import {
  checkHandlePermission,
  findMatchingStoredDeviceHandle,
  listStoredDeviceHandles,
  removeStoredDeviceHandle,
  requestHandlePermission,
  saveStoredDeviceHandle,
  updateStoredDeviceHandleName,
  type StoredDeviceHandleRecord,
} from '../utils/deviceHandleStore';
import {
  findUpgradeCandidateOnCard,
  isAbortError,
  isFileSystemAccessSupported,
  pickSdCardRootDirectory,
  probeDeviceIdentityHintsFromSdCard,
  readDeviceMarkerFromSdCard,
  registerWrittenEntryInScan,
  resolveOrCreateSubdirectory,
  scanStorageDirectoryTree,
  scanTargetFolder,
  streamHttpPayloadToSdFile,
  unregisterEntryInScan,
  verifyDirectoryHandleAccessible,
  writeDeviceMarkerToSdCard,
  writeTextFileToSdCard,
  type SdDirectoryHandle,
  type SdScanFolderResult,
} from '../utils/sdCardFs';
import { executeDeviceUninstallBatch } from '../utils/deviceUninstall';

export interface PendingDeviceIdentification {
  handle: SdDirectoryHandle;
  volumeLabel: string;
  suggestedName: string;
  detectedHintLabel: string | null;
  detectedHintSource: string | null;
  isGenericFolderName: boolean;
  suggestedIconKey: DeviceIconKey;
  suggestedColorKey: DeviceColorKey;
  matchingVolumeProfiles: StorageDeviceProfile[];
  markerReadError: string | null;
}

export interface SdExportBatchItemResult extends SmartInspectItemInput {
  itemId: number;
  title: string;
  systemName: string;
  releaseTags: string[];
  languages: string[];
  regions: string[];
  inspections: ArchiveInspectResult[];
  error: string | null;
}

export type ExportRowWriteState =
  | 'pending'
  | 'inspecting'
  | 'writing'
  | 'written'
  | 'upgraded'
  | 'skipped'
  | 'canceled'
  | 'error';

export interface ExportQueueRow {
  rowKey: string;
  itemId: number;
  fileId: number;
  title: string;
  systemName: string;
  releaseTags: string[];
  sourceFilename: string;
  fileRole?: string;
  fileDisplayLabel?: string;
  targets: PlayableExportTarget[];
  selectedTargetIds: string[];
  recommendedTargetIds: string[];
  smartReasonsByTargetId: Record<string, string>;
  isMultiChoiceItem: boolean;
  isPlaceholder?: boolean;
  outputNamesByTargetId: Record<string, string>;
  replaceOlderByTargetId: Record<string, boolean>;
  overwriteExisting: boolean;
  previousInstalledFilename?: string | null;
  error: string | null;
  patchOnly: boolean;
  ignoredEntriesCount: number;
  writeState: ExportRowWriteState;
  writeDetail: string | null;
  bytesWritten: number;
}

export type BulkInstallPhase =
  | 'idle'
  | 'inspecting'
  | 'ready'
  | 'running'
  | 'canceling'
  | 'completed'
  | 'canceled'
  | 'error';

export type DeviceInstallStage =
  | 'scanning_device'
  | 'inspecting'
  | 'extracting'
  | 'converting_chd'
  | 'writing'
  | 'finalizing';

export interface ActiveDeviceInstallTransfer {
  itemId: number;
  rowKey: string;
  title: string;
  stage: DeviceInstallStage;
  filename: string | null;
  destinationFolder: string | null;
  bytesWritten: number;
  totalBytes: number | null;
  percent: number | null;
  bytesPerSec: number | null;
  fileIndex: number;
  totalFiles: number;
}

export interface BulkInstallJobState {
  jobId: number;
  mode: 'express' | 'review';
  phase: BulkInstallPhase;
  itemIds: number[];
  filterContext: SmartRomFilterContext;
  rows: ExportQueueRow[];
  currentTitle: string | null;
  activeTransfer: ActiveDeviceInstallTransfer | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface BulkInstallKnownItemMeta {
  title: string;
  systemName: string;
  previousInstalledFilename?: string | null;
}

export interface ExpressInstallOptions {
  overwriteExisting?: boolean;
}

export interface PendingExpressQueueEntry {
  itemId: number;
  overwriteExisting: boolean;
  filterContext: SmartRomFilterContext;
  meta?: BulkInstallKnownItemMeta;
}

export interface ExpressQueueAppendPlan {
  entriesToEnqueue: PendingExpressQueueEntry[];
  alreadyActiveItemIds: number[];
  nextJob: BulkInstallJobState;
}

export interface BulkInstallMetrics {
  totalItems: number;
  completedItems: number;
  writtenItems: number;
  upgradedItems: number;
  skippedItems: number;
  failedItems: number;
  canceledItems: number;
  totalBytesWritten: number;
  progressPercent: number;
}

/**
 * Compute live transfer progress for a device export row.
 * When every target in the row has a known final byte size (including actual compressed `.chd`
 * `outputBytes` once conversion finishes), tracks cumulative row progress. Otherwise (e.g., while
 * another target in a multi-target row is still awaiting `.chd` compression), tracks the active
 * file's exact byte size instead of showing an inaccurate uncompressed estimate.
 */
export function computeRowTransferProgress(params: {
  rowBytesCompleted: number;
  targetExpectedBytes: ReadonlyMap<string, number | null>;
  currentFileBytes: number;
  currentFileTotalBytes: number | null;
  overridePercent?: number | null;
}): {
  bytesWritten: number;
  totalBytes: number | null;
  percent: number | null;
} {
  let rowTotal: number | null = 0;
  for (const val of params.targetExpectedBytes.values()) {
    if (val === null || !Number.isFinite(val) || val < 0) {
      rowTotal = null;
      break;
    }
    rowTotal += val;
  }

  const cumulativeBytes = params.rowBytesCompleted + params.currentFileBytes;
  const hasCurrentFileTotal =
    params.currentFileTotalBytes !== null &&
    Number.isFinite(params.currentFileTotalBytes) &&
    params.currentFileTotalBytes > 0;

  const useRowTotal = rowTotal !== null && rowTotal > 0;
  const bytesWritten = useRowTotal ? cumulativeBytes : params.currentFileBytes;
  const totalBytes = useRowTotal
    ? rowTotal
    : hasCurrentFileTotal
      ? params.currentFileTotalBytes
      : null;

  const percent =
    params.overridePercent !== undefined
      ? params.overridePercent
      : totalBytes !== null && totalBytes > 0
        ? Math.min(100, Math.round((bytesWritten / totalBytes) * 100))
        : null;

  return { bytesWritten, totalBytes, percent };
}

export interface DeviceUninstallProgress {
  completed: number;
  total: number;
  filesRemoved: number;
  canceling?: boolean;
}

export interface DeviceUninstallResult {
  ok: boolean;
  canceled: boolean;
  totalRequested: number;
  uninstalledCount: number;
  filesRemovedCount: number;
  missingOnDiskCount: number;
  errors: string[];
  updatedItems: RepositoryItemRecord[];
  uninstalledIds: number[];
  checkedFolders?: string[];
}

interface UseBulkStorageInstallerOptions {
  config: ScraperConfigPublic | null;
  capabilities?: RuntimeCapabilities | null;
  debugLogging?: boolean;
  onItemsInstalled?: (updatedItems: RepositoryItemRecord[], deviceLabel: string) => void;
}

interface MultiDiscTargetAssignment {
  group: PlannedMultiDiscGroup;
  entry: PlannedDiscEntry;
  targetFolderRel: string;
}

interface MultiDiscBatchPlan {
  byEntryId: Map<string, MultiDiscTargetAssignment>;
  groupsByItemId: Map<number, Array<{ group: PlannedMultiDiscGroup; targetFolderRel: string }>>;
}

function buildMultiDiscBatchPlan(params: {
  rows: ExportQueueRow[];
  resolveFilterContext: (row: ExportQueueRow) => SmartRomFilterContext | null;
  storageCfg: StorageFolderMappingConfig;
  cfg: ScraperConfigPublic | null;
  activeProfile: StorageDeviceProfile | null;
  chdmanAvailable: boolean;
}): MultiDiscBatchPlan | null {
  const discCfg = normalizeDiscExportConfig(params.cfg?.discExportConfig);
  if (!discCfg.m3uPlaylistEnabled) return null;

  const sanitizeFat32 =
    params.activeProfile?.romNaming?.romSanitizeFat32 ?? params.cfg?.romSanitizeFat32 ?? true;
  const maxFilenameLen =
    params.activeProfile?.romNaming?.romMaxFilenameLen ?? params.cfg?.romMaxFilenameLen ?? 0;

  const entriesByFolder = new Map<
    string,
    Array<MultiDiscInputEntry<{ itemId: number; rowKey: string; targetId: string }>>
  >();

  for (const row of params.rows) {
    if (row.selectedTargetIds.length === 0) continue;
    const filterCtx = params.resolveFilterContext(row);
    for (const targetId of row.selectedTargetIds) {
      const target = row.targets.find((t) => t.id === targetId);
      if (!target) continue;
      const { folder: targetFolderRel } = resolveRowTargetCategoryAndFolder(
        row,
        target,
        params.storageCfg,
        filterCtx,
      );
      const willConvertToChd = isDiscTargetEligibleForChd(
        row.systemName,
        target,
        discCfg,
        params.chdmanAvailable,
      );
      const rawDesiredName = (row.outputNamesByTargetId[targetId] || target.suggestedFilename).trim();
      const desiredWithFinalExt = willConvertToChd
        ? replaceExtensionWithChd(rawDesiredName)
        : rawDesiredName;
      const baseName = sanitizeFat32
        ? sanitizeFat32Filename(
            desiredWithFinalExt,
            maxFilenameLen,
            target.kind !== 'disc_set' || willConvertToChd,
          )
        : desiredWithFinalExt;

      let outputFilename = baseName;
      let isDiscSetFolder = false;
      let discSetFolderName: string | undefined;

      if (target.kind === 'disc_set' && !willConvertToChd) {
        isDiscSetFolder = true;
        discSetFolderName = baseName.replace(/\.zip$/i, '');
        const primaryLeaf = target.primaryEntry.split('/').pop() || target.primaryEntry;
        outputFilename = sanitizeFat32
          ? sanitizeFat32Filename(primaryLeaf, maxFilenameLen)
          : primaryLeaf;
      }

      const list = entriesByFolder.get(targetFolderRel) || [];
      list.push({
        id: `${row.rowKey}::${targetId}`,
        gameKey: `item:${row.itemId}`,
        gameTitle: row.title,
        outputFilename,
        isDiscSetFolder,
        discSetFolderName,
        payload: { itemId: row.itemId, rowKey: row.rowKey, targetId },
      });
      entriesByFolder.set(targetFolderRel, list);
    }
  }

  const byEntryId = new Map<string, MultiDiscTargetAssignment>();
  const groupsByItemId = new Map<
    number,
    Array<{ group: PlannedMultiDiscGroup; targetFolderRel: string }>
  >();

  for (const [targetFolderRel, folderEntries] of entriesByFolder.entries()) {
    const plan = planMultiDiscExportLayout(folderEntries, {
      layout: discCfg.m3uLayout,
      sanitizeFat32,
      maxFilenameLen: maxFilenameLen > 0 ? maxFilenameLen : 120,
    });
    for (const group of plan.groups) {
      const itemIds = new Set<number>();
      for (const entry of group.entries) {
        byEntryId.set(entry.id, { group, entry, targetFolderRel });
        const payload = entry.payload as { itemId?: number } | undefined;
        if (payload?.itemId) itemIds.add(payload.itemId);
      }
      for (const itemId of itemIds) {
        const list = groupsByItemId.get(itemId) || [];
        list.push({ group, targetFolderRel });
        groupsByItemId.set(itemId, list);
      }
    }
  }

  if (byEntryId.size === 0) return null;
  return { byEntryId, groupsByItemId };
}

interface ActiveRunControl {
  jobId: number;
  pendingQueue: PendingExpressQueueEntry[];
  /** Item IDs currently waiting in pendingQueue or actively inspecting/writing. */
  inFlightItemIds: Set<number>;
  /** True once the worker is canceling or transitioning to a terminal state. */
  closing: boolean;
}

const EXPRESS_INSPECT_CHUNK_SIZE = 15;
const REVIEW_INSPECT_CHUNK_SIZE = 30;

export function buildExpressPlaceholderRow(
  itemId: number,
  options: {
    meta?: BulkInstallKnownItemMeta;
    fallbackTitle?: string;
    fallbackSystemName?: string;
    overwriteExisting: boolean;
    waitingForAutoConfig?: boolean;
  },
): ExportQueueRow {
  const {
    meta,
    fallbackTitle,
    fallbackSystemName,
    overwriteExisting,
    waitingForAutoConfig = false,
  } = options;
  return {
    rowKey: `${itemId}-placeholder`,
    itemId,
    fileId: 0,
    title: meta?.title || fallbackTitle || `Catalog Release #${itemId}`,
    systemName: meta?.systemName || fallbackSystemName || '',
    releaseTags: [],
    sourceFilename: 'Queued for inspection...',
    targets: [],
    selectedTargetIds: [],
    recommendedTargetIds: [],
    smartReasonsByTargetId: {},
    isMultiChoiceItem: false,
    isPlaceholder: true,
    outputNamesByTargetId: {},
    replaceOlderByTargetId: {},
    overwriteExisting,
    previousInstalledFilename: meta?.previousInstalledFilename ?? null,
    error: null,
    patchOnly: false,
    ignoredEntriesCount: 0,
    writeState: 'pending',
    writeDetail: waitingForAutoConfig ? 'Scanning device folders...' : 'Queued',
    bytesWritten: 0,
  };
}

function isRowActivelyInFlight(row: ExportQueueRow): boolean {
  if (row.writeState === 'inspecting' || row.writeState === 'writing') {
    return true;
  }
  if (row.writeState === 'pending') {
    return Boolean(row.isPlaceholder) || row.selectedTargetIds.length > 0;
  }
  return false;
}

/**
 * Pure helper that merges newly requested Express Install item IDs into an already-running
 * BulkInstallJobState:
 * - Deduplicates any items that are already queued, inspecting, or writing.
 * - Replaces finished/unselected rows for items the user explicitly re-queues so they get
 *   a fresh Queued placeholder and run again cleanly.
 * - Appends new placeholder rows and extends job.itemIds synchronously so the UI reflects
 *   "Queued" immediately with zero flicker.
 */
export function planExpressQueueAppend(
  job: BulkInstallJobState,
  rawItemIds: number[],
  filterContext: SmartRomFilterContext,
  knownMeta?: Map<number, BulkInstallKnownItemMeta>,
  options?: ExpressInstallOptions & { inFlightItemIds?: ReadonlySet<number> },
): ExpressQueueAppendPlan {
  const cleanIds = Array.from(
    new Set(rawItemIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)),
  );
  if (cleanIds.length === 0) {
    return { entriesToEnqueue: [], alreadyActiveItemIds: [], nextJob: job };
  }

  const overwriteExisting = Boolean(options?.overwriteExisting);
  const existingRowsByItem = new Map<number, ExportQueueRow[]>();
  for (const row of job.rows) {
    const list = existingRowsByItem.get(row.itemId);
    if (list) {
      list.push(row);
    } else {
      existingRowsByItem.set(row.itemId, [row]);
    }
  }

  const entriesToEnqueue: PendingExpressQueueEntry[] = [];
  const alreadyActiveItemIds: number[] = [];

  for (const itemId of cleanIds) {
    const existingRows = existingRowsByItem.get(itemId) || [];
    const activeInRows = existingRows.some(isRowActivelyInFlight);
    const activeInRef = Boolean(options?.inFlightItemIds?.has(itemId));
    if (activeInRows || activeInRef) {
      alreadyActiveItemIds.push(itemId);
      continue;
    }
    const existingFirst = existingRows[0];
    const meta = knownMeta?.get(itemId);
    entriesToEnqueue.push({
      itemId,
      overwriteExisting,
      filterContext,
      meta: meta ?? (existingFirst ? {
        title: existingFirst.title,
        systemName: existingFirst.systemName,
        previousInstalledFilename: existingFirst.previousInstalledFilename ?? null,
      } : undefined),
    });
  }

  if (entriesToEnqueue.length === 0) {
    return { entriesToEnqueue: [], alreadyActiveItemIds, nextJob: job };
  }

  const enqueueIdSet = new Set(entriesToEnqueue.map((e) => e.itemId));
  const preservedRows = job.rows.filter((r) => !enqueueIdSet.has(r.itemId));
  const appendedPlaceholders = entriesToEnqueue.map((entry) => {
    const existingFirst = existingRowsByItem.get(entry.itemId)?.[0];
    return buildExpressPlaceholderRow(entry.itemId, {
      meta: entry.meta,
      fallbackTitle: existingFirst?.title,
      fallbackSystemName: existingFirst?.systemName,
      overwriteExisting: entry.overwriteExisting,
    });
  });

  const existingItemIdSet = new Set(job.itemIds);
  const nextItemIds = [...job.itemIds];
  for (const entry of entriesToEnqueue) {
    if (!existingItemIdSet.has(entry.itemId)) {
      existingItemIdSet.add(entry.itemId);
      nextItemIds.push(entry.itemId);
    }
  }

  return {
    entriesToEnqueue,
    alreadyActiveItemIds,
    nextJob: {
      ...job,
      itemIds: nextItemIds,
      rows: [...preservedRows, ...appendedPlaceholders],
    },
  };
}

function extractPreferredTypeKeys(filterContext?: SmartRomFilterContext | null): string[] {
  if (!filterContext) return [];
  const keys = new Set<string>();
  for (const tag of filterContext.tags || []) {
    keys.add(classifyReleaseTagToTypeKey(tag));
  }
  if (filterContext.languages && filterContext.languages.length > 0) {
    keys.add('translation:other');
  }
  for (const allowed of filterContext.syncIncludeTags || []) {
    keys.add(classifyReleaseTagToTypeKey(allowed));
  }
  return Array.from(keys);
}

export function resolveRowTargetCategoryAndFolder(
  row: Pick<
    ExportQueueRow,
    'systemName' | 'releaseTags' | 'fileRole' | 'fileDisplayLabel'
  >,
  target: Pick<PlayableExportTarget, 'roleBadge' | 'displayName'> | null,
  storageConfig?: StorageFolderMappingConfig | null,
  filterContext?: SmartRomFilterContext | null,
): { category: StorageRomCategoryKey; folder: string } {
  const category = classifyStorageRomCategory({
    systemName: row.systemName,
    releaseTags: row.releaseTags,
    fileRole: row.fileRole,
    fileDisplayLabel: row.fileDisplayLabel,
    targetRoleBadge: target?.roleBadge ?? null,
    targetDisplayName: target?.displayName ?? null,
    preferredFilterTypeKeys: extractPreferredTypeKeys(filterContext),
  });
  const folder = row.systemName
    ? resolveTargetStorageFolder(row.systemName, category, storageConfig)
    : 'ROMS';
  return { category, folder };
}

function buildRowsFromInspectedItem(
  entry: SdExportBatchItemResult,
  mode: 'express' | 'review',
  filterContext: SmartRomFilterContext,
  options?: {
    overwriteExisting?: boolean;
    previousInstalledFilename?: string | null;
  },
): ExportQueueRow[] {
  const overwriteExisting = Boolean(options?.overwriteExisting);
  const previousInstalledFilename = options?.previousInstalledFilename ?? null;

  if (entry.inspections.length === 0) {
    return [
      {
        rowKey: `${entry.itemId}-empty`,
        itemId: entry.itemId,
        fileId: 0,
        title: entry.title,
        systemName: entry.systemName,
        releaseTags: entry.releaseTags || [],
        sourceFilename: '—',
        targets: [],
        selectedTargetIds: [],
        recommendedTargetIds: [],
        smartReasonsByTargetId: {},
        isMultiChoiceItem: false,
        outputNamesByTargetId: {},
        replaceOlderByTargetId: {},
        overwriteExisting,
        previousInstalledFilename,
        error: entry.error || 'No downloadable archive found',
        patchOnly: false,
        ignoredEntriesCount: 0,
        writeState: 'error',
        writeDetail: entry.error || 'Unavailable',
        bytesWritten: 0,
      },
    ];
  }

  const totalPlayableTargets = entry.inspections.reduce(
    (sum, insp) => sum + insp.playableTargets.filter((t) => t.kind !== 'patch_only').length,
    0,
  );

  const smartPick = selectSmartPrimaryTargetsForItem(entry, filterContext);
  const totalRecommendedCount = Object.values(smartPick.selectedByFileId).reduce(
    (sum, ids) => sum + ids.length,
    0,
  );

  // An item requires variant choice in Review mode when it has >1 playable files AND
  // Smart Primary didn't determine that ALL of them belong together as a single multi-disc set.
  const hasCompetingVariants =
    totalPlayableTargets > 1 && totalRecommendedCount < totalPlayableTargets;

  // Disambiguate any colliding suggested filenames across sibling archives of the same release
  const disambiguatedByTargetKey = new Map<string, string>();
  if (entry.inspections.length > 1) {
    const keys: string[] = [];
    const candidates: RomCollisionCandidate[] = [];
    for (const insp of entry.inspections) {
      for (const t of insp.playableTargets) {
        if (t.kind === 'patch_only') continue;
        keys.push(`${insp.fileId}:${t.id}`);
        candidates.push({
          suggestedFilename: t.suggestedFilename,
          extension: t.kind === 'rom' ? t.extension : '',
          omitExtension: t.kind !== 'rom',
          innerPath: t.primaryEntry || t.displayName,
          archiveFilename: insp.sourceFilename,
          displayLabel: insp.fileDisplayLabel || null,
        });
      }
    }
    if (candidates.length > 1) {
      const resolved = disambiguateCollidingRomFilenames(
        candidates,
        {
          romSanitizeFat32: true,
          romMaxFilenameLen: 0,
        },
        { allowNumericFallback: false },
      );
      for (let i = 0; i < keys.length; i += 1) {
        disambiguatedByTargetKey.set(keys[i], resolved[i]);
      }
    }
  }

  const builtRows: ExportQueueRow[] = [];

  for (const insp of entry.inspections) {
    const namesMap: Record<string, string> = {};
    const replaceMap: Record<string, boolean> = {};
    const reasonsMap: Record<string, string> = {};
    for (const t of insp.playableTargets) {
      const key = `${insp.fileId}:${t.id}`;
      namesMap[t.id] = disambiguatedByTargetKey.get(key) ?? t.suggestedFilename;
      replaceMap[t.id] = true;
      const reason = smartPick.reasonByTargetKey[key];
      if (reason) {
        reasonsMap[t.id] = reason;
      }
    }

    const recommendedForFile = smartPick.selectedByFileId[insp.fileId] || [];

    // In Express mode, if this release has multiple archive files and Smart Primary chose
    // a newer/matching sibling archive file, omit redundant older archive files so queue stays 1:1.
    if (
      mode === 'express' &&
      entry.inspections.length > 1 &&
      totalRecommendedCount > 0 &&
      recommendedForFile.length === 0
    ) {
      continue;
    }

    let initialSelected: string[] = [];
    if (recommendedForFile.length > 0) {
      initialSelected = [...recommendedForFile];
    } else if (totalRecommendedCount === 0 && insp.playableTargets.length > 0) {
      // Fallback when Smart Primary had no explicit pick: select the first playable target on the first playable archive
      const alreadyFallbackPicked = builtRows.some((r) => r.selectedTargetIds.length > 0);
      if (!alreadyFallbackPicked) {
        initialSelected = [insp.playableTargets[0].id];
      }
    }

    builtRows.push({
      rowKey: `${entry.itemId}-${insp.fileId}`,
      itemId: entry.itemId,
      fileId: insp.fileId,
      title: entry.title,
      systemName: entry.systemName,
      releaseTags: entry.releaseTags || [],
      sourceFilename: insp.sourceFilename,
      fileRole: insp.fileRole,
      fileDisplayLabel: insp.fileDisplayLabel,
      targets: insp.playableTargets,
      selectedTargetIds: initialSelected,
      recommendedTargetIds: recommendedForFile,
      smartReasonsByTargetId: reasonsMap,
      isMultiChoiceItem: hasCompetingVariants && insp.playableTargets.length > 0,
      outputNamesByTargetId: namesMap,
      replaceOlderByTargetId: replaceMap,
      overwriteExisting,
      previousInstalledFilename,
      error:
        insp.playableTargets.length === 0
          ? insp.patchOnly
            ? 'Patch-only archive (no ROM payload)'
            : 'No playable ROM found'
          : null,
      patchOnly: insp.patchOnly,
      ignoredEntriesCount: insp.ignoredEntriesCount,
      writeState: insp.playableTargets.length === 0 ? 'skipped' : 'pending',
      writeDetail:
        insp.playableTargets.length === 0
          ? insp.patchOnly
            ? 'Patch-only archive'
            : 'No playable ROM found'
          : null,
      bytesWritten: 0,
    });
  }

  // Apply numeric (2)/(3) fallback ONLY when multiple *simultaneously selected* targets still
  // collide on the exact same output filename (never penalize a single selected archive for
  // unselected siblings).
  const selectedRefs: Array<{
    row: ExportQueueRow;
    targetId: string;
    candidate: RomCollisionCandidate;
  }> = [];
  for (const row of builtRows) {
    for (const targetId of row.selectedTargetIds) {
      const t = row.targets.find((item) => item.id === targetId);
      if (!t || t.kind === 'patch_only') continue;
      selectedRefs.push({
        row,
        targetId,
        candidate: {
          suggestedFilename: row.outputNamesByTargetId[targetId] || t.suggestedFilename,
          extension: t.kind === 'rom' ? t.extension : '',
          omitExtension: t.kind !== 'rom',
          innerPath: t.primaryEntry || t.displayName,
          archiveFilename: row.sourceFilename,
          displayLabel: row.fileDisplayLabel || null,
        },
      });
    }
  }
  if (selectedRefs.length > 1) {
    const resolvedSelected = disambiguateCollidingRomFilenames(
      selectedRefs.map((ref) => ref.candidate),
      {
        romSanitizeFat32: true,
        romMaxFilenameLen: 0,
      },
      { allowNumericFallback: true },
    );
    for (let i = 0; i < selectedRefs.length; i += 1) {
      selectedRefs[i].row.outputNamesByTargetId[selectedRefs[i].targetId] = resolvedSelected[i];
    }
  }

  return builtRows;
}

export function useBulkStorageInstaller({
  config,
  capabilities = null,
  debugLogging = false,
  onItemsInstalled,
}: UseBulkStorageInstallerOptions) {
  const [sdRootHandle, setSdRootHandle] = useState<SdDirectoryHandle | null>(null);
  const [mountError, setMountError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [job, setJob] = useState<BulkInstallJobState | null>(null);
  const [folderScans, setFolderScans] = useState<Record<string, SdScanFolderResult>>({});
  const [scanningCard, setScanningCard] = useState(false);

  // Multi-device profiles & IndexedDB handle persistence
  const [deviceProfiles, setDeviceProfiles] = useState<StorageDeviceProfile[]>([]);
  const [activeDeviceProfile, setActiveDeviceProfile] = useState<StorageDeviceProfile | null>(null);
  const [rememberedHandles, setRememberedHandles] = useState<StoredDeviceHandleRecord[]>([]);
  const [reconnectingDeviceId, setReconnectingDeviceId] = useState<string | null>(null);
  const [uninstallingItemIds, setUninstallingItemIds] = useState<Set<number>>(() => new Set());
  const [uninstallProgress, setUninstallProgress] = useState<DeviceUninstallProgress | null>(null);
  const uninstallAbortRef = useRef<AbortController | null>(null);
  const [pendingDeviceIdentification, setPendingDeviceIdentification] =
    useState<PendingDeviceIdentification | null>(null);
  const [identifyingDeviceBusy, setIdentifyingDeviceBusy] = useState(false);
  const [markerWriteNotice, setMarkerWriteNotice] = useState<string | null>(null);
  const pendingMountResolverRef = useRef<((handle: SdDirectoryHandle | null) => void) | null>(null);
  const deviceProfilesRef = useRef<StorageDeviceProfile[]>(deviceProfiles);
  deviceProfilesRef.current = deviceProfiles;
  const rememberedHandlesRef = useRef<StoredDeviceHandleRecord[]>(rememberedHandles);
  rememberedHandlesRef.current = rememberedHandles;

  // Automatic per-mounted-device Auto-Configure state (session-scoped; clears on eject/switch)
  const [autoConfigPhase, setAutoConfigPhase] = useState<'idle' | 'scanning' | 'ready' | 'error'>(
    'idle',
  );
  const [autoConfigProgress, setAutoConfigProgress] = useState<{
    directoriesScanned: number;
    currentPath: string;
  }>({ directoriesScanned: 0, currentPath: '' });
  const [autoConfigResult, setAutoConfigResult] = useState<DeviceAutoConfigResult | null>(null);
  const [autoConfigError, setAutoConfigError] = useState<string | null>(null);
  const [autoConfigChosenPaths, setAutoConfigChosenPaths] = useState<Record<string, string>>({});
  const [autoConfigIncludeSubfolders, setAutoConfigIncludeSubfolders] = useState<boolean>(true);

  const effectiveStorageFolderConfig = useMemo(() => {
    const autoComposed = composeEffectiveStorageFolderConfig(
      config?.storageFolderConfig,
      autoConfigResult,
      {
        chosenPathBySlug: autoConfigChosenPaths,
        includeTypeSubfolders: autoConfigIncludeSubfolders,
      },
    );
    return activeDeviceProfile?.folderConfig
      ? mergeProfileFolderConfig(autoComposed, activeDeviceProfile.folderConfig)
      : autoComposed;
  }, [
    config?.storageFolderConfig,
    autoConfigResult,
    autoConfigChosenPaths,
    autoConfigIncludeSubfolders,
    activeDeviceProfile?.folderConfig,
  ]);

  const activeDeviceName = activeDeviceProfile?.name || sdRootHandle?.name || null;
  const lastRememberedHandle = rememberedHandles[0] || null;

  const configRef = useRef(config);
  configRef.current = config;
  const capabilitiesRef = useRef(capabilities);
  capabilitiesRef.current = capabilities;
  const effectiveStorageFolderConfigRef = useRef(effectiveStorageFolderConfig);
  effectiveStorageFolderConfigRef.current = effectiveStorageFolderConfig;
  const activeDeviceProfileRef = useRef(activeDeviceProfile);
  activeDeviceProfileRef.current = activeDeviceProfile;
  const debugLoggingRef = useRef(debugLogging);
  debugLoggingRef.current = debugLogging;
  const sdRootHandleRef = useRef(sdRootHandle);
  sdRootHandleRef.current = sdRootHandle;
  const onItemsInstalledRef = useRef(onItemsInstalled);
  onItemsInstalledRef.current = onItemsInstalled;
  const installedListenersRef = useRef<
    Set<(updatedItems: RepositoryItemRecord[], deviceLabel: string) => void>
  >(new Set());
  const jobRef = useRef(job);
  jobRef.current = job;

  const subscribeItemsInstalled = useCallback(
    (listener: (updatedItems: RepositoryItemRecord[], deviceLabel: string) => void) => {
      installedListenersRef.current.add(listener);
      return () => {
        installedListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const jobSeqRef = useRef(0);
  const mountSeqRef = useRef(0);
  const profilesFetchSeqRef = useRef(0);
  const rememberedHandlesSeqRef = useRef(0);
  const livenessProbeInFlightRef = useRef(false);
  const lastLivenessCheckAtRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRunRef = useRef<ActiveRunControl | null>(null);
  const autoConfigAbortRef = useRef<AbortController | null>(null);
  const autoConfigPromiseRef = useRef<Promise<DeviceAutoConfigResult | null> | null>(null);

  useEffect(() => {
    return () => {
      autoConfigAbortRef.current?.abort();
      autoConfigAbortRef.current = null;
    };
  }, []);

  const emitSdDebug = useCallback(
    (message: string, detail?: string, alsoPostToServer = false) => {
      if (!debugLoggingRef.current) return;
      console.debug('[RGT:SD-INSTALL]', message, detail ?? '');
      if (alsoPostToServer) {
        void fetch('/api/logs/debug', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: 'SD-INSTALL', message, detail: detail ?? null }),
        }).catch(() => undefined);
      }
    },
    [],
  );

  const isBusy =
    job?.phase === 'inspecting' || job?.phase === 'running' || job?.phase === 'canceling';
  const canAppendToQueue = Boolean(sdRootHandle && job?.phase === 'running');

  const clearAutoConfigState = useCallback(() => {
    autoConfigAbortRef.current?.abort();
    autoConfigAbortRef.current = null;
    autoConfigPromiseRef.current = null;
    setAutoConfigPhase('idle');
    setAutoConfigProgress({ directoriesScanned: 0, currentPath: '' });
    setAutoConfigResult(null);
    setAutoConfigError(null);
    setAutoConfigChosenPaths({});
    setAutoConfigIncludeSubfolders(true);
  }, []);

  const runDeviceAutoConfigure = useCallback(
    (
      rootHandle: SdDirectoryHandle,
      expectedMountSeq?: number,
    ): Promise<DeviceAutoConfigResult | null> => {
      autoConfigAbortRef.current?.abort();
      const abortController = new AbortController();
      autoConfigAbortRef.current = abortController;

      setAutoConfigError(null);
      setAutoConfigResult(null);
      setAutoConfigChosenPaths({});
      setAutoConfigIncludeSubfolders(true);
      setAutoConfigProgress({ directoriesScanned: 0, currentPath: rootHandle.name || '' });
      setAutoConfigPhase('scanning');

      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const scanPromise = (async (): Promise<DeviceAutoConfigResult | null> => {
        try {
          const nodes = await scanStorageDirectoryTree(rootHandle, {
            signal: abortController.signal,
            onProgress: (prog) => {
              if (!abortController.signal.aborted && autoConfigAbortRef.current === abortController) {
                setAutoConfigProgress(prog);
              }
            },
          });
          if (
            abortController.signal.aborted ||
            (expectedMountSeq !== undefined && expectedMountSeq !== mountSeqRef.current)
          ) {
            return null;
          }

          const durationMs = Math.max(
            1,
            Math.round(
              (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt,
            ),
          );
          const cfg = configRef.current;
          const configuredFilterSlugs = (cfg?.systemFilter || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          const preferredSlugs = [
            ...(cfg?.discoveredSystems || []),
            ...configuredFilterSlugs,
            ...Object.keys(cfg?.storageFolderConfig?.systemFolders || {}),
            ...Object.keys(cfg?.storageFolderConfig?.systemTypeOverrides || {}),
          ];
          const result = discoverStorageFolderMappings(nodes, {
            rootLabel: rootHandle.name || 'Storage Device',
            preferredSlugs,
            durationMs,
          });
          if (
            abortController.signal.aborted ||
            (expectedMountSeq !== undefined && expectedMountSeq !== mountSeqRef.current)
          ) {
            return null;
          }

          const initialChosen: Record<string, string> = {};
          for (const match of result.matches) {
            initialChosen[match.canonicalSlug] = match.recommendedPath;
          }

          effectiveStorageFolderConfigRef.current = composeEffectiveStorageFolderConfig(
            cfg?.storageFolderConfig,
            result,
            {
              chosenPathBySlug: initialChosen,
              includeTypeSubfolders: true,
            },
          );
          setAutoConfigChosenPaths(initialChosen);
          setAutoConfigResult(result);
          setAutoConfigPhase('ready');
          emitSdDebug(
            `Auto-configured "${rootHandle.name}": ${result.detectedLayoutLabel} (${result.matches.length} consoles in ${durationMs}ms)`,
          );
          return result;
        } catch (err) {
          if (isAbortError(err) || abortController.signal.aborted) {
            // Only reset phase if no newer scan replaced this aborted scan
            if (autoConfigAbortRef.current === abortController) {
              setAutoConfigPhase('idle');
            }
            return null;
          }
          if (expectedMountSeq !== undefined && expectedMountSeq !== mountSeqRef.current) {
            return null;
          }
          // If the root handle became unreachable (unplugged/stale), detach cleanly instead of leaving a dead device Mounted
          const errName = (err as { name?: string } | null)?.name || '';
          if (
            sdRootHandleRef.current === rootHandle &&
            (errName === 'NotFoundError' ||
              errName === 'NotAllowedError' ||
              errName === 'InvalidStateError' ||
              errName === 'SecurityError')
          ) {
            const probe = await verifyDirectoryHandleAccessible(rootHandle);
            if (
              !probe.accessible &&
              sdRootHandleRef.current === rootHandle &&
              (expectedMountSeq === undefined || expectedMountSeq === mountSeqRef.current)
            ) {
              const staleLabel = activeDeviceProfileRef.current?.name || rootHandle.name || 'Storage Device';
              mountSeqRef.current += 1;
              sdRootHandleRef.current = null;
              setSdRootHandle(null);
              activeDeviceProfileRef.current = null;
              setActiveDeviceProfile(null);
              setFolderScans({});
              setMarkerWriteNotice(null);
              clearAutoConfigState();
              effectiveStorageFolderConfigRef.current = composeEffectiveStorageFolderConfig(
                configRef.current?.storageFolderConfig,
                null,
              );
              setMountError(`"${staleLabel}" is no longer accessible and was disconnected.`);
              emitSdDebug(`Auto-disconnected stale storage device "${staleLabel}" during scan`, probe.error, true);
              return null;
            }
          }
          const msg = err instanceof Error ? err.message : String(err);
          emitSdDebug('Automatic device auto-configure failed', msg, true);
          setAutoConfigError(msg || 'Failed auto-configuring the mounted storage device.');
          setAutoConfigPhase('error');
          return null;
        } finally {
          if (autoConfigAbortRef.current === abortController) {
            autoConfigAbortRef.current = null;
            autoConfigPromiseRef.current = null;
          }
        }
      })();

      autoConfigPromiseRef.current = scanPromise;
      return scanPromise;
    },
    [clearAutoConfigState, emitSdDebug],
  );

  const refreshDeviceProfiles = useCallback(async (): Promise<StorageDeviceProfile[]> => {
    const fetchSeq = ++profilesFetchSeqRef.current;
    try {
      const res = await fetch('/api/devices');
      const parsed = await readJsonSafely<{ devices?: StorageDeviceProfile[] }>(res);
      if (parsed.ok && Array.isArray(parsed.data?.devices)) {
        const list = parsed.data.devices;
        // Ignore stale GET responses superseded by a newer mutation or fetch
        if (fetchSeq !== profilesFetchSeqRef.current) {
          return deviceProfilesRef.current;
        }
        const currentActive = activeDeviceProfileRef.current;
        const sorted = sortDeviceProfilesForFleet(list, currentActive?.id ?? null);
        deviceProfilesRef.current = sorted;
        setDeviceProfiles(sorted);
        if (currentActive) {
          const updatedActive = sorted.find((d) => d.id === currentActive.id) || null;
          if (updatedActive) {
            activeDeviceProfileRef.current = updatedActive;
            setActiveDeviceProfile(updatedActive);
          }
        }
        return sorted;
      }
    } catch {
      // Non-fatal
    }
    return deviceProfilesRef.current;
  }, []);

  const refreshRememberedHandles = useCallback(async (): Promise<StoredDeviceHandleRecord[]> => {
    const seq = ++rememberedHandlesSeqRef.current;
    const handles = await listStoredDeviceHandles();
    if (seq !== rememberedHandlesSeqRef.current) {
      return rememberedHandlesRef.current;
    }
    rememberedHandlesRef.current = handles;
    setRememberedHandles(handles);
    return handles;
  }, []);

  const resolveOrRegisterDeviceProfile = useCallback(
    async (
      handle: SdDirectoryHandle,
      options?: {
        preferredDeviceId?: string | null;
        name?: string | null;
        createNew?: boolean;
        iconKey?: DeviceIconKey;
        colorKey?: DeviceColorKey;
        isPinned?: boolean;
        ensureMarker?: boolean;
        existingMarkerVerifiedAt?: string | null;
        expectedMountSeq?: number;
      },
    ): Promise<{ profile: StorageDeviceProfile | null; error?: string }> => {
      const isCurrentMount = () =>
        options?.expectedMountSeq === undefined || options.expectedMountSeq === mountSeqRef.current;
      try {
        let markerVerifiedAt: string | null | undefined = options?.existingMarkerVerifiedAt;
        const volumeLabel = handle.name || 'Storage Device';
        const targetIdForPreStamp =
          options?.preferredDeviceId || (options?.createNew ? generateUuidDeviceProfileId() : null);

        // Attempt to stamp `.rgt-device.json` when we already know the target ID
        if (options?.ensureMarker && targetIdForPreStamp) {
          const existingProfile = deviceProfilesRef.current.find((p) => p.id === targetIdForPreStamp);
          const stampRes = await writeDeviceMarkerToSdCard(handle, {
            deviceId: targetIdForPreStamp,
            name: options.name || existingProfile?.name || volumeLabel,
            createdAt: existingProfile?.createdAt || null,
          });
          if (!isCurrentMount()) return { profile: null };
          if (stampRes.ok) {
            markerVerifiedAt = stampRes.updatedAt;
            setMarkerWriteNotice(null);
            emitSdDebug(`Stamped .rgt-device.json (${targetIdForPreStamp}) onto "${volumeLabel}"`);
          } else {
            emitSdDebug(
              `Could not write .rgt-device.json on "${volumeLabel}"`,
              stampRes.error,
              true,
            );
            setMarkerWriteNotice(
              stampRes.readOnly
                ? `"${options.name || existingProfile?.name || volumeLabel}" appears read-only — device ID linked locally in this browser.`
                : `Could not stamp .rgt-device.json on "${volumeLabel}" — device ID linked locally in this browser.`,
            );
          }
        }

        const res = await fetch('/api/devices', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'rgt-sync',
          },
          body: JSON.stringify({
            id: targetIdForPreStamp || undefined,
            volumeLabel,
            name: options?.name || undefined,
            createNew: options?.createNew || undefined,
            iconKey: options?.iconKey || undefined,
            colorKey: options?.colorKey || undefined,
            isPinned: options?.isPinned,
            markerVerifiedAt: markerVerifiedAt !== undefined ? markerVerifiedAt : undefined,
          }),
        });
        const parsed = await readJsonSafely<{ device?: StorageDeviceProfile; error?: string }>(res);
        if (!parsed.ok || !parsed.data?.device) {
          const errMsg =
            parsed.errorMessage || `Failed to save storage device profile (HTTP ${res.status}).`;
          emitSdDebug(`Failed registering storage device "${volumeLabel}"`, errMsg, true);
          return { profile: null, error: errMsg };
        }

        let profile = parsed.data.device;

        // If we didn't have an ID prior to POST (legacy path), stamp now and record markerVerifiedAt
        if (options?.ensureMarker && !targetIdForPreStamp && isCurrentMount()) {
          const stampRes = await writeDeviceMarkerToSdCard(handle, {
            deviceId: profile.id,
            name: profile.name,
            createdAt: profile.createdAt,
          });
          if (stampRes.ok && stampRes.updatedAt) {
            if (isCurrentMount()) setMarkerWriteNotice(null);
            const patchRes = await fetch(`/api/devices/${encodeURIComponent(profile.id)}`, {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'rgt-sync',
              },
              body: JSON.stringify({ markerVerifiedAt: stampRes.updatedAt }),
            });
            const patchParsed = await readJsonSafely<{ device?: StorageDeviceProfile }>(patchRes);
            if (patchParsed.ok && patchParsed.data?.device) {
              profile = patchParsed.data.device;
            }
          } else if (!stampRes.ok && isCurrentMount()) {
            setMarkerWriteNotice(
              stampRes.readOnly
                ? `"${profile.name}" appears read-only — device ID linked locally in this browser.`
                : `Could not stamp .rgt-device.json on "${profile.name}" — linked locally in this browser.`,
            );
          }
        }

        const stillCurrent = isCurrentMount();
        // Bump fetch sequence so any older in-flight GET /api/devices cannot clobber this newly saved device
        profilesFetchSeqRef.current += 1;
        if (stillCurrent) {
          activeDeviceProfileRef.current = profile;
          setActiveDeviceProfile(profile);
        }
        setDeviceProfiles((prev) => {
          const next = sortDeviceProfilesForFleet(
            [profile, ...prev.filter((d) => d.id !== profile.id)],
            stillCurrent ? profile.id : activeDeviceProfileRef.current?.id ?? null,
          );
          deviceProfilesRef.current = next;
          return next;
        });

        await saveStoredDeviceHandle({
          deviceId: profile.id,
          volumeName: handle.name || profile.volumeLabel,
          profileName: profile.name,
          handle,
          lastMountedAt: new Date().toISOString(),
        });
        await refreshRememberedHandles();
        return { profile };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        emitSdDebug('Unexpected error registering storage device profile', errMsg, true);
        return { profile: null, error: errMsg || 'Failed to save storage device profile.' };
      }
    },
    [emitSdDebug, refreshRememberedHandles],
  );

  const applyMountedHandle = useCallback(
    (
      handle: SdDirectoryHandle | null,
      preferredDeviceId?: string | null,
      options?: {
        name?: string | null;
        createNew?: boolean;
        iconKey?: DeviceIconKey;
        colorKey?: DeviceColorKey;
        isPinned?: boolean;
        ensureMarker?: boolean;
        existingMarkerVerifiedAt?: string | null;
      },
    ) => {
      const mountSeq = ++mountSeqRef.current;
      sdRootHandleRef.current = handle;
      setSdRootHandle(handle);
      setFolderScans({});
      setMarkerWriteNotice(null);
      if (!handle) {
        activeDeviceProfileRef.current = null;
        setActiveDeviceProfile(null);
        clearAutoConfigState();
        effectiveStorageFolderConfigRef.current = composeEffectiveStorageFolderConfig(
          configRef.current?.storageFolderConfig,
          null,
        );
        return;
      }

      // Cleanly detach any prior active device state when switching to a different device
      setMountError(null);
      clearAutoConfigState();
      if (!preferredDeviceId || activeDeviceProfileRef.current?.id !== preferredDeviceId) {
        activeDeviceProfileRef.current = null;
        setActiveDeviceProfile(null);
        effectiveStorageFolderConfigRef.current = composeEffectiveStorageFolderConfig(
          configRef.current?.storageFolderConfig,
          null,
        );
      }

      void resolveOrRegisterDeviceProfile(handle, {
        preferredDeviceId,
        ...options,
        expectedMountSeq: mountSeq,
      }).then((result) => {
        if (!result.profile && result.error && mountSeq === mountSeqRef.current) {
          sdRootHandleRef.current = null;
          setSdRootHandle(null);
          activeDeviceProfileRef.current = null;
          setActiveDeviceProfile(null);
          clearAutoConfigState();
          setMountError(result.error);
        }
      });
      void runDeviceAutoConfigure(handle, mountSeq);
    },
    [clearAutoConfigState, resolveOrRegisterDeviceProfile, runDeviceAutoConfigure],
  );

  const verifyActiveHandleLiveness = useCallback(
    async (options?: { force?: boolean; silent?: boolean }): Promise<boolean> => {
      const handle = sdRootHandleRef.current;
      if (!handle) return false;
      // Never interrupt an active install/inspection transfer
      const activePhase = jobRef.current?.phase;
      if (activePhase === 'inspecting' || activePhase === 'running' || activePhase === 'canceling') {
        return true;
      }
      const now = Date.now();
      if (livenessProbeInFlightRef.current) return true;
      if (!options?.force && now - lastLivenessCheckAtRef.current < 2000) {
        return true;
      }
      livenessProbeInFlightRef.current = true;
      lastLivenessCheckAtRef.current = now;
      const mountSeq = mountSeqRef.current;
      const deviceLabel = activeDeviceProfileRef.current?.name || handle.name || 'Storage Device';
      try {
        const perm = await checkHandlePermission(handle, 'readwrite');
        if (mountSeq !== mountSeqRef.current || sdRootHandleRef.current !== handle) {
          return true;
        }
        const permRevoked = perm === 'denied' || perm === 'prompt';
        const probe = permRevoked
          ? { accessible: false, reason: 'permission_denied' as const, error: 'Permission revoked.' }
          : await verifyDirectoryHandleAccessible(handle);
        if (mountSeq !== mountSeqRef.current || sdRootHandleRef.current !== handle) {
          return true;
        }
        if (!probe.accessible) {
          emitSdDebug(
            `Detected stale/disconnected storage handle for "${deviceLabel}" (${probe.reason || 'unavailable'})`,
            probe.error,
          );
          applyMountedHandle(null);
          if (!options?.silent) {
            setMountError(`"${deviceLabel}" is no longer accessible and was disconnected.`);
          }
          return false;
        }
        return true;
      } finally {
        livenessProbeInFlightRef.current = false;
      }
    },
    [applyMountedHandle, emitSdDebug],
  );

  // Re-verify mounted storage handle liveness when returning to the browser tab/window
  useEffect(() => {
    if (!sdRootHandle || typeof window === 'undefined') return;
    const handleCheck = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void verifyActiveHandleLiveness();
    };
    window.addEventListener('focus', handleCheck);
    document.addEventListener('visibilitychange', handleCheck);
    return () => {
      window.removeEventListener('focus', handleCheck);
      document.removeEventListener('visibilitychange', handleCheck);
    };
  }, [sdRootHandle, verifyActiveHandleLiveness]);

  // Boot check: fetch saved device profiles and attempt silent reconnect only when permission is granted AND directory is actually accessible
  const bootCheckedRef = useRef(false);
  useEffect(() => {
    if (bootCheckedRef.current) return;
    bootCheckedRef.current = true;
    let cancelled = false;
    void (async () => {
      const [profiles, handles] = await Promise.all([
        refreshDeviceProfiles(),
        refreshRememberedHandles(),
      ]);
      if (cancelled || sdRootHandleRef.current) return;

      // Sync stored handle names with latest server profile names
      const profileById = new Map(profiles.map((p) => [p.id, p]));
      const syncedHandles = handles.map((h) => {
        const p = profileById.get(h.deviceId);
        return p && p.name !== h.profileName ? { ...h, profileName: p.name } : h;
      });
      if (!cancelled) {
        rememberedHandlesRef.current = syncedHandles;
        setRememberedHandles(syncedHandles);
      }

      const mostRecent = syncedHandles[0];
      if (!mostRecent) return;
      const perm = await checkHandlePermission(mostRecent.handle, 'readwrite');
      if (cancelled || perm !== 'granted' || sdRootHandleRef.current) return;

      const probe = await verifyDirectoryHandleAccessible(mostRecent.handle);
      if (cancelled || sdRootHandleRef.current) return;
      if (!probe.accessible) {
        emitSdDebug(
          `Skipped auto-reconnecting "${mostRecent.profileName}" because storage folder is currently unavailable (${probe.reason || 'unmounted'})`,
          probe.error,
        );
        return;
      }

      const markerRes = await readDeviceMarkerFromSdCard(mostRecent.handle);
      if (cancelled || sdRootHandleRef.current) return;
      const resolvedId = markerRes.found && markerRes.marker ? markerRes.marker.deviceId : mostRecent.deviceId;
      emitSdDebug(`Auto-reconnected remembered device "${mostRecent.profileName}"`);
      applyMountedHandle(mostRecent.handle, resolvedId, {
        ensureMarker: !markerRes.found,
        existingMarkerVerifiedAt: markerRes.found ? new Date().toISOString() : undefined,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [applyMountedHandle, emitSdDebug, refreshDeviceProfiles, refreshRememberedHandles]);

  const reconnectStoredDevice = useCallback(
    async (deviceId?: string): Promise<boolean> => {
      setMountError(null);
      setMarkerWriteNotice(null);
      const target = deviceId
        ? rememberedHandles.find((h) => h.deviceId === deviceId)
        : rememberedHandles[0];
      if (!target) {
        setMountError('No remembered storage device handle found. Mount the folder again.');
        return false;
      }
      setReconnectingDeviceId(target.deviceId);
      try {
        const currentPerm = await checkHandlePermission(target.handle, 'readwrite');
        const perm =
          currentPerm === 'granted'
            ? 'granted'
            : await requestHandlePermission(target.handle, 'readwrite');
        if (perm === 'granted') {
          const probe = await verifyDirectoryHandleAccessible(target.handle);
          if (!probe.accessible) {
            emitSdDebug(
              `Reconnect probe failed for "${target.profileName}" (${probe.reason || 'unavailable'})`,
              probe.error,
            );
            setMountError(
              `"${target.profileName}" is not currently connected or its folder is unavailable. Plug the device in or click Mount Device to re-select its folder.`,
            );
            return false;
          }
          const markerRes = await readDeviceMarkerFromSdCard(target.handle);
          const resolvedId =
            markerRes.found && markerRes.marker ? markerRes.marker.deviceId : target.deviceId;
          applyMountedHandle(target.handle, resolvedId, {
            ensureMarker: !markerRes.found,
            existingMarkerVerifiedAt: markerRes.found ? new Date().toISOString() : undefined,
          });
          emitSdDebug(`Reconnected remembered storage device "${target.profileName}"`);
          return true;
        }
        setMountError(
          `Permission was not granted for "${target.profileName}". Click Mount Storage Device to re-select its folder.`,
        );
        return false;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setMountError(
          `Could not reconnect "${target.profileName}": ${msg}. Click Mount Storage Device to re-select it.`,
        );
        return false;
      } finally {
        setReconnectingDeviceId(null);
      }
    },
    [applyMountedHandle, emitSdDebug, rememberedHandles],
  );

  const renameDeviceProfile = useCallback(
    async (deviceId: string, nextName: string): Promise<StorageDeviceProfile | null> => {
      const clean = nextName.trim();
      if (!clean) return null;
      const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify({ name: clean }),
      });
      const parsed = await readJsonSafely<{ device?: StorageDeviceProfile; error?: string }>(res);
      if (!parsed.ok || !parsed.data?.device) {
        throw new Error(parsed.errorMessage || 'Failed to rename device profile');
      }
      const updated = parsed.data.device;
      profilesFetchSeqRef.current += 1;
      setDeviceProfiles((prev) => {
        const next = sortDeviceProfilesForFleet(
          prev.map((d) => (d.id === updated.id ? updated : d)),
          activeDeviceProfileRef.current?.id ?? null,
        );
        deviceProfilesRef.current = next;
        return next;
      });
      if (activeDeviceProfileRef.current?.id === updated.id) {
        activeDeviceProfileRef.current = updated;
        setActiveDeviceProfile(updated);
        // Keep physical card `.rgt-device.json` display name synchronized
        if (sdRootHandleRef.current) {
          void writeDeviceMarkerToSdCard(sdRootHandleRef.current, {
            deviceId: updated.id,
            name: updated.name,
            createdAt: updated.createdAt,
          });
        }
      }
      await updateStoredDeviceHandleName(updated.id, updated.name);
      await refreshRememberedHandles();
      return updated;
    },
    [refreshRememberedHandles],
  );

  const saveDeviceProfileSettings = useCallback(
    async (
      deviceId: string,
      patch: {
        name?: string;
        iconKey?: DeviceIconKey;
        colorKey?: DeviceColorKey;
        isPinned?: boolean;
        isArchived?: boolean;
        markerVerifiedAt?: string | null;
        folderConfig?: StorageFolderMappingConfig | null;
        romNaming?: DeviceRomNamingOverrides | null;
      },
    ): Promise<StorageDeviceProfile | null> => {
      const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'rgt-sync',
        },
        body: JSON.stringify(patch),
      });
      const parsed = await readJsonSafely<{ device?: StorageDeviceProfile; error?: string }>(res);
      if (!parsed.ok || !parsed.data?.device) {
        throw new Error(parsed.errorMessage || 'Failed to save device profile settings');
      }
      const updated = parsed.data.device;
      profilesFetchSeqRef.current += 1;
      setDeviceProfiles((prev) => {
        const next = sortDeviceProfilesForFleet(
          prev.map((d) => (d.id === updated.id ? updated : d)),
          activeDeviceProfileRef.current?.id ?? null,
        );
        deviceProfilesRef.current = next;
        return next;
      });
      if (activeDeviceProfileRef.current?.id === updated.id) {
        activeDeviceProfileRef.current = updated;
        setActiveDeviceProfile(updated);
        if (patch.name && sdRootHandleRef.current) {
          void writeDeviceMarkerToSdCard(sdRootHandleRef.current, {
            deviceId: updated.id,
            name: updated.name,
            createdAt: updated.createdAt,
          });
        }
      }
      if (patch.name) {
        await updateStoredDeviceHandleName(updated.id, updated.name);
        await refreshRememberedHandles();
      }
      return updated;
    },
    [refreshRememberedHandles],
  );

  const stampActiveDeviceMarker = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    const handle = sdRootHandleRef.current;
    const profile = activeDeviceProfileRef.current;
    if (!handle || !profile) {
      return { ok: false, error: 'No mounted storage device to stamp.' };
    }
    const writeRes = await writeDeviceMarkerToSdCard(handle, {
      deviceId: profile.id,
      name: profile.name,
      createdAt: profile.createdAt,
    });
    if (!writeRes.ok || !writeRes.updatedAt) {
      const msg = writeRes.readOnly
        ? 'Storage device appears read-only and rejected writing .rgt-device.json.'
        : writeRes.error || 'Failed to stamp .rgt-device.json.';
      setMarkerWriteNotice(msg);
      return { ok: false, error: msg };
    }
    setMarkerWriteNotice(null);
    await saveDeviceProfileSettings(profile.id, { markerVerifiedAt: writeRes.updatedAt });
    emitSdDebug(`Stamped .rgt-device.json (${profile.id}) onto "${profile.name}"`);
    return { ok: true };
  }, [emitSdDebug, saveDeviceProfileSettings]);

  const deleteDeviceProfile = useCallback(
    async (deviceId: string): Promise<boolean> => {
      const res = await fetch(`/api/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
        headers: {
          'X-Requested-With': 'rgt-sync',
        },
      });
      if (!res.ok) return false;
      await removeStoredDeviceHandle(deviceId);
      profilesFetchSeqRef.current += 1;
      setDeviceProfiles((prev) => {
        const next = prev.filter((d) => d.id !== deviceId);
        deviceProfilesRef.current = next;
        return next;
      });
      if (activeDeviceProfileRef.current?.id === deviceId) {
        applyMountedHandle(null);
      }
      await refreshRememberedHandles();
      return true;
    },
    [applyMountedHandle, refreshRememberedHandles],
  );

  const confirmNewDeviceIdentification = useCallback(
    async (input: {
      name: string;
      iconKey: DeviceIconKey;
      colorKey: DeviceColorKey;
      isPinned: boolean;
    }): Promise<{ profile: StorageDeviceProfile | null; error?: string }> => {
      const pending = pendingDeviceIdentification;
      if (!pending) return { profile: null, error: 'No pending storage device to register.' };
      const cleanName = input.name.trim().slice(0, 80) || pending.volumeLabel;
      setIdentifyingDeviceBusy(true);
      setMountError(null);
      setMarkerWriteNotice(null);
      try {
        const probe = await verifyDirectoryHandleAccessible(pending.handle);
        if (!probe.accessible) {
          return {
            profile: null,
            error: `Selected folder "${pending.volumeLabel}" is no longer accessible (${probe.error || 'disconnected'}). Reconnect the device and try again.`,
          };
        }

        // Cleanly detach any previously mounted (live or stale) device state before creating & mounting the new device
        const mountSeq = ++mountSeqRef.current;
        clearAutoConfigState();
        activeDeviceProfileRef.current = null;
        setActiveDeviceProfile(null);
        setFolderScans({});
        effectiveStorageFolderConfigRef.current = composeEffectiveStorageFolderConfig(
          configRef.current?.storageFolderConfig,
          null,
        );

        const newId = generateUuidDeviceProfileId();
        const result = await resolveOrRegisterDeviceProfile(pending.handle, {
          preferredDeviceId: newId,
          createNew: true,
          name: cleanName,
          iconKey: input.iconKey,
          colorKey: input.colorKey,
          isPinned: input.isPinned,
          ensureMarker: true,
          expectedMountSeq: mountSeq,
        });

        if (!result.profile) {
          if (mountSeq === mountSeqRef.current) {
            sdRootHandleRef.current = null;
            setSdRootHandle(null);
          }
          return {
            profile: null,
            error: result.error || 'Could not save the new storage device profile. Please try again.',
          };
        }

        if (mountSeq === mountSeqRef.current) {
          sdRootHandleRef.current = pending.handle;
          setSdRootHandle(pending.handle);
          void runDeviceAutoConfigure(pending.handle, mountSeq);
        }
        setPendingDeviceIdentification(null);
        emitSdDebug(`Registered & mounted new storage device "${cleanName}" (${result.profile.id})`);
        const resolver = pendingMountResolverRef.current;
        pendingMountResolverRef.current = null;
        resolver?.(pending.handle);
        return { profile: result.profile };
      } finally {
        setIdentifyingDeviceBusy(false);
      }
    },
    [
      clearAutoConfigState,
      emitSdDebug,
      pendingDeviceIdentification,
      resolveOrRegisterDeviceProfile,
      runDeviceAutoConfigure,
    ],
  );

  const confirmLinkDeviceIdentification = useCallback(
    async (
      existingDeviceId: string,
    ): Promise<{ profile: StorageDeviceProfile | null; error?: string }> => {
      const pending = pendingDeviceIdentification;
      if (!pending) return { profile: null, error: 'No pending storage device to link.' };
      setIdentifyingDeviceBusy(true);
      setMountError(null);
      setMarkerWriteNotice(null);
      try {
        const probe = await verifyDirectoryHandleAccessible(pending.handle);
        if (!probe.accessible) {
          return {
            profile: null,
            error: `Selected folder "${pending.volumeLabel}" is no longer accessible (${probe.error || 'disconnected'}). Reconnect the device and try again.`,
          };
        }

        // Cleanly detach any previously mounted (live or stale) device state before linking
        const mountSeq = ++mountSeqRef.current;
        clearAutoConfigState();
        activeDeviceProfileRef.current = null;
        setActiveDeviceProfile(null);
        setFolderScans({});
        effectiveStorageFolderConfigRef.current = composeEffectiveStorageFolderConfig(
          configRef.current?.storageFolderConfig,
          null,
        );

        const result = await resolveOrRegisterDeviceProfile(pending.handle, {
          preferredDeviceId: existingDeviceId,
          ensureMarker: true,
          expectedMountSeq: mountSeq,
        });

        if (!result.profile) {
          if (mountSeq === mountSeqRef.current) {
            sdRootHandleRef.current = null;
            setSdRootHandle(null);
          }
          return {
            profile: null,
            error: result.error || 'Could not link storage device profile. Please try again.',
          };
        }

        if (mountSeq === mountSeqRef.current) {
          sdRootHandleRef.current = pending.handle;
          setSdRootHandle(pending.handle);
          void runDeviceAutoConfigure(pending.handle, mountSeq);
        }
        setPendingDeviceIdentification(null);
        emitSdDebug(
          `Linked storage folder "${pending.volumeLabel}" to existing device profile "${result.profile.name || existingDeviceId}"`,
        );
        const resolver = pendingMountResolverRef.current;
        pendingMountResolverRef.current = null;
        resolver?.(pending.handle);
        return { profile: result.profile };
      } finally {
        setIdentifyingDeviceBusy(false);
      }
    },
    [
      clearAutoConfigState,
      emitSdDebug,
      pendingDeviceIdentification,
      resolveOrRegisterDeviceProfile,
      runDeviceAutoConfigure,
    ],
  );

  const cancelDeviceIdentification = useCallback(() => {
    setPendingDeviceIdentification(null);
    const resolver = pendingMountResolverRef.current;
    pendingMountResolverRef.current = null;
    resolver?.(null);
  }, []);

  const promptMountSdCard = useCallback(async (): Promise<SdDirectoryHandle | null> => {
    setMountError(null);
    setMarkerWriteNotice(null);
    const support = isFileSystemAccessSupported();
    if (!support.supported) {
      setMountError(support.reason || 'Folder picker not supported in this browser.');
      emitSdDebug('SD folder picker unsupported', support.reason, true);
      return null;
    }
    try {
      // Must invoke showDirectoryPicker directly inside the user gesture before any awaits
      const handle = await pickSdCardRootDirectory();
      const volumeLabel = handle.name || 'Storage Device';

      // Verify the newly selected handle is actually readable
      const probe = await verifyDirectoryHandleAccessible(handle);
      if (!probe.accessible) {
        setMountError(
          `Selected folder "${volumeLabel}" could not be read (${probe.error || 'unavailable'}). Check the storage device and try again.`,
        );
        return null;
      }

      // 1. Primary Identity: Check card-resident `.rgt-device.json` marker
      const markerRes = await readDeviceMarkerFromSdCard(handle);
      if (markerRes.found && markerRes.marker) {
        emitSdDebug(
          `Identified storage device "${volumeLabel}" via .rgt-device.json (${markerRes.marker.deviceId})`,
        );
        applyMountedHandle(handle, markerRes.marker.deviceId, {
          name: markerRes.marker.name || null,
          ensureMarker: false,
          existingMarkerVerifiedAt: new Date().toISOString(),
        });
        return handle;
      }

      // 2. Secondary Identity: Compare picked handle via `isSameEntry()` against stored browser handles
      const [latestProfiles, currentHandles] = await Promise.all([
        refreshDeviceProfiles(),
        rememberedHandlesRef.current.length > 0
          ? Promise.resolve(rememberedHandlesRef.current)
          : refreshRememberedHandles(),
      ]);
      const matchedHandle = await findMatchingStoredDeviceHandle(handle, currentHandles);
      if (matchedHandle) {
        const matchedProfile = latestProfiles.find((p) => p.id === matchedHandle.deviceId) || null;
        if (!matchedProfile) {
          // Prune orphaned IndexedDB handle whose server profile no longer exists
          void removeStoredDeviceHandle(matchedHandle.deviceId).then(() =>
            refreshRememberedHandles(),
          );
        } else if (shouldAutoMatchStoredHandleWithoutMarker(matchedProfile)) {
          emitSdDebug(
            `Identified storage device "${volumeLabel}" via browser handle match (${matchedHandle.deviceId}); stamping .rgt-device.json`,
          );
          applyMountedHandle(handle, matchedHandle.deviceId, {
            ensureMarker: true,
          });
          return handle;
        } else {
          emitSdDebug(
            `Skipped auto-linking unmarked "${volumeLabel}" to previously stamped profile "${matchedProfile.name}" — prompting IdentifyDeviceModal`,
          );
        }
      }

      // 3. Unmarked & Unrecognized Folder: Probe root for card/firmware label hints & open Identify/Link Modal
      const probeHints = await probeDeviceIdentityHintsFromSdCard(handle);
      const resolvedIdentity = resolveSuggestedDeviceIdentity({
        volumeLabel,
        probeHints,
      });
      const lowerVol = volumeLabel.trim().toLowerCase();
      const matchingVolumeProfiles = latestProfiles.filter(
        (p) => p.volumeLabel.trim().toLowerCase() === lowerVol,
      );

      // Cancel any stale pending promise before opening a fresh prompt
      if (pendingMountResolverRef.current) {
        pendingMountResolverRef.current(null);
        pendingMountResolverRef.current = null;
      }

      return await new Promise<SdDirectoryHandle | null>((resolve) => {
        pendingMountResolverRef.current = resolve;
        setPendingDeviceIdentification({
          handle,
          volumeLabel,
          suggestedName: resolvedIdentity.suggestedName,
          detectedHintLabel: resolvedIdentity.detectedHintLabel,
          detectedHintSource: resolvedIdentity.detectedHintSource,
          isGenericFolderName: resolvedIdentity.isGenericFolderName,
          suggestedIconKey: resolvedIdentity.suggestedIconKey,
          suggestedColorKey: 'phosphor',
          matchingVolumeProfiles,
          markerReadError:
            markerRes.reason === 'invalid' || markerRes.reason === 'oversized'
              ? markerRes.error || null
              : null,
        });
      });
    } catch (err) {
      if (isAbortError(err)) return null;
      const msg = err instanceof Error ? err.message : String(err);
      emitSdDebug('Failed mounting storage root', msg, true);
      setMountError(
        /cross origin|sub frame|user activation/i.test(msg)
          ? 'Browser blocked folder picker inside this embedded frame. Open the app directly in its own tab or use Prepared ROM browser downloads.'
          : msg,
      );
      return null;
    }
  }, [applyMountedHandle, emitSdDebug, refreshDeviceProfiles, refreshRememberedHandles]);

  const syncInstalledIdsToServer = useCallback(
    async (
      ids: number[],
      deviceLabel: string,
      itemMeta?: Record<number, { fileId?: number | null; filename?: string | null; paths?: string[] }>,
    ) => {
      if (ids.length === 0) return;
      const activeProfile = activeDeviceProfileRef.current;
      const effectiveLabel = activeProfile?.name || deviceLabel;
      try {
        const res = await fetch('/api/items/installed', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'rgt-sync',
          },
          body: JSON.stringify({
            ids,
            installed: true,
            deviceId: activeProfile?.id ?? undefined,
            deviceLabel: effectiveLabel,
            ...(itemMeta && Object.keys(itemMeta).length > 0 ? { itemMeta } : {}),
          }),
        });
        const parsed = await readJsonSafely<{ items?: RepositoryItemRecord[] }>(res);
        if (parsed.ok && Array.isArray(parsed.data?.items) && parsed.data.items.length > 0) {
          for (const listener of installedListenersRef.current) {
            try {
              listener(parsed.data.items, effectiveLabel);
            } catch {
              // Ignore subscriber errors so all listeners & job teardown still run
            }
          }
          onItemsInstalledRef.current?.(parsed.data.items, effectiveLabel);
          reportAchievementEvent('sd_export_complete', parsed.data.items.length);
          void refreshDeviceProfiles();
        }
      } catch {
        // Non-fatal if install flag sync fails after file write
      }
    },
    [refreshDeviceProfiles],
  );

  const cancelUninstall = useCallback(() => {
    const controller = uninstallAbortRef.current;
    if (!controller || controller.signal.aborted) return;
    controller.abort();
    setUninstallProgress((prev) => (prev ? { ...prev, canceling: true } : prev));
  }, []);

  const executeUninstallTargets = useCallback(
    async (
      targets: DeviceUninstallTargetRecord[],
      rootHandle: SdDirectoryHandle,
      activeProfile: StorageDeviceProfile,
      existingAbortController?: AbortController,
    ): Promise<DeviceUninstallResult> => {
      if (targets.length === 0) {
        return {
          ok: true,
          canceled: Boolean(existingAbortController?.signal.aborted),
          totalRequested: 0,
          uninstalledCount: 0,
          filesRemovedCount: 0,
          missingOnDiskCount: 0,
          errors: [],
          updatedItems: [],
          uninstalledIds: [],
          checkedFolders: [],
        };
      }

      // Verify write permission on the mounted handle before deleting files or touching DB state
      const existingPerm = await checkHandlePermission(rootHandle, 'readwrite');
      if (existingPerm === 'prompt') {
        const grantedPerm = await requestHandlePermission(rootHandle, 'readwrite');
        if (grantedPerm !== 'granted') {
          return {
            ok: false,
            canceled: false,
            totalRequested: targets.length,
            uninstalledCount: 0,
            filesRemovedCount: 0,
            missingOnDiskCount: 0,
            errors: [
              `Write permission was not granted for ${activeProfile.name}. Re-mount the device and allow edit access before uninstalling ROMs.`,
            ],
            updatedItems: [],
            uninstalledIds: [],
            checkedFolders: [],
          };
        }
      } else if (existingPerm === 'denied') {
        return {
          ok: false,
          canceled: false,
          totalRequested: targets.length,
          uninstalledCount: 0,
          filesRemovedCount: 0,
          missingOnDiskCount: 0,
          errors: [
            `Write permission is denied for ${activeProfile.name}. Re-mount the device and allow edit access before uninstalling ROMs.`,
          ],
          updatedItems: [],
          uninstalledIds: [],
          checkedFolders: [],
        };
      }

      const abortController = existingAbortController ?? new AbortController();
      const ownsController = !existingAbortController;
      if (ownsController) {
        uninstallAbortRef.current = abortController;
      }

      const targetIds = targets.map((t) => t.id);
      setUninstallingItemIds((prev) => {
        const next = new Set(prev);
        for (const id of targetIds) next.add(id);
        return next;
      });
      setUninstallProgress({
        completed: 0,
        total: targets.length,
        filesRemoved: 0,
        canceling: abortController.signal.aborted,
      });

      const storageCfg = effectiveStorageFolderConfigRef.current;

      try {
        const batch = await executeDeviceUninstallBatch({
          targets,
          rootHandle,
          storageCfg,
          signal: abortController.signal,
          onProgress: (progress) => setUninstallProgress(progress),
          onDebug: (msg, detail) => emitSdDebug(msg, detail),
        });

        const {
          clearedIds,
          filesRemovedCount,
          missingOnDiskCount,
          errors,
          removedScanEntries,
          canceled,
          totalRequested,
        } = batch;

        // Apply all scan-cache removals in one batched state update (avoids 899+ React renders)
        if (removedScanEntries.length > 0) {
          setFolderScans((prev) => {
            let next: Record<string, SdScanFolderResult> | null = null;
            for (const entry of removedScanEntries) {
              const base = (next ?? prev)[entry.folderRel];
              if (!base) continue;
              if (!next) next = { ...prev };
              if (next[entry.folderRel] === prev[entry.folderRel]) {
                next[entry.folderRel] = {
                  exactNames: new Set(base.exactNames),
                  exactNamesLower: new Map(base.exactNamesLower),
                  entries: [...base.entries],
                };
              }
              unregisterEntryInScan(next[entry.folderRel], entry.leafName);
            }
            return next ?? prev;
          });
        }

        // Flush DB install removals for every game already deleted on disk (including prior to Cancel)
        const updatedItems: RepositoryItemRecord[] = [];
        const DB_DELETE_CHUNK_SIZE = 400;
        if (clearedIds.length > 0) {
          for (let offset = 0; offset < clearedIds.length; offset += DB_DELETE_CHUNK_SIZE) {
            const chunkIds = clearedIds.slice(offset, offset + DB_DELETE_CHUNK_SIZE);
            const res = await fetch(
              `/api/devices/${encodeURIComponent(activeProfile.id)}/installs`,
              {
                method: 'DELETE',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'rgt-sync',
                },
                body: JSON.stringify({ ids: chunkIds }),
              },
            );
            const parsed = await readJsonSafely<{ items?: RepositoryItemRecord[]; error?: string }>(res);
            if (!parsed.ok) {
              errors.push(
                parsed.errorMessage || 'Removed files on device, but failed updating catalog record.',
              );
            } else if (Array.isArray(parsed.data?.items)) {
              updatedItems.push(...parsed.data.items);
            }
          }

          if (updatedItems.length > 0) {
            for (const listener of installedListenersRef.current) {
              try {
                listener(updatedItems, activeProfile.name);
              } catch {
                // Ignore subscriber error
              }
            }
            onItemsInstalledRef.current?.(updatedItems, activeProfile.name);
            void refreshDeviceProfiles();
          }
        }

        return {
          ok: errors.length === 0,
          canceled,
          totalRequested,
          uninstalledCount: clearedIds.length,
          filesRemovedCount,
          missingOnDiskCount,
          errors,
          updatedItems,
          uninstalledIds: clearedIds,
          checkedFolders: batch.checkedFolders,
        };
      } finally {
        if (ownsController && uninstallAbortRef.current === abortController) {
          uninstallAbortRef.current = null;
        }
        setUninstallProgress(null);
        setUninstallingItemIds((prev) => {
          const next = new Set(prev);
          for (const id of targetIds) next.delete(id);
          return next;
        });
      }
    },
    [emitSdDebug, refreshDeviceProfiles],
  );

  const uninstallItemsFromMountedDevice = useCallback(
    async (items: RepositoryItemRecord[]): Promise<DeviceUninstallResult> => {
      const rootHandle = sdRootHandleRef.current;
      const activeProfile = activeDeviceProfileRef.current;
      if (!rootHandle || !activeProfile) {
        return {
          ok: false,
          canceled: false,
          totalRequested: items.length,
          uninstalledCount: 0,
          filesRemovedCount: 0,
          missingOnDiskCount: 0,
          errors: ['Mount the target storage device first before uninstalling ROMs.'],
          updatedItems: [],
          uninstalledIds: [],
        };
      }
      const targets: DeviceUninstallTargetRecord[] = items.map((item) => {
        const installRec = findItemInstallForDevice(item, activeProfile.id, activeProfile.name);
        return {
          id: item.id,
          title: item.title,
          systemName: item.systemName,
          releaseTags: item.releaseTags || [],
          installedFilename: installRec?.installedFilename || item.installedFilename || null,
          fallbackFilename: item.files[0]?.filename || null,
          installedPaths: installRec?.installedPaths || [],
        };
      });
      return executeUninstallTargets(targets, rootHandle, activeProfile);
    },
    [executeUninstallTargets],
  );

  const uninstallIdsFromMountedDevice = useCallback(
    async (ids: number[]): Promise<DeviceUninstallResult> => {
      const rootHandle = sdRootHandleRef.current;
      const activeProfile = activeDeviceProfileRef.current;
      if (!rootHandle || !activeProfile) {
        return {
          ok: false,
          canceled: false,
          totalRequested: ids.length,
          uninstalledCount: 0,
          filesRemovedCount: 0,
          missingOnDiskCount: 0,
          errors: ['Mount the target storage device first before uninstalling ROMs.'],
          updatedItems: [],
          uninstalledIds: [],
        };
      }
      const cleanIds = Array.from(
        new Set(ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)),
      );
      if (cleanIds.length === 0) {
        return {
          ok: true,
          canceled: false,
          totalRequested: 0,
          uninstalledCount: 0,
          filesRemovedCount: 0,
          missingOnDiskCount: 0,
          errors: [],
          updatedItems: [],
          uninstalledIds: [],
        };
      }

      const abortController = new AbortController();
      uninstallAbortRef.current = abortController;
      setUninstallProgress({
        completed: 0,
        total: cleanIds.length,
        filesRemoved: 0,
        canceling: false,
      });

      try {
        const targets: DeviceUninstallTargetRecord[] = [];
        const LOOKUP_CHUNK_SIZE = 4000;
        for (let offset = 0; offset < cleanIds.length; offset += LOOKUP_CHUNK_SIZE) {
          if (abortController.signal.aborted) {
            return {
              ok: true,
              canceled: true,
              totalRequested: cleanIds.length,
              uninstalledCount: 0,
              filesRemovedCount: 0,
              missingOnDiskCount: 0,
              errors: [],
              updatedItems: [],
              uninstalledIds: [],
            };
          }
          const chunk = cleanIds.slice(offset, offset + LOOKUP_CHUNK_SIZE);
          let res: Response;
          try {
            res = await fetch(
              `/api/devices/${encodeURIComponent(activeProfile.id)}/installs/lookup`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Requested-With': 'rgt-sync',
                },
                body: JSON.stringify({ ids: chunk }),
                signal: abortController.signal,
              },
            );
          } catch (err) {
            if (isAbortError(err) || abortController.signal.aborted) {
              return {
                ok: true,
                canceled: true,
                totalRequested: cleanIds.length,
                uninstalledCount: 0,
                filesRemovedCount: 0,
                missingOnDiskCount: 0,
                errors: [],
                updatedItems: [],
                uninstalledIds: [],
              };
            }
            throw err;
          }
          const parsed = await readJsonSafely<{
            items?: DeviceUninstallTargetRecord[];
            error?: string;
          }>(res);
          if (!parsed.ok) {
            return {
              ok: false,
              canceled: false,
              totalRequested: cleanIds.length,
              uninstalledCount: 0,
              filesRemovedCount: 0,
              missingOnDiskCount: 0,
              errors: [parsed.errorMessage || 'Failed looking up installed ROM paths for uninstall.'],
              updatedItems: [],
              uninstalledIds: [],
            };
          }
          if (Array.isArray(parsed.data?.items)) {
            targets.push(...parsed.data.items);
          }
        }

        if (abortController.signal.aborted) {
          return {
            ok: true,
            canceled: true,
            totalRequested: targets.length || cleanIds.length,
            uninstalledCount: 0,
            filesRemovedCount: 0,
            missingOnDiskCount: 0,
            errors: [],
            updatedItems: [],
            uninstalledIds: [],
          };
        }

        return await executeUninstallTargets(targets, rootHandle, activeProfile, abortController);
      } finally {
        if (uninstallAbortRef.current === abortController) {
          uninstallAbortRef.current = null;
        }
        setUninstallProgress(null);
      }
    },
    [executeUninstallTargets],
  );

  const rescanMountedSdFolders = useCallback(async (explicitFolders?: string[]) => {
    const handle = sdRootHandleRef.current;
    const currentJob = jobRef.current;
    const currentRows = currentJob?.rows || [];
    const storageCfg = effectiveStorageFolderConfigRef.current;

    let foldersToScan: string[] = [];
    if (explicitFolders && explicitFolders.length > 0) {
      foldersToScan = Array.from(new Set(explicitFolders.filter(Boolean)));
    } else {
      const folderSet = new Set<string>();
      for (const r of currentRows) {
        if (!r.systemName) continue;
        if (r.targets.length === 0) {
          folderSet.add(
            resolveRowTargetCategoryAndFolder(r, null, storageCfg, currentJob?.filterContext).folder,
          );
        } else {
          for (const t of r.targets) {
            folderSet.add(
              resolveRowTargetCategoryAndFolder(r, t, storageCfg, currentJob?.filterContext).folder,
            );
          }
        }
      }
      foldersToScan = Array.from(folderSet);
    }

    if (!handle || foldersToScan.length === 0) {
      if (!handle) setFolderScans({});
      return {};
    }
    setScanningCard(true);
    try {
      const nextScans: Record<string, SdScanFolderResult> = {};
      for (const folder of foldersToScan) {
        if (!nextScans[folder]) {
          nextScans[folder] = await scanTargetFolder(handle, folder);
        }
      }
      setFolderScans((prev) => ({ ...prev, ...nextScans }));
      return nextScans;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emitSdDebug('Failed scanning target folders on mounted device', msg, true);
      setMountError(msg);
      return {};
    } finally {
      setScanningCard(false);
    }
  }, [emitSdDebug]);

  // Re-scan target folders if effective folder mappings change while a device is mounted
  useEffect(() => {
    if (sdRootHandle && job && job.phase === 'ready') {
      void rescanMountedSdFolders();
    }
  }, [effectiveStorageFolderConfig, sdRootHandle, job?.phase, rescanMountedSdFolders]);

  const writeSingleRowToDevice = useCallback(
    async (
      row: ExportQueueRow,
      filterContext: SmartRomFilterContext | null,
      rootHandle: SdDirectoryHandle,
      scanCache: Record<string, SdScanFolderResult>,
      dirCache: Map<string, SdDirectoryHandle>,
      signal: AbortSignal,
      onProgress?: (transfer: ActiveDeviceInstallTransfer) => void,
      multiDiscLookup?: Map<string, MultiDiscTargetAssignment>,
    ): Promise<{
      nextState: ExportRowWriteState;
      detail: string;
      bytesWritten: number;
      installedSuccess: boolean;
      installedFileId: number | null;
      installedFilename: string | null;
      installedPaths: string[];
    }> => {
      if (signal.aborted) {
        throw new DOMException('Installation canceled by user.', 'AbortError');
      }

      const cfg = configRef.current;
      const activeProfile = activeDeviceProfileRef.current;
      const sanitizeFat32 = activeProfile?.romNaming?.romSanitizeFat32 ?? cfg?.romSanitizeFat32 ?? true;
      const maxFilenameLen = activeProfile?.romNaming?.romMaxFilenameLen ?? cfg?.romMaxFilenameLen ?? 0;
      const storageCfg = effectiveStorageFolderConfigRef.current;
      const discCfg = normalizeDiscExportConfig(cfg?.discExportConfig);
      const chdmanAvailable = Boolean(capabilitiesRef.current?.chdman);

      const selectedTargets = row.selectedTargetIds
        .map((id) => row.targets.find((t) => t.id === id))
        .filter((t): t is PlayableExportTarget => Boolean(t));
      const targetExpectedBytes = new Map<string, number | null>();
      for (const t of selectedTargets) {
        const willConvert = isDiscTargetEligibleForChd(row.systemName, t, discCfg, chdmanAvailable);
        // Leave CHD-eligible targets null until chdman reports the actual compressed `.chd` size
        targetExpectedBytes.set(t.id, willConvert ? null : t.sizeBytes > 0 ? t.sizeBytes : null);
      }
      const totalFiles = Math.max(
        1,
        selectedTargets.reduce((sum, t) => {
          const willConvert = isDiscTargetEligibleForChd(row.systemName, t, discCfg, chdmanAvailable);
          return sum + (t.kind === 'disc_set' && !willConvert ? Math.max(1, t.entryPaths.length) : 1);
        }, 0),
      );

      let rowBytes = 0;
      let fileIndex = 0;
      let upgradedOldName: string | null = null;
      let overwroteExisting = false;
      let lastWrittenFilename: string | null = null;
      let allSkipped = true;
      let rowFailed: string | null = null;
      const touchedFolders = new Set<string>();
      const writtenPaths = new Set<string>();

      const emitTransferUpdate = (params: {
        stage: DeviceInstallStage;
        filename: string | null;
        destinationFolder: string | null;
        currentFileBytes: number;
        currentFileTotalBytes: number | null;
        bytesPerSec: number | null;
        overridePercent?: number | null;
      }) => {
        if (!onProgress) return;
        const progress = computeRowTransferProgress({
          rowBytesCompleted: rowBytes,
          targetExpectedBytes,
          currentFileBytes: params.currentFileBytes,
          currentFileTotalBytes: params.currentFileTotalBytes,
          overridePercent: params.overridePercent,
        });
        onProgress({
          itemId: row.itemId,
          rowKey: row.rowKey,
          title: row.title,
          stage: params.stage,
          filename: params.filename,
          destinationFolder: params.destinationFolder,
          bytesWritten: progress.bytesWritten,
          totalBytes: progress.totalBytes,
          percent: progress.percent,
          bytesPerSec: params.bytesPerSec,
          fileIndex: Math.max(1, Math.min(totalFiles, fileIndex || 1)),
          totalFiles,
        });
      };

      for (const targetId of row.selectedTargetIds) {
        if (signal.aborted) {
          throw new DOMException('Installation canceled by user.', 'AbortError');
        }
        const target = row.targets.find((t) => t.id === targetId);
        if (!target) continue;

        const { folder: targetFolderRel } = resolveRowTargetCategoryAndFolder(
          row,
          target,
          storageCfg,
          filterContext,
        );
        const multiDiscAssignment = multiDiscLookup?.get(`${row.rowKey}::${targetId}`) ?? null;
        const multidiscSubpath =
          multiDiscAssignment && multiDiscAssignment.group.multidiscSubpathSegments.length > 0
            ? multiDiscAssignment.group.multidiscSubpathSegments.join('/')
            : '';
        const writeFolderRel = multidiscSubpath
          ? `${targetFolderRel}/${multidiscSubpath}`
          : targetFolderRel;
        touchedFolders.add(`/${targetFolderRel}`);

        const willConvertToChd = isDiscTargetEligibleForChd(
          row.systemName,
          target,
          discCfg,
          chdmanAvailable,
        );

        const rawDesiredName = (row.outputNamesByTargetId[targetId] || target.suggestedFilename).trim();
        const desiredWithFinalExt = willConvertToChd
          ? replaceExtensionWithChd(rawDesiredName)
          : rawDesiredName;
        const finalName = sanitizeFat32
          ? sanitizeFat32Filename(
              desiredWithFinalExt,
              maxFilenameLen,
              target.kind !== 'disc_set' || willConvertToChd,
            )
          : desiredWithFinalExt;
        const leafWrittenName =
          target.kind === 'disc_set' && !willConvertToChd
            ? finalName.replace(/\.zip$/i, '')
            : finalName;

        if (!scanCache[writeFolderRel]) {
          emitTransferUpdate({
            stage: 'scanning_device',
            filename: finalName,
            destinationFolder: writeFolderRel,
            currentFileBytes: 0,
            currentFileTotalBytes: null,
            bytesPerSec: null,
          });
          scanCache[writeFolderRel] = await scanTargetFolder(rootHandle, writeFolderRel);
          setFolderScans((prev) => ({ ...prev, [writeFolderRel]: scanCache[writeFolderRel] }));
        }
        const scan = scanCache[writeFolderRel];

        const cardStatus = findUpgradeCandidateOnCard(finalName, scan);
        if (cardStatus.exactMatch && !row.overwriteExisting) {
          targetExpectedBytes.set(targetId, 0);
          lastWrittenFilename = leafWrittenName;
          writtenPaths.add(`${writeFolderRel}/${leafWrittenName}`);
          continue;
        }
        if (cardStatus.exactMatch && row.overwriteExisting) {
          overwroteExisting = true;
        }
        allSkipped = false;

        let destDirHandle = dirCache.get(writeFolderRel) || null;
        if (!destDirHandle) {
          destDirHandle = await resolveOrCreateSubdirectory(
            rootHandle,
            writeFolderRel,
            true,
            (msg, detail) => emitSdDebug(msg, detail, true),
          );
          if (destDirHandle) {
            dirCache.set(writeFolderRel, destDirHandle);
          }
        }

        if (!destDirHandle) {
          const detail = `Could not create folder /${writeFolderRel}`;
          emitSdDebug(`Folder creation failed for "${row.title}"`, `itemId=${row.itemId}, folder=/${writeFolderRel}`, true);
          return {
            nextState: 'error',
            detail,
            bytesWritten: rowBytes,
            installedSuccess: false,
            installedFileId: null,
            installedFilename: null,
            installedPaths: [],
          };
        }

        try {
          if (willConvertToChd) {
            fileIndex += 1;
            const chdMode = resolveChdConversionMode(row.systemName, target);
            emitTransferUpdate({
              stage: 'converting_chd',
              filename: finalName,
              destinationFolder: writeFolderRel,
              currentFileBytes: 0,
              currentFileTotalBytes: null,
              bytesPerSec: null,
              overridePercent: 0,
            });
            const chdJob = await prepareAndWaitForChdJob({
              itemId: row.itemId,
              fileId: row.fileId,
              targetId: target.id,
              mode: chdMode,
              name: finalName,
              signal,
              onProgress: (snap) => {
                emitTransferUpdate({
                  stage: 'converting_chd',
                  filename: finalName,
                  destinationFolder: writeFolderRel,
                  currentFileBytes: 0,
                  currentFileTotalBytes: snap.outputBytes ?? null,
                  bytesPerSec: null,
                  overridePercent: snap.percent !== null ? Math.round(snap.percent) : null,
                });
              },
            });
            if (signal.aborted) {
              throw new DOMException('Installation canceled by user.', 'AbortError');
            }
            const compressedChdBytes =
              chdJob.outputBytes && chdJob.outputBytes > 0 ? chdJob.outputBytes : null;
            if (compressedChdBytes !== null) {
              targetExpectedBytes.set(targetId, compressedChdBytes);
            }
            const url = `/api/items/${row.itemId}/export-chd?jobId=${encodeURIComponent(chdJob.jobId)}&name=${encodeURIComponent(finalName)}`;
            let latestFileBytes = 0;
            let latestFileTotal: number | null = compressedChdBytes;
            let latestSpeed: number | null = null;
            const chdWrittenBytes = await streamHttpPayloadToSdFile(url, destDirHandle, finalName, {
              signal,
              hadExistingFile: cardStatus.exactMatch,
              expectedBytes: compressedChdBytes,
              onStage: (stage) =>
                emitTransferUpdate({
                  stage,
                  filename: finalName,
                  destinationFolder: writeFolderRel,
                  currentFileBytes: latestFileBytes,
                  currentFileTotalBytes: latestFileTotal,
                  bytesPerSec: stage === 'writing' ? latestSpeed : null,
                }),
              onProgress: (prog) => {
                latestFileBytes = prog.bytesWritten;
                latestFileTotal = prog.totalBytes;
                latestSpeed = prog.bytesPerSec;
                if (prog.totalBytes && prog.totalBytes > 0) {
                  targetExpectedBytes.set(targetId, prog.totalBytes);
                }
                emitTransferUpdate({
                  stage: 'writing',
                  filename: finalName,
                  destinationFolder: writeFolderRel,
                  currentFileBytes: prog.bytesWritten,
                  currentFileTotalBytes: prog.totalBytes,
                  bytesPerSec: prog.bytesPerSec,
                });
              },
              onDebug: (msg, detail) => emitSdDebug(msg, detail),
            });
            rowBytes += chdWrittenBytes;
            if (chdWrittenBytes > 0) {
              targetExpectedBytes.set(targetId, chdWrittenBytes);
            }
            registerWrittenEntryInScan(
              scan,
              finalName,
              'file',
              cardStatus.olderEntryName && row.replaceOlderByTargetId[targetId] !== false
                ? cardStatus.olderEntryName
                : null,
            );
          } else if (target.kind === 'disc_set') {
            const discFolderName = finalName.replace(/\.zip$/i, '');
            const discDir = await destDirHandle.getDirectoryHandle(discFolderName, { create: true });
            const discRelFolder = `${writeFolderRel}/${discFolderName}`;
            for (const entryPath of target.entryPaths) {
              if (signal.aborted) {
                throw new DOMException('Installation canceled by user.', 'AbortError');
              }
              fileIndex += 1;
              const leaf = entryPath.split('/').pop() || entryPath;
              const cleanLeaf = sanitizeFat32 ? sanitizeFat32Filename(leaf, maxFilenameLen) : leaf;
              const url = `/api/items/${row.itemId}/extract-entry?fileId=${row.fileId}&entry=${encodeURIComponent(entryPath)}&name=${encodeURIComponent(cleanLeaf)}`;
              let latestFileBytes = 0;
              let latestFileTotal: number | null = null;
              let latestSpeed: number | null = null;
              rowBytes += await streamHttpPayloadToSdFile(url, discDir, cleanLeaf, {
                signal,
                hadExistingFile: cardStatus.exactMatch,
                onStage: (stage) =>
                  emitTransferUpdate({
                    stage,
                    filename: cleanLeaf,
                    destinationFolder: discRelFolder,
                    currentFileBytes: latestFileBytes,
                    currentFileTotalBytes: latestFileTotal,
                    bytesPerSec: stage === 'writing' ? latestSpeed : null,
                  }),
                onProgress: (prog) => {
                  latestFileBytes = prog.bytesWritten;
                  latestFileTotal = prog.totalBytes;
                  latestSpeed = prog.bytesPerSec;
                  emitTransferUpdate({
                    stage: 'writing',
                    filename: cleanLeaf,
                    destinationFolder: discRelFolder,
                    currentFileBytes: prog.bytesWritten,
                    currentFileTotalBytes: prog.totalBytes,
                    bytesPerSec: prog.bytesPerSec,
                  });
                },
                onDebug: (msg, detail) => emitSdDebug(msg, detail),
              });
            }
            registerWrittenEntryInScan(
              scan,
              discFolderName,
              'directory',
              cardStatus.olderEntryName && row.replaceOlderByTargetId[targetId] !== false
                ? cardStatus.olderEntryName
                : null,
            );
          } else {
            fileIndex += 1;
            const url = `/api/items/${row.itemId}/extract-entry?fileId=${row.fileId}&entry=${encodeURIComponent(target.primaryEntry)}&name=${encodeURIComponent(finalName)}`;
            let latestFileBytes = 0;
            let latestFileTotal: number | null = target.sizeBytes > 0 ? target.sizeBytes : null;
            let latestSpeed: number | null = null;
            rowBytes += await streamHttpPayloadToSdFile(url, destDirHandle, finalName, {
              signal,
              hadExistingFile: cardStatus.exactMatch,
              expectedBytes: target.sizeBytes > 0 ? target.sizeBytes : null,
              onStage: (stage) =>
                emitTransferUpdate({
                  stage,
                  filename: finalName,
                  destinationFolder: writeFolderRel,
                  currentFileBytes: latestFileBytes,
                  currentFileTotalBytes: latestFileTotal,
                  bytesPerSec: stage === 'writing' ? latestSpeed : null,
                }),
              onProgress: (prog) => {
                latestFileBytes = prog.bytesWritten;
                latestFileTotal = prog.totalBytes;
                latestSpeed = prog.bytesPerSec;
                emitTransferUpdate({
                  stage: 'writing',
                  filename: finalName,
                  destinationFolder: writeFolderRel,
                  currentFileBytes: prog.bytesWritten,
                  currentFileTotalBytes: prog.totalBytes,
                  bytesPerSec: prog.bytesPerSec,
                });
              },
              onDebug: (msg, detail) => emitSdDebug(msg, detail),
            });
            registerWrittenEntryInScan(
              scan,
              finalName,
              'file',
              cardStatus.olderEntryName && row.replaceOlderByTargetId[targetId] !== false
                ? cardStatus.olderEntryName
                : null,
            );
          }

          lastWrittenFilename = leafWrittenName;
          writtenPaths.add(`${writeFolderRel}/${leafWrittenName}`);

          let olderEntryToRemove: string | null =
            cardStatus.olderEntryName && row.replaceOlderByTargetId[targetId] !== false
              ? cardStatus.olderEntryName
              : null;

          if (
            !olderEntryToRemove &&
            row.replaceOlderByTargetId[targetId] !== false &&
            row.previousInstalledFilename
          ) {
            const prevNameLower = row.previousInstalledFilename.trim().toLowerCase();
            if (prevNameLower && prevNameLower !== lastWrittenFilename.toLowerCase()) {
              const matchedOnCard = scan.exactNamesLower.get(prevNameLower);
              if (matchedOnCard) {
                olderEntryToRemove = matchedOnCard;
              }
            }
          }

          if (olderEntryToRemove) {
            try {
              await destDirHandle.removeEntry(olderEntryToRemove, { recursive: true });
              registerWrittenEntryInScan(
                scan,
                lastWrittenFilename,
                target.kind === 'disc_set' && !willConvertToChd ? 'directory' : 'file',
                olderEntryToRemove,
              );
              upgradedOldName = olderEntryToRemove;
            } catch (removeErr) {
              emitSdDebug(
                `Could not remove superseded file "${olderEntryToRemove}" in /${writeFolderRel}`,
                removeErr instanceof Error ? removeErr.message : String(removeErr),
                true,
              );
            }
          }
        } catch (err) {
          if (isAbortError(err)) {
            throw err;
          }
          const errDetail =
            err instanceof DOMException
              ? `${err.name}: ${err.message}`
              : err instanceof Error
                ? err.message
                : String(err);
          rowFailed = errDetail;
          emitSdDebug(
            `Write failed for "${row.title}" -> /${writeFolderRel}/${finalName}`,
            `itemId=${row.itemId}, fileId=${row.fileId}, target=${targetId}, error=${errDetail}`,
            true,
          );
        }
      }

      const folderSummary =
        touchedFolders.size > 0
          ? Array.from(touchedFolders).join(', ')
          : `/${resolveRowTargetCategoryAndFolder(row, null, storageCfg, filterContext).folder}`;
      const installedFileId = row.fileId > 0 ? row.fileId : null;
      const installedFilename = lastWrittenFilename || (row.sourceFilename !== '—' ? row.sourceFilename : null);

      const installedPaths = Array.from(writtenPaths);

      if (rowFailed) {
        return {
          nextState: 'error',
          detail: rowFailed,
          bytesWritten: rowBytes,
          installedSuccess: false,
          installedFileId: null,
          installedFilename: null,
          installedPaths: [],
        };
      }
      if (allSkipped) {
        return {
          nextState: 'skipped',
          detail: `Already on device in ${folderSummary}`,
          bytesWritten: 0,
          installedSuccess: true,
          installedFileId,
          installedFilename,
          installedPaths,
        };
      }
      if (upgradedOldName) {
        reportAchievementEvent('sd_version_upgrade');
        return {
          nextState: 'upgraded',
          detail: `Updated in ${folderSummary} (replaced ${upgradedOldName}) · ${formatBytes(rowBytes)}`,
          bytesWritten: rowBytes,
          installedSuccess: true,
          installedFileId,
          installedFilename,
          installedPaths,
        };
      }
      if (overwroteExisting) {
        reportAchievementEvent('sd_version_upgrade');
        return {
          nextState: 'upgraded',
          detail: `Updated in ${folderSummary} · ${formatBytes(rowBytes)}`,
          bytesWritten: rowBytes,
          installedSuccess: true,
          installedFileId,
          installedFilename,
          installedPaths,
        };
      }
      return {
        nextState: 'written',
        detail: `Saved to ${folderSummary} · ${formatBytes(rowBytes)}`,
        bytesWritten: rowBytes,
        installedSuccess: true,
        installedFileId,
        installedFilename,
        installedPaths,
      };
    },
    [emitSdDebug],
  );

  /**
   * Shared worker loop that drains entries from `activeRun.pendingQueue` in chunks,
   * inspecting each chunk via `/api/items/inspect-batch` and streaming selected ROMs
   * directly to the mounted storage device. Any items appended by the user while a
   * chunk is executing are picked up on the next loop iteration without interrupting
   * the current transfer.
   */
  const drainPendingExpressQueue = useCallback(
    async (params: {
      jobId: number;
      activeRun: ActiveRunControl;
      activeHandle: SdDirectoryHandle;
      fallbackFilterContext: SmartRomFilterContext;
      scanCache: Record<string, SdScanFolderResult>;
      dirCache: Map<string, SdDirectoryHandle>;
      controller: AbortController;
      unsyncedInstalledIds: Set<number>;
      unsyncedItemMeta: Record<
        number,
        { fileId?: number | null; filename?: string | null; paths?: string[] }
      >;
      flushInstalled: () => Promise<void>;
    }) => {
      const {
        jobId,
        activeRun,
        activeHandle,
        fallbackFilterContext,
        scanCache,
        dirCache,
        controller,
        unsyncedInstalledIds,
        unsyncedItemMeta,
        flushInstalled,
      } = params;

      while (activeRun.pendingQueue.length > 0) {
        if (controller.signal.aborted) {
          throw new DOMException('Installation canceled by user.', 'AbortError');
        }

        const chunkEntries = activeRun.pendingQueue.splice(0, EXPRESS_INSPECT_CHUNK_SIZE);
        const chunkIds = chunkEntries.map((entry) => entry.itemId);
        const chunkIdSet = new Set(chunkIds);
        const entryById = new Map<number, PendingExpressQueueEntry>();
        for (const qEntry of chunkEntries) {
          entryById.set(qEntry.itemId, qEntry);
        }
        const chunkLead = chunkEntries[0];

        setJob((prev) => {
          if (!prev || prev.jobId !== jobId) return prev;
          return {
            ...prev,
            currentTitle: chunkLead.meta?.title || prev.currentTitle,
            activeTransfer: {
              itemId: chunkLead.itemId,
              rowKey: `${chunkLead.itemId}-placeholder`,
              title: chunkLead.meta?.title || `Catalog Release #${chunkLead.itemId}`,
              stage: 'inspecting',
              filename: null,
              destinationFolder: null,
              bytesWritten: 0,
              totalBytes: null,
              percent: null,
              bytesPerSec: null,
              fileIndex: 1,
              totalFiles: 1,
            },
            rows: prev.rows.map((r) =>
              r.isPlaceholder && chunkIdSet.has(r.itemId)
                ? { ...r, writeState: 'inspecting', writeDetail: 'Inspecting archive...' }
                : r,
            ),
          };
        });

        const res = await fetch('/api/items/inspect-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: chunkIds }),
          signal: controller.signal,
        });
        const parsed = await readJsonSafely<{ results?: SdExportBatchItemResult[]; error?: string }>(
          res,
        );
        if (!parsed.ok || !parsed.data?.results) {
          const inspectErr = parsed.errorMessage || `Archive inspection failed (HTTP ${res.status})`;
          emitSdDebug('Express inspect-batch failed', `chunk=${chunkIds.join(',')}, ${inspectErr}`, true);
          throw new Error(inspectErr);
        }

        const expandedChunkRows: ExportQueueRow[] = [];
        const returnedIds = new Set<number>();
        for (const entry of parsed.data.results) {
          returnedIds.add(entry.itemId);
          const qEntry = entryById.get(entry.itemId);
          const itemRows = buildRowsFromInspectedItem(
            entry,
            'express',
            qEntry?.filterContext ?? fallbackFilterContext,
            {
              overwriteExisting: qEntry?.overwriteExisting ?? false,
              previousInstalledFilename: qEntry?.meta?.previousInstalledFilename ?? null,
            },
          );
          expandedChunkRows.push(...itemRows);
        }

        // Guard against any missing/deleted IDs so their placeholders don't remain stuck
        for (const qEntry of chunkEntries) {
          if (!returnedIds.has(qEntry.itemId)) {
            const missingRows = buildRowsFromInspectedItem(
              {
                itemId: qEntry.itemId,
                title: qEntry.meta?.title || `Catalog Release #${qEntry.itemId}`,
                systemName: qEntry.meta?.systemName || '',
                releaseTags: [],
                languages: [],
                regions: [],
                inspections: [],
                error: 'Release could not be found for inspection',
              },
              'express',
              qEntry.filterContext,
              {
                overwriteExisting: qEntry.overwriteExisting,
                previousInstalledFilename: qEntry.meta?.previousInstalledFilename ?? null,
              },
            );
            expandedChunkRows.push(...missingRows);
          }
        }

        // Replace chunk placeholders with real inspected rows
        setJob((prev) => {
          if (!prev || prev.jobId !== jobId) return prev;
          const nextRows: ExportQueueRow[] = [];
          const insertedItems = new Set<number>();
          for (const existing of prev.rows) {
            if (existing.isPlaceholder && chunkIdSet.has(existing.itemId)) {
              if (!insertedItems.has(existing.itemId)) {
                insertedItems.add(existing.itemId);
                nextRows.push(
                  ...expandedChunkRows.filter((er) => er.itemId === existing.itemId),
                );
              }
            } else {
              nextRows.push(existing);
            }
          }
          return { ...prev, rows: nextRows };
        });

        // Release in-flight tracking immediately for items with no writable targets (e.g. error/skipped)
        for (const itemId of chunkIds) {
          const hasWritableRow = expandedChunkRows.some(
            (r) => r.itemId === itemId && r.selectedTargetIds.length > 0,
          );
          if (!hasWritableRow) {
            activeRun.inFlightItemIds.delete(itemId);
          }
        }

        const chunkMultiDiscPlan = buildMultiDiscBatchPlan({
          rows: expandedChunkRows,
          resolveFilterContext: (r) => entryById.get(r.itemId)?.filterContext ?? fallbackFilterContext,
          storageCfg: effectiveStorageFolderConfigRef.current,
          cfg: configRef.current,
          activeProfile: activeDeviceProfileRef.current,
          chdmanAvailable: Boolean(capabilitiesRef.current?.chdman),
        });
        const chunkFailedItemIds = new Set<number>();

        // Stream each inspected row in this chunk directly to the mounted storage device
        for (let rowIdx = 0; rowIdx < expandedChunkRows.length; rowIdx += 1) {
          const row = expandedChunkRows[rowIdx];
          if (controller.signal.aborted) {
            throw new DOMException('Installation canceled by user.', 'AbortError');
          }
          if (row.selectedTargetIds.length === 0) {
            continue;
          }

          const qEntry = entryById.get(row.itemId);
          const rowFilterContext = qEntry?.filterContext ?? fallbackFilterContext;

          const outcome = await writeSingleRowToDevice(
            row,
            rowFilterContext,
            activeHandle,
            scanCache,
            dirCache,
            controller.signal,
            (transfer) => {
              const nextRowState: ExportRowWriteState =
                transfer.stage === 'scanning_device' || transfer.stage === 'inspecting'
                  ? 'inspecting'
                  : 'writing';
              const detailText =
                transfer.stage === 'scanning_device'
                  ? 'Checking device...'
                  : transfer.stage === 'extracting'
                    ? 'Extracting ROM...'
                    : transfer.stage === 'converting_chd'
                      ? transfer.percent !== null
                        ? `Converting to .chd (${transfer.percent}%)…`
                        : 'Converting to .chd…'
                      : transfer.stage === 'finalizing'
                        ? 'Finalizing on device...'
                        : transfer.totalBytes && transfer.percent !== null
                          ? `Writing ${formatBytes(transfer.bytesWritten)} / ${formatBytes(transfer.totalBytes)} (${transfer.percent}%)`
                          : transfer.bytesWritten > 0
                            ? `Writing ${formatBytes(transfer.bytesWritten)}...`
                            : 'Writing ROM...';
              setJob((prev) => {
                if (!prev || prev.jobId !== jobId) return prev;
                return {
                  ...prev,
                  currentTitle: row.title,
                  activeTransfer: transfer,
                  rows: prev.rows.map((r) =>
                    r.rowKey === row.rowKey
                      ? {
                          ...r,
                          writeState: nextRowState,
                          writeDetail: detailText,
                          bytesWritten: transfer.bytesWritten,
                        }
                      : r,
                  ),
                };
              });
            },
            chunkMultiDiscPlan?.byEntryId,
          );

          if (!outcome.installedSuccess) {
            chunkFailedItemIds.add(row.itemId);
          }

          if (outcome.installedSuccess) {
            unsyncedInstalledIds.add(row.itemId);
            const prevPaths = unsyncedItemMeta[row.itemId]?.paths || [];
            const mergedPaths = Array.from(new Set([...prevPaths, ...outcome.installedPaths]));
            unsyncedItemMeta[row.itemId] = {
              fileId: outcome.installedFileId,
              filename: outcome.installedFilename,
              paths: mergedPaths.length > 0 ? mergedPaths : undefined,
            };
          }

          const hasMoreSelectedRowsForItem = expandedChunkRows
            .slice(rowIdx + 1)
            .some((r) => r.itemId === row.itemId && r.selectedTargetIds.length > 0);

          // Write .m3u playlist(s) once all discs for this multi-disc item finish cleanly
          if (
            !hasMoreSelectedRowsForItem &&
            !chunkFailedItemIds.has(row.itemId) &&
            chunkMultiDiscPlan?.groupsByItemId.has(row.itemId)
          ) {
            const groupsForItem = chunkMultiDiscPlan.groupsByItemId.get(row.itemId) || [];
            for (const { group, targetFolderRel } of groupsForItem) {
              try {
                let consoleDir = dirCache.get(targetFolderRel) || null;
                if (!consoleDir) {
                  consoleDir = await resolveOrCreateSubdirectory(
                    activeHandle,
                    targetFolderRel,
                    true,
                    (msg, detail) => emitSdDebug(msg, detail, true),
                  );
                  if (consoleDir) dirCache.set(targetFolderRel, consoleDir);
                }
                if (consoleDir && group.m3uContent) {
                  await writeTextFileToSdCard(
                    consoleDir,
                    group.m3uFilename,
                    group.m3uContent,
                    controller.signal,
                  );
                  const extraPaths = [`${targetFolderRel}/${group.m3uFilename}`];
                  if (group.multidiscSubpathSegments.length > 0) {
                    extraPaths.push(`${targetFolderRel}/${group.multidiscSubpathSegments.join('/')}`);
                  }
                  const prevPaths = unsyncedItemMeta[row.itemId]?.paths || [];
                  unsyncedItemMeta[row.itemId] = {
                    ...(unsyncedItemMeta[row.itemId] || {}),
                    filename: group.m3uFilename,
                    paths: Array.from(new Set([...prevPaths, ...extraPaths])),
                  };
                  emitSdDebug(
                    `Generated multi-disc playlist /${targetFolderRel}/${group.m3uFilename}`,
                    `${group.entries.length} discs (${group.layout})`,
                  );
                }
              } catch (m3uErr) {
                if (isAbortError(m3uErr)) throw m3uErr;
                emitSdDebug(
                  `Failed writing .m3u playlist "${group.m3uFilename}"`,
                  m3uErr instanceof Error ? m3uErr.message : String(m3uErr),
                  true,
                );
              }
            }
          }

          const didTransferFiles =
            outcome.nextState === 'written' || outcome.nextState === 'upgraded';
          if (didTransferFiles && !hasMoreSelectedRowsForItem && unsyncedInstalledIds.size > 0) {
            setJob((prev) => {
              if (!prev || prev.jobId !== jobId) return prev;
              return {
                ...prev,
                activeTransfer:
                  prev.activeTransfer && prev.activeTransfer.rowKey === row.rowKey
                    ? {
                        ...prev.activeTransfer,
                        stage: 'finalizing',
                        percent: 100,
                        bytesPerSec: null,
                      }
                    : prev.activeTransfer,
              };
            });
            await flushInstalled();
          }

          if (!hasMoreSelectedRowsForItem) {
            activeRun.inFlightItemIds.delete(row.itemId);
          }

          setJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            return {
              ...prev,
              activeTransfer:
                prev.activeTransfer?.rowKey === row.rowKey ? null : prev.activeTransfer,
              rows: prev.rows.map((r) =>
                r.rowKey === row.rowKey
                  ? {
                      ...r,
                      writeState: outcome.nextState,
                      writeDetail: outcome.detail,
                      bytesWritten: outcome.bytesWritten,
                    }
                  : r,
              ),
            };
          });
        }

        // Commit any remaining installed flags at the end of every chunk
        await flushInstalled();
      }
    },
    [emitSdDebug, writeSingleRowToDevice],
  );

  /**
   * 2-Click Express Install (with live queue appending):
   * Prompts storage device mount if none is mounted yet, then immediately inspects
   * and streams Smart Primary ROMs asynchronously in the background. If another transfer
   * is already running on the mounted device, newly clicked items are dynamically appended
   * to the live queue instead of blocking the user.
   */
  const startExpressInstall = useCallback(
    async (
      rawItemIds: number[],
      filterContext: SmartRomFilterContext,
      knownMeta?: Map<number, BulkInstallKnownItemMeta>,
      options?: ExpressInstallOptions,
    ): Promise<boolean> => {
      const cleanIds = Array.from(
        new Set(rawItemIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)),
      );
      if (cleanIds.length === 0) return false;

      const overwriteExisting = Boolean(options?.overwriteExisting);

      // If an install transfer is already actively running on the mounted device,
      // append any new (non-in-flight) items directly into the live pending queue.
      const existingRun = activeRunRef.current;
      if (existingRun && !existingRun.closing && sdRootHandleRef.current) {
        const currentJob = jobRef.current;
        const knownInFlight = existingRun.inFlightItemIds;
        const freshIds = cleanIds.filter((id) => !knownInFlight.has(id));
        if (freshIds.length === 0) {
          setModalOpen(true);
          return false;
        }

        const entriesToPush: PendingExpressQueueEntry[] = freshIds.map((itemId) => ({
          itemId,
          overwriteExisting,
          filterContext,
          meta: knownMeta?.get(itemId),
        }));
        for (const entry of entriesToPush) {
          existingRun.inFlightItemIds.add(entry.itemId);
          existingRun.pendingQueue.push(entry);
        }

        emitSdDebug(
          `Appended ${entriesToPush.length} item(s) to live install queue`,
          `jobId=${existingRun.jobId}, ids=${freshIds.join(',')}, overwrite=${overwriteExisting}`,
        );

        const targetJobId = existingRun.jobId;
        setJob((prev) => {
          const base = prev ?? currentJob;
          if (!base || base.jobId !== targetJobId) return prev;
          const plan = planExpressQueueAppend(
            base,
            freshIds,
            filterContext,
            knownMeta,
            { overwriteExisting },
          );
          return plan.nextJob;
        });

        return true;
      }

      if (isBusy) {
        setModalOpen(true);
        return false;
      }

      let activeHandle = sdRootHandleRef.current;
      if (!activeHandle) {
        activeHandle = await promptMountSdCard();
        if (!activeHandle) {
          return false;
        }
      }

      // Re-check in case another job started while waiting on the folder picker
      if (activeRunRef.current && !activeRunRef.current.closing) {
        return startExpressInstall(cleanIds, filterContext, knownMeta, options);
      }

      const waitingForAutoConfig = Boolean(autoConfigPromiseRef.current);

      setMountError(null);
      const jobId = ++jobSeqRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const initialEntries: PendingExpressQueueEntry[] = cleanIds.map((id) => ({
        itemId: id,
        overwriteExisting,
        filterContext,
        meta: knownMeta?.get(id),
      }));
      const activeRun: ActiveRunControl = {
        jobId,
        pendingQueue: [...initialEntries],
        inFlightItemIds: new Set(cleanIds),
        closing: false,
      };
      activeRunRef.current = activeRun;

      const placeholderRows: ExportQueueRow[] = cleanIds.map((id) =>
        buildExpressPlaceholderRow(id, {
          meta: knownMeta?.get(id),
          overwriteExisting,
          waitingForAutoConfig,
        }),
      );

      const firstPlaceholder = placeholderRows[0];
      const initialJob: BulkInstallJobState = {
        jobId,
        mode: 'express',
        phase: 'running',
        itemIds: cleanIds,
        filterContext,
        rows: placeholderRows,
        currentTitle: firstPlaceholder?.title || null,
        activeTransfer: firstPlaceholder
          ? {
              itemId: firstPlaceholder.itemId,
              rowKey: firstPlaceholder.rowKey,
              title: firstPlaceholder.title,
              stage: waitingForAutoConfig ? 'scanning_device' : 'inspecting',
              filename: null,
              destinationFolder: null,
              bytesWritten: 0,
              totalBytes: null,
              percent: null,
              bytesPerSec: null,
              fileIndex: 1,
              totalFiles: 1,
            }
          : null,
        errorMessage: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      jobRef.current = initialJob;
      setJob(initialJob);

      // Run pipeline asynchronously without awaiting in the UI gesture caller
      void (async () => {
        const scanCache: Record<string, SdScanFolderResult> = {};
        const dirCache = new Map<string, SdDirectoryHandle>();
        const unsyncedInstalledIds = new Set<number>();
        const unsyncedItemMeta: Record<
          number,
          { fileId?: number | null; filename?: string | null; paths?: string[] }
        > = {};

        const flushInstalled = async () => {
          if (unsyncedInstalledIds.size === 0) return;
          const batch = Array.from(unsyncedInstalledIds);
          const metaBatch = { ...unsyncedItemMeta };
          unsyncedInstalledIds.clear();
          for (const key of Object.keys(unsyncedItemMeta)) {
            delete unsyncedItemMeta[Number(key)];
          }
          await syncInstalledIdsToServer(batch, activeHandle!.name, metaBatch);
        };

        try {
          if (autoConfigPromiseRef.current) {
            await autoConfigPromiseRef.current;
          }

          while (activeRun.pendingQueue.length > 0 && !controller.signal.aborted) {
            await drainPendingExpressQueue({
              jobId,
              activeRun,
              activeHandle: activeHandle!,
              fallbackFilterContext: filterContext,
              scanCache,
              dirCache,
              controller,
              unsyncedInstalledIds,
              unsyncedItemMeta,
              flushInstalled,
            });
            await flushInstalled();
          }

          activeRun.closing = true;
          if (activeRunRef.current === activeRun) {
            activeRunRef.current = null;
          }
          setJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  phase: 'completed',
                  currentTitle: null,
                  activeTransfer: null,
                  finishedAt: new Date().toISOString(),
                }
              : prev,
          );
        } catch (err) {
          activeRun.closing = true;
          activeRun.pendingQueue.length = 0;
          await flushInstalled();
          if (isAbortError(err) || controller.signal.aborted) {
            setJob((prev) => {
              if (!prev || prev.jobId !== jobId) return prev;
              return {
                ...prev,
                phase: 'canceled',
                currentTitle: null,
                activeTransfer: null,
                finishedAt: new Date().toISOString(),
                rows: prev.rows.map((r) =>
                  r.writeState === 'pending' ||
                  r.writeState === 'inspecting' ||
                  r.writeState === 'writing'
                    ? { ...r, writeState: 'canceled', writeDetail: 'Canceled by user' }
                    : r,
                ),
              };
            });
          } else {
            const errMsg = err instanceof Error ? err.message : String(err);
            emitSdDebug('Express SD install pipeline failed', errMsg, true);
            setJob((prev) =>
              prev && prev.jobId === jobId
                ? {
                    ...prev,
                    phase: 'error',
                    currentTitle: null,
                    activeTransfer: null,
                    errorMessage: errMsg,
                    finishedAt: new Date().toISOString(),
                  }
                : prev,
            );
          }
        } finally {
          activeRun.closing = true;
          if (activeRunRef.current === activeRun) {
            activeRunRef.current = null;
          }
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
        }
      })();

      return true;
    },
    [
      drainPendingExpressQueue,
      emitSdDebug,
      isBusy,
      promptMountSdCard,
      syncInstalledIdsToServer,
    ],
  );

  const upgradeOutdatedItems = useCallback(
    (
      rawItemIds: number[],
      filterContext: SmartRomFilterContext,
      knownMeta?: Map<number, BulkInstallKnownItemMeta>,
    ): Promise<boolean> => {
      return startExpressInstall(rawItemIds, filterContext, knownMeta, {
        overwriteExisting: true,
      });
    },
    [startExpressInstall],
  );

  /**
   * Opens the interactive Review Queue modal for granular inspection, filename editing,
   * variant picking, and Next Unresolved Multi-ROM spotlight navigation.
   */
  const openReviewQueue = useCallback(
    async (
      rawItemIds: number[],
      filterContext: SmartRomFilterContext,
      knownMeta?: Map<number, BulkInstallKnownItemMeta>,
    ) => {
      const cleanIds = Array.from(
        new Set(rawItemIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)),
      );
      if (cleanIds.length === 0) return;

      if (isBusy) {
        setModalOpen(true);
        return;
      }

      setMountError(null);
      setModalOpen(true);

      const jobId = ++jobSeqRef.current;
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const placeholderRows: ExportQueueRow[] = cleanIds.map((id) => {
        const meta = knownMeta?.get(id);
        return {
          rowKey: `${id}-placeholder`,
          itemId: id,
          fileId: 0,
          title: meta?.title || `Catalog Release #${id}`,
          systemName: meta?.systemName || '',
          releaseTags: [],
          sourceFilename: 'Inspecting archive...',
          targets: [],
          selectedTargetIds: [],
          recommendedTargetIds: [],
          smartReasonsByTargetId: {},
          isMultiChoiceItem: false,
          isPlaceholder: true,
          outputNamesByTargetId: {},
          replaceOlderByTargetId: {},
          overwriteExisting: false,
          error: null,
          patchOnly: false,
          ignoredEntriesCount: 0,
          writeState: 'inspecting',
          writeDetail: 'Inspecting...',
          bytesWritten: 0,
        };
      });

      setJob({
        jobId,
        mode: 'review',
        phase: 'inspecting',
        itemIds: cleanIds,
        filterContext,
        rows: placeholderRows,
        currentTitle: null,
        activeTransfer: null,
        errorMessage: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      });

      try {
        if (autoConfigPromiseRef.current) {
          await autoConfigPromiseRef.current;
        }
        const allTargetFolders = new Set<string>();
        const storageCfg = effectiveStorageFolderConfigRef.current;
        for (let offset = 0; offset < cleanIds.length; offset += REVIEW_INSPECT_CHUNK_SIZE) {
          if (controller.signal.aborted) {
            throw new DOMException('Inspection canceled.', 'AbortError');
          }
          const chunkIds = cleanIds.slice(offset, offset + REVIEW_INSPECT_CHUNK_SIZE);
          const chunkIdSet = new Set(chunkIds);

          const res = await fetch('/api/items/inspect-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: chunkIds }),
            signal: controller.signal,
          });
          const parsed = await readJsonSafely<{ results?: SdExportBatchItemResult[]; error?: string }>(
            res,
          );
          if (!parsed.ok || !parsed.data?.results) {
            const inspectErr = parsed.errorMessage || `Inspection failed (HTTP ${res.status})`;
            emitSdDebug('Review inspect-batch failed', `chunk=${chunkIds.join(',')}, ${inspectErr}`, true);
            throw new Error(inspectErr);
          }

          const expandedChunkRows: ExportQueueRow[] = [];
          for (const entry of parsed.data.results) {
            const built = buildRowsFromInspectedItem(entry, 'review', filterContext);
            for (const r of built) {
              if (!r.systemName) continue;
              if (r.targets.length === 0) {
                allTargetFolders.add(
                  resolveRowTargetCategoryAndFolder(r, null, storageCfg, filterContext).folder,
                );
              } else {
                for (const t of r.targets) {
                  allTargetFolders.add(
                    resolveRowTargetCategoryAndFolder(r, t, storageCfg, filterContext).folder,
                  );
                }
              }
            }
            expandedChunkRows.push(...built);
          }

          setJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            const nextRows: ExportQueueRow[] = [];
            const inserted = new Set<number>();
            for (const existing of prev.rows) {
              if (existing.isPlaceholder && chunkIdSet.has(existing.itemId)) {
                if (!inserted.has(existing.itemId)) {
                  inserted.add(existing.itemId);
                  nextRows.push(
                    ...expandedChunkRows.filter((er) => er.itemId === existing.itemId),
                  );
                }
              } else {
                nextRows.push(existing);
              }
            }
            return { ...prev, rows: nextRows };
          });
        }

        setJob((prev) =>
          prev && prev.jobId === jobId ? { ...prev, phase: 'ready' } : prev,
        );

        if (sdRootHandleRef.current && allTargetFolders.size > 0) {
          await rescanMountedSdFolders(Array.from(allTargetFolders));
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) {
          setJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  phase: 'canceled',
                  finishedAt: new Date().toISOString(),
                  rows: prev.rows.map((r) =>
                    r.isPlaceholder
                      ? { ...r, isPlaceholder: false, writeState: 'canceled', writeDetail: 'Inspection canceled' }
                      : r,
                  ),
                }
              : prev,
          );
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          setJob((prev) =>
            prev && prev.jobId === jobId
              ? { ...prev, phase: 'error', errorMessage: msg, finishedAt: new Date().toISOString() }
              : prev,
          );
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [isBusy, rescanMountedSdFolders],
  );

  /**
   * Starts streaming the currently selected targets in Review mode asynchronously,
   * allowing the user to close the modal and monitor/cancel in the background.
   */
  const startReviewWrite = useCallback(async () => {
    const currentJob = jobRef.current;
    if (!currentJob || isBusy) return;

    let activeHandle = sdRootHandleRef.current;
    if (!activeHandle) {
      activeHandle = await promptMountSdCard();
      if (!activeHandle) return;
    }

    if (autoConfigPromiseRef.current) {
      await autoConfigPromiseRef.current;
    }

    const selectedRows = currentJob.rows.filter((r) => r.selectedTargetIds.length > 0);
    if (selectedRows.length === 0) return;

    const jobId = currentJob.jobId;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const activeRun: ActiveRunControl = {
      jobId,
      pendingQueue: [],
      inFlightItemIds: new Set(selectedRows.map((r) => r.itemId)),
      closing: false,
    };
    activeRunRef.current = activeRun;

    setJob((prev) =>
      prev && prev.jobId === jobId
        ? {
            ...prev,
            phase: 'running',
            activeTransfer: null,
            errorMessage: null,
            finishedAt: null,
            rows: prev.rows.map((r) =>
              r.selectedTargetIds.length > 0
                ? { ...r, writeState: 'pending', writeDetail: 'Queued', bytesWritten: 0 }
                : r,
            ),
          }
        : prev,
    );

    void (async () => {
      const scanCache: Record<string, SdScanFolderResult> = { ...folderScans };
      const dirCache = new Map<string, SdDirectoryHandle>();
      const unsyncedInstalledIds = new Set<number>();
      const unsyncedItemMeta: Record<
        number,
        { fileId?: number | null; filename?: string | null; paths?: string[] }
      > = {};

      const flushInstalled = async () => {
        if (unsyncedInstalledIds.size === 0) return;
        const batch = Array.from(unsyncedInstalledIds);
        const metaBatch = { ...unsyncedItemMeta };
        unsyncedInstalledIds.clear();
        for (const key of Object.keys(unsyncedItemMeta)) {
          delete unsyncedItemMeta[Number(key)];
        }
        await syncInstalledIdsToServer(batch, activeHandle!.name, metaBatch);
      };

      try {
        const rawSnapshotRows = jobRef.current?.rows || currentJob.rows;
        // Clone outputNamesByTargetId and guarantee unique output filenames strictly across
        // simultaneously selected targets of the same item (in case the user manually selected
        // multiple colliding archives in Review mode).
        const snapshotRows = rawSnapshotRows.map((r) => ({
          ...r,
          outputNamesByTargetId: { ...r.outputNamesByTargetId },
        }));
        const selectedByItem = new Map<
          number,
          Array<{ row: ExportQueueRow; targetId: string; candidate: RomCollisionCandidate }>
        >();
        for (const row of snapshotRows) {
          for (const targetId of row.selectedTargetIds) {
            const t = row.targets.find((item) => item.id === targetId);
            if (!t || t.kind === 'patch_only') continue;
            const list = selectedByItem.get(row.itemId) || [];
            list.push({
              row,
              targetId,
              candidate: {
                suggestedFilename: row.outputNamesByTargetId[targetId] || t.suggestedFilename,
                extension: t.kind === 'rom' ? t.extension : '',
                omitExtension: t.kind !== 'rom',
                innerPath: t.primaryEntry || t.displayName,
                archiveFilename: row.sourceFilename,
                displayLabel: row.fileDisplayLabel || null,
              },
            });
            selectedByItem.set(row.itemId, list);
          }
        }
        for (const refs of selectedByItem.values()) {
          if (refs.length <= 1) continue;
          const resolved = disambiguateCollidingRomFilenames(
            refs.map((ref) => ref.candidate),
            {
              romSanitizeFat32: configRef.current?.romSanitizeFat32 ?? true,
              romMaxFilenameLen: configRef.current?.romMaxFilenameLen ?? 0,
            },
            { allowNumericFallback: true },
          );
          for (let i = 0; i < refs.length; i += 1) {
            refs[i].row.outputNamesByTargetId[refs[i].targetId] = resolved[i];
          }
        }
        const reviewMultiDiscPlan = buildMultiDiscBatchPlan({
          rows: snapshotRows,
          resolveFilterContext: () => currentJob.filterContext,
          storageCfg: effectiveStorageFolderConfigRef.current,
          cfg: configRef.current,
          activeProfile: activeDeviceProfileRef.current,
          chdmanAvailable: Boolean(capabilitiesRef.current?.chdman),
        });
        const reviewFailedItemIds = new Set<number>();
        let wroteOrUpgradedAny = false;
        for (let rowIdx = 0; rowIdx < snapshotRows.length; rowIdx += 1) {
          const row = snapshotRows[rowIdx];
          if (controller.signal.aborted) {
            throw new DOMException('Installation canceled by user.', 'AbortError');
          }
          if (row.selectedTargetIds.length === 0) continue;

          const outcome = await writeSingleRowToDevice(
            row,
            currentJob.filterContext,
            activeHandle!,
            scanCache,
            dirCache,
            controller.signal,
            (transfer) => {
              const nextRowState: ExportRowWriteState =
                transfer.stage === 'scanning_device' || transfer.stage === 'inspecting'
                  ? 'inspecting'
                  : 'writing';
              const detailText =
                transfer.stage === 'scanning_device'
                  ? 'Checking device...'
                  : transfer.stage === 'extracting'
                    ? 'Extracting ROM...'
                    : transfer.stage === 'converting_chd'
                      ? transfer.percent !== null
                        ? `Converting to .chd (${transfer.percent}%)…`
                        : 'Converting to .chd…'
                      : transfer.stage === 'finalizing'
                        ? 'Finalizing on device...'
                        : transfer.totalBytes && transfer.percent !== null
                          ? `Writing ${formatBytes(transfer.bytesWritten)} / ${formatBytes(transfer.totalBytes)} (${transfer.percent}%)`
                          : transfer.bytesWritten > 0
                            ? `Writing ${formatBytes(transfer.bytesWritten)}...`
                            : 'Writing ROM...';
              setJob((prev) => {
                if (!prev || prev.jobId !== jobId) return prev;
                return {
                  ...prev,
                  currentTitle: row.title,
                  activeTransfer: transfer,
                  rows: prev.rows.map((r) =>
                    r.rowKey === row.rowKey
                      ? {
                          ...r,
                          writeState: nextRowState,
                          writeDetail: detailText,
                          bytesWritten: transfer.bytesWritten,
                        }
                      : r,
                  ),
                };
              });
            },
            reviewMultiDiscPlan?.byEntryId,
          );

          const didTransferFiles =
            outcome.nextState === 'written' || outcome.nextState === 'upgraded';
          if (didTransferFiles) {
            wroteOrUpgradedAny = true;
          }
          if (!outcome.installedSuccess) {
            reviewFailedItemIds.add(row.itemId);
          }

          if (outcome.installedSuccess) {
            unsyncedInstalledIds.add(row.itemId);
            const prevPaths = unsyncedItemMeta[row.itemId]?.paths || [];
            const mergedPaths = Array.from(new Set([...prevPaths, ...outcome.installedPaths]));
            unsyncedItemMeta[row.itemId] = {
              fileId: outcome.installedFileId,
              filename: outcome.installedFilename,
              paths: mergedPaths.length > 0 ? mergedPaths : undefined,
            };
          }

          const hasMoreSelectedRowsForItem = snapshotRows
            .slice(rowIdx + 1)
            .some((r) => r.itemId === row.itemId && r.selectedTargetIds.length > 0);

          if (
            !hasMoreSelectedRowsForItem &&
            !reviewFailedItemIds.has(row.itemId) &&
            reviewMultiDiscPlan?.groupsByItemId.has(row.itemId)
          ) {
            const groupsForItem = reviewMultiDiscPlan.groupsByItemId.get(row.itemId) || [];
            for (const { group, targetFolderRel } of groupsForItem) {
              try {
                let consoleDir = dirCache.get(targetFolderRel) || null;
                if (!consoleDir) {
                  consoleDir = await resolveOrCreateSubdirectory(
                    activeHandle!,
                    targetFolderRel,
                    true,
                    (msg, detail) => emitSdDebug(msg, detail, true),
                  );
                  if (consoleDir) dirCache.set(targetFolderRel, consoleDir);
                }
                if (consoleDir && group.m3uContent) {
                  await writeTextFileToSdCard(
                    consoleDir,
                    group.m3uFilename,
                    group.m3uContent,
                    controller.signal,
                  );
                  const extraPaths = [`${targetFolderRel}/${group.m3uFilename}`];
                  if (group.multidiscSubpathSegments.length > 0) {
                    extraPaths.push(`${targetFolderRel}/${group.multidiscSubpathSegments.join('/')}`);
                  }
                  const prevPaths = unsyncedItemMeta[row.itemId]?.paths || [];
                  unsyncedItemMeta[row.itemId] = {
                    ...(unsyncedItemMeta[row.itemId] || {}),
                    filename: group.m3uFilename,
                    paths: Array.from(new Set([...prevPaths, ...extraPaths])),
                  };
                  emitSdDebug(
                    `Generated multi-disc playlist /${targetFolderRel}/${group.m3uFilename}`,
                    `${group.entries.length} discs (${group.layout})`,
                  );
                }
              } catch (m3uErr) {
                if (isAbortError(m3uErr)) throw m3uErr;
                emitSdDebug(
                  `Failed writing .m3u playlist "${group.m3uFilename}"`,
                  m3uErr instanceof Error ? m3uErr.message : String(m3uErr),
                  true,
                );
              }
            }
          }

          if (didTransferFiles && !hasMoreSelectedRowsForItem && unsyncedInstalledIds.size > 0) {
            setJob((prev) => {
              if (!prev || prev.jobId !== jobId) return prev;
              return {
                ...prev,
                activeTransfer:
                  prev.activeTransfer && prev.activeTransfer.rowKey === row.rowKey
                    ? {
                        ...prev.activeTransfer,
                        stage: 'finalizing',
                        percent: 100,
                        bytesPerSec: null,
                      }
                    : prev.activeTransfer,
              };
            });
            await flushInstalled();
          }

          if (!hasMoreSelectedRowsForItem) {
            activeRun.inFlightItemIds.delete(row.itemId);
          }

          setJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            return {
              ...prev,
              activeTransfer:
                prev.activeTransfer?.rowKey === row.rowKey ? null : prev.activeTransfer,
              rows: prev.rows.map((r) =>
                r.rowKey === row.rowKey
                  ? {
                      ...r,
                      writeState: outcome.nextState,
                      writeDetail: outcome.detail,
                      bytesWritten: outcome.bytesWritten,
                    }
                  : r,
              ),
            };
          });
        }

        // Drain any 1-click items queued by the user while this Review batch was writing
        while (activeRun.pendingQueue.length > 0 && !controller.signal.aborted) {
          wroteOrUpgradedAny = true;
          await drainPendingExpressQueue({
            jobId,
            activeRun,
            activeHandle: activeHandle!,
            fallbackFilterContext: currentJob.filterContext,
            scanCache,
            dirCache,
            controller,
            unsyncedInstalledIds,
            unsyncedItemMeta,
            flushInstalled,
          });
          await flushInstalled();
        }

        await flushInstalled();
        if (wroteOrUpgradedAny) {
          await rescanMountedSdFolders();
        }

        // Catch any items queued while rescanMountedSdFolders was running
        while (activeRun.pendingQueue.length > 0 && !controller.signal.aborted) {
          await drainPendingExpressQueue({
            jobId,
            activeRun,
            activeHandle: activeHandle!,
            fallbackFilterContext: currentJob.filterContext,
            scanCache,
            dirCache,
            controller,
            unsyncedInstalledIds,
            unsyncedItemMeta,
            flushInstalled,
          });
          await flushInstalled();
        }

        activeRun.closing = true;
        if (activeRunRef.current === activeRun) {
          activeRunRef.current = null;
        }
        setJob((prev) =>
          prev && prev.jobId === jobId
            ? {
                ...prev,
                phase: 'completed',
                currentTitle: null,
                activeTransfer: null,
                finishedAt: new Date().toISOString(),
              }
            : prev,
        );
      } catch (err) {
        activeRun.closing = true;
        activeRun.pendingQueue.length = 0;
        await flushInstalled();
        if (isAbortError(err) || controller.signal.aborted) {
          setJob((prev) => {
            if (!prev || prev.jobId !== jobId) return prev;
            return {
              ...prev,
              phase: 'canceled',
              currentTitle: null,
              activeTransfer: null,
              finishedAt: new Date().toISOString(),
              rows: prev.rows.map((r) =>
                r.writeState === 'pending' ||
                r.writeState === 'inspecting' ||
                r.writeState === 'writing'
                  ? { ...r, writeState: 'canceled', writeDetail: 'Canceled by user' }
                  : r,
              ),
            };
          });
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          emitSdDebug('Review SD install pipeline failed', msg, true);
          setJob((prev) =>
            prev && prev.jobId === jobId
              ? {
                  ...prev,
                  phase: 'error',
                  currentTitle: null,
                  activeTransfer: null,
                  errorMessage: msg,
                  finishedAt: new Date().toISOString(),
                }
              : prev,
          );
        }
      } finally {
        activeRun.closing = true;
        if (activeRunRef.current === activeRun) {
          activeRunRef.current = null;
        }
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    })();
  }, [
    drainPendingExpressQueue,
    emitSdDebug,
    folderScans,
    isBusy,
    promptMountSdCard,
    rescanMountedSdFolders,
    syncInstalledIdsToServer,
    writeSingleRowToDevice,
  ]);

  const cancelInstall = useCallback(() => {
    if (!abortControllerRef.current) return;
    if (activeRunRef.current) {
      activeRunRef.current.closing = true;
      activeRunRef.current.pendingQueue.length = 0;
    }
    setJob((prev) => (prev ? { ...prev, phase: 'canceling' } : prev));
    abortControllerRef.current.abort();
  }, []);

  const dismissJob = useCallback(() => {
    if (isBusy) return;
    setJob(null);
    setModalOpen(false);
  }, [isBusy]);

  const toggleTargetSelection = useCallback((rowKey: string, targetId: string) => {
    setJob((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((row) => {
          if (row.rowKey !== rowKey) return row;
          const exists = row.selectedTargetIds.includes(targetId);
          const nextIds = exists
            ? row.selectedTargetIds.filter((id) => id !== targetId)
            : [...row.selectedTargetIds, targetId];
          return { ...row, selectedTargetIds: nextIds };
        }),
      };
    });
  }, []);

  const selectAllVariantsForRow = useCallback((rowKey: string) => {
    setJob((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((row) =>
          row.rowKey === rowKey ? { ...row, selectedTargetIds: row.targets.map((t) => t.id) } : row,
        ),
      };
    });
  }, []);

  /**
   * Resolves all unresolved multi-ROM items in Review mode using Smart Primary
   * (latest version + active Catalog/Sync context).
   */
  const autoPickSmartPrimaries = useCallback(() => {
    setJob((prev) => {
      if (!prev) return prev;
      // Group rows by itemId so we only auto-pick items that currently have 0 targets selected
      const selectedCountByItem = new Map<number, number>();
      for (const r of prev.rows) {
        selectedCountByItem.set(
          r.itemId,
          (selectedCountByItem.get(r.itemId) || 0) + r.selectedTargetIds.length,
        );
      }

      return {
        ...prev,
        rows: prev.rows.map((row) => {
          if (!row.isMultiChoiceItem) return row;
          if ((selectedCountByItem.get(row.itemId) || 0) > 0) return row;
          return {
            ...row,
            selectedTargetIds: [...row.recommendedTargetIds],
          };
        }),
      };
    });
  }, []);

  /**
   * Switches a game cleanly to a single chosen version/variant across all of its archive rows.
   */
  const selectOnlyTargetForItem = useCallback(
    (itemId: number, rowKey: string, targetId: string) => {
      setJob((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          rows: prev.rows.map((row) => {
            if (row.itemId !== itemId) return row;
            if (row.rowKey === rowKey) {
              return { ...row, selectedTargetIds: [targetId] };
            }
            return { ...row, selectedTargetIds: [] };
          }),
        };
      });
    },
    [],
  );

  /**
   * Toggles an entire game on or off in the install queue. When re-enabling a game,
   * restores its Smart Recommended version(s) (or first playable target).
   */
  const toggleGameIncluded = useCallback((itemId: number) => {
    setJob((prev) => {
      if (!prev) return prev;
      const itemRows = prev.rows.filter((r) => r.itemId === itemId);
      const currentlyIncluded = itemRows.some((r) => r.selectedTargetIds.length > 0);
      if (currentlyIncluded) {
        return {
          ...prev,
          rows: prev.rows.map((row) =>
            row.itemId === itemId ? { ...row, selectedTargetIds: [] } : row,
          ),
        };
      }
      const hasAnyRecommended = itemRows.some((r) => r.recommendedTargetIds.length > 0);
      let assignedFallback = false;
      return {
        ...prev,
        rows: prev.rows.map((row) => {
          if (row.itemId !== itemId) return row;
          if (hasAnyRecommended) {
            return { ...row, selectedTargetIds: [...row.recommendedTargetIds] };
          }
          if (!assignedFallback && row.targets.length > 0) {
            assignedFallback = true;
            return { ...row, selectedTargetIds: [row.targets[0].id] };
          }
          return { ...row, selectedTargetIds: [] };
        }),
      };
    });
  }, []);

  /**
   * Selects or deselects every installable game in the queue.
   */
  const setAllGamesIncluded = useCallback((included: boolean) => {
    setJob((prev) => {
      if (!prev) return prev;
      if (!included) {
        return {
          ...prev,
          rows: prev.rows.map((row) => ({ ...row, selectedTargetIds: [] })),
        };
      }
      const hasRecommendedByItem = new Map<number, boolean>();
      for (const r of prev.rows) {
        if (r.recommendedTargetIds.length > 0) {
          hasRecommendedByItem.set(r.itemId, true);
        }
      }
      const fallbackAssigned = new Set<number>();
      return {
        ...prev,
        rows: prev.rows.map((row) => {
          if (row.targets.length === 0) return row;
          if (hasRecommendedByItem.get(row.itemId)) {
            return { ...row, selectedTargetIds: [...row.recommendedTargetIds] };
          }
          if (!fallbackAssigned.has(row.itemId)) {
            fallbackAssigned.add(row.itemId);
            return { ...row, selectedTargetIds: [row.targets[0].id] };
          }
          return { ...row, selectedTargetIds: [] };
        }),
      };
    });
  }, []);

  /**
   * Unchecks a specific set of games (e.g., games already present on the mounted storage device).
   */
  const excludeItemIds = useCallback((itemIds: Set<number>) => {
    if (itemIds.size === 0) return;
    setJob((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((row) =>
          itemIds.has(row.itemId) ? { ...row, selectedTargetIds: [] } : row,
        ),
      };
    });
  }, []);

  const resetItemToRecommended = useCallback((itemId: number) => {
    setJob((prev) => {
      if (!prev) return prev;
      const itemRows = prev.rows.filter((r) => r.itemId === itemId);
      const hasAnyRecommended = itemRows.some((r) => r.recommendedTargetIds.length > 0);
      let assignedFallback = false;
      return {
        ...prev,
        rows: prev.rows.map((row) => {
          if (row.itemId !== itemId) return row;
          if (hasAnyRecommended) {
            return { ...row, selectedTargetIds: [...row.recommendedTargetIds] };
          }
          if (!assignedFallback && row.targets.length > 0) {
            assignedFallback = true;
            return { ...row, selectedTargetIds: [row.targets[0].id] };
          }
          return { ...row, selectedTargetIds: [] };
        }),
      };
    });
  }, []);

  const updateRowTargetName = useCallback((rowKey: string, targetId: string, nextName: string) => {
    setJob((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        rows: prev.rows.map((row) =>
          row.rowKey === rowKey
            ? { ...row, outputNamesByTargetId: { ...row.outputNamesByTargetId, [targetId]: nextName } }
            : row,
        ),
      };
    });
  }, []);

  const metrics = useMemo<BulkInstallMetrics>(() => {
    if (!job) {
      return {
        totalItems: 0,
        completedItems: 0,
        writtenItems: 0,
        upgradedItems: 0,
        skippedItems: 0,
        failedItems: 0,
        canceledItems: 0,
        totalBytesWritten: 0,
        progressPercent: 0,
      };
    }

    const rowsByItem = new Map<number, ExportQueueRow[]>();
    let totalBytesWritten = 0;
    for (const r of job.rows) {
      totalBytesWritten += r.bytesWritten || 0;
      const list = rowsByItem.get(r.itemId) || [];
      list.push(r);
      rowsByItem.set(r.itemId, list);
    }

    let completedItems = 0;
    let writtenItems = 0;
    let upgradedItems = 0;
    let skippedItems = 0;
    let failedItems = 0;
    let canceledItems = 0;

    for (const itemId of job.itemIds) {
      const itemRows = rowsByItem.get(itemId) || [];
      if (itemRows.length === 0) continue;

      const activeRows = itemRows.filter(
        (r) =>
          r.isPlaceholder ||
          r.selectedTargetIds.length > 0 ||
          r.writeState === 'error' ||
          r.writeState === 'skipped' ||
          r.writeState === 'canceled',
      );
      const checkSet = activeRows.length > 0 ? activeRows : itemRows;

      const stillRunning = checkSet.some(
        (r) =>
          r.writeState === 'pending' ||
          r.writeState === 'inspecting' ||
          r.writeState === 'writing',
      );
      if (stillRunning) continue;

      completedItems += 1;
      if (checkSet.some((r) => r.writeState === 'upgraded')) {
        upgradedItems += 1;
      } else if (checkSet.some((r) => r.writeState === 'written')) {
        writtenItems += 1;
      } else if (checkSet.some((r) => r.writeState === 'error')) {
        failedItems += 1;
      } else if (checkSet.some((r) => r.writeState === 'canceled')) {
        canceledItems += 1;
      } else {
        skippedItems += 1;
      }
    }

    const totalItems = job.itemIds.length;
    const active = job.activeTransfer;
    const activeFraction =
      active &&
      (job.phase === 'running' || job.phase === 'canceling') &&
      completedItems < totalItems
        ? active.stage === 'finalizing'
          ? 0.99
          : active.percent !== null
            ? Math.min(0.99, Math.max(0, active.percent / 100))
            : 0
        : 0;
    const progressPercent =
      totalItems > 0
        ? Math.min(100, Math.round(((completedItems + activeFraction) / totalItems) * 100))
        : 0;

    return {
      totalItems,
      completedItems,
      writtenItems,
      upgradedItems,
      skippedItems,
      failedItems,
      canceledItems,
      totalBytesWritten,
      progressPercent,
    };
  }, [job]);

  return {
    sdRootHandle,
    setSdRootHandle: applyMountedHandle,
    promptMountSdCard,
    mountError,
    clearMountError: () => setMountError(null),
    markerWriteNotice,
    clearMarkerWriteNotice: () => setMarkerWriteNotice(null),
    pendingDeviceIdentification,
    identifyingDeviceBusy,
    confirmNewDeviceIdentification,
    confirmLinkDeviceIdentification,
    cancelDeviceIdentification,
    stampActiveDeviceMarker,
    deviceProfiles,
    activeDeviceProfile,
    activeDeviceName,
    rememberedHandles,
    lastRememberedHandle,
    reconnectingDeviceId,
    reconnectStoredDevice,
    verifyActiveHandleLiveness,
    refreshDeviceProfiles,
    renameDeviceProfile,
    saveDeviceProfileSettings,
    deleteDeviceProfile,
    uninstallingItemIds,
    uninstallProgress,
    uninstallItemsFromMountedDevice,
    uninstallIdsFromMountedDevice,
    cancelUninstall,
    autoConfigPhase,
    autoConfigProgress,
    autoConfigResult,
    autoConfigError,
    autoConfigChosenPaths,
    autoConfigIncludeSubfolders,
    effectiveStorageFolderConfig,
    chdmanAvailable: Boolean(capabilities?.chdman),
    rescanAutoConfigure: () => {
      if (sdRootHandleRef.current) {
        return runDeviceAutoConfigure(sdRootHandleRef.current, mountSeqRef.current);
      }
      return Promise.resolve(null);
    },
    cancelAutoConfigure: () => {
      autoConfigAbortRef.current?.abort();
      autoConfigAbortRef.current = null;
      setAutoConfigPhase('idle');
    },
    setAutoConfigCandidatePath: (slug: string, relativePath: string) => {
      setAutoConfigChosenPaths((prev) => ({
        ...prev,
        [slug]: relativePath,
      }));
    },
    setAutoConfigIncludeSubfolders,
    modalOpen,
    openModal: () => setModalOpen(true),
    closeModal: () => setModalOpen(false),
    job,
    metrics,
    isBusy,
    canAppendToQueue,
    folderScans,
    scanningCard,
    rescanMountedSdFolders,
    startExpressInstall,
    upgradeOutdatedItems,
    openReviewQueue,
    startReviewWrite,
    cancelInstall,
    dismissJob,
    toggleTargetSelection,
    selectAllVariantsForRow,
    selectOnlyTargetForItem,
    toggleGameIncluded,
    setAllGamesIncluded,
    excludeItemIds,
    resetItemToRecommended,
    autoPickSmartPrimaries,
    updateRowTargetName,
    subscribeItemsInstalled,
  };
}

export type BulkStorageInstallerController = ReturnType<typeof useBulkStorageInstaller>;
