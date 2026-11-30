import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { ReleaseMetadata } from '../src/server/types.ts';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-catalog-facet-counts-'));
const tempDataDir = path.join(tempRoot, 'data');
const tempDownloadDir = path.join(tempRoot, 'downloads');

process.env.DATA_DIR = tempDataDir;
process.env.DOWNLOAD_DIR = tempDownloadDir;

type DbModule = typeof import('../src/server/db.ts');
let dbMod: DbModule;

let psxPortId = 0;
let psxHomebrewId = 0;
let psxTransAiId = 0;
let psxDownloadedId = 0;
let snesHomebrewId = 0;
let snesCatalanId = 0;
let colPsxId = 0;

function makeMeta(
  title: string,
  systemSlug: string,
  wpPostId: number,
  overrides: Partial<ReleaseMetadata> = {},
): ReleaseMetadata {
  return {
    wpPostId,
    wpPostType: 'post',
    title,
    subtitle: null,
    consoleName: systemSlug.toUpperCase(),
    publisher: 'Studio',
    developer: 'Studio',
    releaseYear: '1998',
    genres: ['Action'],
    regions: ['USA'],
    languages: ['English'],
    sources: ['Redump'],
    formats: ['.chd'],
    releaseTags: ['Retail ROM'],
    downloadsCount: null,
    releasedAgo: null,
    updatedDate: null,
    publishedAt: '2026-11-10T10:00:00Z',
    remoteUpdatedAt: '2026-11-10T10:00:00Z',
    specs: [],
    descriptionHtml: '',
    descriptionText: '',
    coverUrl: null,
    coverLocalRelPath: null,
    screenshotUrls: [],
    screenshotLocalRelPaths: [],
    downloadHints: [],
    sourcePageUrl: `https://retrogametalk.com/repository/${systemSlug}/${wpPostId}/`,
    fetchedAt: '2026-11-10T10:00:00Z',
    ...overrides,
  };
}

before(async () => {
  fs.mkdirSync(tempDataDir, { recursive: true });
  fs.mkdirSync(tempDownloadDir, { recursive: true });
  dbMod = await import('../src/server/db.ts');
  const database = dbMod.initDb();

  // PS1 Not Downloaded: Port (RPG, Japan)
  psxPortId = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/psx-port/',
    remotePath: '/repository/psx-iso/psx-port/',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'psx-port'),
    systemName: 'psx-iso',
    title: 'PSX Port Game',
    estimatedBytes: 100_000_000,
    metadata: makeMeta('PSX Port Game', 'psx-iso', 9001, {
      releaseTags: ['Port'],
      genres: ['RPG'],
      regions: ['Japan'],
      languages: ['English'],
      sources: ['Homebrew Hub'],
    }),
  }).id;

  // PS1 Not Downloaded: Homebrew (Action, USA), failed status
  psxHomebrewId = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/psx-homebrew/',
    remotePath: '/repository/psx-iso/psx-homebrew/',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'psx-homebrew'),
    systemName: 'psx-iso',
    title: 'PSX Homebrew Game',
    estimatedBytes: 50_000_000,
    metadata: makeMeta('PSX Homebrew Game', 'psx-iso', 9002, {
      releaseTags: ['Homebrew'],
      genres: ['Action'],
      regions: ['USA'],
      languages: ['English'],
      sources: ['Homebrew Hub'],
    }),
  }).id;
  database.prepare("UPDATE catalog_releases SET status = 'failed' WHERE id = ?").run(psxHomebrewId);

  // PS1 Not Downloaded: English Translation + AI Assisted (RPG, Japan)
  psxTransAiId = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/psx-trans-ai/',
    remotePath: '/repository/psx-iso/psx-trans-ai/',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'psx-trans-ai'),
    systemName: 'psx-iso',
    title: 'PSX Translated RPG',
    estimatedBytes: 250_000_000,
    metadata: makeMeta('PSX Translated RPG', 'psx-iso', 9003, {
      releaseTags: ['English Translation', 'AI Assisted'],
      genres: ['RPG'],
      regions: ['Japan'],
      languages: ['English', 'Japanese'],
      sources: ['Romhacking'],
    }),
  }).id;

  // PS1 Downloaded: English Translation (Adventure, USA)
  psxDownloadedId = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/psx-iso/psx-downloaded/',
    remotePath: '/repository/psx-iso/psx-downloaded/',
    localPath: path.join(tempDownloadDir, 'psx-iso', 'psx-downloaded'),
    systemName: 'psx-iso',
    title: 'PSX Downloaded Translation',
    estimatedBytes: 300_000_000,
    metadata: makeMeta('PSX Downloaded Translation', 'psx-iso', 9004, {
      releaseTags: ['English Translation'],
      genres: ['Adventure'],
      regions: ['USA'],
      languages: ['English'],
      sources: ['Redump'],
    }),
  }).id;
  database.prepare("UPDATE catalog_releases SET status = 'downloaded' WHERE id = ?").run(psxDownloadedId);

  // SNES Not Downloaded: Homebrew (Platformer, USA)
  snesHomebrewId = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-rom/snes-homebrew/',
    remotePath: '/repository/snes-rom/snes-homebrew/',
    localPath: path.join(tempDownloadDir, 'snes-rom', 'snes-homebrew'),
    systemName: 'snes-rom',
    title: 'SNES Homebrew',
    estimatedBytes: 2_000_000,
    metadata: makeMeta('SNES Homebrew', 'snes-rom', 9005, {
      releaseTags: ['Homebrew'],
      genres: ['Platformer'],
      regions: ['USA'],
      languages: ['English'],
      sources: ['No-Intro'],
    }),
  }).id;

  // SNES Not Downloaded: Catalan Translation (Puzzle, Europe) + Pinned
  snesCatalanId = dbMod.upsertIndexedWpRelease({
    remoteUrl: 'https://retrogametalk.com/repository/snes-rom/snes-catalan/',
    remotePath: '/repository/snes-rom/snes-catalan/',
    localPath: path.join(tempDownloadDir, 'snes-rom', 'snes-catalan'),
    systemName: 'snes-rom',
    title: 'SNES Catalan Game',
    estimatedBytes: 1_500_000,
    metadata: makeMeta('SNES Catalan Game', 'snes-rom', 9006, {
      releaseTags: ['Catalan Translation'],
      genres: ['Puzzle'],
      regions: ['Europe'],
      languages: ['Catalan'],
      sources: ['Romhacking'],
    }),
  }).id;
  dbMod.setCatalogItemsSyncOverride({ ids: [snesCatalanId], syncOverride: 'pin' });
  dbMod.setCatalogItemsSyncOverride({ ids: [psxPortId], syncOverride: 'ignore' });

  const col = dbMod.createUserCollection({ name: 'Favorites Mix' });
  colPsxId = col.id;
  dbMod.addItemsToUserCollection(colPsxId, [psxPortId, psxDownloadedId, snesCatalanId]);
});

after(() => {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
});

test('filter facet counts reflect active filters (disjunctive OR for active dropdown, scoped by all other filters)', () => {
  // User selects System: psx-iso + Types: Port, Homebrew (OR) + Local: Not Downloaded
  const res = dbMod.queryRepositoryItems({
    system: ['psx-iso'],
    tag: ['Port', 'Homebrew'],
    tagMode: 'any',
    downloaded: 'exclude',
    limit: 50,
    offset: 0,
  });

  assert.equal(res.total, 2);

  // Types (OR) must reflect ONLY psx-iso + Not Downloaded (3 games: Port, Homebrew, English Translation+AI Assisted)
  // Must NOT include global SNES-only types (Catalan Translation) or downloaded PS1 items!
  assert.deepEqual(res.facets.counts?.tags, {
    'AI Assisted': 1,
    'English Translation': 1,
    Homebrew: 1,
    Port: 1,
  });
  assert.equal(res.facets.tags.includes('Catalan Translation'), false);

  // Systems (OR) must reflect Port/Homebrew + Not Downloaded across ALL systems (psx-iso: 2, snes-rom: 1)
  assert.deepEqual(res.facets.counts?.systems, {
    'psx-iso': 2,
    'snes-rom': 1,
  });

  // Inactive dimensions (genres, regions, languages, sources, statuses, collections, syncOverrides)
  // must reflect the exact 2 matched items (PSX Port + PSX Homebrew)!
  assert.deepEqual(res.facets.counts?.genres, {
    Action: 1,
    RPG: 1,
  });
  assert.deepEqual(res.facets.counts?.regions, {
    Japan: 1,
    USA: 1,
  });
  assert.deepEqual(res.facets.counts?.languages, {
    English: 2,
  });
  assert.deepEqual(res.facets.counts?.sources, {
    'Homebrew Hub': 2,
  });
  assert.equal(res.facets.counts?.statuses?.failed, 1);
  assert.equal(res.facets.counts?.statuses?.needs_retry, 1);
  assert.equal(res.facets.counts?.statuses?.available, 1);
  assert.equal(res.facets.counts?.statuses?.downloaded, 0);

  // Collections count reflects only the 1 collection member matching current filters (psxPortId)
  assert.equal(res.facets.counts?.collections?.[String(colPsxId)], 1);

  // Sync override counts reflect only current filters (psxPortId is ignored, snesCatalanId pinned is excluded by psx-iso)
  assert.deepEqual(res.facets.counts?.syncOverrides, {
    pinned: 0,
    ignored: 1,
  });
});

test('All (AND) match mode uses conjunctive counts for its own facet dimension', () => {
  const res = dbMod.queryRepositoryItems({
    system: ['psx-iso'],
    tag: ['English Translation'],
    tagMode: 'all',
    downloaded: 'exclude',
    limit: 50,
    offset: 0,
  });

  assert.equal(res.total, 1);
  // Only tags co-occurring on the matched game (psxTransAiId) should be counted in AND mode
  assert.deepEqual(res.facets.counts?.tags, {
    'AI Assisted': 1,
    'English Translation': 1,
  });
  assert.equal(res.facets.tags.includes('Port'), false);
  assert.equal(res.facets.tags.includes('Homebrew'), false);
});

test('unfiltered query returns full catalog facet counts across all systems and types', () => {
  const res = dbMod.queryRepositoryItems({ limit: 50, offset: 0 });
  assert.equal(res.total, 6);
  assert.deepEqual(res.facets.counts?.systems, {
    'psx-iso': 4,
    'snes-rom': 2,
  });
  assert.equal(res.facets.counts?.tags?.['English Translation'], 2);
  assert.equal(res.facets.counts?.tags?.['Catalan Translation'], 1);
  assert.equal(res.facets.counts?.tags?.Homebrew, 2);
  assert.equal(res.facets.counts?.collections?.[String(colPsxId)], 3);
  assert.deepEqual(res.facets.counts?.syncOverrides, {
    pinned: 1,
    ignored: 1,
  });
});
