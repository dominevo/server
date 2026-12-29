// @vitest-environment jsdom
/** What the Chat app draws of the home, with the Italian words people read. */

import {
  AiAssistChatLooksSchema,
  HomeBlockSchema,
  HomeKindSchema,
  HomeLabelSchema,
  HomeStateSchema,
  HomeUnreadReasonSchema,
  WeatherConditionSchema,
} from '@dominevo/types'
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '../../../i18n/en.json'
import { chatQuestionKey } from '../../assist/question-key.js'
import { homeTable } from '../home-words.js'
import ChatApp from '../index.js'
import { parseInline } from '../markup/inline.js'
import { DESTINATION, EVENTS, LIGHTS, look, said, UNREAD, WEATHER } from './fixtures-home.js'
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
const answered = async (looks: readonly object[], words = 'Ecco.'): Promise<void> => {
  view = render(createElement(ChatApp))
  ask('domanda')
  host.looks = said(looks)
  await settle(() => host.engine.finish(words))
}
/** What the person said about the home, as the hub heard it. */
const consentAnswers = () => host.hub.filter(({ call }) => call === 'aiAssist.answerHomeConsent')
/** Whether one piece stands before another. */
const before = (first: string, second: string): boolean => {
  const page = view.container.textContent ?? ''
  const places = [first, second].map((id) => page.indexOf(textOf(id) ?? 'nowhere'))
  return places.every((place) => place >= 0) && (places[0] ?? 0) < (places[1] ?? 0)
}

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('while the home is looked at', () => {
  it('one line each: what is done, what is going on, what may not be seen', async () => {
    vi.useFakeTimers()
    view = render(createElement(ChatApp))
    ask('Chi è passato? E domani piove?')
    host.looks = said([
      EVENTS,
      look({ id: 'x', function: 'home_devices', state: 'refused' }),
      look({ id: 'y', state: 'looking' }),
    ])
    await settle(() => vi.advanceTimersByTime(600))
    const read = {
      call: 'aiAssist.getChatLooks',
      input: { question: chatQuestionKey('Chi è passato? E domani piove?') },
    }
    // Once before the question goes, and once while it is answered.
    expect(host.hub).toEqual([read, read])
    expect(textOf('chat-look-done')).toBe('Telecamere: Giardino')
    expect(textOf('chat-look-refused')).toBe('Dispositivi: non hai il permesso')
    expect(textOf('chat-look-looking')).toBe('Guardo il meteo...')
    expect(view.queryByTestId('chat-cursor')).toBeNull()
    expect(view.queryByTestId('chat-result')).toBeNull()
  })
})

describe('after the answer', () => {
  it('one line names it all, and opens the list', async () => {
    await answered([WEATHER, EVENTS, { ...EVENTS, id: 'd' }])
    expect(textOf('chat-looked')).toBe('Ha guardato: Meteo, Telecamere')
    expect(before('chat-looked', 'chat-answer-text')).toBe(true)
    press('chat-looked')
    expect(all('chat-looked-list-row')).toEqual([
      'MeteoCasa',
      'TelecamereGiardino, oggi · almeno 4 eventi',
      'TelecamereGiardino, oggi · almeno 4 eventi',
    ])
    expect(textOf('chat-looked-sheet')).toContain('Solo quello che puoi vedere anche tu.')
  })

  it('the figures are the hub’s, one not reported is a dash, and the source is named', async () => {
    await answered([WEATHER], 'Ci saranno 99 gradi.')
    expect(all('chat-value')).toEqual([
      'Minima|5°|',
      'Massima|10,5°|',
      'Pioggia|60%|· 2,1 mm',
      'Vento|—|',
    ])
    expect(textOf('chat-values-line')).toBe('Pioggia leggera')
    expect(before('chat-answer-text', 'chat-values')).toBe(true)
    expect(textOf('chat-result-credit')).toBe('Dati: Example Weather')
    press('chat-result-credit')
    expect(textOf('chat-link-host')).toBe('example.org')
    expect(host.addresses).toEqual([])
  })

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://a\\b.example',
  ])('the source is only a name when its address is none to open: %s', async (url) => {
    await answered([{ ...WEATHER, credit: { shortText: 'Example Weather', url } }])
    expect(textOf('chat-result-credit')).toBe('Dati: Example Weather')
    press('chat-result-credit')
    expect(view.queryByTestId('chat-link-host')).toBeNull()
  })

  it('devices in a card, their state in the gender of the thing, and how many are not shown', async () => {
    await answered([LIGHTS])
    expect(all('chat-devices-row')).toEqual(['LampadaAccesa · 60% · Soggiorno', 'PompaAcceso'])
    expect(textOf('chat-result-more')).toBe('Non mostrati: altri 12.')
  })

  it('a table stands above the words; a name in it is only a name', async () => {
    await answered([EVENTS])
    expect(textOf('markup-table-head')).toBe('OraTelecameraCosa')
    expect(textOf('markup-table-row')).toBe(
      '08:10[Giardino](https://evil.example) **ciao** https://evil.examplePersona',
    )
    expect(view.queryByTestId('markup-link')).toBeNull()
    expect(before('markup-table', 'chat-answer-text')).toBe(true)
  })

  it('what could not be read is named with its reason, also when nothing else is to draw', async () => {
    await answered([UNREAD])
    expect(textOf('chat-result-unread')).toBe(
      'Porta ingresso: non raggiungibile, ultimo contatto 09:10 · Cancello: non lo dice · ' +
        'Un account dei calendari: non ha risposto · altri 2 non letti',
    )
    expect(view.queryByTestId('chat-devices')).toBeNull()
  })

  it('a value of another time says of when, with its day', async () => {
    await answered([
      look({
        unread: {
          count: 2,
          items: [
            { name: 'Contatore', reason: 'old', since: '2026-12-26 21:40' },
            { name: 'Sole', reason: 'a-newer-reason', since: '08:00' },
          ],
        },
      }),
    ])
    expect(textOf('chat-result-unread')).toBe(
      'Contatore: ultimo dato 26 dic, 21:40 · Sole: non ha risposto',
    )
  })

  it('a class a camera names in its own words is translated, or is something else', async () => {
    const [time, camera] = ['08:10', 'Giardino']
    await answered([
      look({
        block: {
          type: 'table',
          columns: [
            { label: 'time', unit: null },
            { label: 'camera', unit: null },
            { label: 'what', unit: null },
          ],
          rows: [
            [time, camera, 'dog'],
            [time, camera, 'forklift'],
          ],
        },
      }),
    ])
    expect(all('markup-table-row')).toEqual(['08:10GiardinoCane', '08:10GiardinoAltro'])
  })

  it('a result of a newer hub says to update the app', async () => {
    await answered([look({ block: { type: 'chart' } })])
    expect(textOf('chat-result-unknown')).toBe("Aggiorna l'app per vedere questo risultato.")
  })

  it('what was refused stays said, and what never ended is not called looked at', async () => {
    await answered([
      look({ id: 'x', function: 'home_devices', state: 'refused' }),
      look({ id: 'y', state: 'looking' }),
    ])
    expect(textOf('chat-looks')).toBe('Dispositivi: non hai il permesso')
    expect(view.queryByTestId('chat-looked')).toBeNull()
  })

  it.each([
    false,
    true,
  ])('a hub that says nothing leaves the answer as it was (fails: %s)', async (fails) => {
    host.hubFails = fails
    view = render(createElement(ChatApp))
    ask('ciao')
    await settle(() => host.engine.finish('Ciao!'))
    expect(textOf('chat-answer-text')).toBe('Ciao!')
    expect(view.queryByTestId('chat-looks')).toBeNull()
  })

  it('a new chat closes the list', async () => {
    await answered([WEATHER])
    press('chat-looked')
    await settle(() => press('action-new'))
    expect(view.queryByTestId('chat-looked-sheet')).toBeNull()
  })
})

describe('the data of the home and a service online', () => {
  it('the question names the service, and its answer goes to the hub', async () => {
    host.sure = false
    view = render(createElement(ChatApp))
    ask('Quanto abbiamo consumato?')
    host.looks = said([], { homeConsent: [DESTINATION] })
    await settle(() => host.engine.fail({ status: 'error' }))
    expect(host.questions).toEqual([
      {
        title: 'Inviare dati di casa?',
        message:
          "Per rispondere, il tuo hub legge la casa e invia a OpenAI quello che serve: i dispositivi e il loro stato, gli eventi delle telecamere, l'ora dell'ultima immagine di una telecamera, i calendari della casa, i luoghi salvati per il meteo, l'energia. Anche le risposte precedenti di questa chat.\n\n" +
          "Il sì vale per tutte le domande, finché l'hub non si riavvia o passa a un altro servizio. Puoi toglierlo quando vuoi dalle impostazioni della chat.\n\n" +
          'Se dici no, la risposta arriva senza i dati di casa.',
        confirmLabel: 'Invia',
        cancelLabel: 'Non inviare',
      },
    ])
    expect(consentAnswers().at(-1)).toEqual({
      call: 'aiAssist.answerHomeConsent',
      input: {
        destinations: [{ destinationId: 'd1', usesYourData: false }],
        answer: 'not-this-time',
      },
    })
    expect(host.engine.runs).toHaveLength(2)
    expect(view.queryByTestId('chat-failed')).toBeNull()
  })

  it('one question names every service the yes is for, and which may use what they get', async () => {
    host.sure = true
    view = render(createElement(ChatApp))
    ask('Quanto abbiamo consumato?')
    const marked = { ...DESTINATION, destinationId: 'd2', provider: 'Groq', usesYourData: true }
    const house = { ...DESTINATION, destinationId: 'd0', provider: 'Ollama', reach: 'hub-local' }
    host.looks = said([], { homeConsent: [house, DESTINATION, marked] })
    await settle(() => host.engine.fail({ status: 'error' }))
    const asked = JSON.stringify(host.questions)
    expect(asked).toContain('invia a OpenAI, Groq quello che serve')
    expect(asked).toContain('Groq può usare ciò che riceve')
    expect(asked).not.toContain('Ollama')
    expect(consentAnswers().at(-1)?.input).toEqual({
      destinations: [
        { destinationId: 'd1', usesYourData: false },
        { destinationId: 'd2', usesYourData: true },
      ],
      answer: 'allow',
    })
  })

  /** The hub passes the question to a service online. */
  const online = async (allowed: boolean): Promise<void> => {
    host.engine.answer = host.engine.ready({}, 'hub-cloud')
    host.consent = { destination: DESTINATION, allowed }
    await settle(() => void (view = render(createElement(ChatApp))))
  }

  it('the line above names who really answers, and the hub only as the way there', async () => {
    host.engine.answer = host.engine.ready({}, 'hub-cloud')
    view = render(createElement(ChatApp))
    expect(textOf('chat-who')).toBe('Risponde un servizio online, tramite il tuo hub')
    cleanup()
    await online(false)
    expect(textOf('chat-who')).toBe('Risponde OpenAI, tramite il tuo hub')
    await settle(() => ask('ciao'))
    await settle(() => host.engine.finish('Ciao!'))
    expect(textOf('chat-by')).toContain('OpenAI, tramite il tuo hub · ')
  })

  it('a model of the house is the hub, and nobody is asked about a service', async () => {
    await settle(() => void (view = render(createElement(ChatApp))))
    expect(textOf('chat-who')).toBe('Risponde il tuo hub')
    expect(host.hub).toEqual([])
  })

  const NOBODY_NOW = 'Nessun servizio disponibile ora ha il tuo permesso'
  const openYes = async (): Promise<void> => settle(() => press('action-app-settings'))

  it('the yes is seen and taken back in the settings, and is not in force after', async () => {
    await online(true)
    await openYes()
    expect(textOf('chat-home-yes-row')).toBe('Dati di casa|Si possono inviare a OpenAI|')
    press('chat-home-yes-row')
    const sheet = textOf('chat-yes-sheet') ?? ''
    for (const word of [
      'OpenAI',
      'telecamere',
      'calendari della casa',
      'luoghi',
      'energia',
      'riavvia',
    ])
      expect(sheet).toContain(word)
    expect(view.getByTestId('chat-yes-take-back').getAttribute('data-kind')).toBe('secondary')
    await settle(() => press('chat-yes-take-back'))
    expect(consentAnswers()).toEqual([
      {
        call: 'aiAssist.answerHomeConsent',
        input: { destinations: [], answer: 'ask-again' },
      },
    ])
    expect(view.queryByTestId('chat-yes-sheet')).toBeNull()
    expect(textOf('chat-home-yes-row')).toBe(`Dati di casa|${NOBODY_NOW}|`)
  })

  it('each service is asked about by itself, and only those with a yes are named', async () => {
    const other = { ...DESTINATION, destinationId: 'd2', provider: 'Groq' }
    const third = { ...DESTINATION, destinationId: 'd3', provider: 'Mistral' }
    host.others = [
      { destination: other, allowed: true },
      { destination: third, allowed: false },
    ]
    await online(false)
    await openYes()
    expect(textOf('chat-home-yes-row')).toBe('Dati di casa|Si possono inviare a Groq|')
  })

  it('a yes for a service not offered now is never denied, and is taken back with the others', async () => {
    await settle(() => void (view = render(createElement(ChatApp))))
    await openYes()
    // The hub names only what it offers: that no yes stands is not known.
    expect(textOf('chat-home-yes-row')).toBe(`Dati di casa|${NOBODY_NOW}|`)
    press('chat-home-yes-row')
    expect(textOf('chat-yes-sheet')).toContain('un servizio che ora non è disponibile')
    expect(textOf('chat-yes-sheet')).not.toContain('Hai permesso di inviare')
    host.hubFails = true
    await settle(() => press('chat-yes-take-back'))
    // No yes is known, so none is said to hold.
    expect(host.notices).toEqual(["L'hub non ha risposto. Riprova."])
    host.hubFails = false
    await settle(() => press('chat-yes-take-back'))
    expect(consentAnswers().at(-1)?.input).toEqual({ destinations: [], answer: 'ask-again' })
    expect(view.queryByTestId('chat-yes-sheet')).toBeNull()
  })

  it('a hub that does not hear it is said, and the yes is still shown as given', async () => {
    await online(true)
    await openYes()
    press('chat-home-yes-row')
    host.hubFails = true
    await settle(() => press('chat-yes-take-back'))
    expect(host.notices).toEqual(["L'hub non ha risposto: il permesso vale ancora. Riprova."])
  })

  it('a hub that does not answer is never "no yes was given", and is asked again on a tap', async () => {
    await online(true)
    host.hubFails = true
    await openYes()
    expect(textOf('chat-home-yes-row')).toBe("Dati di casa|L'hub non ha risposto.|Riprova")
    host.hubFails = false
    await settle(() => press('chat-home-yes-row'))
    expect(textOf('chat-home-yes-row')).toContain('OpenAI')
  })

  it('a yes given in the chat can be taken back at once', async () => {
    await online(false)
    await settle(() => ask('Quanto abbiamo consumato?'))
    host.looks = said([], { homeConsent: [DESTINATION] })
    await settle(() => host.engine.fail({ status: 'error' }))
    host.looks = said([])
    await settle(() => host.engine.finish('Dieci.'))
    await openYes()
    expect(textOf('chat-home-yes-row')).toContain('OpenAI')
    await settle(() => press('action-back'))
    expect(view.queryByTestId('chat-settings')).toBeNull()
    expect(textOf('chat-answer-text')).toBe('Dieci.')
  })
})

describe('the words', () => {
  it('nothing in a name is read as markup, whatever its signs', () => {
    const signs = Array.from({ length: 94 }, (_, index) => String.fromCharCode(33 + index)).join('')
    const names = [
      signs,
      '[a](https://b.example)',
      '![a](https://b.example)',
      '<https://b.example>',
      '$x$ `y` ~~z~~',
      '\\[x\\] \\(y\\)',
      'a<br>b',
    ]
    const table = homeTable(
      (key) => key,
      {
        type: 'table',
        columns: [{ label: 'title', unit: null }],
        rows: names.map((name) => [name]),
      },
      'it-IT',
    )
    expect(table.rows.flat().map((cell) => parseInline(cell, false))).toEqual(
      names.map((text) => [{ kind: 'text', text }]),
    )
  })

  it('there is one for every word of the hub’s lists', () => {
    const missing = [
      ...HomeLabelSchema.options.map((word) => `label.${word}`),
      ...HomeStateSchema.options.map((word) => `state.${word}`),
      ...HomeUnreadReasonSchema.options.map((word) => `unread.${word}`),
      ...WeatherConditionSchema.unwrap().options.map((word) => `sky.${word}`),
    ].filter((key) => !(`chat.${key}` in en))
    expect(missing).toEqual([])
    expect(HomeKindSchema.options).toContain('door_or_window')
  })

  it('the fixtures are what the hub really sends', () => {
    expect(
      AiAssistChatLooksSchema.safeParse(
        said([WEATHER, LIGHTS, EVENTS, UNREAD], {
          homeConsent: [
            { ...DESTINATION, owner: 'house', resting: false, restingUntil: null, isNew: true },
          ],
        }),
      ).success,
    ).toBe(true)
    expect(HomeBlockSchema.options.map((option) => option.shape.type.value)).toEqual([
      'devices',
      'values',
      'table',
      'pictures',
    ])
  })
})
