/**
 * Who names a house item (planning#1662): the names, and the kinds that could not be read. A short
 * list never passes for "nobody uses it", and an item somebody added for themselves is not told.
 */
import type { ServiceMention, ServiceMentions, ServiceUsageKind } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UsageSource } from '../service-usage.js'
import { SERVICE_READ_TIMEOUT_MS } from '../source-patience.js'
import { openDoor } from './door-world.js'

const HARBOUR = { service: 'tides', item: 'house-1' }

function named(
  kind: ServiceUsageKind,
  id: string,
  item: string | null,
  name = `the ${id}`,
): ServiceMention {
  return { kind, id, name, item }
}

function storing(
  kinds: readonly ServiceUsageKind[],
  mentions: readonly ServiceMention[],
  unread: readonly ServiceUsageKind[] = [],
): UsageSource {
  return { kinds, ask: async () => ({ mentions, unread }) }
}

const BLOCKS = storing(
  ['automation', 'scheduler', 'action'],
  [
    named('automation', 'pump', 'house-1'),
    named('automation', 'pump-2', 'house-1', 'the pump'),
    named('scheduler', 'week', 'house-gone'),
    named('action', 'horn', null),
  ],
)
const RULES = storing(
  ['notification-rule'],
  [named('notification-rule', 'high', 'house-1'), named('notification-rule', 'cove', 'anna-1')],
)
const doorWith = (...usage: UsageSource[]) => openDoor({}, [], usage)

afterEach(() => {
  vi.useRealTimers()
})

describe('services.usage', () => {
  it('names the automations and the rules of that item, two of one name included', async () => {
    const { door } = doorWith(BLOCKS, RULES)
    expect(await door.usage(HARBOUR)).toEqual({
      uses: [
        { kind: 'automation', name: 'the pump' },
        { kind: 'automation', name: 'the pump' },
        { kind: 'notification-rule', name: 'the high' },
      ],
      unread: [],
    })
  })

  it('still names what reads an item that was removed', async () => {
    const { door } = doorWith(BLOCKS, RULES)
    expect(await door.usage({ service: 'tides', item: 'house-gone' })).toEqual({
      uses: [{ kind: 'scheduler', name: 'the week' }],
      unread: [],
    })
  })

  it('without an item, names all that read the service, but not what reads an item of a person', async () => {
    const { door } = doorWith(BLOCKS, RULES)
    const { uses } = await door.usage({ service: 'tides' })
    expect(uses?.map(({ name }) => name)).toEqual([
      'the pump',
      'the pump',
      'the week',
      'the horn',
      'the high',
    ])
  })

  it('answers for an item of a person like for one that never was, and asks nobody', async () => {
    const ask = vi.fn(async (): Promise<ServiceMentions> => ({ mentions: [], unread: [] }))
    const { door } = doorWith({ kinds: ['notification-rule'], ask })
    for (const item of ['anna-1', 'anna-gone', 'nowhere']) {
      expect(await door.usage({ service: 'tides', item })).toEqual({
        uses: null,
        unread: [],
        reason: 'not-visible',
      })
    }
    expect(ask).not.toHaveBeenCalled()
  })

  it('says which kinds could not be read, and still gives the names it has', async () => {
    const broken: UsageSource = {
      kinds: ['notification-rule'],
      ask: async () => {
        throw new Error('gone')
      },
    }
    const { door, lines } = doorWith(BLOCKS, broken)
    const answer = await door.usage(HARBOUR)
    expect(answer.uses).toHaveLength(2)
    expect(answer.unread).toEqual(['notification-rule'])
    expect(lines('warn').join()).toContain('names a service')
  })

  it('passes on what an owner could not read whole', async () => {
    const { door } = doorWith(storing(['automation', 'scheduler', 'action'], [], ['action']), RULES)
    expect((await door.usage(HARBOUR)).unread).toEqual(['action'])
  })

  it('does not wait for ever for an owner that hangs', async () => {
    vi.useFakeTimers()
    const hung: UsageSource = { kinds: ['notification-rule'], ask: () => new Promise(() => {}) }
    const asked = doorWith(BLOCKS, hung).door.usage(HARBOUR)
    await vi.advanceTimersByTimeAsync(SERVICE_READ_TIMEOUT_MS)
    expect((await asked).unread).toEqual(['notification-rule'])
  })

  it('does not know when the service does not list its items', async () => {
    const listItems = async () => {
      throw new Error('gone')
    }
    const { door } = openDoor({ listItems }, [], [BLOCKS, RULES])
    expect(await door.usage(HARBOUR)).toEqual({ uses: null, unread: [], reason: 'read-failed' })
  })
})
