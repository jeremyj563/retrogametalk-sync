import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_STORAGE_PROBE_TIMEOUT_MS,
  STORAGE_OFFLINE_CACHE_TTL_MS,
  STORAGE_ONLINE_CACHE_TTL_MS,
  StorageUnavailableGuardrailError,
  classifyStorageIoError,
  describeStorageErrno,
  type StorageHealthSnapshot,
} from '../shared/storageGuardrails.ts';

export interface StorageProbeFsOps {
  mkdir: (dirPath: string, options: { recursive: boolean }) => Promise<string | undefined>;
  writeFile: (filePath: string, data: string) => Promise<void>;
  unlink: (filePath: string) => Promise<void>;
  statfs: (dirPath: string) => Promise<{ bavail: number | bigint; blocks: number | bigint; bsize: number | bigint }>;
}

const defaultFsOps: StorageProbeFsOps = {
  mkdir: (dirPath, options) => fs.promises.mkdir(dirPath, options),
  writeFile: (filePath, data) => fs.promises.writeFile(filePath, data),
  unlink: (filePath) => fs.promises.unlink(filePath),
  statfs: (dirPath) => fs.promises.statfs(dirPath),
};

export interface StorageProbeOptions {
  force?: boolean;
  timeoutMs?: number;
  onlineTtlMs?: number;
  offlineTtlMs?: number;
}

/**
 * Non-blocking, timeout-bounded, deduplicated storage health prober.
 *
 * Designed specifically for network-mounted volumes (SMB/CIFS, NFS):
 * - Never executes synchronous fs calls on the Node.js event loop.
 * - Deduplicates concurrent probes so a stalled SMB share consumes at most ONE
 *   libuv threadpool worker instead of starving SQLite, static assets, or /healthz.
 * - Bounds every caller await with `timeoutMs` (default 3.5s); if the kernel syscall
 *   remains blocked, resolves immediately to `offline (STORAGE_PROBE_TIMEOUT)` and
 *   updates the cached snapshot automatically whenever the underlying syscall unwinds.
 */
export class StorageHealthProber {
  private readonly fsOps: StorageProbeFsOps;
  private readonly onSnapshotChange?: (snapshot: StorageHealthSnapshot) => void;
  private cached: StorageHealthSnapshot | null = null;
  private inFlightRaw: {
    downloadDir: string;
    startedAtMs: number;
    promise: Promise<StorageHealthSnapshot>;
  } | null = null;
  private probeSeq = 0;

  constructor(options?: {
    fsOps?: Partial<StorageProbeFsOps>;
    onSnapshotChange?: (snapshot: StorageHealthSnapshot) => void;
  }) {
    this.fsOps = { ...defaultFsOps, ...(options?.fsOps || {}) };
    this.onSnapshotChange = options?.onSnapshotChange;
  }

  /**
   * Returns the latest cached health snapshot synchronously (zero disk I/O).
   */
  getCached(downloadDir: string): StorageHealthSnapshot | null {
    if (this.cached && this.cached.downloadDir === downloadDir) {
      return this.cached;
    }
    return null;
  }

  /**
   * Immediately records a storage-offline or read-only failure observed during an
   * active download or filesystem write so UI, /readyz, and preflight checks react
   * instantaneously without waiting for the probe TTL to expire.
   */
  markUnavailable(downloadDir: string, err: unknown): StorageHealthSnapshot {
    const classified = classifyStorageIoError(err, downloadDir) ?? {
      availability: 'offline' as const,
      code: 'EIO',
      message: err instanceof Error ? err.message : String(err),
    };
    const prev = this.cached;
    const next: StorageHealthSnapshot = {
      downloadDir,
      checkedAtMs: Date.now(),
      writable: false,
      availability: classified.availability,
      errorCode: classified.code,
      errorMessage: classified.message,
      diskFreeBytes: prev?.downloadDir === downloadDir ? prev.diskFreeBytes : null,
      diskTotalBytes: prev?.downloadDir === downloadDir ? prev.diskTotalBytes : null,
    };
    this.updateCache(next);
    return next;
  }

  private updateCache(next: StorageHealthSnapshot): void {
    const prev = this.cached;
    const stateChanged =
      !prev ||
      prev.downloadDir !== next.downloadDir ||
      prev.availability !== next.availability ||
      prev.writable !== next.writable ||
      prev.errorCode !== next.errorCode;
    this.cached = next;
    if (stateChanged && this.onSnapshotChange) {
      try {
        this.onSnapshotChange(next);
      } catch {
        // Ignore observer errors
      }
    }
  }

  private startRawProbe(downloadDir: string): Promise<StorageHealthSnapshot> {
    this.probeSeq += 1;
    const seq = this.probeSeq;
    const probeFile = path.join(downloadDir, `.probe-${process.pid}-${seq}`);

    const rawPromise = (async (): Promise<StorageHealthSnapshot> => {
      try {
        await this.fsOps.mkdir(downloadDir, { recursive: true });
        await this.fsOps.writeFile(probeFile, 'ok');
        await this.fsOps.unlink(probeFile).catch(() => undefined);

        let diskFreeBytes: number | null = null;
        let diskTotalBytes: number | null = null;
        try {
          const fsStat = await this.fsOps.statfs(downloadDir);
          const bavail = Number(fsStat.bavail);
          const blocks = Number(fsStat.blocks);
          const bsize = Number(fsStat.bsize);
          if (Number.isFinite(bavail) && Number.isFinite(bsize) && bavail >= 0 && bsize > 0) {
            diskFreeBytes = bavail * bsize;
          }
          if (Number.isFinite(blocks) && Number.isFinite(bsize) && blocks >= 0 && bsize > 0) {
            diskTotalBytes = blocks * bsize;
          }
        } catch {
          // Optional on platforms or filesystems without statfs support
        }

        const onlineSnapshot: StorageHealthSnapshot = {
          downloadDir,
          checkedAtMs: Date.now(),
          writable: true,
          availability: 'online',
          errorCode: null,
          errorMessage: null,
          diskFreeBytes,
          diskTotalBytes,
        };
        this.updateCache(onlineSnapshot);
        return onlineSnapshot;
      } catch (err) {
        const classified = classifyStorageIoError(err, downloadDir);
        const availability = classified?.availability ?? 'read_only';
        const code =
          classified?.code ??
          (err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
            ? String((err as { code: string }).code).toUpperCase()
            : 'EIO');
        const message =
          classified?.message ??
          (err instanceof Error && err.message ? err.message : describeStorageErrno(code, ` (${downloadDir})`));

        const failedSnapshot: StorageHealthSnapshot = {
          downloadDir,
          checkedAtMs: Date.now(),
          writable: false,
          availability,
          errorCode: code,
          errorMessage: message,
          diskFreeBytes: null,
          diskTotalBytes: null,
        };
        this.updateCache(failedSnapshot);
        return failedSnapshot;
      }
    })();

    const tracked = {
      downloadDir,
      startedAtMs: Date.now(),
      promise: rawPromise,
    };
    this.inFlightRaw = tracked;
    void rawPromise.finally(() => {
      if (this.inFlightRaw === tracked) {
        this.inFlightRaw = null;
      }
    });
    return rawPromise;
  }

  /**
   * Probes `downloadDir` asynchronously with a strict caller timeout and libuv-safe deduplication.
   */
  async probe(downloadDir: string, options?: StorageProbeOptions): Promise<StorageHealthSnapshot> {
    const now = Date.now();
    const timeoutMs = Math.max(250, options?.timeoutMs ?? DEFAULT_STORAGE_PROBE_TIMEOUT_MS);
    const onlineTtlMs = options?.onlineTtlMs ?? STORAGE_ONLINE_CACHE_TTL_MS;
    const offlineTtlMs = options?.offlineTtlMs ?? STORAGE_OFFLINE_CACHE_TTL_MS;

    if (!options?.force && this.cached && this.cached.downloadDir === downloadDir) {
      const ttl = this.cached.availability === 'online' ? onlineTtlMs : offlineTtlMs;
      if (now - this.cached.checkedAtMs < ttl) {
        return this.cached;
      }
    }

    // If a previous kernel syscall to this same downloadDir is STILL wedged past timeoutMs,
    // do not launch a second blocking syscall into the libuv threadpool. Return the timeout
    // snapshot right away while waiting for the first syscall to unwind.
    if (this.inFlightRaw && this.inFlightRaw.downloadDir === downloadDir) {
      const elapsedMs = now - this.inFlightRaw.startedAtMs;
      if (elapsedMs >= timeoutMs) {
        const wedgedSnapshot: StorageHealthSnapshot = {
          downloadDir,
          checkedAtMs: now,
          writable: false,
          availability: 'offline',
          errorCode: 'STORAGE_PROBE_TIMEOUT',
          errorMessage: describeStorageErrno('STORAGE_PROBE_TIMEOUT', ` (${downloadDir})`),
          diskFreeBytes: null,
          diskTotalBytes: null,
        };
        this.updateCache(wedgedSnapshot);
        return wedgedSnapshot;
      }
    }

    const rawPromise =
      this.inFlightRaw && this.inFlightRaw.downloadDir === downloadDir
        ? this.inFlightRaw.promise
        : this.startRawProbe(downloadDir);

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const result = await Promise.race([
        rawPromise,
        new Promise<StorageHealthSnapshot>((resolve) => {
          timer = setTimeout(() => {
            const timeoutSnapshot: StorageHealthSnapshot = {
              downloadDir,
              checkedAtMs: Date.now(),
              writable: false,
              availability: 'offline',
              errorCode: 'STORAGE_PROBE_TIMEOUT',
              errorMessage: describeStorageErrno('STORAGE_PROBE_TIMEOUT', ` (${downloadDir})`),
              diskFreeBytes: null,
              diskTotalBytes: null,
            };
            this.updateCache(timeoutSnapshot);
            resolve(timeoutSnapshot);
          }, timeoutMs);
        }),
      ]);
      return result;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  /**
   * Throws `StorageUnavailableGuardrailError` if the probed directory is offline or read-only.
   */
  async assertWritableOrThrow(
    downloadDir: string,
    options?: StorageProbeOptions,
  ): Promise<StorageHealthSnapshot> {
    const snap = await this.probe(downloadDir, options);
    if (!snap.writable) {
      throw new StorageUnavailableGuardrailError({
        availability: snap.availability === 'read_only' ? 'read_only' : 'offline',
        code: snap.errorCode || 'EIO',
        downloadDir,
        reason: snap.errorMessage || describeStorageErrno(snap.errorCode || 'EIO', ` (${downloadDir})`),
      });
    }
    return snap;
  }
}
