import { ConversationError } from './errors.js'

/**
 * A viewport width in CSS pixels. The conversation surface derives its responsive
 * concession chain purely from the width — the paios-owned narrow-viewport
 * acceptance stock `dsh-client-ui-layout` never proved (Finding M4.1, rule 7).
 */
export interface Viewport {
  readonly width: number
}

/** Coarse width class. Boundaries at 640px (phone→tablet) and 1024px (tablet→desktop). */
export type Breakpoint = 'compact' | 'regular' | 'expanded'

/** How the sidebar slot renders at this width. Compact collapses it off the primary axis. */
export type SidebarMode = 'drawer' | 'rail' | 'fixed'

/** How the details slot renders at this width. Compact/regular defer it to an on-demand sheet. */
export type DetailsMode = 'sheet' | 'panel'

/**
 * The slot topology `dsh-client-ui-layout` declares (`sidebar` / `conversation` /
 * `details`), filled with the responsive concession chain. Conversation is always
 * the primary axis and the composer stays docked and reachable, so a phone can
 * stream, prompt, steer, and interrupt without a desktop-only step.
 */
export interface LayoutPlan {
  readonly breakpoint: Breakpoint
  readonly primary: 'conversation'
  readonly sidebar: SidebarMode
  readonly details: DetailsMode
  readonly composer: 'docked'
}

/** 640px: below is a phone, at/above is a tablet. */
export const COMPACT_MAX_WIDTH = 640
/** 1024px: below is a tablet, at/above is a desktop. */
export const REGULAR_MAX_WIDTH = 1024

/** Classify a viewport width into a breakpoint. Total over any finite, non-negative width. */
export function breakpointOf(width: number): Breakpoint {
  if (width < COMPACT_MAX_WIDTH) return 'compact'
  if (width < REGULAR_MAX_WIDTH) return 'regular'
  return 'expanded'
}

/**
 * The responsive layout plan for a viewport. Pure and total. Fail-closed on a
 * non-finite or negative width (`invalid-viewport`): the surface never guesses a
 * layout from a malformed measurement.
 *
 * The concession chain:
 * - **compact (phone)** — sidebar becomes a `drawer`, details an on-demand
 *   `sheet`; the conversation is full-bleed and primary; the composer stays docked.
 * - **regular (tablet)** — sidebar becomes a persistent `rail`, details stays a
 *   `sheet`.
 * - **expanded (desktop)** — sidebar is `fixed`, details is a side `panel`.
 */
export function layoutFor(viewport: Viewport): LayoutPlan {
  const { width } = viewport
  if (!Number.isFinite(width) || width < 0) {
    throw new ConversationError('invalid-viewport')
  }
  const breakpoint = breakpointOf(width)
  const sidebar: SidebarMode = breakpoint === 'compact' ? 'drawer' : breakpoint === 'regular' ? 'rail' : 'fixed'
  const details: DetailsMode = breakpoint === 'expanded' ? 'panel' : 'sheet'
  return Object.freeze({
    breakpoint,
    primary: 'conversation',
    sidebar,
    details,
    composer: 'docked',
  })
}
