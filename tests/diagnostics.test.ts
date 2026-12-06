import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  redactDiagnosticText,
  RuntimeDiagnosticsCollector,
  sanitizeHttpTracePath,
} from '../src/server/diagnostics.ts';
import {
  loadPartialTransferMetaAsync,
  savePartialTransferMeta,
} from '../src/server/rangeDownload.ts';
import type { ActivityLogRecord, ServiceStatusSnapshot, SyncRunRecord } from '../src/server/types.ts';
import {
  buildHttpErrorReport,
  buildNetworkErrorReport,
  clearClientHttpTracesForTest,
  formatDiagnosticReportMarkdown,
  getRecentClientHttpTraces,
} from '../src/utils/diagnosticsReport.ts';

function makeMockStatus(): ServiceStatusSnapshot {
  return {
    podId: 'rgt-sync-0',
    uptimeSeconds: 420,
    schemaVersion: 27,
    debugLogging: true,
    build: {
      version: '1.59.0',
      gitSha: 'abcdef1234567890',
      gitUrl: null,
      gitRef: '1.59.0',
      builtAt: '2026-12-06T12:00:00Z',
    },
    activeRun: {
      id: 148,
      triggerType: 'download',
      mode: 'incremental',
      dryRun: false,
      status: 'running',
      startedAt: '2026-12-06T02:00:00Z',
      finishedAt: null,
      pagesCrawled: 0,
      newFound: 0,
      downloadedCount: 12,
      skippedCount: 0,
      failedCount: 1,
      bytesDownloaded: 2_000_000_000,
      rateLimitHits: 0,
      avgDelayMs: 650,
      errorSummary: null,
    },
    activeTransfer: {
      itemId: 500,
      filename: 'Battle Konchuuden (Japan).7z',
      systemName: 'psx-iso',
      remoteUrl: 'https://alucard.retrogametalk.com/download.php?file=test&key=supersecretkey',
      localPath: '/mnt/roms/psx-iso/battle-konchuuden/Battle Konchuuden (Japan).7z',
      bytesReceived: 25_165_824,
      totalBytes: 220_328_008,
      bytesPerSec: 1_500_000,
      activeChunks: 3,
      activeWorkers: 3,
      statusLabel: 'Downloading',
      statusDetail: 'url=https://alucard.retrogametalk.com/download.php?key=topsecret123',
    },
    transferHistory: [],
    currentPhase: 'Downloading queued releases',
    nextScheduledRunAt: null,
    scheduleEnabled: false,
    cronSchedule: '0 */6 * * *',
    lastWatermarkAt: null,
    rateLimiter: {
      currentDelayMs: 650,
      minDelayMs: 500,
      maxDelayMs: 15000,
      baseDelayMs: 650,
      backoffMultiplier: 2,
      consecutiveSuccesses: 10,
      rateLimitHits: 0,
      cooldownUntilMs: null,
      avgLatencyMs: 320,
      totalRequests: 40,
      history: [],
    },
    auth: {
      configured: true,
      authenticated: true,
      hasCompletedLogin: true,
      lastAuthenticatedAt: '2026-12-06T01:00:00Z',
      cookieCount: 5,
      lastCheckedAt: '2026-12-06T02:00:00Z',
      lastMessage: 'Authenticated',
    },
    storage: {
      downloadDir: '/mnt/roms',
      dataDir: '/data',
      writable: true,
      availability: 'online',
      errorCode: null,
      errorMessage: null,
      totalFilesOnDisk: 100,
      totalBytesOnDisk: 10_000_000,
      sqliteBytes: 5_000_000,
      diskFreeBytes: 3_400_000_000_000,
      diskTotalBytes: 4_000_000_000_000,
    },
    indexer: {
      active: false,
      scope: null,
      mode: null,
      phase: null,
      currentSystem: null,
      systemsCompleted: 0,
      systemsTotal: 0,
      currentPage: 0,
      totalPages: 0,
      indexedCount: 0,
      remainingUnindexedSystems: 0,
      lastError: null,
    },
    totals: {
      totalCatalogItems: 27204,
      availableItems: 21000,
      downloadedItems: 2535,
      skippedItems: 0,
      failedItems: 0,
      queuedItems: 3000,
      installedItems: 0,
      totalBytesMirrored: 147_000_000_000,
      totalRuns: 148,
    },
    systems: [],
    releaseTypes: [],
  };
}

describe('RuntimeDiagnosticsCollector & redaction', () => {
  it('redacts sensitive query parameters and auth/cookie strings', () => {
    const cleanPath = sanitizeHttpTracePath(
      '/api/items/download?key=abc123&token=secretTok&page=2&password=myPassword',
    );
    assert.ok(cleanPath.includes('key=%5BREDACTED%5D') || cleanPath.includes('key=[REDACTED]'));
    assert.ok(!cleanPath.includes('abc123'));
    assert.ok(!cleanPath.includes('secretTok'));
    assert.ok(!cleanPath.includes('myPassword'));
    assert.ok(cleanPath.includes('page=2'));

    const cleanLog = redactDiagnosticText(
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig Cookie: sid=xyz123 password=hunter2 url=https://a.test/?key=deadbeef&id=5',
    );
    assert.ok(!cleanLog.includes('eyJhbGciOiJIUzI1NiJ9'));
    assert.ok(!cleanLog.includes('sid=xyz123'));
    assert.ok(!cleanLog.includes('hunter2'));
    assert.ok(!cleanLog.includes('deadbeef'));
    assert.ok(cleanLog.includes('id=5'));
  });

  it('tracks mutations, errors, aborts, and event-loop stalls while ignoring fast 200 GETs', () => {
    const seenTraces: Array<{ method: string; statusCode: number | null; aborted: boolean }> = [];
    const seenStalls: number[] = [];
    const collector = new RuntimeDiagnosticsCollector({
      slowHttpThresholdMs: 500,
      stallThresholdMs: 1_000,
      onHttpTrace: (t) => seenTraces.push({ method: t.method, statusCode: t.statusCode, aborted: t.aborted }),
      onEventLoopStall: (s) => seenStalls.push(s.lagMs),
    });

    // Fast 200 GET should not clutter traces
    const fastGet = collector.beginHttpRequest('GET', '/api/status');
    assert.equal(fastGet.finish(200, false), null);

    // POST mutation should be traced
    const postIdx = collector.beginHttpRequest('POST', '/api/catalog/index');
    const postTrace = postIdx.finish(202, false);
    assert.ok(postTrace);
    assert.equal(postTrace.method, 'POST');
    assert.equal(postTrace.statusCode, 202);

    // Aborted request while in-flight + stall snapshot
    const pendingReq = collector.beginHttpRequest('POST', '/api/items/evict-files');
    const stall = collector.recordWatchdogSample(3_600, 500, () => ({
      activeRunId: 148,
      activeRunTrigger: 'download',
      currentPhase: 'Downloading queued releases',
      activeTransfersCount: 1,
      activeTransferFiles: ['psx-iso/Battle Konchuuden (Japan).7z'],
      indexerActive: true,
      indexerPhase: 'metadata',
      indexerSystem: 'ps2-iso',
      storageAvailability: 'online',
      storageWritable: true,
    }));
    assert.ok(stall);
    assert.equal(stall.lagMs, 3_100);
    assert.equal(stall.inFlightHttpCount, 1);
    assert.equal(stall.inFlightHttp[0]?.path, '/api/items/evict-files');
    assert.deepEqual(seenStalls, [3_100]);

    const abortTrace = pendingReq.finish(null, true);
    assert.ok(abortTrace);
    assert.equal(abortTrace.aborted, true);
    assert.equal(seenTraces.length, 2);

    // Build redacted diagnostic bundle
    const logs: ActivityLogRecord[] = [
      {
        id: 1,
        runId: 148,
        level: 'debug',
        message: 'Starting transfer',
        detail: 'url=https://alucard.retrogametalk.com/download.php?file=game.7z&key=secret999',
        createdAt: '2026-12-06T02:05:00Z',
      },
    ];
    const runs: SyncRunRecord[] = [];
    const bundle = collector.buildBundle({
      status: makeMockStatus(),
      recentLogs: logs,
      recentRuns: runs,
      logLimit: 20,
    });
    assert.equal(bundle.eventLoopStalls.length, 1);
    assert.equal(bundle.recentHttpTraces.length, 2);
    assert.ok(!JSON.stringify(bundle).includes('secret999'));
    assert.ok(!JSON.stringify(bundle).includes('topsecret123'));
  });
});

describe('loadPartialTransferMetaAsync', () => {
  it('reads valid partial metadata asynchronously and returns null when missing', async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'rgt-diag-part-'));
    try {
      const partPath = path.join(tmpDir, 'game.7z.part');
      assert.equal(await loadPartialTransferMetaAsync(partPath), null);

      await fs.promises.writeFile(partPath, Buffer.alloc(1024, 1));
      await savePartialTransferMeta(partPath, {
        version: 1,
        finalUrl: 'https://mirror.example/game.7z',
        etag: '"abc"',
        lastModified: null,
        totalBytes: 4096,
        completedRanges: [[0, 1023]],
        updatedAt: new Date().toISOString(),
      });

      const loaded = await loadPartialTransferMetaAsync(partPath);
      assert.ok(loaded);
      assert.equal(loaded.totalBytes, 4096);
      assert.deepEqual(loaded.completedRanges, [[0, 1023]]);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('client diagnostics report helpers', () => {
  it('builds actionable 502 reports and renders Markdown with server bundle or browser fallback', () => {
    clearClientHttpTracesForTest();
    const report = buildHttpErrorReport({
      action: 'Update Target Consoles',
      method: 'POST',
      endpoint: '/api/catalog/index',
      parsed: {
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        data: null,
        errorMessage: 'Bad Gateway',
        rawBodyPreview: 'Bad Gateway',
      },
      durationMs: 12_450,
      sseConnected: false,
    });

    assert.equal(report.httpStatus, 502);
    assert.equal(report.endpoint, '/api/catalog/index');
    assert.ok(report.hint?.toLowerCase().includes('reverse proxy'));
    assert.equal(getRecentClientHttpTraces(5).length, 1);

    const netReport = buildNetworkErrorReport({
      action: 'Queue Downloads',
      method: 'POST',
      endpoint: '/api/items/download',
      error: new TypeError('Failed to fetch'),
      durationMs: 3_200,
      sseConnected: false,
    });
    assert.equal(netReport.httpStatus, null);
    assert.ok(netReport.hint?.toLowerCase().includes('could not reach'));

    const fallbackMd = formatDiagnosticReportMarkdown({
      error: report,
      serverBundle: null,
      serverBundleError: 'Timed out after 4s',
      fallbackStatus: makeMockStatus(),
      fallbackLogs: [
        {
          id: 99,
          runId: 148,
          level: 'debug',
          message: 'Transfer wave active',
          detail: 'url=https://alucard.retrogametalk.com/download.php?key=leakedkey987',
          createdAt: '2026-12-06T02:05:40Z',
        },
      ],
      sseConnected: false,
      locationHref: '/#catalog',
      userAgent: 'TestAgent/1.0',
    });

    assert.ok(fallbackMd.includes('# RetroGameTalk Sync Diagnostic Report'));
    assert.ok(fallbackMd.includes('POST /api/catalog/index'));
    assert.ok(fallbackMd.includes('HTTP Status: 502 Bad Gateway'));
    assert.ok(fallbackMd.includes('Timed out after 4s'));
    assert.ok(fallbackMd.includes('from browser SSE buffer'));
    assert.ok(!fallbackMd.includes('leakedkey987'));
  });
});
