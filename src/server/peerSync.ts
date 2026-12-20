import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  applyAdditiveCurationMerge,
  exportPeerCurationSnapshot,
  getInternalConfig,
  getPeerFileRecordById,
  getPeerReleaseAssetRecordById,
  getPeerSyncTokenState,
  listDownloadedReleasesForPeerManifestAsync,
  listLocalDownloadedIndexForPeerDiff,
  previewAdditiveCurationMerge,
  saveDiscoveredSystems,
  setLastPeerUrl,
  upsertCatalogRelease,
  upsertReleaseFile,
} from './db.ts';
import { canonicalizeSystemSlug } from '../shared/systemCatalog.ts';
import {
  canonicalizePeerRemoteUrl,
  createIdlePeerPullStatus,
  validateAndNormalizePeerUrl,
  type PeerManifestFile,
  type PeerManifestRelease,
  type PeerManifestResponse,
  type PeerPreviewResponse,
  type PeerPullStatusSnapshot,
  type PeerSystemDiffSummary,
} from '../shared/peerSync.ts';
import type { ReleaseMetadata } from './types.ts';

function isStrictlyInsideDir(candidatePath: string, rootDir: string): boolean {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedRoot = path.resolve(rootDir);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  return resolvedCandidate.startsWith(prefix);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function extractBearerToken(authHeader: string | undefined, fallbackHeader?: string | undefined): string {
  if (typeof authHeader === 'string') {
    const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  if (typeof fallbackHeader === 'string' && fallbackHeader.trim()) {
    return fallbackHeader.trim();
  }
  return '';
}

export function verifyPeerRequestAuth(
  headers: { authorization?: string; 'x-rgt-peer-token'?: string },
  options?: { requireToken?: boolean },
): { ok: true; tokenAuthenticated: boolean } | { ok: false; status: number; error: string } {
  const tokenState = getPeerSyncTokenState();
  const requireToken = options?.requireToken === true;

  if (requireToken && !tokenState.hasToken) {
    return {
      ok: false,
      status: 403,
      error:
        'Remote source cleanup is disabled until a Peer Pairing Token is configured on this instance.',
    };
  }

  if (!tokenState.hasToken) {
    return { ok: true, tokenAuthenticated: false };
  }

  const provided = extractBearerToken(headers.authorization, headers['x-rgt-peer-token']);
  if (!provided || !timingSafeStringEqual(provided, tokenState.token)) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid or missing Peer Pairing Token.',
    };
  }

  return { ok: true, tokenAuthenticated: true };
}

export function hasValidPeerBearerToken(headers: {
  authorization?: string;
  'x-rgt-peer-token'?: string;
}): boolean {
  const tokenState = getPeerSyncTokenState();
  if (!tokenState.hasToken) return false;
  const provided = extractBearerToken(headers.authorization, headers['x-rgt-peer-token']);
  if (!provided) return false;
  return timingSafeStringEqual(provided, tokenState.token);
}

// Small in-memory SHA-256 cache on source instances so post-stream verification
// avoids a redundant second disk read on multi-GB ROMs.
const MAX_SHA256_CACHE_ENTRIES = 256;
const fileSha256Cache = new Map<string, string>();

function sha256CacheKey(absPath: string, size: number, mtimeMs: number): string {
  return `${absPath}|${size}|${Math.round(mtimeMs)}`;
}

export function rememberStreamedFileSha256(
  absPath: string,
  size: number,
  mtimeMs: number,
  digestHex: string,
): void {
  const key = sha256CacheKey(absPath, size, mtimeMs);
  if (fileSha256Cache.has(key)) {
    fileSha256Cache.delete(key);
  }
  fileSha256Cache.set(key, digestHex);
  while (fileSha256Cache.size > MAX_SHA256_CACHE_ENTRIES) {
    const oldest = fileSha256Cache.keys().next().value;
    if (oldest !== undefined) {
      fileSha256Cache.delete(oldest);
    } else {
      break;
    }
  }
}

export async function getOrComputeFileSha256(
  absPath: string,
  size: number,
  mtimeMs: number,
): Promise<string> {
  const key = sha256CacheKey(absPath, size, mtimeMs);
  const cached = fileSha256Cache.get(key);
  if (cached) return cached;

  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(absPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve());
    stream.on('error', (err) => reject(err));
  });
  const digest = hash.digest('hex');
  rememberStreamedFileSha256(absPath, size, mtimeMs, digest);
  return digest;
}

export async function buildLocalPeerManifest(appVersion: string): Promise<PeerManifestResponse> {
  const cfg = getInternalConfig();
  const tokenState = getPeerSyncTokenState();
  const { releases, totalBytes } = await listDownloadedReleasesForPeerManifestAsync(cfg.downloadDir);
  const curation = exportPeerCurationSnapshot();
  const instanceName =
    String(process.env.RGT_INSTANCE_NAME || os.hostname() || 'rgt-sync').trim() || 'rgt-sync';

  return {
    protocol: 'rgt-sync-peer-v1',
    instanceName,
    appVersion,
    generatedAt: new Date().toISOString(),
    tokenProtected: tokenState.hasToken,
    canRemoteEvict: tokenState.hasToken,
    totalDownloadedReleases: releases.length,
    totalBytes,
    releases,
    curation,
  };
}

export async function resolvePeerDownloadFile(fileId: number): Promise<
  | { ok: true; absPath: string; filename: string; sizeBytes: number; mtimeMs: number }
  | { ok: false; status: number; error: string }
> {
  if (!Number.isInteger(fileId) || fileId <= 0) {
    return { ok: false, status: 400, error: 'Invalid file ID.' };
  }
  const rec = getPeerFileRecordById(fileId);
  if (!rec || (rec.status !== 'downloaded' && rec.status !== 'skipped')) {
    return { ok: false, status: 404, error: 'Downloaded file not found on this peer.' };
  }
  const root = path.resolve(getInternalConfig().downloadDir);
  const resolved = path.resolve(rec.localPath);
  if (!isStrictlyInsideDir(resolved, root)) {
    return { ok: false, status: 403, error: 'File path is outside the mirror directory.' };
  }
  try {
    const [realRoot, realFile] = await Promise.all([
      fs.promises.realpath(root),
      fs.promises.realpath(resolved),
    ]);
    if (!isStrictlyInsideDir(realFile, realRoot)) {
      return { ok: false, status: 403, error: 'Resolved file path is outside the mirror directory.' };
    }
    const st = await fs.promises.stat(realFile);
    if (!st.isFile() || st.size <= 0) {
      return { ok: false, status: 404, error: 'File is missing or empty on disk.' };
    }
    return {
      ok: true,
      absPath: realFile,
      filename: rec.filename || path.basename(realFile),
      sizeBytes: st.size,
      mtimeMs: st.mtimeMs,
    };
  } catch {
    return { ok: false, status: 404, error: 'File not found on disk.' };
  }
}

export async function resolvePeerAssetFile(
  releaseId: number,
  kind: 'metadata' | 'cover' | 'screenshot',
  name?: string,
): Promise<
  | { ok: true; absPath: string; filename: string; contentType: string; sizeBytes: number }
  | { ok: false; status: number; error: string }
> {
  if (!Number.isInteger(releaseId) || releaseId <= 0) {
    return { ok: false, status: 400, error: 'Invalid release ID.' };
  }
  const rec = getPeerReleaseAssetRecordById(releaseId);
  if (!rec) {
    return { ok: false, status: 404, error: 'Release not found on this peer.' };
  }

  const root = path.resolve(getInternalConfig().downloadDir);
  const relDir = path.resolve(rec.localPath);
  if (!isStrictlyInsideDir(relDir, root)) {
    return { ok: false, status: 403, error: 'Release path is outside the mirror directory.' };
  }

  let candidate: string | null = null;
  if (kind === 'metadata') {
    candidate = path.join(relDir, 'metadata.json');
  } else if (kind === 'cover') {
    candidate = rec.coverLocalPath ? path.resolve(rec.coverLocalPath) : null;
  } else if (kind === 'screenshot') {
    const safeName = path.basename(String(name || '').trim());
    if (!safeName || safeName === '.' || safeName === '..') {
      return { ok: false, status: 400, error: 'Invalid screenshot filename.' };
    }
    const matched = rec.screenshotLocalPaths.find(
      (s) => path.basename(s).toLowerCase() === safeName.toLowerCase(),
    );
    candidate = matched ? path.resolve(matched) : path.join(relDir, 'screenshots', safeName);
  }

  if (!candidate || !isStrictlyInsideDir(candidate, root)) {
    return { ok: false, status: 404, error: 'Asset not available.' };
  }

  try {
    const [realRoot, realAsset] = await Promise.all([
      fs.promises.realpath(root),
      fs.promises.realpath(candidate),
    ]);
    if (!isStrictlyInsideDir(realAsset, realRoot)) {
      return { ok: false, status: 403, error: 'Asset resolves outside mirror directory.' };
    }
    const st = await fs.promises.stat(realAsset);
    if (!st.isFile() || st.size <= 0) {
      return { ok: false, status: 404, error: 'Asset file missing or empty.' };
    }
    const ext = path.extname(realAsset).toLowerCase();
    const contentType =
      ext === '.json'
        ? 'application/json; charset=utf-8'
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.gif'
              ? 'image/gif'
              : 'image/jpeg';
    return {
      ok: true,
      absPath: realAsset,
      filename: path.basename(realAsset),
      contentType,
      sizeBytes: st.size,
    };
  } catch {
    return { ok: false, status: 404, error: 'Asset not found on disk.' };
  }
}

function sanitizePathSegment(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/[/\\:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+$/, '')
    .trim();
  return cleaned || fallback;
}

interface PlannedPeerReleasePull {
  peerRelease: PeerManifestRelease;
  missingFiles: PeerManifestFile[];
  missingBytes: number;
}

function computePeerReleaseDiff(
  manifest: PeerManifestResponse,
  systemFilter?: ReadonlySet<string> | null,
): {
  planned: PlannedPeerReleasePull[];
  alreadyPresentReleases: number;
  missingFilesCount: number;
  missingBytesTotal: number;
  systems: PeerSystemDiffSummary[];
  incomingReleaseUrls: Set<string>;
} {
  const localIndex = listLocalDownloadedIndexForPeerDiff();
  const planned: PlannedPeerReleasePull[] = [];
  let alreadyPresentReleases = 0;
  let missingFilesCount = 0;
  let missingBytesTotal = 0;
  const incomingReleaseUrls = new Set<string>();

  const systemMap = new Map<string, PeerSystemDiffSummary>();
  const ensureSystem = (sys: string): PeerSystemDiffSummary => {
    let entry = systemMap.get(sys);
    if (!entry) {
      entry = {
        systemName: sys,
        missingReleases: 0,
        missingFiles: 0,
        missingBytes: 0,
        alreadyPresentReleases: 0,
      };
      systemMap.set(sys, entry);
    }
    return entry;
  };

  for (const peerRel of manifest.releases) {
    const sys = canonicalizeSystemSlug(peerRel.systemName) || peerRel.systemName || 'uncategorized';
    if (systemFilter && systemFilter.size > 0 && !systemFilter.has(sys)) {
      continue;
    }

    const canonUrl = canonicalizePeerRemoteUrl(peerRel.remoteUrl);
    const localEntry = canonUrl ? localIndex.get(canonUrl) : undefined;
    const missingFiles: PeerManifestFile[] = [];
    let relMissingBytes = 0;

    for (const pf of peerRel.files) {
      const existingFile = localEntry?.downloadedFilesByLower.get(pf.filename.toLowerCase());
      if (existingFile && existingFile.fileSizeBytes > 0) {
        // Also verify file is still on disk when possible (quick sync stat)
        let onDisk = false;
        try {
          onDisk = fs.statSync(existingFile.localPath).size > 0;
        } catch {
          onDisk = false;
        }
        if (onDisk) continue;
      }
      missingFiles.push(pf);
      relMissingBytes += pf.fileSizeBytes;
    }

    const sysSummary = ensureSystem(sys);
    if (missingFiles.length === 0) {
      alreadyPresentReleases += 1;
      sysSummary.alreadyPresentReleases += 1;
      continue;
    }

    planned.push({
      peerRelease: peerRel,
      missingFiles,
      missingBytes: relMissingBytes,
    });
    if (canonUrl) incomingReleaseUrls.add(canonUrl);
    missingFilesCount += missingFiles.length;
    missingBytesTotal += relMissingBytes;
    sysSummary.missingReleases += 1;
    sysSummary.missingFiles += missingFiles.length;
    sysSummary.missingBytes += relMissingBytes;
  }

  const systems = Array.from(systemMap.values())
    .filter((s) => s.missingReleases > 0)
    .sort((a, b) => {
      if (b.missingReleases !== a.missingReleases) return b.missingReleases - a.missingReleases;
      return a.systemName.localeCompare(b.systemName);
    });

  return {
    planned,
    alreadyPresentReleases,
    missingFilesCount,
    missingBytesTotal,
    systems,
    incomingReleaseUrls,
  };
}

function buildPeerAuthHeaders(peerToken?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  const cleanToken = String(peerToken || '').trim();
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }
  return headers;
}

async function fetchPeerManifest(
  normalizedPeerUrl: string,
  peerToken?: string,
  signal?: AbortSignal,
): Promise<PeerManifestResponse> {
  const url = `${normalizedPeerUrl}/api/peer/manifest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildPeerAuthHeaders(peerToken),
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      let msg = 'Peer rejected authorization. Check your Peer Pairing Token.';
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) msg = body.error;
      } catch {
        // Keep default message
      }
      throw new Error(msg);
    }
    if (!res.ok) {
      throw new Error(`Peer returned HTTP ${res.status} when reading manifest.`);
    }
    const payload = (await res.json()) as Partial<PeerManifestResponse>;
    if (!payload || payload.protocol !== 'rgt-sync-peer-v1' || !Array.isArray(payload.releases)) {
      throw new Error(
        'Target URL did not respond with a valid rgt-sync peer manifest (ensure both instances run v1.69.0+).',
      );
    }
    return payload as PeerManifestResponse;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        signal?.aborted
          ? 'Peer sync canceled.'
          : `Timed out connecting to peer at ${normalizedPeerUrl}.`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

export class PeerSyncCoordinator {
  private status: PeerPullStatusSnapshot = createIdlePeerPullStatus();
  private abortController: AbortController | null = null;
  private jobCounter = 0;

  getStatus(): PeerPullStatusSnapshot {
    return {
      ...this.status,
      curationMerged: this.status.curationMerged ? { ...this.status.curationMerged } : null,
      failures: [...this.status.failures],
    };
  }

  isRunning(): boolean {
    return (
      this.status.phase === 'connecting' ||
      this.status.phase === 'pulling' ||
      this.status.phase === 'merging'
    );
  }

  async previewPeer(peerUrlRaw: string, peerToken?: string): Promise<PeerPreviewResponse> {
    const validated = validateAndNormalizePeerUrl(peerUrlRaw);
    if (!validated.ok) {
      throw new Error(validated.error);
    }

    const manifest = await fetchPeerManifest(validated.url, peerToken);
    try {
      setLastPeerUrl(validated.url);
    } catch {
      // Non-fatal persistence miss
    }

    const diff = computePeerReleaseDiff(manifest);
    const curation = previewAdditiveCurationMerge(manifest.curation, diff.incomingReleaseUrls);

    return {
      peerUrl: validated.url,
      instanceName: manifest.instanceName,
      appVersion: manifest.appVersion,
      tokenProtected: manifest.tokenProtected,
      canRemoteEvict: manifest.canRemoteEvict,
      totalPeerReleases: manifest.releases.length,
      alreadyPresentReleases: diff.alreadyPresentReleases,
      missingReleases: diff.planned.length,
      missingFiles: diff.missingFilesCount,
      missingBytes: diff.missingBytesTotal,
      systems: diff.systems,
      sampleReleases: diff.planned.slice(0, 12).map((p) => ({
        id: p.peerRelease.id,
        title: p.peerRelease.title,
        systemName:
          canonicalizeSystemSlug(p.peerRelease.systemName) || p.peerRelease.systemName,
        fileCount: p.missingFiles.length,
        bytes: p.missingBytes,
      })),
      curation,
    };
  }

  cancelPull(): { canceled: boolean; status: PeerPullStatusSnapshot } {
    if (!this.isRunning() || !this.abortController) {
      return { canceled: false, status: this.getStatus() };
    }
    this.abortController.abort();
    return { canceled: true, status: this.getStatus() };
  }

  async startPeerPull(params: {
    peerUrl: string;
    peerToken?: string;
    systems?: string[];
    mergeCuration: boolean;
    freeSourceSpace: boolean;
    onStatusChange: (status: PeerPullStatusSnapshot) => void;
    onCatalogUpdated: (reason: string) => void;
    onLog: (level: 'info' | 'warn' | 'error' | 'download', message: string, detail?: string) => void;
    assertDiskHeadroom: (requiredBytes: number) => Promise<void>;
  }): Promise<PeerPullStatusSnapshot> {
    if (this.isRunning()) {
      throw new Error('A peer pull transfer is already in progress.');
    }

    const validated = validateAndNormalizePeerUrl(params.peerUrl);
    if (!validated.ok) {
      throw new Error(validated.error);
    }

    const jobId = ++this.jobCounter;
    const controller = new AbortController();
    this.abortController = controller;

    this.status = {
      ...createIdlePeerPullStatus(),
      jobId,
      phase: 'connecting',
      peerUrl: validated.url,
      startedAt: new Date().toISOString(),
      mergeCuration: params.mergeCuration,
      freeSourceSpace: params.freeSourceSpace,
    };
    params.onStatusChange(this.getStatus());

    // Fetch manifest up front so immediate auth/connectivity errors return synchronously to HTTP caller
    let manifest: PeerManifestResponse;
    try {
      manifest = await fetchPeerManifest(validated.url, params.peerToken, controller.signal);
    } catch (err) {
      this.abortController = null;
      this.status = {
        ...this.status,
        phase: 'failed',
        finishedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      params.onStatusChange(this.getStatus());
      throw err;
    }

    if (params.freeSourceSpace && !manifest.canRemoteEvict) {
      this.abortController = null;
      const errMsg =
        'Cannot enable Free space on source: the source instance does not have a Peer Pairing Token configured.';
      this.status = {
        ...this.status,
        phase: 'failed',
        finishedAt: new Date().toISOString(),
        error: errMsg,
      };
      params.onStatusChange(this.getStatus());
      throw new Error(errMsg);
    }

    try {
      setLastPeerUrl(validated.url);
    } catch {
      // Non-fatal
    }

    const systemSet =
      Array.isArray(params.systems) && params.systems.length > 0
        ? new Set(
            params.systems
              .map((s) => canonicalizeSystemSlug(String(s || '').trim()) || String(s || '').trim())
              .filter(Boolean),
          )
        : null;

    const diff = computePeerReleaseDiff(manifest, systemSet);

    this.status = {
      ...this.status,
      phase: 'pulling',
      peerName: manifest.instanceName,
      totalReleases: diff.planned.length,
      skippedReleases: diff.alreadyPresentReleases,
      totalFiles: diff.missingFilesCount,
      totalBytes: diff.missingBytesTotal,
    };
    params.onStatusChange(this.getStatus());

    params.onLog(
      'info',
      `Peer Pull #${jobId} started from ${manifest.instanceName} (${validated.url}): ${diff.planned.length} release(s), ${diff.missingFilesCount} file(s)`,
      params.freeSourceSpace ? 'Mode: Move (verified source cleanup enabled)' : 'Mode: Copy',
    );

    // Run transfer asynchronously in background
    void this.executePullLoopAsync({
      jobId,
      peerUrl: validated.url,
      peerToken: params.peerToken,
      manifest,
      planned: diff.planned,
      mergeCuration: params.mergeCuration,
      freeSourceSpace: params.freeSourceSpace,
      signal: controller.signal,
      onStatusChange: params.onStatusChange,
      onCatalogUpdated: params.onCatalogUpdated,
      onLog: params.onLog,
      assertDiskHeadroom: params.assertDiskHeadroom,
    });

    return this.getStatus();
  }

  private async executePullLoopAsync(ctx: {
    jobId: number;
    peerUrl: string;
    peerToken?: string;
    manifest: PeerManifestResponse;
    planned: PlannedPeerReleasePull[];
    mergeCuration: boolean;
    freeSourceSpace: boolean;
    signal: AbortSignal;
    onStatusChange: (status: PeerPullStatusSnapshot) => void;
    onCatalogUpdated: (reason: string) => void;
    onLog: (level: 'info' | 'warn' | 'error' | 'download', message: string, detail?: string) => void;
    assertDiskHeadroom: (requiredBytes: number) => Promise<void>;
  }): Promise<void> {
    const cfg = getInternalConfig();
    const root = path.resolve(cfg.downloadDir);
    const touchedSystems = new Set<string>();
    const startedMs = Date.now();
    let lastEmitMs = 0;

    const emitThrottled = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmitMs < 300) return;
      lastEmitMs = now;
      const elapsedSec = Math.max(0.2, (now - startedMs) / 1000);
      this.status.bytesPerSec = Math.round(this.status.transferredBytes / elapsedSec);
      ctx.onStatusChange(this.getStatus());
    };

    try {
      for (const item of ctx.planned) {
        if (ctx.signal.aborted) break;

        const peerRel = item.peerRelease;
        const canonicalSys = sanitizePathSegment(
          canonicalizeSystemSlug(peerRel.systemName) || peerRel.systemName || 'uncategorized',
          'uncategorized',
        );
        const pathParts = String(peerRel.remotePath || '')
          .split('/')
          .filter(Boolean);
        const rawSlug = pathParts.length >= 2 ? pathParts[pathParts.length - 1] : peerRel.title || `release-${peerRel.id}`;
        const releaseSlug = sanitizePathSegment(rawSlug, `release-${peerRel.id}`);
        const releaseDir = path.resolve(root, canonicalSys, releaseSlug);

        if (!isStrictlyInsideDir(releaseDir, root)) {
          this.status.failedReleases += 1;
          this.status.failures.push({
            releaseTitle: peerRel.title,
            systemName: canonicalSys,
            reason: 'Resolved destination directory escaped mirror root.',
          });
          emitThrottled(true);
          continue;
        }

        this.status.currentReleaseTitle = peerRel.title;
        this.status.currentFilename = null;
        emitThrottled(true);

        try {
          await fs.promises.mkdir(releaseDir, { recursive: true });

          // Pull metadata.json + artwork best-effort (never fails ROM transfer)
          let coverLocalPath: string | null = null;
          const screenshotLocalPaths: string[] = [];

          await this.pullPeerAssetOptional(
            `${ctx.peerUrl}/api/peer/assets/${peerRel.id}?kind=metadata`,
            path.join(releaseDir, 'metadata.json'),
            root,
            ctx.peerToken,
            ctx.signal,
          );

          if (peerRel.hasCover && peerRel.coverFilename) {
            const safeCover = sanitizePathSegment(peerRel.coverFilename, 'cover.jpg');
            const coverTarget = path.join(releaseDir, safeCover);
            const ok = await this.pullPeerAssetOptional(
              `${ctx.peerUrl}/api/peer/assets/${peerRel.id}?kind=cover`,
              coverTarget,
              root,
              ctx.peerToken,
              ctx.signal,
            );
            if (ok) coverLocalPath = coverTarget;
          }

          if (peerRel.screenshotNames.length > 0) {
            const shotsDir = path.join(releaseDir, 'screenshots');
            await fs.promises.mkdir(shotsDir, { recursive: true });
            for (const shotName of peerRel.screenshotNames.slice(0, 12)) {
              if (ctx.signal.aborted) break;
              const safeShot = sanitizePathSegment(shotName, '');
              if (!safeShot) continue;
              const shotTarget = path.join(shotsDir, safeShot);
              const ok = await this.pullPeerAssetOptional(
                `${ctx.peerUrl}/api/peer/assets/${peerRel.id}?kind=screenshot&name=${encodeURIComponent(safeShot)}`,
                shotTarget,
                root,
                ctx.peerToken,
                ctx.signal,
              );
              if (ok) screenshotLocalPaths.push(shotTarget);
            }
          }

          if (ctx.signal.aborted) break;

          // Pull and verify every missing archive file for this release
          const verifiedFiles: {
            peerFile: PeerManifestFile;
            absPath: string;
            sizeBytes: number;
          }[] = [];

          for (const pf of item.missingFiles) {
            if (ctx.signal.aborted) break;
            await ctx.assertDiskHeadroom(pf.fileSizeBytes);

            const safeFilename = sanitizePathSegment(pf.filename, `file-${pf.id}.bin`);
            const targetPath = path.resolve(releaseDir, safeFilename);
            if (!isStrictlyInsideDir(targetPath, releaseDir)) {
              throw new Error(`Unsafe filename "${pf.filename}" rejected.`);
            }

            this.status.currentFilename = safeFilename;
            emitThrottled(true);

            const pulled = await this.streamAndVerifyPeerFile({
              peerUrl: ctx.peerUrl,
              peerToken: ctx.peerToken,
              fileId: pf.id,
              expectedBytes: pf.fileSizeBytes,
              targetPath,
              signal: ctx.signal,
              onChunkBytes: (delta) => {
                this.status.transferredBytes += delta;
                emitThrottled(false);
              },
            });

            verifiedFiles.push({
              peerFile: pf,
              absPath: targetPath,
              sizeBytes: pulled.bytesWritten,
            });
            this.status.completedFiles += 1;
            emitThrottled(true);
          }

          if (ctx.signal.aborted) break;

          // Upsert parent release + verified files into local SQLite
          const parent = upsertCatalogRelease({
            remoteUrl: peerRel.remoteUrl,
            remotePath: peerRel.remotePath || `${canonicalSys}/${releaseSlug}`,
            localPath: releaseDir,
            systemName: canonicalSys,
            title: peerRel.title,
            publishedAt: peerRel.publishedAt,
            remoteUpdatedAt: peerRel.remoteUpdatedAt,
            status: 'downloaded',
            metadata: (peerRel.metadata as ReleaseMetadata | null) ?? null,
            coverLocalPath,
            screenshotLocalPaths: screenshotLocalPaths.length > 0 ? screenshotLocalPaths : undefined,
          });

          const existingByName = new Map(
            parent.files.map((f) => [f.filename.toLowerCase(), f]),
          );
          for (const vf of verifiedFiles) {
            const existing = existingByName.get(vf.peerFile.filename.toLowerCase());
            upsertReleaseFile({
              releaseId: parent.id,
              targetFileId: existing?.id,
              remoteUrl: existing?.remoteUrl || vf.peerFile.remoteUrl || `${peerRel.remoteUrl}#${encodeURIComponent(vf.peerFile.filename)}`,
              downloadUrl: existing?.downloadUrl || vf.peerFile.remoteUrl || `${peerRel.remoteUrl}#${encodeURIComponent(vf.peerFile.filename)}`,
              remotePath: existing?.remotePath || vf.peerFile.remotePath || `${canonicalSys}/${releaseSlug}/${vf.peerFile.filename}`,
              localPath: vf.absPath,
              filename: vf.peerFile.filename,
              displayLabel: existing?.displayLabel || vf.peerFile.displayLabel || vf.peerFile.filename,
              fileRole: vf.peerFile.fileRole || existing?.fileRole || 'ROM',
              fileSizeBytes: vf.sizeBytes,
              status: 'downloaded',
              downloadedAt: vf.peerFile.downloadedAt || new Date().toISOString(),
              preserveExistingDownloadedAt: true,
            });
          }

          touchedSystems.add(canonicalSys);
          this.status.completedReleases += 1;
          ctx.onCatalogUpdated('peer_release_pulled');

          // Optional: request verified source cleanup ONLY after all files for this release are verified locally
          if (ctx.freeSourceSpace && !ctx.signal.aborted) {
            try {
              const evictRes = await fetch(`${ctx.peerUrl}/api/peer/evict`, {
                method: 'POST',
                headers: {
                  ...buildPeerAuthHeaders(ctx.peerToken),
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ releaseIds: [peerRel.id] }),
                signal: ctx.signal,
              });
              if (evictRes.ok) {
                const evictBody = (await evictRes.json()) as {
                  evictedItemsCount?: number;
                  freedBytes?: number;
                };
                this.status.sourceEvictedReleases += Number(evictBody.evictedItemsCount || 0);
                this.status.sourceFreedBytes += Number(evictBody.freedBytes || 0);
              } else {
                ctx.onLog(
                  'warn',
                  `Peer pull verified "${peerRel.title}" locally, but source cleanup returned HTTP ${evictRes.status}`,
                );
              }
            } catch (evictErr) {
              ctx.onLog(
                'warn',
                `Peer pull verified "${peerRel.title}" locally, but source cleanup failed`,
                evictErr instanceof Error ? evictErr.message : String(evictErr),
              );
            }
          }

          emitThrottled(true);
        } catch (relErr) {
          if (ctx.signal.aborted) break;
          const reason = relErr instanceof Error ? relErr.message : String(relErr);
          this.status.failedReleases += 1;
          this.status.failures.push({
            releaseTitle: peerRel.title,
            systemName: canonicalSys,
            reason,
          });
          ctx.onLog('warn', `Peer Pull skipped "${peerRel.title}": ${reason}`);
          emitThrottled(true);
        }
      }

      if (touchedSystems.size > 0) {
        saveDiscoveredSystems(Array.from(touchedSystems));
      }

      if (ctx.signal.aborted) {
        this.status.phase = 'canceled';
        this.status.currentReleaseTitle = null;
        this.status.currentFilename = null;
        this.status.bytesPerSec = 0;
        this.status.finishedAt = new Date().toISOString();
        ctx.onLog(
          'warn',
          `Peer Pull #${ctx.jobId} canceled after ${this.status.completedReleases}/${this.status.totalReleases} release(s)`,
        );
        ctx.onStatusChange(this.getStatus());
        return;
      }

      if (ctx.mergeCuration) {
        this.status.phase = 'merging';
        this.status.currentReleaseTitle = null;
        this.status.currentFilename = null;
        emitThrottled(true);
        const merged = applyAdditiveCurationMerge(ctx.manifest.curation);
        this.status.curationMerged = merged;
        if (merged.totalChanges > 0) {
          ctx.onCatalogUpdated('peer_curation_merged');
        }
      }

      this.status.phase = 'completed';
      this.status.currentReleaseTitle = null;
      this.status.currentFilename = null;
      this.status.bytesPerSec = 0;
      this.status.finishedAt = new Date().toISOString();

      const curationSuffix =
        this.status.curationMerged && this.status.curationMerged.totalChanges > 0
          ? `, merged ${this.status.curationMerged.totalChanges} curation update(s)`
          : '';
      const cleanupSuffix =
        this.status.sourceEvictedReleases > 0
          ? `, freed ${this.status.sourceEvictedReleases} source release(s)`
          : '';
      ctx.onLog(
        'info',
        `Peer Pull #${ctx.jobId} completed from ${ctx.manifest.instanceName}: ${this.status.completedReleases} release(s) verified (${this.status.failedReleases} failed${curationSuffix}${cleanupSuffix})`,
      );
      ctx.onCatalogUpdated('peer_pull_completed');
      ctx.onStatusChange(this.getStatus());
    } catch (fatalErr) {
      this.status.phase = ctx.signal.aborted ? 'canceled' : 'failed';
      this.status.error = fatalErr instanceof Error ? fatalErr.message : String(fatalErr);
      this.status.currentReleaseTitle = null;
      this.status.currentFilename = null;
      this.status.bytesPerSec = 0;
      this.status.finishedAt = new Date().toISOString();
      ctx.onLog('error', `Peer Pull #${ctx.jobId} failed`, this.status.error);
      ctx.onStatusChange(this.getStatus());
    } finally {
      if (this.abortController?.signal === ctx.signal) {
        this.abortController = null;
      }
    }
  }

  private async pullPeerAssetOptional(
    url: string,
    targetPath: string,
    mirrorRoot: string,
    peerToken: string | undefined,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!isStrictlyInsideDir(targetPath, mirrorRoot)) return false;
    try {
      const existing = await fs.promises.stat(targetPath);
      if (existing.isFile() && existing.size > 0) return true;
    } catch {
      // Does not exist locally yet
    }

    const partPath = `${targetPath}.part`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: buildPeerAuthHeaders(peerToken),
        signal,
      });
      if (!res.ok || !res.body) return false;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) return false;
      await fs.promises.writeFile(partPath, buf);
      await fs.promises.rename(partPath, targetPath);
      return true;
    } catch {
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined);
      return false;
    }
  }

  private async streamAndVerifyPeerFile(params: {
    peerUrl: string;
    peerToken?: string;
    fileId: number;
    expectedBytes: number;
    targetPath: string;
    signal: AbortSignal;
    onChunkBytes: (delta: number) => void;
  }): Promise<{ bytesWritten: number; sha256: string }> {
    const partPath = `${params.targetPath}.part`;
    const fileUrl = `${params.peerUrl}/api/peer/files/${params.fileId}`;

    try {
      const res = await fetch(fileUrl, {
        method: 'GET',
        headers: buildPeerAuthHeaders(params.peerToken),
        signal: params.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`Peer file download failed (HTTP ${res.status}).`);
      }

      const headerLen = Number(res.headers.get('content-length') || 0);
      const expectedLen = headerLen > 0 ? headerLen : params.expectedBytes;

      const hash = crypto.createHash('sha256');
      let bytesWritten = 0;

      const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);
      const outStream = fs.createWriteStream(partPath);

      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          nodeStream.destroy(new Error('Transfer canceled'));
          outStream.destroy(new Error('Transfer canceled'));
        };
        params.signal.addEventListener('abort', onAbort, { once: true });

        nodeStream.on('data', (chunk: Buffer) => {
          hash.update(chunk);
          bytesWritten += chunk.length;
          params.onChunkBytes(chunk.length);
        });
        nodeStream.on('error', (err) => {
          params.signal.removeEventListener('abort', onAbort);
          outStream.destroy();
          reject(err);
        });
        outStream.on('error', (err) => {
          params.signal.removeEventListener('abort', onAbort);
          nodeStream.destroy();
          reject(err);
        });
        outStream.on('finish', () => {
          params.signal.removeEventListener('abort', onAbort);
          resolve();
        });

        nodeStream.pipe(outStream);
      });

      if (bytesWritten <= 0 || (expectedLen > 0 && bytesWritten !== expectedLen)) {
        throw new Error(
          `Size mismatch during peer transfer (received ${bytesWritten} bytes, expected ${expectedLen}).`,
        );
      }

      const localSha256 = hash.digest('hex');

      // Verify SHA-256 against the source instance (hot-cached during streaming on source)
      const shaRes = await fetch(`${params.peerUrl}/api/peer/files/${params.fileId}/sha256`, {
        method: 'GET',
        headers: buildPeerAuthHeaders(params.peerToken),
        signal: params.signal,
      });
      if (!shaRes.ok) {
        throw new Error(`SHA-256 verification lookup failed (HTTP ${shaRes.status}).`);
      }
      const shaBody = (await shaRes.json()) as { sha256?: string; sizeBytes?: number };
      if (!shaBody?.sha256 || shaBody.sha256.toLowerCase() !== localSha256.toLowerCase()) {
        throw new Error('SHA-256 verification failed: transferred archive does not match source.');
      }

      await fs.promises.rename(partPath, params.targetPath);
      return { bytesWritten, sha256: localSha256 };
    } catch (err) {
      await fs.promises.rm(partPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}
