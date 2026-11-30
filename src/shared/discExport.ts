export type M3uLayoutMode = 'subfolder' | 'inline';
export type ChdConversionMode = 'cd' | 'dvd';
export type ChdCompressionPreset =
  | 'default'
  | 'fast_compat'
  | 'fast_zstd'
  | 'max'
  | 'uncompressed';
export type ChdHunkSizePreset = 'auto' | 'small' | 'standard' | 'large';

export interface DiscExportConfig {
  chdConvertEnabled: boolean;
  chdEligibleSystems: string[];
  chdCacheMaxGb: number;
  chdCompressionPreset: ChdCompressionPreset;
  chdHunkSizePreset: ChdHunkSizePreset;
  chdNumProcessors: number;
  m3uPlaylistEnabled: boolean;
  m3uLayout: M3uLayoutMode;
}

export interface ChdCacheStats {
  fileCount: number;
  totalBytes: number;
  maxBytes: number;
}

export interface RuntimeCapabilities {
  chdman: boolean;
  chdmanVersion: string | null;
  unrar: boolean;
  sevenZip: boolean;
  cpuCount?: number;
  chdCache: ChdCacheStats;
}

export type ChdJobStatus = 'queued' | 'extracting' | 'converting' | 'done' | 'error' | 'canceled';

export interface ChdJobSnapshot {
  jobId: string;
  itemId: number;
  fileId: number;
  targetId: string;
  mode: ChdConversionMode;
  status: ChdJobStatus;
  percent: number | null;
  cached: boolean;
  outputBytes: number | null;
  filename: string;
  detail: string | null;
  error: string | null;
  updatedAt: string;
}

export interface DiscCapableSystemOption {
  slug: string;
  label: string;
  defaultEnabled: boolean;
  dvdCapable?: boolean;
}

export const DISC_CAPABLE_SYSTEM_OPTIONS: readonly DiscCapableSystemOption[] = [
  { slug: 'psx-iso', label: 'PlayStation (PS1)', defaultEnabled: true },
  { slug: 'sega-cd-iso', label: 'Sega CD / Mega-CD', defaultEnabled: true },
  { slug: 'saturn-iso', label: 'Sega Saturn', defaultEnabled: true },
  { slug: 'pce-cd-iso', label: 'PC Engine CD / TurboGrafx-CD', defaultEnabled: true },
  { slug: 'dreamcast-iso', label: 'Sega Dreamcast', defaultEnabled: true },
  { slug: 'ps2-iso', label: 'PlayStation 2 (PS2)', defaultEnabled: true, dvdCapable: true },
  { slug: 'neo-geo-cd', label: 'Neo Geo CD', defaultEnabled: false },
  { slug: '3do-iso', label: '3DO Interactive Multiplayer', defaultEnabled: false },
  { slug: 'amiga-cd32', label: 'Amiga CD32', defaultEnabled: false },
  { slug: 'pc-fx', label: 'NEC PC-FX', defaultEnabled: false },
  { slug: 'cd-i', label: 'Philips CD-i', defaultEnabled: false },
  { slug: 'jaguar-cd', label: 'Atari Jaguar CD', defaultEnabled: false },
  { slug: 'psp-iso', label: 'PlayStation Portable (PSP)', defaultEnabled: false, dvdCapable: true },
];

export const DEFAULT_CHD_ELIGIBLE_SYSTEMS: readonly string[] = DISC_CAPABLE_SYSTEM_OPTIONS
  .filter((opt) => opt.defaultEnabled)
  .map((opt) => opt.slug);

export const CHD_CACHE_PRESET_GB: readonly number[] = [0, 5, 10, 20, 50];

export interface ChdCompressionPresetOption {
  id: ChdCompressionPreset;
  label: string;
  shortLabel: string;
  description: string;
  cdCodecs: string | null;
  dvdCodecs: string | null;
  speedLabel: string;
  sizeLabel: string;
  compatibilityNote?: string;
}

export const CHD_COMPRESSION_PRESET_OPTIONS: readonly ChdCompressionPresetOption[] = [
  {
    id: 'default',
    label: 'Balanced (chdman Default)',
    shortLabel: 'Balanced',
    description:
      'Uses chdman built-in lossless defaults (cdlz,cdzl,cdfl for CD · lzma,zlib,huff,flac for DVD). Best balance of compact size and 100% emulator compatibility.',
    cdCodecs: null,
    dvdCodecs: null,
    speedLabel: 'Medium',
    sizeLabel: 'Small',
  },
  {
    id: 'fast_compat',
    label: 'Fast (Universal Zlib)',
    shortLabel: 'Fast Zlib',
    description:
      'Zlib data + FLAC audio (cdzl,cdfl for CD · zlib,huff for DVD). Roughly 2–4× faster than LZMA while staying compatible with every CHD v5 handheld core.',
    cdCodecs: 'cdzl,cdfl',
    dvdCodecs: 'zlib,huff',
    speedLabel: 'Fast',
    sizeLabel: 'Medium (~5–10% larger)',
  },
  {
    id: 'fast_zstd',
    label: 'Ultra-Fast (Zstd)',
    shortLabel: 'Fast Zstd',
    description:
      'Zstandard data + FLAC audio (cdzs,cdfl for CD · zstd for DVD). Very fast compression with strong space savings.',
    cdCodecs: 'cdzs,cdfl',
    dvdCodecs: 'zstd',
    speedLabel: 'Very Fast',
    sizeLabel: 'Small',
    compatibilityNote:
      'Requires chdman 0.252+ and Zstd-capable emulators (DuckStation, PCSX2, Flycast, modern RetroArch). Older handheld libchdr cores may not open Zstd CHDs.',
  },
  {
    id: 'max',
    label: 'Maximum Compression (LZMA)',
    shortLabel: 'Max LZMA',
    description:
      'Forces LZMA data compression (cdlz,cdfl for CD · lzma for DVD) for the smallest possible SD card footprint at the cost of slower CPU encoding.',
    cdCodecs: 'cdlz,cdfl',
    dvdCodecs: 'lzma',
    speedLabel: 'Slow',
    sizeLabel: 'Smallest',
  },
  {
    id: 'uncompressed',
    label: 'Uncompressed (Container Only)',
    shortLabel: 'Uncompressed',
    description:
      'Passes -c none to wrap multi-track discs into a single .chd file almost instantaneously with minimal CPU use (full original disc size).',
    cdCodecs: 'none',
    dvdCodecs: 'none',
    speedLabel: 'Instant',
    sizeLabel: 'Full disc size',
  },
];

export interface ChdHunkSizePresetOption {
  id: ChdHunkSizePreset;
  label: string;
  shortLabel: string;
  description: string;
  cdBytes: number | null;
  dvdBytes: number | null;
}

export const CHD_HUNK_SIZE_PRESET_OPTIONS: readonly ChdHunkSizePresetOption[] = [
  {
    id: 'auto',
    label: 'Auto (chdman Default)',
    shortLabel: 'Auto',
    description: 'Lets chdman choose its native hunk size (19,584 B / 8 CD frames · 4,096 B DVD).',
    cdBytes: null,
    dvdBytes: null,
  },
  {
    id: 'small',
    label: 'Small (4 CD frames / 4 KB DVD)',
    shortLabel: 'Small',
    description: '9,792 B for CD · 4,096 B for DVD. Slightly lower RAM and faster random seeks on low-memory handhelds.',
    cdBytes: 9792,
    dvdBytes: 4096,
  },
  {
    id: 'standard',
    label: 'Standard (8 CD frames / 8 KB DVD)',
    shortLabel: 'Standard',
    description: '19,584 B for CD · 8,192 B for DVD. Balanced seek speed and compression ratio.',
    cdBytes: 19584,
    dvdBytes: 8192,
  },
  {
    id: 'large',
    label: 'Large (16 CD frames / 16 KB DVD)',
    shortLabel: 'Large',
    description: '39,168 B for CD · 16,384 B for DVD. Slightly tighter compression on sequential disc tracks.',
    cdBytes: 39168,
    dvdBytes: 16384,
  },
];

export const CHD_CPU_THREAD_PRESETS: readonly number[] = [0, 1, 2, 4, 6, 8, 12, 16];
export const MAX_CHD_NUM_PROCESSORS = 32;

const VALID_CHD_COMPRESSION_PRESETS = new Set<ChdCompressionPreset>(
  CHD_COMPRESSION_PRESET_OPTIONS.map((opt) => opt.id),
);
const VALID_CHD_HUNK_SIZE_PRESETS = new Set<ChdHunkSizePreset>(
  CHD_HUNK_SIZE_PRESET_OPTIONS.map((opt) => opt.id),
);

export function normalizeChdCompressionPreset(raw: unknown): ChdCompressionPreset {
  return typeof raw === 'string' && VALID_CHD_COMPRESSION_PRESETS.has(raw as ChdCompressionPreset)
    ? (raw as ChdCompressionPreset)
    : 'default';
}

export function normalizeChdHunkSizePreset(raw: unknown): ChdHunkSizePreset {
  return typeof raw === 'string' && VALID_CHD_HUNK_SIZE_PRESETS.has(raw as ChdHunkSizePreset)
    ? (raw as ChdHunkSizePreset)
    : 'auto';
}

export function normalizeChdNumProcessors(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(MAX_CHD_NUM_PROCESSORS, Math.round(raw)));
  }
  return 0;
}

export function getChdCompressionPresetOption(
  preset: ChdCompressionPreset | undefined,
): ChdCompressionPresetOption {
  const normalized = normalizeChdCompressionPreset(preset);
  return (
    CHD_COMPRESSION_PRESET_OPTIONS.find((opt) => opt.id === normalized) ||
    CHD_COMPRESSION_PRESET_OPTIONS[0]
  );
}

export function getChdHunkSizePresetOption(
  preset: ChdHunkSizePreset | undefined,
): ChdHunkSizePresetOption {
  const normalized = normalizeChdHunkSizePreset(preset);
  return (
    CHD_HUNK_SIZE_PRESET_OPTIONS.find((opt) => opt.id === normalized) ||
    CHD_HUNK_SIZE_PRESET_OPTIONS[0]
  );
}

export function hasCustomChdAdvancedSettings(
  config: Pick<DiscExportConfig, 'chdCompressionPreset' | 'chdHunkSizePreset' | 'chdNumProcessors'>,
): boolean {
  return (
    normalizeChdCompressionPreset(config.chdCompressionPreset) !== 'default' ||
    normalizeChdHunkSizePreset(config.chdHunkSizePreset) !== 'auto' ||
    normalizeChdNumProcessors(config.chdNumProcessors) > 0
  );
}

/**
 * Build strictly allowlisted `chdman` CLI arguments for `createcd` / `createdvd`.
 * Never interpolates arbitrary user text into flags; all codecs, hunk sizes, and thread counts
 * are derived from bounded, validated presets.
 */
export function buildChdmanConversionArgs(params: {
  mode: ChdConversionMode;
  inputPath: string;
  outputPath: string;
  compressionPreset?: ChdCompressionPreset;
  hunkSizePreset?: ChdHunkSizePreset;
  numProcessors?: number;
}): string[] {
  const subcommand = params.mode === 'dvd' ? 'createdvd' : 'createcd';
  const args: string[] = [subcommand, '-i', params.inputPath, '-o', params.outputPath, '--force'];

  const presetOpt = getChdCompressionPresetOption(params.compressionPreset);
  const codecs = params.mode === 'dvd' ? presetOpt.dvdCodecs : presetOpt.cdCodecs;
  if (codecs) {
    args.push('-c', codecs);
  }

  const hunkOpt = getChdHunkSizePresetOption(params.hunkSizePreset);
  const hunkBytes = params.mode === 'dvd' ? hunkOpt.dvdBytes : hunkOpt.cdBytes;
  if (hunkBytes !== null) {
    args.push('-hs', String(hunkBytes));
  }

  const threads = normalizeChdNumProcessors(params.numProcessors);
  if (threads > 0) {
    args.push('-np', String(threads));
  }

  return args;
}

export function formatChdmanCommandPreview(
  config: Pick<DiscExportConfig, 'chdCompressionPreset' | 'chdHunkSizePreset' | 'chdNumProcessors'>,
  mode: ChdConversionMode,
): string {
  const args = buildChdmanConversionArgs({
    mode,
    inputPath: mode === 'dvd' ? 'game.iso' : 'game.cue',
    outputPath: 'game.chd',
    compressionPreset: config.chdCompressionPreset,
    hunkSizePreset: config.chdHunkSizePreset,
    numProcessors: config.chdNumProcessors,
  });
  return `chdman ${args.join(' ')}`;
}

/**
 * Threshold above which a raw `.iso` is assumed to be a DVD image (`chdman createdvd`)
 * rather than a 700–800 MiB CD-ROM image (`chdman createcd`).
 */
export const DVD_ISO_SIZE_THRESHOLD_BYTES = 850 * 1024 * 1024;

const CHD_CONVERTIBLE_EXTENSIONS = new Set(['.cue', '.gdi', '.toc', '.iso']);

const DVD_FIRST_SYSTEMS = new Set(['ps2-iso', 'ps2', 'playstation-2', 'psp-iso', 'psp']);

const SYSTEM_ALIAS_MAP: Record<string, string> = {
  // PlayStation (PS1)
  psx: 'psx-iso',
  ps1: 'psx-iso',
  'psx-iso': 'psx-iso',
  'psx-isos': 'psx-iso',
  'ps1-iso': 'psx-iso',
  'ps1-isos': 'psx-iso',
  playstation: 'psx-iso',
  'playstation-1': 'psx-iso',
  // Sega CD / Mega-CD
  'sega-cd': 'sega-cd-iso',
  'sega-cd-iso': 'sega-cd-iso',
  'sega-cd-isos': 'sega-cd-iso',
  segacd: 'sega-cd-iso',
  'mega-cd': 'sega-cd-iso',
  'mega-cd-iso': 'sega-cd-iso',
  'mega-cd-isos': 'sega-cd-iso',
  megacd: 'sega-cd-iso',
  // Sega Saturn
  saturn: 'saturn-iso',
  'saturn-iso': 'saturn-iso',
  'saturn-isos': 'saturn-iso',
  'sega-saturn': 'saturn-iso',
  'sega-saturn-iso': 'saturn-iso',
  'sega-saturn-isos': 'saturn-iso',
  segasaturn: 'saturn-iso',
  // PC Engine CD / TurboGrafx-CD
  'pce-cd': 'pce-cd-iso',
  'pce-cd-iso': 'pce-cd-iso',
  'pce-cd-isos': 'pce-cd-iso',
  pcecd: 'pce-cd-iso',
  'pc-engine-cd': 'pce-cd-iso',
  'pc-engine-cd-iso': 'pce-cd-iso',
  'pc-engine-cd-isos': 'pce-cd-iso',
  pcenginecd: 'pce-cd-iso',
  'turbografx-cd': 'pce-cd-iso',
  'turbografx-cd-iso': 'pce-cd-iso',
  'turbografx-cd-isos': 'pce-cd-iso',
  turbografxcd: 'pce-cd-iso',
  'tg-cd': 'pce-cd-iso',
  tgcd: 'pce-cd-iso',
  // Sega Dreamcast
  dreamcast: 'dreamcast-iso',
  'dreamcast-iso': 'dreamcast-iso',
  'dreamcast-isos': 'dreamcast-iso',
  'sega-dreamcast': 'dreamcast-iso',
  'sega-dreamcast-iso': 'dreamcast-iso',
  'sega-dreamcast-isos': 'dreamcast-iso',
  dc: 'dreamcast-iso',
  'dc-iso': 'dreamcast-iso',
  'dc-isos': 'dreamcast-iso',
  // PlayStation 2 (PS2)
  ps2: 'ps2-iso',
  'ps2-iso': 'ps2-iso',
  'ps2-isos': 'ps2-iso',
  'playstation-2': 'ps2-iso',
  // Neo Geo CD
  'neo-geo-cd': 'neo-geo-cd',
  'neo-geo-cd-iso': 'neo-geo-cd',
  'neo-geo-cd-isos': 'neo-geo-cd',
  'neogeo-cd': 'neo-geo-cd',
  neogeocd: 'neo-geo-cd',
  neocd: 'neo-geo-cd',
  // 3DO
  '3do': '3do-iso',
  '3do-iso': '3do-iso',
  '3do-isos': '3do-iso',
  'panasonic-3do': '3do-iso',
  // Amiga CD32
  'amiga-cd32': 'amiga-cd32',
  'amiga-cd32-iso': 'amiga-cd32',
  'amiga-cd32-isos': 'amiga-cd32',
  'commodore-amiga-cd32': 'amiga-cd32',
  amigacd32: 'amiga-cd32',
  cd32: 'amiga-cd32',
  // NEC PC-FX
  'pc-fx': 'pc-fx',
  'pc-fx-iso': 'pc-fx',
  'pc-fx-isos': 'pc-fx',
  'nec-pc-fx': 'pc-fx',
  pcfx: 'pc-fx',
  // Philips CD-i
  'cd-i': 'cd-i',
  'cd-i-iso': 'cd-i',
  'cd-i-isos': 'cd-i',
  cdi: 'cd-i',
  'philips-cdi': 'cd-i',
  'philips-cd-i': 'cd-i',
  // Atari Jaguar CD
  'jaguar-cd': 'jaguar-cd',
  'jaguar-cd-iso': 'jaguar-cd',
  'jaguar-cd-isos': 'jaguar-cd',
  'atari-jaguar-cd': 'jaguar-cd',
  jaguarcd: 'jaguar-cd',
  // PlayStation Portable (PSP)
  psp: 'psp-iso',
  'psp-iso': 'psp-iso',
  'psp-isos': 'psp-iso',
  'psp-roms': 'psp-iso',
  'psp-rom': 'psp-iso',
  'playstation-portable': 'psp-iso',
};

export function canonicalizeDiscSystemSlug(systemName: string): string {
  const normalized = String(systemName || '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
  if (!normalized) return '';
  if (SYSTEM_ALIAS_MAP[normalized]) return SYSTEM_ALIAS_MAP[normalized];
  const withoutMediaSuffix = normalized.replace(/-(?:isos?|roms?|games?|discs?)$/i, '');
  if (withoutMediaSuffix && SYSTEM_ALIAS_MAP[withoutMediaSuffix]) {
    return SYSTEM_ALIAS_MAP[withoutMediaSuffix];
  }
  return normalized;
}

export function createDefaultDiscExportConfig(): DiscExportConfig {
  return {
    chdConvertEnabled: false,
    chdEligibleSystems: [...DEFAULT_CHD_ELIGIBLE_SYSTEMS],
    chdCacheMaxGb: 0,
    chdCompressionPreset: 'default',
    chdHunkSizePreset: 'auto',
    chdNumProcessors: 0,
    m3uPlaylistEnabled: false,
    m3uLayout: 'subfolder',
  };
}

export function normalizeDiscExportConfig(raw: unknown): DiscExportConfig {
  const defaults = createDefaultDiscExportConfig();
  if (!raw || typeof raw !== 'object') {
    return defaults;
  }
  const obj = raw as Partial<DiscExportConfig>;

  const chdConvertEnabled = Boolean(obj.chdConvertEnabled);
  const m3uPlaylistEnabled = Boolean(obj.m3uPlaylistEnabled);
  const m3uLayout: M3uLayoutMode = obj.m3uLayout === 'inline' ? 'inline' : 'subfolder';

  let chdCacheMaxGb = defaults.chdCacheMaxGb;
  if (typeof obj.chdCacheMaxGb === 'number' && Number.isFinite(obj.chdCacheMaxGb)) {
    chdCacheMaxGb = Math.max(0, Math.min(500, Math.round(obj.chdCacheMaxGb)));
  }

  const chdCompressionPreset = normalizeChdCompressionPreset(obj.chdCompressionPreset);
  const chdHunkSizePreset = normalizeChdHunkSizePreset(obj.chdHunkSizePreset);
  const chdNumProcessors = normalizeChdNumProcessors(obj.chdNumProcessors);

  let chdEligibleSystems = [...DEFAULT_CHD_ELIGIBLE_SYSTEMS];
  if (Array.isArray(obj.chdEligibleSystems)) {
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const item of obj.chdEligibleSystems) {
      const slug = canonicalizeDiscSystemSlug(String(item || ''));
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      cleaned.push(slug);
    }
    chdEligibleSystems = cleaned;
  }

  return {
    chdConvertEnabled,
    chdEligibleSystems,
    chdCacheMaxGb,
    chdCompressionPreset,
    chdHunkSizePreset,
    chdNumProcessors,
    m3uPlaylistEnabled,
    m3uLayout,
  };
}

export function canonicalDiscExportConfigJson(raw: unknown): string {
  const normalized = normalizeDiscExportConfig(raw);
  return JSON.stringify({
    chdConvertEnabled: normalized.chdConvertEnabled,
    chdEligibleSystems: [...normalized.chdEligibleSystems].sort(),
    chdCacheMaxGb: normalized.chdCacheMaxGb,
    chdCompressionPreset: normalized.chdCompressionPreset,
    chdHunkSizePreset: normalized.chdHunkSizePreset,
    chdNumProcessors: normalized.chdNumProcessors,
    m3uPlaylistEnabled: normalized.m3uPlaylistEnabled,
    m3uLayout: normalized.m3uLayout,
  });
}

export function isSystemEligibleForChd(
  systemName: string,
  config: DiscExportConfig | null | undefined,
): boolean {
  if (!config || !config.chdConvertEnabled) return false;
  const canonical = canonicalizeDiscSystemSlug(systemName);
  if (!canonical) return false;
  const allowed = new Set(config.chdEligibleSystems.map((s) => canonicalizeDiscSystemSlug(s)));
  return allowed.has(canonical);
}

export interface ChdTargetLike {
  kind: 'rom' | 'disc_set' | 'patch_only';
  extension: string;
  sizeBytes?: number;
  primaryEntry?: string;
}

export function isTargetConvertibleToChd(target: ChdTargetLike | null | undefined): boolean {
  if (!target || target.kind === 'patch_only') return false;
  const ext = String(target.extension || '').trim().toLowerCase();
  if (ext === '.chd') return false;
  if (target.kind === 'disc_set') {
    return ext === '.cue' || ext === '.gdi' || ext === '.toc' || !ext;
  }
  return CHD_CONVERTIBLE_EXTENSIONS.has(ext);
}

export function isDiscTargetEligibleForChd(
  systemName: string,
  target: ChdTargetLike | null | undefined,
  config: DiscExportConfig | null | undefined,
  chdmanAvailable = true,
): boolean {
  if (!chdmanAvailable) return false;
  if (!isSystemEligibleForChd(systemName, config)) return false;
  return isTargetConvertibleToChd(target);
}

export function resolveChdConversionMode(
  systemName: string,
  target: ChdTargetLike | null | undefined,
): ChdConversionMode {
  const ext = String(target?.extension || '').trim().toLowerCase();
  if (ext !== '.iso') {
    return 'cd';
  }
  const canonical = canonicalizeDiscSystemSlug(systemName);
  const sizeBytes = Number(target?.sizeBytes || 0);
  if (sizeBytes >= DVD_ISO_SIZE_THRESHOLD_BYTES) {
    return 'dvd';
  }
  if (DVD_FIRST_SYSTEMS.has(canonical)) {
    // PS2/PSP `.iso` files are predominantly DVD/UMD images; CD-sized PS2 games (< 750 MiB) use createcd
    return sizeBytes > 0 && sizeBytes < 740 * 1024 * 1024 ? 'cd' : 'dvd';
  }
  return 'cd';
}

const CHD_REPLACEABLE_EXT_RE =
  /\.(?:cue|gdi|toc|iso|bin|img|mdf|mds|ccd|nrg|cdi|pbp|cso|ciso|dax|jso|rvz|gcz|wia|wbfs|ecm|zip|7z|rar|tar\.(?:gz|bz2|xz)|gz|xz|bz2|chd)$/i;

export function replaceExtensionWithChd(filename: string): string {
  const trimmed = String(filename || '').trim();
  if (!trimmed) return 'disc.chd';
  if (/\.chd$/i.test(trimmed)) return trimmed;
  const stripped = trimmed.replace(CHD_REPLACEABLE_EXT_RE, '');
  return `${stripped || 'disc'}.chd`;
}

