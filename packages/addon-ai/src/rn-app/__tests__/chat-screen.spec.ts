// @vitest-environment jsdom
/** The Chat app mounted over a fake host and a fake assistant, state by state, with the Italian words people read. */
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { bump, host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

let view: RenderResult
const mount = (): void => void (view = render(createElement(ChatApp)))
const it_ = (id: string): string | null => view.queryByTestId(id)?.textContent ?? null
const press = (id: string): void => void fireEvent.click(view.getByTestId(id))
/** Something happens at the engine, and the page hears of it. */
const happens = (change: () => void): Promise<void> =>
  act(async () => {
    change()
    await Promise.resolve()
  })
const type = (value: string): void =>
  void fireEvent.change(view.getByTestId('chat-input'), { target: { value } })
const field = (): string | null => view.getByTestId('chat-input').textContent
const ask = (text = 'ciao'): void => {
  type(text)
  press('chat-send')
}
const isOff = (id: string): boolean => view.getByTestId(id).getAttribute('aria-disabled') === 'true'

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a new chat', () => {
  it('says who answers and that nothing is kept; there is no "Nuova" yet', () => {
    mount()
    expect(it_('chat-who')).toBe('Risponde il tuo hub')
    expect(it_('chat-scroll')).toContain('Questa chat non viene conservata.')
    expect(view.queryByTestId('action-new')).toBeNull()
    expect(isOff('chat-send')).toBe(true)
  })

  it('a suggestion goes into the field and sends nothing', () => {
    mount()
    press('chat.suggest.ideas')
    expect(field()).toBe('Dammi tre idee per la cena')
    expect(host.engine.runs).toHaveLength(0)
    expect(isOff('chat-send')).toBe(false)
  })
})

describe('who answers', () => {
  it('nobody has said yet: loading, never "not available", then a way to ask again', () => {
    vi.useFakeTimers()
    host.engine.answer = { state: 'unknown' }
    mount()
    expect(view.getByTestId('chat-checking')).toBeTruthy()
    expect(view.queryByTestId('chat-unavailable')).toBeNull()
    act(() => vi.advanceTimersByTime(8_000))
    expect(it_('chat-unknown')).toContain('Non si sa ancora chi può rispondere.')
    press('chat-unknown-action')
    expect(view.getByTestId('chat-checking')).toBeTruthy()
    host.engine.answer = host.engine.ready()
    act(bump)
    expect(it_('chat-who')).toBe('Risponde il tuo hub')
  })

  it('nobody can: the reason, the next step, and nothing can be sent', () => {
    host.engine.answer = { state: 'unavailable', reason: 'hub-not-configured' }
    mount()
    expect(it_('chat-unavailable')).toContain('Il tuo hub non ha ancora un modello per la chat.')
    expect(it_('chat-unavailable')).toContain("Chi amministra l'hub può sceglierne uno")
    type('ciao')
    expect(isOff('chat-send')).toBe(true)
  })

  it('a choice of the person is changed in the settings of the shell', () => {
    host.engine.answer = { state: 'unavailable', reason: 'switched-off' }
    mount()
    press('chat-unavailable-action')
    expect(host.settingsOpened).toBe(1)
  })

  it('being prepared: one may write, not send', () => {
    host.engine.answer = { state: 'preparing', reach: 'device' }
    mount()
    type('ciao')
    expect(view.getByTestId('chat-preparing')).toBeTruthy()
    expect(isOff('chat-send')).toBe(true)
  })
})

describe('an answer', () => {
  it('waits, says why only after a while, grows, and ends with who wrote it', async () => {
    vi.useFakeTimers()
    mount()
    ask()
    expect(view.queryByTestId('chat-slow')).toBeNull()
    act(() => vi.advanceTimersByTime(3_000))
    expect(it_('chat-slow')).toContain('La prima può richiedere più tempo.')
    await happens(() => host.engine.write('Ciao! Pur'))
    expect(it_('chat-answer-text')).toBe('Ciao! Pur')
    expect(view.queryByTestId('chat-slow')).toBeNull()
    act(() => vi.advanceTimersByTime(1_200))
    await happens(() => host.engine.finish('Ciao! Purtroppo no.'))
    expect(it_('chat-by')).toBe('Il tuo hub · 4,2 s')
  })

  it('a screen reader hears the state, never the growing text', async () => {
    mount()
    ask()
    expect(it_('chat-spoken')).toBe('Sto preparando la risposta')
    await happens(() => host.engine.write('Uno'))
    await happens(() => host.engine.write('Uno due'))
    expect(it_('chat-spoken')).toBe('Sto scrivendo la risposta')
    expect(view.getByTestId('chat-answer').closest('[aria-live]')).toBeNull()
    expect(view.getByTestId('chat-answer').querySelector('[aria-live]')).toBeNull()
    await happens(() => host.engine.finish('Uno due'))
    expect(it_('chat-spoken')).toBe('La risposta è pronta')
  })

  it('stopped: the words stay, and Rifai replaces the answer', async () => {
    mount()
    ask()
    await happens(() => host.engine.write('Ciao'))
    press('chat-stop')
    expect(it_('chat-answer')).toContain('Ciao')
    expect(it_('chat-stopped')).toBe('Risposta fermata · Rifai')
    press('chat-redo')
    expect(host.engine.runs).toHaveLength(2)
    expect(view.getAllByTestId('chat-answer')).toHaveLength(1)
    expect(it_('chat-answer-text')).toBe('')
  })

  it('cut, and with the oldest messages left out', async () => {
    mount()
    ask()
    await happens(() => host.engine.finish('Ciao', { truncated: true, droppedTurns: 3 }))
    expect(it_('chat-truncated')).toContain('tagliata')
    expect(it_('chat-dropped')).toContain('i 3 messaggi più vecchi')
  })

  it('a lost connection keeps the part and asks again only when told', async () => {
    mount()
    ask()
    await happens(() => host.engine.write('Ciao! Purtroppo'))
    await happens(() => host.engine.fail({ status: 'unavailable', reason: 'hub-unreachable' }))
    expect(it_('chat-answer-text')).toBe('Ciao! Purtroppo')
    expect(it_('chat-failed')).toContain('La risposta è incompleta.')
    expect(host.engine.runs).toHaveLength(1)
    press('chat-failed-action')
    expect(host.engine.runs).toHaveLength(2)
  })

  it('a long press copies it; only the last one can be written again', async () => {
    mount()
    ask('uno')
    await happens(() => host.engine.finish('Prima'))
    ask('due')
    await happens(() => host.engine.finish('Seconda'))
    const [first, second] = view.getAllByTestId('chat-answer-text')
    if (first === undefined || second === undefined) throw new Error('two answers expected')
    fireEvent.contextMenu(first)
    expect(view.queryByTestId('action-redo')).toBeNull()
    await happens(() => press('action-copy'))
    expect(host.copied).toEqual(['Prima'])
    fireEvent.contextMenu(second)
    await happens(() => press('action-redo'))
    expect(host.engine.runs).toHaveLength(3)
  })
})

describe('consent', () => {
  it('declined: the text is still in the field', async () => {
    host.engine.answer = { state: 'consent-needed', reach: 'hub-cloud' }
    mount()
    ask('due parole')
    await happens(() => host.engine.consent('declined'))
    expect(field()).toBe('due parole')
    expect(host.engine.runs).toHaveLength(0)
  })
})

describe('Nuova and leaving', () => {
  it('asks first only while an answer is being written', async () => {
    mount()
    ask()
    host.sure = false
    await happens(() => press('action-new'))
    expect(host.confirms).toBe(1)
    expect(host.engine.runs[0]?.cancelled).toBe(false)
    await happens(() => host.engine.finish('Ciao'))
    await happens(() => press('action-new'))
    expect(host.confirms).toBe(1)
    expect(view.queryByTestId('chat-answer')).toBeNull()
  })

  it('closing the app stops the answer', () => {
    mount()
    ask()
    view.unmount()
    expect(host.engine.runs[0]?.cancelled).toBe(true)
  })
})

describe('another person, with the app still open', () => {
  const chatOfAnna = async (): Promise<void> => {
    mount()
    ask()
    await happens(() => host.engine.finish('Ciao Anna'))
    ask('ancora')
    type('una bozza')
  }
  const personIs = (person: string | null): Promise<void> =>
    happens(() => {
      host.person = person
      bump()
    })
  const expectNothingLeft = (): void => {
    expect(view.queryByTestId('chat-answer')).toBeNull()
    expect(view.container.textContent).not.toContain('Ciao Anna')
    expect(field()).toBe('')
    expect(host.engine.runs.at(-1)?.cancelled).toBe(true)
  }

  it('signing out forgets the conversation, the typed text and the answer being written', async () => {
    await chatOfAnna()
    await personIs(null)
    expectNothingLeft()
  })

  it('somebody else finds nothing of it', async () => {
    await chatOfAnna()
    await personIs('bruno')
    expectNothingLeft()
  })

  it('the same person, or the first one becoming known, loses nothing', async () => {
    host.person = null
    mount()
    type('una bozza')
    await personIs('anna')
    expect(field()).toBe('una bozza')
    await personIs('anna')
    expect(field()).toBe('una bozza')
  })
})

describe('the keyboard of a computer', () => {
  const enter = (init: object = {}): boolean =>
    fireEvent.keyDown(view.getByTestId('chat-input'), { key: 'Enter', ...init })

  it('Enter sends, Shift+Enter and an unfinished character do not', () => {
    mount()
    type('ciao')
    expect(enter({ shiftKey: true })).toBe(true)
    expect(enter({ isComposing: true })).toBe(true)
    expect(host.engine.runs).toHaveLength(0)
    // `false`: the new line was prevented.
    expect(enter()).toBe(false)
    expect(host.engine.runs).toHaveLength(1)
  })

  it('where one types on glass Enter is a new line', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    mount()
    type('ciao')
    expect(enter()).toBe(true)
    expect(host.engine.runs).toHaveLength(0)
  })
})
