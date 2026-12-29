// @vitest-environment jsdom
/** The person's own accounts: in the settings, on their pages, in the list of who answers, and in a chat. */
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { claude, gemini, KEYS_URL, LIMITS_URL, owning, turnedOff } from './fixtures-own.js'
import { bump, host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => {
  const { kit, KEEPS } = await import('./host-stubs/fake-host.js')
  return { ...kit, ...KEEPS }
})

const KEY = 'made-up-key-0123456789'
let view: RenderResult
const textOf = (id: string): string | null => view.queryByTestId(id)?.textContent ?? null
const press = (id: string): void => void fireEvent.click(view.getByTestId(id))
const settle = (change: () => void): Promise<void> =>
  act(async () => {
    change()
    for (let i = 0; i < 40; i += 1) await Promise.resolve()
  })
const tap = (id: string): Promise<void> => settle(() => press(id))
const mount = (): Promise<void> => settle(() => void (view = render(createElement(ChatApp))))
const openSettings = async (): Promise<void> => {
  await mount()
  await tap('action-app-settings')
}
const typeKey = (value: string): Promise<void> =>
  settle(() => void fireEvent.change(view.getByTestId('chat-own-key'), { target: { value } }))
const ask = (value: string): Promise<void> =>
  settle(() => {
    fireEvent.change(view.getByTestId('chat-input'), { target: { value } })
    press('chat-send')
  })
const asked = (method: string) =>
  host.hub.flatMap(({ call, input }) => (call === `aiAssist.${method}` ? [input] : []))
const keyInput = (): string | undefined => view.getByTestId('chat-own-key').value

const FOUND = {
  status: 'works',
  models: [
    { id: 'g', label: 'Orizzonte Grande', images: true, suggested: true },
    { id: 'n', label: 'Orizzonte Mini', images: false, suggested: false },
  ],
}
const offer = (...mine: readonly string[]): void => {
  const { engine } = host
  engine.offer([
    engine.model('device', 'Questo telefono', { owner: null, reach: 'device' }),
    engine.model('m1', 'Quercia 30'),
    ...mine.map((id) =>
      engine.model(id, id === 'g' ? 'Orizzonte Grande' : 'Orizzonte Veloce', {
        owner: 'mine',
        reach: 'hub-cloud',
        provider: 'Claude',
      }),
    ),
  ])
}

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 29, 13, 0) })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('in the settings', () => {
  it('nothing is there on a hub that has none of this', async () => {
    await openSettings()
    expect(host.ownReads).toBeGreaterThan(0)
    expect(view.queryByTestId('chat-own')).toBeNull()
    expect(view.container.textContent).not.toContain('I tuoi account')
  })

  it('a hub that is not heard is never told as "no account", and is asked again', async () => {
    host.own = owning(claude())
    host.hubFails = true
    await openSettings()
    expect(view.container.textContent).not.toContain('I tuoi account')
    expect(view.container.textContent).not.toContain('Collega il tuo account')
    host.hubFails = false
    await settle(bump)
    expect(textOf('chat-own-account-a1')).toContain('Funziona · 2 modelli')
  })

  it('what is known stays while the hub is not heard', async () => {
    host.own = owning(claude())
    await openSettings()
    await tap('action-back')
    host.hubFails = true
    await ask('ciao')
    await tap('action-app-settings')
    expect(textOf('chat-own-account-a1')).toContain('Claude')
  })

  it('with none there is a way to add one, and no switch', async () => {
    host.own = owning()
    await openSettings()
    expect(textOf('chat-own')).toBe('Aggiungi un account||')
    expect(view.queryByTestId('chat-own-first')).toBeNull()
    expect(view.container.textContent).toContain('Lo usi solo tu.')
  })

  it('each says how it stands', async () => {
    const until = new Date(2026, 11, 30, 9, 0).getTime()
    host.own = owning(claude({ state: 'key-refused' }), gemini({ state: 'quota-over', until }))
    await openSettings()
    expect(textOf('chat-own-account-a1')).toBe(
      'ClaudeLa chiave non funziona più. Mettine una nuova.',
    )
    expect(textOf('chat-own-account-a2')).toBe('GeminiQuota finita. Riparte domani alle 09:00.')
  })

  it('the switch acts at once, and stays as it was when the hub does not hear it', async () => {
    offer()
    host.own = owning(claude())
    await openSettings()
    const isOn = () => view.getByTestId('chat-own-first').getAttribute('aria-checked')
    await tap('chat-own-first')
    expect(asked('setOwnFirst')).toEqual([{ ownFirst: false }])
    expect(isOn()).toBe('false')
    host.hubFails = true
    await tap('chat-own-first')
    expect(isOn()).toBe('false')
    expect(host.notices).toEqual(["Non salvato. L'hub non ha risposto."])
  })

  it('turned off by the administrator: nothing to add or switch, and removal stays', async () => {
    host.own = turnedOff(claude())
    await openSettings()
    expect(textOf('chat-own-account-a1')).toBe('ClaudeFermo')
    expect(view.queryByTestId('chat-own-add')).toBeNull()
    expect(view.queryByTestId('chat-own-first')).toBeNull()
    await tap('chat-own-account-a1')
    expect(view.queryByTestId('chat-own-key-row')).toBeNull()
    expect(view.queryByTestId('chat-own-uses')).toBeNull()
    await tap('chat-own-remove')
    expect(asked('removeOwnAccount')).toEqual([{ accountId: 'a1' }])
  })
})

describe('a person who may not use the assistant', () => {
  const NOTE = "L'assistente AI non è attivo per te"

  it('is told that, and not that the administrator turned the accounts off', async () => {
    host.own = { ...turnedOff(claude()), mayUse: false }
    await openSettings()
    expect(view.container.textContent).toContain(NOTE)
    expect(view.container.textContent).not.toContain('ha spento')
    await tap('chat-own-account-a1')
    expect(view.container.textContent).toContain(NOTE)
    expect(view.container.textContent).not.toContain('ha spento')
    await tap('chat-own-remove')
    expect(asked('removeOwnAccount')).toEqual([{ accountId: 'a1' }])
  })

  it('is told that with no account, too', async () => {
    host.own = { ...turnedOff(), mayUse: false }
    await openSettings()
    expect(view.container.textContent).toContain(NOTE)
    expect(view.container.textContent).not.toContain('ha spento')
  })
})

describe('a new account', () => {
  const toKey = async (): Promise<void> => {
    offer()
    host.own = owning(gemini())
    host.ownSays = { testOwnKey: FOUND }
    await openSettings()
    await tap('chat-own-add')
    await tap('chat-own-service-anthropic')
  }

  it('a service the person has already is not offered again', async () => {
    host.own = owning(gemini())
    await openSettings()
    await tap('chat-own-add')
    expect(textOf('chat-own-known')).toBe('Claude|Anthropic|OpenAI|Quelli di ChatGPT|')
    expect(textOf('chat-own-others')).toBe('Mistral||')
  })

  it('the key is tried, its models ticked, and the account added', async () => {
    await toKey()
    expect(view.getByTestId('chat-own-key').getAttribute('data-secure')).toBe('true')
    await typeKey(`  ${KEY}\n`)
    await tap('chat-own-try')
    expect(asked('testOwnKey')).toEqual([{ service: 'anthropic', key: KEY }])
    expect(asked('addOwnAccount')).toEqual([])
    await tap('chat-own-model-n')
    await tap('chat-own-model-g')
    await tap('chat-own-first')
    // A draft until the account is added.
    expect(asked('setOwnFirst')).toEqual([])
    await tap('chat-own-save')
    expect(asked('addOwnAccount')).toEqual([
      { service: 'anthropic', key: KEY, models: ['n'], usesYourData: false },
    ])
    expect(asked('setOwnFirst')).toEqual([{ ownFirst: false }])
    expect(view.queryByTestId('chat-settings')).not.toBeNull()
  })

  it('a refused key is said to be refused, and one that was not tried is not', async () => {
    await toKey()
    host.ownSays = { testOwnKey: { status: 'key-refused' } }
    await typeKey(KEY)
    await tap('chat-own-try')
    expect(textOf('chat-own-key-error')).toBe(
      'Anthropic ha rifiutato questa chiave. Non è stata salvata.',
    )
    expect(view.queryByTestId('chat-own-key-advice')).not.toBeNull()
    expect(view.queryByTestId('chat-own-facts')).not.toBeNull()
    host.ownSays = { testOwnKey: { status: 'not-reached' } }
    await tap('chat-own-try')
    expect(textOf('chat-own-key-error')).toContain('non si sa se la chiave funziona')
    expect(view.queryByTestId('chat-own-key-advice')).toBeNull()
    host.ownSays = { testOwnKey: { status: 'quota-over' } }
    await tap('chat-own-try')
    expect(textOf('chat-own-key-error')).toContain('la quota o il credito sono finiti')
    expect(view.queryByTestId('chat-own-key-advice')).toBeNull()
  })

  it('an add that was not heard is believed only when the hub lists the account', async () => {
    await toKey()
    await typeKey(KEY)
    await tap('chat-own-try')
    host.ownSays = { addOwnAccount: { status: 'odd' } }
    await tap('chat-own-save')
    expect(view.queryByTestId('chat-own-found')).not.toBeNull()
    expect(host.notices).toEqual(["L'hub non ha risposto. Riprova."])
    host.own = owning(gemini(), claude())
    await tap('chat-own-save')
    expect(view.queryByTestId('chat-own-account-a1')).not.toBeNull()
  })

  it('the key is gone with the page, at every step back', async () => {
    await toKey()
    await typeKey(KEY)
    await tap('chat-own-try')
    await tap('action-back')
    expect(keyInput()).toBe('')
    await typeKey(KEY)
    await tap('action-back')
    await tap('chat-own-service-anthropic')
    expect(keyInput()).toBe('')
    await typeKey(KEY)
    await tap('action-back')
    await tap('action-back')
    await tap('chat-own-add')
    await tap('chat-own-service-anthropic')
    expect(keyInput()).toBe('')
  })

  it('the key goes to the hub in the two calls that need it, and nowhere else', async () => {
    await toKey()
    await typeKey(KEY)
    await tap('chat-own-try')
    await tap('chat-own-save')
    const carrying = host.hub.flatMap((one) => (JSON.stringify(one).includes(KEY) ? one.call : []))
    expect(carrying).toEqual(['aiAssist.testOwnKey', 'aiAssist.addOwnAccount'])
    const elsewhere = [host.logged, host.copied, host.notices, host.questions, host.addresses]
    expect(JSON.stringify(elsewhere)).not.toContain(KEY)
    expect(view.container.innerHTML).not.toContain(KEY)
    const files = await host.files('anna').list()
    expect(JSON.stringify(files)).not.toContain(KEY)
  })

  it('the site of the service opens at the address of the hub’s list', async () => {
    await toKey()
    await tap('chat-own-key-site')
    expect(host.addresses).toEqual([KEYS_URL])
  })
})

describe('the page of an account', () => {
  const open = async (...accounts: readonly object[]): Promise<void> => {
    host.own = owning(...accounts)
    await openSettings()
    await tap('chat-own-account-a1')
  }

  it('says when it last answered, and what it uses', async () => {
    await open(claude({ lastAnswerAt: new Date(2026, 11, 29, 9, 12).getTime() }))
    expect(textOf('chat-own-status-row')).toBe('Funziona|Ultima risposta oggi alle 09:12|')
    expect(textOf('chat-own-models-row')).toBe('Modelli|Orizzonte Grande, Orizzonte Veloce|')
    expect(view.queryByTestId('chat-own-advice')).toBeNull()
  })

  it('a refused key: a new one takes its place', async () => {
    await open(claude({ state: 'key-refused' }))
    await tap('chat-own-advice-site')
    expect(host.addresses).toEqual([KEYS_URL])
    await tap('chat-own-advice-key')
    await typeKey(KEY)
    host.own = owning(claude())
    await tap('chat-own-try')
    expect(asked('changeOwnKey')).toEqual([{ accountId: 'a1', key: KEY }])
    expect(textOf('chat-own-status-row')).toBe('Funziona||')
  })

  it('a quota that is over: asked again at a tap, and the limit is on the site', async () => {
    await open(claude({ state: 'quota-over' }))
    expect(textOf('chat-own-advice')).toContain('per ora non accetta altre richieste')
    await tap('chat-own-advice-retry')
    expect(asked('retryOwnAccount')).toEqual([{ accountId: 'a1' }])
    await tap('chat-own-advice-site')
    expect(host.addresses).toEqual([LIMITS_URL])
  })

  it.each([
    ['not-reached', 'Anthropic non ha risposto'],
    ['locked', "Ora l'hub non può leggere la tua chiave"],
    ['key-refused', 'La chiave non funziona più'],
    ['too-many', 'Troppi tentativi'],
    ['unheard', "L'hub non ha risposto"],
  ])('a try again of a saved key never says it was not saved: %s', async (status, words) => {
    await open(claude({ state: 'quota-over' }))
    host.ownSays = { retryOwnAccount: { status } }
    await tap('chat-own-advice-retry')
    expect(host.notices).toHaveLength(1)
    expect(host.notices[0]).toContain(words)
    expect(host.notices[0]).not.toContain('salvata.')
  })

  it('the models change with Save, and back leaves them', async () => {
    await open(claude())
    await tap('chat-own-models-row')
    await tap('chat-own-model-v')
    await tap('action-back')
    expect(asked('updateOwnAccount')).toEqual([])
    await tap('chat-own-models-row')
    await tap('chat-own-model-n')
    await tap('chat-own-save')
    expect(asked('updateOwnAccount')).toEqual([{ accountId: 'a1', models: ['g', 'v', 'n'] }])
  })

  it('removal says what stops, counting the chats of this device', async () => {
    offer('g')
    host.own = owning(claude())
    await mount()
    await tap('chat-who')
    await tap('chat-pick-g')
    await ask('ciao')
    await settle(() => host.engine.finish('Ciao!'))
    await tap('action-app-settings')
    await tap('chat-own-account-a1')
    host.sure = false
    await tap('chat-own-remove')
    expect(asked('removeOwnAccount')).toEqual([])
    expect(host.questions.at(-1)).toMatchObject({
      title: 'Rimuovere Claude?',
      destructive: true,
      message: expect.stringContaining(
        [
          'Smettono di usarlo:',
          '• Chi risponde: Orizzonte Grande e Orizzonte Veloce spariscono',
          '• Automatico: rispondono i modelli di casa',
          '• 1 chat: dovrai scegliere un altro modello',
        ].join('\n'),
      ),
    })
    host.sure = true
    host.own = owning()
    offer()
    await tap('chat-own-remove')
    expect(asked('removeOwnAccount')).toEqual([{ accountId: 'a1' }])
    await tap('action-back')
    // The chat knows whose model it had, also now that the hub does not.
    expect(textOf('chat-own-trouble')).toContain(
      "Hai rimosso l'account Claude, quindi Orizzonte Grande non c'è più.",
    )
    await tap('action-new')
    expect(view.queryByTestId('chat-own-trouble')).toBeNull()
    await tap('action-list')
    await tap('chat-past-open')
    expect(textOf('chat-own-trouble')).toContain("Hai rimosso l'account Claude")
    await tap('chat-own-trouble-action')
    expect(view.queryByTestId('chat-pick-sheet')).not.toBeNull()
  })
})

describe('in the list of who answers', () => {
  const rows = (): readonly (string | null)[] =>
    [...view.getByTestId('chat-pick-list').children].map(({ textContent }) => textContent)

  it('theirs are marked and first; one that cannot answer keeps its place, and says why', async () => {
    offer('g')
    host.own = owning(claude(), gemini({ state: 'key-refused' }))
    await mount()
    await tap('chat-who')
    expect(rows()).toEqual([
      'AutomaticoPrima i tuoi, poi quelli di casa',
      'Questo telefonoNon esce dal dispositivo',
      'Orizzonte GrandetuoOnline, Claude',
      'Prisma UnotuoLa chiave non funziona più',
      'Quercia 30Il tuo hub',
    ])
    expect(view.getByTestId('chat-pick-p').getAttribute('aria-disabled')).toBe('true')
  })

  it('after those of the house when theirs do not come first', async () => {
    offer('g')
    host.own = owning(claude())
    host.usual = { chat: 'auto', ownFirst: false }
    await mount()
    await tap('chat-who')
    expect(rows()).toEqual([
      'AutomaticoSolo i modelli di casa',
      'Questo telefonoNon esce dal dispositivo',
      'Quercia 30Il tuo hub',
      'Orizzonte GrandetuoOnline, Claude',
    ])
  })
})

describe('in a chat', () => {
  it('a refused key is said, sends nothing, and leads to the account and back', async () => {
    offer('g')
    host.own = owning(claude({ state: 'key-refused' }))
    host.usual = { chat: 'g', ownFirst: true }
    await mount()
    expect(textOf('chat-own-trouble')).toBe(
      'Claude non accetta più la tua chiave, quindi Orizzonte Grande non può rispondere.' +
        'Metti una chiave nuova, o scegli un altro modello.Apri accountCambia modello',
    )
    await ask('ciao')
    expect(host.engine.runs).toEqual([])
    await tap('chat-own-trouble-action')
    expect(textOf('chat-own-status-row')).toContain('La chiave non funziona più')
    await tap('action-back')
    expect(view.queryByTestId('chat-settings')).toBeNull()
    expect(view.queryByTestId('chat-own-page')).toBeNull()
  })

  it('who answered in place of an account is said, and still is when the chat is opened again', async () => {
    host.own = owning(claude({ state: 'key-refused' }))
    await mount()
    await ask('ciao')
    host.looks = {
      runId: 'r',
      ageMs: 0,
      looks: [],
      ownPassedOver: [{ name: 'Claude', reason: 'key-refused' }],
    }
    await settle(() => host.engine.finish('Ciao!'))
    const line = 'Il tuo account Claude non ha risposto: la chiave non funziona più.'
    expect(textOf('chat-passed-over')).toBe(line)
    await tap('action-new')
    expect(view.queryByTestId('chat-passed-over')).toBeNull()
    await tap('action-list')
    await tap('chat-past-open')
    expect(textOf('chat-passed-over')).toBe(line)
  })
})
