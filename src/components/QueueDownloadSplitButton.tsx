import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpToLine, ChevronDown, Download } from 'lucide-react';

export type QueueSplitButtonVariant =
  | 'phosphor-outline'
  | 'phosphor-solid'
  | 'amber-outline'
  | 'amber-solid';

export type QueueSplitButtonSize = 'xs' | 'sm' | 'md' | 'footer';

export interface QueueDownloadSplitButtonProps {
  label: string;
  loadingLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  title?: string;
  /**
   * When false (queue is completely idle), renders as a clean single button with zero extra chrome.
   * When true (downloads are active or waiting), attaches a compact split chevron menu for 1-step "Queue Up Next".
   */
  showPriorityMenu: boolean;
  waitingQueueCount?: number;
  onQueue: (priority: boolean) => void | Promise<void>;
  variant?: QueueSplitButtonVariant;
  size?: QueueSplitButtonSize;
  beam?: boolean;
  stopPropagation?: boolean;
  menuAlign?: 'left' | 'right';
}

const MENU_WIDTH_PX = 240;
const MENU_EST_HEIGHT_PX = 114;

export function QueueDownloadSplitButton({
  label,
  loadingLabel = 'Queueing...',
  loading = false,
  disabled = false,
  title,
  showPriorityMenu,
  waitingQueueCount = 0,
  onQueue,
  variant = 'phosphor-outline',
  size = 'sm',
  beam = false,
  stopPropagation = true,
  menuAlign = 'right',
}: QueueDownloadSplitButtonProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuCoords, setMenuCoords] = useState<{
    top: number;
    left: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isDisabled = disabled || loading;

  const updateMenuPosition = useCallback(() => {
    const anchor = containerRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;

    const spaceBelow = vh - rect.bottom;
    const spaceAbove = rect.top;
    const placement: 'bottom' | 'top' =
      spaceBelow < MENU_EST_HEIGHT_PX + gap && spaceAbove > spaceBelow ? 'top' : 'bottom';

    const rawLeft = menuAlign === 'left' ? rect.left : rect.right - MENU_WIDTH_PX;
    const left = Math.max(8, Math.min(rawLeft, vw - MENU_WIDTH_PX - 8));
    const top =
      placement === 'bottom'
        ? Math.min(rect.bottom + gap, vh - MENU_EST_HEIGHT_PX - 8)
        : Math.max(8, rect.top - gap);

    setMenuCoords({ top, left, placement });
  }, [menuAlign]);

  useEffect(() => {
    if (!showPriorityMenu || isDisabled) {
      setMenuOpen(false);
    }
  }, [showPriorityMenu, isDisabled]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    updateMenuPosition();
  }, [menuOpen, updateMenuPosition]);

  useEffect(() => {
    if (!menuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        (containerRef.current?.contains(target) || menuRef.current?.contains(target))
      ) {
        return;
      }
      setMenuOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
      }
    };

    const handleDismissOnScrollOrResize = () => {
      setMenuOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleDismissOnScrollOrResize, true);
    window.addEventListener('resize', handleDismissOnScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleDismissOnScrollOrResize, true);
      window.removeEventListener('resize', handleDismissOnScrollOrResize);
    };
  }, [menuOpen]);

  const sizeStyles = (() => {
    switch (size) {
      case 'xs':
        return {
          single: 'gap-1 px-2 py-0.5 text-[11px] font-medium',
          main: 'gap-1 pl-2 pr-1.5 py-0.5 text-[11px] font-medium',
          chevronBtn: 'px-1 py-0.5',
          icon: 'h-3 w-3 shrink-0',
          chevron: 'h-3 w-3 shrink-0',
        };
      case 'sm':
        return {
          single: 'gap-1 px-2.5 py-1 text-[11px] font-medium',
          main: 'gap-1 pl-2.5 pr-2 py-1 text-[11px] font-medium',
          chevronBtn: 'px-1.5 py-1',
          icon: 'h-3 w-3 shrink-0',
          chevron: 'h-3 w-3 shrink-0',
        };
      case 'md':
        return {
          single: 'gap-1.5 px-3.5 py-1.5 text-xs font-semibold',
          main: 'gap-1.5 pl-3.5 pr-2.5 py-1.5 text-xs font-semibold',
          chevronBtn: 'px-2 py-1.5',
          icon: 'h-3.5 w-3.5 shrink-0',
          chevron: 'h-3.5 w-3.5 shrink-0',
        };
      case 'footer':
        return {
          single: 'gap-2 px-4 py-2 text-xs font-semibold',
          main: 'gap-2 pl-4 pr-3 py-2 text-xs font-semibold',
          chevronBtn: 'px-2 py-2',
          icon: 'h-3.5 w-3.5 shrink-0',
          chevron: 'h-3.5 w-3.5 shrink-0',
        };
    }
  })();

  const variantStyles = (() => {
    switch (variant) {
      case 'phosphor-solid':
        return {
          wrapper: 'bg-crt-phosphor text-crt-bg',
          hover: 'hover:brightness-110',
          divider: 'border-crt-bg/25',
          chevronHover: 'hover:bg-black/15',
          singleExtra: 'bg-crt-phosphor text-crt-bg hover:brightness-110',
        };
      case 'amber-solid':
        return {
          wrapper: 'bg-crt-amber text-crt-bg',
          hover: 'hover:brightness-110',
          divider: 'border-crt-bg/25',
          chevronHover: 'hover:bg-black/15',
          singleExtra: 'bg-crt-amber text-crt-bg hover:brightness-110',
        };
      case 'amber-outline':
        return {
          wrapper: 'border border-crt-amber/70 bg-crt-amber/10 text-crt-amber',
          hover: 'hover:bg-crt-amber/20',
          divider: 'border-crt-amber/40',
          chevronHover: 'hover:bg-crt-amber/25',
          singleExtra: 'border border-crt-amber/70 bg-crt-amber/10 text-crt-amber hover:bg-crt-amber/20',
        };
      case 'phosphor-outline':
      default:
        return {
          wrapper: 'border border-crt-phosphor/60 text-crt-phosphor',
          hover: 'hover:bg-crt-phosphor/10',
          divider: 'border-crt-phosphor/35',
          chevronHover: 'hover:bg-crt-phosphor/15',
          singleExtra: 'border border-crt-phosphor/60 text-crt-phosphor hover:bg-crt-phosphor/10',
        };
    }
  })();

  const displayLabel = loading ? loadingLabel : label;

  const handlePrimaryClick = (e: React.MouseEvent) => {
    if (stopPropagation) e.stopPropagation();
    if (isDisabled) return;
    setMenuOpen(false);
    void onQueue(false);
  };

  const handleChevronClick = (e: React.MouseEvent) => {
    if (stopPropagation) e.stopPropagation();
    if (isDisabled) return;
    setMenuOpen((prev) => !prev);
  };

  const handleSelectOption = (e: React.MouseEvent, priority: boolean) => {
    if (stopPropagation) e.stopPropagation();
    setMenuOpen(false);
    if (isDisabled) return;
    void onQueue(priority);
  };

  if (!showPriorityMenu) {
    return (
      <button
        type="button"
        disabled={isDisabled}
        title={title}
        onClick={handlePrimaryClick}
        className={`${beam ? 'crt-cta-beam ' : ''}inline-flex items-center ${sizeStyles.single} ${variantStyles.singleExtra} rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer`}
      >
        <Download className={sizeStyles.icon} />
        <span>{displayLabel}</span>
      </button>
    );
  }

  const waitingSummary =
    waitingQueueCount > 0
      ? `${waitingQueueCount.toLocaleString()} waiting`
      : null;

  return (
    <div
      ref={containerRef}
      onClick={(e) => {
        if (stopPropagation) e.stopPropagation();
      }}
      className={`${beam ? 'crt-cta-beam ' : ''}inline-flex items-stretch rounded overflow-hidden shrink-0 ${variantStyles.wrapper} ${
        isDisabled ? 'opacity-50' : ''
      }`}
    >
      <button
        type="button"
        disabled={isDisabled}
        title={title}
        onClick={handlePrimaryClick}
        className={`inline-flex items-center ${sizeStyles.main} ${variantStyles.hover} transition-colors whitespace-nowrap disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-crt-phosphor`}
      >
        <Download className={sizeStyles.icon} />
        <span>{displayLabel}</span>
      </button>
      <button
        type="button"
        disabled={isDisabled}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label="Queue priority options"
        title="Queue options — Queue Up Next or add to end of queue"
        onClick={handleChevronClick}
        className={`inline-flex items-center justify-center border-l ${variantStyles.divider} ${sizeStyles.chevronBtn} ${variantStyles.chevronHover} transition-colors disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-crt-phosphor`}
      >
        <ChevronDown
          className={`${sizeStyles.chevron} transition-transform duration-150 ${
            menuOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {menuOpen &&
        menuCoords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Download queue options"
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
            }}
            style={{
              position: 'fixed',
              top: menuCoords.top,
              left: menuCoords.left,
              width: MENU_WIDTH_PX,
              transform: menuCoords.placement === 'top' ? 'translateY(-100%)' : undefined,
            }}
            className="z-[90] rounded-md border border-crt-border-strong bg-crt-bg shadow-2xl py-1 font-mono text-left"
          >
            <button
              type="button"
              role="menuitem"
              onClick={(e) => handleSelectOption(e, true)}
              className="w-full px-3 py-2 flex items-start gap-2.5 text-left hover:bg-crt-phosphor/12 transition-colors cursor-pointer group focus-visible:outline-none focus-visible:bg-crt-phosphor/15"
            >
              <ArrowUpToLine className="h-3.5 w-3.5 mt-0.5 shrink-0 text-crt-phosphor" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-crt-phosphor leading-tight">
                  Queue Up Next
                </span>
                <span className="block text-[10px] text-crt-muted leading-snug mt-0.5 tabular-nums">
                  {waitingSummary
                    ? `Jump ahead of ${waitingSummary}`
                    : 'Pin to front of active queue'}
                </span>
              </span>
            </button>
            <div className="my-1 border-t border-crt-border/70" />
            <button
              type="button"
              role="menuitem"
              onClick={(e) => handleSelectOption(e, false)}
              className="w-full px-3 py-2 flex items-start gap-2.5 text-left hover:bg-crt-elevated transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-crt-elevated"
            >
              <Download className="h-3.5 w-3.5 mt-0.5 shrink-0 text-crt-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-crt-text leading-tight">
                  Add to End of Queue
                </span>
                <span className="block text-[10px] text-crt-muted leading-snug mt-0.5 tabular-nums">
                  {waitingSummary
                    ? `Append behind ${waitingSummary}`
                    : 'Download after current transfer'}
                </span>
              </span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
