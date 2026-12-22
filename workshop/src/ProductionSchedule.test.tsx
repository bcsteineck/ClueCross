// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProductionRemoveBody, Schedule, ScheduleEntry } from './production/contract'
import type { ProductionClient } from './production/productionClient'
import { ProductionSchedule } from './ProductionSchedule'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const entry = (puzzleId: string, clue: string, publishDate: string, status: ScheduleEntry['status'], releaseInstant: string): ScheduleEntry => ({
  puzzleId,
  clue,
  publishDate,
  releaseInstant,
  contentFingerprint: `${puzzleId.length}`.repeat(64),
  status,
  removable: status === 'scheduled',
})

const SCHEDULE: Schedule = {
  asOf: '2026-10-06T16:00:00.000Z',
  entries: [
    entry('colors', 'Colors', '2026-10-05', 'released', '2026-10-05T02:00:00.000Z'),
    entry('outerspace', 'Outer Space', '2026-10-06', 'current', '2026-10-06T02:00:00.000Z'),
    entry('animals', 'Animals', '2026-10-07', 'scheduled', '2026-10-07T02:00:00.000Z'),
    entry('movies', 'Movies', '2026-10-08', 'scheduled', '2026-10-08T02:00:00.000Z'),
  ],
  summary: { currentDate: '2026-10-06', lastScheduledDate: '2026-10-08', scheduledCount: 2, filledThrough: '2026-10-08', daysAhead: 2, gaps: [], missedDates: [] },
}

function fakeClient(overrides: Partial<ProductionClient> = {}) {
  return {
    schedule: vi.fn<ProductionClient['schedule']>(async () => ({ ok: true, body: { status: 'ok', schedule: SCHEDULE } })),
    previewPublish: vi.fn<ProductionClient['previewPublish']>(),
    publish: vi.fn<ProductionClient['publish']>(),
    previewBackfill: vi.fn(),
    backfill: vi.fn(),
    previewPuzzle: vi.fn(),
    previewRemoval: vi.fn<ProductionClient['previewRemoval']>(async () => ({
      ok: true,
      body: {
        status: 'removable',
        target: SCHEDULE.entries[2],
        moves: [{ puzzleId: 'movies', clue: 'Movies', from: '2026-10-08', to: '2026-10-07' }],
      },
    })),
    remove: vi.fn<ProductionClient['remove']>(async () => ({
      ok: true,
      body: { status: 'removed', removed: SCHEDULE.entries[2], moves: [{ puzzleId: 'movies', clue: 'Movies', from: '2026-10-08', to: '2026-10-07' }] },
    })),
    ...overrides,
  }
}

const row = (text: string) => screen.getByRole('cell', { name: new RegExp(text) }).closest('tr') as HTMLElement

describe('Production Schedule', () => {
  it('reads the schedule once and shows statuses, release times, and a summary', async () => {
    const client = fakeClient()
    render(<ProductionSchedule client={client} />)
    expect(await screen.findByText('Outer Space')).toBeTruthy()
    expect(client.schedule).toHaveBeenCalledTimes(1)

    expect(within(row('Colors')).getByText('Released')).toBeTruthy()
    expect(within(row('Outer Space')).getByText('Current')).toBeTruthy()
    expect(within(row('Animals')).getByText('Scheduled')).toBeTruthy()
    expect(within(row('Animals')).getByText('October 6 at 10:00 PM ET')).toBeTruthy()
    expect(screen.getByText('October 8, 2026 (2 days ahead)')).toBeTruthy()
    expect(screen.getByText('Gaps').nextElementSibling?.textContent).toBe('None')
    expect(screen.getByText('Missed dates').nextElementSibling?.textContent).toBe('None')
    const overview = screen.getByRole('region', { name: 'Schedule Overview' })
    expect(within(overview).getByText('Missed dates')).toBeTruthy()
    expect(within(overview).getByText(/^\(as of/).textContent).toBe('(as of October 6 at 12:00 PM ET)')

    // Only scheduled rows can be removed.
    expect(within(row('Colors')).queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(within(row('Outer Space')).queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(within(row('Animals')).getByRole('button', { name: /Remove Animals/ })).toBeTruthy()

    // No polling: only an explicit Refresh reads again.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(client.schedule).toHaveBeenCalledTimes(1)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(client.schedule).toHaveBeenCalledTimes(2))
  })

  it('carries compact cells for narrow workspaces without changing what screen readers hear', async () => {
    render(<ProductionSchedule client={fakeClient()} />)
    await screen.findByText('Outer Space')
    const animals = row('Animals')

    // The compact forms (shown by CSS on a narrow workspace) are hidden from
    // assistive technology; the full forms stay as the accessible text.
    const short = [...animals.querySelectorAll('.ws-schedule__short')].map((element) => [element.textContent, element.getAttribute('aria-hidden')])
    expect(short).toEqual([
      ['10/07/26', 'true'],
      ['S', 'true'],
      ['10/06 10 PM', 'true'],
    ])
    expect(within(animals).getByText('October 7, 2026')).toBeTruthy()
    expect(within(row('Colors')).getByText('R').getAttribute('aria-hidden')).toBe('true')
    expect(within(row('Outer Space')).getByText('C').closest('[aria-hidden]')).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Releases (ET)' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeTruthy()

    // Icon actions keep their full names; the icons themselves are hidden.
    const preview = within(animals).getByRole('button', { name: 'Preview Animals (animals)' })
    const remove = within(animals).getByRole('button', { name: 'Remove Animals (animals) from the schedule…' })
    for (const button of [preview, remove]) {
      expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
      expect(button.closest('.ws-schedule__actions')).toBe(preview.closest('.ws-schedule__actions'))
    }
  })

  it('shows gaps and failures', async () => {
    const withGap = { ...SCHEDULE, summary: { ...SCHEDULE.summary, gaps: ['2026-10-04'] } }
    const client = fakeClient({
      schedule: vi
        .fn<ProductionClient['schedule']>()
        .mockResolvedValueOnce({ ok: true, body: { status: 'production-unavailable', reason: 'identity', message: 'Could not verify the Production calendar.' } })
        .mockResolvedValueOnce({ ok: true, body: { status: 'ok', schedule: withGap } }),
    })
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    expect(await screen.findByText('Could not verify the Production calendar.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('October 4, 2026')).toBeTruthy()
  })

  it('previews the backfill, requires the typed ID, removes with the previewed guards, then refreshes', async () => {
    const client = fakeClient()
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await user.click(await screen.findByRole('button', { name: /Remove Animals/ }))
    expect(client.previewRemoval).toHaveBeenCalledWith('animals')

    const panel = screen.getByRole('group', { name: 'Remove from Schedule' })
    expect(await within(panel).findByText(/Removing: Animals \(animals\) — October 7, 2026/)).toBeTruthy()
    expect(within(panel).getByText('Movies (movies): October 8, 2026 → October 7, 2026')).toBeTruthy()
    expect(within(panel).getByText(/Released puzzles will not change/)).toBeTruthy()

    const confirm = within(panel).getByRole('button', { name: 'Remove from Schedule' })
    expect(confirm).toHaveProperty('disabled', true)
    await user.type(within(panel).getByLabelText(/Type the puzzle ID/), 'animals')
    await user.click(confirm)

    expect(await within(panel).findByText(/Removed Animals \(animals\)/)).toBeTruthy()
    expect(within(panel).getByText(/1 later puzzle moved forward one day/)).toBeTruthy()
    expect(client.remove).toHaveBeenCalledTimes(1)
    expect(client.remove).toHaveBeenCalledWith({
      puzzleId: 'animals',
      expectedPublishDate: '2026-10-07',
      expectedFingerprint: SCHEDULE.entries[2].contentFingerprint,
      confirmPuzzleId: 'animals',
    })
    await waitFor(() => expect(client.schedule).toHaveBeenCalledTimes(2)) // refreshed
  })

  it.each<[string, ProductionRemoveBody | null, RegExp]>([
    ['stale', { status: 'stale', current: { ...SCHEDULE.entries[2], publishDate: '2026-10-06' } }, /schedule changed since the preview/],
    ['released', { status: 'released', target: SCHEDULE.entries[2] }, /has released and can no longer be removed/],
    ['not-found', { status: 'not-found' }, /may already have been removed/],
    ['uncertain', { status: 'production-unavailable', reason: 'uncertain', message: 'x' }, /may or may not have been removed/],
    ['no response', null, /may or may not have been removed/],
  ])('reports a %s removal result and refreshes', async (_label, body, message) => {
    const client = fakeClient({ remove: vi.fn<ProductionClient['remove']>(async () => (body ? { ok: true, body } : { ok: false })) })
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await user.click(await screen.findByRole('button', { name: /Remove Animals/ }))
    const panel = screen.getByRole('group', { name: 'Remove from Schedule' })
    await user.type(await within(panel).findByLabelText(/Type the puzzle ID/), 'animals')
    await user.click(within(panel).getByRole('button', { name: 'Remove from Schedule' }))
    expect(await within(panel).findByText(message)).toBeTruthy()
    await waitFor(() => expect(client.schedule).toHaveBeenCalledTimes(2))
  })

  it('reports a puzzle that released before the preview, without offering removal', async () => {
    const client = fakeClient({
      previewRemoval: vi.fn<ProductionClient['previewRemoval']>(async () => ({ ok: true, body: { status: 'released', target: SCHEDULE.entries[2] } })),
    })
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await user.click(await screen.findByRole('button', { name: /Remove Animals/ }))
    const panel = screen.getByRole('group', { name: 'Remove from Schedule' })
    expect(await within(panel).findByText(/has released and can no longer be removed/)).toBeTruthy()
    expect(within(panel).queryByRole('button', { name: 'Remove from Schedule' })).toBeNull()
    expect(client.remove).not.toHaveBeenCalled()
  })
})

// A calendar on December 22, 2026: history across a month and a year
// boundary, the current puzzle, and a queue running into January.
const HISTORY: Schedule = {
  asOf: '2026-12-22T16:00:00.000Z',
  entries: [
    entry('fireworks', 'Fireworks', '2025-12-31', 'released', '2025-12-31T03:00:00.000Z'),
    entry('pumpkins', 'Pumpkins', '2026-11-29', 'released', '2026-11-29T03:00:00.000Z'),
    entry('harvest', 'Harvest', '2026-11-30', 'released', '2026-11-30T03:00:00.000Z'),
    entry('winter', 'Winter', '2026-12-01', 'released', '2026-12-01T03:00:00.000Z'), // released November 30, ET
    entry('snow', 'Snow', '2026-12-20', 'released', '2026-12-20T03:00:00.000Z'),
    entry('solstice', 'Solstice', '2026-12-21', 'released', '2026-12-21T03:00:00.000Z'),
    entry('holidays', 'Holidays', '2026-12-22', 'current', '2026-12-22T03:00:00.000Z'),
    entry('cookies', 'Cookies', '2026-12-23', 'scheduled', '2026-12-23T03:00:00.000Z'),
    entry('gifts', 'Gifts', '2026-12-24', 'scheduled', '2026-12-24T03:00:00.000Z'),
    entry('newyear', 'New Year', '2027-01-01', 'scheduled', '2027-01-01T03:00:00.000Z'),
  ],
  summary: { currentDate: '2026-12-22', lastScheduledDate: '2027-01-01', scheduledCount: 3, filledThrough: '2026-12-24', daysAhead: 2, gaps: [], missedDates: [] },
}

const withEntries = (entries: ScheduleEntry[]): Schedule => ({ ...HISTORY, entries })
const scheduleOk = (schedule: Schedule) => ({ ok: true as const, body: { status: 'ok' as const, schedule } })

function historyClient(schedules: Schedule[] = [], overrides: Partial<ProductionClient> = {}) {
  const reads = vi.fn<ProductionClient['schedule']>(async () => scheduleOk(schedules.at(-1) ?? HISTORY))
  for (const schedule of schedules) reads.mockResolvedValueOnce(scheduleOk(schedule))
  return fakeClient({ schedule: reads, previewPuzzle: vi.fn(async () => ({ ok: false as const })), ...overrides })
}

const monthButton = (month: string) => screen.getByRole('button', { name: new RegExp(`^${month},`) })
const monthRows = (month: string) => {
  const panel = document.getElementById(monthButton(month).getAttribute('aria-controls') ?? '') as HTMLElement
  return within(panel).queryAllByRole('row', { hidden: true })
}
const clues = (rows: HTMLElement[]) => rows.map((tableRow) => tableRow.querySelector('.ws-schedule__puzzle')?.firstChild?.textContent?.trim())
const upcomingRows = () => {
  const section = screen.getByRole('heading', { name: 'Current & Scheduled' }).closest('tbody') as HTMLElement
  return within(section).getAllByRole('row').filter((tableRow) => tableRow.classList.contains('ws-schedule__row'))
}
const expandedMonths = () =>
  screen
    .getAllByRole('button', { name: /^\w+ \d{4},/ })
    .filter((button) => button.getAttribute('aria-expanded') === 'true')
    .map((button) => button.textContent)

describe('Production Schedule sections and Published History', () => {
  it('shows the current puzzle, then the scheduled queue in date order', async () => {
    render(<ProductionSchedule client={historyClient()} />)
    await screen.findByText('Holidays')
    expect(screen.getByRole('heading', { level: 3, name: 'Current & Scheduled' })).toBeTruthy()
    expect(clues(upcomingRows())).toEqual(['Holidays', 'Cookies', 'Gifts', 'New Year'])
    expect(within(upcomingRows()[0]).getByText('Current')).toBeTruthy()
    // Preview and Remove stay where they were.
    expect(within(upcomingRows()[0]).getByRole('button', { name: 'Preview Holidays (holidays)' })).toBeTruthy()
    expect(within(upcomingRows()[0]).queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(within(upcomingRows()[1]).getByRole('button', { name: 'Remove Cookies (cookies) from the schedule…' })).toBeTruthy()
    // The Overview is unchanged.
    expect(within(screen.getByRole('region', { name: 'Schedule Overview' })).getByText('December 22, 2026')).toBeTruthy()
  })

  it('groups released puzzles by puzzle-date month, newest first, with only the newest month open', async () => {
    render(<ProductionSchedule client={historyClient()} />)
    await screen.findByText('Holidays')
    expect(screen.getByRole('heading', { level: 3, name: 'Published History' })).toBeTruthy()

    const months = screen.getAllByRole('button', { name: /^\w+ \d{4},/ })
    expect(months.map((button) => button.textContent)).toEqual(['December 2026, 3 puzzles', 'November 2026, 2 puzzles', 'December 2025, 1 puzzle'])
    expect(months.map((button) => button.getAttribute('aria-expanded'))).toEqual(['true', 'false', 'false'])
    expect(months.map((button) => button.closest('h4'))).not.toContain(null)

    // Winter released on the evening of November 30 but is December's puzzle.
    expect(clues(monthRows('December 2026'))).toEqual(['Solstice', 'Snow', 'Winter'])
    expect(clues(monthRows('November 2026'))).toEqual(['Harvest', 'Pumpkins'])
    expect(clues(monthRows('December 2025'))).toEqual(['Fireworks'])

    // Collapsed months keep their rows out of view and out of the accessibility tree.
    expect(screen.getByText('Solstice')).toBeTruthy()
    expect(screen.queryByRole('cell', { name: /Harvest/ })).toBeNull()
    expect(document.getElementById(monthButton('November 2026').getAttribute('aria-controls')!)?.hidden).toBe(true)
  })

  it('opens and closes several months independently, by pointer and keyboard', async () => {
    const user = userEvent.setup()
    render(<ProductionSchedule client={historyClient()} />)
    await screen.findByText('Holidays')

    await user.click(monthButton('November 2026'))
    monthButton('December 2025').focus()
    await user.keyboard('{Enter}')
    expect(expandedMonths()).toEqual(['December 2026, 3 puzzles', 'November 2026, 2 puzzles', 'December 2025, 1 puzzle'])
    expect(screen.getByRole('cell', { name: /Harvest/ })).toBeTruthy()

    monthButton('December 2026').focus()
    await user.keyboard(' ')
    expect(monthButton('December 2026').getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('cell', { name: /Solstice/ })).toBeNull()
    expect(expandedMonths()).toEqual(['November 2026, 2 puzzles', 'December 2025, 1 puzzle'])
    expect(document.activeElement).toBe(monthButton('December 2026'))
  })

  it('keeps months open or closed through Preview and Refresh', async () => {
    const client = historyClient()
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await screen.findByText('Holidays')
    await user.click(monthButton('December 2026'))
    await user.click(monthButton('November 2026'))

    await user.click(screen.getByRole('button', { name: 'Preview Harvest (harvest)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Harvest' })
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(expandedMonths()).toEqual(['November 2026, 2 puzzles'])

    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(client.schedule).toHaveBeenCalledTimes(2))
    await screen.findByText('Holidays')
    expect(expandedMonths()).toEqual(['November 2026, 2 puzzles'])
  })

  it('previews a released puzzle from any month', async () => {
    const client = historyClient()
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await screen.findByText('Holidays')
    await user.click(monthButton('December 2025'))
    await user.click(screen.getByRole('button', { name: 'Preview Fireworks (fireworks)' }))
    expect(await screen.findByRole('dialog', { name: 'Fireworks' })).toBeTruthy()
    expect(client.previewPuzzle).toHaveBeenCalledWith({ puzzleId: 'fireworks', expectedFingerprint: HISTORY.entries[0].contentFingerprint })
  })

  it('reorganizes after a removal refresh, keeping the months as they were', async () => {
    const cookies = HISTORY.entries[7]
    const afterRemoval = withEntries(
      HISTORY.entries
        .filter((item) => item.puzzleId !== 'cookies')
        .map((item) => (item.puzzleId === 'gifts' ? { ...item, publishDate: '2026-12-23', releaseInstant: '2026-12-23T03:00:00.000Z' } : item)),
    )
    const moves = [{ puzzleId: 'gifts', clue: 'Gifts', from: '2026-12-24', to: '2026-12-23' }]
    const client = historyClient([HISTORY, afterRemoval], {
      previewRemoval: vi.fn<ProductionClient['previewRemoval']>(async () => ({ ok: true, body: { status: 'removable', target: cookies, moves } })),
      remove: vi.fn<ProductionClient['remove']>(async () => ({ ok: true, body: { status: 'removed', removed: cookies, moves } })),
    })
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await screen.findByText('Holidays')
    await user.click(monthButton('November 2026'))

    await user.click(screen.getByRole('button', { name: /Remove Cookies/ }))
    const panel = screen.getByRole('group', { name: 'Remove from Schedule' })
    await user.type(await within(panel).findByLabelText(/Type the puzzle ID/), 'cookies')
    await user.click(within(panel).getByRole('button', { name: 'Remove from Schedule' }))
    await within(panel).findByText(/Removed Cookies/)
    await waitFor(() => expect(clues(upcomingRows())).toEqual(['Holidays', 'Gifts', 'New Year']))
    expect(within(upcomingRows()[1]).getByText('December 23, 2026')).toBeTruthy()
    expect(expandedMonths()).toEqual(['December 2026, 3 puzzles', 'November 2026, 2 puzzles'])
  })

  it('moves a puzzle into history when a newer one is published and released', async () => {
    // A later read: Holidays has released, Cookies is current, and a new puzzle was published.
    const later = withEntries([
      ...HISTORY.entries.map((item) =>
        item.puzzleId === 'holidays' ? { ...item, status: 'released' as const } : item.puzzleId === 'cookies' ? { ...item, status: 'current' as const, removable: false } : item,
      ),
      entry('skating', 'Skating', '2027-01-02', 'scheduled', '2027-01-02T03:00:00.000Z'),
    ])
    const client = historyClient([HISTORY, later])
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await screen.findByText('Holidays')
    await user.click(monthButton('December 2025'))
    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    await screen.findByText('Skating')
    expect(clues(upcomingRows())).toEqual(['Cookies', 'Gifts', 'New Year', 'Skating'])
    expect(monthButton('December 2026').textContent).toBe('December 2026, 4 puzzles')
    expect(clues(monthRows('December 2026'))).toEqual(['Holidays', 'Solstice', 'Snow', 'Winter'])
    expect(expandedMonths()).toEqual(['December 2026, 4 puzzles', 'December 2025, 1 puzzle'])
  })

  it('opens the newest month by default when a new month starts', async () => {
    const january = withEntries([
      ...HISTORY.entries.map((item) => (item.status === 'scheduled' ? item : { ...item, status: 'released' as const })).filter((item) => item.status === 'released'),
      entry('cookies', 'Cookies', '2027-01-01', 'released', '2027-01-01T03:00:00.000Z'),
      entry('gifts', 'Gifts', '2027-01-02', 'current', '2027-01-02T03:00:00.000Z'),
    ])
    const client = historyClient([HISTORY, january])
    const user = userEvent.setup()
    render(<ProductionSchedule client={client} />)
    await screen.findByText('Holidays')
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(monthButton('January 2027')).toBeTruthy())
    expect(expandedMonths()).toEqual(['January 2027, 1 puzzle'])
  })

  it.each<[string, ScheduleEntry[], string[], number]>([
    ['an empty calendar', [], ['No current or scheduled puzzles.', 'No puzzles have been released yet.'], 0],
    ['nothing released yet', HISTORY.entries.filter((item) => item.status === 'scheduled'), ['No puzzles have been released yet.'], 0],
    ['nothing current or scheduled', HISTORY.entries.filter((item) => item.status === 'released'), ['No current or scheduled puzzles.'], 3],
  ])('shows an empty state for %s', async (_label, entries, messages, monthCount) => {
    render(<ProductionSchedule client={historyClient([withEntries(entries)])} />)
    await screen.findByRole('heading', { name: 'Published History' })
    for (const message of messages) expect(screen.getByText(message)).toBeTruthy()
    for (const message of ['No current or scheduled puzzles.', 'No puzzles have been released yet.'].filter((item) => !messages.includes(item))) {
      expect(screen.queryByText(message)).toBeNull()
    }
    expect(screen.queryAllByRole('button', { name: /^\w+ \d{4},/ })).toHaveLength(monthCount)
  })

  it('keeps one table so every section shares the same columns and compact cells', async () => {
    render(<ProductionSchedule client={historyClient()} />)
    await screen.findByText('Holidays')
    const tables = screen.getAllByRole('table')
    expect(tables).toHaveLength(1)
    expect(within(tables[0]).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['Date', 'Puzzle', 'Status', 'Releases (ET)', 'Actions'])
    for (const tableRow of [...tables[0].querySelectorAll('.ws-schedule__section, .ws-schedule__month')]) {
      expect(tableRow.querySelector('td')?.getAttribute('colspan')).toBe('5')
    }

    const solstice = row('Solstice')
    const short = [...solstice.querySelectorAll('.ws-schedule__short')].map((element) => [element.textContent, element.getAttribute('aria-hidden')])
    expect(short).toEqual([
      ['12/21/26', 'true'],
      ['R', 'true'],
      ['12/20 10 PM', 'true'],
    ])
    expect(within(solstice).getByRole('button', { name: 'Preview Solstice (solstice)' }).querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(monthButton('December 2026').querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })
})
