# Deploying on Kubernetes & Helm

**RetroGameTalk Sync** includes a production-ready Helm chart at [`k8s/charts/retrogametalk-sync`](../../k8s/charts/retrogametalk-sync) built around a **`StatefulSet`**, `PersistentVolumeClaim`, Kubernetes `Secret` support, liveness/readiness probes, Ingress, and Prometheus scraping annotations.

> [!NOTE]
> **Why a `StatefulSet`?** `rgt-sync` writes to a single-writer SQLite WAL database (`scraper.db`) and streams multi-gigabyte `.part` files onto persistent storage. A `StatefulSet` guarantees ordered termination (`terminationGracePeriodSeconds: 30`), prevents `ReadWriteOnce` multi-attach deadlocks across nodes, and provides a stable `POD_ID` surfaced in telemetry.

---

## 1. Prerequisites

- Kubernetes `1.24+` (k3s, Talos, MicroK8s, Kind, EKS, GKE, etc.)
- `helm` v3.12+
- A default `StorageClass` supporting `ReadWriteOnce` (or `ReadWriteMany` for sharded multi-pod setups)

---

## 2. Installing the Helm Chart

### Option A — Install From Local Chart Directory

```bash
git clone https://github.com/jeremyj563/retrogametalk-sync.git
cd retrogametalk-sync

# Install with defaults (configure credentials interactively in Web UI)
helm install rgt-sync ./k8s/charts/retrogametalk-sync \
  --namespace rgt-sync \
  --create-namespace
```

### Option B — Install From GHCR OCI Registry *(Tagged Releases)*

On tagged `1.x.y` releases, CI packages and pushes the Helm chart to GHCR OCI:

```bash
helm install rgt-sync oci://ghcr.io/jeremyj563/charts/retrogametalk-sync \
  --version 1.44.4 \
  --namespace rgt-sync \
  --create-namespace
```

After install or upgrade, Helm `NOTES.txt` prints the deployed version, chart version, resolved container image reference, console URL, and health/metrics endpoints.

### Quick Access via Port-Forward

```bash
kubectl --namespace rgt-sync port-forward svc/rgt-sync 3000:3000
# Open http://127.0.0.1:3000
```

---

## 3. Production `my-values.yaml` Example

Create a custom `my-values.yaml` (see [`k8s/charts/retrogametalk-sync/examples/overrides.yaml`](../../k8s/charts/retrogametalk-sync/examples/overrides.yaml) and [`values.yaml`](../../k8s/charts/retrogametalk-sync/values.yaml) for every option):

```yaml
image:
  repository: ghcr.io/jeremyj563/retrogametalk-sync
  tag: "1.44.4"
  pullPolicy: IfNotPresent

persistence:
  enabled: true
  storageClass: ""          # Empty uses cluster default
  accessMode: ReadWriteOnce
  size: 500Gi

credentials:
  existingSecret: rgt-sync-credentials   # Recommended over plaintext values

ingress:
  enabled: true
  className: nginx
  annotations:
    nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
    nginx.ingress.kubernetes.io/proxy-buffering: "off"
  hosts:
    - host: rgt-sync.home.arpa
      paths:
        - path: /
          pathType: Prefix

scraper:
  cronSchedule: "0 */6 * * *"
  scheduleEnabled: "true"
  debug: false

metrics:
  prometheusScrape: true

resources:
  requests:
    cpu: 100m
    memory: 256Mi
  limits:
    cpu: 1000m
    memory: 1Gi
```

### Using `credentials.existingSecret` (Recommended)

Keep credentials, your AES-256-GCM key, and optional dashboard lock secrets out of Helm release history:

```bash
kubectl --namespace rgt-sync create secret generic rgt-sync-credentials \
  --from-literal=RGT_USERNAME="your-username" \
  --from-literal=RGT_PASSWORD="your-password" \
  --from-literal=ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  --from-literal=APP_AUTH_PASSWORD="" \
  --from-literal=APP_AUTH_SESSION_SECRET="$(openssl rand -hex 32)"

helm upgrade --install rgt-sync ./k8s/charts/retrogametalk-sync \
  --namespace rgt-sync \
  --create-namespace \
  -f my-values.yaml
```

---

## 4. Storing ROMs on an Intranet CIFS/SMB Share (`csi-driver-smb`)

The chart includes the official Kubernetes [`csi-driver-smb`](https://github.com/kubernetes-csi/csi-driver-smb) (`v1.20.4`) chart as an **opt-in subchart** plus static `PersistentVolume` / `PersistentVolumeClaim` templates so mirrored ROMs and ISOs can be written directly to an intranet NAS (TrueNAS, Synology, Unraid, Samba, or Windows file server).

> [!IMPORTANT]
> **SQLite stays on cluster storage:** When `smb.enabled: true`, the SMB share is mounted at `/mnt/roms` and `DOWNLOAD_DIR` automatically resolves to `/mnt/roms`, while `DATA_DIR` (`/run/repo/.rgt-data` — containing `scraper.db`, `.keyfile`, `cookies.json`, and the cover cache) remains on the local cluster PVC (`/run/repo`). Keeping SQLite off CIFS avoids SMB WAL locking and database corruption.

### Choosing Between Bundled vs. Cluster-Wide `csi-driver-smb`

Two independent toggles control the CSI driver and the ROM share:

| Scenario | `csi-driver-smb.enabled` | `smb.enabled` | Behavior |
| --- | --- | --- | --- |
| Default (cluster PVC only) | `false` | `false` | No CSI driver or SMB resources created; ROMs & SQLite stay on `/run/repo`. |
| Cluster does **not** have `csi-driver-smb` | `true` | `true` | Installs `csi-driver-smb` `v1.20.4` subchart alongside the app and mounts the static SMB PV/PVC at `/mnt/roms`. |
| Cluster **already** runs `csi-driver-smb` | `false` | `true` | Skips duplicate CSI DaemonSets and mounts the static SMB PV/PVC via the cluster's existing `smb.csi.k8s.io` driver. |

### Quick Setup Using `examples/smb-overrides.yaml`

1. Create a Kubernetes Secret with your NAS credentials *(recommended over inline passwords; omit for guest shares)*:

```bash
kubectl --namespace rgt-sync create secret generic rgt-smb-credentials \
  --from-literal=username="roms-user" \
  --from-literal=password="change-me"
```

2. Customize [`k8s/charts/retrogametalk-sync/examples/smb-overrides.yaml`](../../k8s/charts/retrogametalk-sync/examples/smb-overrides.yaml) with your `smb.source` (e.g., `//192.168.1.50/roms`), optional `smb.subDir`, and `csi-driver-smb.enabled` toggle.

3. Install or upgrade the chart:

```bash
# Option A: Install from GHCR OCI release (csi-driver-smb v1.20.4 is already bundled)
helm upgrade --install rgt-sync oci://ghcr.io/jeremyj563/charts/retrogametalk-sync \
  --namespace rgt-sync \
  --create-namespace \
  -f my-smb-values.yaml

# Option B: Install from a local git clone (fetch subchart first if csi-driver-smb.enabled=true)
helm dependency update ./k8s/charts/retrogametalk-sync
helm upgrade --install rgt-sync ./k8s/charts/retrogametalk-sync \
  --namespace rgt-sync \
  --create-namespace \
  -f my-smb-values.yaml
```

### NAS Permissions & Distribution Notes

- **Non-Root Container Compatibility:** The container runs as an unprivileged Alpine system user (`rgt`) and CIFS ignores Kubernetes `fsGroup`. Default `smb.mountOptions` (`dir_mode=0777`, `file_mode=0666`, `vers=3.0`, `noserverino`, `mfsymlinks`, `actimeo=30`, `soft`, `echo_interval=15`) work out of the box across TrueNAS, Synology, Unraid, Samba, and Windows shares. For older SMB2-only NAS appliances (such as WD My Cloud Mirror), override `vers=3.0` with `vers=2.1`. Hardened clusters can also pass explicit `uid=` / `gid=` options paired with `podSecurityContext`.
- **NAS / Network Outage Resilience:** Default `soft` + `echo_interval=15` options cut kernel dead-NAS detection from ~120s to ~30s so dropped shares fail fast with `EHOSTDOWN`/`EIO` instead of stalling indefinitely. Inside the app, `/readyz` and status probes run non-blocking, timeout-bounded (3–3.5s) async checks so `/healthz` never restarts the pod while SQLite stays healthy on the local cluster PVC. Active downloads hit the **Storage-Offline Guardrail**, preserving queued items (instead of marking them `failed`) and automatically resuming once `/mnt/roms` becomes writable again.
- **Safe Uninstalls:** The static SMB `PersistentVolume` uses `persistentVolumeReclaimPolicy: Retain` by default so `helm uninstall` never deletes files on your NAS.
- **Pre-Existing SMB PVC:** If you manage SMB PVs/PVCs externally, set `smb.enabled: true` and `smb.existingClaim: <pvc-name>` to bypass PV/PVC/Secret creation.
- **Minimal CSI Footprint by Default:** Because the chart uses a static SMB `PersistentVolume` (`attachRequired: false`), the bundled `csi-driver-smb` subchart defaults to `csi-driver-smb.controller.replicas: 0` (omitting the 4-container dynamic provisioner/resizer pod) and `csi-driver-smb.windows.enabled: false`, running only the 3-container Linux `csi-smb-node` DaemonSet. Set `csi-driver-smb.controller.replicas: 1` if you also use dynamic SMB `StorageClass` provisioning elsewhere in the cluster, or `csi-driver-smb.windows.enabled: true` for Windows worker nodes.
- **k3s / MicroK8s / Talos:** Nodes need Linux kernel CIFS support (`cifs` module). Any upstream `csi-driver-smb` chart settings (for example `csi-driver-smb.linux.kubelet: /var/snap/microk8s/common/var/lib/kubelet` on MicroK8s) can be passed directly under `csi-driver-smb:` in your values file.

---

## 5. Horizontal Console Sharding (`ReadWriteMany`)

Operators mirroring multi-terabyte collections can run separate Helm releases per console group against shared `ReadWriteMany` storage (using `persistence.existingClaim` or `smb.existingClaim`), passing distinct `scraper.systemFilter` allowlists:

```bash
# Release 1: Cartridge consoles
helm install rgt-cartridges ./k8s/charts/retrogametalk-sync \
  -n rgt-sync \
  --set persistence.existingClaim=rgt-shared-rwx-pvc \
  --set scraper.systemFilter="nes,snes,gba,n64,genesis"

# Release 2: Optical disc consoles
helm install rgt-optical ./k8s/charts/retrogametalk-sync \
  -n rgt-sync \
  --set persistence.existingClaim=rgt-shared-rwx-pvc \
  --set scraper.systemFilter="psx,ps2,psp,dreamcast,gamecube"
```

---

## 6. Health Probes & Prometheus Metrics

- **Startup Probe:** `GET /healthz` (`initialDelaySeconds: 5`, `periodSeconds: 5`, `failureThreshold: 30`) — guards cold container boots and SQLite migrations before liveness probes begin, while existing-library disk catalog reconciliation runs asynchronously in the background after HTTP listen
- **Liveness Probe:** `GET /healthz` (`initialDelaySeconds: 10`, `periodSeconds: 30`)
- **Readiness Probe:** `GET /readyz` — checks SQLite readiness (`DATA_DIR`) and confirms `DOWNLOAD_DIR` (`/run/repo`, or `/mnt/roms` when SMB is enabled) is writable (returns `503` if your PVC or CIFS/SMB share disconnects or is read-only)
- **Prometheus Metrics:** `GET /metrics` (`prometheus.io/scrape: "true"`, port `3000`, path `/metrics` automatically annotated on Pod templates)

---

## 7. Upgrading & Uninstalling

```bash
# Upgrade an existing release
helm upgrade rgt-sync ./k8s/charts/retrogametalk-sync \
  --namespace rgt-sync \
  -f my-values.yaml

# Uninstall (PVCs and retained SMB PVs are preserved unless deleted explicitly)
helm uninstall rgt-sync --namespace rgt-sync
```
