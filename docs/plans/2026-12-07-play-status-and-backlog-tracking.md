---
title: Play Status & Backlog Tracking
status: planned
created_at: 2026-12-08T02:35:00Z
implemented_at: null
---

# Play Status & Backlog Tracking

Introduce a first-class, mutually exclusive **Play Status** (`Want to Play`, `Playing`, `Beaten`, `Shelved`) directly on every catalog release—separating personal play progress from Favorites and Collections so you can track what you're playing next without dragging games between manual folders.

## User Review & Critical Decisions

> [!IMPORTANT]
> Confirm the following design choices before implementation:
> - **Four Mutually Exclusive States (+ Unset)**: `none` (default), `backlog` (**Want to Play**), `playing` (**Playing**), `beaten` (**Beaten**), and `shelved` (**Shelved**). A game can only hold one play state at a time, making transitions 1-click and unambiguous.
> - **Independent from Favorites & Collections**: A game can be both `Beaten` and `Favorited`, or `Want to Play` inside any manual/smart collection. Play Status filters compose freely with every existing Catalog filter (`Downloaded`, `Installed`, `System`, `Rating`, `Collections`).
> - **Optional Lightweight Play Notes**: Include an optional short `play_notes` text field (e.g., *"Paused at Disc 2"*, *"Play with MSU-1 patch"*) inside the Game Detail Drawer rather than turning the app into a heavy journaling tool.
> - **Optional "Now Playing" Shelf**: Decide whether to surface a compact collapsible **Playing / Up Next** strip at the top of the Catalog (only visible when at least one game is marked `Playing`) or keep Play Status strictly inside the filter bar and Game Detail Drawer.

---

## 1. Overview & Core Concept

Managing a personal backlog inside generic **Collections** creates friction: games move sequentially through states (*Want to Play → Playing → Beaten*), requiring you to remove a title from one list and add it to another every time your progress changes. Worse, mixing play progress into the Collections dropdown prevents you from filtering by *both* a thematic collection and your play status at the same time (e.g., *"GBA RPGs I haven't beaten yet"*).

### Core Outcomes
1. **Zero-Friction Status Cycling**: Set or change a game's Play Status in one click from the Catalog table row, Box-Art Grid card action menu, Game Detail Drawer header, or bulk selection toolbar.
2. **Composable Catalog Filtering**: Filter the catalog by any Play Status (or multi-select like `Want to Play + Playing`, or `Unplayed`) with live disjunctive counts—combining effortlessly with `Downloaded`, `Installed on <Device>`, `System`, and `Rating`.
3. **Completion History & Chronology**: Automatically record `play_status_updated_at` and `beaten_at` timestamps so you can sort by **Recently Beaten** or **Recently Updated**, and feed lifetime completion stats into the Catalog **Stats** view and Trophy Case.
4. **Portable Backup**: Include Play Status, timestamps, and notes in the existing secret-free Config Backup/Restore export (keyed stably by `remote_url`).

---

## 2. User Experience & Visual Design

### Game Detail Drawer (`GameDetailDrawer.tsx`)
- Place a compact **Play Status** segmented selector right beside the existing **Favorite** star and **Auto-Sync** override controls:
  - `[Want to Play]` `[Playing]` `[Beaten]` `[Shelved]` (clicking the active button toggles it back to unset).
  - Phosphor accent styling aligned with the active CRT palette:
    - `Playing` — crisp active phosphor highlight (`crt-phosphor`)
    - `Want to Play` — subtle cyan/blue outline (`crt-cyan`)
    - `Beaten` — warm gold/amber check badge (`crt-amber`)
    - `Shelved` — muted border (`crt-muted`)
- When a status is set, show a subtle timestamp (`Beaten Dec 2026` or `Added to backlog 3d ago`) and a collapsed-by-default **Play Note** inline text field (auto-saves on blur).

### Catalog Table, Grid & Bulk Bar (`CatalogPanel.tsx`)
- **Quick Toggle**:
  - In **Table view**: compact status icon button next to the Favorite star (click to open a tiny 4-state popover, or Shift+click to toggle `Want to Play` directly).
  - In **Box-Art Grid view**: subtle corner/footer status indicator when set (zero clutter on unset games), plus quick status popover in the card footer.
- **Filter Toolbar**:
  - Add a **Play Status** multi-select dropdown (`Want to Play`, `Playing`, `Beaten`, `Shelved`, `Unset / Untracked`) with live disjunctive facet counts.
  - Add a quick-filter pill or dropdown item for **Backlog & Playing** when at least one game is tracked.
- **Bulk Selection Bar**:
  - Add a **Play Status** bulk action menu alongside **Collections** and **Auto-Sync** so you can mark 10 selected games `Want to Play` or `Beaten` in one batch.
- **Optional "Now Playing" Strip**:
  - When 1+ games are marked `Playing`, show a slim 1-row horizontal strip at the top of the Catalog (collapsible) displaying their mini box art, console badge, mounted-device install button (if not yet on the plugged-in handheld), and a 1-click **Mark Beaten** button.

### Stats & Trophies (Optional Phase 2 Polish)
- Add a **Play Progress** summary card in Catalog **Stats** (Backlog count, Playing, Beaten by system & year).
- Add optional Trophy Case milestones (e.g., *First Clear*, *10 Games Beaten*, *Backlog Tamer*).

---

## 3. Architecture & Technical Approach

```
┌────────────────────────────────────────────────────────────────────────┐
│                          SQLite Schema (v36)                           │
│  catalog_releases:                                                     │
│   + play_status TEXT NOT NULL DEFAULT 'none'                           │
│   + play_status_updated_at TEXT                                        │
│   + beaten_at TEXT                                                     │
│   + play_notes TEXT                                                    │
│   + INDEX idx_catalog_releases_play_status (play_status, beaten_at)    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│               Single-Pass Catalog Engine (src/server/db.ts)            │
│  • Add BIT_PLAY_STATUS bitmask dimension in queryRepositoryItems       │
│  • Live disjunctive facets.counts.playStatuses                         │
│  • Full parity in buildCatalogWhereAndOrder / queryRepositoryItemIds   │
│  • Bulk update helper: setCatalogItemsPlayStatus({ ids, status, note })│
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     REST API & Frontend Integration                    │
│  • PATCH /api/items/:id/play-status  (single game + optional notes)    │
│  • POST  /api/items/play-status      (bulk ids update)                 │
│  • GET   /api/items?playStatus=...   (multi-select filter + facets)    │
│  • Config Backup/Restore round-trip via remote_url mapping             │
└────────────────────────────────────────────────────────────────────────┘
```

### Data Model & Migration
- Add an additive, backward-compatible SQLite migration adding `play_status` (`'none' | 'backlog' | 'playing' | 'beaten' | 'shelved'`), `play_status_updated_at`, `beaten_at`, and `play_notes` to `catalog_releases` with an index on `(play_status, beaten_at DESC)`.
- When transitioning to `beaten`, populate `beaten_at = COALESCE(beaten_at, now)` so re-saving notes doesn't overwrite the original completion date (while allowing explicit clear/reset if switched away from `beaten`).

### Query Engine & Performance
- Extend `queryRepositoryItems`'s single-pass bitmask evaluator with `BIT_PLAY_STATUS` (zero extra SQLite scans; preserves sub-millisecond warm cache and ~200ms cold 20k-row performance).
- Update `buildCatalogQueryCacheKey`, `buildCatalogWhereAndOrder`, and `queryRepositoryItemIds` in lockstep so Select All Matching and Download Filtered honor `playStatus` filters 1-to-1.
- Add `play_status` sort options (`beaten_desc` / `play_updated_desc`) to `src/shared/catalogSort.ts` if desired.

### Cross-Feature Composability
- Once **Smart Collections** are implemented, `playStatus` plugs cleanly into Smart Collection filter predicates (e.g., *"Unbeaten 4.5★+ SNES RPGs"* or *"My Backlog on Miyoo Mini"*).
- Once **Handheld Loadouts** are implemented, a handheld can automatically sync your `Playing` + `Want to Play` games onto an SD card via a single Smart Collection loadout.

---

## 4. Verification Plan
- Unit tests for SQLite migration idempotency, `setCatalogItemsPlayStatus` (timestamp preservation, bulk chunking, invalid status rejection), and `BIT_PLAY_STATUS` single-pass filtering + disjunctive facet accuracy across `queryRepositoryItems` and `queryRepositoryItemIds`.
- Config Backup/Restore round-trip test verifying `play_status`, `beaten_at`, and `play_notes` restore cleanly by `remote_url`.
- UI verification covering 1-click status transitions in Game Detail Drawer, table/grid popover toggles, bulk assignment, filter chip persistence across reloads, and TypeScript/build checks.
