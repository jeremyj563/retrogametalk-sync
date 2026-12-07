---
title: Sync Hero Progress & Speed Hierarchy Redesign
status: implemented
created_at: 2026-12-07T03:13:28Z
implemented_at: 2026-12-07T03:24:00Z
---

# Sync Hero Progress & Speed Hierarchy Redesign

Redesign the main **Sync** overview hero card so a first-time user can immediately read the two most important live metrics at a glance—**overall run/queue progress** and **total aggregated download speed**—without competing duplicate progress bars across the release deck and expandable details drawer.

## User Review & Critical Decisions

- **Confirmed — Primary Overall Progress Bar**: The single dominant progress bar at the top of the Sync card represents **overall run / queue progress** (e.g., `71 of 3,569 games · 2.0%` or current console scan progress during discovery).
- **Confirmed — Hero Aggregated Speed Readout**: Total combined download throughput (e.g., `987 KB/s` or `14.2 MB/s`) sits in a **large, high-contrast display readout at the top-right** of the Sync hero card, paired with a quiet subtitle (`Total speed · 2 active · 6 chunks`).
- **Confirmed — Deck + Compact Recessed Details**: Keep the **fanned Parallel Release Deck** for currently downloading games, remove the redundant middle "Combined progress" bar, and transform the **Details** drawer into a **compact, recessed, bar-free tabular breakdown** of active workers and files.
- **Edge-Case Defaults**:
  - *Large-queue precision*: When overall progress is between `0.1%` and `9.9%` (common on multi-thousand-game queues like `71 / 3,569`), show one decimal place (`2.0%`) so progress visibly ticks forward; show whole percentages at `10%+` (`42%`, `100%`) and `<0.1%` for non-zero sub-tenth ratios.
  - *Single-release runs (`1 of 1`)*: When a run has only 1 target item (e.g., retrying or downloading a single game), feed the live byte transfer percentage into the primary bar so it progresses smoothly from `0%` to `100%` instead of jumping straight from `0%` to `100%` on completion.
  - *Zero-speed / negotiating moments*: While workers are connecting or waiting on rate pacing (`0 B/s`), hold the hero readout's reserved width with a calm muted status (`Connecting…` or `Scanning…`) so nothing shifts horizontally.

---

## 1. Overview & Core Concept

- **What It Does**: Establishes a strict 3-tier visual hierarchy inside the Sync hero panel:
  1. **Run Command & Telemetry Band (Top)** — Live status, run label, dominant **Overall Progress Bar**, and large **Total Download Speed** readout.
  2. **Currently Downloading Stage (Middle)** — The fanned **Parallel Release Deck** (or Single-Release Hero Showcase) showing box art and per-game progress, visually lighter than the overall run bar.
  3. **Active Transfer Summary & Recessed Breakdown (Bottom)** — A clean one-line active batch summary (`Active batch: 466 MB / 573 MB (81%) · 2 workers · 6 chunks`) with the **Details** toggle opening a recessed, bar-free table of every active worker/file.
- **Target Audience / Persona**: Both first-time users opening Sync for the very first time (who need immediate plain-English answers to *"How far along is the whole sync?"* and *"How fast is it downloading right now?"*) and power users who open **Details** to inspect parallel workers, chunk counts, and per-file throughput.
- **Key Value**: Eliminates the "four identical progress bars" problem where active-batch progress (`81%`), individual card bars (`95%`, `71%`), and drawer bars all competed visually while overall queue progress (`71/3569`) and total speed (`987 KB/s`) were buried in tiny 12px inline text.

---

## 2. User Experience & Visual Design

### Visual Blueprint of the Redesigned Sync Hero Card

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│  Sync Active · Run #150 · Download Queue · psx-iso              987 KB/s         │
│  382m 13s elapsed · 89 downloaded · ~2.5 TB left     Total speed · 2 active · 6c │
│                                                                                  │
│  Overall queue progress                                  71 of 3,569 games  2.0% │
│  █████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ │
├──────────────────────────────────────────────────────────────────────────────────┤
│  Downloading now (2) · Click peeking card to flip                   <  1 / 2  >  │
│  ┌───────────────────────────────────────────────┐ ┌───────────────────────────┐ │
│  │ [Art] Bust-A-Move 2: Arcade Edition  Inspect↗ │ │ [Art] Rurouni Kenshin...  │ │
│  │       psx-iso · 3 chunks · 237/249 MB         │ │       psx-iso             │ │
│  │       485 KB/s                           95%  │ │       71%       502 KB/s  │ │
│  │       ──────────────────────────────────────  │ │       ──────────────────  │ │
│  └───────────────────────────────────────────────┘ └───────────────────────────┘ │
│                                                                                  │
│  Active batch: 466 MB / 573 MB (81%) · 2 workers · 6 chunks         [Details ▴]  │
│  ┌────────────────────────────────────────────────────────────────────────────┐  │
│  │  SYSTEM / FILE                         WORKERS      PROGRESS      SPEED  % │  │
│  │  • psx-iso / Bust-A-Move 2...7z       2w · 3ch   237 / 249 MB  485 KB/s 95%│  │
│  │    psx-iso / Rurouni Kenshin...7z     2w · 3ch   228 / 323 MB  502 KB/s 71%│  │
│  └────────────────────────────────────────────────────────────────────────────┘  │
├──────────────────────────────────────────────────────────────────────────────────┤
│  Next Schedule     Incremental Cutoff       Type Filter           Target Consoles│
└──────────────────────────────────────────────────────────────────────────────────┘
```

### Visual Identity & Typography

- **Primary Overall Bar**: `h-2.5` (`10px`) tall track with bright phosphor fill (amber in Dry Run) and optional speed-wave sheen.
- **Secondary Deck Card Bars & Single-Release Track**: Slim `h-1` (`4px`) muted-to-phosphor tracks so the primary overall bar is unmistakably the dominant gauge.
- **Hero Speed Readout**: `font-display`, bold `24px–28px`, strict `tabular-nums`, right-aligned with reserved minimum width (`min-w-[9ch]`) to prevent jitter as speeds fluctuate.
- **Details Breakdown Table**: Recessed container (`bg-crt-bg/55`, `border-crt-border/70`) with zero horizontal bars and semantic aligned columns (`System / File`, `Workers`, `Progress`, `Speed`, `%`).

---

## 3. Architecture & Verification

- **Pure Helper (`src/utils/syncStatusPhase.ts`)**: `deriveOverallSyncProgress` and `formatOverallSyncPct` unify structured `runProgress`, fallback ratio / `System N/M · WP A/B` scan strings, single-item live byte blending, post-transfer hold continuity, and indeterminate discovery/stopping phases.
- **UI Components (`src/components/OverviewPanel.tsx`, `src/components/ParallelReleaseDeck.tsx`)**: Zero backend changes required—consumes existing SSE status snapshots (`activeRun`, `runProgress`, `activeTransfers`, `queueDiskProjection`).
- **Tests (`tests/syncStatusPhase.test.ts`)**: Covers `formatOverallSyncPct` and `deriveOverallSyncProgress` across multi-thousand queues, single-item transfer blending, system-scope runs, console pagination scans, authenticating/stopping phases, and idle standby.
