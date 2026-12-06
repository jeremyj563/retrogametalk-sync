export type StorageAvailability = 'online' | 'offline' | 'read_only';

export interface StorageHealthSnapshot {
  downloadDir: string;
  checkedAtMs: number;
  writable: boolean;
  availability: StorageAvailability;
  errorCode: string | null;
  errorMessage: string | null;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

export const DEFAULT_STORAGE_PROBE_TIMEOUT_MS = 8_000;
export const STORAGE_ONLINE_CACHE_TTL_MS = 30_000;
export const STORAGE_OFFLINE_CACHE_TTL_MS = 5_000;
export const STORAGE_RECOVERY_POLL_INTERVAL_MS = 10_000;
export const STORAGE_PROBE_CONFIRM_TIMEOUTS = 2;

/**
 * POSIX errno codes indicating a mounted local or network volume (SMB/CIFS, NFS, USB)
 * has disconnected, timed out, gone stale, or encountered a backing-device I/O failure.
 *
 * IMPORTANT: Only classify errors caught directly from filesystem syscalls (mkdir, open,
 * write, truncate, rename, stat, statfs, probe) — never from HTTP/network client calls.
 */
export const STORAGE_OFFLINE_ERRNO_CODES: ReadonlySet<string> = new Set([
  'EHOSTDOWN',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ENETUNREACH',
  'ESTALE',
  'EIO',
  'ENOTCONN',
  'ESHUTDOWN',
  'ENODEV',
  'ENXIO',
  'ETIMEDOUT',
  'ECONNABORTED',
  'ECONNRESET',
  'EPIPE',
  'EAGAIN',
  'STORAGE_PROBE_TIMEOUT',
]);

/**
 * POSIX errno codes indicating the volume is reachable but rejects writes
 * (e.g. remounted read-only after storage error, or CIFS/PVC permission denial).
 */
export const STORAGE_READONLY_ERRNO_CODES: ReadonlySet<string> = new Set([
  'EROFS',
  'EACCES',
  'EPERM',
]);

export interface ClassifiedStorageIoError {
  availability: 'offline' | 'read_only';
  code: string;
  message: string;
}

function extractErrnoCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const raw = err as { code?: unknown; cause?: unknown };
  if (typeof raw.code === 'string' && raw.code.trim()) {
    return raw.code.trim().toUpperCase();
  }
  if (raw.cause && typeof raw.cause === 'object') {
    const causeCode = (raw.cause as { code?: unknown }).code;
    if (typeof causeCode === 'string' && causeCode.trim()) {
      return causeCode.trim().toUpperCase();
    }
  }
  return null;
}

export class StorageUnavailableGuardrailError extends Error {
  readonly availability: 'offline' | 'read_only';
  readonly code: string;
  readonly downloadDir: string;
  readonly reason: string;

  constructor(input: {
    availability: 'offline' | 'read_only';
    code: string;
    downloadDir: string;
    reason: string;
    cause?: unknown;
  }) {
    const label = input.availability === 'read_only' ? 'Storage volume is read-only' : 'Storage volume is offline';
    super(`${label} (${input.code}): ${input.reason}`, input.cause !== undefined ? { cause: input.cause } : undefined);
    this.name = 'StorageUnavailableGuardrailError';
    this.availability = input.availability;
    this.code = input.code;
    this.downloadDir = input.downloadDir;
    this.reason = input.reason;
  }
}

/**
 * Classifies an error thrown directly by a local/mounted filesystem syscall.
 * Returns null for non-storage-availability errors (such as ENOENT or ENOSPC).
 */
export function classifyStorageIoError(
  err: unknown,
  downloadDir?: string,
): ClassifiedStorageIoError | null {
  if (!err) return null;
  if (err instanceof StorageUnavailableGuardrailError) {
    return {
      availability: err.availability,
      code: err.code,
      message: err.reason,
    };
  }

  const code = extractErrnoCode(err);
  if (!code) return null;

  // ENOSPC is handled separately by DiskSpaceGuardrailError; ENOENT is a normal missing-file check.
  if (code === 'ENOSPC' || code === 'ENOENT' || code === 'EEXIST') {
    return null;
  }

  const targetHint = downloadDir ? ` (${downloadDir})` : '';

  if (STORAGE_OFFLINE_ERRNO_CODES.has(code)) {
    const reason = describeStorageErrno(code, targetHint);
    return {
      availability: 'offline',
      code,
      message: reason,
    };
  }

  if (STORAGE_READONLY_ERRNO_CODES.has(code)) {
    const reason = describeStorageErrno(code, targetHint);
    return {
      availability: 'read_only',
      code,
      message: reason,
    };
  }

  return null;
}

export function describeStorageErrno(code: string, targetHint = ''): string {
  switch (code) {
    case 'STORAGE_PROBE_TIMEOUT':
      return `Storage volume${targetHint} did not respond within the health-check timeout (network share may be offline or stalled).`;
    case 'EHOSTDOWN':
      return `Storage host is down${targetHint} (NAS or SMB server unreachable).`;
    case 'EHOSTUNREACH':
      return `No route to storage host${targetHint} (network path to NAS/SMB server lost).`;
    case 'ENETDOWN':
    case 'ENETUNREACH':
      return `Host network interface is down or unreachable${targetHint}.`;
    case 'ESTALE':
      return `Stale network file handle${targetHint} (SMB/NFS mount disconnected or remounted).`;
    case 'EIO':
      return `Storage I/O error${targetHint} (backing share or disk disconnected mid-operation).`;
    case 'ENOTCONN':
    case 'ESHUTDOWN':
    case 'ECONNABORTED':
    case 'ECONNRESET':
    case 'EPIPE':
      return `Storage transport connection was dropped${targetHint}.`;
    case 'ENODEV':
    case 'ENXIO':
      return `Storage device is no longer attached${targetHint}.`;
    case 'ETIMEDOUT':
    case 'EAGAIN':
      return `Storage operation timed out${targetHint} (share unresponsive).`;
    case 'EROFS':
      return `Storage filesystem is mounted read-only${targetHint}.`;
    case 'EACCES':
    case 'EPERM':
      return `Permission denied writing to storage volume${targetHint}.`;
    default:
      return `Storage volume error (${code})${targetHint}.`;
  }
}

export function toStorageGuardrailError(
  err: unknown,
  downloadDir: string,
): StorageUnavailableGuardrailError | null {
  if (err instanceof StorageUnavailableGuardrailError) {
    return err;
  }
  const classified = classifyStorageIoError(err, downloadDir);
  if (!classified) return null;
  return new StorageUnavailableGuardrailError({
    availability: classified.availability,
    code: classified.code,
    downloadDir,
    reason: classified.message,
    cause: err,
  });
}

export function resolveStorageAvailability(storage?: {
  writable?: boolean;
  availability?: StorageAvailability;
} | null): StorageAvailability {
  if (!storage) return 'online';
  if (storage.availability === 'online' || storage.availability === 'offline' || storage.availability === 'read_only') {
    return storage.availability;
  }
  return storage.writable === false ? 'read_only' : 'online';
}

export function formatStorageStatusLabel(
  storage?: { writable?: boolean; availability?: StorageAvailability } | null,
  variant: 'short' | 'long' = 'short',
): string {
  const state = resolveStorageAvailability(storage);
  if (state === 'online') {
    return variant === 'long' ? 'Writable Volume' : 'Writable';
  }
  if (state === 'offline') {
    return variant === 'long' ? 'Volume Offline' : 'Offline';
  }
  return variant === 'long' ? 'Read-Only Mount' : 'Read-Only';
}
