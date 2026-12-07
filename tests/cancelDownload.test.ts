import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-cancel-download-test-'));
const tempDataDir = path.join(tempRoot, 'data');
const tempDownloadDir = path.join(tempRoot, 'downloads');
fs.mkdirSync(tempDataDir, { recursive: true });
fs.mkdirSync(tempDownloadDir, { recursive: true });

process.env.DATA_DIR = tempDataDir;
process.env.DOWNLOAD_DIR = tempDownloadDir;
process.env.SCRAPER_MIN_FREE_DISK_GB = '0';

after(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('cancelCatalogItemsDownloadState resets downloading/queued state, preserves downloaded siblings, and applies ignoreInSync', async () => {
  const {
    initDb,
    upsertCatalogRelease,
    upsertReleaseFile,
    cancelCatalogItemsDownloadState,
    getRepositoryItemById,
  } = await import('../src/server/db.ts');
  initDb();

  // 1. Single-file downloading item -> available (without ignore)
  const singleLocalPath = path.join(tempDownloadDir, 'snes-roms', 'cancel-single-test', 'cancel-single.zip');
  const single = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-roms/cancel-single-test/',
    remotePath: 'snes-roms/cancel-single-test/cancel-single.zip',
    localPath: singleLocalPath,
    systemName: 'snes-roms',
    title: 'Cancel Single Test',
    status: 'downloading',
  });
  upsertReleaseFile({
    releaseId: single.id,
    remoteUrl: 'https://retrogametalk.com/download/cancel-single.zip',
    downloadUrl: 'https://retrogametalk.com/download/cancel-single.zip',
    remotePath: 'snes-roms/cancel-single-test/cancel-single.zip',
    localPath: singleLocalPath,
    filename: 'cancel-single.zip',
    status: 'downloading',
    errorMessage: 'Transient glitch',
  });

  const singleRes = cancelCatalogItemsDownloadState([single.id], { ignoreInSync: false });
  assert.equal(singleRes.canceledIds.length, 1);
  assert.equal(singleRes.ignoredCount, 0);
  const singleAfter = getRepositoryItemById(single.id)!;
  assert.equal(singleAfter.status, 'available');
  assert.equal(singleAfter.syncOverride, 'default');
  assert.equal(singleAfter.files[0].status, 'available');
  assert.equal(singleAfter.files[0].errorMessage, null);

  // 2. Multi-file item (1 downloaded + 1 downloading) -> partial + ignore
  const multiDir = path.join(tempDownloadDir, 'psx-iso', 'cancel-multi-test');
  const multi = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/cancel-multi-test/',
    remotePath: 'psx-iso/cancel-multi-test',
    localPath: multiDir,
    systemName: 'psx-iso',
    title: 'Cancel Multi Test',
    status: 'downloading',
  });
  upsertReleaseFile({
    releaseId: multi.id,
    remoteUrl: 'https://retrogametalk.com/download/cancel-multi-disc1.chd',
    downloadUrl: 'https://retrogametalk.com/download/cancel-multi-disc1.chd',
    remotePath: 'psx-iso/cancel-multi-test/cancel-multi-disc1.chd',
    localPath: path.join(multiDir, 'cancel-multi-disc1.chd'),
    filename: 'cancel-multi-disc1.chd',
    fileSizeBytes: 1024,
    status: 'downloaded',
    downloadedAt: new Date().toISOString(),
  });
  upsertReleaseFile({
    releaseId: multi.id,
    remoteUrl: 'https://retrogametalk.com/download/cancel-multi-disc2.chd',
    downloadUrl: 'https://retrogametalk.com/download/cancel-multi-disc2.chd',
    remotePath: 'psx-iso/cancel-multi-test/cancel-multi-disc2.chd',
    localPath: path.join(multiDir, 'cancel-multi-disc2.chd'),
    filename: 'cancel-multi-disc2.chd',
    status: 'downloading',
  });

  const multiRes = cancelCatalogItemsDownloadState([multi.id], { ignoreInSync: true });
  assert.equal(multiRes.ignoredCount, 1);
  const multiAfter = getRepositoryItemById(multi.id)!;
  assert.equal(multiAfter.status, 'partial');
  assert.equal(multiAfter.syncOverride, 'ignore');
  const disc1 = multiAfter.files.find((f) => f.filename === 'cancel-multi-disc1.chd')!;
  const disc2 = multiAfter.files.find((f) => f.filename === 'cancel-multi-disc2.chd')!;
  assert.equal(disc1.status, 'downloaded');
  assert.equal(disc2.status, 'available');
});

test('orchestrator.cancelCatalogItemDownload aborts only the target transfer, discards .part files, marks Ignore, and leaves sibling transfers running', async () => {
  const {
    initDb,
    upsertCatalogRelease,
    getInternalConfig,
    getRepositoryItemById,
    createSyncRun,
  } = await import('../src/server/db.ts');
  const { ScraperOrchestrator } = await import('../src/server/orchestrator.ts');

  initDb();
  const cfg = getInternalConfig();
  const orchestrator = new ScraperOrchestrator();

  const dirA = path.join(tempDownloadDir, 'gba-roms', 'parallel-cancel-a');
  const dirB = path.join(tempDownloadDir, 'gba-roms', 'parallel-keep-b');
  const filePathA = path.join(dirA, 'game-a.zip');
  const filePathB = path.join(dirB, 'game-b.zip');
  fs.mkdirSync(dirA, { recursive: true });
  fs.mkdirSync(dirB, { recursive: true });

  const itemA = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/gba-roms/parallel-cancel-a/',
    remotePath: 'gba-roms/parallel-cancel-a/game-a.zip',
    localPath: filePathA,
    systemName: 'gba-roms',
    title: 'Parallel Cancel Target A',
    status: 'queued',
  });
  const itemB = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/gba-roms/parallel-keep-b/',
    remotePath: 'gba-roms/parallel-keep-b/game-b.zip',
    localPath: filePathB,
    systemName: 'gba-roms',
    title: 'Parallel Keep Sibling B',
    status: 'queued',
  });

  let resolveStartedA!: () => void;
  let resolveStartedB!: () => void;
  const startedA = new Promise<void>((r) => {
    resolveStartedA = r;
  });
  const startedB = new Promise<void>((r) => {
    resolveStartedB = r;
  });
  let finishB!: () => void;
  const gateB = new Promise<void>((r) => {
    finishB = r;
  });

  let signalAAborted = false;
  let signalBAborted = false;

  const internalOrch = orchestrator as unknown as {
    client: {
      downloadFileAtomic: (
        release: { filename: string; remotePath: string; downloadUrl: string },
        cfg: unknown,
        signal: AbortSignal,
      ) => Promise<{
        outcome: 'downloaded' | 'skipped';
        localPath: string;
        remotePath: string;
        filename: string;
        bytes: number;
        resolvedDownloadUrl: string;
      }>;
    };
    downloadReleaseFile: (
      releaseId: number,
      release: Record<string, unknown>,
      cfg: unknown,
      runId: number,
      signal: AbortSignal,
      runLogger: (...args: unknown[]) => void,
      parentContext?: unknown,
    ) => Promise<{ downloaded: boolean; skipped: boolean; failed: boolean; bytes: number }>;
    activeTransfers: Map<string, unknown>;
  };

  internalOrch.client.downloadFileAtomic = async (release, _cfg, signal) => {
    const absPath = path.resolve(tempDownloadDir, release.remotePath);
    const partPath = `${absPath}.part`;
    const metaPath = `${partPath}.meta.json`;
    fs.writeFileSync(partPath, Buffer.from('partial-bytes'));
    fs.writeFileSync(metaPath, JSON.stringify({ version: 1 }));

    if (release.filename === 'game-a.zip') {
      resolveStartedA();
      await new Promise<void>((_resolve, reject) => {
        if (signal.aborted) {
          signalAAborted = true;
          reject(new Error('Aborted'));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            signalAAborted = true;
            reject(new Error('Aborted'));
          },
          { once: true },
        );
      });
    } else {
      resolveStartedB();
      signal.addEventListener(
        'abort',
        () => {
          signalBAborted = true;
        },
        { once: true },
      );
      await gateB;
      fs.renameSync(partPath, absPath);
      fs.rmSync(metaPath, { force: true });
      return {
        outcome: 'downloaded',
        localPath: absPath,
        remotePath: release.remotePath,
        filename: release.filename,
        bytes: 13,
        resolvedDownloadUrl: release.downloadUrl,
      };
    }
    throw new Error('unreachable');
  };

  const run = createSyncRun('download', 'incremental', false);
  const runAbort = new AbortController();
  const noopLog = () => undefined;

  const dlPromiseA = internalOrch.downloadReleaseFile(
    itemA.id,
    {
      remoteUrl: 'https://retrogametalk.com/download/game-a.zip',
      pageUrl: itemA.remoteUrl,
      downloadUrl: 'https://retrogametalk.com/download/game-a.zip',
      remotePath: 'gba-roms/parallel-cancel-a/game-a.zip',
      filename: 'game-a.zip',
      displayLabel: 'game-a.zip',
      systemName: 'gba-roms',
      releaseType: 'English Translation',
      title: itemA.title,
      publishedAt: null,
    },
    cfg,
    run.id,
    runAbort.signal,
    noopLog,
    itemA,
  );

  const dlPromiseB = internalOrch.downloadReleaseFile(
    itemB.id,
    {
      remoteUrl: 'https://retrogametalk.com/download/game-b.zip',
      pageUrl: itemB.remoteUrl,
      downloadUrl: 'https://retrogametalk.com/download/game-b.zip',
      remotePath: 'gba-roms/parallel-keep-b/game-b.zip',
      filename: 'game-b.zip',
      displayLabel: 'game-b.zip',
      systemName: 'gba-roms',
      releaseType: 'English Translation',
      title: itemB.title,
      publishedAt: null,
    },
    cfg,
    run.id,
    runAbort.signal,
    noopLog,
    itemB,
  );

  await Promise.all([startedA, startedB]);
  assert.equal(fs.existsSync(`${filePathA}.part`), true);
  assert.equal(fs.existsSync(`${filePathA}.part.meta.json`), true);
  assert.equal(internalOrch.activeTransfers.size, 2);

  // Cancel item A with ignoreInSync: true while item B keeps downloading
  const cancelRes = await orchestrator.cancelCatalogItemDownload(itemA.id, { ignoreInSync: true });
  const outcomeA = await dlPromiseA;

  assert.equal(signalAAborted, true, 'Item A signal should have aborted');
  assert.equal(signalBAborted, false, 'Sibling Item B signal must NOT abort');
  assert.equal(runAbort.signal.aborted, false, 'Run-wide signal must NOT abort');
  assert.equal(cancelRes.wasActive, true);
  assert.equal(cancelRes.ignoredInSync, true);
  assert.equal(cancelRes.item.status, 'available');
  assert.equal(cancelRes.item.syncOverride, 'ignore');
  assert.equal(outcomeA.downloaded, false);
  assert.equal(outcomeA.failed, false);

  // Partial files for A must be gone
  assert.equal(fs.existsSync(`${filePathA}.part`), false);
  assert.equal(fs.existsSync(`${filePathA}.part.meta.json`), false);
  assert.equal(fs.existsSync(filePathA), false);

  // Only B remains in activeTransfers; let B complete cleanly
  assert.equal(internalOrch.activeTransfers.size, 1);
  finishB();
  const outcomeB = await dlPromiseB;
  assert.equal(outcomeB.downloaded, true);
  assert.equal(fs.existsSync(filePathB), true);
  assert.equal(getRepositoryItemById(itemB.id)!.status, 'downloaded');
  assert.equal(getRepositoryItemById(itemA.id)!.status, 'available');
  assert.equal(getRepositoryItemById(itemA.id)!.syncOverride, 'ignore');
});

test('orchestrator.deleteCatalogItems immediately aborts an active download and leaves zero orphaned files or DB errors', async () => {
  const {
    initDb,
    upsertCatalogRelease,
    getInternalConfig,
    getRepositoryItemById,
    createSyncRun,
  } = await import('../src/server/db.ts');
  const { ScraperOrchestrator } = await import('../src/server/orchestrator.ts');

  initDb();
  const cfg = getInternalConfig();
  const orchestrator = new ScraperOrchestrator();

  const relDir = path.join(tempDownloadDir, 'nds-roms', 'delete-while-active');
  const finalFilePath = path.join(relDir, 'active-game.zip');
  fs.mkdirSync(relDir, { recursive: true });

  const item = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repository/nds-roms/delete-while-active/',
    remotePath: 'nds-roms/delete-while-active/active-game.zip',
    localPath: finalFilePath,
    systemName: 'nds-roms',
    title: 'Delete While Downloading Game',
    status: 'queued',
  });

  let resolveStarted!: () => void;
  const started = new Promise<void>((r) => {
    resolveStarted = r;
  });
  let aborted = false;

  const internalOrch = orchestrator as unknown as {
    client: {
      downloadFileAtomic: (
        release: { remotePath: string },
        cfg: unknown,
        signal: AbortSignal,
      ) => Promise<never>;
    };
    downloadReleaseFile: (
      releaseId: number,
      release: Record<string, unknown>,
      cfg: unknown,
      runId: number,
      signal: AbortSignal,
      runLogger: (...args: unknown[]) => void,
      parentContext?: unknown,
    ) => Promise<{ downloaded: boolean; skipped: boolean; failed: boolean; bytes: number }>;
    activeTransfers: Map<string, unknown>;
  };

  internalOrch.client.downloadFileAtomic = async (release, _cfg, signal) => {
    const absPath = path.resolve(tempDownloadDir, release.remotePath);
    fs.writeFileSync(`${absPath}.part`, Buffer.from('in-flight-partial-data'));
    fs.writeFileSync(`${absPath}.part.meta.json`, JSON.stringify({ version: 1 }));
    resolveStarted();
    await new Promise<void>((_resolve, reject) => {
      if (signal.aborted) {
        aborted = true;
        reject(new Error('Aborted'));
        return;
      }
      signal.addEventListener(
        'abort',
        () => {
          aborted = true;
          reject(new Error('Aborted'));
        },
        { once: true },
      );
    });
    throw new Error('unreachable');
  };

  const run = createSyncRun('download', 'incremental', false);
  const runAbort = new AbortController();

  const dlPromise = internalOrch.downloadReleaseFile(
    item.id,
    {
      remoteUrl: 'https://retrogametalk.com/download/active-game.zip',
      pageUrl: item.remoteUrl,
      downloadUrl: 'https://retrogametalk.com/download/active-game.zip',
      remotePath: 'nds-roms/delete-while-active/active-game.zip',
      filename: 'active-game.zip',
      displayLabel: 'active-game.zip',
      systemName: 'nds-roms',
      releaseType: 'English Translation',
      title: item.title,
      publishedAt: null,
    },
    cfg,
    run.id,
    runAbort.signal,
    () => undefined,
    item,
  );

  await started;
  assert.equal(internalOrch.activeTransfers.size, 1);
  assert.equal(fs.existsSync(`${finalFilePath}.part`), true);

  const delRes = await orchestrator.deleteCatalogItems([item.id]);
  const dlOutcome = await dlPromise;

  assert.equal(aborted, true, 'Active transfer must abort immediately when deleted');
  assert.equal(delRes.deletedCount, 1);
  assert.equal(dlOutcome.downloaded, false);
  assert.equal(dlOutcome.failed, false);
  assert.equal(internalOrch.activeTransfers.size, 0, 'Deleted transfer must disappear from activeTransfers');
  assert.equal(getRepositoryItemById(item.id), null, 'Catalog row must remain deleted');
  assert.equal(fs.existsSync(finalFilePath), false, 'No orphaned final file may remain on disk');
  assert.equal(fs.existsSync(`${finalFilePath}.part`), false, 'No orphaned .part file may remain on disk');
  assert.equal(fs.existsSync(`${finalFilePath}.part.meta.json`), false, 'No orphaned meta sidecar may remain');
});
