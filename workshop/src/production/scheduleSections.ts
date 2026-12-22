// How the Production Schedule view organizes the calendar the server sends:
// the current and scheduled puzzles first, then released puzzles grouped by
// the month of their puzzle date. Purely presentational — it never changes
// what is in the calendar. Grouping uses the DateKey itself (YYYY-MM-DD),
// never a release instant or the browser's timezone.

import type { DateKey } from '../../../src/publishing/types'
import type { ScheduleEntry } from './contract'

export interface ScheduleMonth {
  /** "YYYY-MM", from the puzzle dates in it. */
  key: string
  /** Any puzzle date in the month, for formatting its label. */
  sampleDate: DateKey
  /** Puzzle date descending. */
  entries: ScheduleEntry[]
}

export interface ScheduleSections {
  /** The current puzzle, then scheduled puzzles by puzzle date ascending. */
  upcoming: ScheduleEntry[]
  /** Released puzzles by month, newest month first. */
  history: ScheduleMonth[]
}

// DateKeys are zero-padded, so string order is calendar order.
const ascending = (a: ScheduleEntry, b: ScheduleEntry) => (a.publishDate < b.publishDate ? -1 : a.publishDate > b.publishDate ? 1 : 0)
const descending = (a: ScheduleEntry, b: ScheduleEntry) => ascending(b, a)

export function scheduleSections(entries: readonly ScheduleEntry[]): ScheduleSections {
  const current = entries.filter((entry) => entry.status === 'current').sort(ascending)
  const scheduled = entries.filter((entry) => entry.status === 'scheduled').sort(ascending)
  const released = entries.filter((entry) => entry.status === 'released').sort(descending)

  const history: ScheduleMonth[] = []
  for (const entry of released) {
    const key = entry.publishDate.slice(0, 7)
    const last = history.at(-1)
    if (last?.key === key) last.entries.push(entry)
    else history.push({ key, sampleDate: entry.publishDate, entries: [entry] })
  }

  return { upcoming: [...current, ...scheduled], history }
}
