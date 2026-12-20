import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  RefreshCw,
  Server,
  Square,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { EphemeralNotice } from './EphemeralNotice';
import { EnvLockIndicator } from './EnvLockIndicator';
import {
  buildRsyncHelperCommand,
  createIdlePeerPullStatus,
  type PeerPreviewResponse,
  type PeerPullStatusSnapshot,
  type PeerTokenStateResponse,
  type StorageReconcileResult,
} from '../shared/peerSync';
import { resolveSystemDisplayInfo } from '../shared/systemCatalog';
import type { ScraperConfigPublic, ServiceStatusSnapshot } from '../types';
import { formatBytes } from '../utils/format';
import { readJsonSafely } from '../utils/http';

interface StoragePeerSyncSectionProps {
  config: ScraperConfigPublic;
  status: ServiceStatusSnapshot;
  onRefreshConfig: () => Promise<void>;
}

function formatCurationPreviewParts(curation: PeerPreviewResponse['curation']): string {
  const parts: string[] = [];
  if (curation.newFavorites > 0) {
    parts.push(`+${curation.newFavorites} favorite${curation.newFavorites === 1 ? '' : 's'}`);
  }
  if (curation.newCollections > 0 || curation.newCollectionMemberships > 0) {
    const bits: string[] = [];
    if (curation.newCollections > 0) {
      bits.push(`${curation.newCollections} new`);
    }
    if (curation.newCollectionMemberships > 0) {
      bits.push(
        `+${curation.newCollectionMemberships} item${curation.newCollectionMemberships === 1 ? '' : 's'}`,
      );
    }
    parts.push(`collections (${bits.join(', ')})`);
  }
  if (curation.newRatings > 0) {
    parts.push(`+${curation.newRatings} rating${curation.newRatings === 1 ? '' : 's'}`);
  }
  if (curation.newSyncOverrides > 0) {
    parts.push(`+${curation.newSyncOverrides} sync rule${curation.newSyncOverrides === 1 ? '' : 's'}`);
  }
  return parts.join(' · ');
}

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '—';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function StoragePeerSyncSection({
  config,
  status,
  onRefreshConfig,
}: StoragePeerSyncSectionProps) {
  // 1. Local Disk Reconciliation state
  const [detectMissing, setDetectMissing] = useState(false);
  const [scanningDisk, setScanningDisk] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [showRsyncHelper, setShowRsyncHelper] = useState(false);
  const [copiedRsync, setCopiedRsync] = useState(false);

  // 2. Peer Pairing Token (this instance) state
  const [tokenState, setTokenState] = useState<PeerTokenStateResponse>({
    hasToken: Boolean(config.hasPeerSyncToken),
    lockedByEnv: config.envOverrides.includes('PEER_SYNC_TOKEN'),
  });
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenNotice, setTokenNotice] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [copiedLocalToken, setCopiedLocalToken] = useState(false);

  // 3. Peer Pull state
  const [peerUrl, setPeerUrl] = useState(config.lastPeerUrl || '');
  const [peerToken, setPeerToken] = useState('');
  const [showPeerToken, setShowPeerToken] = useState(false);
  const [checkingPeer, setCheckingPeer] = useState(false);
  const [preview, setPreview] = useState<PeerPreviewResponse | null>(null);
  const [selectedSystems, setSelectedSystems] = useState<string[]>([]);
  const [mergeCuration, setMergeCuration] = useState(false);
  const [freeSourceSpace, setFreeSourceSpace] = useState(false);
  const [startingPull, setStartingPull] = useState(false);
  const [cancelingPull, setCancelingPull] = useState(false);
  const [peerError, setPeerError] = useState<string | null>(null);
  const [localPeerPull, setLocalPeerPull] = useState<PeerPullStatusSnapshot | null>(null);

  // Sync token metadata when config updates
  const peerTokenLockedByEnv = config.envOverrides.includes('PEER_SYNC_TOKEN');
  useEffect(() => {
    setTokenState((prev) => ({
      ...prev,
      hasToken: Boolean(config.hasPeerSyncToken),
      lockedByEnv: peerTokenLockedByEnv,
    }));
  }, [config.hasPeerSyncToken, peerTokenLockedByEnv]);

  // Pre-fill peerUrl from config.lastPeerUrl only if input is currently blank
  useEffect(() => {
    if (!peerUrl && config.lastPeerUrl) {
      setPeerUrl(config.lastPeerUrl);
    }
  }, [config.lastPeerUrl, peerUrl]);

  const peerPull: PeerPullStatusSnapshot = useMemo(() => {
    const fromStatus = status.peerPull;
    if (fromStatus && (!localPeerPull || fromStatus.jobId >= localPeerPull.jobId)) {
      return fromStatus;
    }
    return localPeerPull ?? createIdlePeerPullStatus();
  }, [status.peerPull, localPeerPull]);

  const isPullActive = peerPull.phase === 'connecting' || peerPull.phase === 'pulling';

  const rsyncCommand = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost:3000';
    return buildRsyncHelperCommand(config.downloadDir || '/data/downloads', origin);
  }, [config.downloadDir]);

  // --- Local Disk Reconciliation ---
  const handleScanLocalStorage = useCallback(async () => {
    setScanningDisk(true);
    setScanError(null);
    setScanNotice(null);
    try {
      const res = await fetch('/api/storage/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ detectMissing }),
      });
      const parsed = await readJsonSafely<{
        ok?: boolean;
        result?: StorageReconcileResult;
        error?: string;
      }>(res);
      if (!parsed.ok || !parsed.data?.result) {
        throw new Error(parsed.errorMessage || `Storage scan failed (HTTP ${res.status})`);
      }

      const r = parsed.data.result;
      const elapsedSec = (r.elapsedMs / 1000).toFixed(1);
      const changes: string[] = [];
      if (r.releasesImported > 0) {
        changes.push(`${r.releasesImported} imported`);
      }
      if (r.releasesUpgraded > 0) {
        changes.push(`${r.releasesUpgraded} upgraded to Downloaded`);
      }
      if (r.filesImported > 0) {
        changes.push(`${r.filesImported} file${r.filesImported === 1 ? '' : 's'} recorded`);
      }
      if (r.releasesOffloaded > 0) {
        changes.push(`${r.releasesOffloaded} missing marked Available`);
      }
      if (r.skippedMissingCheck) {
        changes.push('missing-file check skipped (mirror directory unavailable)');
      }

      if (changes.length > 0) {
        setScanNotice(
          `Scanned ${r.scannedDirectories} folder${r.scannedDirectories === 1 ? '' : 's'} in ${elapsedSec}s: ${changes.join(' · ')}.`,
        );
      } else {
        setScanNotice(
          `Scanned ${r.scannedDirectories} folder${r.scannedDirectories === 1 ? '' : 's'} in ${elapsedSec}s — catalog is already up to date with local storage.`,
        );
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
    } finally {
      setScanningDisk(false);
    }
  }, [detectMissing]);

  const handleCopyRsync = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(rsyncCommand);
      setCopiedRsync(true);
      setTimeout(() => setCopiedRsync(false), 1800);
    } catch {
      setScanError('Could not copy command to clipboard.');
    }
  }, [rsyncCommand]);

  // --- Peer Pairing Token (This Instance) ---
  const handleGenerateToken = useCallback(async () => {
    setTokenBusy(true);
    setTokenError(null);
    setTokenNotice(null);
    try {
      const res = await fetch('/api/peers/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate' }),
      });
      const parsed = await readJsonSafely<PeerTokenStateResponse>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || `Failed to generate token (HTTP ${res.status})`);
      }
      setTokenState({
        hasToken: Boolean(parsed.data.hasToken),
        lockedByEnv: Boolean(parsed.data.lockedByEnv),
      });
      setRevealedToken(parsed.data.token || null);
      setTokenNotice('Peer Pairing Token generated. Copy it to the other instance to connect.');
      await onRefreshConfig();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : String(err));
    } finally {
      setTokenBusy(false);
    }
  }, [onRefreshConfig]);

  const handleToggleRevealToken = useCallback(async () => {
    if (revealedToken) {
      setRevealedToken(null);
      return;
    }
    setTokenBusy(true);
    setTokenError(null);
    try {
      const res = await fetch('/api/peers/token?reveal=1');
      const parsed = await readJsonSafely<PeerTokenStateResponse>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || `Failed to read token (HTTP ${res.status})`);
      }
      setTokenState({
        hasToken: Boolean(parsed.data.hasToken),
        lockedByEnv: Boolean(parsed.data.lockedByEnv),
      });
      setRevealedToken(parsed.data.token || null);
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : String(err));
    } finally {
      setTokenBusy(false);
    }
  }, [revealedToken]);

  const handleCopyLocalToken = useCallback(async () => {
    let tokenToCopy = revealedToken;
    if (!tokenToCopy && tokenState.hasToken) {
      try {
        const res = await fetch('/api/peers/token?reveal=1');
        const parsed = await readJsonSafely<PeerTokenStateResponse>(res);
        tokenToCopy = parsed.data?.token || null;
      } catch {
        tokenToCopy = null;
      }
    }
    if (!tokenToCopy) return;
    try {
      await navigator.clipboard.writeText(tokenToCopy);
      setCopiedLocalToken(true);
      setTimeout(() => setCopiedLocalToken(false), 1800);
    } catch {
      setTokenError('Could not copy Peer Pairing Token to clipboard.');
    }
  }, [revealedToken, tokenState.hasToken]);

  const handleClearToken = useCallback(async () => {
    setTokenBusy(true);
    setTokenError(null);
    setTokenNotice(null);
    try {
      const res = await fetch('/api/peers/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear' }),
      });
      const parsed = await readJsonSafely<PeerTokenStateResponse>(res);
      if (!parsed.ok || !parsed.data) {
        throw new Error(parsed.errorMessage || `Failed to clear token (HTTP ${res.status})`);
      }
      setTokenState({ hasToken: false, lockedByEnv: false });
      setRevealedToken(null);
      setTokenNotice('Peer Pairing Token cleared. Read-only LAN sharing is open; remote cleanup is disabled.');
      await onRefreshConfig();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : String(err));
    } finally {
      setTokenBusy(false);
    }
  }, [onRefreshConfig]);

  // --- Peer Preview & Pull ---
  const handleCheckPeer = useCallback(async () => {
    const trimmed = peerUrl.trim();
    if (!trimmed) {
      setPeerError('Enter the URL of the peer rgt-sync instance (for example http://laptop.local:3000).');
      return;
    }
    setCheckingPeer(true);
    setPeerError(null);
    try {
      const res = await fetch('/api/peers/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          peerUrl: trimmed,
          peerToken: peerToken.trim() || undefined,
        }),
      });
      const parsed = await readJsonSafely<PeerPreviewResponse>(res);
      if (!parsed.ok || !parsed.data?.peerUrl) {
        throw new Error(parsed.errorMessage || `Could not check peer instance (HTTP ${res.status})`);
      }
      const nextPreview = parsed.data;
      setPreview(nextPreview);
      setPeerUrl(nextPreview.peerUrl);
      setSelectedSystems(nextPreview.systems.map((s) => s.systemName));
      setMergeCuration(nextPreview.curation.totalChanges > 0);
      setFreeSourceSpace(false);
    } catch (err) {
      setPreview(null);
      setPeerError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingPeer(false);
    }
  }, [peerUrl, peerToken]);

  const selectedSystemsSet = useMemo(() => new Set(selectedSystems), [selectedSystems]);

  const selectedSummary = useMemo(() => {
    if (!preview) return { releases: 0, files: 0, bytes: 0 };
    let releases = 0;
    let files = 0;
    let bytes = 0;
    for (const sys of preview.systems) {
      if (selectedSystemsSet.has(sys.systemName)) {
        releases += sys.missingReleases;
        files += sys.missingFiles;
        bytes += sys.missingBytes;
      }
    }
    return { releases, files, bytes };
  }, [preview, selectedSystemsSet]);

  const toggleSystemSelection = useCallback((systemName: string) => {
    setSelectedSystems((prev) =>
      prev.includes(systemName) ? prev.filter((s) => s !== systemName) : [...prev, systemName],
    );
  }, []);

  const canStartPull = useMemo(() => {
    if (!preview || isPullActive || startingPull) return false;
    if (selectedSummary.releases > 0) return true;
    if (mergeCuration && preview.curation.totalChanges > 0) return true;
    return false;
  }, [preview, isPullActive, startingPull, selectedSummary.releases, mergeCuration]);

  const handleStartPull = useCallback(async () => {
    if (!preview) return;
    setStartingPull(true);
    setPeerError(null);
    try {
      const res = await fetch('/api/peers/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          peerUrl: preview.peerUrl,
          peerToken: peerToken.trim() || undefined,
          systems: selectedSummary.releases > 0 ? selectedSystems : ['__none__'],
          mergeCuration,
          freeSourceSpace: Boolean(freeSourceSpace && preview.canRemoteEvict && selectedSummary.releases > 0),
        }),
      });
      const parsed = await readJsonSafely<{
        ok?: boolean;
        peerPull?: PeerPullStatusSnapshot;
        error?: string;
      }>(res);
      if (!parsed.ok || !parsed.data?.peerPull) {
        throw new Error(parsed.errorMessage || `Could not start peer transfer (HTTP ${res.status})`);
      }
      setLocalPeerPull(parsed.data.peerPull);
    } catch (err) {
      setPeerError(err instanceof Error ? err.message : String(err));
    } finally {
      setStartingPull(false);
    }
  }, [preview, peerToken, selectedSystems, selectedSummary.releases, mergeCuration, freeSourceSpace]);

  const handleCancelPull = useCallback(async () => {
    setCancelingPull(true);
    try {
      const res = await fetch('/api/peers/pull/cancel', { method: 'POST' });
      const parsed = await readJsonSafely<{ peerPull?: PeerPullStatusSnapshot }>(res);
      if (parsed.data?.peerPull) {
        setLocalPeerPull(parsed.data.peerPull);
      }
    } finally {
      setCancelingPull(false);
    }
  }, []);

  const pullProgressPct = useMemo(() => {
    if (peerPull.totalBytes > 0) {
      return Math.min(100, Math.round((peerPull.transferredBytes / peerPull.totalBytes) * 100));
    }
    if (peerPull.totalReleases > 0) {
      return Math.min(
        100,
        Math.round(((peerPull.completedReleases + peerPull.failedReleases) / peerPull.totalReleases) * 100),
      );
    }
    return peerPull.phase === 'completed' ? 100 : 0;
  }, [peerPull]);

  return (
    <section className="relative crt-panel-living border border-crt-border bg-crt-surface rounded-md p-6 space-y-6">
      <div aria-hidden="true" className="crt-edge-beam">
        <span />
      </div>

      {/* Header + Local Storage Reconciliation */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-crt-border pb-4">
          <div className="flex items-start gap-3">
            <HardDrive className="h-5 w-5 text-crt-phosphor crt-section-icon mt-0.5 shrink-0" />
            <div className="space-y-1">
              <h2 className="font-display text-lg font-semibold text-crt-text">
                Local Storage &amp; Peer Sync
              </h2>
              <p className="text-xs text-crt-muted max-w-2xl leading-relaxed">
                Reconcile releases copied onto disk manually (via rsync, SMB, or USB), or pull verified downloads and curation directly from another rgt-sync instance on your network.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={scanningDisk}
            onClick={() => void handleScanLocalStorage()}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium border border-crt-phosphor text-crt-phosphor hover:bg-crt-phosphor/10 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanningDisk ? 'animate-spin' : ''}`} />
            <span>{scanningDisk ? 'Scanning Storage...' : 'Scan Local Storage'}</span>
          </button>
        </div>

        <div className="space-y-3">
          <label className="inline-flex items-start gap-2.5 text-xs text-crt-text cursor-pointer select-none">
            <input
              type="checkbox"
              checked={detectMissing}
              disabled={scanningDisk}
              onChange={(e) => setDetectMissing(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-crt-phosphor rounded cursor-pointer"
            />
            <span className="space-y-0.5">
              <span className="block font-medium text-crt-text">
                Also mark missing files as Available
              </span>
              <span className="block text-[11px] text-crt-muted">
                Default scan only adds or upgrades files found on disk. Enable this if you deleted ROM archives manually and want their catalog status reset while keeping metadata and curation.
              </span>
            </span>
          </label>

          {detectMissing && (
            <div className="border border-crt-amber/40 bg-crt-amber/8 rounded px-3 py-2 text-[11px] font-mono text-crt-amber flex items-start gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>
                Only run with missing-file detection enabled while your mirror drive ({config.downloadDir}) is mounted and online.
              </span>
            </div>
          )}

          <EphemeralNotice
            message={scanError}
            tone="crimson"
            icon={<XCircle className="h-4 w-4 text-crt-crimson" />}
            onDismiss={() => setScanError(null)}
            surfaceClassName="px-4 py-3 items-start"
          />

          <EphemeralNotice
            message={scanNotice}
            tone="phosphor"
            autoDismissMs={8000}
            icon={<CheckCircle2 className="h-4 w-4 text-crt-phosphor" />}
            onDismiss={() => setScanNotice(null)}
            surfaceClassName="px-4 py-3 items-start text-crt-text"
          />

          {/* Collapsible rsync / CLI helper */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowRsyncHelper((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-mono text-crt-muted hover:text-crt-text transition-colors cursor-pointer"
            >
              <Terminal className="h-3.5 w-3.5 text-crt-phosphor" />
              <span>CLI / rsync Helper</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${showRsyncHelper ? 'rotate-180' : ''}`}
              />
            </button>

            {showRsyncHelper && (
              <div className="mt-2.5 border border-crt-border bg-crt-bg rounded-md p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-crt-muted">
                    Copy releases from another machine with rsync, then trigger an instant catalog scan:
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyRsync()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border border-crt-border-strong text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedRsync ? (
                      <>
                        <Check className="h-3 w-3 text-crt-phosphor" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-crt-text overflow-x-auto leading-relaxed whitespace-pre">
                  {rsyncCommand}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Subsection B: Peer Pairing Token (This Instance) */}
      <div className="border-t border-crt-border pt-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="h-4 w-4 text-crt-phosphor shrink-0" />
              <h3 className="font-display text-sm font-semibold text-crt-text">
                Peer Pairing Token (This Instance)
              </h3>
              {tokenState.lockedByEnv && <EnvLockIndicator envVar="PEER_SYNC_TOKEN" />}
            </div>
            <p className="text-xs text-crt-muted font-mono">
              {tokenState.hasToken
                ? 'Configured · Required for other instances to connect or free space on this instance'
                : 'Not set · Open read-only LAN sharing (remote source cleanup disabled until a token is set)'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {tokenState.hasToken && (
              <>
                <button
                  type="button"
                  disabled={tokenBusy}
                  onClick={() => void handleToggleRevealToken()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-crt-border-strong bg-crt-bg text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {revealedToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  <span>{revealedToken ? 'Hide' : 'Reveal'}</span>
                </button>
                <button
                  type="button"
                  disabled={tokenBusy}
                  onClick={() => void handleCopyLocalToken()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-crt-border-strong bg-crt-bg text-crt-text hover:border-crt-phosphor hover:text-crt-phosphor rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {copiedLocalToken ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-crt-phosphor" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </>
            )}

            {!tokenState.lockedByEnv && (
              <>
                <button
                  type="button"
                  disabled={tokenBusy}
                  onClick={() => void handleGenerateToken()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-crt-phosphor text-crt-phosphor hover:bg-crt-phosphor/10 rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>{tokenState.hasToken ? 'Rotate Token' : 'Generate Token'}</span>
                </button>

                {tokenState.hasToken && (
                  <button
                    type="button"
                    disabled={tokenBusy}
                    onClick={() => void handleClearToken()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-crt-border text-crt-muted hover:border-crt-crimson hover:text-crt-crimson rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {revealedToken && (
          <div className="flex items-center justify-between gap-3 border border-crt-border-strong bg-crt-bg rounded px-3 py-2 font-mono text-xs text-crt-phosphor">
            <span className="break-all select-all">{revealedToken}</span>
          </div>
        )}

        <EphemeralNotice
          message={tokenError}
          tone="crimson"
          icon={<XCircle className="h-4 w-4 text-crt-crimson" />}
          onDismiss={() => setTokenError(null)}
          surfaceClassName="px-3.5 py-2.5 items-start"
        />

        <EphemeralNotice
          message={tokenNotice}
          tone="phosphor"
          autoDismissMs={6000}
          icon={<CheckCircle2 className="h-4 w-4 text-crt-phosphor" />}
          onDismiss={() => setTokenNotice(null)}
          surfaceClassName="px-3.5 py-2.5 items-start text-crt-text"
        />
      </div>

      {/* Subsection C: Pull from Another rgt-sync Instance */}
      <div className="border-t border-crt-border pt-5 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-crt-phosphor shrink-0" />
            <h3 className="font-display text-sm font-semibold text-crt-text">
              Pull from Another rgt-sync Instance
            </h3>
          </div>
          <p className="text-xs text-crt-muted leading-relaxed">
            Connect to another rgt-sync instance (such as your laptop over LAN or Tailscale), preview missing downloads and curation differences, and pull verified archives directly into this library.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,260px)_auto] gap-3 items-end">
          <div className="space-y-1.5">
            <label htmlFor="peer-instance-url" className="block text-xs font-medium text-crt-text">
              Peer Instance URL
            </label>
            <input
              id="peer-instance-url"
              type="url"
              value={peerUrl}
              disabled={checkingPeer || isPullActive}
              onChange={(e) => setPeerUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCheckPeer();
                }
              }}
              placeholder="http://laptop.local:3000"
              className="w-full px-3 py-2 text-sm font-mono bg-crt-bg border border-crt-border rounded text-crt-text placeholder:text-crt-muted/50 focus:outline-none focus:border-crt-phosphor disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="peer-instance-token" className="block text-xs font-medium text-crt-text">
              Peer Pairing Token <span className="text-crt-muted font-normal">(optional)</span>
            </label>
            <div className="relative">
              <input
                id="peer-instance-token"
                type={showPeerToken ? 'text' : 'password'}
                value={peerToken}
                disabled={checkingPeer || isPullActive}
                onChange={(e) => setPeerToken(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCheckPeer();
                  }
                }}
                placeholder="Required if source sets a token"
                autoComplete="off"
                className="w-full pl-3 pr-9 py-2 text-sm font-mono bg-crt-bg border border-crt-border rounded text-crt-text placeholder:text-crt-muted/50 focus:outline-none focus:border-crt-phosphor disabled:opacity-60"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPeerToken((v) => !v)}
                aria-label={showPeerToken ? 'Hide peer token' : 'Show peer token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-crt-muted hover:text-crt-text cursor-pointer"
              >
                {showPeerToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={checkingPeer || isPullActive || !peerUrl.trim()}
            onClick={() => void handleCheckPeer()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-display font-semibold border border-crt-phosphor bg-crt-phosphor/10 text-crt-phosphor hover:bg-crt-phosphor/20 rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checkingPeer ? 'animate-spin' : ''}`} />
            <span>{checkingPeer ? 'Checking...' : 'Check Peer'}</span>
          </button>
        </div>

        <EphemeralNotice
          message={peerError}
          tone="crimson"
          icon={<XCircle className="h-4 w-4 text-crt-crimson" />}
          onDismiss={() => setPeerError(null)}
          surfaceClassName="px-4 py-3 items-start"
        />

        {/* Live Peer Pull Status & Receipt */}
        {peerPull.phase !== 'idle' && (
          <div className="border border-crt-border-strong bg-crt-bg rounded-md p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 text-xs font-display font-semibold text-crt-text">
                  {peerPull.phase === 'completed' ? (
                    <CheckCircle2 className="h-4 w-4 text-crt-phosphor shrink-0" />
                  ) : peerPull.phase === 'failed' ? (
                    <XCircle className="h-4 w-4 text-crt-crimson shrink-0" />
                  ) : peerPull.phase === 'canceled' ? (
                    <AlertTriangle className="h-4 w-4 text-crt-amber shrink-0" />
                  ) : (
                    <ArrowDownToLine className="h-4 w-4 text-crt-phosphor animate-pulse shrink-0" />
                  )}
                  <span className="truncate">
                    {peerPull.phase === 'connecting'
                      ? `Connecting to ${peerPull.peerUrl || 'peer'}...`
                      : peerPull.phase === 'pulling'
                        ? `Pulling from ${peerPull.peerName || peerPull.peerUrl}`
                        : peerPull.phase === 'completed'
                          ? `Peer Pull Complete · ${peerPull.peerName || peerPull.peerUrl}`
                          : peerPull.phase === 'canceled'
                            ? `Peer Pull Canceled · ${peerPull.peerName || peerPull.peerUrl}`
                            : `Peer Pull Failed · ${peerPull.peerName || peerPull.peerUrl}`}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-crt-muted tabular-nums">
                  {peerPull.completedReleases}/{peerPull.totalReleases} releases verified
                  {peerPull.totalBytes > 0
                    ? ` · ${formatBytes(peerPull.transferredBytes)} / ${formatBytes(peerPull.totalBytes)}`
                    : ''}
                  {isPullActive && peerPull.bytesPerSec > 0
                    ? ` · ${formatSpeed(peerPull.bytesPerSec)}`
                    : ''}
                  {peerPull.sourceEvictedReleases > 0
                    ? ` · ${peerPull.sourceEvictedReleases} freed on source`
                    : ''}
                  {peerPull.curationMerged && peerPull.curationMerged.totalChanges > 0
                    ? ` · ${peerPull.curationMerged.totalChanges} curation update${peerPull.curationMerged.totalChanges === 1 ? '' : 's'} merged`
                    : ''}
                </div>
              </div>

              {isPullActive && (
                <button
                  type="button"
                  disabled={cancelingPull}
                  onClick={() => void handleCancelPull()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-crt-crimson/60 text-crt-crimson hover:bg-crt-crimson/10 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Square className="h-3 w-3" />
                  <span>{cancelingPull ? 'Canceling...' : 'Cancel'}</span>
                </button>
              )}
            </div>

            <div className="h-1.5 w-full bg-crt-surface rounded overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  peerPull.phase === 'failed'
                    ? 'bg-crt-crimson'
                    : peerPull.phase === 'canceled'
                      ? 'bg-crt-amber'
                      : 'bg-crt-phosphor'
                }`}
                style={{ width: `${pullProgressPct}%` }}
              />
            </div>

            {isPullActive && (peerPull.currentReleaseTitle || peerPull.currentFilename) && (
              <div className="text-[11px] font-mono text-crt-text truncate">
                {peerPull.currentReleaseTitle}
                {peerPull.currentFilename ? (
                  <span className="text-crt-muted"> · {peerPull.currentFilename}</span>
                ) : null}
              </div>
            )}

            {peerPull.error && (
              <div className="text-xs font-mono text-crt-crimson">{peerPull.error}</div>
            )}

            {peerPull.failures.length > 0 && (
              <div className="border-t border-crt-border/60 pt-2.5 space-y-1">
                <div className="text-[11px] font-mono text-crt-amber">
                  {peerPull.failures.length} release{peerPull.failures.length === 1 ? '' : 's'} could not be transferred (source files were left untouched):
                </div>
                <div className="max-h-28 overflow-y-auto space-y-0.5 text-[11px] font-mono text-crt-muted">
                  {peerPull.failures.map((item, idx) => (
                    <div key={`${item.releaseTitle}-${idx}`} className="truncate">
                      <span className="text-crt-text">{item.releaseTitle}</span>: {item.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Diff Preview Panel */}
        {preview && !isPullActive && (
          <div className="border border-crt-border-strong bg-crt-bg rounded-md p-4 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-crt-border pb-3">
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-display font-semibold text-crt-text truncate">
                  Peer Connected: {preview.instanceName}
                </div>
                <div className="text-[11px] font-mono text-crt-muted tabular-nums">
                  v{preview.appVersion} · {preview.totalPeerReleases} downloaded on peer ·{' '}
                  {preview.alreadyPresentReleases} already local ·{' '}
                  <span className="text-crt-phosphor">
                    {preview.missingReleases} missing ({formatBytes(preview.missingBytes)})
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="text-[11px] font-mono text-crt-muted hover:text-crt-text cursor-pointer"
              >
                Dismiss
              </button>
            </div>

            {preview.systems.length === 0 ? (
              <p className="text-xs font-mono text-crt-muted">
                All downloaded releases on {preview.instanceName} are already present in this instance.
              </p>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-crt-text">
                    Consoles to Pull ({selectedSystems.length}/{preview.systems.length})
                  </span>
                  {preview.systems.length > 1 && (
                    <div className="flex items-center gap-3 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => setSelectedSystems(preview.systems.map((s) => s.systemName))}
                        className="text-crt-phosphor hover:underline cursor-pointer"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedSystems([])}
                        className="text-crt-muted hover:text-crt-text hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {preview.systems.map((sys) => {
                    const checked = selectedSystemsSet.has(sys.systemName);
                    const display = resolveSystemDisplayInfo(sys.systemName).displayName;
                    return (
                      <label
                        key={sys.systemName}
                        className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-crt-phosphor/60 bg-crt-phosphor/5 text-crt-text'
                            : 'border-crt-border bg-crt-surface/40 text-crt-muted hover:border-crt-border-strong'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSystemSelection(sys.systemName)}
                            className="h-3.5 w-3.5 accent-crt-phosphor rounded shrink-0 cursor-pointer"
                          />
                          <span className="truncate font-medium">{display}</span>
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-crt-muted shrink-0">
                          {sys.missingReleases} · {formatBytes(sys.missingBytes)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Transfer options: Curation merge & Source cleanup */}
            <div className="border-t border-crt-border pt-3.5 space-y-3">
              <label className="flex items-start gap-2.5 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={mergeCuration}
                  disabled={preview.curation.totalChanges === 0}
                  onChange={(e) => setMergeCuration(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-crt-phosphor rounded cursor-pointer disabled:opacity-45"
                />
                <span className="space-y-0.5">
                  <span
                    className={`block font-medium ${
                      preview.curation.totalChanges === 0 ? 'text-crt-muted' : 'text-crt-text'
                    }`}
                  >
                    Merge library curation additively
                  </span>
                  <span className="block text-[11px] font-mono text-crt-muted">
                    {preview.curation.totalChanges > 0
                      ? `${formatCurationPreviewParts(preview.curation)} (keeps existing local values)`
                      : 'No new favorites, collections, ratings, or sync rules to merge.'}
                  </span>
                </span>
              </label>

              <label
                className={`flex items-start gap-2.5 text-xs select-none ${
                  preview.canRemoteEvict && selectedSummary.releases > 0
                    ? 'cursor-pointer'
                    : 'cursor-not-allowed opacity-70'
                }`}
              >
                <input
                  type="checkbox"
                  checked={freeSourceSpace && preview.canRemoteEvict && selectedSummary.releases > 0}
                  disabled={!preview.canRemoteEvict || selectedSummary.releases === 0}
                  onChange={(e) => setFreeSourceSpace(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-crt-amber rounded cursor-pointer disabled:opacity-45"
                />
                <span className="space-y-0.5">
                  <span className="block font-medium text-crt-text">
                    Free space on source after verified transfer
                  </span>
                  <span className="block text-[11px] font-mono text-crt-muted">
                    {!preview.canRemoteEvict
                      ? `Disabled: generate a Peer Pairing Token on ${preview.instanceName} to allow remote source cleanup.`
                      : freeSourceSpace
                        ? 'Each release is removed from the source only after size + SHA-256 verification succeeds on this instance.'
                        : 'Optional move mode: leaves source metadata & curation intact and frees local ROM archives on the source after verification.'}
                  </span>
                </span>
              </label>
            </div>

            {/* Action footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-crt-border pt-3.5">
              <div className="text-xs font-mono text-crt-muted tabular-nums">
                {selectedSummary.releases > 0 ? (
                  <>
                    Ready to pull{' '}
                    <span className="text-crt-text">
                      {selectedSummary.releases} release{selectedSummary.releases === 1 ? '' : 's'}
                    </span>{' '}
                    ({selectedSummary.files} file{selectedSummary.files === 1 ? '' : 's'} ·{' '}
                    {formatBytes(selectedSummary.bytes)})
                    {freeSourceSpace && preview.canRemoteEvict ? (
                      <span className="text-crt-amber"> · Free source space enabled</span>
                    ) : null}
                  </>
                ) : mergeCuration && preview.curation.totalChanges > 0 ? (
                  <>
                    Ready to merge{' '}
                    <span className="text-crt-text">
                      {preview.curation.totalChanges} curation update
                      {preview.curation.totalChanges === 1 ? '' : 's'}
                    </span>
                  </>
                ) : (
                  'Select one or more consoles or enable curation merge to continue.'
                )}
              </div>

              <button
                type="button"
                disabled={!canStartPull}
                onClick={() => void handleStartPull()}
                className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-display font-semibold border border-crt-phosphor bg-crt-phosphor/15 text-crt-phosphor hover:bg-crt-phosphor/25 rounded transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span>
                  {startingPull
                    ? 'Starting Transfer...'
                    : selectedSummary.releases > 0
                      ? `Pull ${selectedSummary.releases} Release${selectedSummary.releases === 1 ? '' : 's'}`
                      : 'Merge Curation'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
