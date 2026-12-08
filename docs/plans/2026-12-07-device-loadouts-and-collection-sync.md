---
title: Handheld Loadouts & Automated Device Collection Sync
status: planned
created_at: 2026-12-08T02:35:00Z
implemented_at: null
---

# Handheld Loadouts & Automated Device Collection Sync

Turn manual and Smart Collections into **reusable SD card Loadouts** bound to specific handheld profiles in your device fleet—giving you a one-click **"Sync Loadout"** diff and install workflow whenever you plug in a Miyoo Mini, Analogue Pocket, Retroid, or Steam Deck.

## User Review & Critical Decisions

> [!IMPORTANT]
> Confirm the following design choices before implementation:
> - **Many-to-Many Device ↔ Collection Assignment**: A single handheld profile can subscribe to one or more Collections (e.g., *Miyoo Mini* = `16-Bit Essentials` + `English Fan Translations` + `Currently Playing`), and a single Collection can be shared across multiple handhelds.
> - **Non-Destructive by Default (Opt-In Prune)**: When syncing a mounted device against its Loadout, **installing missing games** and **upgrading outdated ROMs** are enabled by default, whereas **removing extra games no longer in the loadout** is strictly opt-in (unchecked checkbox per sync, with explicit file count preview) so manually installed favorites are never accidentally wiped.
> - **Optional SD Card Capacity Budget**: Let each device profile define an optional **Loadout Budget (GB)** (or read free space directly on mount when supported) so you can see immediately whether your assigned collections fit on a 64 GB / 128 GB / 256 GB SD card before plugging it in.
> - **Optional Auto-Sync Mirror Link**: Optionally treat games belonging to any pinned Device Loadout as automatically eligible for local mirror download (or provide a 1-click **"Queue Missing for `<Device>`"** button) so your local archive always has your handheld's loadout ready offline.

---

## 1. Overview & Core Concept

RetroGameTalk Sync already has strong building blocks: **Multi-Device Profiles** (`storage_device_profiles` with hardware-pinned `.rgt-device.json` identity), **Per-Device Install Tracking** (`catalog_release_device_installs`), **Update Detection**, **Device Export auto-configuration**, and **Collections**. Today, however, Collections and Storage Devices don't know about each other—so keeping a handheld SD card in sync with a curated list requires manually navigating to each collection, checking what's missing, and re-triggering installs.

**Handheld Loadouts** connect Collections directly to your Device Fleet so plugging in an SD card tells you immediately: *"14 new games to add, 3 updates ready, 2 games not yet downloaded locally"*—with a single **Sync Loadout** action to bring the card up to date.

### Core Outcomes
1. **Declarative Handheld Packing**: Assign any combination of Manual or Smart Collections to a saved device profile (e.g., *"Analogue Pocket"* ← `Top 50 SNES` + `GBA Translations` + `Favorites`).
2. **Instant On-Mount Loadout Diff**: The moment you mount or reconnect a device, the Sidebar Drive Bay and Devices Fleet Drawer compute the exact diff against `catalog_release_device_installs`:
   - **To Install (`+N`)**: Downloaded locally, in the loadout, not yet on this device.
   - **Updates Ready (`↑N`)**: Already on this device, newer version available locally.
   - **Not Yet Downloaded (`↓N`)**: In the loadout, still needs to be downloaded from RGT first (1-click **Queue Missing**).
   - **Outside Loadout (`−N`)**: Installed on this device, not part of any assigned loadout collection (optional prune).
3. **One-Click "Sync Loadout" Pipeline**: Reuses the existing asynchronous `BulkStorageInstaller` (with `.chd` / `.m3u` / Smart ROM Picker / per-device folder & naming overrides) and existing path-confined `Uninstall from <Device>` engine to bring the SD card into sync cleanly.
4. **Offline Capacity Planning**: Preview a device's full loadout footprint (`~48.2 GB across 215 games · 6 consoles`) even when the SD card isn't plugged in.

---

## 2. User Experience & Visual Design

### Devices Fleet Drawer (`StorageDevicesDrawer.tsx`)
- Inside each device profile card / detail view, add a **Loadout** section:
  - Chips for assigned Collections (manual & smart) with a `+ Assign Collection` searchable picker.
  - Optional `Target Budget (GB)` input with a slim phosphor capacity bar (`48.2 GB / 128 GB`).
  - Live readiness summary strip:
    - `215 games in loadout` · `198 installed` · `+12 ready to install` · `↑3 updates` · `↓2 not downloaded`
  - Action buttons:
    - When mounted: **`Sync Loadout (+15)`** (opens the compact inline Loadout Sync Review modal/strip) + **`Queue 2 Missing`**.
    - When unmounted: **`View Loadout in Catalog`** + **`Queue 2 Missing`**.

### Sidebar Storage Drive Bay (`ServiceTelemetrySidebar.tsx`)
- When a mounted device has an assigned Loadout with pending changes (`toInstall > 0` or `updatesReady > 0`), show a crisp contextual secondary action right alongside `Update All`:
  - **`Sync Loadout (+12)`** — opens the Loadout Sync Preview so you can inspect the exact diff and click **Start Sync**.
- When the mounted device is 100% in sync with its Loadout, display a quiet green phosphor indicator: `Loadout in sync (215)`.

### Loadout Sync Preview Modal / Strip
- Before writing a single byte to the SD card, show a clean tabbed/expandable diff summary:
  - **Install (`+12 games · ~1.8 GB`)** — checked by default; expandable list of titles with checkboxes to skip individual games if desired.
  - **Upgrade (`↑3 games`)** — checked by default; reuses existing outdated-ROM upgrade + old-file cleanup flow.
  - **Prune Extras (`−4 games · frees ~620 MB`)** — **unchecked by default**; opt-in toggle to remove games installed on this device that are no longer in its Loadout collections (only touches files tracked by `catalog_release_device_installs`, never unknown user files or saves!).
  - **Needs Download First (`↓2 games`)** — informational row with a quick **`Queue 2 Downloads`** button so those games will be ready on your next mount.
- Clicking **Sync to `<Device>`** feeds the approved installs & upgrades straight into the existing background `BulkInstallDock` (preserving pause/cancel, live transfer speed, and `.chd`/`.m3u` support) and runs any opted-in removals via the existing safe `Uninstall from <Device>` handler.

### Catalog Integration (`CatalogPanel.tsx`)
- Add a quick **`Add to Device Loadout…`** option in the active Collection banner so while viewing any Collection you can bind it to a handheld profile in one click.
- Clicking **`View Loadout in Catalog`** filters the Catalog cleanly to the device's Loadout union (or opens a scoped view showing `Installed` vs. `Missing from <Device>`).

---

## 3. Architecture & Technical Approach

```
┌────────────────────────────────────────────────────────────────────────┐
│                          SQLite Schema (v38)                           │
│  device_collection_loadouts:                                           │
│   - device_id TEXT NOT NULL  (FK -> storage_device_profiles.id CASCADE)│
│   - collection_id INTEGER NOT NULL (FK -> user_collections.id CASCADE) │
│   - added_at TEXT NOT NULL                                             │
│   - PRIMARY KEY (device_id, collection_id)                             │
│                                                                        │
│  storage_device_profiles:                                              │
│   + loadout_budget_bytes INTEGER                                       │
│   + loadout_auto_mirror INTEGER NOT NULL DEFAULT 0                     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│              Loadout Diff Engine (src/server/db.ts)                    │
│  computeDeviceLoadoutDiff(deviceId):                                   │
│   1. Resolve union of all assigned manual & smart collections          │
│      (deduplicating games appearing in multiple assigned collections)  │
│   2. Join against catalog_release_device_installs(device_id)           │
│      and computeInstalledOutdatedPartition(deviceId)                   │
│   3. Partition into:                                                   │
│      • readyToInstallIds (downloaded/partial locally, not on device)   │
│      • updateReadyIds    (on device, local newer version ready)        │
│      • needsDownloadIds  (not yet downloaded locally)                  │
│      • extraInstalledIds (on device, outside loadout union)            │
│      • inSyncCount, totalEstimatedBytes, deltaInstallBytes, freeBytes  │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   REST API & Client Sync Execution                     │
│  • GET  /api/devices/:id/loadout       (assigned collections + diff)   │
│  • PUT  /api/devices/:id/loadout       (assign collections + budget)   │
│  • Optional: listCatalogReleasesForRuleSync respects loadout_auto_mirror│
│  • Client executes installs/upgrades via existing useBulkStorageInstaller│
│    and opt-in prunes via existing device uninstall path-confinement    │
└────────────────────────────────────────────────────────────────────────┘
```

### Key Design Safeguards
- **Strict Path Safety on Opt-In Prune**: Pruning extras ONLY deletes ROM files explicitly recorded in `catalog_release_device_installs` for that `device_id` (passing through the exact same path-confinement checks used by **Uninstall from `<Device>`**). Save files (`.srm`, `.sav`, `.state`), BIOS files, and manually copied ROMs untouched by RGT Sync are never touched.
- **Deduplicated Union Across Collections**: If *Chrono Trigger* belongs to both *"SNES Essentials"* and *"Currently Playing"* assigned to your Miyoo Mini, it appears once in the Loadout diff and is installed once.
- **Graceful Dependency Ordering**: Works cleanly with today's **Manual Collections** right away, and automatically gains dynamic auto-updating loadouts as soon as **Smart Collections** (and/or **Play Status**) are also implemented.
- **Backup & Restore Parity**: Include `device_collection_loadouts` (mapped by `deviceId` + collection `name`) and `loadout_budget_bytes` in the existing JSON Config Backup/Restore flow.

---

## 4. Verification Plan
- Unit tests for `computeDeviceLoadoutDiff` covering multi-collection union deduplication, `readyToInstallIds`, `updateReadyIds`, `needsDownloadIds`, `extraInstalledIds`, byte footprint math, and cascade deletion when a collection or device is removed.
- Unit tests confirming `loadout_auto_mirror` (when enabled) includes loadout releases in Sync Preflight / Auto-Sync without overriding explicit per-game `sync_override = 'ignore'`.
- Config Backup/Restore round-trip test for device loadout assignments and budgets.
- End-to-end browser verification mounting a test directory, syncing a loadout (`+install`, `↑upgrade`, and opt-in `−prune`), confirming `catalog_release_device_installs` reconciles to `Loadout in sync`, and verifying untracked files/saves remain untouched.
