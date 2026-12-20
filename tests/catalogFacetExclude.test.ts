import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { invertVisibleSelection } from '../src/components/MultiSelectFilterDropdown.tsx';

test('invertVisibleSelection flips visible options while preserving hidden selections', () => {
  const allGenres = ['Action', 'Adventure', 'Puzzle', 'RPG', 'Sports'];

  // Full list invert
  assert.deepEqual(invertVisibleSelection(['Sports'], allGenres), [
    'Action',
    'Adventure',
    'Puzzle',
    'RPG',
  ]);

  // Double-invert returns the original set
  const once = invertVisibleSelection(['Sports', 'Puzzle'], allGenres);
  assert.deepEqual(once, ['Action', 'Adventure', 'RPG']);
  assert.deepEqual(invertVisibleSelection(once, allGenres).sort(), ['Puzzle', 'Sports']);

  // Search-filtered visible subset preserves selections outside the search results
  const visibleSearch = ['Action', 'Adventure'];
  assert.deepEqual(invertVisibleSelection(['Sports', 'Action'], visibleSearch), [
    'Sports',
    'Adventure',
  ]);

  // Empty visible list leaves selection unchanged
  assert.deepEqual(invertVisibleSelection(['Sports'], []), ['Sports']);
});

test('SQLite catalog queries and ID lookups support Exclude (NOT) match mode across all multi-value facets', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-catalog-exclude-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevDownloadDir = process.env.DOWNLOAD_DIR;
  process.env.DATA_DIR = tmpDir;
  process.env.DOWNLOAD_DIR = path.join(tmpDir, 'repository');

  try {
    const db = await import('../src/server/db.ts');
    const sqlite = db.initDb();

    const insertStmt = sqlite.prepare(`
      INSERT INTO catalog_releases (
        remote_url, remote_path, local_path, system_name, title,
        release_type, release_tags_json, genres_json, regions_json, languages_json, sources_json,
        status, file_size_bytes, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', 2048, ?)
    `);

    const now = new Date().toISOString();
    const fixtures = [
      {
        title: 'Chrono Trigger',
        tags: ['Retail ROM'],
        genres: ['RPG', 'Adventure'],
        regions: ['USA'],
        languages: ['English'],
        sources: ['No-Intro'],
      },
      {
        title: 'Super Mario World (Hack)',
        tags: ['ROM Hack', 'Translation'],
        genres: ['Platformer'],
        regions: ['Japan', 'USA'],
        languages: ['English', 'Japanese'],
        sources: ['RGT Community'],
      },
      {
        title: 'Ken Griffey Jr Baseball',
        tags: ['Retail ROM'],
        genres: ['Sports', 'Baseball'],
        regions: ['USA'],
        languages: ['English'],
        sources: ['No-Intro'],
      },
      {
        title: 'Mutant League Football',
        tags: ['Retail ROM'],
        genres: ['Action', 'Sports'],
        regions: ['USA', 'Europe'],
        languages: ['English'],
        sources: ['No-Intro'],
      },
      {
        title: 'Tetris Attack',
        tags: ['Retail ROM'],
        genres: ['Puzzle'],
        regions: ['Japan'],
        languages: ['Japanese'],
        sources: ['Redump'],
      },
      {
        title: 'Uncategorized Demo',
        tags: ['Homebrew'],
        genres: [],
        regions: [],
        languages: [],
        sources: [],
      },
    ];

    fixtures.forEach((f, idx) => {
      insertStmt.run(
        `https://example.invalid/snes/item-${idx}`,
        `snes/item-${idx}`,
        path.join(tmpDir, 'repository', 'snes', `item-${idx}.zip`),
        'snes',
        f.title,
        f.tags[0] || 'Retail ROM',
        JSON.stringify(f.tags),
        JSON.stringify(f.genres),
        JSON.stringify(f.regions),
        JSON.stringify(f.languages),
        JSON.stringify(f.sources),
        now,
      );
    });

    // 1. Single-genre ANY vs EXCLUDE (also verifies query cache separation)
    const onlySports = db.queryRepositoryItems({ genre: ['Sports'], genreMode: 'any' });
    assert.deepEqual(
      onlySports.items.map((i) => i.title).sort(),
      ['Ken Griffey Jr Baseball', 'Mutant League Football'],
    );

    const excludeSports = db.queryRepositoryItems({ genre: ['Sports'], genreMode: 'exclude' });
    assert.equal(excludeSports.total, 4);
    assert.deepEqual(
      excludeSports.items.map((i) => i.title).sort(),
      ['Chrono Trigger', 'Super Mario World (Hack)', 'Tetris Attack', 'Uncategorized Demo'],
    );
    // Disjunctive genre counts still report how many Sports items exist under other filters
    assert.equal(excludeSports.facets.counts?.genres?.Sports, 2);
    assert.equal(excludeSports.facets.counts?.genres?.RPG, 1);

    // queryRepositoryItemIds matches queryRepositoryItems identically
    const excludeSportsIds = db.queryRepositoryItemIds({ genre: ['Sports'], genreMode: 'exclude' });
    assert.equal(excludeSportsIds.total, 4);
    assert.deepEqual(
      [...excludeSportsIds.ids].sort((a, b) => a - b),
      excludeSports.items.map((i) => i.id).sort((a, b) => a - b),
    );

    // 2. Multi-genre EXCLUDE
    const excludeSportsAndPuzzle = db.queryRepositoryItems({
      genre: ['Sports', 'Puzzle'],
      genreMode: 'exclude',
    });
    assert.deepEqual(
      excludeSportsAndPuzzle.items.map((i) => i.title).sort(),
      ['Chrono Trigger', 'Super Mario World (Hack)', 'Uncategorized Demo'],
    );
    const excludeSportsAndPuzzleIds = db.queryRepositoryItemIds({
      genre: ['Sports', 'Puzzle'],
      genreMode: 'exclude',
    });
    assert.equal(excludeSportsAndPuzzleIds.total, 3);

    // 3. Tag / Type EXCLUDE
    const excludeHacksAndHomebrew = db.queryRepositoryItems({
      tag: ['ROM Hack', 'Homebrew'],
      tagMode: 'exclude',
    });
    assert.deepEqual(
      excludeHacksAndHomebrew.items.map((i) => i.title).sort(),
      ['Chrono Trigger', 'Ken Griffey Jr Baseball', 'Mutant League Football', 'Tetris Attack'],
    );
    assert.equal(
      db.queryRepositoryItemIds({ tag: ['ROM Hack', 'Homebrew'], tagMode: 'exclude' }).total,
      4,
    );

    // 4. Region EXCLUDE (excludes both Japan-only and Japan+USA, keeps uncategorized)
    const excludeJapan = db.queryRepositoryItems({ region: ['Japan'], regionMode: 'exclude' });
    assert.deepEqual(
      excludeJapan.items.map((i) => i.title).sort(),
      ['Chrono Trigger', 'Ken Griffey Jr Baseball', 'Mutant League Football', 'Uncategorized Demo'],
    );
    assert.equal(db.queryRepositoryItemIds({ region: ['Japan'], regionMode: 'exclude' }).total, 4);

    // 5. Language EXCLUDE
    const excludeJapanese = db.queryRepositoryItems({
      language: ['Japanese'],
      languageMode: 'exclude',
    });
    assert.deepEqual(
      excludeJapanese.items.map((i) => i.title).sort(),
      ['Chrono Trigger', 'Ken Griffey Jr Baseball', 'Mutant League Football', 'Uncategorized Demo'],
    );
    assert.equal(
      db.queryRepositoryItemIds({ language: ['Japanese'], languageMode: 'exclude' }).total,
      4,
    );

    // 6. Source EXCLUDE
    const excludeNoIntro = db.queryRepositoryItems({
      source: ['No-Intro'],
      sourceMode: 'exclude',
    });
    assert.deepEqual(
      excludeNoIntro.items.map((i) => i.title).sort(),
      ['Super Mario World (Hack)', 'Tetris Attack', 'Uncategorized Demo'],
    );
    assert.equal(
      db.queryRepositoryItemIds({ source: ['No-Intro'], sourceMode: 'exclude' }).total,
      3,
    );
  } finally {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevDownloadDir === undefined) delete process.env.DOWNLOAD_DIR;
    else process.env.DOWNLOAD_DIR = prevDownloadDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
