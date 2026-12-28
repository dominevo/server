// @vitest-environment jsdom
/**
 * The cards of the changes an answer proposes, and the switches of its devices (planning#1665, D1294), with the
 * Italian words people read.
 *
 * Disarm checks: a card drawn while the answer is written; "done" said before the hub said it; a second tap that asks
 * the hub twice; an answer that was not heard shown as an ending; the card open after its time; a yes that sends the
 * change itself and not its token.
 */
import { AiAssistChatLooksSchema } from '@dominevo/types'
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shownFigures, withUnit } from '../home-words.js'
import ChatApp from '../index.js'
import { card, DESTINATION, LIGHTS, look, notProposed, said, WEATHER } from './fixtures-home.js'
import { host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

let view: RenderResult
const textOf = (id: string): string | null => view.queryByTestId(id)?.textContent ?? null
const all = (id: string): readonly (string | null)[] =>
  view.queryAllByTestId(id).map(({ textContent }) => textContent)
const press = (id: string): void => void fireEvent.click(view.getByTestId(id))
const settle = (change: () => void): Promise<void> =>
  act(async () => {
    change()
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
  })
const ask = (value: string): void => {
  fireEvent.change(view.getByTestId('chat-input'), { target: { value } })
  press('chat-send')
}
const answered = async (looks: readonly object[]): Promise<void> => {
  view = render(createElement(ChatApp))
  ask('domanda')
  host.looks = said(looks)
  await settle(() => host.engine.finish('Va bene?'))
}
const answers = () => host.hub.filter(({ call }) => call === 'homeChange.answer')
const AT = new Date(2026, 11, 27, 21, 14).getTime()
const ending = (end: string, over: object = {}): object => ({ end, atMs: AT, failed: [], ...over })

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a proposed change', () => {
  it('is a card under the answer, with the words of the hub, and nothing is asked by itself', async () => {
    await answered([card()])
    expect(textOf('chat-change-title')).toBe('Spegnere Lampada?')
    expect(textOf('chat-change-detail')).toBe('Accesa · 60% · Soggiorno')
    expect(textOf('chat-change-no')).toBe('No')
    expect(textOf('chat-change-yes')).toBe('Conferma')
    expect(view.queryByTestId('chat-change-ending')).toBeNull()
    expect(view.queryByTestId('chat-looked')).toBeNull()
    expect(answers()).toEqual([])
  })

  it('is not there while the answer is written, nor after one that was stopped', async () => {
    vi.useFakeTimers()
    view = render(createElement(ChatApp))
    ask('Spegni')
    host.looks = said([card()])
    await settle(() => vi.advanceTimersByTime(600))
    expect(view.queryByTestId('chat-change')).toBeNull()
    await settle(() => press('chat-stop'))
    expect(view.queryByTestId('chat-change')).toBeNull()
  })

  it('a yes sends its token once, waits for the hub, and only then is done', async () => {
    host.changeSays = ending('done')
    await answered([card()])
    await settle(() => {
      press('chat-change-yes')
      press('chat-change-yes')
      expect(view.queryByTestId('chat-change-ending')).toBeNull()
    })
    expect(answers()).toEqual([
      { call: 'homeChange.answer', input: { token: 'tok-1', confirm: true } },
    ])
    expect(textOf('chat-change-ending')).toBe('Fatto · 21:14')
    expect(view.queryByTestId('chat-change-yes')).toBeNull()
  })

  it('a no is told to the hub and changes nothing', async () => {
    host.changeSays = ending('declined')
    await answered([card()])
    await settle(() => press('chat-change-no'))
    expect(answers()).toEqual([
      { call: 'homeChange.answer', input: { token: 'tok-1', confirm: false } },
    ])
    expect(textOf('chat-change-ending')).toBe('Non fatto: hai detto no')
  })

  it.each([
    [
      ending('failed', { failed: [{ name: 'Lampada', reason: 'no_answer' }] }),
      'Non riuscito: il dispositivo non risponde',
    ],
    [
      ending('partly', { failed: [{ name: 'Lampada', reason: 'failed' }] }),
      'Fatto solo in parte. Non cambiati: Lampada',
    ],
    [ending('refused'), 'Non fatto: non hai il permesso'],
    [
      ending('gone', { atMs: null }),
      'Scaduto: non è cambiato niente. Chiedi di nuovo se ti serve ancora.',
    ],
  ])('ends as the hub says: %j', async (says, words) => {
    host.changeSays = says
    await answered([card()])
    await settle(() => press('chat-change-yes'))
    expect(textOf('chat-change-ending')).toBe(words)
  })

  it('a yes the hub did not hear is no ending: it is asked again, and "gone" is then not "nothing changed"', async () => {
    await answered([card()])
    host.hubFails = true
    await settle(() => press('chat-change-yes'))
    expect(view.queryByTestId('chat-change-ending')).toBeNull()
    expect(textOf('chat-change-unheard')).toContain('Potrebbe essere già fatto')
    expect(view.queryByTestId('chat-change-no')).toBeNull()
    expect(textOf('chat-change-yes')).toBe('Riprova')
    host.hubFails = false
    host.changeSays = ending('gone', { atMs: null })
    await settle(() => press('chat-change-yes'))
    expect(textOf('chat-change-ending')).toBe(
      "Il tuo hub non sa com'è andata. Controlla il dispositivo.",
    )
  })

  it('closes by itself when its time is over', async () => {
    vi.useFakeTimers()
    await answered([card()])
    await settle(() => vi.advanceTimersByTime(119_000))
    expect(view.queryByTestId('chat-change-yes')).not.toBeNull()
    await settle(() => vi.advanceTimersByTime(1_500))
    expect(view.queryByTestId('chat-change-yes')).toBeNull()
    expect(textOf('chat-change-ending')).toContain('Scaduto')
    expect(answers()).toEqual([])
  })

  it('of an Action says what it does, from a hub that says it', async () => {
    const film = {
      deviceId: null,
      name: 'Film',
      room: null,
      kind: null,
      state: null,
      reading: null,
    }
    const run = (does: unknown, token: string) =>
      card({ action: 'run', targets: [film], does }, token)
    const steps = ['Spegni Luce tavolo', 'Chiudi Tapparella']
    await answered([
      run({ steps, more: 0 }, 'tok-1'),
      run({ steps, more: 2 }, 'tok-2'),
      run({ steps: [], more: 1 }, 'tok-3'),
      run(undefined, 'tok-4'),
    ])
    expect(all('chat-change-title')).toHaveLength(4)
    expect(all('chat-change-detail')).toEqual([
      'Spegni Luce tavolo, Chiudi Tapparella',
      'Spegni Luce tavolo, Chiudi Tapparella e altre 2 cose',
      'Cambia 1 cosa che non vedi',
    ])
  })

  it('each has a card and an answer of its own', async () => {
    host.changeSays = ending('done')
    const targets = ['Uno', 'Due', 'Tre'].map((name) => ({
      ...{ deviceId: 1, name, room: null, kind: 'light', state: 'on', reading: null },
    }))
    const cover = {
      ...{ deviceId: 9, name: 'Tenda', room: 'Cucina', kind: 'cover', state: 'open' },
      reading: { value: 100, unit: '%' },
    }
    await answered([
      card({ targets }),
      card({ action: 'set_position', value: { value: 30, unit: '%' }, targets: [cover] }, 'tok-2'),
      card(
        {
          action: 'run',
          unseen: true,
          targets: [
            { deviceId: null, name: 'Film', room: null, kind: null, state: null, reading: null },
          ],
        },
        'tok-3',
      ),
    ])
    expect(all('chat-change-title')).toEqual([
      'Spegnere 3 luci?',
      'Portare Tenda al 30% di apertura?',
      'Avviare Film?',
    ])
    expect(all('chat-change-detail')).toEqual(['Uno, Due, Tre', 'Aperta · 100% · Cucina'])
    expect(all('chat-change-unseen')).toEqual(['Il tuo hub non può vedere che cosa cambia.'])
    await settle(() => fireEvent.click(view.getAllByTestId('chat-change-yes')[1] ?? view.container))
    expect(answers().map(({ input }) => input)).toEqual([{ token: 'tok-2', confirm: true }])
    expect(view.queryAllByTestId('chat-change-yes')).toHaveLength(2)
  })

  it('one this build cannot read whole has no button', async () => {
    await answered([card({ action: 'polish' }), card({ targets: [{ room: 'x' }] }, 'tok-2')])
    expect(view.queryByTestId('chat-change')).toBeNull()
    expect(all('chat-change-unknown')).toHaveLength(2)
  })

  it('why none is proposed keeps a line of its own where the hub decided it', async () => {
    await answered([
      notProposed('not_allowed', 'Cancello'),
      notProposed('by_hand', 'Porta'),
      notProposed('which_one', null),
    ])
    expect(all('chat-not-proposed')).toEqual([
      'Cancello: non hai il permesso',
      'Porta: solo dalla sua pagina',
    ])
    expect(view.queryByTestId('chat-change')).toBeNull()
  })

  it('the fixtures are what the hub really sends', () => {
    const looks = said([card(), notProposed('by_hand', 'Porta')])
    expect(AiAssistChatLooksSchema.safeParse(JSON.parse(JSON.stringify(looks))).success).toBe(true)
  })
})

/** The first row can be switched, the second only read. */
const SWITCHED = look({
  function: 'home_active',
  block: {
    type: 'devices',
    rows: [
      {
        ...{ deviceId: 4, name: 'Lampada', room: 'Cucina', kind: 'light', state: 'on' },
        reading: { value: 60, unit: '%' },
        control: 'power',
      },
      { deviceId: 5, name: 'Pompa', room: null, kind: 'switch', state: 'on', reading: null },
    ],
  },
})

describe('the switches of the devices card', () => {
  it('act at once with the tap, and the state is the hub’s', async () => {
    host.switches = { 4: true }
    await answered([SWITCHED])
    expect(textOf('chat-devices-switch')).toBe('Lampada|Accesa · 60% · Cucina')
    expect(all('chat-devices-row')).toEqual(['PompaAcceso'])
    await settle(() => press('chat-devices-switch'))
    expect(host.hub.filter(({ call }) => call === 'switch.setState')).toEqual([
      { call: 'switch.setState', input: { deviceId: 4, on: false } },
    ])
    expect(answers()).toEqual([])
    expect(textOf('chat-devices-switch')).toBe('Lampada|Spenta · Cucina')
  })

  it('follow the home while the chat is open', async () => {
    vi.useFakeTimers()
    host.switches = { 4: true }
    await answered([SWITCHED])
    host.switches = { 4: false }
    await settle(() => vi.advanceTimersByTime(10_000))
    expect(view.getByTestId('chat-devices-switch').getAttribute('aria-checked')).toBe('false')
  })

  it('one that did not change says so and goes back', async () => {
    host.switches = { 4: true }
    await answered([SWITCHED])
    host.hubFails = true
    await settle(() => press('chat-devices-switch'))
    expect(host.notices).toEqual(['Lampada non è cambiato.'])
    expect(view.getByTestId('chat-devices-switch').getAttribute('aria-checked')).toBe('true')
  })

  it('a conversation without them asks nothing of the devices', async () => {
    await answered([LIGHTS])
    expect(host.hub.some(({ call }) => call.startsWith('deviceManager'))).toBe(false)
  })
})

describe('the figures', () => {
  const text = (key: string): string => key

  it('from a thousand on are grouped as the language does', () => {
    expect(withUnit(1250, 'W', 'it-IT')).toBe('1.250 W')
    expect(withUnit(12_500.25, 'W', 'en-GB')).toBe('12,500.3 W')
  })

  it('the rain is one tile, whichever half of it is known', () => {
    const rain = (chance: number | null, amount: number | null) =>
      shownFigures(
        text,
        [
          { label: 'rain_chance', value: chance, unit: '%' },
          { label: 'rain', value: amount, unit: 'mm' },
        ],
        'it-IT',
      ).figures.map(({ value, unit }) => [value, unit])
    expect(rain(60, 2.1)).toEqual([['60%', '· 2,1 mm']])
    expect(rain(60, null)).toEqual([['60%', undefined]])
    expect(rain(null, 2.1)).toEqual([['2,1', 'mm']])
    expect(rain(null, null).map(([value]) => value)).toEqual([null])
  })

  it('the sky is words above the tiles', async () => {
    await answered([WEATHER])
    expect(textOf('chat-values-line')).toBe('Pioggia leggera')
    expect(all('chat-value')).toHaveLength(4)
  })
})

describe('while the person is asked about the data of the home', () => {
  it('nothing on the page waits for the engine', async () => {
    host.askLater = true
    view = render(createElement(ChatApp))
    ask('Quanto abbiamo consumato?')
    expect(view.queryByTestId('chat-cursor')).not.toBeNull()
    host.looks = said([], { homeConsent: [DESTINATION] })
    await settle(() => host.engine.fail({ status: 'error' }))
    expect(host.questions).toHaveLength(1)
    expect(view.queryByTestId('chat-cursor')).toBeNull()
    await settle(() => host.decide(true))
    expect(view.queryByTestId('chat-cursor')).not.toBeNull()
  })

  it('both answers of the sheet that takes the yes back are quiet ones', async () => {
    host.engine.answer = host.engine.ready({}, 'hub-cloud')
    host.consent = { destination: DESTINATION, allowed: true }
    await settle(() => void (view = render(createElement(ChatApp))))
    press('chat-who')
    expect(view.getByTestId('chat-who-take-back').getAttribute('data-kind')).toBe('secondary')
  })
})
