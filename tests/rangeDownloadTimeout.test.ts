import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  StreamIdleTimeoutError,
  streamResponseToFileOffset,
} from '../src/server/rangeDownload.ts';
import { isRetryableDownloadStreamError } from '../src/server/rgtClient.ts';

test('streamResponseToFileOffset completes slow-but-steady multi-chunk streams exceeding idleTimeoutMs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-stream-ok-'));
  const filePath = path.join(tmpDir, 'steady.part');
  const handle = await fs.promises.open(filePath, 'w+');
  try {
    // Emit 6 chunks spaced 70ms apart (~420ms total) with a 180ms idle timeout:
    // total wall time > 2x idleTimeoutMs, yet each inter-chunk gap is well under 180ms.
    const chunkPayload = new Uint8Array(256).fill(0x41);
    let emitted = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const timer = setInterval(() => {
          controller.enqueue(chunkPayload);
          emitted += 1;
          if (emitted >= 6) {
            clearInterval(timer);
            controller.close();
          }
        }, 70);
      },
    });

    let idleAborted = false;
    const ac = new AbortController();
    const bytes = await streamResponseToFileOffset(
      stream,
      handle,
      0,
      null,
      ac.signal,
      () => undefined,
      {
        idleTimeoutMs: 180,
        onIdleTimeout: () => {
          idleAborted = true;
        },
      },
    );

    assert.equal(idleAborted, false);
    assert.equal(bytes, 6 * 256);
    const stat = fs.statSync(filePath);
    assert.equal(stat.size, 6 * 256);
  } finally {
    await handle.close().catch(() => undefined);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('streamResponseToFileOffset aborts stalled streams with StreamIdleTimeoutError and triggers onIdleTimeout', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-stream-stall-'));
  const filePath = path.join(tmpDir, 'stalled.part');
  const handle = await fs.promises.open(filePath, 'w+');
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(128).fill(0x42));
        // Intentionally never enqueue another chunk or close (simulates hung TCP mirror)
      },
    });

    let idleCallbackCalled = false;
    const ac = new AbortController();

    await assert.rejects(
      async () => {
        await streamResponseToFileOffset(
          stream,
          handle,
          0,
          null,
          ac.signal,
          () => undefined,
          {
            idleTimeoutMs: 120,
            onIdleTimeout: () => {
              idleCallbackCalled = true;
            },
          },
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof StreamIdleTimeoutError);
        assert.equal(err.name, 'ReadTimeout');
        assert.equal(err.code, 'ETIMEDOUT');
        assert.match(err.message, /stalled/i);
        return true;
      },
    );

    assert.equal(idleCallbackCalled, true);
  } finally {
    await handle.close().catch(() => undefined);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isRetryableDownloadStreamError classifies reqwest Body TimedOut and StreamIdleTimeoutError as retryable while rejecting DNS/TLS errors', () => {
  const reqwestTimedOut = new Error(
    'Error reading response stream: reqwest::Error { kind: Decode, source: reqwest::Error { kind: Body, source: TimedOut } }',
  );
  assert.equal(isRetryableDownloadStreamError(reqwestTimedOut), true);
  assert.equal(isRetryableDownloadStreamError(new StreamIdleTimeoutError(90_000)), true);

  const dnsErr = Object.assign(new Error('getaddrinfo ENOTFOUND mirror.example.com'), {
    code: 'ENOTFOUND',
  });
  assert.equal(isRetryableDownloadStreamError(dnsErr), false);

  const tlsErr = Object.assign(new Error('certificate has expired'), {
    code: 'CERT_HAS_EXPIRED',
  });
  assert.equal(isRetryableDownloadStreamError(tlsErr), false);
});
