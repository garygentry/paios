// fswatch source — wake on filesystem change.
//
// The simplest possible external ingress and the easiest to demo: touch a file,
// the resident wakes. No dsh equivalent — a pure finding-01-path source.

import { watch } from 'node:fs'
import type { TriggerSource } from '../types.js'

export interface FsWatchOptions {
  /** File or directory to watch. */
  path: string
  /** Wake framing. A default referencing the path is used if omitted. */
  text?: string
  /** Coalesce bursts of events within this window (ms). Default 200. */
  debounceMs?: number
}

/** Watch a path and fire (debounced) on any change event. */
export function fsWatchSource(opts: FsWatchOptions): TriggerSource {
  const debounceMs = opts.debounceMs ?? 200
  return {
    kind: 'fswatch',
    start(rt) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const watcher = watch(opts.path, (eventType, filename) => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          const where = filename ?? opts.path
          rt.fire({
            text:
              opts.text ??
              `Filesystem change at ${opts.path} (${eventType} ${where}): no human sent this. ` +
                `Inspect what changed and take the next useful step, or reply briefly if nothing is needed.`,
            note: `${eventType} ${where}`,
          })
        }, debounceMs)
      })
      watcher.on('error', (err) => rt.log('watch error', err))
      return () => {
        if (timer) clearTimeout(timer)
        watcher.close()
      }
    },
  }
}
