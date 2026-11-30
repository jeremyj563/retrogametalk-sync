---
title: Multi-Device Game Update Tracking
status: implemented
created_at: 2026-11-30T04:11:22Z
implemented_at: 2026-11-30T04:17:00Z
---

# Multi-Device Game Update Tracking

Make game update detection, counting, filtering, and status badges genuinely device-aware across the entire app so updating one handheld or SD card never hides pending updates on your other devices.

## User Review & Critical Decisions

- **Confirmed Decision 1 — Contextual Sidebar Badge**: When a storage device is mounted, the sidebar drive bay shows the pending update count strictly for the **mounted device** (with one-click **Update All** and a scoped filter link). When in standby (no device mounted), the sidebar **Updates Available** badge counts unique games that are outdated on **any active device**.
- **Confirmed Decision 2 — Archived Devices Excluded Globally**: Archived devices are excluded from global standby counts, **Any Device** catalog filters, and fleet-wide card badges so retired cards never create permanent alert noise. Their history remains intact and their own updates are still visible when you explicitly filter by or inspect an archived device.
- **Confirmed Decision 3 — Multi-Device Surface Coverage**:
  1. Per-device update counts and a one-click **View Updates** filter shortcut inside the **Storage Devices** drawer.
  2. Per-device **Update ready** / **Update on RGT** / **Up to date** status indicators beside every device entry in **Game Details**.
  3. Outdated device names surfaced directly on **Catalog** row and card update badges in **Any Device** mode.

## Summary of Implementation (`1.50.0`)

- **Shared Multi-Device Classifier**: Added `classifyMultiDeviceUpdateState` evaluating every device install entry independently, supporting single-device scoping (including archived devices when explicitly selected) and active-fleet aggregation (excluding archived devices globally) with compact device-name badge formatting (`Update ready · <Device>` / `Update ready · N devices`).
- **Database & API**: Updated `computeInstalledOutdatedPartition` to evaluate per-device rows across all non-archived devices in unscoped mode, added batched per-device `outdatedCount` / `outdatedLocalReadyCount` enrichment to device profiles, exposed `isArchived` on loaded device installs, enriched `/api/items/outdated` with `outdatedDeviceIds` / `outdatedDeviceNames`, and triggered SSE refreshes when archiving/unarchiving devices.
- **UI Surfaces**: Scoped the Sidebar drive bay update bar to the mounted device when connected (with fleet standby counts when disconnected), added per-device update counts and **View Updates** shortcuts to the Storage Devices drawer, added per-device status indicators to Game Details, and updated Catalog table/grid badges and quick-upgrade buttons to distinguish display scope from mounted-device upgrade state.
