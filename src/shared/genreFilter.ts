export type GenreFilterMode = 'all' | 'exclude' | 'include';

export function normalizeGenreFilterMode(raw: unknown): GenreFilterMode {
  if (typeof raw !== 'string') return 'all';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'exclude' || normalized === 'include') {
    return normalized;
  }
  return 'all';
}

export function normalizeGenreFilterList(raw: unknown): string[] {
  const rawList: string[] = Array.isArray(raw)
    ? raw.map((item) => (typeof item === 'string' ? item : String(item ?? '')))
    : typeof raw === 'string'
      ? raw.split(',')
      : [];

  const seenLower = new Set<string>();
  const result: string[] = [];
  for (const entry of rawList) {
    const trimmed = entry.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seenLower.has(lower)) continue;
    seenLower.add(lower);
    result.push(trimmed);
  }

  return result.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

export interface CompiledGenreFilter {
  mode: GenreFilterMode;
  genres: string[];
  genresLowerSet: ReadonlySet<string>;
  isActive: boolean;
  cacheKey: string;
}

export function compileGenreFilter(
  mode: GenreFilterMode | string | null | undefined,
  list: readonly string[] | string | null | undefined,
): CompiledGenreFilter {
  const normalizedMode = normalizeGenreFilterMode(mode);
  const genres = normalizeGenreFilterList(list ?? []);
  const genresLower = genres.map((g) => g.toLowerCase());
  const isActive = normalizedMode !== 'all' && genres.length > 0;
  const cacheKey = isActive ? `${normalizedMode}:${genresLower.join(',')}` : 'all';
  return {
    mode: normalizedMode,
    genres,
    genresLowerSet: new Set<string>(genresLower),
    isActive,
    cacheKey,
  };
}

export function isGenreFilterActive(
  mode: GenreFilterMode | string | null | undefined,
  list: readonly string[] | string | null | undefined,
): boolean {
  return compileGenreFilter(mode, list).isActive;
}

export interface GenreFilterMatchResult {
  allowed: boolean;
  mode: GenreFilterMode;
  matchedGenres: string[];
  releaseGenres: string[];
}

export function evaluateGenreFilterMatchCompiled(
  releaseGenres: readonly string[] | null | undefined,
  compiled: CompiledGenreFilter,
): GenreFilterMatchResult {
  const cleanReleaseGenres: string[] = [];
  if (releaseGenres && releaseGenres.length > 0) {
    for (let i = 0; i < releaseGenres.length; i += 1) {
      const trimmed = String(releaseGenres[i] ?? '').trim();
      if (trimmed) cleanReleaseGenres.push(trimmed);
    }
  }

  if (!compiled.isActive) {
    return {
      allowed: true,
      mode: compiled.mode,
      matchedGenres: [],
      releaseGenres: cleanReleaseGenres,
    };
  }

  const matchedGenres: string[] = [];
  for (let i = 0; i < cleanReleaseGenres.length; i += 1) {
    const genre = cleanReleaseGenres[i];
    if (compiled.genresLowerSet.has(genre.toLowerCase())) {
      matchedGenres.push(genre);
    }
  }

  if (compiled.mode === 'exclude') {
    return {
      allowed: matchedGenres.length === 0,
      mode: compiled.mode,
      matchedGenres,
      releaseGenres: cleanReleaseGenres,
    };
  }

  // 'include' mode: release must carry at least one allowlisted genre
  return {
    allowed: matchedGenres.length > 0,
    mode: compiled.mode,
    matchedGenres,
    releaseGenres: cleanReleaseGenres,
  };
}

export function evaluateGenreFilterMatch(
  releaseGenres: readonly string[] | null | undefined,
  mode: GenreFilterMode | string | null | undefined,
  list: readonly string[] | string | null | undefined,
): GenreFilterMatchResult {
  return evaluateGenreFilterMatchCompiled(releaseGenres, compileGenreFilter(mode, list));
}

export function formatGenreFilterSummary(
  mode: GenreFilterMode | string | null | undefined,
  list: readonly string[] | string | null | undefined,
  maxListed = 2,
): string {
  const compiled = compileGenreFilter(mode, list);
  if (!compiled.isActive) return '';
  const prefix = compiled.mode === 'exclude' ? 'Excluding' : 'Only';
  if (compiled.genres.length <= maxListed) {
    return `${prefix} ${compiled.genres.join(', ')}`;
  }
  const head = compiled.genres.slice(0, maxListed).join(', ');
  const remaining = compiled.genres.length - maxListed;
  return `${prefix} ${head} +${remaining} more`;
}

const SPORTS_PACK_EXACT_LOWER = new Set<string>([
  'sports',
  'sport',
  'baseball',
  'basketball',
  'football',
  'american football',
  'soccer',
  'tennis',
  'golf',
  'hockey',
  'ice hockey',
  'wrestling',
  'pro wrestling',
  'boxing',
  'fishing',
  'bowling',
  'volleyball',
  'beach volleyball',
  'skateboarding',
  'snowboarding',
  'skiing',
  'billiards',
  'pool',
  'snooker',
  'hunting',
  'horse racing',
  'cycling',
  'cricket',
  'rugby',
  'olympic',
  'olympics',
  'track & field',
  'track and field',
  'surfing',
  'table tennis',
  'ping pong',
  'badminton',
  'lacrosse',
  'softball',
  'athletics',
  'extreme sports',
  'water sports',
  'winter sports',
  'motor sports',
  'motorsports',
  'dodgeball',
  'darts',
  'archery',
  'bmx',
  'motocross',
]);

const SPORTS_PACK_FALLBACK_DISPLAY: readonly string[] = [
  'Sports',
  'Baseball',
  'Basketball',
  'Football',
  'Soccer',
  'Tennis',
  'Golf',
  'Hockey',
  'Wrestling',
  'Boxing',
  'Fishing',
];

function isSportsPackGenreName(name: string): boolean {
  const lower = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!lower) return false;
  if (SPORTS_PACK_EXACT_LOWER.has(lower)) return true;
  if (/\bsports?\b/.test(lower)) return true;
  // Handle compound taxonomy labels like "Sports / Baseball" or "Action, Sports"
  const parts = lower.split(/[\/,&-]+/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 && parts.some((part) => SPORTS_PACK_EXACT_LOWER.has(part));
}

/**
 * Matches sports-related genre names present in the user's catalog.
 * When the catalog has not been indexed yet (empty input), returns a sensible starter list.
 */
export function matchSportsPackGenres(availableGenres: readonly string[]): string[] {
  const cleanAvailable = normalizeGenreFilterList(availableGenres);
  if (cleanAvailable.length === 0) {
    return normalizeGenreFilterList(SPORTS_PACK_FALLBACK_DISPLAY);
  }
  return cleanAvailable.filter((genre) => isSportsPackGenreName(genre));
}
