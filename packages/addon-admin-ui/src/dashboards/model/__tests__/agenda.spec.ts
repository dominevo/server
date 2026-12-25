import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { CalendarEvent } from '@dominevo/types'
import { expect, it } from 'vitest'
import { agendaDays, midnight } from '../agenda'

// A Friday, 19:04 on the clock of this machine.
const NOW = new Date(2026, 9, 9, 19, 4).getTime()
const at = (day: number, hour: number): number => new Date(2026, 9, day, hour).getTime()

const event = (id: string, startMs: number, endMs: number): CalendarEvent => ({
  id,
  calendarId: 'home',
  title: id,
  startMs,
  endMs,
})
/** All-day dates travel as UTC midnights, the end excluded. */
const allDay = (id: string, first: number, after: number): CalendarEvent => ({
  ...event(id, Date.UTC(2026, 9, first), Date.UTC(2026, 9, after)),
  allDay: true,
})
const read = (...events: CalendarEvent[]) =>
  agendaDays(events, NOW).map(({ dayMs, items }) => [
    new Date(dayMs).getDate(),
    ...items.map(({ id, when }) => `${id}:${typeof when === 'string' ? when : 'time'}`),
  ])

it('groups by day, in the order they come', () => {
  const list = [event('late', at(10, 20), at(10, 21)), event('dinner', at(9, 20), at(9, 22))]
  expect(read(...list, event('early', at(10, 8), at(10, 9)))).toEqual([
    [9, 'dinner:time'],
    [10, 'early:time', 'late:time'],
  ])
})

it('leaves out what is over, and keeps what is not', () => {
  const over = event('over', at(9, 9), at(9, 10))
  expect(read(over, event('now', at(9, 18), at(9, 20)))).toEqual([[9, 'now:time']])
})

it('puts what began before today under today, once', () => {
  const trip = event('trip', at(7, 9), at(12, 9))
  expect(read(event('dinner', at(9, 20), at(9, 21)), trip)).toEqual([
    [9, 'trip:running', 'dinner:time'],
  ])
})

it('reads the dates of an all-day event as days here, first in their day', () => {
  const list = [event('dentist', at(10, 9), at(10, 10)), allDay('birthday', 10, 11)]
  expect(read(...list, allDay('yesterday', 8, 9))).toEqual([
    [10, 'birthday:all-day', 'dentist:time'],
  ])
})

it('keeps one without a length until it starts', () => {
  expect(read(event('call', at(9, 20), at(9, 20)))).toEqual([[9, 'call:time']])
})

it('stops after two weeks', () => {
  const start = midnight(NOW, 14)
  expect(read(event('far', start, start + 1))).toEqual([])
})

it('a day is as long as it is where the clocks change', () => {
  // The zone of a process cannot be changed from a worker of this one.
  const file = path.resolve(import.meta.dirname, '../agenda.ts')
  const before = Date.UTC(2026, 9, 24, 17)
  const script = `const { midnight } = await import(${JSON.stringify(pathToFileURL(file).href)})
    process.stdout.write(JSON.stringify([0, 1, 2].map((days) => midnight(${before}, days))))`
  const said = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, TZ: 'Europe/Rome' },
    encoding: 'utf8',
  })
  // The night of the 25th has an hour more: the next midnight is 25 hours later.
  const midnights = [
    Date.UTC(2026, 9, 23, 22),
    Date.UTC(2026, 9, 24, 22),
    Date.UTC(2026, 9, 25, 23),
  ]
  expect(JSON.parse(said)).toEqual(midnights)
})
