import { canonicalizeSystemSlug } from './systemCatalog.ts';

export type CatalogRatingFilterMode = 'all' | 'rated' | 'unrated';

export const MIN_USER_RATING_FILTER = 0.5;
export const MAX_USER_RATING_FILTER = 5.0;

export const RATING_PRESET_THRESHOLDS: readonly number[] = [4.8, 4.5, 4.0, 3.5, 3.0] as const;

/** Default freshness window before a console's Users Scores are automatically refreshed in the background (24 hours). */
export const DEFAULT_RATINGS_STALE_MS = 24 * 60 * 60 * 1000;

/** Interval at which the background scheduler checks whether any cataloged target console needs an automatic Users Score refresh (6 hours). */
export const AUTO_RATINGS_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface SystemRatingsSyncCursor {
  lastSyncedAt: string;
  ratedCount?: number;
  updatedCount?: number;
  usedFallback?: boolean;
}

export type RatingsSyncCursorMap = Record<string, SystemRatingsSyncCursor>;

export interface RatingsSyncPlan {
  targets: string[];
  neverSyncedCount: number;
  fallbackUpgradeCount: number;
  staleCount: number;
  freshCount: number;
}

/**
 * Normalizes a raw RGT Users Score into a 1-decimal number in [0.1, 5.0],
 * or null when unrated ("0", empty, N/A, non-finite, out of range).
 */
export function normalizeUserRating(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  let numeric: number;
  if (typeof raw === 'number') {
    numeric = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Match leading rating number such as "4.9", "5", "4.8 / 5", "4.7 out of 5"
    const match = trimmed.match(/(\d+(?:\.\d+)?)/);
    if (!match?.[1]) return null;
    numeric = Number(match[1]);
  } else {
    return null;
  }

  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 5.0) return null;
  const rounded = Math.round(numeric * 10) / 10;
  return rounded > 0 && rounded <= 5.0 ? rounded : null;
}

/**
 * Normalizes a user-chosen minimum rating filter threshold (down to the tenth, 0.5–5.0).
 */
export function normalizeMinRatingFilter(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n < MIN_USER_RATING_FILTER) return null;
  const clamped = Math.min(MAX_USER_RATING_FILTER, Math.max(MIN_USER_RATING_FILTER, n));
  return Math.round(clamped * 10) / 10;
}

export function normalizeCatalogRatingMode(raw: unknown): CatalogRatingFilterMode {
  if (raw === 'rated' || raw === 'unrated') return raw;
  return 'all';
}

export function normalizeVoteCount(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, '').trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/**
 * Formats a Users Score consistently to one decimal place (e.g. 5 -> "5.0", 4.7 -> "4.7").
 */
export function formatUserRating(rating: number | null | undefined): string {
  const clean = normalizeUserRating(rating);
  if (clean === null) return '—';
  return clean.toFixed(1);
}

/**
 * Parses compact human counters like "11.8k", "854", "1.2M", or "12,480" into an integer.
 */
export function parseCompactCount(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const clean = raw.replace(/,/g, '').trim();
  if (!clean) return null;
  const match = clean.match(/^(\d+(?:\.\d+)?)\s*([kmb])?$/i);
  if (!match?.[1]) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base < 0) return null;
  const unit = (match[2] || '').toLowerCase();
  const mult = unit === 'k' ? 1_000 : unit === 'm' ? 1_000_000 : unit === 'b' ? 1_000_000_000 : 1;
  return Math.round(base * mult);
}

export function formatRatingFilterButtonLabel(
  minRating: number | null,
  ratingMode: CatalogRatingFilterMode,
): string {
  if (ratingMode === 'unrated') return 'Unrated';
  if (minRating !== null) return `≥ ${minRating.toFixed(1)}★`;
  if (ratingMode === 'rated') return 'Rated';
  return 'Score';
}

export function findSystemRatingsSyncCursor(
  state: RatingsSyncCursorMap | undefined,
  systemSlug: string,
): SystemRatingsSyncCursor | null {
  if (!state) return null;
  const canonical = (canonicalizeSystemSlug(systemSlug) || systemSlug.trim()).toLowerCase();
  if (state[canonical]) return state[canonical];
  if (state[systemSlug]) return state[systemSlug];
  for (const [key, cursor] of Object.entries(state)) {
    const keyCanonical = (canonicalizeSystemSlug(key) || key.trim()).toLowerCase();
    if (keyCanonical === canonical) {
      return cursor;
    }
  }
  return null;
}

/**
 * Plans which consoles should be crawled for RetroGameTalk Users Scores.
 *
 * - Manual mode (`auto: false`): refreshes all candidate consoles immediately.
 * - Automatic mode (`auto: true`): selects only consoles that have never been synced,
 *   previously fell back to unauthenticated single-page mode (once authenticated), or
 *   have exceeded the staleness TTL (default 24h), ordered by priority.
 */
export function planRatingsSyncTargets(params: {
  candidateTargets: readonly string[];
  ratingsSyncState: RatingsSyncCursorMap | undefined;
  auto?: boolean;
  isAuthenticated?: boolean;
  nowMs?: number;
  staleMs?: number;
}): RatingsSyncPlan {
  const {
    candidateTargets,
    ratingsSyncState,
    auto = false,
    isAuthenticated = true,
    nowMs = Date.now(),
    staleMs = DEFAULT_RATINGS_STALE_MS,
  } = params;

  const dedupedTargets: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidateTargets) {
    const slug = (canonicalizeSystemSlug(raw) || raw.trim()).toLowerCase();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    dedupedTargets.push(slug);
  }

  const neverSynced: string[] = [];
  const fallbackUpgrade: string[] = [];
  const staleEntries: Array<{ slug: string; syncedAtMs: number }> = [];
  let freshCount = 0;

  for (const slug of dedupedTargets) {
    const cursor = findSystemRatingsSyncCursor(ratingsSyncState, slug);
    const parsedMs = cursor?.lastSyncedAt ? Date.parse(cursor.lastSyncedAt) : NaN;
    if (!cursor || !Number.isFinite(parsedMs)) {
      neverSynced.push(slug);
      continue;
    }
    if (cursor.usedFallback && isAuthenticated) {
      fallbackUpgrade.push(slug);
      continue;
    }
    if (nowMs - parsedMs >= staleMs) {
      staleEntries.push({ slug, syncedAtMs: parsedMs });
      continue;
    }
    freshCount += 1;
  }

  staleEntries.sort((a, b) => a.syncedAtMs - b.syncedAtMs);
  const staleSlugs = staleEntries.map((entry) => entry.slug);

  const targets = auto
    ? [...neverSynced, ...fallbackUpgrade, ...staleSlugs]
    : dedupedTargets;

  return {
    targets,
    neverSyncedCount: neverSynced.length,
    fallbackUpgradeCount: fallbackUpgrade.length,
    staleCount: staleSlugs.length,
    freshCount,
  };
}

