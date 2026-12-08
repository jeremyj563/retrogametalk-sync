import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  initDb,
  listKnownDownloadMirrorHosts,
  upsertCatalogRelease,
  upsertReleaseFile,
} from '../src/server/db.ts';
import { AdaptiveRateLimiter } from '../src/server/rateLimiter.ts';
import {
  buildMirrorHostFallbackUrl,
  formatNetworkErrorStandalone,
  isDnsResolutionError,
  isEligibleMirrorFallbackHost,
  isMissingMirrorHostDownloadUrl,
  isRetryableDownloadStreamError,
  RetroGameTalkClient,
  type DiscoveredRelease,
} from '../src/server/rgtClient.ts';
import { createDefaultStorageFolderConfig } from '../src/shared/storageFolderMappings.ts';
import type { ScraperConfigInternal } from '../src/server/types.ts';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-dns-fallback-'));
const tempDataDir = path.join(tempRoot, 'data');
const tempDownloadDir = path.join(tempRoot, 'downloads');
fs.mkdirSync(tempDataDir, { recursive: true });
fs.mkdirSync(tempDownloadDir, { recursive: true });

process.env.DATA_DIR = tempDataDir;
process.env.DOWNLOAD_DIR = tempDownloadDir;

after(() => {
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

function makeConfig(): ScraperConfigInternal {
  return {
    baseUrl: 'https://retrogametalk.com/repo/',
    loginUrl: 'https://retrogametalk.com/login/',
    dataDir: tempDataDir,
    downloadDir: tempDownloadDir,
    minFreeDiskGb: 2,
    username: 'tester',
    password: 'secret',
    hasPassword: true,
    cronSchedule: '0 */6 * * *',
    scheduleEnabled: false,
    userAgent: 'RetroGameTalk-Sync-Test/1.0',
    minDelayMs: 10,
    baseDelayMs: 20,
    maxDelayMs: 5_000,
    backoffMultiplier: 1.5,
    requestTimeoutMs: 15_000,
    maxRetries: 1,
    maxConcurrency: 1,
    adaptiveBurstEnabled: false,
    adaptiveBurstMax: 6,
    downloadChunkConcurrency: 1,
    downloadChunkMinSizeMb: 32,
    systemFilter: '',
    allowedReleaseTypes: [],
    discoveredSystems: ['psx-iso'],
    lastWatermarkAt: null,
    romNamingTemplate: '{filename}',
    romSanitizeFat32: true,
    romMaxFilenameLen: 180,
    storageFolderConfig: createDefaultStorageFolderConfig(),
    autoDownloadNewReleases: true,
    updatedAt: new Date().toISOString(),
    envOverrides: [],
  };
}

function makeRateLimiter(): AdaptiveRateLimiter {
  return new AdaptiveRateLimiter({
    baseDelayMs: 10,
    minDelayMs: 5,
    maxDelayMs: 5_000,
    backoffMultiplier: 1.5,
  });
}

const RAW_IMPIT_DNS_ERR = new Error(
  'Failed to connect to the server. Reason: hyper_util::client::legacy::Error( Connect, ConnectError( "dns error", DnsError { inner: Custom { kind: Uncategorized, error: "failed to lookup address information: Name does not resolve", }, }, ), )',
);

test('formatNetworkErrorStandalone converts raw impit DNS errors into actionable diagnostics naming the host', () => {
  assert.equal(isDnsResolutionError(RAW_IMPIT_DNS_ERR), true);
  assert.equal(isRetryableDownloadStreamError(RAW_IMPIT_DNS_ERR), false);

  const missingHostUrl =
    'https://download.php/?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&exp=1796540000&u=78412&w=0&key=deadbeef';
  assert.equal(isMissingMirrorHostDownloadUrl(missingHostUrl), true);

  const missingHostMsg = formatNetworkErrorStandalone(RAW_IMPIT_DNS_ERR, missingHostUrl);
  assert.match(missingHostMsg, /Upstream RetroGameTalk broken download link/i);
  assert.match(missingHostMsg, /"download\.php"/);
  assert.match(missingHostMsg, /server_id/i);
  assert.doesNotMatch(missingHostMsg, /hyper_util/);

  const retiredMirrorMsg = formatNetworkErrorStandalone(
    RAW_IMPIT_DNS_ERR,
    'https://retired71.retrogametalk.com/download.php?file=Yume.7z',
    'https://retrogametalk.com/repo/psx-iso/yume-nikki-ps-demo/',
  );
  assert.match(retiredMirrorMsg, /retired71\.retrogametalk\.com/);
  assert.match(retiredMirrorMsg, /redirected from retrogametalk\.com/);
  assert.doesNotMatch(retiredMirrorMsg, /hyper_util/);
});

test('buildMirrorHostFallbackUrl and isEligibleMirrorFallbackHost rewrite broken download.php URLs safely', () => {
  const brokenMissingHost =
    'https://download.php/?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&exp=1796540000&u=78412&w=0&key=deadbeef';
  assert.equal(
    buildMirrorHostFallbackUrl(brokenMissingHost, 'squall.retrogametalk.com'),
    'https://squall.retrogametalk.com/download.php?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&exp=1796540000&u=78412&w=0&key=deadbeef',
  );

  const brokenSubdomain =
    'https://old71.retrogametalk.com/download.php?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&key=deadbeef';
  assert.equal(
    buildMirrorHostFallbackUrl(brokenSubdomain, 'meryl.retrogametalk.com'),
    'https://meryl.retrogametalk.com/download.php?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&key=deadbeef',
  );

  assert.equal(buildMirrorHostFallbackUrl(brokenMissingHost, 'download.php'), null);
  assert.equal(buildMirrorHostFallbackUrl('https://retrogametalk.com/repo/psx-iso/yume/', 'meryl.retrogametalk.com'), null);

  assert.equal(isEligibleMirrorFallbackHost('squall.retrogametalk.com', 'https://retrogametalk.com/repo/'), true);
  assert.equal(isEligibleMirrorFallbackHost('retrogametalk.com', 'https://retrogametalk.com/repo/'), false);
  assert.equal(isEligibleMirrorFallbackHost('www.retrogametalk.com', 'https://retrogametalk.com/repo/'), false);
  assert.equal(isEligibleMirrorFallbackHost('download.php', 'https://retrogametalk.com/repo/'), false);
  assert.equal(isEligibleMirrorFallbackHost('evil.example.com', 'https://retrogametalk.com/repo/'), false);
});

test('downloadFileAtomic recovers missing-host download.php URL by probing known same-domain mirrors', async () => {
  const client = new RetroGameTalkClient(makeRateLimiter());
  const config = makeConfig();
  const payload = Buffer.from('7z\xbc\xaf\x27\x1cmock-yume-nikki-archive');

  const brokenUrl =
    'https://download.php/?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&exp=1796540000&u=78412&w=0&key=deadbeef';
  const mirror1Url =
    'https://meryl.retrogametalk.com/download.php?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&exp=1796540000&u=78412&w=0&key=deadbeef';
  const mirror2Url =
    'https://squall.retrogametalk.com/download.php?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&exp=1796540000&u=78412&w=0&key=deadbeef';

  const requested: string[] = [];
  (client as unknown as { fetchWithRedirects: (...args: unknown[]) => Promise<unknown> }).fetchWithRedirects = async (
    url: unknown,
  ) => {
    const reqUrl = String(url);
    requested.push(reqUrl);
    if (reqUrl === brokenUrl) {
      throw RAW_IMPIT_DNS_ERR;
    }
    if (reqUrl === mirror1Url) {
      return { response: new Response('Not Found', { status: 404 }), finalUrl: reqUrl, latencyMs: 12 };
    }
    if (reqUrl === mirror2Url) {
      return {
        response: new Response(payload, {
          status: 200,
          headers: {
            'content-type': 'application/x-7z-compressed',
            'content-length': String(payload.length),
          },
        }),
        finalUrl: reqUrl,
        latencyMs: 15,
      };
    }
    throw new Error(`Unexpected URL: ${reqUrl}`);
  };

  const release: DiscoveredRelease = {
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/yume-nikki-ps-demo/#Yume%20Nikki%20PS%20%28v0.00%29.7z',
    pageUrl: 'https://retrogametalk.com/repo/psx-iso/yume-nikki-ps-demo/',
    downloadUrl: brokenUrl,
    remotePath: 'psx-iso/yume-nikki-ps-demo/Yume Nikki PS (v0.00).7z',
    filename: 'Yume Nikki PS (v0.00).7z',
    displayLabel: 'Yume Nikki PS (v0.00).7z',
    systemName: 'psx-iso',
    releaseType: 'Homebrew',
    title: 'Yume Nikki PS',
    publishedAt: null,
  };

  const res = await client.downloadFileAtomic(
    release,
    config,
    new AbortController().signal,
    () => undefined,
    undefined,
    { fallbackMirrorHosts: ['evil.example.com', 'meryl.retrogametalk.com', 'squall.retrogametalk.com'] },
  );

  assert.equal(res.outcome, 'downloaded');
  assert.equal(res.bytes, payload.length);
  assert.equal(res.resolvedDownloadUrl, mirror2Url);
  assert.deepEqual(requested, [brokenUrl, mirror1Url, mirror2Url]);
  assert.deepEqual(fs.readFileSync(res.localPath), payload);
});

test('downloadFileAtomic stops mirror probing early after consecutive 403s without invalidating auth session', async () => {
  const client = new RetroGameTalkClient(makeRateLimiter());
  const config = makeConfig();
  (client as unknown as { setAuthState: (s: unknown) => void }).setAuthState({
    configured: true,
    authenticated: true,
    cookieCount: 4,
    lastMessage: 'Authenticated',
  });

  const brokenUrl =
    'https://download.php/?file=Yume%20Nikki%20PS%20%28v0.00%29.7z&id=279893&platform=psx-iso&key=bad';

  const requested: string[] = [];
  (client as unknown as { fetchWithRedirects: (...args: unknown[]) => Promise<unknown> }).fetchWithRedirects = async (
    url: unknown,
  ) => {
    const reqUrl = String(url);
    requested.push(reqUrl);
    if (reqUrl === brokenUrl) {
      throw RAW_IMPIT_DNS_ERR;
    }
    return { response: new Response('Forbidden', { status: 403 }), finalUrl: reqUrl, latencyMs: 10 };
  };

  const release: DiscoveredRelease = {
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/yume-nikki-ps-demo/#missing.7z',
    pageUrl: 'https://retrogametalk.com/repo/psx-iso/yume-nikki-ps-demo/',
    downloadUrl: brokenUrl,
    remotePath: 'psx-iso/yume-nikki-ps-demo/Yume Nikki PS (v0.00) missing.7z',
    filename: 'Yume Nikki PS (v0.00) missing.7z',
    displayLabel: 'Yume Nikki PS (v0.00) missing.7z',
    systemName: 'psx-iso',
    releaseType: 'Homebrew',
    title: 'Yume Nikki PS',
    publishedAt: null,
  };

  await assert.rejects(
    () =>
      client.downloadFileAtomic(
        release,
        config,
        new AbortController().signal,
        () => undefined,
        undefined,
        {
          fallbackMirrorHosts: [
            'meryl.retrogametalk.com',
            'squall.retrogametalk.com',
            'rinoa.retrogametalk.com',
            'snake.retrogametalk.com',
          ],
        },
      ),
    /Upstream RetroGameTalk broken download link:.*download\.php.*probed 2 known mirror\(s\) \(2 HTTP 403\/401\)/,
  );

  // Initial failing request + only 2 mirrors probed before stopping early
  assert.equal(requested.length, 3);
  assert.equal(client.getAuthStatus(config).authenticated, true);
});

test('downloadFileAtomic uses alternateDownloadUrls before mirror host probing on DNS error', async () => {
  const client = new RetroGameTalkClient(makeRateLimiter());
  const config = makeConfig();
  const payload = Buffer.from('PK\x03\x04alt-mirror-bytes');

  const badPrimary = 'https://dead-primary.retrogametalk.com/download.php?file=AltTest.zip&key=1';
  const goodAlt = 'https://rinoa.retrogametalk.com/download.php?file=AltTest.zip&key=2';

  const requested: string[] = [];
  (client as unknown as { fetchWithRedirects: (...args: unknown[]) => Promise<unknown> }).fetchWithRedirects = async (
    url: unknown,
  ) => {
    const reqUrl = String(url);
    requested.push(reqUrl);
    if (reqUrl === badPrimary) throw RAW_IMPIT_DNS_ERR;
    if (reqUrl === goodAlt) {
      return {
        response: new Response(payload, {
          status: 200,
          headers: { 'content-type': 'application/zip', 'content-length': String(payload.length) },
        }),
        finalUrl: reqUrl,
        latencyMs: 9,
      };
    }
    throw new Error(`Unexpected URL: ${reqUrl}`);
  };

  const release: DiscoveredRelease = {
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/alt-test/#AltTest.zip',
    pageUrl: 'https://retrogametalk.com/repo/psx-iso/alt-test/',
    downloadUrl: badPrimary,
    alternateDownloadUrls: [goodAlt],
    remotePath: 'psx-iso/alt-test/AltTest.zip',
    filename: 'AltTest.zip',
    displayLabel: 'AltTest.zip',
    systemName: 'psx-iso',
    releaseType: 'Retail ROM',
    title: 'Alt Test',
    publishedAt: null,
  };

  const res = await client.downloadFileAtomic(
    release,
    config,
    new AbortController().signal,
    () => undefined,
  );

  assert.equal(res.outcome, 'downloaded');
  assert.equal(res.resolvedDownloadUrl, goodAlt);
  assert.deepEqual(requested, [badPrimary, goodAlt]);
});

test('listKnownDownloadMirrorHosts prioritizes verified same-system mirrors and excludes invalid/external hosts', () => {
  initDb();
  const psxItem = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/sample-psx/',
    remotePath: 'psx-iso/sample-psx',
    localPath: path.join(tempDownloadDir, 'psx-iso/sample-psx'),
    systemName: 'psx-iso',
    title: 'Sample PSX',
    status: 'downloaded',
  });
  const snesItem = upsertCatalogRelease({
    remoteUrl: 'https://retrogametalk.com/repo/snes-rom/sample-snes/',
    remotePath: 'snes-rom/sample-snes',
    localPath: path.join(tempDownloadDir, 'snes-rom/sample-snes'),
    systemName: 'snes-rom',
    title: 'Sample SNES',
    status: 'downloaded',
  });

  // Two SNES files on meryl, one PSX file on squall, plus invalid/external rows that must be ignored
  for (let i = 1; i <= 2; i += 1) {
    upsertReleaseFile({
      releaseId: snesItem.id,
      remoteUrl: `https://retrogametalk.com/repo/snes-rom/sample-snes/#snes-${i}.zip`,
      downloadUrl: `https://meryl.retrogametalk.com/download.php?file=snes-${i}.zip&key=a`,
      remotePath: `snes-rom/sample-snes/snes-${i}.zip`,
      localPath: path.join(tempDownloadDir, `snes-rom/sample-snes/snes-${i}.zip`),
      filename: `snes-${i}.zip`,
      status: 'downloaded',
      fileSizeBytes: 100,
    });
  }
  upsertReleaseFile({
    releaseId: psxItem.id,
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/sample-psx/#psx-1.7z',
    downloadUrl: 'https://squall.retrogametalk.com/download.php?file=psx-1.7z&key=b',
    remotePath: 'psx-iso/sample-psx/psx-1.7z',
    localPath: path.join(tempDownloadDir, 'psx-iso/sample-psx/psx-1.7z'),
    filename: 'psx-1.7z',
    status: 'downloaded',
    fileSizeBytes: 100,
  });
  upsertReleaseFile({
    releaseId: psxItem.id,
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/sample-psx/#bad-ext.7z',
    downloadUrl: 'https://evil.example.com/download.php?file=bad-ext.7z&key=c',
    remotePath: 'psx-iso/sample-psx/bad-ext.7z',
    localPath: path.join(tempDownloadDir, 'psx-iso/sample-psx/bad-ext.7z'),
    filename: 'bad-ext.7z',
    status: 'downloaded',
    fileSizeBytes: 100,
  });
  upsertReleaseFile({
    releaseId: psxItem.id,
    remoteUrl: 'https://retrogametalk.com/repo/psx-iso/sample-psx/#failed-host.7z',
    downloadUrl: 'https://dead.retrogametalk.com/download.php?file=failed-host.7z&key=d',
    remotePath: 'psx-iso/sample-psx/failed-host.7z',
    localPath: path.join(tempDownloadDir, 'psx-iso/sample-psx/failed-host.7z'),
    filename: 'failed-host.7z',
    status: 'failed',
    errorMessage: 'DNS error',
    fileSizeBytes: 0,
  });

  const psxMirrors = listKnownDownloadMirrorHosts('https://retrogametalk.com/repo/', 'psx-iso');
  assert.deepEqual(psxMirrors, ['squall.retrogametalk.com', 'meryl.retrogametalk.com']);

  const snesMirrors = listKnownDownloadMirrorHosts('https://retrogametalk.com/repo/', 'snes-rom');
  assert.deepEqual(snesMirrors, ['meryl.retrogametalk.com', 'squall.retrogametalk.com']);
});
