---
title: Smart Collections & 1-Click Starter Presets
status: planned
created_at: 2026-12-08T02:35:00Z
implemented_at: null
---

# Smart Collections & 1-Click Starter Presets

Eliminate the blank-slate manual curation chore of Collections by adding **Smart Collections** (live saved filter rules that auto-update as new games index and download) plus a **1-Click Starter Presets Gallery** built from the rich metadata already in your catalog.

## User Review & Critical Decisions

> [!IMPORTANT]
> Confirm the following design choices before implementation:
> - **Unified `user_collections` Table (`manual` vs. `smart`)**: Extend existing `user_collections` with `kind = 'manual' | 'smart'` and `rules_json` rather than creating a separate "Saved Searches" sidebar—so Smart Collections automatically inherit the existing active Collection banner (`Queue Missing`, `Install to <Device>`, stats, and future Handheld Loadouts).
> - **Hybrid Overrides on Smart Collections**: Allow manually **pinning** an extra game into a Smart Collection or **excluding** a false positive from it (via `user_collection_items.membership_mode = 'include' | 'exclude'`), giving you 95% automation with 5% human taste.
> - **Top-N Cap & Sort Inside Rules**: Support optional `sort` + `maxItems` (e.g., *"Top 50 Highest-Rated GBA Games"* or *"Top 25 Per System"*) so Smart Collections can stay tightly curated instead of ballooning to 800 titles.
> - **Opt-In Starter Presets (Never Auto-Seeded Spam)**: Present starter templates inside a clean **"Browse Starter Presets"** picker inside the Collections menu/modal so users choose which ones to activate with 1 click (and can customize or delete them anytime).

---

## 1. Overview & Core Concept

With thousands of indexed ROMs across 16+ systems, hand-picking games into empty manual collections feels like homework. Yet RetroGameTalk Sync already indexes deep structured metadata for every game: community ratings (`user_rating`, `user_rating_votes`), genres, regions, languages, release tags (`Retail ROM`, `English Translation`, `Hack`, `Homebrew`, `Port`), release year, developer/publisher, download state, install state, and favorites.

**Smart Collections** turn any Catalog filter combination into a living, zero-maintenance collection that updates automatically whenever new games are indexed, rated, or downloaded.

### Core Outcomes
1. **1-Click "Save Current Filters as Smart Collection"**: Whenever you slice the Catalog with filters (e.g., `SNES + GBA` · `Genre: RPG` · `Rating ≥ 4.5★`), click **Save as Smart Collection** right in the active filter bar to freeze those rules into a named live collection.
2. **Curated Starter Presets Gallery**: Immediately browse and activate proven retro presets with live preview counts before creating them:
   - **English Fan Translations** (`Type: Translation` + `Language: English`)
   - **Top-Rated Essentials (4.5★+)** (`Min Rating: 4.5`, sorted by rating/votes)
   - **Community Hacks & Homebrew** (`Type: Hack, Homebrew, Port`)
   - **Handheld Commute Picks** (`Systems: GB, GBC, GBA, Game Gear, NGPC, Wonderswan` · `Genres: Puzzle, Arcade, Action, Platformer`)
   - **16-Bit RPG Golden Age** (`Systems: SNES, Genesis, PC Engine, GBA` · `Genre: RPG` · `Rating ≥ 4.0★`)
   - **Freshly Discovered (Last 30 Days)** (`discoveredWithinDays: 30`, sorted newest first)
   - **My Favorites** / **Unplayed Favorites** (integrates automatically with Play Status if implemented)
3. **Full Integration with Existing Collection Actions**: Every Smart Collection works seamlessly with the active Collection banner—showing live `N games · X downloaded · Y installed · ~Z GB` and one-click **Queue Missing (N)** and **Install to `<Device>` (N)**.

---

## 2. User Experience & Visual Design

### Active Filter Bar → "Save as Smart Collection" (`CatalogPanel.tsx`)
- Whenever 1+ Catalog filters are active (and you aren't already viewing an unmodified Smart Collection), display a subtle secondary action button on the right side of the active filter strip:
  - **`Save Smart Collection`** (with a spark/filter icon).
  - Clicking opens a lightweight inline/modal composer pre-populated with:
    - Auto-suggested name derived from active filters (e.g., *"SNES · RPG · 4.5★+"*), editable.
    - Readable rule summary chips (e.g., `Systems: SNES, GBA` · `Min Rating: 4.5★` · `Sort: Highest Rated`).
    - Optional **Limit** control: `All matching` | `Top 25` | `Top 50` | `Top 100` | `Top N per system`.
    - Live match counter (`Matches 42 games · ~184 MB`).

### Collections Dropdown & Starter Presets Drawer/Modal
- Group the **Collections** dropdown cleanly into:
  - **Smart Collections** (with a subtle lightning/auto icon and live dynamic count).
  - **Manual Collections** (existing user lists).
  - Footer actions: **`+ New Manual Collection`** and **`Browse Starter Presets`**.
- **Starter Presets Picker**:
  - Compact 2-column grid of preset cards showing title, plain-English rule summary, and **live catalog match count** against your actual indexed library (e.g., *"English Fan Translations — 312 games in your catalog"*).
  - Presets with `0` matches in your current catalog appear muted at the bottom so you immediately see what's relevant to your consoles.
  - Clicking **Add** creates the Smart Collection immediately (and switches to it or marks it `Added ✓`).

### Active Smart Collection Banner & Rule Editor
- Selecting a Smart Collection displays the existing active Collection banner enhanced with:
  - A quiet `SMART` micro-badge + readable 1-line rule summary (e.g., `Auto-updates · Rating ≥ 4.5★ · Top 50`).
  - **`Edit Rules`** button to tweak filters, sort order, or Top-N limit without recreating the collection.
  - **`Convert to Manual`** option (freezes current matches into a static manual list if you want total hand control).
  - On individual game cards/rows while viewing a Smart Collection, offer **`Exclude from this collection`** (sets an exclusion override without altering the underlying rule).

---

## 3. Architecture & Technical Approach

```
┌────────────────────────────────────────────────────────────────────────┐
│                          SQLite Schema (v37)                           │
│  user_collections:                                                     │
│   + kind TEXT NOT NULL DEFAULT 'manual'  ('manual' | 'smart')          │
│   + rules_json TEXT                      (SmartCollectionRules JSON)   │
│   + preset_key TEXT                      (optional starter template id)│
│                                                                        │
│  user_collection_items:                                                │
│   + membership_mode TEXT NOT NULL DEFAULT 'include' ('include'|'exclude')│
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│           Smart Collection Rule Evaluator (src/server/db.ts)           │
│  • Shared typed schema: src/shared/smartCollections.ts                 │
│    (systems, tags/mode, genres/mode, regions/mode, languages/mode,     │
│     sources/mode, downloaded, installed, syncRules, favoriteOnly,      │
│     minRating, ratingMode, playStatuses?, discoveredWithinDays,        │
│     releaseYearMin/Max, sort, maxItems, maxPerSystem)                  │
│  • Evaluates membership via cached release ID set keyed by             │
│    (catalogDataToken, ruleCacheKey, collection.updated_at)             │
│  • Merges manual 'include' pins and subtracts manual 'exclude' overrides│
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                 Seamless Catalog & Banner Integration                  │
│  • queryRepositoryItems / queryRepositoryItemIds resolve collectionId  │
│    to the evaluated ID set (manual or smart) identically               │
│  • GET /api/collections computes live itemCount / downloadedCount /    │
│    installedCount / queueableCount / estimatedBytes for both kinds     │
│  • GET /api/collections/presets returns starter templates + live counts│
│  • Config Backup/Restore exports & restores Smart Collection rules     │
└────────────────────────────────────────────────────────────────────────┘
```

### Shared Rule Model (`src/shared/smartCollections.ts`)
- Define a strict, validated `SmartCollectionRules` JSON contract mirroring existing `CatalogQueryFilterParams` plus optional curation extras:
  - `discoveredWithinDays?: number` (e.g., last 7 / 30 days)
  - `releaseYearMin?: number`, `releaseYearMax?: number`
  - `maxItems?: number` (cap total membership using the rule's `sort`, e.g., `rating_desc` + `maxItems: 50`)
  - `maxPerSystem?: number` (e.g., top 10 highest-rated games per console—amazing for building balanced handheld packs!)
- Provide pure helpers:
  - `sanitizeSmartCollectionRules(raw)` (strict server & client validation)
  - `summarizeSmartCollectionRules(rules)` (concise human-readable rule subtitle)
  - `STARTER_SMART_COLLECTION_PRESETS` (declarative preset registry)

### Caching & Performance
- Reuse `getCatalogDataToken(conn)` (introduced in `1.62.2`) to memoize each Smart Collection's resolved `Set<number>` of member release IDs in memory—so browsing the Catalog, computing `facets.counts.collections`, or switching collections incurs **zero redundant scans** on warm requests even with 20,000+ indexed releases.
- `GET /api/collections/presets` evaluates starter preset counts in a single pass only when the user opens the Starter Presets picker (not on every page load).

---

## 4. Verification Plan
- Unit tests for `sanitizeSmartCollectionRules`, `maxItems` / `maxPerSystem` deterministic ranking, manual `include`/`exclude` overrides on top of Smart Collection rules, and cache invalidation when catalog items change or rules are edited.
- Integration tests confirming `queryRepositoryItems({ collectionId })`, `queryRepositoryItemIds({ collectionId })`, `Queue Missing`, and `GET /api/collections` summary metrics match 1-to-1 for both manual and smart collections.
- Config Backup/Restore round-trip test verifying Smart Collection rules, `preset_key`, and hybrid pin/exclude overrides restore accurately.
- Performance sanity check verifying evaluating 10 Smart Collections across 20,000 catalog rows stays fast and non-blocking.
