---
title: Optional csi-driver-smb Subchart & Intranet CIFS/SMB ROM Storage
status: implemented
created_at: 2026-12-06T04:52:56Z
implemented_at: 2026-12-06T05:00:00Z
---

# Optional `csi-driver-smb` Subchart & Intranet CIFS/SMB ROM Storage

Integrates the official Kubernetes `csi-driver-smb` (`v1.20.4`) Helm chart as an opt-in subchart and adds static SMB/CIFS PersistentVolume and PersistentVolumeClaim templates so users can store mirrored game ROMs and ISOs directly on a local intranet NAS share while keeping SQLite state safely on cluster block storage.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> All three architectural preferences were confirmed during discovery and govern this plan:

- **Confirmed — Storage Split**: **Store ROMs/ISOs on the CIFS/SMB share while keeping SQLite (`DATA_DIR`, cookies, cover cache, keyfile) on the existing cluster PVC** to guarantee reliable SQLite WAL locking and zero SMB database corruption.
- **Confirmed — Independent Toggles**: **Separate toggle for the `csi-driver-smb` driver subchart (`csi-driver-smb.enabled: false`) vs. the SMB ROM volume (`smb.enabled: false`)**, allowing clusters that already run `csi-driver-smb` cluster-wide to mount CIFS shares without duplicating CSI DaemonSets or `CSIDriver` registrations.
- **Confirmed — Provisioning Style**: **Static `PersistentVolume` + `PersistentVolumeClaim` (`smb.csi.k8s.io`)** mounting an existing intranet CIFS share path directly, with `persistentVolumeReclaimPolicy: Retain` so chart upgrades or uninstalls never delete NAS files.

---

## 1. Overview & Core Concept

- **What It Does**: Adds the official `csi-driver-smb` (`1.20.4`) chart as a conditional Helm dependency (disabled by default for 100% backward compatibility) alongside a dedicated `smb` configuration block that creates an optional CIFS credentials Secret, a static `smb.csi.k8s.io` `PersistentVolume`, and a bound `ReadWriteMany` `PersistentVolumeClaim` mounted into the RetroGameTalk Sync pod as the ROM download root.
- **Target Audience / Persona**: Self-hosted Kubernetes / k3s / Talos / homelab operators who keep their retro game libraries on an intranet NAS (TrueNAS, Synology, Unraid, Samba, or Windows file server) and want RetroGameTalk Sync to mirror ROMs and ISOs straight onto that share without double-copying or risking SQLite corruption over SMB.
- **Key Value**: Single-command Helm deployment for intranet CIFS/SMB ROM storage—either self-contained (installing `csi-driver-smb` automatically) or reusing an existing cluster-wide SMB CSI driver—while preserving fast, reliable local PVC storage for the SQLite catalog database.

---

## 2. Configuration & Deployment Experience

### Key User Flows

1. **Default Installation (SMB Off — Zero Breaking Changes)**
   - Both `csi-driver-smb.enabled` and `smb.enabled` default to `false`.
   - No CSI driver pods, SMB Secrets, PVs, or extra PVCs are created; both `DATA_DIR` (`/run/repo/.rgt-data`) and `DOWNLOAD_DIR` (`/run/repo`) remain on the existing cluster PVC exactly as before.
2. **Self-Contained Intranet SMB Setup (New Cluster Without `csi-driver-smb`)**
   - User sets `csi-driver-smb.enabled: true`, `smb.enabled: true`, `smb.source: "//192.168.1.50/roms"`, and provides SMB credentials (either inline `smb.credentials.username`/`password` or via `smb.credentials.existingSecret`).
   - Helm deploys the `csi-driver-smb` `v1.20.4` subchart alongside the app, provisions the static SMB PV + PVC bound explicitly to each other, mounts the SMB share at `/mnt/roms`, automatically points `DOWNLOAD_DIR` to `/mnt/roms`, and leaves `DATA_DIR` (`/run/repo/.rgt-data`) safely on the cluster PVC.
3. **Existing Cluster-Wide `csi-driver-smb` Setup**
   - User leaves `csi-driver-smb.enabled: false` and sets `smb.enabled: true` with their `smb.source` and credentials (or `smb.existingClaim` if they pre-created an SMB PVC).
   - Helm skips installing duplicate CSI controller/node DaemonSets and mounts the intranet share cleanly using the cluster's existing `smb.csi.k8s.io` driver.
4. **Post-Install Feedback & Safe Guardrails**
   - If `smb.enabled: true` without `smb.source` (and without `smb.existingClaim`), Helm template rendering fails fast with a clear actionable error message.
   - Post-install release notes summarize both the local SQLite state volume and the mounted CIFS/SMB ROM share path, noting whether the bundled `csi-driver-smb` subchart is active.
   - Includes a ready-to-customize example SMB overrides file and updated Kubernetes deployment documentation covering NAS permissions, existing vs. bundled CSI driver installs, and Linux kernel / Talos / k3s notes.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Separate Mount Paths (`/run/repo` for Cluster PVC vs. `/mnt/roms` for SMB Share)**
  - *Chosen Approach*: Keep the existing cluster PVC mounted at `/run/repo` (preserving `DATA_DIR=/run/repo/.rgt-data` for smooth upgrades without migrating existing SQLite databases) and mount the SMB ROM volume at `/mnt/roms` (configurable via `smb.mountPath`), automatically resolving `DOWNLOAD_DIR` to `smb.mountPath` when `smb.enabled: true` unless explicitly overridden.
  - *Why*: Mounting SMB over `/run/repo` would shadow `/run/repo/.rgt-data` or place SQLite WAL files onto CIFS. Keeping `/run/repo` intact ensures existing installations migrating their ROMs to SMB retain their SQLite catalog, credentials, and settings automatically.
  - *Alternatives Considered*: Mounting SMB at `/run/repo` and moving SQLite to a new `/data` PVC—rejected because upgrading existing releases would lose or require manually migrating `/run/repo/.rgt-data`.

- **Decision 2: Non-Root Container Permission Compatibility (`dir_mode=0777`, `file_mode=0666`, `noserverino`)**
  - *Chosen Approach*: Default `smb.mountOptions` to `dir_mode=0777`, `file_mode=0666`, `vers=3.0`, `noserverino`, and `mfsymlinks` (fully overridable in values).
  - *Why*: The container runs as an unprivileged Alpine system user (`USER rgt`, dynamically assigned UID/GID via `adduser -S rgt`), and CIFS mounts ignore Kubernetes `fsGroup`. Hardcoding `uid=1000` with `0755` causes `EACCES` permission errors on `.part` downloads and atomic renames. Providing permissive SMB client modes by default ensures out-of-the-box reliability across TrueNAS, Synology, Unraid, Samba, and Windows shares, while security-hardened clusters can override `mountOptions` with explicit `uid`/`gid` paired with `podSecurityContext`.
  - *Alternatives Considered*: Hardcoding `uid=1000,gid=100`—rejected because the container's `rgt` system user does not have UID `1000`.

- **Decision 3: Cluster-Safe Static PV Naming & `Retain` Reclaim Policy**
  - *Chosen Approach*: Namespace-qualify the static `PersistentVolume` name (`<namespace>-<fullname>-smb`), bind PVC ↔ PV explicitly via `volumeName` + empty `storageClassName: ""`, generate a unique `volumeHandle`, and set `persistentVolumeReclaimPolicy: Retain`.
  - *Why*: `PersistentVolume` objects are cluster-scoped; namespace-qualified naming avoids collisions across multi-namespace deployments, empty `storageClassName` prevents interference with default cluster provisioners, and `Retain` guarantees uninstalling the Helm release can never trigger volume deletion on a user's NAS.

- **Decision 4: Optional Credentials Secret (Supports Both Authenticated & Guest Intranet Shares)**
  - *Chosen Approach*: Support `smb.credentials.existingSecret` (recommended for GitOps / SealedSecrets / ExternalSecrets), chart-managed Secret creation (`username`, `password`, optional `domain`), or omitting `nodeStageSecretRef` entirely when no credentials are configured (for guest shares).
  - *Why*: Covers production secret-management workflows, quick homelab setups, and anonymous local shares cleanly without forcing empty secrets.

- **Decision 5: Bundle Subchart Automatically in CI Releases**
  - *Chosen Approach*: Update the release packaging workflow to run Helm dependency resolution before `helm package` (and validate chart linting), so both the GHCR OCI chart and the downloadable `.tgz` release asset include the `csi-driver-smb` `1.20.4` subchart cleanly without requiring users to run manual `helm dependency update`.
  - *Why*: Ensures users installing directly from `oci://ghcr.io/...` or the GitHub Release `.tgz` get working `csi-driver-smb.enabled=true` support immediately.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Kubernetes Resource Flow

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Helm Release: retrogametalk-sync                                           │
│                                                                            │
│  ┌────────────────────────────────────┐   ┌──────────────────────────────┐ │
│  │ Optional Subchart (toggleable)     │   │ Core Application Workload    │ │
│  │ csi-driver-smb v1.20.4             │   │ StatefulSet (USER rgt)       │ │
│  │ condition: csi-driver-smb.enabled  │   │                              │ │
│  │  • CSI Controller + Node DaemonSet │   │  DATA_DIR=/run/repo/.rgt-data│ │
│  │  • Registers smb.csi.k8s.io driver │   │  DOWNLOAD_DIR=/mnt/roms*     │ │
│  └─────────────────┬──────────────────┘   └──────┬────────────────┬──────┘ │
│                    │                             │                │        │
└────────────────────┼─────────────────────────────┼────────────────┼────────┘
                     │                             │                │
                     │ mounts CIFS via             │ local/block    │ SMB volume
                     │ nodeStageSecretRef          │ RWO PVC        │ RWX PVC
                     │                             ▼                ▼
                     │                   ┌──────────────────┐ ┌─────────────────────┐
                     │                   │ Cluster PVC      │ │ Static SMB PVC      │
                     │                   │ /run/repo        │ │ (volumeName bound)  │
                     │                   │  • scraper.db    │ └──────────┬──────────┘
                     │                   │  • .keyfile      │            │
                     │                   │  • cookies.json  │            ▼
                     │                   │  • cover cache   │ ┌─────────────────────┐
                     │                   └──────────────────┘ │ Static SMB PV       │
                     │                                        │ driver: smb.csi.k8s │
                     │                                        │ reclaim: Retain     │
                     │                                        └──────────┬──────────┘
                     │                                                   │
                     │                   ┌──────────────────┐            │
                     └──────────────────▶│ Optional SMB     │◀───────────┤
                                         │ Credentials      │            │
                                         │ Secret (or       │            ▼
                                         │ existingSecret)  │ ┌─────────────────────┐
                                         └──────────────────┘ │ Intranet NAS / CIFS │
                                                              │ //server/share/...  │
                                                              │  • ROMs & ISOs      │
                                                              └─────────────────────┘
  * When smb.enabled=false (default), DOWNLOAD_DIR stays /run/repo on the Cluster PVC.
```

### Configuration Schema & Resource Mapping

- **Subchart Dependency (`Chart.yaml` + `values.yaml`)**:
  - Declares `csi-driver-smb` at version `1.20.4` from `https://raw.githubusercontent.com/kubernetes-csi/csi-driver-smb/master/charts` gated by `condition: csi-driver-smb.enabled`.
  - Exposes `csi-driver-smb.enabled: false` in `values.yaml` so any upstream subchart overrides (e.g., `linux.kubelet` for k3s/MicroK8s or `windows.enabled: false`) can be nested directly under `csi-driver-smb:`.
- **SMB Volume Block (`values.yaml`)**:
  - `smb.enabled`: `false` (independent of `csi-driver-smb.enabled`).
  - `smb.source`: `""` (required when enabled without `existingClaim`, e.g. `//192.168.1.50/roms`).
  - `smb.subDir`: `""` (optional path appended cleanly onto `source`).
  - `smb.mountPath`: `"/mnt/roms"` (container mount path and automatic `DOWNLOAD_DIR` when SMB is enabled).
  - `smb.size`: `"500Gi"`, `smb.accessMode`: `"ReadWriteMany"`, `smb.reclaimPolicy`: `"Retain"`.
  - `smb.existingClaim`: `""` (optional pre-existing PVC bypasses PV/PVC/Secret creation).
  - `smb.pvName` / `smb.volumeHandle`: optional overrides with cluster-safe namespace-qualified defaults.
  - `smb.mountOptions`: `["dir_mode=0777", "file_mode=0666", "vers=3.0", "noserverino", "mfsymlinks"]`.
  - `smb.credentials`: `{ existingSecret: "", existingSecretNamespace: "", username: "", password: "", domain: "" }`.
- **Rendered Kubernetes Templates**:
  - Optional SMB Credentials Secret (`templates/smb-secret.yaml`), Static `PersistentVolume` (`templates/smb-pv.yaml`), and bound `PersistentVolumeClaim` (`templates/smb-pvc.yaml`).
  - `StatefulSet` mounts the SMB PVC at `smb.mountPath` alongside the cluster PVC at `/run/repo`.
  - `ConfigMap` automatically points `DOWNLOAD_DIR` to `smb.mountPath` when `smb.enabled: true` and `scraper.downloadDir` was left at default `/run/repo`.
  - `NOTES.txt` reflects active SMB mount details and subchart status.

### Verification Plan

- Validate Helm chart rendering and syntax across all matrix combinations (default SMB off, SMB enabled with inline credentials, SMB enabled with `existingSecret`, SMB enabled with `existingClaim`, SMB enabled with guest share, and validation failure when `smb.source` is missing).
- Verify `helm dependency update` + `helm lint` + `helm package` in CI workflow and run automated YAML/template verification tests locally.
- Bump version in lockstep as a Minor release (`1.52.1` → `1.53.0`) across `package.json`, `Chart.yaml`, and `CHANGELOG.md` per repository SemVer policy for a new Helm deployment capability, and archive this plan to `/docs/plans/`.
