// schedule source — host-driven wall-clock cadence.
//
// This is the *host* scheduling path from finding 02: sub-5-min, fixed-interval,
// host-created cadence that wakes a specific resident regardless of conversation.
// It is deliberately NOT dsh's schedule/ package — that one serves conversational,
// agent-authored, >=5-min reminders and a resident composes it directly. Here the
// host owns the timer and drives the wake on the finding-01 followup path.

import type { TriggerSource } from '../types.js'

export interface ScheduleOptions {
  /** Fire every this-many milliseconds. Must be > 0. */
  everyMs: number
  /** Wake framing. A sensible default is used if omitted. */
  text?: string
}

const DEFAULT_TEXT =
  'Scheduled wake (paios host timer): no human sent this. Check your standing goal ' +
  'and take the next useful step, or reply briefly that nothing is due.'

/** A fixed-rate host timer that fires on every interval. */
export function scheduleSource(opts: ScheduleOptions): TriggerSource {
  if (!(opts.everyMs > 0)) {
    throw new Error(`@paios/triggers schedule: everyMs must be > 0, got ${opts.everyMs}`)
  }
  const text = opts.text ?? DEFAULT_TEXT
  return {
    kind: 'schedule',
    start(rt) {
      const timer = setInterval(() => {
        rt.fire({ text, note: `interval ${opts.everyMs}ms` })
      }, opts.everyMs)
      // Don't keep the process alive for the timer alone (residency is owned by
      // the agent-loop fiber, not by this interval).
      timer.unref?.()
      return () => clearInterval(timer)
    },
  }
}
