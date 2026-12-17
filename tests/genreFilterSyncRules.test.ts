import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  compileGenreFilter,
  evaluateGenreFilterMatch,
  formatGenreFilterSummary,
  isGenreFilterActive,
  matchSportsPackGenres,
  normalizeGenreFilterList,
  normalizeGenreFilterMode,
} from '../src/shared/genreFilter.ts';
import {
  diffSyncRules,
  doesCatalogReleaseMatchSyncRules,
  formatSyncRuleScopeSummary,
} from '../src/shared/syncRuleMatcher.ts';
import {
  buildConfigBackupSnapshot,
  parseAndValidateConfigBackup,
} from '../src/shared/configBackup.ts';

test('normalizes genre filter modes, deduplicates case-insensitively, and matches Sports Pack', () => {
  assert.equal(normalizeGenreFilterMode('exclude'), 'exclude');
  assert.equal(normalizeGenreFilterMode('INCLUDE'), 'include');
  assert.equal(normalizeGenreFilterMode('unknown'), 'all');
  assert.equal(normalizeGenreFilterMode(null), 'all');

  assert.deepEqual(
    normalizeGenreFilterList([' Sports ', 'baseball', 'SPORTS', '', 'Fishing']),
    ['baseball', 'Fishing', 'Sports'],
  );
  assert.deepEqual(normalizeGenreFilterList('Tennis,  soccer, TENNIS'), ['soccer', 'Tennis']);

  assert.equal(isGenreFilterActive('all', ['Sports']), false);
  assert.equal(isGenreFilterActive('exclude', []), false);
  assert.equal(isGenreFilterActive('exclude', ['Sports']), true);

  assert.equal(formatGenreFilterSummary('all', ['Sports']), '');
  assert.equal(formatGenreFilterSummary('exclude', ['Sports', 'Baseball']), 'Excluding Baseball, Sports');
  assert.equal(
    formatGenreFilterSummary('exclude', ['Sports', 'Baseball', 'Fishing', 'Tennis']),
    'Excluding Baseball, Fishing +2 more',
  );
  assert.equal(formatGenreFilterSummary('include', ['RPG', 'Action']), 'Only Action, RPG');

  const catalogGenres = ['Action', 'RPG', 'Sports', 'Baseball', 'Fishing', 'Wrestling', 'Puzzle', 'Sports / Golf'];
  assert.deepEqual(matchSportsPackGenres(catalogGenres), [
    'Baseball',
    'Fishing',
    'Sports',
    'Sports / Golf',
    'Wrestling',
  ]);
  assert.ok(matchSportsPackGenres([]).includes('Sports'));
  assert.ok(matchSportsPackGenres([]).includes('Fishing'));
});

test('evaluateGenreFilterMatch enforces exclude and include semantics accurately', () => {
  // Exclude mode: rejects any release carrying an excluded genre (case-insensitive)
  const hit = evaluateGenreFilterMatch(['Action', 'sports'], 'exclude', ['Sports', 'Fishing']);
  assert.equal(hit.allowed, false);
  assert.deepEqual(hit.matchedGenres, ['sports']);

  // Exclude mode: allows non-matching releases and uncategorized releases
  assert.equal(evaluateGenreFilterMatch(['RPG', 'Adventure'], 'exclude', ['Sports']).allowed, true);
  assert.equal(evaluateGenreFilterMatch([], 'exclude', ['Sports']).allowed, true);
  assert.equal(evaluateGenreFilterMatch(null, 'exclude', ['Sports']).allowed, true);

  // Include mode: requires at least one matching genre
  assert.equal(evaluateGenreFilterMatch(['RPG', 'Action'], 'include', ['rpg']).allowed, true);
  assert.equal(evaluateGenreFilterMatch(['Sports', 'Baseball'], 'include', ['RPG']).allowed, false);
  assert.equal(evaluateGenreFilterMatch([], 'include', ['RPG']).allowed, false);

  // Cache keys differ between modes and lists
  assert.notEqual(
    compileGenreFilter('exclude', ['Sports']).cacheKey,
    compileGenreFilter('include', ['Sports']).cacheKey,
  );
});

test('doesCatalogReleaseMatchSyncRules respects genre rules while Pin and Ignore overrides win', () => {
  const excludeSportsCfg = {
    systemFilter: 'snes',
    allowedReleaseTypes: ['retail'],
    genreFilterMode: 'exclude' as const,
    genreFilterList: ['Sports', 'Baseball', 'Fishing'],
  };

  // Standard Sports game excluded
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      {
        systemName: 'snes',
        releaseType: 'Retail ROM',
        genres: ['Sports', 'Basketball'],
      },
      excludeSportsCfg,
    ),
    false,
  );

  // RPG passes
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      {
        systemName: 'snes',
        releaseType: 'Retail ROM',
        genres: ['RPG'],
      },
      excludeSportsCfg,
    ),
    true,
  );

  // Pinned Sports game bypasses genre exclusion (e.g., NBA Jam exception)
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      {
        systemName: 'snes',
        releaseType: 'Retail ROM',
        genres: ['Sports', 'Basketball'],
        syncOverride: 'pin',
      },
      excludeSportsCfg,
    ),
    true,
  );

  // Ignored RPG stays excluded unless includeIgnored is requested
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      {
        systemName: 'snes',
        releaseType: 'Retail ROM',
        genres: ['RPG'],
        syncOverride: 'ignore',
      },
      excludeSportsCfg,
    ),
    false,
  );
  assert.equal(
    doesCatalogReleaseMatchSyncRules(
      {
        systemName: 'snes',
        releaseType: 'Retail ROM',
        genres: ['RPG'],
        syncOverride: 'ignore',
      },
      excludeSportsCfg,
      { includeIgnored: true },
    ),
    true,
  );

  // Scope summary appends active genre segment cleanly
  assert.equal(
    formatSyncRuleScopeSummary('snes', ['retail'], 'exclude', ['Sports', 'Fishing']),
    'snes · Retail Only · Excluding Fishing, Sports',
  );
  assert.equal(
    formatSyncRuleScopeSummary('snes', ['retail'], 'all', []),
    'snes · Retail Only',
  );
});

test('diffSyncRules detects genre changes and widening for live mid-run reload', () => {
  const base = {
    systemFilter: 'snes',
    allowedReleaseTypes: [],
    genreFilterMode: 'exclude' as const,
    genreFilterList: ['Sports', 'Baseball'],
  };

  // Adding another excluded genre narrows (not widened)
  const narrowed = diffSyncRules(base, {
    ...base,
    genreFilterList: ['Sports', 'Baseball', 'Fishing'],
  });
  assert.equal(narrowed.changed, true);
  assert.equal(narrowed.genresChanged, true);
  assert.equal(narrowed.genresWidened, false);
  assert.match(narrowed.changeSummary, /Genres: Excluding/);

  // Removing an excluded genre widens
  const widenedByRemoval = diffSyncRules(base, {
    ...base,
    genreFilterList: ['Sports'],
  });
  assert.equal(widenedByRemoval.changed, true);
  assert.equal(widenedByRemoval.genresChanged, true);
  assert.equal(widenedByRemoval.genresWidened, true);

  // Switching back to All Genres widens
  const widenedToAll = diffSyncRules(base, {
    ...base,
    genreFilterMode: 'all',
    genreFilterList: [],
  });
  assert.equal(widenedToAll.changed, true);
  assert.equal(widenedToAll.genresChanged, true);
  assert.equal(widenedToAll.genresWidened, true);
  assert.match(widenedToAll.changeSummary, /All genres enabled/);

  // Adding an allowed genre in include mode widens
  const widenedInclude = diffSyncRules(
    { systemFilter: 'snes', allowedReleaseTypes: [], genreFilterMode: 'include', genreFilterList: ['RPG'] },
    { systemFilter: 'snes', allowedReleaseTypes: [], genreFilterMode: 'include', genreFilterList: ['RPG', 'Action'] },
  );
  assert.equal(widenedInclude.genresChanged, true);
  assert.equal(widenedInclude.genresWidened, true);
});

test('SQLite migration v37, config backup, catalog queries, genre counts, and preflight enforce Genre Filter end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgt-genre-filter-test-'));
  const prevDataDir = process.env.DATA_DIR;
  const prevDownloadDir = process.env.DOWNLOAD_DIR;
  process.env.DATA_DIR = tmpDir;
  process.env.DOWNLOAD_DIR = path.join(tmpDir, 'repository');

  try {
    const db = await import('../src/server/db.ts');
    const sqlite = db.initDb();

    const insertStmt = sqlite.prepare(`
      INSERT INTO catalog_releases (
        remote_url, remote_path, local_path, system_name, title, release_type, release_tags_json,
        genres_json, status, file_size_bytes, sync_override, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = '2026-12-17T12:00:00Z';

    const fixtures: Array<{
      title: string;
      genres: string[];
      override?: 'default' | 'pin' | 'ignore';
    }> = [
      { title: 'Chrono Trigger', genres: ['RPG', 'Adventure'] },
      { title: 'Super Metroid', genres: ['Action', 'Adventure'] },
      { title: 'Ken Griffey Jr Baseball', genres: ['Sports', 'Baseball'] },
      { title: 'Bass Masters Classic', genres: ['Sports', 'Fishing'] },
      { title: 'NBA Jam', genres: ['Sports', 'Basketball'], override: 'pin' },
      { title: 'Mystery Homebrew', genres: [] },
    ];

    fixtures.forEach((f, idx) => {
      insertStmt.run(
        `https://example.invalid/snes/game-${idx}`,
        `snes/game-${idx}`,
        path.join(tmpDir, 'repository', 'snes', `game-${idx}.zip`),
        'snes',
        f.title,
        'Retail ROM',
        JSON.stringify(['Retail ROM']),
        JSON.stringify(f.genres),
        'available',
        4096,
        f.override || 'default',
        now,
      );
    });

    // Genre counts endpoint helper returns sorted counts
    const genreCounts = db.listCatalogGenreCounts();
    assert.equal(genreCounts.totalCataloged, 6);
    assert.equal(genreCounts.genres[0].name, 'Sports');
    assert.equal(genreCounts.genres[0].count, 3);

    // Default config is unfiltered
    const initialCfg = db.getPublicConfig();
    assert.equal(initialCfg.genreFilterMode, 'all');
    assert.deepEqual(initialCfg.genreFilterList, []);

    // Persist Exclude Sports & Fishing
    const updatedCfg = db.updateConfig({
      systemFilter: 'snes',
      genreFilterMode: 'exclude',
      genreFilterList: ['Sports', 'Fishing'],
    });
    assert.equal(updatedCfg.genreFilterMode, 'exclude');
    assert.deepEqual(updatedCfg.genreFilterList, ['Fishing', 'Sports']);

    // Sync Rules Catalog query skips Baseball & Fishing, keeps RPG, Action, Pinned NBA Jam, and Uncategorized
    const catalogMatched = db.queryRepositoryItems({ syncRules: true });
    assert.deepEqual(
      catalogMatched.items.map((i) => i.title).sort(),
      ['Chrono Trigger', 'Mystery Homebrew', 'NBA Jam', 'Super Metroid'],
    );
    assert.equal(catalogMatched.facets.counts?.syncRulesMatched, 4);

    // queryRepositoryItemIds matches identically
    const idsMatched = db.queryRepositoryItemIds({ syncRules: true });
    assert.equal(idsMatched.total, 4);

    // listCatalogReleasesForRuleSync (Index-First Full Sync) matches identically
    const ruleSyncList = db.listCatalogReleasesForRuleSync(updatedCfg);
    assert.equal(ruleSyncList.matched.length, 4);
    assert.equal(ruleSyncList.excludedByRulesCount, 2);

    // Preflight reflects genre filter and invalidates cache when switched to Include Only RPG
    const preflightExclude = db.computeSyncPreflightSummary();
    assert.equal(preflightExclude.hasCustomGenreFilter, true);
    assert.equal(preflightExclude.totalRuleMatched, 4);
    assert.equal(preflightExclude.excludedByRulesCount, 2);
    assert.match(preflightExclude.ruleScopeLabel, /Excluding Fishing, Sports/);

    db.updateConfig({
      genreFilterMode: 'include',
      genreFilterList: ['RPG'],
    });
    const preflightInclude = db.computeSyncPreflightSummary();
    assert.equal(preflightInclude.hasCustomGenreFilter, true);
    assert.equal(preflightInclude.totalRuleMatched, 2); // Chrono Trigger + Pinned NBA Jam
    assert.equal(preflightInclude.excludedByRulesCount, 4);
    assert.match(preflightInclude.ruleScopeLabel, /Only RPG/);

    // Config backup round-trip + backward compatibility with older backup missing genre fields
    const current = db.getPublicConfig();
    const snapshot = buildConfigBackupSnapshot(current, '1.67.0');
    assert.equal(snapshot.settings.syncRules.genreFilterMode, 'include');
    assert.deepEqual(snapshot.settings.syncRules.genreFilterList, ['RPG']);

    const importOther = parseAndValidateConfigBackup(
      {
        ...snapshot,
        settings: {
          ...snapshot.settings,
          syncRules: {
            ...snapshot.settings.syncRules,
            genreFilterMode: 'exclude',
            genreFilterList: ['Sports', 'Wrestling'],
          },
        },
      },
      current,
    );
    assert.equal(importOther.valid, true);
    if (importOther.valid) {
      assert.equal(importOther.patch.genreFilterMode, 'exclude');
      assert.deepEqual(importOther.patch.genreFilterList, ['Sports', 'Wrestling']);
    }

    const legacySnapshot = structuredClone(snapshot);
    delete legacySnapshot.settings.syncRules.genreFilterMode;
    delete legacySnapshot.settings.syncRules.genreFilterList;
    const legacyImport = parseAndValidateConfigBackup(legacySnapshot, current);
    assert.equal(legacyImport.valid, true);
    if (legacyImport.valid) {
      assert.equal(legacyImport.patch.genreFilterMode, undefined);
      assert.equal(legacyImport.patch.genreFilterList, undefined);
    }
  } finally {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevDownloadDir === undefined) delete process.env.DOWNLOAD_DIR;
    else process.env.DOWNLOAD_DIR = prevDownloadDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
