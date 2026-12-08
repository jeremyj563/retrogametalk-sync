import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { performance } from 'node:perf_hooks';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-perf-test-'));
process.env.DATA_DIR = tmpDir;
process.env.DOWNLOAD_DIR = path.join(tmpDir, 'roms');

const {
  initDb,
  getDbInstance,
  updateConfig,
  saveDiscoveredSystems,
  queryRepositoryItems,
  computeSyncPreflightSummary,
  appendActivityLog,
  updateSystemIndexCursor,
  setRuntimeStateJson,
  setCatalogItemsSyncOverride,
  invalidateCatalogReadCaches,
} = await import('../src/server/db.ts');
const { StorageHealthProber } = await import('../src/server/storageHealth.ts');

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('20,000-row catalog query (syncRules + multi region/language) & preflight avoid event-loop stalls and preserve exact cache invalidation', () => {
  initDb();
  const db = getDbInstance();

  const consoles = [
    'nes-roms', 'snes-rom', 'n64-roms', 'gba-roms', 'gbc-roms', 'gb-roms',
    'nds-roms', '3ds-roms', 'gcn-iso', 'wii-iso', 'psx-iso', 'ps2-iso',
    'psp-iso', 'vita', 'sega_genesis_roms', 'sega_cd_isos', 'sega_saturn_isos',
    'dreamcast-isos', 'sms_roms', 'game_gear_roms', 'turbografx-16', 'turbografx-cd',
    'atari-2600', 'atari-7800', 'neo-geo', 'wonderswan', 'sega-pico', '3do',
    'jaguar', 'lynx', 'ngp', 'pc-fx', 'colecovision', 'intellivision', 'msx', 'virtual-boy',
  ];

  updateConfig({
    systemFilter: consoles.join(','),
    allowedReleaseTypes: ['retail', 'translation:en', 'hack'],
  });
  saveDiscoveredSystems(consoles);

  const regionsPool = [
    '["USA"]',
    '["Japan"]',
    '["Europe"]',
    '["World"]',
    '["USA","Europe"]',
    '["Japan","USA"]',
  ];
  const languagesPool = [
    '["English"]',
    '["Japanese"]',
    '["English Patched"]',
    '["French","German"]',
    '["English","Japanese"]',
  ];
  const genresPool = ['["Action"]', '["RPG"]', '["Platformer","Adventure"]', '["Puzzle"]'];
  const tagsPool = ['["Retail ROM"]', '["English Patched"]', '["Hack"]', '["Demo"]', '["BIOS"]'];
  const sourcesPool = ['["No-Intro"]', '["Redump"]', '["Romhacking"]'];
  const statusesPool = ['available', 'available', 'available', 'queued', 'downloaded', 'failed'];

  const ROW_COUNT = 20_000;
  const insertStmt = db.prepare(`
    INSERT INTO catalog_releases (
      remote_url, wp_post_id, remote_path, local_path, system_name, title, release_type,
      release_tags_json, genres_json, regions_json, languages_json, sources_json,
      file_size_bytes, status, sync_override, is_favorite, user_rating,
      published_at, discovered_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const seedTx = db.transaction(() => {
    for (let i = 1; i <= ROW_COUNT; i += 1) {
      const sys = consoles[i % consoles.length];
      const tagJson = tagsPool[i % tagsPool.length];
      const releaseType =
        tagJson.includes('English Patched')
          ? 'English Patched'
          : tagJson.includes('Hack')
            ? 'Hack'
            : tagJson.includes('Demo')
              ? 'Demo'
              : 'Retail ROM';
      const ts = new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString();
      insertStmt.run(
        `https://retrogametalk.com/repository/${sys}/game-${i}/`,
        10_000 + i,
        `${sys}/game-${i}`,
        path.join(tmpDir, 'roms', sys, `game-${i}`),
        sys,
        `Retro Title #${i}`,
        releaseType,
        tagJson,
        genresPool[i % genresPool.length],
        regionsPool[i % regionsPool.length],
        languagesPool[i % languagesPool.length],
        sourcesPool[i % sourcesPool.length],
        (i % 500) * 1024 * 1024,
        statusesPool[i % statusesPool.length],
        i % 250 === 0 ? 'ignore' : i % 333 === 0 ? 'pin' : 'default',
        i % 50 === 0 ? 1 : 0,
        i % 3 === 0 ? 4.6 : null,
        ts,
        ts,
      );
    }
  });
  seedTx();

  const queryParams = {
    search: '',
    sort: 'submitted_desc',
    limit: 150,
    offset: 0,
    syncRules: true,
    region: ['USA', 'World', 'Japan'],
    regionMode: 'any',
    language: ['English', 'English Patched'],
    languageMode: 'any',
  };

  invalidateCatalogReadCaches();

  // 1. Cold query benchmark on 20,000 rows (production exact filter shape)
  const coldItemsStart = performance.now();
  const coldItems = queryRepositoryItems(queryParams);
  const coldItemsMs = performance.now() - coldItemsStart;

  assert.equal(coldItems.items.length, 150);
  assert.ok(coldItems.total > 5_000, `Expected >5000 matched items, got ${coldItems.total}`);
  assert.ok(coldItems.facets.regions.includes('Europe'), 'Disjunctive region facet should include omitted Europe');
  assert.ok(coldItems.facets.languages.includes('Japanese'), 'Disjunctive language facet should include omitted Japanese');
  assert.equal(coldItems.facets.counts?.syncRulesMatched, coldItems.total);
  assert.ok(
    coldItemsMs < 500,
    `Expected cold 20k queryRepositoryItems < 500ms, took ${coldItemsMs.toFixed(1)}ms`,
  );

  // 2. Warm cache hit after non-catalog operational writes (logs, runtime_state, console index cursors)
  appendActivityLog('info', 'Delta scan tick', null, null);
  setRuntimeStateJson('test_key', { ok: true });
  updateSystemIndexCursor('psx-iso', {
    lastIndexedAt: new Date().toISOString(),
    fullyIndexed: true,
    scope: 'filtered',
    totalWpPosts: 556,
    totalPages: 6,
    pagesIndexed: 6,
  });

  const warmItemsStart = performance.now();
  const warmItems = queryRepositoryItems(queryParams);
  const warmItemsMs = performance.now() - warmItemsStart;
  assert.equal(warmItems.total, coldItems.total);
  assert.ok(
    warmItemsMs < 15,
    `Expected warm cached queryRepositoryItems < 15ms after non-catalog writes, took ${warmItemsMs.toFixed(2)}ms`,
  );

  // 3. Cold & warm computeSyncPreflightSummary benchmark
  const coldPreflightStart = performance.now();
  const coldPreflight = computeSyncPreflightSummary();
  const coldPreflightMs = performance.now() - coldPreflightStart;

  assert.equal(coldPreflight.totalCataloged, ROW_COUNT);
  assert.ok(coldPreflight.freshConsoles.includes('psx-iso'));
  assert.equal(coldPreflight.samplePendingReleases.length, 8);
  assert.ok(
    coldPreflightMs < 350,
    `Expected cold 20k computeSyncPreflightSummary < 350ms, took ${coldPreflightMs.toFixed(1)}ms`,
  );

  // Updating another console's index cursor must preserve the cached catalog tally (<15ms)
  // while immediately reflecting the newly fresh console!
  updateSystemIndexCursor('snes-rom', {
    lastIndexedAt: new Date().toISOString(),
    fullyIndexed: true,
    scope: 'filtered',
    totalWpPosts: 556,
    totalPages: 6,
    pagesIndexed: 6,
  });

  const warmPreflightStart = performance.now();
  const warmPreflight = computeSyncPreflightSummary();
  const warmPreflightMs = performance.now() - warmPreflightStart;

  assert.ok(warmPreflight.freshConsoles.includes('snes-rom'));
  assert.equal(warmPreflight.totalRuleMatched, coldPreflight.totalRuleMatched);
  assert.ok(
    warmPreflightMs < 15,
    `Expected warm cached computeSyncPreflightSummary < 15ms after cursor update, took ${warmPreflightMs.toFixed(2)}ms`,
  );

  // 4. Exact cache invalidation on catalog mutations (both helper and raw SQL)
  const firstMatchedId = coldItems.items[0].id;
  setCatalogItemsSyncOverride({ ids: [firstMatchedId], syncOverride: 'ignore' });
  const afterIgnore = queryRepositoryItems(queryParams);
  assert.equal(afterIgnore.total, coldItems.total - 1);

  const secondMatchedId = afterIgnore.items[0].id;
  db.prepare(`UPDATE catalog_releases SET sync_override = 'ignore' WHERE id = ?`).run(secondMatchedId);
  const afterRawSql = queryRepositoryItems(queryParams);
  assert.equal(afterRawSql.total, coldItems.total - 2);

  const afterRawPreflight = computeSyncPreflightSummary();
  assert.equal(afterRawPreflight.excludedByRulesCount, coldPreflight.excludedByRulesCount + 2);

  console.log(
    `[PERF 20k rows] items cold=${coldItemsMs.toFixed(1)}ms warm=${warmItemsMs.toFixed(2)}ms | preflight cold=${coldPreflightMs.toFixed(1)}ms warm=${warmPreflightMs.toFixed(2)}ms`,
  );
});

test('StorageHealthProber resists false-positive STORAGE_PROBE_TIMEOUT when event loop stalls briefly', async () => {
  const probeDir = path.join(tmpDir, 'probe-dir');
  fs.mkdirSync(probeDir, { recursive: true });

  let probeCount = 0;
  const prober = new StorageHealthProber({
    fsOps: {
      mkdir: async () => undefined,
      writeFile: async () => {
        probeCount += 1;
        // Simulate fast underlying filesystem I/O completing in 5ms
        await new Promise((r) => setTimeout(r, 5));
      },
      unlink: async () => undefined,
      statfs: async () => ({ bavail: 1_000_000, blocks: 2_000_000, bsize: 4096 }),
    },
  });

  // Prime cache as online
  const initial = await prober.probe(probeDir, { timeoutMs: 250, confirmTimeoutMs: 250, onlineTtlMs: 1 });
  assert.equal(initial.availability, 'online');

  await new Promise((r) => setTimeout(r, 10));

  // Start probe with a 250ms timeout, then synchronously block the event loop for 850ms
  // (simulating >2x confirmTimeoutMs CPU lag while the underlying fs op already completed).
  const probePromise = prober.probe(probeDir, {
    timeoutMs: 250,
    confirmTimeoutMs: 250,
    confirmTimeouts: 2,
    onlineTtlMs: 1,
  });

  const blockUntil = Date.now() + 850;
  while (Date.now() < blockUntil) {
    // Busy-wait to simulate a main-thread stall
  }

  const result = await probePromise;
  assert.equal(result.availability, 'online');
  assert.equal(result.writable, true);
  assert.ok(probeCount >= 2);
});
