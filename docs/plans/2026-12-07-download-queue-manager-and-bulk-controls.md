---
title: Download Queue Manager & Bulk Queue Controls
status: implemented
created_at: 2026-12-07T19:22:17Z
implemented_at: 2026-12-08T00:15:00Z
---

# Download Queue Manager & Bulk Queue Controls

Manage large download queues (3,000+ releases) directly from the Sync screen via a dedicated **Queue Manager Drawer** and from the **Catalog** bulk selection toolbar—supporting fast filtering by system, keyword, or largest size, **Promote to Download Next**, bulk **Remove from Queue** with an opt-in **Ignore in Auto-Sync** toggle, and bulk **Auto-Sync Override** controls (`Ignore`, `Pin`, `Default`).

> [!IMPORTANT]
> **User Review & Critical Decisions**
>
> Confirmed choices from our scoping conversation:
> - **Entry Points**: Both a dedicated **Queue Manager** drawer accessible from the **Sync** screen and expanded **Catalog** bulk selection actions.
> - **Queue Actions & Discovery**: **Promote to Download Next**, filtering/sorting by **system, keyword, or largest size**, and **bulk Auto-Sync overrides** (`Ignore`, `Pin`, `Default`).
> - **Ignore Default**: The **"Also ignore in future Auto-Syncs"** checkbox when removing games from the queue starts **unchecked by default** (opt-in on confirmation).
>
> Proposed defaults included in this plan:
> - **Priority Persistence Across Pauses**: Promoted ("Up Next") releases stay prioritized even if you stop and later resume the queue or restart the container.
> - **Large Selection Scaling**: Selecting all matching items across pages (e.g., 2,000+ queued releases) is supported cleanly in batches so removing or updating an entire console's queued entries remains fast and responsive.

---

## 1. Overview & Core Concept

When a full or rule-based sync queues thousands of releases across dozens of consoles, users often spot entire systems, oversized multi-disc archives, or specific titles they want to skip—or a handful of favorites they want downloaded right away without waiting behind 3,000 other games.

This update introduces two complementary workflows backed by shared queue-control APIs:

1. **Queue Manager Drawer (from Sync)**: A focused, high-density slide-over drawer opened directly from the Sync hero card (both while downloading and while a queue is paused). It shows active downloads and waiting releases in real queue order, lets users filter by console, keyword, or largest size, promote chosen games to the front of the queue, and remove or override single items or thousands of matching items at once.
2. **Catalog Bulk Queue & Override Controls**: Expands the Catalog selection bar so selecting queued or downloading titles exposes direct **Promote to Next (N)** and **Remove from Queue (N)** actions (with the same opt-in Ignore checkbox) alongside a dedicated top-level **Auto-Sync** override selector (`Ignore`, `Pin`, `Default`).

---

## 2. User Experience & Visual Design

### Visual & Aesthetic Direction
- **CRT Workbench Discipline**: Follows the existing dark CRT phosphor/amber palette, tabular monospace numerals for counts and sizes, crisp hairline dividers (`1px`), and zero decorative pill clutter on static metadata.
- **Scannable High-Density Rows**: Queue entries render in compact rows with subtle cover thumbnails, clear position/state text (`Downloading · 64%`, `Up Next`, `#42`), right-aligned estimated archive sizes, and unobtrusive inline actions.
- **Explicit Confirmation, Never Surprise Ignores**: Destructive queue removal uses a calm inline confirmation strip inside the action bar with **"Also ignore in future Auto-Syncs"** unchecked by default.

### Core User Workflows
1. **Opening the Queue Manager from Sync**: Clicking **Manage Queue (N)** from the active transfer bar, paused queue banner, or clickable queued count in Sync Rule Readiness opens the slide-over drawer.
2. **Finding & Pruning Large Sets of Queued Games**: Filter by keyword and console (with live queued counts), sort by `Queue Order`, `Largest Size First`, `Smallest Size First`, `Title A–Z`, or `Newest Submitted`, select items or **Select all matching (N)** across pages, and remove with opt-in Ignore.
3. **Promoting Games to Download Next**: Click **Up Next** on any waiting row or **Promote to Next (N)** in the bulk bar to move waiting releases to the priority front (persisted across pauses/restarts).
4. **Bulk Auto-Sync Overrides**: Both the Queue Manager bulk bar and Catalog selection toolbar expose a top-level **Auto-Sync** dropdown (`Ignore in Auto-Sync`, `Pin in Auto-Sync`, `Reset to Default`).

---

## 3. Technical Architecture & Data Strategy

- **SQLite Migration v35 (`download_queue_priority`)**: Adds nullable `queue_priority_at` column and index on `catalog_releases(status, queue_priority_at DESC, id ASC)`; automatically cleared when items leave `queued`/`downloading` status.
- **Chunked Transactional Bulk Operations**: Bulk queue removal (`POST /api/items/cancel-downloads`), promote-to-next (`POST /api/queue/promote`), and bulk sync-override (`POST /api/items/sync-override`) process multi-thousand ID batches in 500-ID chunks inside single SQLite transactions while coordinating live orchestrator queue order, active transfer abort controllers, and safe `.part`/sidecar cleanup inside `DOWNLOAD_DIR`.
- **Dedicated Live Queue Query APIs**: `GET /api/queue` and `GET /api/queue/ids` combine SQLite queued/downloading rows with live orchestrator active/priority/pending order so exact `queuePosition` (`#1..#N`) and live download percentages remain accurate under any filter or sort.
