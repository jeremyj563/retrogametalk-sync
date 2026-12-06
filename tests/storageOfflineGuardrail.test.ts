import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import {
  StorageUnavailableGuardrailError,
  classifyStorageIoError,
  formatStorageStatusLabel,
  resolveStorageAvailability,
  toStorageGuardrailError,
} from '../src/shared/storageGuardrails.ts';
import { StorageHealthProber } from '../src/server/storageHealth.ts';
import { streamResponseToFileOffset } from '../src/server/rangeDownload.ts';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-storage-guardrail-test-'));
after(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

function makeErrnoError(code: string, message = `syscall failed: ${code}`): NodeJS.ErrnoException {
  const err = new Error(message) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

test('classifyStorageIoError distinguishes offline, read-only, and non-storage errors', () => {
  for (const code of [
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
    'STORAGE_PROBE_TIMEOUT',
  ]) {
    const res = classifyStorageIoError(makeErrnoError(code), '/mnt/roms');
    assert.ok(res, `Expected ${code} to be classified`);
    assert.equal(res.availability, 'offline');
    assert.equal(res.code, code);
    assert.ok(res.message.includes('/mnt/roms'));
  }

  for (const code of ['EROFS', 'EACCES', 'EPERM']) {
    const res = classifyStorageIoError(makeErrnoError(code), '/mnt/roms');
    assert.ok(res, `Expected ${code} to be classified`);
    assert.equal(res.availability, 'read_only');
    assert.equal(res.code, code);
  }

  // ENOSPC, ENOENT, EEXIST, and non-errno errors must never be misclassified as storage-offline
  assert.equal(classifyStorageIoError(makeErrnoError('ENOSPC'), '/mnt/roms'), null);
  assert.equal(classifyStorageIoError(makeErrnoError('ENOENT'), '/mnt/roms'), null);
  assert.equal(classifyStorageIoError(makeErrnoError('EEXIST'), '/mnt/roms'), null);
  assert.equal(classifyStorageIoError(new Error('HTTP 503 Service Unavailable'), '/mnt/roms'), null);

  // Wrapped cause errno is detected
  const wrapped = new Error('write failed', { cause: makeErrnoError('ESTALE') });
  const wrappedGuardrail = toStorageGuardrailError(wrapped, '/mnt/roms');
  assert.ok(wrappedGuardrail instanceof StorageUnavailableGuardrailError);
  assert.equal(wrappedGuardrail.availability, 'offline');
  assert.equal(wrappedGuardrail.code, 'ESTALE');
});

test('formatStorageStatusLabel and resolveStorageAvailability format online, offline, and read-only states', () => {
  assert.equal(resolveStorageAvailability({ writable: true, availability: 'online' }), 'online');
  assert.equal(resolveStorageAvailability({ writable: false, availability: 'offline' }), 'offline');
  assert.equal(resolveStorageAvailability({ writable: false, availability: 'read_only' }), 'read_only');
  assert.equal(resolveStorageAvailability({ writable: false }), 'read_only');

  assert.equal(formatStorageStatusLabel({ writable: true, availability: 'online' }, 'short'), 'Writable');
  assert.equal(formatStorageStatusLabel({ writable: true, availability: 'online' }, 'long'), 'Writable Volume');
  assert.equal(formatStorageStatusLabel({ writable: false, availability: 'offline' }, 'short'), 'Offline');
  assert.equal(formatStorageStatusLabel({ writable: false, availability: 'offline' }, 'long'), 'Volume Offline');
  assert.equal(formatStorageStatusLabel({ writable: false, availability: 'read_only' }, 'short'), 'Read-Only');
  assert.equal(formatStorageStatusLabel({ writable: false, availability: 'read_only' }, 'long'), 'Read-Only Mount');
});

test('StorageHealthProber succeeds on writable directory and caches within TTL', async () => {
  const targetDir = path.join(tempRoot, 'healthy');
  const changes: string[] = [];
  const prober = new StorageHealthProber({
    onSnapshotChange: (snap) => changes.push(`${snap.availability}:${snap.errorCode ?? 'none'}`),
  });

  const first = await prober.probe(targetDir, { onlineTtlMs: 10_000 });
  assert.equal(first.writable, true);
  assert.equal(first.availability, 'online');
  assert.equal(first.errorCode, null);
  assert.ok(fs.existsSync(targetDir));
  assert.equal(changes.length, 1);
  assert.equal(changes[0], 'online:none');

  // Second call within TTL returns cached snapshot synchronously-equivalent without re-emitting
  const second = await prober.probe(targetDir, { onlineTtlMs: 10_000 });
  assert.equal(second.checkedAtMs, first.checkedAtMs);
  assert.equal(changes.length, 1);
});

test('StorageHealthProber bounds hung SMB mounts with timeout, deduplicates probes, and recovers automatically', async () => {
  let mkdirCalls = 0;
  let releaseHungCall: (() => void) | null = null;
  let simulateOffline = true;
  const observedTransitions: Array<{ availability: string; code: string | null }> = [];

  const prober = new StorageHealthProber({
    fsOps: {
      mkdir: async () => {
        mkdirCalls += 1;
        if (simulateOffline) {
          await new Promise<void>((resolve) => {
            releaseHungCall = resolve;
          });
          throw makeErrnoError('EHOSTDOWN', 'Host is down');
        }
        return undefined;
      },
      writeFile: async () => undefined,
      unlink: async () => undefined,
      statfs: async () => ({ bavail: 1000n, blocks: 2000n, bsize: 4096n }),
    },
    onSnapshotChange: (snap) => {
      observedTransitions.push({ availability: snap.availability, code: snap.errorCode });
    },
  });

  // Fire 5 concurrent probes against a hung SMB mount; must deduplicate to 1 syscall & resolve within timeout
  const startedAt = Date.now();
  const results = await Promise.all([
    prober.probe('/mnt/roms', { timeoutMs: 250 }),
    prober.probe('/mnt/roms', { timeoutMs: 250 }),
    prober.probe('/mnt/roms', { timeoutMs: 250 }),
    prober.probe('/mnt/roms', { timeoutMs: 250 }),
    prober.probe('/mnt/roms', { timeoutMs: 250 }),
  ]);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(mkdirCalls, 1, 'Concurrent probes must deduplicate to a single libuv slot');
  assert.ok(elapsedMs < 1_500, `Timeout-bounded probe should return promptly (took ${elapsedMs}ms)`);
  for (const snap of results) {
    assert.equal(snap.writable, false);
    assert.equal(snap.availability, 'offline');
    assert.equal(snap.errorCode, 'STORAGE_PROBE_TIMEOUT');
  }

  // Another forced probe while the first syscall is STILL wedged must NOT spawn a 2nd wedged syscall
  const wedgedSnap = await prober.probe('/mnt/roms', { force: true, timeoutMs: 250 });
  assert.equal(mkdirCalls, 1);
  assert.equal(wedgedSnap.errorCode, 'STORAGE_PROBE_TIMEOUT');

  // Simulate kernel cifs.ko unwinding the stalled syscall with EHOSTDOWN
  const unblock = releaseHungCall as (() => void) | null;
  unblock?.();
  await new Promise((r) => setTimeout(r, 20));
  const afterUnwind = prober.getCached('/mnt/roms');
  assert.ok(afterUnwind);
  assert.equal(afterUnwind.availability, 'offline');
  assert.equal(afterUnwind.errorCode, 'EHOSTDOWN');

  // Now simulate NAS coming back online
  simulateOffline = false;
  const recovered = await prober.probe('/mnt/roms', { force: true, timeoutMs: 500 });
  assert.equal(mkdirCalls, 2);
  assert.equal(recovered.writable, true);
  assert.equal(recovered.availability, 'online');
  assert.equal(recovered.errorCode, null);
  assert.equal(recovered.diskFreeBytes, 1000 * 4096);
  assert.equal(recovered.diskTotalBytes, 2000 * 4096);

  // Verify clean state transitions: timeout -> EHOSTDOWN -> online
  assert.deepEqual(observedTransitions, [
    { availability: 'offline', code: 'STORAGE_PROBE_TIMEOUT' },
    { availability: 'offline', code: 'EHOSTDOWN' },
    { availability: 'online', code: null },
  ]);
});

test('StorageHealthProber.markUnavailable and assertWritableOrThrow react instantaneously', async () => {
  const prober = new StorageHealthProber({
    fsOps: {
      mkdir: async () => undefined,
      writeFile: async () => undefined,
      unlink: async () => undefined,
      statfs: async () => ({ bavail: 500n, blocks: 1000n, bsize: 4096n }),
    },
  });

  const online = await prober.probe('/mnt/roms', { onlineTtlMs: 60_000 });
  assert.equal(online.writable, true);

  // Mid-transfer EIO immediately flips cached state to offline without waiting for 60s TTL
  prober.markUnavailable('/mnt/roms', makeErrnoError('EIO'));
  const cached = prober.getCached('/mnt/roms');
  assert.ok(cached);
  assert.equal(cached.writable, false);
  assert.equal(cached.availability, 'offline');
  assert.equal(cached.errorCode, 'EIO');

  await assert.rejects(
    () => prober.assertWritableOrThrow('/mnt/roms', { offlineTtlMs: 60_000 }),
    (err: unknown) => {
      assert.ok(err instanceof StorageUnavailableGuardrailError);
      assert.equal(err.availability, 'offline');
      assert.equal(err.code, 'EIO');
      return true;
    },
  );
});

test('StorageHealthProber holds online state through a single transient busy-NAS timeout and confirms offline on sustained stall', async () => {
  const transitions: Array<{ availability: string; code: string | null }> = [];
  let delayNextWriteMs = 0;
  let holdHungForever = false;
  let releaseHung: (() => void) | null = null;

  const prober = new StorageHealthProber({
    fsOps: {
      mkdir: async () => undefined,
      writeFile: async () => {
        if (holdHungForever) {
          await new Promise<void>((resolve) => {
            releaseHung = resolve;
          });
          return;
        }
        if (delayNextWriteMs > 0) {
          await new Promise((r) => setTimeout(r, delayNextWriteMs));
        }
      },
      unlink: async () => undefined,
      statfs: async () => ({ bavail: 2000n, blocks: 4000n, bsize: 4096n }),
    },
    onSnapshotChange: (snap) => {
      transitions.push({ availability: snap.availability, code: snap.errorCode });
    },
  });

  // Initial healthy probe establishes online baseline
  const initial = await prober.probe('/mnt/roms', { timeoutMs: 250, onlineTtlMs: 1 });
  assert.equal(initial.writable, true);
  assert.equal(transitions.length, 1);
  assert.equal(transitions[0]?.availability, 'online');

  // Simulate a busy NAS flushing a large .7z file (writeFile takes 320ms > 250ms timeout)
  await new Promise((r) => setTimeout(r, 10));
  delayNextWriteMs = 320;
  const duringFlush = await prober.probe('/mnt/roms', {
    timeoutMs: 250,
    onlineTtlMs: 1,
    confirmTimeouts: 2,
  });
  // Must NOT flap to offline on the first soft timeout!
  assert.equal(duringFlush.writable, true);
  assert.equal(duringFlush.availability, 'online');
  assert.equal(transitions.length, 1);

  // Let the slow NAS write finish cleanly -> consecutive timeout counter resets silently
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(transitions.length, 1);

  // Now simulate a genuinely hung NAS past confirmTimeouts * timeoutMs (2 * 250ms = 500ms)
  delayNextWriteMs = 0;
  holdHungForever = true;
  const firstHung = await prober.probe('/mnt/roms', {
    timeoutMs: 250,
    onlineTtlMs: 1,
    confirmTimeouts: 2,
  });
  assert.equal(firstHung.writable, true, '1st soft timeout still defers');

  await new Promise((r) => setTimeout(r, 270));
  const confirmedHung = await prober.probe('/mnt/roms', {
    timeoutMs: 250,
    onlineTtlMs: 1,
    confirmTimeouts: 2,
  });
  assert.equal(confirmedHung.writable, false);
  assert.equal(confirmedHung.availability, 'offline');
  assert.equal(confirmedHung.errorCode, 'STORAGE_PROBE_TIMEOUT');
  assert.deepEqual(transitions, [
    { availability: 'online', code: null },
    { availability: 'offline', code: 'STORAGE_PROBE_TIMEOUT' },
  ]);

  const unblock = releaseHung as (() => void) | null;
  unblock?.();
});

test('StorageHealthProber confirmTimeoutMs keeps short /readyz awaits from shortening offline confirmation hysteresis', async () => {
  const transitions: Array<{ availability: string; code: string | null }> = [];
  let delayWriteMs = 0;

  const prober = new StorageHealthProber({
    fsOps: {
      mkdir: async () => undefined,
      writeFile: async () => {
        if (delayWriteMs > 0) {
          await new Promise((r) => setTimeout(r, delayWriteMs));
        }
      },
      unlink: async () => undefined,
      statfs: async () => ({ bavail: 2000n, blocks: 4000n, bsize: 4096n }),
    },
    onSnapshotChange: (snap) => {
      transitions.push({ availability: snap.availability, code: snap.errorCode });
    },
  });

  // Establish online baseline
  const initial = await prober.probe('/mnt/roms', { timeoutMs: 250, onlineTtlMs: 1 });
  assert.equal(initial.writable, true);

  // Simulate NAS flush taking 560ms while /readyz polls with short timeoutMs=250
  // but full confirmTimeoutMs=600 (so 2x confirmation is 1200ms, NOT 500ms).
  await new Promise((r) => setTimeout(r, 10));
  delayWriteMs = 560;

  const readyz1 = await prober.probe('/mnt/roms', {
    timeoutMs: 250,
    confirmTimeoutMs: 600,
    onlineTtlMs: 1,
    confirmTimeouts: 2,
  });
  assert.equal(readyz1.writable, true, '1st /readyz short await stays ready');

  // Second /readyz poll while the SAME probe is at ~520ms (> 2*250ms, still < confirmTimeoutMs=600ms)
  await new Promise((r) => setTimeout(r, 270));
  const readyz2 = await prober.probe('/mnt/roms', {
    timeoutMs: 250,
    confirmTimeoutMs: 600,
    onlineTtlMs: 1,
    confirmTimeouts: 2,
  });
  assert.equal(readyz2.writable, true, '2nd /readyz short await must not prematurely flip offline');
  assert.equal(transitions.length, 1, 'No false STORAGE_PROBE_TIMEOUT transition occurred');

  // Wait for slow write to complete cleanly
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(transitions.length, 1);
});

test('streamResponseToFileOffset converts local disk EHOSTDOWN to StorageUnavailableGuardrailError but preserves ENOSPC', async () => {
  const makeBody = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
        controller.close();
      },
    });

  const ac1 = new AbortController();
  const offlineHandle = {
    write: async () => {
      throw makeErrnoError('EHOSTDOWN', 'write EHOSTDOWN');
    },
  } as unknown as fs.promises.FileHandle;

  await assert.rejects(
    () =>
      streamResponseToFileOffset(makeBody(), offlineHandle, 0, 4, ac1.signal, () => undefined, {
        storageDir: '/mnt/roms',
      }),
    (err: unknown) => {
      assert.ok(err instanceof StorageUnavailableGuardrailError);
      assert.equal(err.availability, 'offline');
      assert.equal(err.code, 'EHOSTDOWN');
      assert.equal(err.downloadDir, '/mnt/roms');
      return true;
    },
  );

  const ac2 = new AbortController();
  const fullDiskHandle = {
    write: async () => {
      throw makeErrnoError('ENOSPC', 'no space left on device');
    },
  } as unknown as fs.promises.FileHandle;

  await assert.rejects(
    () =>
      streamResponseToFileOffset(makeBody(), fullDiskHandle, 0, 4, ac2.signal, () => undefined, {
        storageDir: '/mnt/roms',
      }),
    (err: unknown) => {
      assert.equal(err instanceof StorageUnavailableGuardrailError, false);
      assert.equal((err as NodeJS.ErrnoException).code, 'ENOSPC');
      return true;
    },
  );
});
