/** What the hub says of the person's own accounts, read; and what follows from it for a chat. */
import { describe, expect, it } from 'vitest'
import it_ from '../../../../i18n/it.json'
import { claude, gemini, owning, turnedOff } from '../../__tests__/fixtures-own.js'
import {
  chatsUsing,
  ownChoices,
  readKeyTest,
  readOwnAccounts,
  type OwnAccounts,
  troubleOf,
} from '../own-accounts.js'
import { accountLine, listText, whenText } from '../own-words.js'
import { RETRY_QUOTA_AFTER_MS } from '../../../own/quota-end.js'

const NOW = new Date(2026, 11, 29, 13, 0).getTime()
const at = (day: number, hour: number): number => new Date(2026, 11, day, hour, 0).getTime()

function read(value: object): OwnAccounts {
  const own = readOwnAccounts(value)
  if (own === null) throw new Error('not read')
  return own
}
const catalog: Readonly<Record<string, string>> = it_
const text = (key: string, vars: Readonly<Record<string, unknown>> = {}): string =>
  (catalog[key] ?? catalog[`${key}_${vars.count === 1 ? 'one' : 'other'}`] ?? key).replace(
    /\{\{(\w+)\}\}/g,
    (_all, name: string) => String(vars[name]),
  )
const said = { text, now: NOW, locale: 'it-IT' }

describe('reading', () => {
  it.each([
    ['nothing', null],
    ['no word on the switch', { services: [], accounts: [] }],
    ['no accounts', { allowed: true, services: [] }],
    ['an account without its id', owning({ ...claude(), accountId: undefined })],
    ['a model without a name', owning(claude({ models: [{ id: 'g' }] }))],
  ])('half an answer is no answer: %s', (_name, value) => {
    expect(readOwnAccounts(value)).toBeNull()
  })

  it('a state this build does not know is not known', () => {
    expect(read(owning(claude({ state: 'on-holiday' }))).accounts[0]?.state).toBe('unknown')
  })

  it('an address that is not https is refused', () => {
    expect(readOwnAccounts(owning(claude({ keysUrl: 'http://keys.example.com' })))).toBeNull()
    expect(readOwnAccounts(owning(claude({ keysUrl: 'javascript:alert(1)' })))).toBeNull()
  })

  it('a test that says it works without its models did not say it', () => {
    expect(readKeyTest({ status: 'works' })).toEqual({ status: 'refused', why: 'unheard' })
    expect(readKeyTest({ status: 'something-new' })).toEqual({ status: 'refused', why: 'unheard' })
    expect(readKeyTest({ status: 'quota-over' })).toEqual({ status: 'refused', why: 'quota-over' })
    expect(readKeyTest({ status: 'not-reached' })).toEqual({
      status: 'refused',
      why: 'not-reached',
    })
  })
})

describe('the model of a chat', () => {
  const pick = { id: 'g', label: 'Orizzonte Grande', own: 'Claude' }

  it('is in no trouble before the hub has said anything, nor with an account that works', () => {
    expect(troubleOf(pick, null, NOW)).toBeNull()
    expect(troubleOf(pick, read(owning(claude())), NOW)).toBeNull()
    expect(troubleOf('auto', read(owning(claude({ state: 'key-refused' }))), NOW)).toBeNull()
  })

  it('cannot answer with a refused key, a quota that is over, or no account', () => {
    const kindWith = (value: object): string | undefined => troubleOf(pick, read(value), NOW)?.kind
    expect(kindWith(owning(claude({ state: 'key-refused' })))).toBe('key-refused')
    expect(kindWith(owning(claude({ state: 'quota-over' })))).toBe('quota-over')
    expect(kindWith(owning(gemini()))).toBe('removed')
    expect(kindWith(turnedOff())).toBe('turned-off')
    expect(kindWith(turnedOff(claude()))).toBe('turned-off')
  })

  it('a model of the house that is gone was never of an account', () => {
    expect(troubleOf({ id: 'old' }, read(owning()), NOW)).toBeNull()
  })

  it('a quota whose time has come is not over any more', () => {
    const over = (until: number) => read(owning(claude({ state: 'quota-over', until })))
    expect(troubleOf(pick, over(NOW + 1), NOW)?.kind).toBe('quota-over')
    expect(troubleOf(pick, over(NOW), NOW)).toBeNull()
  })

  it('a quota without a time is over for as long as the hub rests it, and not for ever', () => {
    const since = NOW - RETRY_QUOTA_AFTER_MS
    const over = (from: number | null) => read(owning(claude({ state: 'quota-over', since: from })))
    expect(troubleOf(pick, over(since + 1), NOW)?.kind).toBe('quota-over')
    expect(troubleOf(pick, over(since), NOW)).toBeNull()
    // The hub did not say since when: nothing says that it is over.
    expect(troubleOf(pick, over(null), NOW)?.kind).toBe('quota-over')
  })

  it('of a person who may not use the assistant is not blamed on the administrator’s switch', () => {
    const own = read({ ...turnedOff(claude()), mayUse: false })
    expect(troubleOf(pick, own, NOW)?.kind).toBe('not-for-you')
  })
})

it('only ticked models can be picked, and none while accounts are off', () => {
  expect(ownChoices(read(owning(claude())), NOW).map(({ id }) => id)).toEqual(['g', 'v'])
  expect(ownChoices(read(turnedOff(claude())), NOW)).toEqual([])
})

it('the chats of an account are those with one of its models, ticked or not', () => {
  const [account] = read(owning(claude())).accounts
  const chats = [{ model: { id: 'g' } }, { model: { id: 'n' } }, { model: { id: 'm1' } }]
  expect(account && chatsUsing(account, [...chats, { model: null }])).toBe(2)
})

describe('the words', () => {
  it.each([
    [at(28, 9), 'ieri alle 09:00'],
    [at(29, 9), 'oggi alle 09:00'],
    [at(30, 9), 'domani alle 09:00'],
    [at(31, 9), 'giovedì 31 dicembre alle 09:00'],
  ])('a time is told by its day', (when, words) => {
    expect(whenText(said, when)).toBe(words)
  })

  it('a quota without a time promises none', () => {
    const lineOf = (more: object): string | undefined => {
      const [account] = read(owning(claude(more))).accounts
      return account && accountLine(said, account).words
    }
    expect(lineOf({ state: 'quota-over' })).toBe('Quota finita.')
    expect(lineOf({ state: 'quota-over', until: at(30, 9) })).toBe(
      'Quota finita. Riparte domani alle 09:00.',
    )
    expect(lineOf({ state: 'nobody-knows' })).toBe('Non si sa ancora se funziona')
  })

  it('names are listed as they are spoken', () => {
    expect(listText(text, ['A'])).toBe('A')
    expect(listText(text, ['A', 'B', 'C'])).toBe('A, B e C')
  })
})
