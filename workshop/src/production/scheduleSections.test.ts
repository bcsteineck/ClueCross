import { describe, expect, it } from 'vitest'
import type { ScheduleEntry } from './contract'
import { scheduleSections } from './scheduleSections'

const entry = (publishDate: string, status: ScheduleEntry['status'], releaseInstant = `${publishDate}T03:00:00.000Z`): ScheduleEntry => ({
  puzzleId: `p-${publishDate}`,
  clue: publishDate,
  publishDate,
  releaseInstant,
  contentFingerprint: 'a'.repeat(64),
  status,
  removable: status === 'scheduled',
})

const ids = (entries: ScheduleEntry[]) => entries.map((item) => item.publishDate)

describe('scheduleSections', () => {
  it('puts the current puzzle first, then scheduled puzzles by date ascending', () => {
    const { upcoming } = scheduleSections([
      entry('2026-12-25', 'scheduled'),
      entry('2026-12-20', 'released'),
      entry('2027-01-01', 'scheduled'),
      entry('2026-12-23', 'scheduled'),
      entry('2026-12-22', 'current'),
    ])
    expect(ids(upcoming)).toEqual(['2026-12-22', '2026-12-23', '2026-12-25', '2027-01-01'])
    expect(upcoming[0].status).toBe('current')
  })

  it('groups released puzzles by month, newest month and date first, across a year boundary', () => {
    const { history } = scheduleSections([
      entry('2025-12-30', 'released'),
      entry('2026-01-02', 'released'),
      entry('2025-12-31', 'released'),
      entry('2026-02-01', 'released'),
      entry('2026-01-31', 'released'),
      entry('2026-02-02', 'current'),
      entry('2026-02-03', 'scheduled'),
    ])
    expect(history.map((month) => month.key)).toEqual(['2026-02', '2026-01', '2025-12'])
    expect(history.map((month) => ids(month.entries))).toEqual([['2026-02-01'], ['2026-01-31', '2026-01-02'], ['2025-12-31', '2025-12-30']])
  })

  it('groups by the puzzle date, not the release instant (which falls on the evening before)', () => {
    // Released at 10 PM ET on November 30 (December 1 03:00 UTC), but it is December 1's puzzle;
    // and December 1's release instant is still in November in Eastern time.
    const { history } = scheduleSections([
      entry('2026-12-01', 'released', '2026-12-01T03:00:00.000Z'),
      entry('2026-11-30', 'released', '2026-11-30T03:00:00.000Z'),
    ])
    expect(history.map((month) => [month.key, ids(month.entries)])).toEqual([
      ['2026-12', ['2026-12-01']],
      ['2026-11', ['2026-11-30']],
    ])
  })

  it('handles an empty calendar, and one with nothing released or nothing upcoming', () => {
    expect(scheduleSections([])).toEqual({ upcoming: [], history: [] })
    expect(scheduleSections([entry('2026-12-23', 'scheduled')]).history).toEqual([])
    expect(scheduleSections([entry('2026-12-20', 'released')]).upcoming).toEqual([])
  })

  it('does not reorder the schedule it was given', () => {
    const entries = [entry('2026-12-20', 'released'), entry('2026-12-21', 'released'), entry('2026-12-22', 'current')]
    scheduleSections(entries)
    expect(ids(entries)).toEqual(['2026-12-20', '2026-12-21', '2026-12-22'])
  })
})
