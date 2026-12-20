# Changelog

All notable changes to **RetroGameTalk Sync** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to bare `1.x.y` [Semantic Versioning](https://semver.org/).

## [1.69.0] - 2026-12-19

- Added **Local Storage Reconciliation & Peer-to-Peer Instance Sync** under **System Settings**:
  - **Smart Local Disk Reconciliation (`orchestrator.ts`, `db.ts`, `POST /api/storage/reconcile`)**: Upgraded the disk scanner so **Scan Local Storage** (and startup scans) detects newly copied ROM archives even for releases already indexed as `Available`, imports missing `metadata.json` and artwork, adds an opt-in **"Also mark missing files as Available"** checkbox for manually offloaded files without losing metadata or curation, and includes a copyable **CLI / rsync Helper** snippet.
  - **Direct Peer-to-Peer Pull & Verified Source Cleanup (`peerSync.ts`, `server.ts`, `StoragePeerSyncSection.tsx`)**: Connect to another `rgt-sync` instance over LAN or Tailscale, preview missing downloads by console and transfer size, pull verified archives atomically (`.part` staging + byte-size & SHA-256 check + disk-space reserve guardrail) with live SSE progress and cancel support, and optionally enable **"Free space on source after verified transfer"** when a **Peer Pairing Token** (`PEER_SYNC_TOKEN`, SQLite migration `v38`) is configured on the source instance.
  - **Additive Curation Merge (`db.ts`, `peerSync.ts`)**: Optionally merge **Favorites**, **Collections** (case-insensitive name match + auto-create missing), **Ratings** (fill when empty), and **Pin / Ignore** sync overrides (fill when default) from a peer instance without ever overwriting existing home-server values.

## [1.68.0] - 2026-12-17

- Added **Exclude (NOT)** match mode and **Invert** selection across **Catalog** multi-select filter checklists:
  - **Exclude (NOT) Facet Mode (`db.ts`, `MultiSelectFilterDropdown.tsx`, `CatalogPanel.tsx`)**: Extended the match switcher on **Types**, **Genres**, **Regions**, **Languages**, and **Sources** from **Any / All** to **Any / All / Exclude** (supporting both single- and multi-value exclusions across catalog queries, **Download Filtered**, and bulk ID lookups while keeping uncategorized titles visible and preserving disjunctive facet counts), with crimson trigger indicators, minus checkboxes, and `[NOT]` active filter chips.
  - **One-Click Invert Action (`MultiSelectFilterDropdown.tsx`)**: Added an **Invert** action beside **Clear** in all seven catalog filter checklists (**Systems**, **Status**, **Types**, **Genres**, **Regions**, **Languages**, and **Sources**) that flips checked and unchecked options across currently visible items while preserving off-search selections.

## [1.67.0] - 2026-12-17

- Added **Genre Filter** to **Sync Rules** (applying to both **Incremental Sync** and **Full Sync**, plus **Sync Preflight**, **Live Rule Reload**, **Catalog Sync Rules**, and **Config Backup**):
  - **Exclude or Include Modes (`genreFilter.ts`, `syncRuleMatcher.ts`, `orchestrator.ts`)**: Choose **All Genres**, **Exclude Selected** (e.g., skip Sports, Baseball, Basketball, Tennis, Soccer, Wrestling, Fishing—while leaving uncategorized titles untouched), or **Include Only**; matching games are skipped before HTML fetches or archive downloads, and per-game **Pin** overrides continue to bypass genre rules for individual exceptions.
  - **Progressive-Disclosure UI (`SyncRulesPanel.tsx`, `OverviewPanel.tsx`, `CatalogPanel.tsx`, `db.ts`)**: Added a compact **Genre Filter** card in **Sync Rules** that stays collapsed under **All Genres** and expands cleanly into a searchable, count-annotated catalog genre grid (`GET /api/items/genres`) with a one-click **Sports Pack** toggle in Exclude mode, plus SQLite migration `v37` (`genre_filter_mode`, `genre_filter_list_json`) and a concise **Genre Filter** summary link on the **Sync** overview strip.

## [1.66.4] - 2026-12-11

- Switched **Overall queue progress** on the **Sync** page to **byte-weighted progress** (combining completed run bytes + live in-flight bytes against total estimated queue bytes) and added the live `GB / ~TB` readout alongside the game count, with automatic fallback to game count whenever remaining queue sizes are mostly unknown.

## [1.66.3] - 2026-12-10

- Fixed **Free Space + Ignore in Auto-Sync** (and **Remove from Queue + Also ignore in future Auto-Syncs**) in the **Catalog** bulk selection bar so checking ignore marks **all** selected releases as `Ignored`—including non-downloaded, queued, failed, or actively transferring items in a mixed selection—rather than only the evictable/queued subset.

## [1.66.2] - 2026-12-10

- Fixed clicking an already-active **Ignore (Skip in Auto-Sync)** or **Pin (Always Sync)** option inside **Game Detail Drawer → More** so it toggles the override back to **Default (Follow Sync Rules)** instead of silently doing nothing.

## [1.66.1] - 2026-12-10

- Fixed combining the **Sync Rules** and **Override: Ignored** filters in the **Catalog** so they return ignored releases within your Sync Rules scope instead of contradicting to 0 results:
  - **1-to-1 Scoped Ignored Filtering & Counts (`syncRuleMatcher.ts`, `db.ts`, `CatalogPanel.tsx`)**: When both **Sync Rules** and **Ignored** are active in the Catalog, releases are matched against your Sync Rules' target consoles and allowed release types (without excluding `ignore` overrides), and the **Ignored (N)** / **Sync Rules (N)** badge counts match the exact resulting subset symmetrically while keeping automated Sync Runs and Sync Preflight strictly excluding ignored releases.

## [1.66.0] - 2026-12-10

- Added single-step **Queue Up Next** priority queueing across the **Catalog** and **Game Detail Drawer** without cluttering the interface with extra buttons:
  - **One-Step Priority Queue API (`orchestrator.ts`, `server.ts`)**: Extended `POST /api/items/download` and `POST /api/items/:id/download-queue` with an optional `priority: true` flag that persists `queue_priority_at`, inserts newly queued releases straight to the front of the active priority queue ahead of waiting items, and automatically promotes any already-waiting releases included in a mixed batch.
  - **Context-Aware Split Download Control (`QueueDownloadSplitButton.tsx`, `CatalogPanel.tsx`, `GameDetailDrawer.tsx`)**: Kept standard **Download** buttons unchanged and uncluttered whenever the queue is idle; while downloads are active or waiting, an integrated split chevron opens a compact two-option menu (**Queue Up Next** vs **Add to End of Queue**) across Catalog cards, table rows, bulk selection, Download Filtered, collections, updates, and the Game Detail Drawer, plus a one-click **Move to Up Next** action in the drawer footer for already-queued releases.

## [1.65.0] - 2026-12-08

- Added persisted **Download Threads & Bonus Burst** telemetry and modernized the auto-cycling **Sync** telemetry deck to match the current architecture:
  - **Persisted Thread History & 24h Local Profile (`adaptiveBurst.ts`, `db.ts`, `orchestrator.ts`)**: Captured active download workers, AIMD target slots, bonus threads, effective per-file chunks, aggregate transfer speed, and discrete burst lifecycle events (`probe`, `confirmed`, `saturated`, `throttle`, `error`) in SQLite (`runtime_state_kv`) so historical thread scaling survives container restarts, and exposed both the 240-point thread timeline and 24-hour learned headroom profile in status snapshots.
  - **New `Threads` Telemetry Card (`TelemetryDeck.tsx`, `telemetryDeck.ts`)**: Added a dedicated **Threads** slide with an interactive step-area **Timeline** (active workers, shaded bonus-thread band above baseline, cap reference, and burst event markers) plus a **24h** local-time bar chart showing which hours of your day RetroGameTalk grants bonus download slots.
  - **Modernized Telemetry Deck Slides (`TelemetryDeck.tsx`, `App.tsx`, `orchestrator.ts`)**: Folded rolling `p50/p95/max` latency percentiles into a sub-view toggle inside **Pacing** (keeping all 8 tabs crisp with automatic legacy preference migration), enriched **Speed** tooltips with parallel thread & stream counts while filtering dry-runs/0-byte runs out of **View: Runs**, updated **Runs** to label `queue` downloads and read `index_first` dry-run summaries, added failed-bar segments, estimated queue size (`~GB`), outdated device counts, and live indexer/ratings status to **Index**, added mirror cooldown & free-disk guardrail readouts to **Health** and **Consoles**, and updated **Types** for normalized release tags.

## [1.64.1] - 2026-12-08

- Reworked the **Download Filtered → View list** flow in the **Catalog** so previewing and queueing unqueued releases never traps the view on an empty 0-item list:
  - **Non-Destructive Live Preview (`CatalogPanel.tsx`, `catalogDownloadFilter.ts`)**: Clicking **N ready to queue · View list** now temporarily previews those exact games directly beneath the open confirmation bar without mutating your Status dropdown or saved filters; clicking **Queue N Downloads**, **Back to list**, or **Cancel** immediately returns you to your previous filtered Catalog view (showing the newly queued games inline).
  - **Smart Cleanup & Empty State (`CatalogPanel.tsx`)**: Automatically clears a manual **Status: Ready to Queue (Not Queued)** filter after queueing all matching releases via **Download Filtered**, and replaces the generic empty message with a clear **"All matching releases are already queued or downloaded"** state offering one-click **Show All Matching Releases** and **Open Queue Manager** actions.

## [1.64.0] - 2026-12-07

- Added opt-in **Adaptive Bonus Threads (Auto-Burst)** download concurrency to safely harvest extra parallel ROM download slots during high-headroom windows while staying strictly polite to the RetroGameTalk API:
  - **AIMD Bonus-Slot Controller (`adaptiveBurst.ts`, `rgtClient.ts`, `orchestrator.ts`)**: Probes `+1` extra binary ROM download worker up to a user-configured ceiling (up to `8`) only after sustained clean full-utilization windows (`60s`–`150s`), verifies real aggregate throughput gain (`≥ +15%`, with a small-file completions/min fallback) over a `30s` evaluation window, automatically tapers per-file Range chunks (`3× → 2× → 1×`) inside a bounded HTTP stream budget, staggers newly opened bonus workers (`1.0–2.0s`), coalesces sibling HTTP `429`/`503` rejections into immediate multiplicative step-downs with exponential cooldowns (`5m → 15m → 30m → 60m`), tracks per-host cooldowns, persists a lightweight 24-hour UTC headroom profile in SQLite, and keeps all WordPress metadata, page-scraping, and score-sync pools strictly at baseline.
  - **Persistence, Env Locks, Backup & Settings UX (`migrations.ts`, `db.ts`, `configBackup.ts`, `syncRuleMatcher.ts`, `SystemSettingsPanel.tsx`, `OverviewPanel.tsx`)**: Added SQLite migration v36 (`adaptive_burst_enabled`, `adaptive_burst_max`), `SCRAPER_ADAPTIVE_BURST_ENABLED` / `SCRAPER_ADAPTIVE_BURST_MAX` env-var locks, live mid-run config hot-reload, Config Backup/Restore round-trip support, an opt-in **Adaptive Bonus Threads (Auto-Burst)** toggle & **Burst Ceiling** selector under **System Settings → Request Pacing**, and a subtle `(+N bonus)` readout with hover tooltip on the **Sync** progress bar when bonus threads are active.

## [1.63.0] - 2026-12-07

- Added a **Ready to Queue** Catalog status filter and clickable **View list** preview inside **Download Filtered**:
  - **1-to-1 Queueable Filter & Disjunctive Facet (`db.ts`, `catalogDownloadFilter.ts`)**: Added `status=ready_to_queue` support to `queryRepositoryItems` and `queryRepositoryItemIds` (plus live disjunctive `facets.counts.statuses.ready_to_queue`) matching the exact `Download Filtered (N)` set across active queues (`available`, `failed`, `partial`), paused queues (`includePausedQueued`), and Sync Rules partial mirror coverage.
  - **Catalog Status Dropdown & Confirmation Strip Preview (`CatalogPanel.tsx`)**: Added **Ready to Queue (Not Queued)** as the top option in the Catalog **Status** dropdown and turned the queueable count in the **Download Filtered** confirmation strip into a clickable **View list** action that filters the catalog directly to those exact games before queueing (along with a clickable **already queued skipped** link to open the Queue Manager).

## [1.62.2] - 2026-12-07

- Eliminated multi-second Node.js event-loop stalls (`6.5s–14.5s`) that caused Kubernetes `/healthz` and `/readyz` probe timeouts and false-positive `STORAGE_PROBE_TIMEOUT` (`503`) flaps during concurrent catalog indexing ("Update Targets") and large download queues:
  - **Single-Pass Bitmask Catalog Query & Revision-Keyed Caching (`db.ts`, `syncRuleMatcher.ts`, `releaseTypeFilter.ts`)**: Replaced 8–10 redundant full-table SQLite scans (with `json_each` virtual tables and per-row sync-rule config reparsing) in `queryRepositoryItems` with a single narrow sequential pass using pre-compiled `Set`-based sync-rule matching, memoized JSON array parsing, and bitmask disjunctive facet tallying, plus exact SQLite `total_changes()`-tracked LRU caching (dropping 20,000-row filtered queries from ~7–8s to ~195ms cold / <1ms warm).
  - **Fast Cached Sync Preflight (`db.ts`)**: Removed full-table SQLite sorting from `computeSyncPreflightSummary` (maintaining top-8 pending samples in a single pass with pre-compiled sync rules) and cached the catalog tally across non-catalog writes (activity logs, sync runs, console index cursors) while computing console freshness live (<2ms warm / ~78ms cold on 20k rows).
  - **Quiet Indexer SSE & Request Coalescing (`orchestrator.ts`, `App.tsx`, `CatalogPanel.tsx`)**: Emitted lightweight `indexer_cursor_updated` (`catalogChanged: false`) events for consoles with zero new/updated items, throttled `indexer_page` broadcasts, coalesced in-flight `/api/sync/preflight` refreshes, and added `AbortController` cancellation to `CatalogPanel` `/api/items` fetches so no-op delta scans never trigger reload storms.
  - **Event-Loop Lag Resilience in Storage Prober (`storageHealth.ts`)**: Allowed already-completed poll-phase filesystem I/O callbacks to settle before timing out when `setTimeout` wakes up late after transient CPU lag, and subtracted timer overshoot from confirmation elapsed time so healthy volumes do not flap to `STORAGE_PROBE_TIMEOUT` (`503`).

## [1.62.1] - 2026-12-07

- Reconciled overall download queue progress counters and made every queue reference across the app open the **Download Queue Manager** immediately:
  - **Exact Queue Run Progress Accounting (`orchestrator.ts`, `DownloadQueueDrawer.tsx`)**: Incremented download queue run completion progress only when each release finishes (instead of when a worker picks it up) and decremented the run's batch total when an actively downloading item is canceled mid-run, ensuring `completed + remaining in queue = batch total` at every point in a run; added a `done this run` indicator in the Queue Manager subtitle during active runs.
  - **App-Wide Clickable Queue References (`App.tsx`, `OverviewPanel.tsx`, `ServiceTelemetrySidebar.tsx`, `CatalogPanel.tsx`, `SyncRulesPanel.tsx`)**: Lifted `DownloadQueueDrawer` (and nested `GameDetailDrawer` inspection) globally to `App.tsx` and wired every queue mention — Sync header (`Download Queue`), remaining size (`~X TB left`), overall queue progress (`Overall queue progress` and `X of Y games`), paused queue waiting counts, Sync Rule Readiness (`X queued`), Local Archive Footprint (`After queue`), left sidebar (`After Queue` / `Download Queue`), Catalog paused queue banner, and Sync Rules Scope (`X queued`) — to open the Queue Manager in one click.

## [1.62.0] - 2026-12-07

- Added a **Download Queue Manager** drawer on the **Sync** screen and expanded **Catalog** bulk queue & Auto-Sync override controls for managing multi-thousand-game download queues:
  - **Persistent Queue Priority & Live Queue APIs (`migrations.ts`, `db.ts`, `orchestrator.ts`, `server.ts`)**: Added SQLite migration v35 (`queue_priority_at` on `catalog_releases`), `GET /api/queue` (paginated live queue with real-time `queuePosition`, live active transfer progress, system facet counts, keyword search, and sorting by queue order, largest/smallest size, title, or newest), `GET /api/queue/ids` (multi-page Select All Matching), `POST /api/queue/promote` (moves waiting releases to the front of both the active priority queue and persisted paused resume order), and chunked transactional `POST /api/items/cancel-downloads` (aborts active transfers, discards `.part` sidecars safely inside `DOWNLOAD_DIR`, prunes live queues in O(N), and optionally marks `sync_override = 'ignore'`).
  - **Sync Queue Manager Drawer (`DownloadQueueDrawer.tsx`, `OverviewPanel.tsx`)**: Added **Manage Queue (N)** triggers on the Sync hero card (both while downloading and while a queue is paused, plus clickable queued count in Sync Rule Readiness) opening a high-density slide-over drawer with search, system filter dropdown, size/title/date/queue-order sorting, one-click **Up Next** promotion, multi-page selection, bulk **Remove from Queue** with an opt-in unchecked-by-default **Ignore in Auto-Sync** checkbox, bulk **Auto-Sync** overrides (`Ignore`, `Pin`, `Default`), and click-to-inspect Game Detail Drawer integration.
  - **Catalog Bulk Queue & Auto-Sync Bar (`CatalogPanel.tsx`, `catalogSelection.ts`)**: Added contextual **Promote to Next (N)** and **Remove from Queue (N)** (with inline opt-in **Also ignore in future Auto-Syncs** confirmation) when queued or downloading items are selected across active or paused queues, plus a top-level **Auto-Sync** override menu (`Ignore`, `Pin`, `Default`) right in the Catalog selection toolbar.

## [1.61.0] - 2026-12-07

- Added per-game **Cancel Download / Remove from Queue** (with optional **Ignore in Auto-Sync**) and fixed deleting an actively downloading release leaving orphaned transfers and files:
  - **Per-Item Download Cancellation & Cleanup (`orchestrator.ts`, `db.ts`, `server.ts`)**: Added per-item scoped `AbortController` tracking across `downloadReleaseFile` and `retryReleaseEntry`, plus `POST /api/items/:id/cancel-download` (`cancelCatalogItemDownload`) so canceling a single downloading or queued release aborts only that game's in-flight transfer without interrupting sibling parallel downloads, discards its `.part` and `.part.meta.json` sidecar files safely inside `DOWNLOAD_DIR`, resets status cleanly to `available` (or `partial` when other files of a multi-file release are already on disk), and optionally sets `sync_override = 'ignore'`.
  - **Delete-While-Downloading Safety (`orchestrator.ts`, `OverviewPanel.tsx`)**: Hardened `deleteCatalogItems` to immediately abort active transfers, remove the release from all pending download/retry queues, unregister it from the live Sync deck, await handle settlement before unlinking `.part` and mirrored archive files, and guard post-transfer completion paths so deleting an actively downloading item never leaves orphaned files on disk or crashes on deleted database rows; also auto-closes an open Monitor detail drawer if the item returns `404`.
  - **Game Details Cancel & Ignore UX (`GameDetailDrawer.tsx`, `gameDetailActions.ts`)**: Replaced the disabled `"Downloading..."` footer badge with an actionable **Cancel Download** / **Remove from Queue** button (also available in `... More` and beside **Resume Download** for paused queued releases) opening an inline confirmation strip with an optional **"Also ignore in future Auto-Syncs"** checkbox, plus a clear warning banner when confirming deletion of an actively downloading release.

## [1.60.0] - 2026-12-06

- Redesigned the **Sync** overview hero card to make overall run progress and aggregated download speed immediately scannable at a glance without competing duplicate progress bars:
  - **Dominant Overall Run / Queue Progress Bar (`OverviewPanel.tsx`, `syncStatusPhase.ts`)**: Promoted overall run/queue progress (`Overall queue progress · 71 of 3,569 games · 2.0%`) to the single prominent `h-2.5` progress gauge at the top of the Sync card, formatting sub-10% multi-thousand-game queues to 1 decimal place (`2.0%`), smoothly blending live byte transfer progress on single-item (`1 of 1`) runs, and displaying clear console/page or indeterminate states during discovery and stopping phases.
  - **Hero Aggregated Download Speed Readout (`OverviewPanel.tsx`)**: Elevated combined download throughput (e.g., `987 KB/s` or `14.2 MB/s`) to a bold tabular display readout in the top-right corner of the Sync header with a quiet subtitle (`Total speed · 2 active · 6 chunks`) and calm non-shifting `Connecting…` / `Scanning…` / `Dry Run` states.
  - **Subordinated Release Deck & Bar-Free Recessed Details Table (`ParallelReleaseDeck.tsx`, `OverviewPanel.tsx`)**: Slimmed active deck card tracks to `h-1`, replaced the redundant middle `"Combined progress"` bar below the deck with a clean one-line `Active batch` summary + `Details` toggle, and transformed the expandable **Details** drawer into a compact, recessed, bar-free tabular worker breakdown (`System / File`, `Workers`, `Progress`, `Speed`, `%`) while preserving one-click card focus and Game Detail Drawer inspection.

## [1.59.0] - 2026-12-06

- Added **Rich Error Diagnostics Banner (`Copy Diagnostics`)**, **Verbose Server Event-Loop & API Debug Tracing**, and eliminated remaining synchronous SMB `/mnt/roms` calls in download/artwork/retry hot paths:
  - **Actionable Top Error Banner & One-Click Copy Diagnostics (`AppErrorBanner.tsx`, `diagnosticsReport.ts`, `http.ts`, `App.tsx`, `CatalogPanel.tsx`)**: Upgraded the top crimson error banner so `Bad Gateway` and all other service/API errors display the failing action, HTTP method/endpoint, status code, elapsed time, timestamp, live SSE connection state, a plain-English cause hint, an expandable inline **Details** panel, and a **Copy Diagnostics** button (with LAN-HTTP clipboard fallback) that gathers a secret-redacted Markdown report from `/api/diagnostics/bundle` (falling back gracefully to browser-buffered telemetry and SSE logs if the pod is restarting).
  - **Server Event-Loop Watchdog, API Request Tracing & Diagnostics Bundle (`diagnostics.ts`, `server.ts`, `orchestrator.ts`)**: Added a background event-loop lag watchdog (`500ms` ticks; logs `[DEBUG]` at `>= 1s` and `[WARN]` at `>= 3s` with active phase, transfers, indexer state, memory usage, and in-flight HTTP routes), `/api/*` request tracing middleware logging mutations, slow requests, `5xx` errors, and premature proxy/client aborts into stdout and live UI activity logs, indexer worker startup debug logs, and a secret-redacted `GET /api/diagnostics/bundle` endpoint.
  - **Non-Blocking Async SMB Hot-Path Hardening (`rangeDownload.ts`, `rgtClient.ts`, `orchestrator.ts`)**: Replaced remaining synchronous `fs.existsSync`/`fs.statSync`/`fs.readFileSync`/`fs.mkdirSync` calls on `DOWNLOAD_DIR` during partial-transfer resume checks (`loadPartialTransferMetaAsync`), artwork/sidecar mirroring, and retry/download worker loops with async `fs.promises` operations, and deferred `startCatalogIndex`'s background worker with `setImmediate` so `POST /api/catalog/index` flushes `202 Accepted` immediately while downloads are active.

## [1.58.4] - 2026-12-06

- Fixed **Catalog → Queue Downloads** repeatedly getting stuck showing `Queue Downloads (1)` and returning `"All selected releases are already downloaded."` when **Sync Rules** is active:
  - **Sync Rules ID Queueing Parity (`CatalogPanel.tsx`, `App.tsx`, `server.ts`, `orchestrator.ts`, `db.ts`)**: Forwarded the active `syncRules` filter flag on ID-based `POST /api/items/download` requests (and respected `sync_override = 'pin'` during rule-coverage checks) so `downloaded` releases with unmirrored policy-eligible sibling files actually transition to `queued` instead of being rejected as already downloaded.
  - **Consistent Visible vs. Off-Page Queueable Counts (`db.ts`, `CatalogPanel.tsx`)**: Returned `incompleteRuleCoverageIds` from `GET /api/items` and preserved incomplete-coverage `'partial'` selection status on visible page items so **Queue Downloads (N)** always matches **Download Filtered (N)** instead of undercounting visible items.
  - **Accurate Bulk Skip Messaging (`CatalogPanel.tsx`, `orchestrator.ts`)**: Included the full selection's `alreadyQueuedCount` when reporting zero-new-downloads outcomes so notices accurately report already-queued releases instead of claiming all selected releases are already downloaded.

## [1.58.3] - 2026-12-06

- Fixed intermittent **`Bad Gateway` (HTTP 502)** errors when clicking **Queue Downloads** (especially on large multi-thousand-game selections) and eliminated recurring 1-second `STORAGE_PROBE_TIMEOUT` flaps on busy SMB/NAS shares:
  - **HTTP Keep-Alive Alignment (`server.ts`)**: Raised Node.js `server.keepAliveTimeout` (`95s`) and `server.headersTimeout` (`96s`) strictly above Traefik (`90s`) / nginx / ALB (`60s`) upstream idle timeouts so reverse proxies never reuse a socket that Node.js just closed at its 5-second default.
  - **Fast Non-Blocking Bulk Queueing (`db.ts`, `orchestrator.ts`, `server.ts`)**: Optimized `markCatalogItemsQueuedDetailed` by hoisting SQLite prepared statements and skipping redundant per-row `metadata_json` rollup rewrites, added `markCatalogItemsQueuedDetailedAsync` to check missing partial/failed files asynchronously via `fs.promises.access`, deferred download queue worker startup and achievement evaluation via `setImmediate` so `POST /api/items/download` flushes `202 Accepted` immediately, replaced synchronous `fs.existsSync` checks inside download workers with `fs.promises.access`, and cached `listQueuedReleaseByteEntries()` with catalog-event invalidation so frequent status ticks do not re-parse thousands of queued `metadata_json` blobs.
  - **Readiness Storage Probe Confirmation Hysteresis (`storageHealth.ts`, `orchestrator.ts`)**: Added `confirmTimeoutMs` to `StorageHealthProber.probe` and passed `confirmTimeoutMs: 8000` from `/readyz` (`timeoutMs: 4000`) so kubelet readiness checks still reply within 4 seconds without shortening the 8s/16s busy-NAS confirmation window or triggering false 1-second `STORAGE_PROBE_TIMEOUT` offline flaps.

## [1.58.2] - 2026-12-06

- Fixed bulk **Free Space** (`POST /api/items/evict-files`) freezing the Node.js event loop on SMB/NAS shares, causing Kubernetes `/healthz` liveness restarts and `no available server` (`503`) ingress errors:
  - **Non-Blocking Async Bulk Eviction & Deletion (`db.ts`, `orchestrator.ts`, `server.ts`)**: Added `evictLocalFilesForReleaseIdsAsync` using `fs.promises` with bounded concurrency (8 workers), cached per-directory `readdir` listings (skipping nonexistent `.part*` sidecars with zero extra SMB syscalls), cached `realpath` lookups, and async empty-directory pruning—eliminating thousands of blocking synchronous SMB syscalls during large evictions so `/healthz`, `/readyz`, and SSE streams stay instantaneous. Also converted `deleteCatalogItems` (`DELETE /api/items`) to non-blocking async `fs.promises`.
  - **Chunked Bulk Free Space Requests (`CatalogPanel.tsx`)**: Split large **Free Space** operations (>150 games) into sequential 150-item batches with live button progress (`Freeing 300/1,592…`) so reverse proxies and ingress controllers never time out on multi-thousand-game cleanups.
  - **Kubernetes Probe & Storage Timeout Alignment (`orchestrator.ts`, `k8s/charts/retrogametalk-sync/values.yaml`)**: Bounded `/readyz` storage probes to `4s` (strictly below K8s readiness `timeoutSeconds`, relying on 2-strike hysteresis to absorb single NAS flushes), raised default Helm chart `liveness.timeoutSeconds` and `readiness.timeoutSeconds` from `5s` to `10s`, and removed four leftover hardcoded `3.5s` storage probe timeout overrides in `orchestrator.ts` so they inherit the `8s` NAS-friendly default.

## [1.58.1] - 2026-12-06

- Fixed **Users Score Sync** showing `0 rated` for every console after RetroGameTalk redesigned its repository card markup:
  - **Redesigned `.rgt-card` Parser (`rgtClient.ts`)**: Updated `parseRgtDatabaseCardsHtml` to parse RetroGameTalk's new `<article class="rgt-card">` markup (`a.rgt-card-cover`, `a.rgt-card-title`, `.rgt-card-star`, `.rgt-card-dl`) alongside legacy `.game-container` cards, and added `.rgt-card-star` to detail-page rating extraction.
  - **Resilient Multi-Page Pagination (`rgtClient.ts`)**: Added `.rgt-pagination` / `data-max-pages` / `max_num_pages` detection, JS-rendered pagination probing on archive HTML pages, and multi-page pagination support for the `repo-db/v1/database` JSON fallback (with duplicate-page stop guards so unauthenticated public fallbacks still exit cleanly after page 1).

## [1.58.0] - 2026-12-06

- Unified **Catalog Metadata Indexing** and **Users Score Sync** into a single two-phase background **Catalog Indexer** (`metadata` → `scores`) that runs smoothly alongside active file downloads and eliminates duplicate pause controls:
  - **Unified Two-Phase Backend Pipeline (`orchestrator.ts`, `catalogIndexerPlan.ts`, `types.ts`)**: Consolidated the separate ratings background worker into `startCatalogIndex` with a single `AbortController`, running Phase 1 game metadata indexing across target consoles first and seamlessly transitioning into Phase 2 Users Score & Most Voted syncing afterward. Both phases share the discovery-only yield gate (`waitIfSyncDiscoveryBusy`), fixing Users Score syncs stalling indefinitely at `0 rated` while Download Queues, Retry Queues, or sync file downloads are active. Added live mid-run Sync Rules queue reconciliation (`reconcileActiveScorePhaseQueue`) that preempts back to Phase 1 metadata whenever new unindexed consoles are added, preserved quiet 24-hour automatic score refreshes, and kept `/api/catalog/sync-ratings` endpoints and `status.ratingsSync` fully backward compatible.
  - **Single Pause Control & Unified Progress UI (`CatalogPanel.tsx`, `OverviewPanel.tsx`, `SyncRulesPanel.tsx`, `RatingFilterDropdown.tsx`, `App.tsx`)**: Removed the duplicate **Pause Scores** button in **Catalog** in favor of a single **Pause** button across **Sync**, **Sync Rules**, **Catalog**, and the **Score** filter menu, displaying phosphor progress during Phase 1 metadata indexing and amber progress during Phase 2 Users Score syncing (plus `Waiting for sync scan` when briefly yielding to Sync discovery) while keeping the on-demand **Refresh** shortcut inside the **Score** dropdown.

## [1.57.1] - 2026-12-06

- Fixed target console index freshness counts (`Update Target Consoles`, `Update Targets`, `Index Consoles`, `Index Remaining`, and `Index X/Y fresh`) not decrementing live as each console finishes background indexing or sync discovery:
  - **Per-Console Cursor Update Events (`orchestrator.ts`)**: Emitted `catalog_updated` (`indexer_system_completed` / `sync_system_indexed`) immediately after `updateSystemIndexCursor(...)` in the background catalog indexer, Full Sync Phase 1, and Incremental Sync—including zero-post delta checks and shared-`restBase` alias consoles—so frontend preflight freshness updates console-by-console instead of waiting until the entire run finishes.
  - **Live Index Cursor State Sync (`App.tsx`)**: Refreshed `config.systemIndexState` (without disturbing unsaved form edits) whenever a console completes indexing or sync updates cursors, keeping **Catalog** (`Update Targets` / `Index Targets`), **Sync Rules** (`Update Target Consoles`), and **Sync** (`Index X/Y fresh`) badges synchronized in real time.
  - **Pagination-Overlap Cursor Reconciliation (`catalogIndexerPlan.ts`, `orchestrator.ts`)**: Deduplicated per-console post URLs across WP REST pages and reconciled completed cursor `totalWpPosts` against the actual deduplicated SQLite row count so mid-scan WordPress pagination shifts never leave a freshly indexed console stuck marked as unindexed.

## [1.57.0] - 2026-12-06

- Added live **Projected Disk Usage (After Queue)** across the sidebar telemetry, storage popover, and Sync dashboard so users can see at a glance how much space the current download queue will consume and whether it fits comfortably within available volume storage and the safety reserve:
  - **Live-Adjusted Queue Size Estimation (`db.ts`, `diskGuardrails.ts`, `orchestrator.ts`)**: Added `listQueuedReleaseByteEntries` (excluding already-mirrored files on partial releases and falling back to WP REST download size hints when needed) plus `adjustQueuedBytesForActiveTransfers` so in-flight `.part` progress ticks down smoothly without double-counting and newly discovered `Content-Length` values update immediately. Exposed `queuedEstimatedBytes`, `queuedSizedItems`, and `queuedUnsizedItems` in `ServiceStatusSnapshot.totals` alongside `projectQueueDiskUsage` severity grading (`ok`, `tight`, `exceeds`).
  - **Sidebar & Dashboard Storage Projection UI (`ServiceTelemetrySidebar.tsx`, `OverviewPanel.tsx`)**: Added an **After Queue** row under `Disk Used`, upgraded the **Repository Volume & Storage** popover with a dual-segment capacity bar (current usage + projected queue growth) and **Queued / Projected Archive / Projected Free** breakdown with reserve/shortfall warnings, and surfaced remaining queue size and projected free space on the **Local Archive Footprint** card, active run header, and paused queue banner.
- Hardened **SMB / NAS Storage Health Probing** and smoothed out the **Storage Volume Unavailable** banner UX so heavy parallel writes to a spinning-disk NAS no longer trigger false-positive 1-second offline flaps:
  - **Busy-NAS Timeout Hysteresis (`storageGuardrails.ts`, `storageHealth.ts`, `orchestrator.ts`)**: Increased the default storage health probe timeout (`3.5s` → `8s`; `/readyz` `3s` → `6s`), raised the online probe cache TTL (`15s` → `30s`) to halve metadata churn, and required 2 consecutive soft timeouts before marking a previously online share offline—eliminating false flaps during large `.7z` NAS flushes while keeping hard POSIX I/O errors (`EHOSTDOWN`, `EIO`, `ESTALE`, `EROFS`) instantaneous.
  - **Smooth Storage Status Banner (`OverviewPanel.tsx`)**: Replaced the abrupt conditional offline alert popup with a smoothly animated `crt-accordion-grid` banner featuring a 1.5s client settle grace window for soft timeouts, calmer plain-language copy, and a brief phosphor **Storage Volume Reconnected** confirmation before gliding closed.

## [1.56.0] - 2026-12-06

- Enabled **Concurrent Background Catalog Indexing** alongside active file downloads so users never have to pause or wait for a Download Queue, Retry Queue, or Full Sync download pass to index newly added consoles:
  - **Phase-Aware Indexer Scheduling (`catalogIndexerPlan.ts`, `orchestrator.ts`)**: Replaced the blanket `waitIfActiveRunBusy` block on the background catalog indexer with `waitIfSyncDiscoveryBusy`, scoped strictly to active Full/Incremental Sync WP REST & HTML discovery phases (`activeRunDiscoveryDepth`). Background indexing now paginates at normal rate-limited speed right alongside parallel Download Queues, Retry Queues, and sync file downloads, and adding new systems in **Sync Rules** starts indexing them immediately without waiting for downloads to finish.
  - **Live Waiting-for-Sync Status (`types.ts`, `OverviewPanel.tsx`, `CatalogPanel.tsx`, `SyncRulesPanel.tsx`)**: Added `waitingForSync` to `CatalogIndexerStatus` so if the indexer briefly yields during an active Sync discovery pass, the UI clearly shows `Waiting for sync scan` (and automatically resumes once downloads begin), plus enriched the Sync pause button tooltip with live console and page progress.

## [1.55.1] - 2026-12-05

- Fixed multi-file parallel download progress in **Game Details** and **Catalog** when two or more files of the same release download concurrently:
  - **Parallel Transfer Matching (`transferProgress.ts`, `GameDetailDrawer.tsx`, `OverviewPanel.tsx`, `CatalogPanel.tsx`, `FailedQueueDrawer.tsx`)**: Updated `resolveFileTransferProgress` and `resolveItemTransferProgress` to inspect all active parallel workers (`activeTransfers` / `parallelTransfers`) instead of only the primary worker, so sibling files downloading in parallel show live byte/speed/percentage bars instead of getting stuck on `"Preparing"`, overall release progress sums all active files accurately (e.g. `96%` instead of `47%` when two files are at `95%` and `96%`), and the Game Details top transfer strip displays each concurrent active file bar cleanly.

## [1.55.0] - 2026-12-05

- Added full **NAS / CIFS / SMB Outage Resilience** across health probes, download pipelines, UI telemetry, and Helm defaults so an unexpected NAS shutdown or LAN disconnect never crashes the pod or burns through queued downloads:
  - **Non-Blocking, Timeout-Bounded Storage Health Probing (`storageHealth.ts`, `orchestrator.ts`, `server.ts`)**: Replaced synchronous `DOWNLOAD_DIR` writability/`statfsSync` checks with a deduplicated async `StorageHealthProber` capped at 3–3.5s (`STORAGE_PROBE_TIMEOUT`) so a stalled SMB share consumes at most one libuv threadpool slot and never freezes the UI or triggers `/healthz` liveness restarts. Updated `GET /readyz` to return structured `503` readiness states (`storageState`, `errorCode`) and added `POST /api/storage/probe` for manual re-checks.
  - **Storage-Offline Guardrail & Automatic Queue Resume (`storageGuardrails.ts`, `rangeDownload.ts`, `rgtClient.ts`, `orchestrator.ts`)**: Classified local/mounted filesystem outage errors (`EHOSTDOWN`, `EHOSTUNREACH`, `ENETDOWN`, `ENETUNREACH`, `ESTALE`, `EIO`, `ENOTCONN`, `ENODEV`, `ETIMEDOUT`, `EROFS`) into `StorageUnavailableGuardrailError` (strictly scoped to disk syscalls, never HTTP errors). Active downloads cleanly pause without deleting `.part` files or marking queued items `failed`, monitor the volume every 10s, and automatically resume once writable while respecting explicit user Stop/Pause/Clear actions.
  - **Volume Offline UI & Helm CIFS Outage Tuning (`OverviewPanel.tsx`, `ServiceTelemetrySidebar.tsx`, `SystemSettingsPanel.tsx`, `values.yaml`, `examples/smb-overrides.yaml`, `docs/deploy/kubernetes-helm.md`)**: Replaced misleading `Read-Only` labels with accurate `Volume Offline` + errno diagnostics, added an inline offline alert banner with a **Check Now** probe button and `Waiting for Storage Volume` queue recovery status, and added `soft` + `echo_interval=15` to default Helm `smb.mountOptions` (cutting dead-NAS detection from ~120s to ~30s).

## [1.54.2] - 2026-12-05

- Trimmed the default bundled `csi-driver-smb` subchart footprint in the Helm chart (`values.yaml`, `examples/smb-overrides.yaml`, `docs/deploy/kubernetes-helm.md`, `.github/workflows/docker-publish.yml`):
  - Defaulted `csi-driver-smb.controller.replicas: 0` (since static SMB PVs set `attachRequired: false` and mount directly via `csi-smb-node`, removing 4 unused dynamic-provisioning/resizer containers) and `csi-driver-smb.windows.enabled: false` (omitting the unused Windows DaemonSet on Linux clusters), while keeping both settings trivially overridable.

## [1.54.1] - 2026-12-05

- Fixed opaque Rust `hyper_util` DNS errors on broken upstream RetroGameTalk download links (such as `psx-iso/yume-nikki-ps-demo`, whose upstream `server_id: 71` produces an unresolvable `download.php` host) and added automatic mirror-host recovery:
  - **Actionable DNS & Network Error Diagnostics (`rgtClient.ts`)**: Routed terminal `fetchWithRedirects` and `fetchRangeSlice` exceptions through `formatNetworkErrorStandalone` so Failed Queue and Activity Logs always name the exact unresolvable host (and redirect origin) instead of raw `hyper_util::client::legacy::Error(...)` internals, explicitly flagging missing-host `download.php` URLs caused by invalid upstream `server_id` values.
  - **Automatic Signed-Link Mirror Recovery & Alternate Link Fallback (`rgtClient.ts`, `db.ts`, `orchestrator.ts`)**: Preserved alternate download URLs for duplicate filenames, added `listKnownDownloadMirrorHosts` to retrieve verified same-root-domain mirror hosts from prior successful downloads (prioritizing the same console), and updated `downloadFileAtomic` to politely probe known mirrors with byte-identical HMAC query strings on DNS failure without invalidating the WordPress session on HTTP 403/404. Also enabled fresh release-page link refresh on DNS failures when the upstream host has changed.

## [1.54.0] - 2026-12-05

- Added one-click navigation from the left sidebar's **Catalog Health** error counter (`N err`) straight to the **Failed Queue** drawer on Sync:
  - **Clickable Telemetry Error Deep-Link (`ServiceTelemetrySidebar.tsx`, `App.tsx`)**: When failed or partial releases exist, the **Catalog Health** row becomes an interactive button with a subtle `↗` indicator and tooltip prompt that switches to **Sync** (respecting the unsaved-changes guard on config views) and focuses the Failed Queue.
  - **Smooth Scroll & CRT Spotlight Glow (`OverviewPanel.tsx`, `FailedQueueDrawer.tsx`, `index.css`)**: Automatically opens the **Failed Queue** drawer, smoothly scrolls it into view beneath the sticky header, and plays the app's fading CRT phosphor spotlight border/halo highlight upon arrival.

## [1.53.1] - 2026-12-05

- Fixed Kubernetes liveness probe kills (`Exit Code 137` / `connection refused` on `/healthz`) on startup when mounting large pre-existing ROM libraries over SMB/CIFS shares:
  - **Non-Blocking Async Disk Catalog Reconciliation (`orchestrator.ts`)**: Moved startup disk catalog reconciliation out of the synchronous `ScraperOrchestrator` constructor into an asynchronous background task (`reconcileDiskCatalogAsync`) so Express binds port `3000` and serves `/healthz` and `/readyz` immediately, yields cleanly to the event loop, handles `SIGTERM` instantaneously, cuts SMB directory syscalls via single-pass `fs.promises.readdir`, preserves original RGT download URLs when migrating an existing catalog from `/run/repo` to `/mnt/roms`, and waits for reconciliation before auto-resuming paused queues.
  - **Kubernetes Startup Probe & SMB Mount Defaults (`statefulset.yaml`, `values.yaml`, `examples/smb-overrides.yaml`, `docs/deploy/kubernetes-helm.md`)**: Added a default `startupProbe` (`GET /healthz`, up to 150s cold-start grace) to the StatefulSet, added `actimeo=30` to default CIFS `mountOptions` for faster NAS attribute caching, and documented `vers=2.1` for older SMB2-only NAS devices.

## [1.53.0] - 2026-12-05

- Added the official Kubernetes **`csi-driver-smb` (`v1.20.4`)** Helm chart as an optional subchart alongside static CIFS/SMB volume templates for storing mirrored ROMs and ISOs on an intranet NAS share:
  - **Independent Subchart & SMB Volume Toggles (`Chart.yaml`, `values.yaml`)**: Added `csi-driver-smb.enabled` (default `false`, gated via Helm `condition`) separately from `smb.enabled` (default `false`), allowing clusters without the driver to install it automatically and clusters already running `csi-driver-smb` to mount shares without duplicating CSI DaemonSets.
  - **Split Storage Architecture (`smb-pv.yaml`, `smb-pvc.yaml`, `smb-secret.yaml`, `statefulset.yaml`, `configmap.yaml`, `_helpers.tpl`, `NOTES.txt`)**: Provisions a static `smb.csi.k8s.io` `PersistentVolume` (`Retain` reclaim policy, non-root `rgt`-compatible CIFS `mountOptions`, optional `smb.subDir`, and support for `existingSecret`, inline credentials, guest shares, or `existingClaim`) mounted at `/mnt/roms` with automatic `DOWNLOAD_DIR` routing, while keeping SQLite (`DATA_DIR=/run/repo/.rgt-data`) safely on the cluster PVC.
  - **CI Packaging, Examples & Docs (`.github/workflows/docker-publish.yml`, `examples/smb-overrides.yaml`, `docs/deploy/kubernetes-helm.md`)**: Updated CI validation and chart publishing to run `helm dependency update` before linting, template matrix checks, and packaging so GHCR OCI and `.tgz` releases bundle `csi-driver-smb-1.20.4` out of the box.

## [1.52.1] - 2026-12-05

- Added Previous / Next cycling (`1 / N ‹ ›` + `←` / `→` arrow keys) inside the Sync page's **Game Details Drawer** so users can step directly through all currently downloading releases while keeping the fanned download deck synchronized behind the drawer (`OverviewPanel.tsx`, `parallelReleaseDeck.ts`).

## [1.52.0] - 2026-12-05

- Added a **Parallel Downloads Fanned Release Deck** to the Monitor hero so all concurrently downloading releases display their boxart, title, console, and live transfer progress simultaneously:
  - **Fanned Overlapping CRT Card Deck (`ParallelReleaseDeck.tsx`, `parallelReleaseDeck.ts`, `index.css`)**: Automatically activates whenever 2 or more distinct releases download concurrently (while aggregating multi-disc files of the same release onto one card). Peeking background edges reveal each release's boxart, title, and live progress rail; clicking a peeking card smoothly flips it to the front, and clicking the front card opens its Game Details drawer.
  - **Steady Focus Handoff & Integrated Details Drawer (`OverviewPanel.tsx`)**: Keeps the user's focused front card steady across live ticks, smoothly promotes the next active release when the focused download completes, retains the combined progress bar and collapsible Details drawer directly beneath the deck, and links Details worker rows to focus or inspect their corresponding release.

## [1.51.7] - 2026-12-05

- Fixed retrying **partial** or **failed** releases during an active Download Queue leaving items stuck in the Failed Queue drawer (`Missing local archive`) with no log output:
  - **Queued Rollup & Missing-Archive Re-Queueing (`db.ts`)**: Updated `recomputeReleaseRollup` so releases with any queued child file immediately transition their parent status to `queued` (instead of rolling back to `partial`), and updated `markCatalogItemsQueuedDetailed` to re-queue child files whose recorded local archive is missing on disk.
  - **Front-of-Queue Priority Retries & Transparent Logging (`orchestrator.ts`)**: Replaced the static download batch snapshot with a dynamic priority-first queue worker pool (`runDynamicQueueWithConcurrency`) so retried items jump straight to the front of the running Download Queue as the next transfers, promote already-pending items to priority front, and always emit clear `INFO`/`DEBUG` logs explaining queued, promoted, in-flight, or already-queued outcomes.

## [1.51.6] - 2026-12-04

- Fixed parallel downloads appearing silently stuck on **Connecting…** with empty DEBUG logs when a mirror host is temporarily capped to a single active stream after a rate-limit/503 response:
  - **Mirror Slot & Pre-Connect Status Visibility (`rgtClient.ts`, `orchestrator.ts`, `OverviewPanel.tsx`)**: Added live transfer status labels (`Waiting for mirror slot…`, `Cooldown (Xs)…`, `Connecting (Xs)…`, `Retrying…`) with hover tooltips naming the mirror host and active transfer holding the single-stream slot instead of displaying `Connecting…` while queued behind another download.
  - **Complete Download Connection DEBUG Logs (`rgtClient.ts`)**: Added `DEBUG` logs for single-stream host caps, mirror-slot wait start/60s heartbeats/slot acquisition, rate-limit cooldown waits, slow response-header 15s heartbeats, binary download redirects, HTTP response header connection, and retry backoff sleeps.

## [1.51.5] - 2026-12-04

- Fixed **Sync Rule Readiness** pending counts (`n pending` / `Queue Pending (n)`) not dropping when rule-matched pending releases are added to the download queue:
  - **Accurate Unqueued Pending Accounting (`db.ts`)**: Excluded `queued` and `downloading` rule-matched releases from `pendingDownloadCount`, `estimatedPendingBytes`, `topPendingConsoles`, and `samplePendingReleases` in `computeSyncPreflightSummary` while keeping them tracked in `queuedCount`; releases outside active Sync Rules remain excluded and never affect pending or queued readiness counts.
  - **Live Queued Readiness Display (`OverviewPanel.tsx`, `SyncRulesPanel.tsx`)**: Surfaced rule-matched `queued` counts alongside `pending` in Sync Rule Readiness and Sync Rules scope summaries so queued progress is immediately visible as `Queue Pending (n)` drops.

## [1.51.4] - 2026-12-04

- Enabled retrying failed and partial downloads while a **Manual Sync** or **Scheduled Sync** run is actively in progress:
  - **Mid-Sync Priority Retry Queue (`orchestrator.ts`)**: Extended `retryItem` and `retryAllFailed` (non-dry-run) to accept retries during active `manual` and `scheduled` sync runs, queuing failed releases directly into the running sync so active worker slots pick them up immediately as their next transfers (with a final drain pass before run completion).
  - **Unified Live-Retry Controls (`retryActionState.ts`, `FailedQueueDrawer.tsx`, `CatalogPanel.tsx`, `GameDetailDrawer.tsx`)**: Enabled Retry, Retry Selected, and Retry All Failed across all active non-dry-run jobs (`download`, `retry`, `manual`, and `scheduled`) while keeping dry-run simulations safely isolated.

## [1.51.3] - 2026-12-03

- Fixed large optical disc downloads (such as `psx-iso` `.7z` archives) failing mid-transfer with `reqwest::Error { kind: Decode, source: reqwest::Error { kind: Body, source: TimedOut } }` and fixed Retry buttons being locked out without explanation during active downloads:
  - **Decoupled Stream Inactivity Timeouts (`rgtClient.ts`, `rangeDownload.ts`)**: Replaced `impit`'s fixed total-request wall-clock timeout (`timeout: null`) on binary archive transfers and byte-range slices with a dedicated response-header timeout plus a per-chunk idle stall timeout (`StreamIdleTimeoutError`), so healthy multi-minute downloads complete uninterrupted while genuinely stalled connections abort and resume cleanly from `.part`.
  - **Live-Queue Retry Appending & Blocker Clarity (`orchestrator.ts`, `db.ts`, `retryActionState.ts`, `FailedQueueDrawer.tsx`, `CatalogPanel.tsx`, `GameDetailDrawer.tsx`)**: Allowed **Retry**, **Retry Selected**, and **Retry All Failed** actions to append failed/partial releases directly into an already-running download queue or retry run, added explicit tooltips on every Retry control, and surfaced an inline banner in the Failed Queue drawer explaining when retries are paused by a non-download sync run or unverified login.

## [1.51.2] - 2026-11-29

- Fixed Sega CD (`sega_cd_isos`) and other optical disc consoles placing converted `.chd` files inside per-game subfolders (e.g., `roms/sega-cd/Sonic MegaMix (USA) [Hack]/Sonic MegaMix (USA) [Hack].chd`) when prior `.cue`/`.bin` game directories existed on the device:
  - **Auto-Configure Subfolder Guard (`storageAutoConfig.ts`)**: Hardened `classifyRomTypeSubfolderName` so inner bracketed/parenthetical ROM release tags (`(USA)`, `[Hack]`, `[T-En]`, `[Homebrew]`, `(Beta)`, `(Demo)`, `[Undub]`, etc.) on extracted game directories are never misclassified as ROM-type category subfolders during device scanning.
  - **CHD-Aware Review Modal Previews (`deviceInstallView.ts`, `SdCardExportModal.tsx`, `useBulkStorageInstaller.ts`)**: Updated Review & Install path previews and on-card upgrade matching to display CHD-eligible `disc_set` targets as flat `.chd` files (instead of trailing-slash folders) and flag superseded legacy `.cue`/`.bin` game folders for automatic replacement.

## [1.51.1] - 2026-11-29

- Fixed Sega CD (`sega_cd_isos`), Sega Saturn (`sega_saturn_isos`), and other optical disc consoles with plural or underscore RGT slugs skipping `.chd` conversion during device export:
  - **Expanded Disc System Slug Canonicalization (`discExport.ts`)**: Added plural/underscore RGT slug aliases (`sega_cd_isos`, `sega_saturn_isos`, `dreamcast-isos`, `dc-iso`, `ps2-isos`, `psp-roms`, `pc-engine-cd`, etc.) plus automatic `-iso`/`-isos`/`-rom`/`-roms` media-suffix fallback in `canonicalizeDiscSystemSlug` so every enabled optical console converts cleanly to `.chd`.

## [1.51.0] - 2026-11-29

- Made **RetroGameTalk Users Score syncing automatic by default**:
  - **Automatic Background Freshness & Chaining (`catalogRating.ts`, `db.ts`, `orchestrator.ts`)**: Persisted per-console Users Score sync cursors (`ratings_sync_state`), added priority-ordered automatic planning (`planRatingsSyncTargets`) that skips fresh consoles (<24h) while backfilling never-synced, fallback-only, and stale consoles, and automatically triggers polite background score syncs after catalog indexing, on startup/authentication/console-filter updates, and on a 6-hour background freshness check while yielding automatically to active ROM downloads and catalog indexing.
  - **Streamlined Catalog UI (`CatalogPanel.tsx`, `RatingFilterDropdown.tsx`)**: Removed the redundant standalone **Sync Scores** button from the Catalog bar (preserving live progress and **Pause Scores** while syncing), and updated the Score filter dropdown footer to indicate automatic syncing with a compact on-demand **Refresh** button.

## [1.50.1] - 2026-11-29

- Fixed exported `.chd` filenames losing the end of bracketed version tags (e.g., `[Homebrew v0.6]` being truncated to `[Homebrew v0.chd`):
  - **Known-Extension Replacement (`discExport.ts`, `multiDiscPlaylist.ts`, `romNaming.ts`, `useBulkStorageInstaller.ts`)**: Updated `replaceExtensionWithChd` to strip only genuine disc/archive extensions instead of slicing at the last dot within 6 characters, hardened `stripFileExtension` and `sanitizeFat32Filename` against version dots inside brackets or bare numeric suffixes (`.6`, `.0]`, `.04]`), and ensured `.chd` extension normalization runs before FAT32 max-length sanitization.

## [1.50.0] - 2026-11-29

- Upgraded **Multi-Device Game Update Tracking** so updating one export device never hides pending updates still needed on other devices:
  - **Per-Device & Active-Fleet Detection (`deviceInstallUpdates.ts`, `db.ts`, `server.ts`)**: Added `classifyMultiDeviceUpdateState` and upgraded global update queries to evaluate every non-archived device's install record independently (instead of only checking the single most-recent install rollup), enriched device profiles with batched `outdatedCount` / `outdatedLocalReadyCount` totals, included `outdatedDeviceIds` / `outdatedDeviceNames` in `/api/items/outdated`, and broadcast live SSE refreshes when archiving or restoring devices.
  - **Contextual Sidebar, Catalog Badges, Game Details & Devices Drawer (`StorageDeviceSidebarDock.tsx`, `CatalogPanel.tsx`, `GameDetailDrawer.tsx`, `DevicesFleetDrawer.tsx`, `App.tsx`)**: Scoped the Sidebar drive bay update banner to the currently mounted device when connected (with active-fleet totals in standby), surfaced outdated device names directly on Catalog **Any Device** badges while scoping quick-upgrade buttons and replaced-filename lookups to the mounted device, added per-device `Update ready` / `Update on RGT` / `Up to date` indicators in Game Details, and added inline per-device update tallies plus one-click **View Updates** shortcuts in the Storage Devices drawer.

## [1.49.2] - 2026-11-29

- Fixed exported ROM filenames receiving unwanted `(2)` / `(3)` suffixes on multi-region or multi-archive releases (such as `SONICXA-v0.6-2025-sonicxa-u.7z`, `-e.7z`, `-j.7z`):
  - **Per-Archive Region Narrowing (`romNaming.ts`)**: When a catalog release lists multiple regions (e.g., `Europe, Japan, USA`) across separate per-region archives, each archive now narrows `{regionParen}` to its own detected region (`(USA)`, `(Europe)`, `(Japan)`) via parenthetical, bracketed, or trailing region codes (`-u`, `-e`, `-j`, `-usa`, `-eur`, `-jpn`, `-ntsc-u`, `-pal`, `-ntsc-j`).
  - **Whole-Word Disambiguation & Selected-Only Numeric Fallback (`romNaming.ts`, `archiveService.ts`, `useBulkStorageInstaller.ts`)**: Fixed Pass 2 stem disambiguation to match whole words instead of raw substrings (preventing single-letter variant codes like `-u`/`-e`/`-j` from being swallowed by title letters) and deferred `(2)` / `(3)` numeric fallback strictly to simultaneously selected colliding targets so installing a single archive never gets a numeric suffix from unselected siblings.

## [1.49.1] - 2026-11-29

- Fixed the device install progress bar using the original uncompressed disc size instead of the compressed `.chd` file size when writing converted games to a mounted device:
  - **Dynamic Compressed Transfer Totals (`useBulkStorageInstaller.ts`)**: Deferred row byte totals for `.chd`-eligible targets until `chdman` finishes and updated them with the actual compressed `.chd` byte count (`chdJob.outputBytes` / HTTP `Content-Length`), while excluding skipped targets from the denominator so write progress smoothly scales `0% → 100%` against the real `.chd` payload size.

## [1.49.0] - 2026-11-29

- Added **Advanced Compression Settings** to **Device Export → 03. Disc Images (.chd & .m3u)**:
  - **Compression Profiles, Hunk Size & CPU Thread Limit (`discExport.ts`, `chdService.ts`, `server.ts`, `configBackup.ts`)**: Added strictly validated `chdman` compression presets (**Balanced / Default**, **Fast Universal Zlib**, **Ultra-Fast Zstd**, **Maximum LZMA**, and **Uncompressed**), CD/DVD-aligned hunk size presets (`-hs`: Auto, Small, Standard, Large), and configurable CPU thread caps (`-np`: Auto up to 32 threads) persisted in `disc_export_config_json` and JSON config backups.
  - **Cache Key Isolation & Live CLI Preview (`chdService.ts`, `DiscExportSettingsSection.tsx`)**: Included compression profile and hunk size in the deterministic CHD LRU cache key (while preserving existing default cache hits and keeping thread count cache-neutral), exposed host CPU core counts in runtime capabilities, and added a collapsible **Advanced Compression Settings** panel with live `createcd` / `createdvd` command previews and one-click reset.

## [1.48.3] - 2026-11-29

- Fixed stale mounted export devices and mounting/switching to a new device without needing to manually eject first:
  - **Live Filesystem Handle Verification (`sdCardFs.ts`, `useBulkStorageInstaller.ts`, `DevicesFleetDrawer.tsx`)**: Added an O(1) directory accessibility probe (`verifyDirectoryHandleAccessible`) run during boot auto-reconnect, manual reconnect, root auto-configure scans, window focus/visibility return, and opening the Storage Devices drawer so physically unplugged or stale handles cleanly transition back to Standby instead of falsely appearing Mounted.
  - **Clean Device Switch & Registration Lifecycle (`useBulkStorageInstaller.ts`, `IdentifyDeviceModal.tsx`, `deviceProfiles.ts`)**: Detached previous live or stale device state with mount/fetch sequence guards before registering or linking a newly picked device, prevented stale `GET /api/devices` responses or aborted auto-configure scans from clobbering newly added devices, surfaced registration errors inside `IdentifyDeviceModal` instead of silently closing on failure, and prevented unmarked new cards at reused mount points or generic folder names (`ROMS`, `SDCARD`) from silently hijacking or defaulting to an existing device profile.

## [1.48.2] - 2026-11-29

- Fixed Catalog filter dropdown counts showing unfiltered global catalog totals instead of reflecting the currently selected filters:
  - **Context-Aware Disjunctive & Conjunctive Facets (`db.ts`, `types.ts`)**: Updated `Systems`, `Types`, `Genres`, `Regions`, `Languages`, `Sources`, `Status`, `Collections`, and `Pinned`/`Ignored` override counts to compute strictly from the active filter context (applying all other active filters in `Any (OR)` mode so you see exact counts for each choice within your current slice, and intersecting with currently selected values in `All (AND)` mode, with full `Matches Sync Rules` parity).
  - **Clean Zero-Match Filtering (`CatalogPanel.tsx`, `MultiSelectFilterDropdown.tsx`)**: Scoped dropdown options to values that exist in the current filtered slice while preserving any already-selected values with an explicit `0` count so they remain easy to inspect and uncheck.

## [1.48.1] - 2026-11-27

- Fixed multi-arch Docker image build failure when installing `mame-tools` (`chdman`) on `node:22-alpine`:
  - Included Alpine `edge/main` and `edge/community` repositories alongside `edge/testing` strictly for the `mame-tools` installation step (after installing stable base packages including `sdl2` and `libogg`) so `mame-tools`'s `so:libFLAC.so.14` (`libflac` 1.5.x) dependency resolves cleanly on both `linux/amd64` and `linux/arm64`.

## [1.48.0] - 2026-11-27

- Implemented **Optional `.chd` Disc Compression & Automatic Multi-Disc `.m3u` Playlists**:
  - **Multi-Arch `chdman` Runtime & Capabilities Probe (`Dockerfile`, `chdService.ts`, `archiveService.ts`, `orchestrator.ts`, `server.ts`)**: Bundled `mame-tools` (`chdman`) in the Alpine Docker image with a build-time executable verification check and exposed live runtime tool availability + cache stats via `GET /api/capabilities` and `status.capabilities` (gracefully disabling `.chd` conversion with a clear hint on runtimes without `chdman`).
  - **Server-Side Lossless `.chd` Pipeline & Bounded LRU Cache (`chdService.ts`, `server.ts`, `chdClient.ts`)**: Added `POST /api/items/:id/prepare-chd`, live SSE progress (`GET /api/chd-jobs/:jobId/events`), cancellation (`DELETE /api/chd-jobs/:jobId`), `.chd` streaming (`GET /api/items/:id/export-chd`), and `DELETE /api/chd-cache`. Runs `chdman createcd` / `createdvd` without a shell, strictly confines `.cue` and `.gdi` track references inside isolated temporary workspaces, supports optional bounded LRU disk caching (`0 GB` temp-only up to `50 GB`), and cleans up temporary files automatically on completion, error, or cancellation.
  - **Automatic Multi-Disc `.m3u` Playlists & Live Installer Integration (`multiDiscPlaylist.ts`, `useBulkStorageInstaller.ts`, `sdCardFs.ts`, `deviceInstallView.ts`, `BulkInstallDock.tsx`, `SdCardExportModal.tsx`, `CatalogPanel.tsx`)**: Automatically detects multi-disc sets (`(Disc 1)`, `(CD 2)`, `(Side A/B)`), sorts discs numerically, places discs in either `.multidisc/<Game>/` (Subfolder mode for OnionOS/ES-DE/MuOS) or alongside the playlist (Inline mode), writes UTF-8 POSIX `<Game>.m3u` playlists at the console root, tracks generated `.m3u` and `.multidisc/<Game>` paths for clean device uninstall, and surfaces live `Converting to .chd (42%)…` stage telemetry.
  - **Device Export Settings, SQLite `v34` & Config Backup (`DiscExportSettingsSection.tsx`, `DeviceExportPanel.tsx`, `migrations.ts`, `db.ts`, `configBackup.ts`)**: Added collapsible **03. Disc Images (.chd & .m3u)** configuration in **Device Export** (opt-in `.chd` toggle, eligible console selector, LRU cache limit + Clear Cache button, `.m3u` toggle, Subfolder/Inline layout cards with live path preview) persisted in SQLite `v34` (`disc_export_config_json`) and included in JSON Config Backup & Restore.

## [1.47.0] - 2026-11-26

- Implemented **Non-Destructive Local Disk Cleanup & Storage Guardrails**:
  - **Non-Destructive Local File Eviction (`POST /api/items/evict-files`, `db.ts`, `orchestrator.ts`)**: Added safe single-item and bulk local archive eviction that deletes mirrored ROM archives (plus `.part` / `.part.meta.json` sidecars) strictly within `DOWNLOAD_DIR`, prunes empty directories, and resets releases back to `available` while preserving Catalog metadata, cover art, favorites, collections, ratings, and device install history. Skips actively downloading items automatically and supports an optional **Also ignore in future Auto-Syncs** (`sync_override = 'ignore'`) checkbox.
  - **Game Details, Catalog Bulk Bar & Quick-Jump Helpers (`GameDetailDrawer.tsx`, `CatalogPanel.tsx`, `OverviewPanel.tsx`, `ServiceTelemetrySidebar.tsx`, `CatalogStatsPanel.tsx`, `App.tsx`)**: Added amber **Remove Local Files (Free <size>)** cleanly above crimson **Delete from Catalog & Disk** in Game Details, added bulk **Free Space (N · <size>)** with inline confirmation to the Catalog selection bar, and wired **Free Space →** quick-jumps from Monitor's Local Archive Footprint card, the Telemetry Sidebar, and Catalog Stats directly into Catalog filtered to `Downloaded` and sorted by `File Size (Largest)`.
  - **Configurable Disk Reserve & Pre-Queue / Runtime Guardrails (SQLite `v33`, `diskGuardrails.ts`, `rgtClient.ts`, `SystemSettingsPanel.tsx`, `SyncRulesPanel.tsx`, `configBackup.ts`)**: Added **Minimum Free Disk Space Reserve (GB)** (default `2 GB`, `0` = disabled, overridable via `SCRAPER_MIN_FREE_DISK_GB` and included in JSON config backups & live hot-reload). Surfaces inline amber headroom warnings in Catalog **Download Filtered**, Monitor **Sync Rule Readiness**, and **Sync Rules** whenever queued estimates exceed usable free disk space, and enforces runtime `statfsSync` checks before starting each download and before sparse file allocation—pausing transfers cleanly without crash-looping `queueAutoResume`.

## [1.46.0] - 2026-11-26

- Added **Sort: Most Voted** (`votes_desc`) backed by RetroGameTalk's live `orderby=meta__voted&order=desc` ranking:
  - **SQLite Schema `v32` & Single-Pass `meta__voted` Sync (`migrations.ts`, `rgtClient.ts`, `db.ts`, `orchestrator.ts`)**: Added indexed `voted_rank` column to `catalog_releases` (preserved across WP REST re-indexes) and switched **Sync Scores** to crawl RGT's `orderby=meta__voted&order=desc` stream, capturing Users Scores, RGT Total Downloads, and exact 1-based Most Voted rankings in a single pass with roughly half the HTTP requests. Also improved `rating_desc` / `rating_asc` tie-breaking to prefer better `voted_rank`.
  - **Catalog & Game Detail Drawer UI (`catalogSort.ts`, `CatalogPanel.tsx`, `GameDetailDrawer.tsx`)**: Added **Sort: Most Voted** to the Catalog Sort dropdown, highlighted the Table **Score** column as `Most Voted ↓` when active, surfaced inline `#rank` indicators on Table rows and Grid cards (plus rank tooltips), and appended `#<rank> Most Voted` to the **Users Score** row in the Game Detail Drawer.

## [1.45.0] - 2026-11-26

- Added full **RetroGameTalk Users Score** (out of 5.0 stars, down to the tenth) syncing, filtering, sorting, and display across the Catalog and Game Detail Drawer:
  - **SQLite Schema `v31` & Backend Sync (`migrations.ts`, `rgtClient.ts`, `db.ts`, `orchestrator.ts`, `server.ts`)**: Added `user_rating`, `user_rating_votes`, `rgt_downloads`, and `rating_synced_at` columns with indexing to `catalog_releases` (preserved automatically across WP REST re-indexes), live RGT rating extraction via authenticated archive pagination (`orderby=meta__rating&order=desc` with early stop on unrated pages and public `repo-db/v1/database` fallback), on-demand detail hydration rating fallback, and new `POST /api/catalog/sync-ratings` / `POST /api/catalog/sync-ratings/stop` endpoints with live `status.ratingsSync` telemetry.
  - **Catalog Filtering, Sorting & Display (`RatingFilterDropdown.tsx`, `CatalogPanel.tsx`, `GameDetailDrawer.tsx`)**: Added a **Score** filter popover with quick presets (`≥ 4.8★` down to `≥ 3.0★`, `Any Rated`, `Unrated Only`), a fine-grained `0.1`-step slider and `±0.1` stepper down to the tenth of a star, live facet counts, and 1-click **Sync Scores** controls; added `Sort: Users Score (Highest/Lowest)` (always keeping unrated games at the bottom), a sortable **Score** column in Table view, amber `★` ratings on Grid cards, and Users Score specs in the Game Detail Drawer.

## [1.44.5] - 2026-11-26

- Propagated detected ROM-type subfolder sorting prefixes and framing wrappers (such as `!`, `! `, `_`, `~`, `[...]`, `(...)`, `00 - `, and `z_`) to automatically created unseen category folders on mounted storage devices:
  - **Affix & Casing Inference (`storageAutoConfig.ts`, `deviceExportUi.ts`)**: When a device uses prefixed subfolders like `<console>/!hacks` and `<console>/!trans`, unseen categories created during installation now automatically inherit both the sorting affix and casing style (e.g., `<console>/!ports`, `<console>/!homebrew`, `<console>/!undubs`, `<console>/!prototypes`, `<console>/!unlicensed`) across existing and newly created consoles, while respecting strict-majority voting, internal parenthetical tags (like `Translations (EN)`), sequential numbering (`01 - Hacks`), and explicit manual overrides.
  - **Standalone System Guards & Live Preview (`storageFolderMappings.ts`, `DeviceExportPanel.tsx`)**: Hardened duplicate-folder guards so standalone `BIOS` and `PSX2PSP` targets never nest into `BIOS/!bios` or `PSX2PSP/!psx2psp`, and surfaced the inferred unseen-type pattern (e.g., `Unseen types → /!<type> (lowercase)`) in the **Device Export** live destination preview.

## [1.44.4] - 2026-11-26

- Overhauled `README.md` and repository documentation across `/docs/features/`, `/docs/specs/`, `/docs/deploy/`, and `/docs/troubleshooting/` to reflect RetroGameTalk Sync's evolution into a full **retro game content management system (CMS)** and **multi-handheld fleet manager** alongside its preservation mirror:
  - **Main `README.md` & Feature Guides (`/docs/features/`)**: Updated to the current **5-workspace architecture** (`Sync`, `Catalog`, `Sync Rules`, `Device Export`, `System Settings`) and documented **Favorites & Custom Collections / Handheld Loadouts**, per-game **Pin/Ignore** overrides, **Hardware-Pinned Multi-Device Fleet Management** (`.rgt-device.json`, IndexedDB reconnects, **Devices Fleet Drawer**, offline per-device catalog filtering), **Automatic Per-Mount Folder Auto-Configure**, **No-Intro + T-En Hybrid ROM Naming** with live 10-type preview matrix & multi-variant collision disambiguation, **Installed ROM Update Detection** & direct safe **Uninstall**, **In-Place Archive Explorer** & **Local Disk Tree**, **Authoritative WP REST Platform Discovery** (38+ live platforms), **Universal Live Mid-Run Hot-Reloading**, **Automatic Download Queue Recovery with Crash-Loop Backoff**, **Optional Self-Hosted App Lock (`APP_AUTH_PASSWORD`)**, **Secret-Free JSON Config Backup & Restore**, and the upgraded **CRT Display Studio** (7 palettes, 4 presets, phosphor-dissolve notices, dynamic favicon, and 7-track Web Audio VGM Sound Deck).
  - **Technical Specs, Deployment & Troubleshooting (`/docs/specs/`, `/docs/deploy/`, `/docs/troubleshooting/`)**: Updated architecture diagrams and specs through SQLite schema `v30`, native multi-arch `unrar` + `7zip` + `bsdtar` + `yazl` streaming, `APP_AUTH_*` environment variables & Kubernetes `Secret` keys, Helm `NOTES.txt` deployed version output, current `1.44.4` image/chart examples, and archive/auto-resume/HTTPS troubleshooting guidance.

## [1.44.3] - 2026-11-26

- Fixed missing console systems (including `amiga` and `sega-pico`) that were omitted from RetroGameTalk's homepage HTML navigation:
  - **Authoritative WordPress REST Platform Discovery (`systemCatalog.ts`, `rgtClient.ts`, `orchestrator.ts`)**: `filterLiveSystems` now merges all live game platform Custom Post Types from `/wp-json/wp/v2/types` (`has_archive: true` with game release taxonomies, excluding built-in WordPress types and utility CPTs like `emulator`, and canonicalizing aliases like `gb_roms` → `gameboy-roms`). Existing installations automatically refresh live platform registrations in the background on startup and before full catalog indexing so `amiga`, `sega-pico`, and any newly added RGT platforms appear immediately without wiping state.
  - **Platform Metadata & Storage Defaults (`systemCatalog.ts`, `storageFolderMappings.ts`, `storageAutoConfig.ts`, `db.ts`)**: Aligned SD card auto-configuration to RGT's live `amiga` slug, added `msdos` and `windows` display metadata & default storage folders, and added default ROM extensions for `amiga` (`.adf`) and `sega-pico` (`.md`).

## [1.44.2] - 2026-11-26

- Updated the Helm chart post-install/upgrade `NOTES.txt` output (`k8s/charts/retrogametalk-sync/templates/NOTES.txt`) to display the deployed version (`image.tag` or `Chart.AppVersion`), Helm chart version, and resolved container image reference.

## [1.44.1] - 2026-11-26

- Added a unified **CRT phosphor afterglow dissolve & zero-jump collapse** disappearance effect across all ephemeral confirmation messages and dismissible notices (`EphemeralNotice`, `EphemeralInlineNotice`, `EphemeralFloatingToast`, `useEphemeralPresence`, and `ConfigSaveBar`):
  - **CRT Phosphor Exit & Hover-Pausable Decay Bar**: Timed confirmation banners (Catalog queue notices, Sync Rules / System Settings / Device Export save bars, Monitor cutoff & queue notices, System backup notices, Device Fleet feedback, Game Detail uninstall strips, and floating toasts) now display a subtle bottom phosphor decay hairline that pauses on hover/focus, then softly phosphor-dissolve with a horizontal CRT beam pinch and smooth height/margin collapse instead of abruptly blinking out and snapping layout.
  - **Motion Accessibility**: Respects both the in-app **Living UI Motion = Off** setting (clean fade + smooth collapse without phosphor flare) and OS `prefers-reduced-motion: reduce`.

## [1.44.0] - 2026-11-25

- Added **automatic download queue recovery with persistent crash-loop backoff** so interrupted queues resume automatically after unexpected restarts (`SIGTERM`, `SIGINT`, `SIGKILL`, OOM kills, or upgrades) without requiring manual intervention:
  - **Automatic Startup Resume & Persistent Backoff (SQLite v30 `runtime_state`, `queueAutoResume.ts`, `orchestrator.ts`)**: Persists interruption causes and consecutive restart attempts across container restarts using an exponential backoff schedule (`5s → 15s → 45s → 2m → 5m`). Automatically resets the backoff counter once an auto-resumed run stabilizes for 3 minutes or completes cleanly, trips a safety circuit breaker after 5 consecutive rapid interruptions to prevent infinite reboot loops, and always respects explicit user **Stop** / **Pause** actions across restarts.
  - **Live Recovery Strip & Pause Control (`OverviewPanel.tsx`, `CatalogPanel.tsx`, `POST /api/queue/pause-auto-resume`)**: Upgraded the queue recovery strip in **Overview** and **Catalog** to show a live auto-resume countdown with interruption cause and backoff attempt telemetry, plus **Resume Now** (skip countdown), **Pause** (cancel auto-resume), and clear circuit-breaker recovery messaging if the loop guard trips.

## [1.43.1] - 2026-11-25

- Fixed destination filename collisions when installing multiple ROM variants from the same release (both across sibling archives and within multi-ROM archives) to a handheld/storage device:
  - **Smart Variant Disambiguation (`romNaming.ts`, `archiveService.ts`, `server.ts`, `useBulkStorageInstaller.ts`)**: Added multi-pass collision disambiguation that preserves clean base edition filenames while appending only the unique differentiator tags (such as `[Improved Controls v3.1]`, `(Disc 1)`/`(Disc 2)`, or variant folder/stem labels) to colliding siblings—respecting FAT32 rules, max filename length limits, and SD card upgrade stem matching so variants no longer collide or falsely register as already installed.
  - **Live Batch Duplicate Detection (`deviceInstallView.ts`, `SdCardExportModal.tsx`)**: Added batch-wide duplicate destination filename detection with an inline amber highlight and warning in the install modal whenever two selected files resolve to the same destination path (including manual renames).

## [1.43.0] - 2026-11-25

- Added **live mid-run Target Console reloading for the Catalog Indexer** so saving console changes in **Sync Rules** takes effect immediately without waiting for the current index run to finish:
  - **Dynamic Live Queue & Per-Console Cancellation (`orchestrator.ts`, `catalogIndexerPlan.ts`)**: Replaced the indexer's static startup target snapshot with a live queue backed by per-console abort signals (`AbortSignal.any`). During a **Target Consoles** (`filtered`) index, unchecked consoles are immediately cancelled (if actively paginating) or dropped from the queue, while newly checked consoles are spliced directly into the active run; during a **Full Site** (`full`) index, newly selected target consoles are immediately reprioritized to the front of the remaining queue without dropping other consoles.
  - **Live Save Feedback (`SyncRulesPanel.tsx`, `/api/config`)**: Added `liveIndexerReload` receipts and pre-save hints in **Sync Rules** (plus `[Live Indexer]` Activity Log entries) showing exactly which consoles were queued, dropped, cancelled, or reprioritized mid-run.

## [1.42.3] - 2026-11-25

- Updated the env-locked **Repository Password** field in **System Settings** to display standard obscured password dots instead of placeholder text, and upgraded the shared `EnvLockIndicator` across all environment-locked settings in **System Settings** and **Sync Rules** with an amber lock badge and an instant CRT hover/focus tooltip explaining why the field is read-only and how to change it.

## [1.42.2] - 2026-11-25

- Fixed the misleading password visibility ("eye") button in **System Settings → Repository Password**: the reveal toggle now only appears while actively typing a new password (never when `RGT_PASSWORD` is environment-locked or an encrypted password is already saved on the server), and added a clear server-only status note below env-locked password fields.

## [1.42.1] - 2026-11-25

- Offloaded `README.md` visual preview screenshots out of git history onto a dedicated GitHub Release asset bucket (`readme-assets`) to eliminate repository bloat on UI updates:
  - **Zero-Bloat Screenshot Publishing (`.github/workflows/update-screenshots.yml`)**: Replaced the `chore/update-readme-screenshots` branch/PR binary commit flow with atomic `gh release upload readme-assets ... --clobber` publishing to a rolling `--prerelease --latest=false` GitHub Release (keeping SemVer releases and `docker-publish.yml` untouched) plus an inline Actions Step Summary.
  - **Externalized `README.md` Previews & Ignore Rules**: Updated all 5 `README.md` preview images to render from `releases/download/readme-assets/*.webp`, removed tracked `docs/assets/screenshots/*.webp` binaries, and added `docs/assets/screenshots/` and `public/assets/aistudio/` to `.gitignore` (and `public/assets/aistudio` to `.dockerignore`).
  - **Git History Scrub Helper (`scripts/scrub-screenshot-history.sh`)**: Added a safe, `--dry-run`-by-default `git-filter-repo` mirror scrub script with live `readme-assets` pre-flight verification, local rollback bundle creation, before/after size reporting, stale `chore/update-readme-screenshots` branch cleanup, and optional `--include-aistudio-assets` support.

## [1.42.0] - 2026-11-25

- Reworked **Device Export → 02. ROM Filename Formatting** around modern **No-Intro + T-En** naming standards with an embedded all-type live preview matrix and cursor-aware pattern builder:
  - **Type-Aware Hybrid Naming Engine (`{statusParen}` + `{modBracket}`)**: Separated origin/development status tags in parentheses (`(Proto)`, `(Demo)`, `(Homebrew)`, `(Port)`, `(Unl)`, `(Rev A)`) from post-release fan modifications in square brackets (`[T-En v1.3]`, `[T-Es v2.0]`, `[Hack v1.42]`, `[Undub v1.1]`), added language-aware machine-translation tags (`[T-En MTL v1.0]`), and defaulted fresh installs to **No-Intro + T-En Hybrid** while keeping existing saved templates untouched and upgrading `buildUpgradeMatchStem` to match seamlessly across legacy and hybrid conventions.
  - **Live All-Type Preview Matrix & Real Catalog Sampling (`GET /api/device-export/naming-samples`)**: Added an always-visible 10-type preview table inside Step 02 with syntax-tinted filename segments, tabular character counts, explicit FAT32 sanitization/truncation badges, a **`Built-in Examples` / `Real Catalog Games`** toggle, and a **`Shuffle`** button to test real indexed titles from your library.
  - **Cursor-Aware Pattern Builder & Optional Per-Type Overrides (SQLite v29)**: Upgraded template editing with caret-position token insertion, live hover token value inspection, inline syntax validation (unknown tokens & unbalanced delimiters), quick max-length presets (`Unlimited`, `64`, `128`, `255`), and optional per-ROM-type template overrides persisted across global config, per-device profiles, and configuration backups.

## [1.41.0] - 2026-11-24

- Added full **interrupted & stopped download queue recovery** so queues halted by `SIGTERM` (e.g., pod upgrades/restarts) or manual **Stop** can always be resumed, re-queued, or cleared without getting stuck in `queued` state:
  - **One-Click Resume & Clear Queue (`POST /api/queue/resume`, `POST /api/queue/clear`)**: Added a **Paused Download Queue** recovery strip on both the **Sync** page and the **Catalog** toolbar whenever releases are left waiting with no active worker—offering **`Resume Queue (N)`**, **`View Queued`**, and 2-step **`Clear Queue`** controls.
  - **Restored `Download Filtered (n)` & Single-Item Resume**: Updated catalog queries (`/api/items`, `/api/items/ids`, and `queueCatalogDownloads`) plus Catalog selection summaries, row/card buttons, and the **Game Detail Drawer** to treat paused `queued` releases as queueable/resumable whenever no download queue worker is actively running.
  - **Clean Restart Preservation**: Updated abort teardown and SQLite startup recovery (`initDb`) so in-flight files interrupted during a download queue run return cleanly to `queued` rather than turning into spurious `failed` entries or disappearing from the resumable queue.

## [1.40.0] - 2026-11-24

- Redesigned **Catalog → Local Disk Tree** into a modern, self-contained CRT file explorer and fixed the empty-viewport scroll bug when drilling into deeply scrolled subdirectories:
  - **Viewport-Bounded Explorer & Smart Scroll Memory**: Bounded the directory listing inside its own scrollable explorer pane with sticky column headers, automatically resetting scroll to the top (and clearing stale folder filters) whenever you enter a subdirectory or inspect an archive, bringing the explorer into view if the outer page was scrolled down, and restoring your exact parent scroll offset when navigating back up.
  - **Unified Path Bar, Sorting & Contextual Summary**: Consolidated Up navigation, interactive path breadcrumbs, one-click path copy, folder filtering, column/dropdown sorting (`Name A–Z`, `Name Z–A`, `Largest First`, `Recently Modified`), a quick `..` parent folder row, and an inline contextual selection bar into one clean explorer frame—while simplifying the outer Catalog toolbar.
  - **Direct Local File Downloads & Safe Row Deletion**: Added `GET /api/fs/download` for streaming validated files directly from local disk alongside domain-aware ROM/disc/archive/patch icons, unboxed file type metadata, and inline 2-step delete confirmation to prevent accidental folder deletions.

## [1.39.2] - 2026-11-24

- Fixed the **Game Detail Drawer** when opened from the **Sync** page (and its **Failed Queue** drawer) so mounted-device **`Install to <Device>`**, **`Upgrade on <Device>`**, **`Reinstall`**, and **`Uninstall`** actions appear automatically as soon as a release finishes downloading to local storage:
  - **Connected Storage Device Installer to Sync View**: Passed the app-wide storage device installer into `OverviewPanel` and `FailedQueueDrawer` so their `GameDetailDrawer` instances receive the mounted device profile, live install/queue state, and direct install/upgrade/export/uninstall callbacks—matching **Catalog**.
  - **Immediate Post-Transfer Refresh**: Re-fetched the open release record the moment its active download transfer finishes (in addition to SSE catalog revision updates) and subscribed to synchronous device install updates so the footer transitions straight into **`Install to <Device>`** / **`Reinstall`** without closing and reopening the drawer.

## [1.39.1] - 2026-11-24

- Updated the **Release & Publish Container Image** GitHub Actions workflow (`docker-publish.yml`) to skip running on non-code commits and PRs—including merges from **`chore/update-readme-screenshots`**, documentation/Markdown edits (`docs/**`, `**/*.md`), screenshot capture tooling (`scripts/capture-screenshots/**`, `update-screenshots.yml`), and repo metadata files (`LICENSE*`, `.gitignore`, `.env.example`, GitHub templates).

## [1.39.0] - 2026-11-24

- Redesigned the **Catalog** toolbar and filter controls for a cleaner, calmer, and more approachable browsing experience, and added a **`Sort: Recently Installed`** ordering option:
  - **Streamlined 3-Row Controls & Progressive Disclosure**: Kept **Search**, **Systems**, **Types**, a collapsible **More Filters** drawer (`Genres`, `Regions`, `Languages`, `Sources`, `Status`, `Pinned`/`Ignored`), and **Sort** on one balanced row—eliminating the orphaned Sort row and reducing toolbar clutter.
  - **Unified Quick-Filter Tracks & Grouped Active Filters**: Consolidated download toggles (**Downloaded / Not Downloaded**) and device scope + install toggles (**Device Selector · Installed / Not Installed / Updates**) into cohesive segmented tracks, collapsed multi-select active filter walls into 1-click grouped summary chips (e.g., `Systems: 15 selected` with click-to-edit and full tooltip), and quieted the bottom catalog index footer so **Download Filtered** stands out as the primary action.
  - **Recently Installed Sort (`installed_desc`)**: Added **`Sort: Recently Installed`** to the Catalog sort selector with device-aware SQL ordering—sorting by the selected storage device's install timestamp when scoped to a specific device, or latest install across devices when viewing **Any Device**.

## [1.38.9] - 2026-11-24

- Hardened **Catalog Indexing & Discovery** so interrupted, partial, or depleted console indexes can no longer get stuck as **"Fresh"** in delta-only mode and silently miss releases:
  - **WP REST Pagination Completeness & Retries**: Added HTTP `408` timeout retries, per-page non-JSON retry backoff, `X-WP-Total` tracking, and explicit `completed` / `pagesFetched` verification in `listConsoleReleasesViaWpRest` so mid-crawl pagination failures never silently masquerade as finished full scans.
  - **Poisoned Cursor Prevention & Automatic Self-Healing Backfill**: Stopped `startCatalogIndex`, Full Sync Phase 1, and Incremental Sync from marking incomplete or unsupported scans as `fullyIndexed: true`, invalidated affected console cursors whenever catalog rows are deleted, and updated index planning & freshness checks to automatically detect depleted, zero-post, or partial-page consoles and upgrade them from delta mode back to a full backfill.
  - **Non-Destructive Taxonomy Preservation & Catalog Full Re-index Action**: Preserved existing WordPress taxonomies (such as `English Patched` → `English Translation`) whenever subsequent HTML-only or disk-reconciliation metadata upserts supply empty taxonomy arrays, and added a direct **`Full Re-index`** action right next to **`Update Target Consoles`** in the Catalog banner.

## [1.38.8] - 2026-11-24

- Fixed **Device Export → Mounted Device** so manually overridden console folders are no longer reported under **`unrecognized folders ignored`**, and added built-in recognition for standard OnionOS / Miyoo Mini spelled-out ROM folders:
  - **Manual Override Filtering**: Excluded any folders mapped via global or per-device manual console overrides (matching case-insensitively and across direct vs. `Roms/`-prefixed mounts) from the `unrecognized folders ignored` count and list.
  - **OnionOS / Miyoo Mini Aliases**: Added automatic folder detection for `FIFTYTWOHUNDRED` (Atari 5200), `SEGASGONE` (Sega SG-1000), `SEVENTYEIGHTHUNDRED` (Atari 7800), `THIRTYTWOX` (Sega 32X), and `TWENTYSIXHUNDRED` (Atari 2600).

## [1.38.7] - 2026-11-24

- Surfaced clear **stale index (`>12h`)** indicators directly on and beside all catalog index update controls across **Sync**, **Catalog**, and **Sync Rules**:
  - **Unmasked Catalog Freshness Banner**: Fixed the Catalog indexer banner so stale/unindexed target consoles (e.g., `17/17 target consoles stale (>12h)`) are always shown alongside remaining non-target consoles instead of being hidden whenever unindexed consoles exist outside the active filter.
  - **Amber Stale Attention on Index Buttons & Direct Sync Tab Action**: Highlighted **`Update Target Consoles`** / **`Index Target Consoles`** in amber with inline counts (e.g., `Update Target Consoles (17 stale)`) in both **Catalog** and **Sync Rules**, added a direct **`Update Index (17 stale)`** / **`Pause`** control right next to the Sync tab's `Index X/Y fresh · Z stale (>12h)` readout, and added explanatory tooltips detailing the 12-hour Fresh vs. Stale threshold and oldest target check timestamp.

## [1.38.6] - 2026-11-24

- Added a custom SVG browser tab favicon based on the sculpted 16-bit ROM cartridge banner emblem:
  - **Crisp Tab-Optimized Cartridge Icon (`/favicon.svg`)**: Features the chamfered cartridge shell, side/top grip ribs, glowing inner CRT bezel with bold centered `>>>` sync chevrons tuned for 16×16 and 32×32 readability, lit 7-pin PCB edge bus, and dual-ring power LED.
  - **Live CRT Palette & Dry-Run Sync**: Dynamically tints the browser tab cartridge icon and browser `theme-color` to match the user's active CRT phosphor palette (Green, Amber, Cyan, Game Boy, Synthwave, Virtual Boy, Trinitron) as well as Dry Run mode.

## [1.38.5] - 2026-11-24

- Fixed **Uninstall from `<Device>`** reliability so ROM files on mounted storage devices are consistently located and physically deleted instead of silently skipped while clearing catalog badges:
  - **Multi-Subfolder, Mount-Depth & Case-Insensitive Resolution**: Added automatic fallback when recorded paths are missing (legacy installs or shifted mount roots such as card root vs. `Roms/`), discovering real console folders and sibling type subfolders (e.g., `/SFC`, `/SFC/trans`, `/SFC/hacks`) with case-insensitive directory/file lookup and per-batch folder scan caching (scanning each folder once instead of per game).
  - **FAT32 & Archive-to-ROM Matching**: Upgraded fallback ROM matching to handle FAT32-sanitized punctuation (e.g., `:` → ` - `), archive-vs-extracted extensions (`.zip` vs. `.sfc`), role-tag differences (`[T-En v1.x]`), and unambiguous title matches for legacy installs.
  - **Pre-Flight Write Permission Check & Bulk Silent-Wipe Guard**: Verifies/requests `readwrite` folder permission before deleting, refuses to silently wipe bulk catalog install records if zero files were found on disk (reporting the exact folders checked instead), and explicitly surfaces deleted-file vs. missing-on-disk counts in uninstall notices.

## [1.38.4] - 2026-11-24

- Fixed the **Cancel** button during bulk **Uninstall from `<Device>`** so long-running uninstalls can be stopped cleanly mid-run:
  - **Responsive Mid-Run Cancellation**: Replaced the disabled `Cancel` button during active uninstalls with a live **`Cancel Uninstall`** button wired to an `AbortController` (`cancelUninstall()`), periodically yielding to the browser event loop so clicks register immediately even during large 800+ game batches.
  - **Accurate Partial-Run Sync**: Stops immediately before deleting any further games, flushes catalog install removals strictly for the games already removed from the SD card prior to cancellation, preserves all remaining games untouched on disk and in the Catalog, and reports the exact canceled summary (e.g., `Uninstall canceled after removing 104 of 899 games...`).

## [1.38.3] - 2026-11-23

- Fixed bulk **Uninstall from `<Device>`** in the Catalog so cross-page selections count and remove **all** selected games installed on the mounted storage device instead of only the currently visible page:
  - **Cross-Page Mounted Install Tracking**: Extended `/api/items/ids` with an optional `mountedDeviceId` parameter (`installedOnMountedIds`) and added `POST /api/devices/:id/installs/lookup` so the Catalog bulk action bar accurately counts and resolves uninstall paths across all pages (and even across manually picked multi-filter selections).
  - **Scalable Large-Batch Uninstalls**: Chunked SQLite `IN (...)` batch queries and `DELETE /api/devices/:id/installs` updates (400 IDs per batch) so uninstalling 1,000+ games never exceeds SQLite variable limits, batched SD folder scan cache updates into a single state update, added live `Removing X / Y...` progress feedback, and cleared uninstalled games from the active selection on completion.

## [1.38.2] - 2026-11-23

- Eliminated the misleading **`Extracting ROM...`** status flash and unnecessary I/O when installing or reviewing games that are already present on the mounted storage device:
  - **Check Before Creating Folders or Extracting**: Reordered device write checks so `scanTargetFolder()` and exact-file duplicate detection run before creating destination subdirectories or entering the `extracting` stage; `Extracting ROM...` now appears only when an archive extraction and transfer is actually triggered (with truthful `Checking device...` shown only when an uncached folder is scanned).
  - **Fast Batched Skips**: Already-installed games skip immediately without per-row `Finalizing on device...` stalls or redundant post-run folder rescans when no files were written.

## [1.38.1] - 2026-11-23

- Improved default device name detection in the **Identify Storage Device** modal so newly mounted cards no longer pre-fill generic folder names like `Roms`, `SDCARD`, or `E:`:
  - **On-Card Label & Firmware Probing**: Added a fast root-level probe before opening the Identify modal that reads explicit labels when present (`autorun.inf` `label=`, muOS `MUOS/info/config/device.txt` hardware models, and custom Batocera/KNULLI/Recalbox `system.hostname`) and detects handheld/FPGA/flashcart signatures (OnionOS/Miyoo Mini, GarlicOS, Analogue Pocket, MiSTer FPGA, EverDrive/FXPAK, MinUI, ES-DE/EmuDeck) to pre-fill both the device name and matching form-factor icon.
  - **Clean Generic-Folder Handling**: Preserves real OS volume labels when the card root is selected (e.g., `/Volumes/MIYOO_MINI` → `MIYOO_MINI`), leaves the auto-focused **Device Name** input cleanly blank (with a 1-click `Use "<folder>"` shortcut and clear browser sandbox tip) when only a generic subfolder name is exposed, and stabilizes form state so background profile refreshes never reset typed input.

## [1.38.0] - 2026-11-23

- Added **Hardware-Pinned Storage Device Identity & 10+ Device Fleet Management** so multi-handheld and multi-SD-card libraries stay uniquely identified and effortless to organize:
  - **Auto-Stamped Card Identity (`.rgt-device.json` + `isSameEntry()`)**: Automatically stamps a compact hidden `.rgt-device.json` UUID marker (`dev_<uuid>`) at the root of mounted storage cards (with strict 4 KB validation, ROM scanner/uninstall protection, and non-blocking read-only fallback) paired with Chromium `FileSystemHandle.isSameEntry()` handle matching—uniquely identifying cards even when multiple devices share identical folder names (`Roms`, `SDCARD`) or move across machines.
  - **Identify / Link Storage Device Modal**: Mounting an unrecognized or unmarked storage root opens a 1-step prompt to either **Create New Device** (name, hardware form-factor icon, CRT color badge, optional pin) or **Link Existing Profile** (seamlessly migrating legacy `1.37.0` profiles or replacement SD cards while preserving install history and stamping the new card).
  - **Compact Sidebar Drive Bay & Searchable Devices Fleet Drawer**: Keeps the left sidebar Drive Bay compact at any fleet size (active device or smartest single reconnect shortcut + **Devices** drawer trigger) while introducing a slide-over **Devices Fleet Drawer** with live search, **Active / Pinned / Archived** tabs, inline editing (name, 7 hardware form-factor icons, 6 CRT-harmonized color badges), **Stamp Card ID** repair, one-click **Reconnect**, **Browse Installed** offline jump, **Pin / Unpin**, **Archive / Restore**, and inline **Delete** confirmation (SQLite migration v28).
  - **Offline Saved-Device Catalog Filtering**: Upgraded the Catalog device scope switcher into a searchable dropdown grouped by **Any Device**, **Mounted Now**, **Pinned**, **Saved Devices**, and collapsible **Archived**—enabling offline inspection of **Installed**, **Not Installed**, and **Updates** for any saved device even when its SD card is unplugged, plus color-coded device icons in **Release Details** and **Device Export**.

## [1.37.0] - 2026-11-23

- Added **Multi-Device Profiles, Persistent Reconnect Mounts & Device Uninstall** for managing multiple handhelds, SD cards, and FPGA devices independently:
  - **Per-Device Install History & Profiles (SQLite v27)**: Migrated install tracking into `storage_device_profiles` and `catalog_release_device_installs` (with automatic backfill of existing installed games and backward-compatible rollup columns) so installing a game on one device never overwrites install records on another. Added `/api/devices` CRUD endpoints, friendly device renaming, and optional per-device folder-mapping and ROM-naming overrides in **Device Export**.
  - **Persistent Handle Reconnect (IndexedDB)**: Mounted Chromium `FileSystemDirectoryHandle` references are saved locally in IndexedDB (`rgt_device_handles_v1`). On page load, previously authorized devices reconnect automatically when permission is still granted, or present a 1-click **Reconnect `<Device>`** button (plus quick-switch between remembered devices) in the Sidebar Drive Bay.
  - **Per-Device Catalog Filtering & Badges**: Added an inline **`<Device>` / Any Device** scope switcher next to the Catalog **Installed / Not Installed / Updates** filters, updated `/api/items`, `/api/items/ids`, and `/api/items/outdated` with `deviceId` scoping, and upgraded Catalog cards/rows and the **Release Details** drawer to display multi-device install badges (`Installed · Miyoo Mini +1`) and full per-device install lists.
  - **Safe Direct Uninstall from Mounted Device**: Added **Uninstall from `<Device>`** in the **Release Details** `More` menu and Catalog bulk selection bar with explicit inline confirmation, path-confined removal strictly inside the mounted external storage handle (removing only recorded ROM paths or legacy stem fallbacks without ever touching the local RGT Sync mirror), and immediate install-record cleanup.

## [1.36.0] - 2026-11-23

- Added **Live Install Queueing** for 1-click device installs so you no longer have to wait for the current game to finish before queueing more:
  - **Keep Clicking Install / Update / Reinstall While Transferring**: Clicking **Install**, **Update**, or **Reinstall** on additional games in the Catalog grid, Catalog list, Release Details drawer, Collections banner, Bulk Selection bar, or Updates bar while an install is actively running immediately appends them to the live install queue and shows their status as **Queued** until their turn starts.
  - **Automatic Deduplication & Per-Item Options**: Repeated clicks on an already-queued or actively installing game open the install queue details instead of creating duplicates, while newly queued upgrades preserve per-item overwrite/replacement rules and completed items persist immediately to **Reinstall** as the queue continues draining.

## [1.35.4] - 2026-11-23

- Made archive inspection directly accessible in the **Release Details** drawer without opening the `... More` menu:
  - **Clickable Archive Filenames & Inline Inspect Toggle**: Mirrored browsable archives (`.zip`, `.7z`, `.rar`, `.tar`) under **Included Downloads** now feature a clickable filename with folder icon + phosphor hover cue and a compact inline **Inspect** / **Hide Contents** toggle button on every row—allowing one-click inspection of both primary and secondary archives on multi-file releases, with active row highlighting while open.

## [1.35.3] - 2026-11-23

- Fixed Sega Genesis / Mega Drive `.md` ROMs failing with **"No playable ROM found"** during installs and **"Failed - Network error"** on direct archive entry downloads:
  - **Disambiguated `.md` ROMs vs. Markdown Docs**: Removed `.md` from the unconditional clutter list and added `isMarkdownDocEntry()` / `isClutterEntry()` so `.md` Sega Genesis / Mega Drive ROMs are detected as playable ROMs (and classified as `ROM` without bogus text preview in Archive Explorer) while actual Markdown documentation files (`README.md`, `CHANGELOG.md`, `Docs/*.md`, and small `.md` docs on non-Genesis systems) are still stripped as docs.
  - **Hardened Archive Entry Extraction & HTTP Streaming**: Wrapped extractor subprocesses (`7z`, `unzip`, `unrar`, `bsdtar`) in a `PassThrough` stream that waits for both stdout EOF and exit status before closing (preventing fast extractor failures from sending premature `200 OK` responses with `Content-Length` mismatches), passed `-sccUTF-8 -spd -i!<entry> --` to 7-Zip, escaped glob metacharacters (`[`, `]`, `*`, `?`) for `unzip`/`bsdtar`, fixed the `unzip -l` fallback parser, enforced `C.UTF-8` locale in extractor subprocesses and the Alpine `Dockerfile` runner stage, and deferred HTTP download headers until the first extracted byte arrives so failures return a clean HTTP 500 JSON error instead of Chrome's `"Failed - Network error"`.
  - **Expanded `ARCHIVE` & `HTTP` Debug Diagnostics**: Added detailed `DEBUG` log output whenever archive inspection finds zero playable targets (listing entry count, ignored count, and sample filenames/sizes) as well as across archive entry download routes and extraction stream lifecycle events.

## [1.35.2] - 2026-11-23

- Fixed a brief race window where a Catalog item's **Install** button flashed back to **Install** (and could be clicked again to start a duplicate transfer) after an install finished before switching to **Reinstall**:
  - **Atomic Finalizing → Reinstall Transition**: Kept the active device transfer in the **Finalizing** state while persisting `installed_at` to the server and synchronously patching visible Catalog rows, the open Game Details drawer, and cached snapshot state via `subscribeItemsInstalled` before marking the install job `completed`.
  - **Consistent Mid-Batch State**: Added `isItemInstalledOnMountedDevice()` so completed items in multi-game installs also stay labeled **Reinstall** while subsequent games in the same batch are still transferring, without sticking if an item is later unmarked as not installed.

## [1.35.1] - 2026-11-22

- Fixed false-positive **Update on RGT** alerts and infinite re-queue loops in **Installed ROM Updates**:
  - **Filter Out WordPress Metadata-Only Edits**: Cross-checked each release's WordPress `downloadHints` filenames against locally mirrored files in `catalog_release_files` (with normalized URI/sanitized-character matching) so metadata-only WordPress `modified_gmt` edits (tags, descriptions, screenshots) no longer trigger bogus `Update on RGT` counts when every ROM archive is already mirrored locally.
  - **SQLite Schema v26 (`remote_checked_at`)**: Added `remote_checked_at` on `catalog_releases` (`installed_remote_update_verification` migration) and persisted verified live release checks (plus authoritative discovered `downloadHints`) after Download Queue / Sync verification completes with 0 failures—clearing stale remote alerts immediately without bumping `downloaded_at` (so unchanged files never falsely flip to `Update ready`).
  - **Unified Update Classification Parity**: Routed Sidebar totals, Catalog `Updates (N)` facet counts, `installed=outdated` filtering, `GET /api/items/outdated`, and remote-update queue checks through the shared `classifyInstalledUpdateState()` / `hasActionableRemoteUpdate()` logic so all views stay 100% in sync.

## [1.35.0] - 2026-11-22

- Added **Favorites, Custom Collections & Per-Game Sync Rule Overrides** for personal library curation and handheld loadouts:
  - **SQLite Schema v25 & Curation API**: Added `user_collections` (case-insensitive unique names), `user_collection_items` (many-to-many with `ON DELETE CASCADE`), and `is_favorite` / `sync_override` columns on `catalog_releases`, backed by validated REST endpoints (`/api/collections`, `/api/collections/:id`, `/api/collections/:id/items`, `/api/items/favorite`, `/api/items/sync-override`) plus `favoriteOnly`, `collectionId`, and `syncOverride` filtering across `/api/items`, `/api/items/ids`, and `/api/items/download`.
  - **One-Click Favorites & Custom Collections / Handheld Loadouts**: Added instant Star toggles on Catalog grid cards, list rows, and the Game Details header; a **Favorites (`N`)** toolbar toggle and compact **Collection** dropdown (`All Collections`, `Favorites`, custom collections with live counts, `+ New Collection…`); a contextual **Collection Active Banner** with 1-click **Queue Missing (`N`)**, **Install to `<Device>` (`N`)**, inline **Rename**, and **Delete**; a unified `+ Collection` bulk curation popover; and removable collection chips + picker inside the Game Details drawer.
  - **Per-Game Sync Rule Overrides (`Pin` / `Ignore`)**: Added `pin` (always mirror regardless of global console or release-type filters) and `ignore` (skip during automatic Full/Incremental Sync without blocking manual downloads) overrides editable in the Game Details `More` menu and Catalog bulk popover, with consistent parity across `doesCatalogReleaseMatchSyncRules`, Full Sync, Incremental Sync, Sync Preflight, and Catalog `Matches Sync Rules`.

## [1.34.0] - 2026-11-22

- Added **Installed ROM Update Detection & One-Click Device Upgrades** so actively updated RetroGameTalk hacks and fan translations stay current on mounted handhelds and storage devices:
  - **Version Drift Detection & SQLite Schema v24**: Added `installed_file_id` and `installed_filename` tracking on `catalog_releases` (`installed_rom_version_tracking` migration) plus a shared update classifier with a 60-second grace window that distinguishes **Update ready** (newer mirrored file already on disk) from **Update on RGT** (newer upstream release needing re-download first).
  - **Outdated API & Filterable Catalog View**: Added `GET /api/items/outdated`, `installed=outdated` filtering across `/api/items` and `/api/items/ids`, live `outdated` facet counts, and global `outdatedInstalledItems` / `outdatedLocalReadyItems` status totals; allowed queueing remote-newer updates on already-downloaded releases.
  - **One-Click Upgrade UX Across Catalog, Sidebar Drive Bay & Game Details**: Added a contextual **Updates (`N`)** toggle and batch **Update on `<Device>` (`N`)** / **Download Updates (`M`)** strip in the Catalog, amber **Update ready** / **Update on RGT** cues and promoted **Update** / **Download Update** buttons on cards, rows, and the Game Details drawer, and an inline **Update All** shortcut in the Sidebar Storage Drive Bay. Upgrade runs automatically overwrite exact matches and remove superseded older-version ROMs on the mounted device after each new file finishes streaming cleanly.

## [1.33.0] - 2026-11-22

- Hardened credential handling, added optional environment-driven self-hosted UI/API authentication, and introduced secret-free JSON configuration **Backup & Restore**:
  - **Zero Plaintext Secrets in `/api/config`**: Masked the stored RetroGameTalk password out of `GET /api/config` and `PUT /api/config` responses (`password: ""` with `hasPassword: true`), preserved existing server-side passwords when `password` is omitted or blank, added an explicit `clearPassword: true` action, and updated **System Settings** with a blank replacement input and inline **Clear** toggle.
  - **Optional Self-Hosted App Lock (`APP_AUTH_PASSWORD`)**: Added zero-dependency `scrypt` + constant-time credential verification, HMAC-SHA256 signed `HttpOnly` session cookies, same-origin CSRF checks on state-changing requests, IP sliding-window brute-force rate limiting on `/api/app-auth/login`, a CRT-themed unlock screen (`AppAuthGate`), and a sidebar **Sign Out** button when enabled (with zero friction when `APP_AUTH_PASSWORD` is unset). Documented across `.env.example`, `docker-compose.yml`, and the Helm chart (`values.yaml` & `secret.yaml`).
  - **Configuration Backup & Restore (Secret-Free JSON)**: Added `GET /api/backup/export`, `POST /api/backup/import`, and a **Configuration Backup & Restore** card in **System Settings** to download and restore Mirror URLs, Sync Rules, schedule, pacing, ROM naming, and console folder mappings with strict schema validation, inline diff previews, automatic skipping of env-locked fields, and guaranteed exclusion of all credentials and host-specific disk paths.

## [1.32.2] - 2026-11-22

- Fixed `.rar` archive inspection and extraction failing in Alpine Docker containers with `Cannot open the file as archive` (Alpine's `7zip` package strips proprietary RAR codecs):
  - **Multi-Arch Native `unrar` + `libarchive-tools` in Container Image**: Bundled the multi-arch Alpine `unrar` binary (from `ghcr.io/linuxserver/unrar`) alongside `libarchive-tools` (`bsdtar`) in the `Dockerfile` so RAR4, RAR5, and solid `.rar` archives inspect and stream natively on both `linux/amd64` and `linux/arm64`.
  - **Multi-Backend RAR Inspection & Streaming**: Updated the archive service to prefer native `unrar` (`unrar lt` / `unrar p -inul`) for `.rar` files, probe whether `7z`/`7zz` actually has RAR codec support before invoking it, and fall back to `bsdtar` when `unrar` is unavailable.
  - **Magic-Byte Archive Diagnostics**: Added header sniffing (`RAR4`, `RAR5`, `ZIP`, `7z`, HTML/error pages, and empty 0-byte files) so corrupted or HTML error downloads report an actionable re-download message instead of a generic archive error.

## [1.32.1] - 2026-11-22

- Renamed **Index All Remaining Consoles** to **Index Remaining Consoles** across both the **Catalog** and **Sync Rules** pages for concise, consistent labeling.
- Added the **Update Target Consoles** (or **Index Target Consoles** when unindexed targets remain) fast-delta button alongside **Index Remaining Consoles** in the **Catalog** page's indexer strip so target console metadata can be refreshed directly from the Catalog.

## [1.32.0] - 2026-11-22

- Made **Index / Update Target Consoles** perform fast **delta updates** by default for consoles that have already been indexed instead of re-fetching every WordPress REST page from page 1 to N:
  - **Incremental `modified_after` Cursor Scanning**: For already-indexed consoles, the background indexer now queries RetroGameTalk using each console's `lastIndexedAt` cursor (with a 2-minute safety overlap window for clock skew) so only newly published or recently edited releases are fetched and upserted, while preserving existing catalog totals (`totalWpPosts`, `totalPages`, `pagesIndexed`) and advancing the cursor to the scan start timestamp.
  - **Smart Mixed Runs**: When a mix of unindexed and already-indexed target consoles is selected, unindexed consoles run a full initial index, stale consoles run a fast delta check, and already-fresh consoles are skipped; when all target consoles are already indexed, clicking **Update Target Consoles** runs a fast delta check across all of them (stale first, then fresh).
  - **Explicit Full Re-index Escape Hatch**: Added a subtle **Full Re-index** button on the **Sync Rules** page (and `forceFull: true` support on `POST /api/catalog/index`) for forcing a complete page-1-to-N metadata rebuild when needed.
  - **Delta-Aware Progress & Copy**: Updated the **Sync Rules** and **Catalog** indexer status displays to distinguish delta checks (**Update Target Consoles**, `Checking updates X/Y · console · N updated`) from initial/full indexing (**Index Target Consoles**, `Indexing X/Y · console · Page P/T · N cataloged`) with descriptive tooltips.

## [1.31.1] - 2026-11-22

- Unified all one-click storage device install actions across **Catalog** items (Grid cards and List rows), **Catalog** multi-select bulk bar, **Game Details** drawer, and the **Install to Device** window so they share identical behavior (auto-installing the latest primary playable ROM), consistent `HardDrive` iconography, unified naming (`Install` / `Reinstall`, `Install to <Device>` / `Install to Device`, `Install to <Device> (N)`), and matching tooltips:
  - Replaced the legacy **Express Install** caption and `FolderInput` icon in the multi-select bar with **Install to `<Device>` (N)** (`HardDrive`) and switched **Install Options (N)** to the `SlidersHorizontal` icon matching **Game Details > More > Install Options…**.
  - Unified the unmounted **Install to Device** button in **Game Details** to execute the exact same one-click mount-and-install flow as Catalog items while keeping **More > Install Options…** consistently accessible regardless of mount state.
  - Aligned the **Install to `<Device>`** window's primary CTA (`HardDrive` + **Install to `<Device>`** / **Mount Device & Install**), subtitle copy, and device action strip.
- Unified storage device **Mount Device**, **Switch Device**, and **Rescan** controls across the **Sidebar** dock, **Device Export** settings panel, and **Install to Device** window with consistent labels, icons (`FolderPlus`, `FolderSync`, `RefreshCw`), and descriptive tooltips.

## [1.31.0] - 2026-11-22

- Added direct one-click **Install** / **Reinstall** buttons to **Catalog** items (both Box-Art Grid cards and List rows) so downloaded games can be installed directly to a mounted storage device without opening the Game Details drawer.
- Added immediate, live byte-level storage device installation progress across the **Game Details** drawer, **Catalog** items, **Bulk Install Dock**, and **Install to Device** modal:
  - **Instant Progress Strip in Game Details**: Clicking **Install to `<Device>`** immediately reveals a live progress strip anchored above the sticky footer showing stage (`Inspecting archive…`, `Extracting ROM…`, `Installing to <Device>`, `Finalizing on <Device>…`), destination path, live bytes written / total, transfer speed (`MB/s`), percent bar, inline **Cancel**, and a dismissible completion/error summary.
  - **Live Byte Streaming Telemetry**: Instrumented File System Access API transfers with throttled byte progress and transfer rate reporting so large ROMs (hundreds of MB to multi-GB) smoothly advance from 0% to 100% across all install surfaces.

## [1.30.4] - 2026-11-22

- Added concise tooltips to **Catalog** view and indexer action buttons (**Refresh**, **Rescan**, **Pause Indexing**, and **Index All Remaining Consoles**) so it is clear at a glance whether an action queries local SQLite, rescans local disk, or fetches remote metadata from RetroGameTalk.

## [1.30.3] - 2026-11-22

- Fixed live mid-run Sync Rule reloads and made newly added consoles appear in the **Catalog** immediately:
  - **Immediate Mid-Run Queue Reload**: Fixed a bug where the worker pool's concurrency subscription could consume a mid-run `syncRulesRevision` change before Phase 2 workers checked for it, causing Full Sync to finish the old queue before indexing newly added consoles. Monotonic rule-version tracking now ensures Full Sync and Incremental Sync immediately break out after the in-flight transfer(s) and jump straight into indexing newly added consoles (and re-evaluating widened release types).
  - **Page-by-Page Catalog Streaming in Full Sync Phase 1**: Streamed WordPress REST pages directly into SQLite and emitted live Catalog updates on every 100-item page during Full Sync Phase 1 (with an abort guard so stopped runs never mark half-indexed consoles as fully indexed).
  - **Automatic Idle Indexing on Sync Rule Save**: Saving newly added unindexed consoles while idle (or queuing behind an active filtered index/download queue) now automatically kicks off background indexing for those consoles so the Catalog populates right away.

## [1.30.2] - 2026-11-21

- Aligned **Sync Rule Readiness** pending counts, **View in Catalog** (`Sync Rules` + `Not Downloaded`), and **Queue Pending (N)** with Full Sync's per-file mirror coverage check:
  - **Zero-Disk-I/O Sibling Coverage Evaluation**: Extended the cached SQLite rule index to evaluate recorded child files and `downloadHints` against active `allowedReleaseTypes` without synchronous filesystem `stat` calls, so releases marked `downloaded` that still have unmirrored policy-eligible sibling files (e.g., after widening Release Type rules) are counted as pending alongside `available`/`failed`/`partial` releases.
  - **Accurate Pending Byte Estimates & Rule-Scoped Queueing**: Estimated pending bytes for partially-mirrored releases from their unmirrored eligible sibling hints rather than double-counting already-mirrored archives, and updated **Queue Pending (N)** to queue and download only the missing policy-eligible sibling files while skipping excluded types.

## [1.30.1] - 2026-11-21

- Fixed the sync progress counter (e.g., `5/47`) intermittently disappearing from the main **Monitor** status bar during active runs:
  - **Structured Server-Side `runProgress`**: Added a dedicated `runProgress` field (`processed`, `total`, `scope`, `systemName`) to `ServiceStatusSnapshot` across Full Sync, Incremental Sync, Download Queue (including mid-run queue additions), and Batch Retry runs.
  - **Consistent Status Header Rendering**: Updated `parseSyncStatusHeader` and the Monitor panel to read `status.runProgress` directly during active file transfers, parallel downloads, inter-file handoffs, tab switches, and page refreshes instead of relying solely on transient `currentPhase` strings.

## [1.30.0] - 2026-11-21

- Redesigned the **Storage Device Installer** flow and naming end-to-end to make installing single games and batches effortless and clear:
  - **Consistent, Intuitive Naming**: Renamed **More → Review Device Install…** to **Install Options…**, renamed the bulk bar's secondary button to **Install Options (N)** alongside **Express Install (N)**, renamed **Open Queue** on the progress dock to **View Details**, and replaced the legacy *Install Prepared ROMs to Storage Device* dialog title with contextual headings (**Install to `<Device>`** / **Install `<N>` Games to `<Device>`**).
  - **Pre-Selected Latest Playable Version by Default**: Opening Install Options now automatically pre-selects the latest/recommended playable ROM for every game (instead of leaving multi-version releases unchecked with a disabled CTA), so every game is immediately ready to install in one click.
  - **Unified Per-Game Layout & Clear Destination Paths**: Grouped multi-archive releases into a single clean game row (instead of duplicate cards per archive) with an upfront **Device & Destination Folder** summary strip and exact full-path previews (`Device/Folder/Filename.ext`) plus on-demand inline **Rename**.
  - **Effortless Version Picking & Batch Controls**: Added 1-click single-pick version switching (with an optional **Pick multiple** toggle for multi-variant or multi-disc installs), plus batch filter tabs (**All**, **Multiple versions**, **Already on device**) and 1-click **Skip already installed** for multi-game installs.

## [1.29.2] - 2026-11-21

- Fixed **Game Details → Download ROM** always selecting the latest playable version when multiple versions are present:
  - **Version-Aware Primary File Selection**: Replaced first-row SQLite selection with version- and role-aware ranking (`v1.10 > v1.9`, bare dotted versions like `(2.1.1) > (1.2)`, maturity `Final > stable > Beta`, `Rev 2 > Rev 1`, `Rev B > Rev A`, and release dates) while prioritizing primary playable releases over bundled unmodified Original ROMs, standalone patches, demos, or legacy archives.
  - **Newest-First Multi-ROM Variant Picker**: Sorted multi-ROM archive variant picker targets latest-version-first (with Disc 1 before Disc 2 when equal) and surfaced the selected version filename in the **Download ROM** button tooltip.

## [1.29.1] - 2026-11-21

- Eliminated main-thread event-loop stalls that could trigger Kubernetes `livenessProbe` timeouts (`SIGTERM` restarts) on large libraries and Docker Desktop / k3d filesystems:
  - **Cached Per-File Role Lookup (`json_extract`)**: Replaced uncached full-table `metadata_json` scans on `/api/items`, `/api/sync/preflight`, and rule-sync queries with an in-memory cached role map populated via SQLite `json_extract(metadata_json, '$.downloadHints')` and incrementally updated per release on writes.
  - **Non-Blocking Cached Disk Stats & Lightweight `/readyz`**: Converted recursive repository disk-usage scans from synchronous `fs.readdirSync`/`fs.statSync` calls (previously running on every status emission and every 15s readiness probe) into an async, event-loop-yielding background refresh with TTL caching, and switched `/readyz` to a lightweight cached writability + SQLite check.
  - **Clean `SIGTERM` / Stop Abort Handling**: Downloads aborted by `SIGTERM` or manual Stop now reset cleanly to `available` instead of being recorded as `failed` (`AbortError`) in the Failed Queue.

## [1.29.0] - 2026-11-21

- Fixed false-positive release type misclassifications and repeating Full Sync type-filter skip loops across all 11 curated release types:
  - **Accurate Base-Dump vs. Hack / Mod Classification**: Tightened `Original ROM` detection so legitimate ROM hacks, QoL patches, and community mods containing region tags (`(USA)`, `(U)`, `(Europe)`, `(E)`, `(Japan)`) and mod/version cues (`v1.x`, `QoL`, `No-Touch`, `Touchless`, `FastText`, `Hard Mode`, `Coop`, `NTSC Patched`, `Singleplayer`, `Slot-2`, `Enhanced`, etc.) are classified by their true release type instead of being skipped as `Retail ROM`. Unmodified base dumps bundled alongside modified siblings (e.g., `Salamander (Japan).zip` next to `Salamander - Enhanced (Japan).zip`, or unpatched dumps on Translation/Undub pages) continue to classify as `Original ROM`.
  - **Bracket-Scoped Language Detection & Full 11-Type Audit**: Scoped language detection to bracket/parenthesis tags and explicit translation phrases while guarding false-positive title phrases (such as *Quest 64 French Vanilla*, *The Italian Job*, or *Graphics Polish*), added `(T+XX)` / `(T-XX)` support across all curated languages plus `Other Languages`, guarded `"Roster Update"` hacks from false `DLC` matches, and completed filename/context classification across `Undub`, `Machine Translation`, `PSX2PSP / Eboot`, `Homebrew / Indie / Doujin / Aftermarket`, `Port`, `BIOS`, `Prototype / Demo`, `Bootleg / Pirate`, and `DLC`.
  - **Zero Infinite Full Sync Skip Loops**: Aligned release-level Sync Rule evaluation across Full Sync, Incremental Sync, Monitor Sync Readiness preflight, and Catalog filters to inspect concrete per-file roles (combining recorded files and persisted `downloadHints`), automatically caching discovered filenames even when every file on a release page is excluded by policy. Updated Index-First Full Sync Phase 2 to use policy-aware multi-file fast-skip verification so already-mirrored multi-file releases skip cleanly while still reacting immediately if Sync Rules are widened.
  - **SQLite Schema Migration `v23`**: Automatically reclassifies existing catalog file roles and parent release tags on startup using the updated sibling-aware classifier.

## [1.28.0] - 2026-11-21

- Simplified and streamlined all actions in the **Game Details** drawer for a frictionless one-click path from discovery to playing:
  - **One-Click Instant Download ROM**: Clicking **Download ROM** now immediately downloads the extracted, cleanly renamed ROM file (or clean `.zip` for disc sets) for single-ROM archives—eliminating the legacy two-step **Prepared ROM Export** panel. Archives containing 2+ playable ROM variants open a compact docked **Choose ROM Variant** strip directly above the footer, while patch-only archives surface a clean fallback to **Download Raw Archive** or **Inspect Archive**.
  - **Mount-Aware Primary Install Action**: When a Storage Device is mounted, **Install to `<Device>`** (or **Reinstall to `<Device>`** if already installed on that volume) becomes the primary one-click Express Install CTA with **Download ROM** beside it; when no device is mounted, **Download ROM** takes primary focus with **Install to Device** alongside it.
  - **Zero Duplicate Row Buttons**: Removed redundant `Prepared ROM`, `Inspect Archive`, and `Raw` buttons from single-file releases and catalog hint rows; multi-file releases show only a single clean **Download ROM** trigger per mirrored file (plus **Retry** on failed files).
  - **Consolidated `More` Menu**: Moved secondary and maintenance tools (**Review Device Install…**, **Inspect Archive**, **Download Raw Archive**, **Refresh / Fetch Metadata**, **Mark / Clear Installed Flag**, **Dry Run Retry**, and **Delete Release** with two-step footer confirmation) into a single upward-opening **More (`···`)** menu with `Escape` and outside-click dismissal.

## [1.27.1] - 2026-11-21

- Redesigned the left sidebar **Storage Device** section to blend seamlessly with **Service Telemetry**, **Mirrored Systems**, and **CRT Display**:
  - Replaced the floating bordered drive-bay card, slot groove, nested LCD box, and stacked rectangular buttons with a flush hairline-divided section matching the sidebar's native rail typography and row rhythm.
  - Added clean `Volume` and clickable `Layout` rows (preserving the detected console count without truncation) plus a compact single-line `Preview` / `Switch · Eject` action strip, and a quiet `Mount Device...` row when unmounted.

## [1.27.0] - 2026-11-21

- Added **Universal Live Mid-Run Reload** for all sync-affecting settings across **Sync Rules** and **Request Pacing & Rate Protection**:
  - **Immediate Adaptive Rate Limiter Updates**: Changing pacing profiles or spacing bounds (`baseDelayMs`, `minDelayMs`, `maxDelayMs`, `backoffMultiplier`) now immediately shifts the active delay on the very next request—raising pacing right away when slowing down and speeding up immediately when healthy, while preserving protective backoff during active HTTP 429 cooldowns.
  - **Elastic Parallel Worker Scaling (`maxConcurrency`)**: Converted worker pools across Full Sync (Index-First & HTML crawl), Incremental Sync, Manual Catalog Download Queue, and Batch Retry to scale dynamically mid-batch—spawning additional workers immediately when scaling up and allowing excess workers to finish their current file cleanly when scaling down.
  - **Live Transfer, Retry, Timeout & Auto-Download Reload**: `downloadChunkConcurrency`, `downloadChunkMinSizeMb`, `maxRetries`, `requestTimeoutMs`, `userAgent`, and `autoDownloadNewReleases` now hot-read from live configuration on the next request, retry attempt, or file transfer without restarting an active run.
  - **Live Activity Logs & UI Save Receipts**: Saving Request Pacing & Rate Protection or Sync Rules during any active run (Full Sync, Incremental Sync, Dry Run, Download Queue, or Retry Failed) logs `[Live Sync]` / `[Live Rules]` entries in Activity Log and surfaces live-applied hints and confirmation receipts in the sticky save bar.

## [1.26.0] - 2026-11-21

- Added **Device-Wide ROM Root & Subfolder Convention Inference** to automatic per-mount **Export Device Auto-Configure**:
  - **Nested ROM Root Inheritance for New Consoles**: When a mounted device uses a nested ROM directory (such as `Roms/`, `games/`, or `Emulation/roms/`), installing games for a console not yet on the card automatically creates its folder inside that detected ROM root while matching the device's dominant console folder casing (e.g., `/Roms/N64`, `/games/N64`, `/Emulation/roms/n64`)—while keeping standalone `BIOS` / `OST` folders protected and leaving Analogue Pocket `Assets/*/common` paths untouched.
  - **Cross-Console Subfolder Naming & Casing Propagation**: Expanded shorthand ROM-type subfolder recognition (`trans`, `transl`, `eng`, `t-en`, `tl`, `hb`, `unlic`, `hacks`, `mods`, etc.) and propagated detected subfolder conventions across every console on the mounted device. Unseen ROM categories (such as Homebrew or Ports on a card with `SNES/hacks` and `NES/trans`) automatically adopt the device's dominant casing style (`homebrew`, `ports`).
  - **Inferred Convention Preview on Device Export**: Added an unboxed convention summary line (`New consoles → /Roms/<SYSTEM> · Subfolders: Hacks → /hacks · Translations → /trans · Unseen types → lowercase`) and an explicit **`New console`** (`· Inferred`) destination preview row inside the Live Export Destination Preview card. Saved manual overrides continue to take top priority and all inferred conventions clear automatically on eject or device swap.

## [1.25.0] - 2026-11-20

- Made **Export Device Auto-Configure** automatic by default on every storage device mount and eliminated the scrolling wall of consoles on **Device Export**:
  - **Automatic Per-Mount Discovery**: Mounting or switching any storage device (from the left sidebar drive bay or Device Export) now runs Auto-Configure immediately and activates the detected layout for that mounted device session using a 3-layer precedence model (`Universal Defaults` → `Mounted Device Auto-Config` → `Saved Manual Overrides`). Swapping handhelds, MiSTer SD cards, or flash carts switches paths automatically while keeping saved manual overrides untouched.
  - **Front-and-Center Device-Aware Live Export Destination Preview**: Placed the Active Storage Device card and Live Export Destination Preview directly at the top of **Device Export**, dynamically previewing real consoles detected on the mounted device with clear source indicators (`Auto-detected`, `Manual override`, `Default`) and a collapsed-by-default `Inspect N detected folders` disclosure.
  - **Zero-Wall Manual Console Overrides**: Replaced the 75+ console scrolling list with a compact **Active Manual Overrides** list (single-line empty state when none are needed) paired with an instant **Search-to-Add** console combobox covering all known, synced, and detected systems.
  - **Quiet Sidebar Drive Bay Feedback**: Mounting from Catalog or Monitor displays a live `Scanning` LED state, settles into a quiet layout summary inside the LCD (`OnionOS / GarlicOS · 12 consoles`), and offers a direct **Preview Paths** shortcut to Device Export—while Express Install and Export Queue immediately write to the auto-configured paths.

## [1.24.0] - 2026-11-20

- Simplified and unified the **Device Export** settings page into a clear, guided two-step flow:
  - Added a top **Live Export Destination Preview** strip combining your active console folder, ROM-type routing, and filename preset into real end-to-end sample paths (`Retail`, `ROM Hack`, `Translation`).
  - Reordered sections to put **01. Console Folders** first and **02. ROM Filename Formatting** second, placing the primary **Auto-Configure** action directly in the Console Folders header and removing nested card clutter.
  - Eliminated the duplicate stacked Auto-Configure console list by merging scan review directly into the **single console table** with a temporary `Scan Matches` tab, inline `/old → /detected` path diffs, multi-candidate pickers, and one-click **Apply & Save** (plus **Apply to Draft**).
  - Tucked advanced options—default ROM-type subfolder names, per-console subfolder overrides, custom filename token templates (with clickable token buttons), max filename length, and FAT32 sanitization—into clean progressive disclosures that keep everyday defaults effortless.

## [1.23.0] - 2026-11-20

- Moved **Mount Storage Device** out of the crowded Catalog toolbar row into a permanent **Storage Device** recessed hardware drive bay in the left sidebar (directly below the main navigation switcher):
  - Features a machined cartridge/SD slot groove, theme-adaptive CRT recessed bezel, and live hardware LED paired with explicit status text (`Standby`, `Mounted`, `Writing`, `HTTPS Req`, `Unsupported`).
  - Once mounted, displays the active volume/folder name in an illuminated monospace LCD readout with quick **Switch**, **Eject**, and **Auto-Configure** actions (clicking **Auto-Configure** jumps straight to **Device Export → Storage Device Folder Mappings** and opens the reviewable **Auto-Configure Preview** scan for the mounted device).
  - Updated File System Access capability detection (`evaluateFileSystemAccessSupport`) to distinguish plain LAN HTTP origins (`!window.isSecureContext`, e.g. `http://192.168.x.x:8080` on Chrome/ChromeOS) from non-Chromium browsers and surface exact HTTPS / Chrome flag guidance.

## [1.22.0] - 2026-11-20

- Added **Export Device Auto-Configure** inside **Device Export → Storage Device Folder Mappings**:
  - Pick an export base folder directly in the browser (or one-click scan your already-mounted storage device) via the File System Access API—automatically mounting the chosen base path for immediate exporting.
  - Discovers console base paths across 75+ retro platforms and common handheld/emulator layouts—including direct root folders, OnionOS/GarlicOS (`Roms/FC`, `Roms/SFC`, `Roms/MD`, etc.), ES-DE/Batocera/EmuDeck (`Emulation/roms/*`), MiSTer (`games/*`), Analogue Pocket OpenFPGA (`Assets/<core>/common`), and decorated human-readable folder names—using parent-root consensus and shallow ROM-extension corroboration.
  - Detects existing per-console **ROM-type subfolders** (`Hacks`, `Translations`, `Homebrew`, `Ports`, `Undubs`, `Prototypes`, `Unlicensed`, `BIOS`, `DLC`, `PSX2PSP`) while preserving exact on-disk casing.
  - Displays an inline **Auto-Configure Preview** with per-console checkboxes, path diffs (`New`, `Updates Custom`, `Already Matches`), alternate-path conflict switchers, ROM-type subfolder toggle, and non-destructive merge into the Device Export draft form before saving.

## [1.21.10] - 2026-11-20

- Made the **Catalog** bulk selection and filter action buttons status-aware:
  - **`Queue Downloads (N)`** now counts and dispatches only truly un-downloaded/retryable releases (`available`, `failed`, `partial`), hides automatically when zero selected releases need downloading (such as selecting already-downloaded games), and displays already-downloaded/already-queued skip counts in its hover tooltip on mixed selections.
  - **`Download Filtered (N)` / `Download All (N)`** now reflects the exact server-computed `queueableFiltered` count for the active filter set, hides automatically when zero filtered releases need downloading, and auto-collapses its preview strip if live sync finishes the remaining items.
  - **`Express Install (M)`** and **`Install to Storage Device (M)`** now count and dispatch only selected releases with ROM archives on disk (`downloaded`, `skipped`, `partial`), hide automatically when zero selected releases are downloaded, and note skipped un-downloaded selections in their hover tooltips.
  - Added `alreadyQueuedIds` to `/api/items/ids` and live status caching across paginated and cross-page `Select All Filtered` selections so counts stay accurate even when unchecking individual cards or while background downloads finish.

## [1.21.9] - 2026-11-20

- Eliminated the brief "reload" spinner flash over the **Monitor** Sync Hero Showcase box-art thumbnail when clicking the box art or game title to inspect release details: removed the translucent scrim overlay and placeholder spinner swap from `SyncTargetCoverThumbnail`, replaced button `disabled` toggling with a silent in-flight request guard, and gated the inline `Opening…` cue beside the title behind a **250ms** slow-request threshold so fast local SQLite lookups open the **Game Detail Drawer** cleanly with zero visual flicker.

## [1.21.8] - 2026-11-20

- Fixed `ReferenceError: __name is not defined` during Playwright visual preview capture (`npm run capture:screenshots`): removed the named inner arrow helper inside `switchPaletteInPlace`'s `page.evaluate(...)` callback that `tsx`/esbuild `keepNames` transpiled into a Node-only `__name(...)` wrapper, and added an isolated-scope serialization regression test covering both unlocked and `aria-disabled` locked swatches.

## [1.21.7] - 2026-11-20

- Redesigned the **CRT Display** sidebar **Phosphor Palette** selector into a **single uniform 7-column hardware swatch strip** so all starter and collector palettes share identical square keycap proportions, crisp active LED highlight halos, and flush alignment with the adjacent `Presets` and `Living UI Motion` rows.
- Added a **live right-aligned header name readout** beside `Phosphor Palette` that displays the active palette's full name and previews any hovered or keyboard-focused swatch in real time—including Trophy Point unlock thresholds for inline locked collector swatches (`aria-disabled` with subtle dimmed phosphor tint + centered lock icon).
- Added explicit `data-crt-palette` attributes and updated the Playwright visual preview palette switcher to target them cleanly while respecting locked states.

## [1.21.6] - 2026-11-20

- Added a **retained-outgoing dual-layer cover crossfade** to the **Monitor** Sync Hero Showcase: while the next game's box art decodes off-stage, the previous cover remains crisply displayed (eliminating blank/placeholder flashes between consecutive titles), then crossfades directly into the incoming cover with stale-request protection during rapid multi-release skips.
- Added **adaptive frame-width easing** (`cubic-bezier(0.16, 1, 0.3, 1)`) computed from each decoded cover's natural aspect ratio and clamped to responsive showcase bounds (`50px–124px` mobile, `50px–144px` desktop) so switching between portrait GBA/PS2, square DS, and landscape SNES box art glides smoothly without layout snapping.
- Choreographed the unboxed **Hero Showcase game title** to enter in sync with release transitions (keyed cleanly on release identity so routine progress ticks never re-trigger animations or disrupt hover/focus) and scaled transition intensity progressively across **Living UI Motion** tiers (`Off` / `prefers-reduced-motion` instant, `Low` calm opacity crossfade, `Medium` subtle micro-scale & glide, `High` phosphor rim pulse & text bloom, `Ultra` fleeting specular scan-glint sweep).

## [1.21.5] - 2026-11-20

- Redesigned the main **Monitor** Sync status bar into a cohesive **Hero Showcase** layout: the active game's box art now anchors the left column and spans vertically alongside both the game title and the live docked transfer progress bar (while keeping the expandable per-worker `Details` drawer full-width underneath).
- Switched the active box-art thumbnail from a cropped square to an **adaptive-aspect, fixed-height showcase frame** (`80px–90px` during active transfers, `62px–70px` on Dry Run previews) so portrait GBA/PS2/PSP covers, square-ish DS/PS1 jewel cases, and wide landscape SNES/N64 boxes display uncut, backed by a steady `3:4` recessed CRT placeholder silhouette until artwork loads.
- Removed the bordered box around the active game title and the bordered pill around the `<system> · <current/total>` counter, replacing them with clean unboxed display typography, `·`-separated tabular telemetry, and a coordinated hover/focus `Inspect ↗` cue across both cover art and title that opens the **Game Detail Drawer**.

## [1.21.4] - 2026-11-20

- Fixed a blank full-page reload flash during the **Device Export** scene of the **Playwright + FFmpeg** visual preview: updated the palette switcher to click the **Amber** swatch directly inside the always-open sidebar `.crt-tuner-card` in-place (instead of looking for a retired `CRT Display` popover toggle and falling back to `window.location.reload()`), giving viewers a completely uninterrupted view of **Device Export** with a seamless Green → Amber phosphor transition.

## [1.21.3] - 2026-11-20

- Pre-seeded the Catalog view preference (`rgt_sync_catalog_view_v1` → `catalogLayout: "grid"`) inside the **Playwright + FFmpeg** visual preview contexts so switching to **Catalog** mounts directly into **Box-Art Grid** view with zero split-second Table view flash.
- Updated Scene 3 of the animated walkthrough preview to stay inside the **Game Detail Drawer**—smoothly scrolling down to frame and dwell on the **Screenshots** thumbnail gallery—instead of clicking into full-res lightbox mode before closing the drawer and continuing to **Device Export**.

## [1.21.2] - 2026-11-20

- Slowed down the animated **Playwright + FFmpeg** README walkthrough video pacing—especially from the **Game Detail Drawer** onward (drawer view, full-res screenshot lightbox steps, modal dismissals, **CRT Display** palette switch to Amber, and final **Device Export** view)—so every showcased feature stays clearly readable while encoding at `15 fps` to keep the animated WebP lean.
- Marked the ephemeral demo capture status payload as configured and authenticated (`auth.configured`, `auth.authenticated`, `auth.hasCompletedLogin`) so the `"Repository credentials are not configured yet..."` banner is hidden during visual preview capture while still never storing credentials or making outbound login calls.

## [1.21.1] - 2026-11-20

- Updated the automated **Playwright + FFmpeg** visual preview pipeline (`scripts/capture-screenshots` and `.github/workflows/update-screenshots.yml`) to default to and enforce the subtle **`Low`** **Living UI Motion** setting so README previews stay clean and understated while leaving the higher intensity tiers as an in-app discovery.
- Included `activeSyncItem` and `hasCover` in the ephemeral demo capture status payload so the new inline sync status cover thumbnail appears cleanly in captured Monitor previews.

## [1.21.0] - 2026-11-20

- Added a **compact inline game cover thumbnail** beside the active game title in the main **Monitor** sync status bar whenever a Full Sync, Incremental Sync, Retry run, or Download Queue is operating on a release (including warm-up, active transfers, multi-file handoffs, and Dry Runs).
- Added a **recessed CRT placeholder frame** (`36px–40px` fixed square with zero layout shift) that holds the thumbnail slot while artwork lazily caches/loads or when a release has no upstream cover art, smoothly cross-fading to box art via compositor-only opacity transitions while respecting Living UI Motion and reduced-motion preferences.
- Added **one-click Game Detail Drawer inspection** directly from Monitor: clicking the active cover thumbnail (or highlighted game title) fetches the release and opens the full **Game Detail Drawer** over Monitor with live transfer progress, retry/queue/delete actions, and archive inspection without leaving the live telemetry view.
- Extended live status snapshots and transfer telemetry with `activeSyncItem` (`itemId`, `title`, `systemName`, `hasCover`) so the status bar tracks cover availability seamlessly from pre-download warm-up through completion and clears cleanly on Standby and non-game phases.

## [1.20.4] - 2026-11-20

- Fixed false-positive `.zip` download entries created from regular HTML navigation links whose anchor text contained the word `"Download"` (such as `TurboGrafx-16 Japanese Download` → `/repo/turbografx-16/download-japan/` on *Populous*): tightened `isDownloadCandidateUrl` and guarded dynamic AJAX link extraction so only genuine archive/endpoint links (`download.php`, `?file=`, `?wpdmdl=`, `?action=download`, `<a download>`, or archive extensions) are queued.
- Added SQLite startup migration **`v22` (`prune_false_positive_html_download_files`)** to remove existing non-downloaded phantom HTML webpage rows from `catalog_release_files` and automatically recalculate parent release statuses (healing `partial` releases whose real archive files are already downloaded back to `downloaded`).
- Clarified the diagnostic error message when RetroGameTalk's mirror returns HTTP 404 for an upstream HTML-encoded `&amp;` filename and HTTP 403 signature mismatch for the decoded filename, clearly identifying it as an upstream RGT server bug rather than a session expiry or client error.

## [1.20.3] - 2026-11-20

- Removed duplicate status prefixes on the main **Monitor** sync status bar: Tier 2 now omits the redundant `Standby` prefix when Tier 1 already displays `Standby` and omits the redundant `Syncing` prefix before the highlighted game title when Tier 1 already displays `Sync Active` / `Dry Run Active`, while retaining distinct sub-phase prefixes (`Initializing`, `Authenticating`, `Enumerating`, `Checking`, `Scanning`, `Stopping`).

## [1.20.2] - 2026-11-19

- Fixed HTTP 404 download failures on signed mirror URLs whose upstream WordPress/ACF `file=` query parameter contains HTML-encoded entities (for example `Traverse%20-%20Starlight%20%26amp%3B%20Prairie%20%28Japan%29.zip`): `downloadFileAtomic` now automatically retries HTTP 404 responses with an entity-decoded, PHP `rawurlencode`-compatible `file=` fallback while preserving all other query parameters byte-for-byte and keeping the authenticated session intact if the mirror rejects the fallback.
- Fixed HTML entities (such as `&amp;`, `&#038;`, `&#8217;`, and double-encoded `&amp;amp;`) appearing literally in catalog titles, original titles, metadata, and file hints by decoding WP REST ACF fields (`acf.game_name`, `acf.original_title`, `acf.download_links[].file_name`) and dynamic download extractor labels.
- Added SQLite startup migration **`v21` (`decode_html_entities_in_titles`)** to automatically clean existing stored catalog release titles, publishers/developers, metadata hints, and file display labels without modifying on-disk `local_path` entries.

## [1.20.1] - 2026-11-19

- Fixed a regression in **Index-First Full Sync** where the Monitor status header briefly flipped from `Status Full Sync (N/M): <console> · <Game Title>` during release warm-up to `Syncing <Game Title>` once downloading began; Index-First Full Sync now emits and parses the steady **`Syncing <Game Title>`** format consistently from warm-up through download completion (and cleanly formats Phase 1 console indexing/delta status messages).

## [1.20.0] - 2026-11-19

- Added **In-Place Archive Contents Navigation** across both the **Game Detail Drawer** and **Catalog → Local Disk Tree**, allowing you to browse nested folders and files inside downloaded `.zip`, `.7z`, `.rar`, and `.tar*` archives without unpacking anything to disk.
- **Game Detail Drawer**: Added an explicit **`Inspect Archive`** action on downloaded archive files (and in the sticky footer) opening a CRT archive explorer with breadcrumb folder navigation, deep entry search, file category badges (`ROM`, `DISC`, `PATCH`, `DOC`, `ARCHIVE`), uncompressed sizes, inline UTF-8 text preview for `.txt`/`.nfo`/`.md`/`.cue`/`.m3u` files (with copy button and 128 KB truncation guard), and single-entry streaming downloads.
- **Local Disk Tree**: Archive files now display format badges (`ZIP`, `7Z`, `RAR`, `TAR`) and open directly like folders on click (or via **`Inspect`**), extending the disk breadcrumb trail seamlessly into the archive's internal folder tree with live archive filtering, text previews, and single-entry downloads—and unlocking the **Inside the Archive** trophy from either view.

## [1.19.0] - 2026-11-19

- Added **Live Mid-Run Sync Rule Hot-Reloading**: saving changes to **Target Consoles** or **Allowed Release Types** in **Sync Rules** now applies immediately to any active **Full Sync** or **Incremental Sync** (including Dry Runs) without waiting for the next run.
- **Graceful transfer boundary & dynamic queue convergence**: currently downloading files finish cleanly before newly excluded consoles or release types are skipped immediately (never deleting files already on disk); newly added consoles automatically refresh their catalog index/delta and expand the live queue, and widening allowed release types re-evaluates earlier type-skipped items within the same run.
- **Manual queue isolation & two-place operator feedback**: manual **Catalog** download queues and **Retry** runs remain untouched; `PUT /api/config` returns a `liveSyncReload` receipt so **Sync Rules** shows a live-reload editing hint and post-save confirmation banner (*"Sync Rules saved — applied live to active Full/Incremental Sync #N"*), paired with a timestamped `[Live Rules]` entry in **Monitor**'s Activity Log.

## [1.18.1] - 2026-11-19

- Removed the sticky **Full Sync** pre-flight drop-down drawer (including the redundant `Dry Run Full` button, manual refresh toggle, breakdown accordion, and legacy crawl link) so clicking **Full Sync** in the header starts mirroring everything matching your **Sync Rules** in one simple click.
- Enabled automatic stale/unindexed console index refreshing behind the scenes whenever **Full Sync** runs, while keeping the header **Dry Run** checkbox as the single toggle for simulation mode and preserving the **Monitor** page's **Sync Rule Readiness** strip for at-a-glance counts and Catalog shortcuts.

## [1.18.0] - 2026-11-19

- Redesigned the **Header Sound Deck** into a prominent **center-stage recessed CRT stereo receiver** positioned between the Brand Mark and Trophy/Sync controls (`~3×` wider on desktop with responsive tablet/mobile compression).
- Added tactile inline **Previous / Play-Pause / Next** hardware transport controls, a dark recessed **CRT LCD Now Playing display** (track title + uppercase genre & tabular BPM readout with mute/pause cues), and a wider **12-bar live CRT spectrum visualizer** synced to the active phosphor palette (stepping down cleanly to 6 bars on narrower viewports and static bars when motion is off).
- Added persisted **new-track unlock detection** (`NEW` / `+N NEW` phosphor badge on the stereo deck and matching row highlights inside the track selector popover) whenever Trophy Points unlock new soundtracks, clearing automatically when the deck is opened or a new track is selected.

## [1.17.1] - 2026-11-19

- Overhauled the built-in **Web Audio VGM Synthesizer** (`retroMusicPlayer.ts`) for studio-grade clarity and punch: added procedural stereo hall/plate convolution reverb (`ConvolverNode`), custom `PeriodicWave` harmonic timbres (`pulse25`, `organ`, `brass`, `strings`, `epiano`, `slapbass`, `guitar`), click-free true ADSR envelopes, 3-voice ensemble chorus, pitch-glide expression, per-voice high-pass frequency carving, authentic 4×12 guitar speaker-cabinet EQ + power-chord stacking, and upgraded percussion (beater-click kick, gated reverb snare, triple-burst clap, rimshot, 6-oscillator metallic hi-hats/crashes, FM anvil clangs, and orchestral timpani).
- Re-composed all **7 original multi-section soundtrack tracks** after direct analysis of the 7 reference tracks—including accurate genre & tempo realignment for *Neon Corridor* (`128 BPM` chiptune breakbeat funk, Starter `0 pts`), *Velvet Machinery* (`118 BPM` 90s FM jazz-fusion slap-bass & Rhodes, `150 pts`), *Celestial Assembly* (`120 BPM` cosmic electro-synthwave, `400 pts`), *Ironworks Sector* (`130 BPM` D-minor industrial bass + sweeping SNES strings climax + bell breakdown, `650 pts`), *Ultra Combo* (`110 BPM` arcade industrial breakbeat + cab-shaped power chords, `950 pts`), *Phobos Gate* (`120 BPM` heavy double-time thrash metal + twin leads, `1,300 pts`), and *Lunar Core: Final Phase* (`152 BPM` gothic pipe-organ prelude + heroic SNES brass & bass/timpani break, `1,650 pts`).

## [1.17.0] - 2026-11-19

- Upgraded the built-in **Retro Synth Sequencer** (`retroMusicPlayer.ts`) to support multi-bar 8-to-12-bar looping arrangements (`128`–`192` steps), articulated sustained note tuples with expressive pitch vibrato, a 5th harmonic counter-melody channel, soft-clip `WaveShaperNode` overdrive, sub-octave oscillator layering, stereo panning, and expanded percussion (kick, snare, closed/open hats, metallic FM anvil clangs, pitched timpani/toms, and crash cymbals).
- Replaced all 7 unlockable background soundtrack compositions with **7 original multi-section VGM-inspired tracks** spanning classic horror ambient, puzzle chiptune, solstice synthwave, 16-bit industrial, arcade industrial, DOS thrash metal, and final boss battle themes: *Hollow Corridor* (88 BPM, Starter `0 pts`), *Clockwork Chamber* (118 BPM, `150 pts`), *Celestial Assembly* (124 BPM, `400 pts`), *Ironworks Sector* (134 BPM, `650 pts`), *Ultra Combo* (116 BPM, `950 pts`), *Phobos Gate* (122 BPM, `1,300 pts`), and *Lunar Core: Final Phase* (156 BPM, `1,650 pts`).
- Extended `tests/soundtrack.test.ts` to validate score-to-metadata BPM alignment, exact bar-aligned lane lengths, chord voicings, MIDI bounds, and percussion triggers across all 7 compositions.

## [1.16.0] - 2026-11-19

- Re-architected **Full Sync** and scheduled **Incremental Auto-Sync** around the pre-indexed SQLite catalog via a shared **Sync Rule Matcher** (`Target Consoles` + `Allowed Release Types`) and per-console index freshness tracking (`fresh` / `stale > 12h` / `unindexed`).
- Replaced blind full-site HTTP re-crawling on **Full Sync** with **Index-First Mirroring**: Phase 1 automatically refreshes unindexed or stale target consoles and performs fast WP REST delta checks on fresh consoles (with an explicit `Force Legacy Remote Crawl` fallback), while Phase 2 mirrors rule-matched pending releases straight from SQLite and skips verified local files cleanly.
- Added `GET /api/sync/preflight`, SQLite migration `v20` (`sync_runs.summary_json`), and structured **Dry Run** execution summaries (`SyncRunSummarySnapshot`) so **Dry Run** previews stay non-mutating and display clear counts (`wouldDownloadCount`, `alreadyOnDiskCount`, `excludedByRulesCount`, estimated size, and console/sample breakdowns).
- Upgraded the header **Full Sync** confirmation into a live **Pre-Flight Readiness Preview** with console freshness telemetry, a `Refresh Stale/Unindexed` toggle, and a collapsible per-console & sample release breakdown.
- Connected **Monitor**, **Catalog**, and **Sync Rules** into one cohesive workflow: added a **Sync Rule Readiness** strip (with direct `Queue Pending` and `View in Catalog` actions) and a **Latest Dry Run** action bar inside **Monitor**, a **`Matches Sync Rules`** quick-filter button + active token inside **Catalog**, and stale/unindexed console indicators + **`Preview Matches in Catalog`** inside **Sync Rules**.

## [1.15.0] - 2026-11-19

- Added an **Unlockable Retro Synth Soundtrack** powered by a zero-dependency Web Audio API lookahead sequencer with **7 seamlessly looping multi-channel compositions**: 1 free starter track (*Phosphor Idle* — CRT Ambient, `0 pts`) plus 6 milestone tracks unlocked via Trophy Points (*Bitplane Bounce* 8-Bit Chiptune at `150 pts`, *Outrun CRT* 80s Synthwave at `400 pts`, *FM Cartridge Drive* 16-Bit FM at `650 pts`, *Subcarrier Pulse* Acid Techno at `950 pts`, *Cyberdeck Horizon* Dark Synth at `1,300 pts`, and *Broadcast Finale* Euro-Synth at `1,650 pts`).
- Added a compact **Header Sound Deck** beside the Trophy Case button featuring 1-click Play/Pause, a live **Mini Spectrum Visualizer** synced to the active CRT phosphor palette (respecting Living UI Motion `Off` and `prefers-reduced-motion`), and an anchored deck popover with transport controls, **Loop / Cycle / Shuffle** playback modes, independent volume/mute controls, and the full 7-track unlock selector.
- Integrated unlockable soundtrack tracks into the **Trophy Case → Rewards** tab with a **Background Soundtrack** quick-control bar, live point progress bars for locked tracks, and one-click **Play / Pause** actions on unlocked tracks.
- Added smart background audio etiquette: playback stays strictly **off by default** until Play is clicked, **auto-pauses** when the browser tab is hidden (and resumes when visible again), and **automatically ducks volume** during Trophy unlock chimes, easter-egg fanfares, and while the hidden 4-in-1 CRT Arcade Cabinet is open.

## [1.14.4] - 2026-11-19

- Expanded `.dockerignore` to exclude `docs/` (including README visual preview screenshots & animated walkthroughs), `scripts/` (including demo box-art fixtures), `tests/`, `k8s/`, `deploy/`, `docker-compose.yml`, and non-runtime repository metadata from the Docker build context—keeping container builds fast and preserving Docker layer caching across docs/screenshot updates.

## [1.14.3] - 2026-11-19

- Upgraded the automated screenshot demo library with **10 bespoke, title-matched retro illustrated WebP box-art covers** (covering the entire top-10 Catalog Grid across SNES, N64, GBA, PS1, Genesis, Saturn, Dreamcast, PSP, NDS, and NES) plus **3 bespoke 16-bit SNES pixel-art gameplay screenshots** for the featured **Game Detail Drawer** & **Lightbox** walkthrough (`Chrono Vanguard DX`), keeping the production Docker runtime image untouched.
- Made demo release timestamps strictly monotonic so all 10 bespoke covers consistently lead the default Catalog Box-Art Grid sort.

## [1.14.2] - 2026-11-19

- Updated `.github/workflows/update-screenshots.yml` to pass `--legacy-peer-deps` on npm installs (matching `Dockerfile` to avoid the `vite@8` / `esbuild@0.25` optional peer conflict) and fixed the `gh pr list` `jq` query (`// empty`) so first-time PR creation handles an empty PR list cleanly.

## [1.14.1] - 2026-11-19

- Fixed the **Update README Visual Previews** GitHub Actions workflow (`.github/workflows/update-screenshots.yml`) to work cleanly without a committed `package-lock.json` by removing `cache: 'npm'` from `actions/setup-node` and falling back to `npm install --no-package-lock` (plus `--no-package-lock` for ephemeral Playwright installation).

## [1.14.0] - 2026-11-19

- Added an **Automated Playwright Visual Preview Pipeline** (`npm run capture:screenshots`) powered by headless Chromium and **FFmpeg** that generates a looping 1200px animated WebP hero walkthrough (`console-walkthrough.webp`) plus four crisp `1440×900` WebP screenshots (`sync-overview.webp`, `catalog-grid.webp`, `game-detail-drawer.webp`, and an **Amber**-highlighted `sd-card-exporter.webp`) under `docs/assets/screenshots/`.
- Built an isolated **ephemeral demo SQLite seeder** (running the real `v1`–`v19` schema migrations with locally rendered retro PNG box art & widescreen gameplay screenshots, telemetry history, and browser-intercepted active multi-chunk transfer streams—zero mock endpoints in production server code), plus optional `--url <base-url>` / `CAPTURE_BASE_URL`, `--preset`, `--motion`, and `--skip-video` overrides for capturing live local instances.
- Added a dedicated GitHub Actions workflow (`.github/workflows/update-screenshots.yml`) triggered manually (`workflow_dispatch`) and on UI source pushes to `main` that installs Playwright ephemerally (keeping the production Docker image completely lean), uploads preview artifacts, and opens or updates a single review PR (`chore/update-readme-screenshots`) with inline visual previews.
- Replaced the `README.md` Visual Preview placeholder with the centered Hero Walkthrough + 2×2 Screenshot Gallery showcase.

## [1.13.1] - 2026-11-19

- Added smooth GPU-composited open and close transitions to the Catalog Item Details full-resolution box-art & screenshot lightbox (fade + gentle scale-settle with exit snapshot retention so artwork and controls ease out cleanly on Escape, backdrop click, or Close).
- Added directional **Next / Previous** crossfade glide transitions with an outgoing ghost slide, caption crossfade, slide counter (`N / M`), adjacent full-res image preloading, smooth `Fit Screen` / `1:1 Pixel` scale settle, and tactile hover/press feedback on lightbox controls—tuned for Living UI Motion `Off` and `prefers-reduced-motion: reduce`.

## [1.13.0] - 2026-11-19

- Added a **Speed-Reactive Sync Status Wave** effect that renders a phase-continuous CRT oscilloscope sine trace across the Sync Status card and a synchronized traveling wave shimmer inside active combined and parallel transfer progress bars—smoothly accelerating in frequency and wave density via a logarithmic throughput curve as live download speed climbs.
- Integrated the wave effect with **Living UI Motion** (`Low` through `Ultra`, scaling from a subtle single carrier trace at `Low` to dual-harmonic phosphor glow at `Ultra`, automatically inheriting all 7 CRT Phosphor Palettes and Dry Run amber, and pausing automatically when idle, backgrounded, or under `prefers-reduced-motion: reduce`).
- Added an independent **Sync Speed Wave (`ON` / `OFF`)** toggle directly inside the Living UI Motion section of CRT Display Studio (persisted in browser storage) so operators can disable the wave effect without turning off other Living UI Motion animations.

## [1.12.0] - 2026-11-19

- Added a **10-Level Operator Rank Ladder** (`Lv. 1 Cartridge Cadet` at `0 pts` through `Lv. 10 Master Preservationist` at `2,100 pts`) driven by earned Trophy Points, displayed in the Trophy Case Drawer header, progress summary, top header Trophy button tooltip, and full Rank Ladder view.
- Added a **Rewards** tab inside the Trophy Case Drawer where earned Trophy Points unlock purely cosmetic and audio milestones (with zero sync, catalog, or export functionality gated), complete with live progress bars, one-click equip/apply controls, and audio previews.
- Added **4 unlockable Collector CRT Phosphor Palettes** in CRT Display Studio (`DMG Olive` at `100 pts`, `Synthwave` at `350 pts`, `Crimson Tube` at `700 pts`, and `Trinitron White` at `1,200 pts`) alongside the always-free Green, Amber, and Cyan phosphors, plus the flagship **Broadcast BVM** studio calibration preset (`1,500 pts`).
- Added **3 unlockable Trophy Chime Sound Packs** (`16-Bit FM Synth` at `200 pts`, `Coin-Op Arcade` at `550 pts`, and `Hi-Fi Studio` at `1,000 pts`) with live synthesized preview buttons in the Rewards tab, plus **Gold Collector's Bezel** (`900 pts`) and **Platinum Prism Crest** (`1,800 pts`) trims for the Trophy medallion (honoring `prefers-reduced-motion`)—plus a couple of extra collector trims waiting for operators who uncover the console's deeper secrets.

## [1.11.1] - 2026-11-18

- Hardened on-demand Catalog download queueing against duplicate and overlapping submissions by tracking `inFlightDownloadIds` alongside `pendingDownloadQueueSet`, eliminating the race window while a release is fetching HTML/metadata before its status flips to `downloading`, and avoiding empty `sync_runs` rows when all selected items are already downloaded.
- Updated `/api/items/download`, `/api/items/ids`, activity logs, and Catalog confirmation/notice banners to distinguish **already queued/downloading** releases from **already downloaded** releases, reporting exact newly-queued counts (`0` when an identical batch is re-submitted) without inflating logs or achievement counters.

## [1.11.0] - 2026-11-18

- Added the **Retro Visionary** Gold trophy (`90 pts`, bringing the Trophy Case to **65 trophies** and **2,235** total points), awarded after spending a cumulative **30 minutes** in the foreground with CRT Display Studio set to **Ultra** motion or **maxed (`100%`) scanlines**, with live minute-by-minute progress persisted in SQLite across sessions.
- Tucked another small vintage CRT signal quirk quietly inside the console for operators who like poking around analog display terminology (respects `prefers-reduced-motion` and has zero impact on routine sync, catalog, or export workflows).

## [1.10.0] - 2026-11-18

- Expanded the Trophy Case with **4 new hidden trophies** (bringing the catalog to **64 trophies** and **2,145** total points) waiting to be uncovered by curious operators, with the Platinum trophy progress automatically tracking the expanded list.
- Added a few extra vintage surprises and expanded synthesized 8-bit audio tucked quietly behind the CRT bezel—check the *Back of the Cartridge Manual* note in the Feature Guides if you need a nudge (zero impact on routine sync, catalog, or export workflows).

## [1.9.1] - 2026-11-18

- Added a **release-level fast-skip** before fetching release HTML pages during Full Sync and Incremental Sync: releases already marked `Downloaded` in SQLite whose files are verified on disk (`size > 0`), whose upstream WordPress `modified_gmt` has not advanced, and whose policy-eligible `downloadHints` are already mirrored are skipped immediately without hitting RetroGameTalk or spamming per-file verification logs (reporting one concise per-console summary count instead).
- Added a **file-level pre-check** inside release page processing so when an updated or partially downloaded release *is* inspected, individual files already marked `Downloaded` and verified on disk are skipped before calling `downloadReleaseFile()`—eliminating unnecessary `downloading` status flicker, dummy transfer workers, and repetitive `[info]` logs while still catching deleted files, upstream updates, and widened Release Type filters.

## [1.9.0] - 2026-11-18

- Added a console-inspired **Trophy & Achievements System** featuring **60 trophies** across Bronze (`15 pts`), Silver (`30 pts`), Gold (`90 pts`), and Platinum (`180 pts`) tiers spanning preservation milestones, console & era collecting, catalog curation, handheld SD card exporting, CRT Display Studio tuning, homelab resilience, and a handful of hidden secrets waiting to be discovered.
- Added persistent SQLite achievement tracking (automatic schema migration `v19`) with silent baseline catch-up for existing mirrored libraries and zero passive unlocks on first launch, ensuring no jarring popup storm on startup while staying synced across browsers and unattended cron syncs via real-time SSE (`achievement_unlocked`).
- Added console-style bottom-right trophy unlock notifications with tier-distinct synthesized Web Audio chimes, sequential display with burst coalescing (`4+` simultaneous unlocks summarize cleanly), and click-to-inspect navigation.
- Added a compact Trophy counter button in the top header opening a smooth slide-over **Trophy Case Drawer** with completion progress, tier counts, search and category/status filtering, per-milestone progress bars, optional hint reveals for hidden trophies, and inline SFX Mute and Quiet Mode toggles.

## [1.8.0] - 2026-11-18

- Tucked a few hidden retro-gaming surprises beneath the CRT control console for curious operators to discover (zero impact on routine sync, catalog, or export workflows).
- Added a subtle "Back of the Cartridge Manual" hint inside the Feature Guides documentation for anyone looking to uncover what's hiding inside the cabinet.

## [1.7.6] - 2026-11-18

- Updated default `image.tag` in `k8s/charts/retrogametalk-sync/values.yaml` to empty so Helm chart deployments automatically resolve to `Chart.AppVersion` instead of `main`.
- Expanded `.github/workflows/docker-publish.yml` GitHub Release notes with a `Published Artifacts` section listing the multi-arch GHCR container image, optional Docker Hub mirror, GHCR OCI Helm chart reference, and `.tgz` chart archive, and automatically attach `retrogametalk-sync-<version>.tgz` as a downloadable GitHub Release asset.
- Documented GitHub Release artifact manifest and Helm `values.yaml` version-bump rules in `AGENTS.md` for future packages and artifacts.

## [1.7.5] - 2026-11-18

- Added smooth, mellow slide-over open and close transitions to `GameDetailDrawer` (`cubic-bezier(0.22, 1, 0.36, 1)` compositor-only glide from the right paired with a soft backdrop fade), retaining the last rendered item snapshot during close and supporting interruptible mid-close re-opening.
- Added subtle directional `Prev`/`Next` item crossfades (`±14px` horizontal settle + opacity dissolve) inside the open drawer header and body while keeping outer drawer chrome and navigation controls anchored.
- Retained a shorter, gentler drawer transition when Living UI Motion is set to `Off`, while honoring OS `prefers-reduced-motion: reduce` with zero spatial slide and a brief `100ms` fade.

## [1.7.4] - 2026-11-18

- Preserved Worker 0's active initial 206 stream when sibling multi-chunk workers hit a mirror-only `HTTP 503` by isolating sibling connections on a dedicated `AbortController`, capping the host to `1x`, and letting the primary slice finish cleanly before continuing sequentially.
- Prevented post-burst mirror `HTTP 503` cooldown tails from poisoning global AIMD pacing by keeping recovery retries on bounded progressive local settles (up to 20s in `AdaptiveRateLimiter.recordThrottle`) without escalating `currentDelayMs` or `rateLimitHits` unless `HTTP 429` or `Retry-After` is received.
- Fixed the off-by-one `Wave throttle N+1/N` log on retry exhaustion, eliminated duplicate cooldown waits when handing off to stream resume, and corrected log copy to distinguish initial multi-chunk step-downs from subsequent `1x` retries.

## [1.7.3] - 2026-11-18

- Replaced the overstated `80+ CONSOLES` spec in `docs/assets/logo-banner.svg` with `OFFLINE CATALOG`, and corrected `80+` console count copy across `README.md` and feature documentation to an accurate `30+ classic consoles and handhelds`.

## [1.7.2] - 2026-11-18

- Trimmed trailing `• AMD64 + ARM64` text from the `docs/assets/logo-banner.svg` footer spec line so the banner typography fits comfortably within the hardware frame without overhanging the right edge.
- Added a prominent `[!WARNING]` banner at the top of `README.md` notifying readers that documentation is a work-in-progress and not all documented install paths are fully implemented or tested yet.

## [1.7.1] - 2026-11-18

- Replaced QEMU user-mode emulation in `.github/workflows/docker-publish.yml` (which hit `SIGILL` on `linux/arm64`) with a native GitHub Actions build matrix (`ubuntu-24.04` for `linux/amd64` + `ubuntu-24.04-arm` for `linux/arm64`) pushing by digest with per-architecture GHA caches, followed by a `merge` job using `docker buildx imagetools create` to assemble multi-arch GHCR and gated Docker Hub manifests.

## [1.7.0] - 2026-11-18

- Redesigned `README.md` into a mature open-source project front page featuring custom CRT cartridge banner/icon vector assets (`docs/assets/logo-banner.svg`, `docs/assets/icon.svg`), overview, target audience personas, key capabilities, 2-minute Quick Start, platform deployment matrix, configuration summary, architecture diagram, publishing roadmap, and explicit `TODO` placeholders for external screenshots/license/community links.
- Added comprehensive, self-contained deployment documentation under `/docs/deploy/` (`README.md`, `docker.md`, `docker-compose.md`, `portainer-and-dockge.md`, `proxmox-lxc.md`, `truenas-scale.md`, `unraid.md`, and `kubernetes-helm.md`) covering storage contracts, all runtime environment variables, and platform-specific install/upgrade/troubleshooting workflows.
- Staged ready-to-use deployment templates (`docker-compose.yml` defaulting to GHCR multi-arch image, `deploy/truenas/docker-compose.yaml`, and Unraid `deploy/unraid/retrogametalk-sync.xml` + `ca_profile.xml`) and enriched `Dockerfile` OCI labels.
- Upgraded `.github/workflows/docker-publish.yml` with a template/Helm `validate` job, QEMU + Buildx multi-architecture builds (`linux/amd64,linux/arm64`), SBOM and provenance attestations, OCI Helm chart publishing (`oci://ghcr.io/<owner>/charts/retrogametalk-sync`), and secret-gated Docker Hub mirroring (`DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN`).

## [1.6.0] - 2026-11-18

- Added automatic background detail hydration (`POST /api/items/:id/metadata?lazy=1`) and progressive per-screenshot lazy caching (`GET /api/items/:id/asset?kind=screenshot&index=N&lazy=1`) when opening any Catalog item in `GameDetailDrawer`, preserving fast WordPress REST catalog indexing while loading full screenshots, specs, stats, and release notes on demand without creating folders in the download directory for un-downloaded releases.
- Added mellow CRT skeleton placeholders (`.crt-skeleton` / `.crt-skeleton-bar`, synchronized with Living UI Motion and `prefers-reduced-motion`) across Cover Art, Screenshots, Game Information specs, Included Downloads (including `downloadHints` preview & direct queue action), and Release Notes while lazy details and images dissolve cleanly into view.
- Hardened metadata merging (`mergeCatalogReleaseDetailMetadata` and `upsertIndexedWpRelease`) with `detailHydrated` tracking so subsequent background WordPress re-indexing preserves HTML-discovered screenshots, specs, stats, and descriptions.

## [1.5.5] - 2026-11-18

- Separated the Catalog quick-filter toggle groups (**`Downloaded` / `Not Downloaded`** and **`Installed` / `Not Installed`**) and the **Sort** dropdown onto their own dedicated toolbar row below the Search box and metadata filter dropdowns so quick actions remain cleanly separated across all viewport widths and zoom levels.

## [1.5.4] - 2026-11-18

- Simplified the Catalog **`Status`** dropdown by removing the redundant `Available (Not Downloaded)` and `Downloaded` options now handled directly by the **`Downloaded (N)`** and **`Not Downloaded (N)`** toolbar toggle buttons, leaving `Status` focused cleanly on granular troubleshooting and in-flight states (`Needs Attention`, `Partial`, `Failed`, plus active `Queued`/`Downloading`).
- Promoted **`downloadedFilter`** (`'all' | 'only' | 'exclude'`) to a first-class query and persistence parameter alongside `installedFilter` across `/api/items`, `/api/items/ids`, `/api/items/download`, and SQLite facet queries, with seamless migration of legacy `localStorage` status presets.

## [1.5.3] - 2026-11-18

- Fixed Catalog box-art thumbnails and icons disappearing to empty placeholders after clicking the UI **Refresh** button in both Table and Box-Art Grid views (eliminated the mount-time `useEffect` race that reset `loaded` to `false` after browser-cached `<img>` `onLoad` fired, added synchronous `img.complete` detection via `useLayoutEffect`, and dropped conflicting `loading="lazy"` on `IntersectionObserver`-gated covers).
- Upgraded manual Catalog **Refresh** to refresh items, facets, and failed cover retries in place (`softRefresh`) with a smooth spinning button icon instead of blanking the visible catalog into skeleton rows.

## [1.5.2] - 2026-11-18

- Added symmetric **`Downloaded (N)`** and **`Not Downloaded (N)`** quick-filter toggle buttons to the Catalog toolbar alongside **`Installed (N)`** and **`Not Installed (N)`** (`Downloaded` in phosphor green, `Not Downloaded` in amber).
- Added context-aware server facet aggregation (`facets.counts.downloaded`) in `queryRepositoryItems` so both Download quick-filter counters live-update against active Search, Systems, metadata facets, and Install filters while ignoring `status`.
- Kept the **`Status`** multi-select dropdown and active filter strip bidirectionally synchronized with the Download quick-toggles (covering all un-downloaded states—`Available`, `Partial`, `Failed`, `Queued`, `Downloading`—and suppressing zero-count transient rows when stepping out to granular selections).

## [1.5.1] - 2026-11-18

- Quieted the Sync Status header into a steady `Syncing` readout that consistently keeps the human-readable **Catalog Game Title** framed in the Living UI CRT highlight from release warm-up through download completion and inter-file handoffs (eliminating `Inspecting` / `Downloading` verb flipping and raw `.zip` filename swaps).
- Propagated `itemTitle` on live `ActiveTransferState` snapshots and defaulted the active transfer bay to one jitter-free **Combined** progress bar (`%`, aggregate size/speed, and `Details` toggle).
- Moved raw archive filenames (`system / filename.zip`), worker/chunk/file-index telemetry, `Resumed` flags, and per-file parallel worker progress bars into a smooth `.crt-accordion-grid` **Transfer Details** drawer that starts collapsed on every visit.

## [1.5.0] - 2026-11-18

- Added an interactive D3-powered **Stats** panel inside **Catalog** (`Indexed Catalog` | `Stats` | `Local Disk Tree`) backed by `GET /api/catalog/stats`, visualizing cumulative **Repository Growth** (`14D` / `30D` / `90D` / `ALL`, Titles vs Storage), **Download Trends** (30-day velocity with 7-day moving average & run throughput), and **System-Specific Library Coverage** with one-click console filtering.
- Added complementary Catalog telemetry panels: a **Release Composition** interactive D3 donut breakdown (`ROM Types`, `Regions`, `Languages`, `Sources`) and an **Archive Size Profile & Storage Forecast** D3 histogram comparing mirrored vs un-downloaded sizes against host disk headroom.
- Expanded the Sync overview **Telemetry Deck** with two additional panels: **Index** (catalog coverage & active download queue proportions across consoles) and **Health** (rolling HTTP 200 success rate vs `429/503` throttle resilience).

## [1.4.0] - 2026-11-18

- Decoupled catalog discovery from ROM archive downloading via a pauseable WordPress REST background **Catalog Indexer** (targeted consoles first upon authentication, with one-click expansion to all remaining consoles).
- Introduced first-class `available` release status, estimated archive size hints (`~Est. Size`), and SQLite schema migration `v18` (`auto_download_new_releases`, `system_index_state_json`, `size_is_estimated`) while keeping un-downloaded entries separate from mirrored totals and failure counters.
- Added viewport-driven lazy cover artwork caching (`GET /api/items/:id/asset?kind=cover&lazy=1`) under bounded concurrency with smooth CSS opacity fades inside fixed `aspect-[3/4]` frames and zero-layout shift.
- Enabled single-click `Download`, multi-select `Queue Downloads (N)`, and bulk `Download Filtered` / `Download All` confirmation flows backed by `POST /api/items/download` and `POST /api/items/:id/download-queue`.
- Added the `Auto-Download` vs `Index Only` scheduled incremental behavior toggle in Sync Rules and Living UI Motion-synchronized Catalog Indexer progress strips.

## [1.3.1] - 2026-11-18

- Redesigned the Sync Status header on the Sync overview into a cohesive two-tier layout separating global run/sync-type and a compact high-contrast `system · progress` context block from the active target/file readout.
- Unified action prefix typography (`Standby`, `Enumerating`, `Checking`, `Inspecting`, `Scanning`, `Retrying`, `Downloading`) across all run phases and preserved active system progress counts smoothly across download transitions while keeping the CRT-framed downloading filename as the focal anchor.

## [1.3.0] - 2026-11-17

- Fixed exponential Adaptive Request Delay runaway by deduplicating overlapping throttle bursts within cooldown/2.5s windows, isolating mirror multi-connection `/503.html` rejections from global WordPress API pacing, and accelerating healthy AIMD delay recovery.
- Revised traffic-shaping defaults and pacing presets (`1x` single-stream download default, `32 MiB` chunk threshold, safer `Balanced` `750ms` and `Brisk` `650ms` floors) backed by SQLite migration `v17`, plus `60m` host cap memory, direct `1x` step-down, and per-mirror stream serialization for throttled mirrors.

## [1.2.1] - 2026-11-17

- Replaced the active downloading filename underline in the main Sync Status header with a full `1px` crisp CRT frame (`3px` corners) and an unclipped, GPU-composited breathing perimeter halo that scales cleanly across Living UI Motion levels (`off`, `low`, `medium`, `high`, and `ultra`) and `prefers-reduced-motion`.

## [1.2.0] - 2026-11-17

- Highlighted the active downloading game filename in the main Sync Status header with tiered CRT phosphor Living UI Motion effects (`low`, `medium`, `high`, and `ultra`) and clean `off` / `prefers-reduced-motion` fallbacks.
- Exposed all concurrent parallel download transfers (`activeTransfers[]`) from the orchestrator status and SSE `transfer` stream, keeping `currentPhase` synchronized as parallel workers complete.
- Added a `Per File (N)` / `Combined` segmented toggle in the Sync Overview transfer bay (persisted in `localStorage`) so users can switch between a combined primary view and individual progress bars for each parallel download.

## [1.1.1] - 2026-11-17

- Fixed multi-chunk downloads tripping over mirror connection-limit redirects (e.g., `/503.html` served as `HTTP 200` `text/html`) instead of treating them as upstream rate/concurrency limits.
- Preserved `.part` progress on HTML/throttle slice errors, automatically stepped down chunk concurrency (`4 -> 2 -> 1`) and learned per-mirror chunk caps (`15m` TTL), coalesced single-worker fallback to one sequential `Range` stream, and prevented `503` throttles from triggering false re-login cycles.

## [1.1.0] - 2026-11-17

- Added segmented multi-chunk HTTP `Range` downloads with single-probe optimization (`Range: bytes=0-<threshold-1>`) and pre-allocated random-access `.part` assembly for large archives.
- Added crash- and retry-safe `.part.meta.json` resume checkpointing with `If-Range` validator verification and automatic `HTTP 200` / `416` fallbacks.
- Coordinated shared `AdaptiveRateLimiter` `429`/`503` cooldowns across all chunk workers (aborting sibling chunks immediately on throttle and stepping down concurrency on retry).
- Wired `maxConcurrency` to bounded parallel worker pools across sync downloads, retry queues, release inspections, and artwork mirroring, with live chunk/worker telemetry.
- Added configurable chunk connections (`1–4`, default `3`) and size threshold (`4–64 MiB`, default `8 MiB`) in System Settings (`SCRAPER_DOWNLOAD_CHUNK_CONCURRENCY` / `SCRAPER_DOWNLOAD_CHUNK_MIN_SIZE_MB`) backed by SQLite migration `v16`.

## [1.0.5] - 2026-11-17

- Added `CHANGELOG.md`-backed release note generation to the GitHub Release CI job so every `1.x.y` release publishes a concise summary of changes (with commit-log fallback and full changelog compare link).
- Updated repository conventions and release documentation to maintain a synchronized changelog entry on each release bump.

## [1.0.4] - 2026-11-17

- Added compiled `dist` bundle modification-time fallback for `status.build.builtAt` when `BUILT_AT` and `.git` history are absent.
- Refined footer build tooltip labeling to display `Released` strictly for SemVer tags and `Built` for branches, pull requests, and non-SemVer builds.

## [1.0.3] - 2026-11-17

- Synchronized Helm `Chart.yaml` packaging `version` alongside `appVersion` and `package.json` `"version"` for 1:1 Git-tag deployments.
- Enforced three-way SemVer parity validation in the GitHub Actions `release` workflow gate.

## [1.0.2] - 2026-11-17

- Added `GIT_REF` Docker build argument, runtime environment variable, and `status.build.gitRef` status field decoupled from `APP_VERSION`.
- Added host-aware Git ref URL routing so SemVer/tag refs link directly to GitHub Releases (`/releases/tag/...`), branches link to trees, and pull requests link to PR pages across GitHub, GitLab, Gitea/Codeberg, and Bitbucket.

## [1.0.1] - 2026-11-17

- Propagated `BUILT_AT` timestamps through CI, Docker OCI `org.opencontainers.image.created` labels, git commit fallback, and `/api/status`.
- Upgraded the footer version and revision links with a CRT `[role="tooltip"]` popover displaying localized build/release timestamps and relative age.

## [1.0.0] - 2026-11-17

- Established bare `1.x.y` SemVer git tags, GitHub Releases, and GHCR container publishing automation (`package.json`, `Chart.yaml`, and CI pipeline).
- Canonicalized console slugs to public URL slugs with startup SQLite migration (`v15`) and alias-aware filtering.
