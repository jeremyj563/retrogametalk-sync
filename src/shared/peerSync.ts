export interface StorageReconcileResult {
  scannedDirectories: number;
  releasesImported: number;
  releasesUpgraded: number;
  filesImported: number;
  releasesOffloaded: number;
  filesOffloaded: number;
  skippedMissingCheck: boolean;
  elapsedMs: number;
  downloadDir: string;
}

export interface PeerManifestFile {
  id: number;
  filename: string;
  displayLabel: string;
  fileRole: string;
  fileSizeBytes: number;
  remoteUrl: string;
  remotePath: string;
  downloadedAt: string | null;
}

export interface PeerManifestRelease {
  id: number;
  remoteUrl: string;
  remotePath: string;
  systemName: string;
  title: string;
  releaseType: string;
  releaseTags: string[];
  publishedAt: string | null;
  remoteUpdatedAt: string | null;
  metadata: Record<string, unknown> | null;
  hasCover: boolean;
  coverFilename: string | null;
  screenshotNames: string[];
  files: PeerManifestFile[];
  totalBytes: number;
}

export interface PeerCurationCollection {
  name: string;
  description: string | null;
  remoteUrls: string[];
}

export interface PeerCurationRating {
  remoteUrl: string;
  userRating: number;
  userRatingVotes: number | null;
}

export interface PeerCurationOverride {
  remoteUrl: string;
  syncOverride: 'pin' | 'ignore';
}

export interface PeerCurationSnapshot {
  favorites: string[];
  collections: PeerCurationCollection[];
  ratings: PeerCurationRating[];
  syncOverrides: PeerCurationOverride[];
}

export interface PeerManifestResponse {
  protocol: 'rgt-sync-peer-v1';
  instanceName: string;
  appVersion: string;
  generatedAt: string;
  tokenProtected: boolean;
  canRemoteEvict: boolean;
  totalDownloadedReleases: number;
  totalBytes: number;
  releases: PeerManifestRelease[];
  curation: PeerCurationSnapshot;
}

export interface PeerSystemDiffSummary {
  systemName: string;
  missingReleases: number;
  missingFiles: number;
  missingBytes: number;
  alreadyPresentReleases: number;
}

export interface PeerCurationDiffSummary {
  newFavorites: number;
  newCollections: number;
  newCollectionMemberships: number;
  newRatings: number;
  newSyncOverrides: number;
  totalChanges: number;
}

export interface PeerPreviewSampleRelease {
  id: number;
  title: string;
  systemName: string;
  fileCount: number;
  bytes: number;
}

export interface PeerPreviewResponse {
  peerUrl: string;
  instanceName: string;
  appVersion: string;
  tokenProtected: boolean;
  canRemoteEvict: boolean;
  totalPeerReleases: number;
  alreadyPresentReleases: number;
  missingReleases: number;
  missingFiles: number;
  missingBytes: number;
  systems: PeerSystemDiffSummary[];
  sampleReleases: PeerPreviewSampleRelease[];
  curation: PeerCurationDiffSummary;
}

export type PeerPullPhase =
  | 'idle'
  | 'connecting'
  | 'pulling'
  | 'merging'
  | 'completed'
  | 'canceled'
  | 'failed';

export interface PeerPullFailureRecord {
  releaseTitle: string;
  systemName: string;
  reason: string;
}

export interface PeerPullStatusSnapshot {
  jobId: number;
  phase: PeerPullPhase;
  peerUrl: string | null;
  peerName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  totalReleases: number;
  completedReleases: number;
  skippedReleases: number;
  failedReleases: number;
  totalFiles: number;
  completedFiles: number;
  totalBytes: number;
  transferredBytes: number;
  bytesPerSec: number;
  currentReleaseTitle: string | null;
  currentFilename: string | null;
  mergeCuration: boolean;
  freeSourceSpace: boolean;
  curationMerged: PeerCurationDiffSummary | null;
  sourceEvictedReleases: number;
  sourceFreedBytes: number;
  error: string | null;
  failures: PeerPullFailureRecord[];
}

export interface PeerTokenStateResponse {
  hasToken: boolean;
  lockedByEnv: boolean;
  token?: string;
}

export function createIdlePeerPullStatus(): PeerPullStatusSnapshot {
  return {
    jobId: 0,
    phase: 'idle',
    peerUrl: null,
    peerName: null,
    startedAt: null,
    finishedAt: null,
    totalReleases: 0,
    completedReleases: 0,
    skippedReleases: 0,
    failedReleases: 0,
    totalFiles: 0,
    completedFiles: 0,
    totalBytes: 0,
    transferredBytes: 0,
    bytesPerSec: 0,
    currentReleaseTitle: null,
    currentFilename: null,
    mergeCuration: true,
    freeSourceSpace: false,
    curationMerged: null,
    sourceEvictedReleases: 0,
    sourceFreedBytes: 0,
    error: null,
    failures: [],
  };
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '0.0.0.0',
  '::',
  '[::]',
]);

/**
 * Validates and normalizes a peer rgt-sync base URL.
 * Allows http/https on LAN, Tailscale, mDNS (.local), localhost, and standard hostnames,
 * while explicitly blocking cloud instance metadata and link-local addresses.
 */
export function validateAndNormalizePeerUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a peer rgt-sync URL (for example, http://laptop.local:3000).' };
  }
  const hasExplicitScheme =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^(?:file|javascript|data|mailto):/i.test(trimmed);
  const withScheme = hasExplicitScheme ? trimmed : `http://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'Invalid peer URL format. Use http://host:port or https://host.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Peer URL must start with http:// or https://.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Do not embed credentials in the peer URL; use the Peer Pairing Token field instead.' };
  }

  const hostLower = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostLower) {
    return { ok: false, error: 'Peer URL must include a hostname or IP address.' };
  }

  if (
    BLOCKED_METADATA_HOSTS.has(hostLower) ||
    hostLower.startsWith('169.254.') ||
    hostLower.startsWith('fe80:') ||
    hostLower.startsWith('::ffff:169.254.')
  ) {
    return { ok: false, error: 'Link-local and cloud metadata addresses are not permitted as peer targets.' };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.protocol}//${parsed.host}${normalizedPath}`;
  return { ok: true, url: normalized };
}

/**
 * Normalizes a RetroGameTalk catalog release URL for cross-instance matching.
 */
export function canonicalizePeerRemoteUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const withoutHash = trimmed.split('#')[0].split('?')[0].trim();
  try {
    const u = new URL(withoutHash);
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${cleanPath}`;
  } catch {
    return withoutHash.replace(/\/+$/, '').toLowerCase();
  }
}

export function buildRsyncHelperCommand(downloadDir: string, apiOrigin: string): string {
  const cleanDir = (downloadDir || '/run/repo').replace(/\/+$/, '');
  const cleanOrigin = (apiOrigin || 'http://localhost:3000').replace(/\/+$/, '');
  return [
    `rsync -avh --progress --exclude='*.part*' --exclude='scraper.db*' --exclude='.rgt-data/' \\`,
    `  /path/on/laptop/repository/ "${cleanDir}/" \\`,
    `  && curl -fsS -X POST "${cleanOrigin}/api/storage/reconcile"`,
  ].join('\n');
}
