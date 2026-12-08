---
title: Adaptive Burst Download Concurrency ("Bonus Threads")
status: implemented
created_at: 2026-12-08T03:35:00Z
implemented_at: 2026-12-08T03:52:00Z
---

# Adaptive Burst Download Concurrency ("Bonus Threads")

Automatically discover and harvest extra parallel download slots from RetroGameTalk during off-peak / high-headroom windows using polite AIMD congestion control and a throughput-efficiency gate—boosting queue drain speed when RGT allows 6–8+ streams while instantaneously stepping back down on the first sign of upstream pressure or flat bandwidth.

## User Review & Critical Decisions

> [!IMPORTANT]
> Confirm the following design choices before implementation:
> - **Opt-In with Safe Defaults**: Disabled by default (`adaptiveBurstEnabled: false`) or conservatively bounded (`base = maxConcurrency`, `burstMax = 8`, `maxTotalHttpStreams = 12`), editable in **System Settings → Request Pacing** with optional env-var lock support (`SCRAPER_ADAPTIVE_BURST_ENABLED`, `SCRAPER_ADAPTIVE_BURST_MAX`).
> - **Binary Downloads Only (Zero API Bursting)**: Bonus slots apply **strictly** to binary ROM mirror transfers (`downloadFileAtomic`), never to WordPress REST/HTML metadata indexing, link resolution, or user score sync—keeping the RGT web/API layer on the existing gentle `AdaptiveRateLimiter` pacing.
> - **Throughput-Efficiency Gate**: After probing `+1` bonus worker, require a real aggregate speed gain (`≥ +15%` sustained over a 30s evaluation window) to keep the slot. If total throughput stays flat, step back down immediately and enter a cooldown so we never hold extra server connections when RGT is throttling total IP bandwidth.
> - **Automatic Workers × Chunks Stream Budget**: Coordinate active file workers with `downloadChunkConcurrency` (dynamically tapering per-file Range chunks `3 → 2 → 1` as bonus file workers scale above baseline) so scaling to 6–8 parallel games never accidentally multiplies into 18–24 simultaneous HTTP streams.
> - **Optional Time-of-Day Headroom Memory**: Decide whether to persist a lightweight 24-hour UTC rolling success/throttle histogram in SQLite (`runtime_state_kv`) so the controller skips futile probes during historically congested hours and probes smoothly during quiet windows.

---

## 1. Overview & Core Concept

In practice, RetroGameTalk's download mirrors do not enforce a single static connection ceiling around the clock. During peak periods, 2–3 concurrent transfers is the comfortable sweet spot before upstream `503`/`429` connection caps kick in; during quiet or cached periods, RGT frequently sustains 6–8+ parallel downloads cleanly at much higher aggregate throughput.

A fixed `maxConcurrency` setting forces an awkward trade-off: setting it to `2–3` leaves substantial speed on the table during multi-thousand-game queues, while setting it to `8` risks continuous `503`/`429` throttling and wasted retry cycles whenever RGT tightens up.

### Core Outcomes
1. **Self-Tuning Bonus Slots**: Start every download run at the user's configured baseline `maxConcurrency` (e.g., `2–3`), and cautiously probe `+1` worker up to `adaptiveBurstMax` (e.g., `8`) only while transfers are completely error-free and queue work remains.
2. **Respectful, Efficiency-Verified Scaling**: Prove each bonus slot actually increases aggregate `MB/s` before keeping it—preventing pointless connection fan-out against per-IP bandwidth caps.
3. **Instant, Non-Destructive Backoff**: On any mirror `429`/`503`, timeout, or socket reset, drop the concurrency target immediately (multiplicative decrease) with exponential probe cooldown (`5m → 15m → 30m`), while letting already-active files finish gracefully without aborting partial progress.
4. **Per-Host Awareness & Stream Budgeting**: Track mirror pressure per download hostname so a single busy mirror host doesn't permanently stall another, and cap total concurrent HTTP streams (`workers × chunks`) cleanly.

---

## 2. User Experience & Visual Design

### System Settings → Request Pacing (`SystemSettingsPanel.tsx`)
- Inside the existing **Request Pacing & Concurrency** card (alongside `Parallel Downloads` and `Chunk Acceleration`):
  - Add a clean toggle: **Adaptive Bonus Threads (Auto-Burst)**.
  - When enabled, reveal two concise controls:
    - **Burst Ceiling**: slider/stepper from `maxConcurrency + 1` up to `8` (default `6` or `8`), labeled `Base 3 → up to 8 parallel files`.
    - **Stream Budget Behavior**: automatic chunk tapering summary (`Automatically trims Range chunks 3→2→1 when bursting so total HTTP streams stay ≤ 12`).
  - Keep advanced tuning parameters (probe interval, min throughput gain %, cooldown bounds) hidden behind sane tested defaults to preserve zero-clutter settings.

### Sync Hero & Telemetry Visibility (`OverviewPanel.tsx`)
- Keep the main Sync hero calm and minimal—no noisy status banners:
  - In the existing subtitle (`Total speed · 6 active · 8 chunks`), when bonus threads are active above baseline, subtly reflect it via tooltip or quiet inline notation (e.g., `6 active (3 base + 3 bonus)` inside the expandable **Details** header or tooltip on the active count).
  - In **Activity Log** (debug/info level), log concise state transitions (`[AdaptiveBurst] +1 bonus slot (3 → 4): throughput +28% (2.1 → 2.7 MB/s)` or `[AdaptiveBurst] Mirror 503 on cdn.example: stepping target 6 → 3 (cooldown 5m)`).

---

## 3. Architecture & Technical Approach

```
┌────────────────────────────────────────────────────────────────────────┐
│           AdaptiveConcurrencyController (src/server/adaptiveBurst.ts)  │
│  State:                                                                │
│   • baseWorkers (liveCfg.maxConcurrency)                               │
│   • maxBurstWorkers (liveCfg.adaptiveBurstMax, 2..8)                   │
│   • currentTargetWorkers (starts at baseWorkers)                       │
│   • phase: 'steady' | 'probing' | 'cooldown' | 'saturated'             │
│   • probeBaselineBps, probeStartedAt, cooldownUntilMs, backoffLevel    │
│   • perHostThrottleState: Map<hostname, { hits, cooldownUntilMs }>     │
│                                                                        │
│  Inputs (wired from orchestrator & rgtClient):                         │
│   • sampleThroughput(totalActiveBps, activeWorkers, queuedRemaining)   │
│   • recordMirrorThrottle(host, statusCode, retryAfterSec?)             │
│   • recordTransferError(host, reason)                                  │
│   • recordTransferComplete(host, bytes, durationMs)                    │
│                                                                        │
│  Outputs:                                                              │
│   • getEffectiveWorkerLimit()     -> replaces static maxConcurrency    │
│   • getEffectiveChunkCount(size)  -> tapers chunks as bonus slots grow │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│      Orchestrator Dynamic Worker Pool & RGT Client Integration         │
│  • Existing dynamic concurrency callbacks in orchestrator.ts read      │
│    adaptiveBurst.getEffectiveWorkerLimit() (live mid-run scaling!)     │
│  • Staggered worker launch jitter (1.0–2.0s) when scaling up +1        │
│  • Mirror 503/429 events (already isolated via escalateGlobalDelay:    │
│    false in AdaptiveRateLimiter) feed directly into recordMirrorThrottle│
│  • Optional 24-bucket UTC headroom map persisted in runtime_state_kv   │
└────────────────────────────────────────────────────────────────────────┘
```

### AIMD + Throughput-Efficiency State Machine
1. **Steady (`currentTargetWorkers >= baseWorkers`)**:
   - Wait for a clean stability window (`90s` with zero mirror throttles/errors, `activeWorkers === currentTargetWorkers`, and queued items remaining).
   - Capture 15-second moving-average `probeBaselineBps`.
   - Increment `currentTargetWorkers += 1`, enter `probing`, launch the new worker after a `1–2s` jitter delay.
2. **Probing (`30s` evaluation window)**:
   - Measure 15-second moving-average `probeResultBps` once the bonus worker is actively streaming (skipping idle/warm-up seconds so small-file turnarounds don't distort the math).
   - **Pass (`probeResultBps >= probeBaselineBps * 1.15`)**: Keep the new slot, reset `backoffLevel = 0`, return to `steady`.
   - **Flat / Saturated (`probeResultBps < probeBaselineBps * 1.15`)**: Decrement `currentTargetWorkers -= 1`, enter `saturated` cooldown (`10m`) so we don't keep poking an IP-bandwidth-capped link.
   - **Small-File Exemption**: When the queue consists mostly of tiny ROMs (<5 MB, where per-file download finishes in <2s and latency dominates over sustained throughput), fall back to **completions-per-minute** gain (`≥ +15%`) instead of raw instantaneous `MB/s`.
3. **Instant Throttle Backoff (Any State)**:
   - On any `429`, `503`, or connection reset from a download mirror:
     - Deduplicate overlapping sibling rejections within a `3s` burst window (matching `AdaptiveRateLimiter`'s existing burst-coalescing pattern).
     - Multiplicatively decrease target: `nextTarget = Math.max(baseWorkers, Math.floor(currentTargetWorkers / 2))` (or `baseWorkers` if already near base).
     - Escalate probe cooldown exponentially: `5m → 15m → 30m → 60m` (capped at 60m, reset after 30 minutes of clean operation).
     - Never abort in-flight files; let active workers finish naturally while holding new dispatches until `activeWorkers < currentTargetWorkers`.

### Workers × Chunks Stream Budget
- Define a soft combined stream cap: `streamBudget = Math.max(baseWorkers * configuredChunks, maxBurstWorkers)`.
- When `currentTargetWorkers <= baseWorkers`: use the user's full `downloadChunkConcurrency` (e.g., `3` chunks for files `≥ downloadChunkMinSizeMb`).
- When bursting above `baseWorkers`: compute `effectiveChunks = Math.max(1, Math.min(configuredChunks, Math.floor(streamBudget / currentTargetWorkers)))`.
  - Example (`base=3, chunks=3, burstMax=8, streamBudget=12`):
    - `3 workers` → `3 chunks` (9 streams)
    - `4 workers` → `3 chunks` (12 streams)
    - `5–6 workers` → `2 chunks` (10–12 streams)
    - `7–8 workers` → `1 chunk` (7–8 streams — pure parallel files!)

### Persistence & Config Backup
- Add additive SQLite columns on `scraper_config`:
  - `adaptive_burst_enabled INTEGER NOT NULL DEFAULT 0`
  - `adaptive_burst_max INTEGER NOT NULL DEFAULT 6`
- Include both fields in `GET/PUT /api/config`, env-var override inspection, and Config Backup/Restore JSON.
- Optionally store the lightweight 24-hour UTC headroom histogram under `runtime_state_kv` (`adaptive_burst_hourly_profile_v1`)—requiring zero new tables.

---

## 4. Verification Plan
- Unit tests (`tests/adaptiveBurst.test.ts`) with deterministic injected clock covering:
  - Clean ramp from `base=2` → `3` → `4` when aggregate throughput grows `≥ +15%`.
  - Saturation detection stepping back `-1` and pausing probes when throughput stays flat.
  - Small-file completions/min fallback when average file size is tiny.
  - Immediate multiplicative decrease + burst-coalesced exponential cooldown on `429`/`503` without aborting active transfers.
  - `getEffectiveChunkCount` tapering (`3 → 2 → 1`) to strictly respect the total HTTP stream budget.
  - Zero impact on WordPress metadata/API pacing (`AdaptiveRateLimiter` global delay remains decoupled).
- Config & Backup/Restore round-trip test for `adaptiveBurstEnabled` and `adaptiveBurstMax`.
- Live queue soak check confirming smooth mid-run ramp-up and graceful step-down without stalled workers or orphaned `.part` files.
