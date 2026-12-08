import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_STORAGE_PROBE_TIMEOUT_MS,
  STORAGE_OFFLINE_CACHE_TTL_MS,
  STORAGE_ONLINE_CACHE_TTL_MS,
  STORAGE_PROBE_CONFIRM_TIMEOUTS,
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
  /**
   * Minimum probe elapsed duration before a soft timeout counts toward offline
   * hysteresis confirmation (defaults to `timeoutMs`). Useful for `/readyz` so a
   * short caller await cap (e.g. 4s) returns cached readiness quickly without
   * shortening the 8s/16s busy-NAS confirmation window.
   */
  confirmTimeoutMs?: number;
  onlineTtlMs?: number;
  offlineTtlMs?: number;
  confirmTimeouts?: number;
}

/**
 * Non-blocking, timeout-bounded, deduplicated storage health prober.
 *
 * Designed specifically for network-mounted volumes (SMB/CIFS, NFS):
 * - Never executes synchronous fs calls on the Node.js event loop.
 * - Deduplicates concurrent probes so a stalled SMB share consumes at most ONE
 *   libuv threadpool worker instead of starving SQLite, static assets, or /healthz.
 * - Bounds every caller await with `timeoutMs` (default 8s).
 * - Hard POSIX errors (EHOSTDOWN, EIO, ESTALE, EROFS, etc.) flip offline immediately.
 * - Soft timeouts while previously online require `confirmTimeouts` (default 2)
 *   consecutive timeouts before flipping offline so brief NAS writeback flushes
 *   during heavy parallel downloads never trigger false-positive offline flaps.
 */
export class StorageHealthProber {
  private readonly fsOps: StorageProbeFsOps;
  private readonly onSnapshotChange?: (snapshot: StorageHealthSnapshot) => void;
  private cached: StorageHealthSnapshot | null = null;
  private inFlightRaw: {
    seq: number;
    downloadDir: string;
    startedAtMs: number;
    settled: boolean;
    promise: Promise<StorageHealthSnapshot>;
  } | null = null;
  private probeSeq = 0;
  private consecutiveSoftTimeouts = 0;
  private lastSoftTimeoutSeq = 0;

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
    this.consecutiveSoftTimeouts = 0;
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
        this.consecutiveSoftTimeouts = 0;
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
        this.consecutiveSoftTimeouts = 0;
        this.updateCache(failedSnapshot);
        return failedSnapshot;
      }
    })();

    const tracked = {
      seq,
      downloadDir,
      startedAtMs: Date.now(),
      settled: false,
      promise: rawPromise,
    };
    this.inFlightRaw = tracked;
    void rawPromise.finally(() => {
      tracked.settled = true;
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
    const confirmTimeoutMs = Math.max(timeoutMs, options?.confirmTimeoutMs ?? timeoutMs);
    const onlineTtlMs = options?.onlineTtlMs ?? STORAGE_ONLINE_CACHE_TTL_MS;
    const offlineTtlMs = options?.offlineTtlMs ?? STORAGE_OFFLINE_CACHE_TTL_MS;
    const confirmTimeouts = Math.max(1, Math.round(options?.confirmTimeouts ?? STORAGE_PROBE_CONFIRM_TIMEOUTS));

    if (this.cached && this.cached.downloadDir !== downloadDir) {
      this.consecutiveSoftTimeouts = 0;
      this.lastSoftTimeoutSeq = 0;
    }

    if (!options?.force && this.cached && this.cached.downloadDir === downloadDir) {
      const ttl = this.cached.availability === 'online' ? onlineTtlMs : offlineTtlMs;
      if (now - this.cached.checkedAtMs < ttl) {
        return this.cached;
      }
    }

    const resolveTimeoutSnapshot = (
      probeSeqForTimeout: number,
      elapsedSinceStartMs: number,
    ): StorageHealthSnapshot => {
      const currentCached =
        this.cached && this.cached.downloadDir === downloadDir ? this.cached : null;
      const canDeferSoftTimeout =
        !options?.force &&
        currentCached !== null &&
        currentCached.availability === 'online' &&
        confirmTimeouts > 1;

      if (canDeferSoftTimeout) {
        // When a caller sets a short await budget (e.g. /readyz at 4s) below the full
        // confirmation timeout (8s), return the cached online snapshot early without
        // counting a soft-timeout strike while the underlying NAS probe is still healthy.
        if (elapsedSinceStartMs < confirmTimeoutMs) {
          return currentCached;
        }
        // Count a soft timeout once per distinct probe sequence (or if the SAME wedged
        // syscall has now remained stuck for >= confirmTimeouts * confirmTimeoutMs).
        if (probeSeqForTimeout !== this.lastSoftTimeoutSeq) {
          this.consecutiveSoftTimeouts += 1;
          this.lastSoftTimeoutSeq = probeSeqForTimeout;
        }
        const wedgedPastConfirmation = elapsedSinceStartMs >= confirmTimeoutMs * confirmTimeouts;
        if (this.consecutiveSoftTimeouts < confirmTimeouts && !wedgedPastConfirmation) {
          // Hold the last known online snapshot silently while the busy NAS finishes
          // flushing, without flashing an offline alert or clearing disk space stats.
          return currentCached;
        }
      }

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
      return timeoutSnapshot;
    };

    // If a previous kernel syscall to this same downloadDir is STILL wedged past timeoutMs,
    // do not launch a second blocking syscall into the libuv threadpool. Return either the
    // deferred online snapshot (1st transient timeout) or confirmed offline timeout right away.
    if (this.inFlightRaw && this.inFlightRaw.downloadDir === downloadDir) {
      const elapsedMs = now - this.inFlightRaw.startedAtMs;
      if (elapsedMs >= timeoutMs) {
        return resolveTimeoutSnapshot(this.inFlightRaw.seq, elapsedMs);
      }
    }

    const activeTracked =
      this.inFlightRaw && this.inFlightRaw.downloadDir === downloadDir
        ? this.inFlightRaw
        : (() => {
            this.startRawProbe(downloadDir);
            return this.inFlightRaw!;
          })();

    let timer: ReturnType<typeof setTimeout> | null = null;
    let lagYieldTimer: ReturnType<typeof setTimeout> | null = null;
    const expectedFireAtMs = Date.now() + timeoutMs;
    try {
      const result = await Promise.race([
        activeTracked.promise,
        new Promise<StorageHealthSnapshot>((resolve) => {
          timer = setTimeout(() => {
            const firedAtMs = Date.now();
            const timerOvershootMs = Math.max(0, firedAtMs - expectedFireAtMs);
            const finalizeTimeout = (adjustedOvershootMs: number) => {
              if (activeTracked.settled) {
                void activeTracked.promise.then(resolve);
                return;
              }
              const rawElapsedMs = Date.now() - activeTracked.startedAtMs;
              // Subtract main-thread event-loop stall overshoot so a single JS CPU stall
              // cannot instantaneously satisfy the 2x confirmation window and flap a healthy
              // storage volume offline (/readyz HTTP 503).
              const effectiveElapsedMs = Math.max(timeoutMs, rawElapsedMs - adjustedOvershootMs);
              resolve(resolveTimeoutSnapshot(activeTracked.seq, effectiveElapsedMs));
            };

            // In Node.js/libuv, Timers run BEFORE Poll (I/O) after an event-loop stall.
            // If this timer woke up significantly late (>500ms), yield briefly past the
            // Poll phase so an already-finished statfs/writeFile probe can resolve online first.
            if (timerOvershootMs > 500 && !activeTracked.settled) {
              lagYieldTimer = setTimeout(() => {
                finalizeTimeout(timerOvershootMs);
              }, 25);
              return;
            }
            finalizeTimeout(0);
          }, timeoutMs);
        }),
      ]);
      return result;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      if (lagYieldTimer) {
        clearTimeout(lagYieldTimer);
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
