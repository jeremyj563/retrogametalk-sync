---
title: Local Storage Reconciliation & Peer-to-Peer Instance Sync
status: implemented
created_at: 2026-12-19T18:53:35Z
implemented_at: 2026-12-19T19:05:00Z
---

# Local Storage Reconciliation & Peer-to-Peer Instance Sync

Enable effortless multi-instance operation—such as offloading games downloaded on a travel laptop directly onto a high-capacity home server—through upgraded local disk scanning, direct LAN/Tailscale peer-to-peer transfers with verified optional source cleanup, and additive curation merging, all housed cleanly inside **System Settings**.

---

## User Review & Critical Decisions

- **UI Placement**: Built as a dedicated **Local Storage & Peer Sync** section inside **System Settings**, keeping primary navigation uncluttered.
- **Source Space Cleanup**: Peer Pull defaults to **Copy** (non-destructive), with an explicit opt-in **Free space on source after verified transfer** toggle that evicts each source release only after every file passes size and SHA-256 verification on the destination.
- **Peer Authorization**: **Optional pairing token** — read-only discovery and copying work out-of-the-box on trusted LAN/Tailscale networks when no token is configured on the source; setting a pairing token protects all peer access, and **remote source cleanup always requires a configured pairing token** so files can never be deleted remotely without explicit authorization.
- **Curation Merge Policy**: **Additive merge** by default — Favorites, Collections, Ratings, and Pin/Ignore overrides from the source instance fill in gaps on the destination without ever overwriting existing home-server values.
- **Default Verification & Release Versioning**: Every transferred file is written atomically via temporary `.part` staging and verified by byte size and SHA-256 digest before promotion; changes ship as minor release **`1.69.0`** in lockstep across app metadata, Helm chart, and changelog.

---

## 1. Overview & Core Concept

- **What It Does**: Adds two complementary multi-instance capabilities under **System Settings → Local Storage & Peer Sync**:
  1. **Smart Local Disk Reconciliation**: One-click **Scan Local Storage** (plus a scriptable API trigger) that detects *newly copied* ROM archives even for releases already indexed as `Available`, imports missing `metadata.json` and artwork, and optionally marks externally moved/deleted archives back to `Available` without losing catalog metadata or curation.
  2. **Direct Peer-to-Peer Pull & Curation Merge**: Connects directly to another `rgt-sync` instance over HTTP/HTTPS (LAN or Tailscale), diffs downloaded releases and personal curation against the local library, previews exactly what is new (release count, transfer size, per-system breakdown, and curation items to merge), and pulls missing archives, metadata, and artwork at full local network speed—with an optional verified offload toggle to reclaim laptop storage automatically.
- **Target Audience / Persona**: Users operating two or more `rgt-sync` instances (for example, a low-storage laptop used on the go and a high-capacity home NAS/server acting as the permanent preservation archive).
- **Key Value**: Eliminates manual SSH/rsync bookkeeping, prevents redundant re-downloads from RetroGameTalk, keeps Favorites/Collections/Ratings/Overrides consistent across machines, and turns laptop-to-server offloading into a safe, verifiable browser workflow.

---

## 2. Implementation Summary

- **Schema & Shared Contracts (`v38`)**: Added encrypted `peer_sync_token_enc` (overridable by `PEER_SYNC_TOKEN`) and `last_peer_url` to `scraper_config`, plus shared peer manifest, preview, live progress, URL validation, and `rsync` helper utilities in `src/shared/peerSync.ts`.
- **Upgraded Local Disk Reconciliation (`orchestrator.ts`, `db.ts`)**: Scans `DOWNLOAD_DIR` non-destructively to import brand-new folders, upgrade already-indexed `available`/`failed`/`partial`/`queued` releases when copied archives appear on disk, and supports opt-in `detectMissing` on manual scans (`POST /api/storage/reconcile`).
- **Peer-to-Peer Source & Pull Engine (`peerSync.ts`, `server.ts`, `orchestrator.ts`)**: Added `/api/peer/manifest`, streaming `/api/peer/files/:fileId` with hot SHA-256 caching, `/api/peer/files/:fileId/sha256`, `/api/peer/assets/:releaseId`, token-required `/api/peer/evict`, and destination management routes `/api/peers/token`, `/api/peers/preview`, `/api/peers/pull`, `/api/peers/pull/status`, and `/api/peers/pull/cancel`.
- **System Settings UI (`StoragePeerSyncSection.tsx`, `SystemSettingsPanel.tsx`)**: Added the unified **Local Storage & Peer Sync** panel with one-click disk scan, opt-in missing-file toggle, collapsible `CLI / rsync Helper`, Peer Pairing Token manager, inline diff preview with per-console selection, additive curation merge summary, token-gated source cleanup toggle, and live SSE pull progress with Cancel.
