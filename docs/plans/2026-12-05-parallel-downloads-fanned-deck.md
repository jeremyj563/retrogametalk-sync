---
title: Parallel Downloads Fanned Release Deck
status: implemented
created_at: 2026-12-05T17:19:42Z
implemented_at: 2026-12-05T17:25:00Z
---

# Parallel Downloads Fanned Release Deck

Displays all concurrently downloading releases simultaneously in the Monitor hero as a tactile, fanned overlapping card deck—each card showing live boxart, title, console, and individual transfer progress—so users can flip between active releases or open any release's full details drawer without losing the combined progress overview.

## Confirmed Design Decisions

- **Card Arrangement**: Fanned overlapping deck with peekable right edges whenever 2 or more distinct releases download simultaneously (preserving the single-release Hero Showcase when only 1 release is active, including multi-disc workers for the same release).
- **Click & Flip Interaction**: Click any peeking background card to bring it to the front; click the focused front card to open its Game Details drawer (`GameDetailDrawer`), complemented by `‹ 1 / N ›` stepper buttons, Left/Right keyboard navigation, and clickable rows in the Details drawer.
- **Progress & Details Relationship**: Per-release progress bar, bytes, speed, and percentage on every card, paired with the existing **Combined progress** summary bar and collapsible **Details** worker drawer directly beneath the deck.
- **Focus Stability**: Keeps the user's focused front card steady across live status updates and smoothly promotes the next active release in deck order once the focused release finishes.

## Summary of Implementation

- Added pure grouping, stable arrival-order tracking, focus-handoff resolution, circular deck rotation, and GPU-composited fanned geometry helpers (`src/utils/parallelReleaseDeck.ts`).
- Built `ParallelReleaseDeck` (`src/components/ParallelReleaseDeck.tsx`) with adaptive front boxart, right-aligned peeking edge strips showing mini boxart + title + live `%` + mini progress bars, recessed CRT fallback covers, responsive mobile switcher strip, and zero-pill tabular typography.
- Added compositor-only `transform`/`opacity` fan transitions and reduced-motion / `uiMotion="off"` overrides in `src/index.css`.
- Wired the deck into `OverviewPanel` above the Combined progress bar and synchronized worker rows in the Details drawer with deck focus and quick-inspect.
- Added unit tests in `tests/parallelReleaseDeck.test.ts`.
