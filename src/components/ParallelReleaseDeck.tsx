import { type CSSProperties, type KeyboardEvent, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Loader2,
} from 'lucide-react';
import {
  computeSyncSpeedWaveParams,
  type CrtUiMotionLevel,
} from '../shared/crtDisplay';
import { formatBytes } from '../utils/format';
import {
  type ActiveParallelReleaseCard,
  computeFannedDeckLayout,
  orderDeckFromFocus,
} from '../utils/parallelReleaseDeck';

interface DeckCoverThumbProps {
  coverUrl: string | null;
  title: string;
  variant: 'front' | 'peek' | 'mobile-chip';
  isDryRun: boolean;
  highlighted?: boolean;
}

function DeckCoverThumb({
  coverUrl,
  title,
  variant,
  isDryRun,
  highlighted = false,
}: DeckCoverThumbProps) {
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [naturalDims, setNaturalDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!coverUrl) {
      setLoadedUrl(null);
      setFailedUrl(null);
      setNaturalDims(null);
    }
  }, [coverUrl]);

  const showImg = Boolean(coverUrl && failedUrl !== coverUrl);
  const isLoaded = Boolean(coverUrl && loadedUrl === coverUrl);

  const frontWidthPx = useMemo(() => {
    if (variant !== 'front') return 0;
    const h = 84;
    if (!naturalDims || naturalDims.w <= 0 || naturalDims.h <= 0) {
      return 64;
    }
    const scaled = Math.round((naturalDims.w / naturalDims.h) * h);
    return Math.max(50, Math.min(112, scaled));
  }, [variant, naturalDims]);

  const sizeClasses =
    variant === 'front'
      ? 'h-[82px] sm:h-[86px] crt-deck-front-cover'
      : variant === 'peek'
        ? 'h-[48px] w-[36px] lg:h-[54px] lg:w-[40px]'
        : 'h-[40px] w-[32px]';

  const borderClasses = highlighted
    ? isDryRun
      ? 'border-crt-amber/80'
      : 'border-crt-phosphor/75'
    : isDryRun
      ? 'border-crt-amber/40'
      : 'border-crt-border-strong/85';

  const frameStyle =
    variant === 'front'
      ? ({ '--crt-deck-cover-w': `${frontWidthPx}px` } as CSSProperties)
      : undefined;

  return (
    <span
      style={frameStyle}
      className={`relative shrink-0 overflow-hidden rounded-sm border bg-crt-bg transition-colors duration-150 ${sizeClasses} ${borderClasses}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 flex items-center justify-center bg-crt-bg text-crt-muted/70 transition-opacity duration-150 ${
          isLoaded ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <span className="absolute inset-[2px] rounded-[2px] border border-crt-border/45" />
        <Gamepad2 className={variant === 'front' ? 'h-5 w-5 opacity-75' : 'h-3.5 w-3.5 opacity-75'} />
      </span>

      {showImg && (
        <img
          src={coverUrl!}
          alt={`${title} box art`}
          referrerPolicy="no-referrer"
          decoding="async"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNaturalDims({ w: img.naturalWidth, h: img.naturalHeight });
              setLoadedUrl(coverUrl);
            } else {
              setFailedUrl(coverUrl);
            }
          }}
          onError={() => {
            setFailedUrl(coverUrl);
          }}
          className={`relative z-10 h-full w-full object-cover transition-opacity duration-150 ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </span>
  );
}

function formatCardMetadataLine(card: ActiveParallelReleaseCard): string {
  const parts: string[] = [];
  if (card.systemName) parts.push(card.systemName);
  if (card.activeFilesCount > 1) {
    parts.push(`${card.activeFilesCount} files active`);
  } else {
    if (card.primaryFilename && card.primaryFilename !== card.title) {
      parts.push(card.primaryFilename);
    }
    if (card.totalFiles && card.totalFiles > 1 && card.fileIndex) {
      parts.push(`File ${card.fileIndex}/${card.totalFiles}`);
    }
  }
  if (card.totalChunks > 1) {
    parts.push(`${card.totalChunks} chunks`);
  }
  if (card.resumed) {
    parts.push('Resumed');
  }
  return parts.join(' · ');
}

function resolveCompactPeekStatus(card: ActiveParallelReleaseCard): {
  text: string;
  isAmber: boolean;
} {
  if (card.pct !== null) {
    return { text: `${card.pct}%`, isAmber: false };
  }
  if (card.bytesReceived > 0) {
    return { text: formatBytes(card.bytesReceived), isAmber: false };
  }
  const label = card.statusLabel || 'Connecting…';
  return {
    text: label.replace(/\.\.\.$/, '…'),
    isAmber: label !== 'Connecting…',
  };
}

export interface ParallelReleaseDeckProps {
  cards: ActiveParallelReleaseCard[];
  focusedKey: string;
  isDryRun: boolean;
  uiMotion: CrtUiMotionLevel;
  syncSpeedWave?: boolean;
  slowLoadingDetailId?: number | null;
  onFocusCard: (releaseKey: string) => void;
  onInspectItem: (itemId: number) => void;
}

export function ParallelReleaseDeck({
  cards,
  focusedKey,
  isDryRun,
  uiMotion,
  syncSpeedWave = true,
  slowLoadingDetailId = null,
  onFocusCard,
  onInspectItem,
}: ParallelReleaseDeckProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);

  const orderedDeck = useMemo(
    () => orderDeckFromFocus(cards, focusedKey),
    [cards, focusedKey],
  );
  const layout = useMemo(
    () => computeFannedDeckLayout(orderedDeck.length),
    [orderedDeck.length],
  );

  const focusedCard = orderedDeck[0] ?? null;
  const focusedNaturalIndex = useMemo(() => {
    const idx = cards.findIndex((c) => c.releaseKey === focusedKey);
    return idx >= 0 ? idx : 0;
  }, [cards, focusedKey]);

  const stepFocus = (delta: -1 | 1) => {
    if (cards.length <= 1) return;
    const nextIdx = (focusedNaturalIndex + delta + cards.length) % cards.length;
    onFocusCard(cards[nextIdx]!.releaseKey);
  };

  const handleDeckKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepFocus(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepFocus(-1);
    }
  };

  if (!focusedCard || orderedDeck.length < 2) {
    return null;
  }

  const visibleDeckCards = orderedDeck.slice(0, layout.visibleCount);
  const widePeekLayout = layout.visibleCount === 2;
  const motionAttr = uiMotion === 'off' ? 'off' : 'on';

  return (
    <div
      className="mt-3 pt-3 border-t border-crt-border/70 space-y-2.5 min-w-0"
      onKeyDown={handleDeckKeyDown}
      data-deck-motion={motionAttr}
    >
      {/* Quiet Deck Header & Flip Stepper */}
      <div className="flex items-center justify-between gap-3 text-[11px] font-mono text-crt-muted min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-crt-text/90 font-medium whitespace-nowrap shrink-0 tabular-nums">
            Downloading now ({cards.length})
          </span>
          <span aria-hidden="true" className="hidden lg:inline text-crt-border-strong">
            ·
          </span>
          <span className="hidden lg:inline truncate">
            Click a peeking card to flip · click the front card for details
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
          {layout.hiddenOverflowCount > 0 && (
            <span className="hidden sm:inline text-crt-muted/85 mr-1 whitespace-nowrap">
              +{layout.hiddenOverflowCount} more
            </span>
          )}
          <button
            type="button"
            onClick={() => stepFocus(-1)}
            aria-label="Previous active release"
            title="Previous active release (Left Arrow)"
            className="inline-flex items-center justify-center h-6 w-6 rounded-sm border border-crt-border bg-crt-bg/80 text-crt-muted hover:text-crt-text hover:border-crt-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crt-phosphor/70 transition-colors cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[4.5ch] text-center text-crt-text/90 font-medium whitespace-nowrap">
            {focusedNaturalIndex + 1} / {cards.length}
          </span>
          <button
            type="button"
            onClick={() => stepFocus(1)}
            aria-label="Next active release"
            title="Next active release (Right Arrow)"
            className="inline-flex items-center justify-center h-6 w-6 rounded-sm border border-crt-border bg-crt-bg/80 text-crt-muted hover:text-crt-text hover:border-crt-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crt-phosphor/70 transition-colors cursor-pointer"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Desktop Fanned Overlapping Deck Stage */}
      <div
        role="region"
        aria-label={`Active parallel downloads deck (${cards.length} releases)`}
        className="hidden md:block relative h-[116px] w-full select-none"
      >
        {visibleDeckCards.map((card, stackIndex) => {
          const slot = layout.slots[stackIndex]!;
          const isFront = slot.isFront;
          const isHovered = hoveredKey === card.releaseKey;
          const isSlowLoading = Boolean(
            card.itemId !== null && slowLoadingDetailId === card.itemId,
          );
          const waveParams = computeSyncSpeedWaveParams(
            card.bytesPerSec,
            uiMotion,
            syncSpeedWave,
          );
          const metaLine = formatCardMetadataLine(card);
          const peekStatus = resolveCompactPeekStatus(card);

          const cardStyle = {
            '--crt-deck-w': `${slot.cardWidthPct}%`,
            '--crt-deck-tx': `${slot.translateXPct}%`,
            '--crt-deck-scale': `${slot.scale}`,
            '--crt-deck-opacity': `${slot.opacity}`,
            '--crt-deck-z': `${slot.zIndex}`,
            '--crt-deck-peek-w': `${slot.visibleStripPctOfCard}%`,
          } as CSSProperties;

          const handleCardClick = () => {
            if (!isFront) {
              onFocusCard(card.releaseKey);
            } else if (card.itemId !== null) {
              onInspectItem(card.itemId);
            }
          };

          const ariaLabel = isFront
            ? card.itemId !== null
              ? `Inspect details for ${card.title}`
              : `${card.title} currently downloading`
            : `Bring ${card.title} to front`;

          const cardTitleTooltip = isFront
            ? card.itemId !== null
              ? `Click to inspect "${card.title}" details`
              : card.title
            : `Click to bring "${card.title}" to front`;

          return (
            <button
              key={card.releaseKey}
              type="button"
              style={cardStyle}
              data-front={isFront ? 'true' : 'false'}
              data-dry-run={isDryRun ? 'true' : 'false'}
              onClick={handleCardClick}
              onMouseEnter={() => setHoveredKey(card.releaseKey)}
              onMouseLeave={() => setHoveredKey((prev) => (prev === card.releaseKey ? null : prev))}
              onFocus={() => setHoveredKey(card.releaseKey)}
              onBlur={() => setHoveredKey((prev) => (prev === card.releaseKey ? null : prev))}
              aria-label={ariaLabel}
              aria-busy={isFront && isSlowLoading}
              title={cardTitleTooltip}
              className={`crt-release-deck-card group/deckcard absolute inset-y-0 left-0 text-left rounded-sm border overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crt-phosphor/75 cursor-pointer ${
                isFront
                  ? isDryRun
                    ? 'bg-crt-elevated/95 border-crt-amber/60 hover:border-crt-amber/90'
                    : 'bg-crt-elevated/95 border-crt-border-strong hover:border-crt-phosphor/75'
                  : isDryRun
                    ? 'bg-crt-surface border-crt-border hover:border-crt-amber/65'
                    : 'bg-crt-surface border-crt-border hover:border-crt-phosphor/60'
              }`}
            >
              {/* Front Focused Face */}
              <div
                aria-hidden={!isFront}
                className={`crt-release-deck-face absolute inset-0 p-3 flex items-stretch gap-3.5 min-w-0 ${
                  isFront ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
              >
                <DeckCoverThumb
                  coverUrl={card.coverUrl}
                  title={card.title}
                  variant="front"
                  isDryRun={isDryRun}
                  highlighted={isFront && isHovered}
                />

                <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-baseline justify-between gap-2 min-w-0">
                      <span
                        className={`crt-hero-game-title font-display text-base lg:text-[19px] font-bold tracking-tight leading-tight truncate min-w-0 transition-colors duration-150 ${
                          isFront && isHovered && card.itemId !== null
                            ? isDryRun
                              ? 'text-crt-amber'
                              : 'text-crt-phosphor'
                            : 'text-crt-text'
                        }`}
                      >
                        {card.title}
                      </span>

                      {card.itemId !== null && (
                        <span
                          aria-hidden="true"
                          className={`inline-flex items-center gap-0.5 text-[11px] font-mono whitespace-nowrap shrink-0 transition-opacity duration-150 ${
                            isHovered || isSlowLoading ? 'opacity-100' : 'opacity-65'
                          } ${isDryRun ? 'text-crt-amber' : 'text-crt-phosphor'}`}
                        >
                          {isSlowLoading ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" />
                              <span>Opening…</span>
                            </>
                          ) : (
                            <>
                              <span>Inspect</span>
                              <ArrowUpRight className="h-3 w-3" />
                            </>
                          )}
                        </span>
                      )}
                    </div>

                    {metaLine && (
                      <p className="text-[11px] font-mono text-crt-muted truncate">
                        {metaLine}
                      </p>
                    )}
                  </div>

                  {/* Per-release live progress & metrics */}
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums min-w-0">
                      <span
                        className={`truncate ${
                          !(card.bytesReceived > 0 || card.totalBytes) &&
                          card.statusLabel &&
                          card.statusLabel !== 'Connecting…'
                            ? 'text-crt-amber'
                            : 'text-crt-muted'
                        }`}
                        title={
                          !(card.bytesReceived > 0 || card.totalBytes)
                            ? card.statusDetail || undefined
                            : undefined
                        }
                      >
                        {card.bytesReceived > 0 || card.totalBytes
                          ? `${formatBytes(card.bytesReceived)}${
                              card.totalBytes ? ` / ${formatBytes(card.totalBytes)}` : ''
                            }`
                          : card.statusLabel || 'Connecting…'}
                      </span>

                      <span className="flex items-center gap-2 whitespace-nowrap shrink-0 text-crt-muted">
                        {card.bytesPerSec > 0 && (
                          <span>{formatBytes(card.bytesPerSec)}/s</span>
                        )}
                        {card.pct !== null && (
                          <>
                            {card.bytesPerSec > 0 && (
                              <span aria-hidden="true" className="text-crt-border-strong">
                                ·
                              </span>
                            )}
                            <span
                              className={`font-semibold inline-block min-w-[3.5ch] text-right ${
                                isDryRun ? 'text-crt-amber' : 'text-crt-phosphor'
                              }`}
                            >
                              {card.pct}%
                            </span>
                          </>
                        )}
                      </span>
                    </div>

                    <div
                      role="progressbar"
                      aria-label={`Download progress for ${card.title}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={card.pct ?? undefined}
                      className="h-1 w-full bg-crt-bg border border-crt-border/80 rounded-sm overflow-hidden"
                    >
                      {card.pct !== null ? (
                        <div
                          style={
                            {
                              '--crt-progress-pct': `${Math.max(3, Math.min(100, card.pct))}%`,
                              ...(waveParams.active
                                ? { '--crt-wave-duration': `${waveParams.progressWaveDurationSec}s` }
                                : {}),
                            } as CSSProperties
                          }
                          className={`h-full crt-deck-progress-fill ${
                            isDryRun ? 'bg-crt-amber/85' : 'bg-crt-phosphor/85'
                          } crt-progress-beam ${
                            waveParams.active ? 'crt-progress-beam-wave' : ''
                          } transition-[width,opacity] duration-150 ease-out motion-reduce:transition-none`}
                        />
                      ) : (
                        <div className="h-full bg-crt-phosphor/75 crt-progress-indeterminate" />
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Peeking Right-Edge Strip (visible when card is fanned behind front) */}
              <div
                aria-hidden={isFront}
                className={`crt-release-deck-peek absolute inset-y-0 right-0 flex flex-col justify-between p-2.5 pl-3 border-l border-crt-border/50 bg-gradient-to-l from-crt-surface via-crt-surface to-crt-bg/85 ${
                  isFront ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <DeckCoverThumb
                    coverUrl={card.coverUrl}
                    title={card.title}
                    variant="peek"
                    isDryRun={isDryRun}
                    highlighted={!isFront && isHovered}
                  />

                  <div className="flex-1 min-w-0 space-y-0.5">
                    <p
                      className={`font-display text-xs lg:text-[13px] font-semibold leading-snug line-clamp-2 transition-colors duration-150 ${
                        !isFront && isHovered
                          ? isDryRun
                            ? 'text-crt-amber'
                            : 'text-crt-phosphor'
                          : 'text-crt-text/95'
                      }`}
                    >
                      {card.title}
                    </p>
                    {widePeekLayout && card.systemName && (
                      <p className="text-[10px] font-mono text-crt-muted truncate">
                        {card.systemName}
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums min-w-0">
                    <span
                      className={`truncate ${
                        peekStatus.isAmber
                          ? 'text-crt-amber'
                          : card.pct !== null
                            ? isDryRun
                              ? 'text-crt-amber font-semibold'
                              : 'text-crt-phosphor font-semibold'
                            : 'text-crt-muted'
                      }`}
                    >
                      {peekStatus.text}
                    </span>
                    {widePeekLayout && card.bytesPerSec > 0 && (
                      <span className="text-crt-muted whitespace-nowrap shrink-0">
                        {formatBytes(card.bytesPerSec)}/s
                      </span>
                    )}
                  </div>

                  <div className="h-1 w-full bg-crt-bg border border-crt-border/80 rounded-sm overflow-hidden">
                    {card.pct !== null ? (
                      <div
                        style={
                          {
                            '--crt-progress-pct': `${Math.max(4, Math.min(100, card.pct))}%`,
                          } as CSSProperties
                        }
                        className={`h-full crt-deck-progress-fill ${
                          isDryRun ? 'bg-crt-amber/85' : 'bg-crt-phosphor/85'
                        } transition-[width] duration-150 ease-out motion-reduce:transition-none`}
                      />
                    ) : (
                      <div className="h-full bg-crt-phosphor/60 crt-progress-indeterminate" />
                    )}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Mobile / Narrow Viewport Deck (Full-Width Front Card + Peeking Switcher Strip) */}
      <div className="md:hidden space-y-2 min-w-0">
        {(() => {
          const isSlowLoading = Boolean(
            focusedCard.itemId !== null && slowLoadingDetailId === focusedCard.itemId,
          );
          const metaLine = formatCardMetadataLine(focusedCard);
          return (
            <button
              type="button"
              onClick={() => {
                if (focusedCard.itemId !== null) {
                  onInspectItem(focusedCard.itemId);
                }
              }}
              aria-label={
                focusedCard.itemId !== null
                  ? `Inspect details for ${focusedCard.title}`
                  : focusedCard.title
              }
              className="w-full text-left rounded-sm border border-crt-border-strong bg-crt-elevated/95 p-3 flex items-stretch gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crt-phosphor/75 cursor-pointer"
            >
              <DeckCoverThumb
                coverUrl={focusedCard.coverUrl}
                title={focusedCard.title}
                variant="front"
                isDryRun={isDryRun}
              />

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2 min-w-0">
                    <span className="font-display text-base font-bold leading-tight text-crt-text truncate min-w-0">
                      {focusedCard.title}
                    </span>
                    {focusedCard.itemId !== null && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-crt-phosphor whitespace-nowrap shrink-0">
                        {isSlowLoading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        )}
                      </span>
                    )}
                  </div>
                  {metaLine && (
                    <p className="text-[11px] font-mono text-crt-muted truncate">{metaLine}</p>
                  )}
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums min-w-0">
                    <span className="text-crt-muted truncate">
                      {focusedCard.bytesReceived > 0 || focusedCard.totalBytes
                        ? `${formatBytes(focusedCard.bytesReceived)}${
                            focusedCard.totalBytes ? ` / ${formatBytes(focusedCard.totalBytes)}` : ''
                          }`
                        : focusedCard.statusLabel || 'Connecting…'}
                    </span>
                    {focusedCard.pct !== null && (
                      <span className="text-crt-phosphor font-semibold shrink-0">
                        {focusedCard.pct}%
                      </span>
                    )}
                  </div>
                  <div className="h-1 w-full bg-crt-bg border border-crt-border/80 rounded-sm overflow-hidden">
                    {focusedCard.pct !== null ? (
                      <div
                        style={
                          {
                            '--crt-progress-pct': `${Math.max(3, Math.min(100, focusedCard.pct))}%`,
                          } as CSSProperties
                        }
                        className={`h-full crt-deck-progress-fill ${
                          isDryRun ? 'bg-crt-amber/85' : 'bg-crt-phosphor/85'
                        } transition-[width] duration-150`}
                      />
                    ) : (
                      <div className="h-full bg-crt-phosphor/70 crt-progress-indeterminate" />
                    )}
                  </div>
                </div>
              </div>
            </button>
          );
        })()}

        {/* Touch-friendly switcher strip for other concurrent releases */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {orderedDeck.slice(1).map((card) => {
            const peekStatus = resolveCompactPeekStatus(card);
            return (
              <button
                key={card.releaseKey}
                type="button"
                onClick={() => onFocusCard(card.releaseKey)}
                aria-label={`Bring ${card.title} to front`}
                className="min-h-[52px] w-full text-left rounded-sm border border-crt-border bg-crt-surface hover:border-crt-phosphor/60 px-2.5 py-2 flex items-center gap-2.5 min-w-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crt-phosphor/70"
              >
                <DeckCoverThumb
                  coverUrl={card.coverUrl}
                  title={card.title}
                  variant="mobile-chip"
                  isDryRun={isDryRun}
                />
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-display text-xs font-semibold text-crt-text truncate">
                      {card.title}
                    </span>
                    <span
                      className={`text-[10px] font-mono tabular-nums shrink-0 ${
                        peekStatus.isAmber ? 'text-crt-amber' : 'text-crt-phosphor font-semibold'
                      }`}
                    >
                      {peekStatus.text}
                    </span>
                  </div>
                  <div className="h-1 w-full bg-crt-bg border border-crt-border/80 rounded-sm overflow-hidden">
                    {card.pct !== null ? (
                      <div
                        style={
                          {
                            '--crt-progress-pct': `${Math.max(4, Math.min(100, card.pct))}%`,
                          } as CSSProperties
                        }
                        className="h-full crt-deck-progress-fill bg-crt-phosphor/85"
                      />
                    ) : (
                      <div className="h-full bg-crt-phosphor/60 crt-progress-indeterminate" />
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
