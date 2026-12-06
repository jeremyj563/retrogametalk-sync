---
title: Unified Two-Phase Catalog Indexer & Users Score Sync
status: implemented
created_at: 2026-12-06T09:04:08Z
implemented_at: 2026-12-06T09:15:00Z
---

# Unified Two-Phase Catalog Indexer & Users Score Sync

Unify RetroGameTalk catalog metadata indexing and Users Score syncing into a single, download-friendly background indexer pipeline with one progress strip and one Pause button everywhere—eliminating the stalled `0 rated` queue wait and duplicate `Pause` / `Pause Scores` controls.

## User Review & Critical Decisions

> [!IMPORTANT]
> All core UX and scheduling choices were confirmed during clarification and are locked into this plan:

- **Confirmed — Two-Phase Execution Order**: Inside a single unified indexer run, **Phase 1** indexes all pending game metadata across target consoles first so new releases appear immediately for browsing and downloading, then **Phase 2** seamlessly fetches Users Scores and Most Voted ranks for consoles needing a score refresh.
- **Confirmed — Unified Controls + Score Menu Refresh**: Use a single **Pause** button across Sync Dashboard, Sync Rules, and Catalog (removing the duplicate **Pause Scores** button completely), while keeping the **Refresh** shortcut inside the Catalog **Score** filter dropdown to trigger an on-demand scores refresh through the same unified pipeline.
- **Confirmed — Quiet 24-Hour Background Refresh**: Preserve the automatic 24-hour Users Score staleness refresh, running quietly through the unified indexer bar when metadata is already up to date.

---

## 1. Overview & Core Concept

- **What It Does**: Merges the previously separate Catalog Indexer (WordPress REST metadata) and Users Score Sync (RGT sorted HTML archive pages) into one cohesive background job with two explicit phases (`metadata` → `scores`). Both phases share the same phase-aware concurrency gate so they paginate smoothly alongside active Download Queues, Retry Queues, and sync download phases, yielding only during brief Sync discovery scans.
- **Target Audience / Persona**: Self-hosters actively syncing or expanding large console libraries who want game listings, star ratings, and Most Voted ranks to populate reliably in the background without stalling behind multi-hour downloads or juggling overlapping pause buttons.
- **Key Value**:
  - **No more stuck `0 rated` stalls**: Users Scores no longer block behind active file downloads.
  - **One mental model & one control surface**: Users see one Catalog Indexer strip, one progress bar, and one **Pause** button across the entire app instead of two competing background jobs.
  - **Fastest time to playable catalog**: All newly added consoles finish game metadata indexing before score pages begin, so games can be browsed and queued right away.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Adding New Target Consoles or Clicking Update Targets**:
   - The unified indexer starts in **Phase 1 (`metadata`)**, showing phosphor progress (`Indexing Catalog 1/6 · snes · Page 2/8 · 180 indexed`) and a single **Pause** button across **Sync**, **Sync Rules**, and **Catalog**.
   - As each console completes Phase 1, target console freshness badges decrement live.
   - Once Phase 1 completes, the same run transitions directly into **Phase 2 (`scores`)** for any in-scope consoles whose ratings are missing, fallback-only, or older than 24 hours—updating the same strip to amber (`Syncing Users Scores 1/6 · snes · Page 1/5 · 84 rated`) while keeping the single **Pause** button.
   - If a Download Queue or Retry Queue is running in parallel, both Phase 1 and Phase 2 continue uninterrupted at normal rate-paced speed. If an active Full/Incremental Sync enters its discovery scan, the bar temporarily shows `Waiting for sync scan` (amber) and resumes automatically once downloads start.

2. **Quiet 24-Hour Automatic Score Refresh**:
   - Every 6 hours (and shortly after startup/login when no metadata indexing is needed), the scheduler checks for consoles with missing or >24-hour-old Users Scores.
   - If any need refreshing, it starts a scores-only run (`phase: 'scores'`) through the same unified indexer strip with a single **Pause** button.
   - If the user pauses an automatic scores-only pass, automatic score refreshes stay suppressed until the user triggers a manual index/score refresh or restarts the service.

3. **On-Demand Refresh from the Score Filter Menu**:
   - Opening the **Score** filter dropdown in **Catalog** displays coverage (`1,240 / 4,293 rated · Auto`) and a **Refresh** button when idle.
   - Clicking **Refresh** launches a scores-only pass through the unified indexer immediately (even alongside active downloads).
   - While scores are actively syncing, the dropdown footer shows live console/rated progress and a single **Pause** button wired to the unified indexer. While Phase 1 game metadata is running, the footer notes that catalog indexing is finishing first before scores run.

4. **Mid-Run Upgrade & Live Rule Changes**:
   - If a quiet scores-only pass is running and the user saves newly checked Target Consoles in **Sync Rules** (or clicks **Update Targets** / **Index Remaining**), the unified indexer seamlessly preempts/upgrades to run Phase 1 metadata indexing for the new consoles first, then resumes Phase 2 scores afterward.
   - Unchecking a console in **Sync Rules** mid-run removes it cleanly from whichever phase queue is active.

### Visual Identity & Theme

- **Aesthetic Direction**: Retains the existing CRT phosphor control console aesthetic—crisp utilitarian telemetry, high-contrast dark surfaces (`crt-bg`, `crt-surface`), and monospaced tabular counters (`tabular-nums`).
- **Color Palette & Phase Signaling**:
  - **Phase 1 (`metadata`)**: Phosphor accent (`crt-phosphor`) for active metadata indexing status text and progress bar.
  - **Phase 2 (`scores`)**: Warm amber accent (`crt-amber`) for active Users Score status text and progress bar, providing immediate visual distinction between the two phases inside the same unified strip.
  - **Yielding (`waitingForSync`)**: Amber status text (`Waiting for sync scan`) across both phases so the user always knows why pagination briefly paused.
- **Component Layout & Simplification**:
  - **Catalog Indexer Bar**: Always displays at most one status row, one progress bar, and one **Pause** button while active (removing the separate **Pause Scores** button completely).
  - **Sync Dashboard & Sync Rules Strips**: Now reflect Phase 2 (`scores`) cleanly too (e.g., `Scores 2/36 · Pause` on Sync Dashboard, `Syncing Users Scores 2/36 · snes · Page 1/4 · 120 rated` + **Pause** on Sync Rules) instead of hiding score activity on those screens.
- **Interactive Feedback & Motion**: Smooth accordion open/close transitions (`crt-accordion-grid`) and live SSE progress updates with debounced catalog/preflight refreshes.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Single Unified Indexer State Machine vs. Two Independent Background Workers**
  - *Chosen Approach*: Consolidate into a single active background indexer run with `phase: 'metadata' | 'scores'` and one `AbortController`.
  - *Why*: Eliminates impossible-to-reason-about overlaps (two active jobs, two pause buttons side-by-side, separate wait gates), guarantees consistent live rule reconciliation across both phases, and keeps Sync Dashboard, Sync Rules, Catalog, and Score Menu 100% synchronized.
  - *Alternatives Considered*: Keeping two background processes and merely hiding one button in the UI was rejected because it leaves duplicate concurrency bugs, split abort lifecycles, and confusing transitions when both are active.

- **Decision 2 — Phase-Aware Concurrency Gate for Scores**
  - *Chosen Approach*: Reuse the exact same discovery-only yield gate (`activeRunDiscoveryDepth > 0`) for both Phase 1 (`metadata`) and Phase 2 (`scores`), retiring the old blanket `activeRun !== null` blocker.
  - *Why*: File downloads pull from CDN mirrors (`alucard/jowy/snake.retrogametalk.com`), whereas Users Score pages come from rate-limited `retrogametalk.com` archive pages. Running scores alongside downloads eliminates multi-hour `0 rated` stalls while still protecting `retrogametalk.com` from concurrent discovery + ratings bursts during Sync Phase 1.
  - *Alternatives Considered*: Running scores concurrently even during Sync discovery was rejected to avoid competing against Sync's own rate-limited discovery requests.

- **Decision 3 — Backwards-Compatible API & Status Mirroring**
  - *Chosen Approach*: Route the existing ratings start/stop API endpoints directly into the unified indexer (scores-only start and unified stop), and derive the legacy `ratingsSync` status snapshot field directly from the unified indexer whenever `phase === 'scores'`.
  - *Why*: Zero breaking changes for existing API consumers, tests, or SSE subscribers while eliminating all duplicated backend state.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```
┌────────────────────────────────────────────────────────────────────────────┐
│                           Unified Indexer Triggers                         │
│  [Sync Rules Save] [Update Targets] [Index Remaining] [Score Refresh] [6h] │
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                Single Background Catalog Indexer Run                       │
│  One AbortController · One Active Run Queue · Shared Discovery-Only Gate   │
│                                                                            │
│   ┌────────────────────────────────────────────────────────────────────┐   │
│   │ Phase 1: Metadata (WP REST JSON)          [Skipped in scores-only] │   │
│   │  • Full / Delta per console  • Emits per-console cursor updates    │   │
│   │  • Yields ONLY when Sync discovery scan is active                  │   │
│   └───────────────────────────────┬────────────────────────────────────┘   │
│                                   ▼                                        │
│   ┌────────────────────────────────────────────────────────────────────┐   │
│   │ Phase 2: Users Scores (RGT HTML orderby=meta__voted)               │   │
│   │  • Plans consoles needing refresh (missing / fallback / >24h)      │   │
│   │  • Yields ONLY when Sync discovery scan is active                  │   │
│   │  • Persists ratings + voted ranks + per-console score cursor       │   │
│   └───────────────────────────────┬────────────────────────────────────┘   │
└───────────────────────────────────┼────────────────────────────────────────┘
                                    │ SSE status + catalog_updated
         ┌──────────────────────────┼──────────────────────────┐
         ▼                          ▼                          ▼
┌───────────────────┐    ┌─────────────────────┐    ┌────────────────────────┐
│   Sync Dashboard  │    │     Sync Rules      │    │ Catalog & Score Menu   │
│ • Indexing /      │    │ • Metadata / Scores │    │ • Single bar + single  │
│   Scores · Pause  │    │   progress + single │    │   Pause (no Pause      │
│ • Waiting badge   │    │   Pause             │    │   Scores button)       │
└───────────────────┘    └─────────────────────┘    │ • Score menu Refresh   │
                                                    └────────────────────────┘
```

### Data Model & State

- **Unified Indexer Snapshot**: Extend the catalog indexer status snapshot with:
  - `phase: 'metadata' | 'scores' | null` (identifies whether the active run is currently indexing WP REST metadata or syncing Users Scores).
  - `mode: 'delta' | 'full' | 'mixed' | 'scores' | null` (adds `'scores'` for standalone 24h auto-refresh or Score menu Refresh runs).
  - `ratedCount: number` and `ratingsUpdatedCount: number` (live counters for Phase 2 progress).
  - `waitingForSync: boolean` (now reported cleanly in both Phase 1 and Phase 2 whenever briefly yielding to Sync discovery).
- **Persistent Cursors (Unchanged SQLite Storage)**:
  - Per-console metadata index cursors (`systemIndexState`) continue tracking WP REST completeness and 12h freshness.
  - Per-console Users Score cursors (`systemRatingsSyncState`) continue tracking 24h freshness and fallback-upgrade eligibility.
  - No SQLite schema migration is required.
- **Derived Legacy Status**: Populate `status.ratingsSync` directly from the unified indexer state when `phase === 'scores'` (and idle otherwise) to preserve backward compatibility cleanly without maintaining a second state machine.

### Interactive Component & State Mapping

- **Unified Start/Upgrade Orchestration**:
  - Starting metadata indexing (`scope: 'filtered' | 'full'`, optional `forceFull`) runs Phase 1 followed automatically by Phase 2 for any in-scope consoles needing a score refresh. If a quiet scores-only run is already active, it is cleanly superseded so metadata runs first.
  - Starting a scores-only refresh (from the Score menu **Refresh** button or the 6-hour automatic freshness check) runs Phase 2 directly if the indexer is idle. If Phase 1 metadata is already active, an automatic scores trigger is a no-op (since Phase 2 will follow automatically at the end of Phase 1), while a manual Score menu refresh upgrades Phase 2 to force-refresh all target consoles immediately after Phase 1.
- **Unified Pause Action**:
  - Clicking **Pause** anywhere (Sync Dashboard, Sync Rules, Catalog bar, or Score filter dropdown) calls the single catalog indexer stop action, aborting whichever phase is active and preserving all completed console progress and already-fetched ratings.
  - If paused while in `phase === 'scores'`, sets the automatic-ratings-paused flag until the next manual index/score refresh so the 6-hour background check doesn't immediately restart it.
- **Live Rule Reconciliation**:
  - Saving Target Consoles mid-run reconciles the active queue in both phases: during Phase 1 it updates the metadata queue as today; during Phase 2 it drops unchecked consoles from the remaining score queue, appends newly checked cataloged consoles, and if newly added consoles are unindexed, transitions to index their metadata immediately before resuming scores.
- **Verification & Release Hygiene**:
  - Add unit tests covering unified phase planning, scores-only concurrency alongside active Download/Retry Queues (and yielding during Sync discovery), mid-run rule preemption from scores to metadata, and pause suppression behavior.
  - Apply a lockstep minor SemVer bump (`1.57.1` → `1.58.0`) across package manifest, Helm chart, and changelog, and archive this executed plan in the repository plans archive.
