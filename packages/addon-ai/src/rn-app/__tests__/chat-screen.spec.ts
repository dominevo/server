// @vitest-environment jsdom
/** The Chat app mounted over a fake host and a fake assistant, state by state, with the Italian words people read. */
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { bump, host, reactNative, resetHost } from './host-stubs/fake-host.js'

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
    expect(it_('chat-scroll')).toBe('Le chat non vengono conservate')
    expect(view.queryByTestId('action-new')).toBeNull()
    expect(isOff('chat-send')).toBe(true)
  })

  it('is as empty while nobody has said who answers', () => {
    host.engine.answer = { state: 'unknown' }
    mount()
    expect(it_('chat-scroll')).toBe('Le chat non vengono conservate')
  })
})

const answered = async (question: string, answer: string): Promise<void> => {
  ask(question)
  await happens(() => host.engine.finish(answer))
}

describe('who answers', () => {
  it('nobody has said yet: loading, never "not available", then a way to ask again', () => {
    vi.useFakeTimers()
    host.engine.answer = { state: 'unknown' }
    mount()
    expect(view.getByTestId('chat-checking')).toBeTruthy()
    expect(view.queryByTestId('chat-unavailable')).toBeNull()
    act(() => vi.advanceTimersByTime(8_000))
    expect(it_('chat-unknown')).toContain('Non si sa ancora chi può rispondere.')
    expect(host.engine.consentAsked).toBe(0)
    press('chat-unknown-action')
    // Drawing again asks nobody: only this makes the shell read again.
    expect(host.engine.consentAsked).toBe(1)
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

  it('a hub that cannot be reached is looked at again without a question about consent', () => {
    host.engine.answer = { state: 'unavailable', reason: 'hub-unreachable' }
    mount()
    press('chat-unavailable-action')
    expect(host.engine.consentAsked).toBe(0)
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

describe('a limit', () => {
  it('the card says so by itself once it has started again', async () => {
    vi.useFakeTimers()
    mount()
    ask()
    await happens(() => host.engine.fail({ status: 'limit-reached', retryAfterMs: 30_000 }))
    expect(it_('chat-failed')).toContain('Hai inviato troppi messaggi in un minuto.')
    act(() => vi.advanceTimersByTime(29_000))
    expect(it_('chat-failed')).toContain('Hai inviato troppi messaggi in un minuto.')
    act(() => vi.advanceTimersByTime(1_000))
    expect(it_('chat-failed')).toContain('Ora puoi riprovare.')
    expect(host.engine.runs).toHaveLength(1)
  })

  it('reached by a redo: the answer stays, and the reason above the field changes by itself too', async () => {
    vi.useFakeTimers()
    mount()
    await answered('ciao', 'Ciao!')
    fireEvent.contextMenu(view.getByTestId('chat-answer-text'))
    await happens(() => press('action-redo'))
    expect(host.engine.runs).toHaveLength(2)
    await happens(() => host.engine.fail({ status: 'limit-reached', retryAfterMs: 30_000 }))
    expect(it_('chat-answer-text')).toBe('Ciao!')
    expect(view.queryByTestId('chat-failed')).toBeNull()
    expect(it_('chat-notice')).toContain('Hai inviato troppi messaggi in un minuto.')
    act(() => vi.advanceTimersByTime(30_000))
    expect(it_('chat-notice')).toContain('Ora puoi riprovare.')
  })
})

describe('who is writing', () => {
  it('the line names the engine of the answer being written, then the choice of now', async () => {
    host.engine.answer = host.engine.ready({}, 'device')
    mount()
    ask()
    host.engine.answer = host.engine.ready({}, 'hub-local')
    act(bump)
    expect(it_('chat-who')).toBe('Risponde questo dispositivo')
    host.engine.answer = { state: 'unavailable', reason: 'hub-unreachable' }
    act(bump)
    expect(it_('chat-who')).toBe('Risponde questo dispositivo')
    expect(view.queryByTestId('chat-unavailable')).toBeNull()
    host.engine.answer = host.engine.ready({}, 'hub-local')
    await happens(() => host.engine.finish('Ciao', { reach: 'device' }))
    expect(it_('chat-who')).toBe('Risponde il tuo hub')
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

describe('a long chat', () => {
  it('typing and a growing answer draw only what changes', async () => {
    mount()
    await answered('uno', 'Prima')
    await answered('due', 'Seconda')
    ask('tre')
    const before = host.drawn['chat-answer'] ?? 0
    type('una bozza')
    type('una bozza più lunga')
    expect(host.drawn['chat-answer']).toBe(before)
    await happens(() => host.engine.write('Ter'))
    await happens(() => host.engine.write('Terza'))
    expect(host.drawn['chat-answer']).toBe(before + 2)
  })

  it('draws the latest messages; the earlier ones are one tap away, and stay', async () => {
    mount()
    for (let i = 1; i <= 42; i += 1) await answered(`domanda ${i}.`, `risposta ${i}.`)
    expect(view.getAllByTestId('chat-answer')).toHaveLength(40)
    expect(it_('chat-scroll')).not.toContain('risposta 2.')
    expect(it_('chat-earlier')).toBe('Mostra i messaggi precedenti')
    press('chat-earlier')
    expect(it_('chat-scroll')).toContain('risposta 1.')
    expect(view.queryByTestId('chat-earlier')).toBeNull()
    await answered('ancora', 'fine')
    expect(view.getAllByTestId('chat-answer')).toHaveLength(43)
  })
})

describe('following the answer', () => {
  const at = (offset: number): void =>
    act(() =>
      host.scroll.onScroll?.({
        nativeEvent: {
          contentOffset: { y: offset },
          contentSize: { height: 2000 },
          layoutMeasurement: { height: 600 },
        },
      }),
    )
  const grown = (): number => {
    const before = host.toEnd
    act(() => host.scroll.onContentSizeChange?.())
    return host.toEnd - before
  }

  it('goes to the end as it grows, and when the room for it changes', () => {
    mount()
    ask()
    expect(grown()).toBe(1)
    const before = host.toEnd
    act(() => host.scroll.onLayout?.())
    expect(host.toEnd).toBe(before + 1)
  })

  it('stays where the person scrolled to, until they send or ask again', async () => {
    mount()
    ask()
    at(1400)
    at(900)
    expect(grown()).toBe(0)
    await happens(() => host.engine.finish('Ciao'))
    ask('ancora')
    expect(grown()).toBe(1)
    at(1400)
    at(900)
    press('chat-stop')
    press('chat-redo')
    expect(grown()).toBe(1)
  })
})

describe('opening the earlier messages', () => {
  const ANSWER = 100
  const VIEWPORT = 600
  /** `Node.DOCUMENT_POSITION_FOLLOWING` */
  const FOLLOWS = 4
  const scrolled = (offset: number, content = 40 * ANSWER): void =>
    act(() =>
      host.scroll.onScroll?.({
        nativeEvent: {
          contentOffset: { y: offset },
          contentSize: { height: content },
          layoutMeasurement: { height: VIEWPORT },
        },
      }),
    )
  const answersBefore = (element: Element): number =>
    view
      .queryAllByTestId('chat-answer')
      .filter((answer) => answer.compareDocumentPosition(element) & FOLLOWS).length
  const long = async (count = 42): Promise<void> => {
    mount()
    for (let i = 1; i <= count; i += 1) await answered(`domanda ${i}.`, `risposta ${i}.`)
    host.top = (element) => answersBefore(element) * ANSWER
    scrolled(3400)
    scrolled(30)
  }

  describe('in a browser', () => {
    it('what the person was reading stays where it was: the view moves by what came in above', async () => {
      await long()
      press('chat-earlier')
      expect(host.scrolledTo).toEqual([30 + 2 * ANSWER])
    })

    it('a message that comes in the same moment does not count', async () => {
      await long()
      type('ancora')
      act(() => {
        press('chat-earlier')
        press('chat-send')
      })
      expect(view.getAllByTestId('chat-answer')).toHaveLength(43)
      // Two came in above, not three; sending has let go of the place, and the end follows.
      expect(host.scrolledTo).toEqual([2 * ANSWER])
    })

    it('one that kept the place by itself is left alone', async () => {
      await long()
      host.top = () => 500
      press('chat-earlier')
      expect(host.scrolledTo).toEqual([])
    })

    it('the view is not pulled to the end by it, and nothing else moves it', async () => {
      await long()
      const before = host.toEnd
      press('chat-earlier')
      act(() => host.scroll.onContentSizeChange?.())
      expect(host.toEnd).toBe(before)
      type('ancora')
      expect(host.scrolledTo).toHaveLength(1)
    })
  })

  describe.each(['ios', 'android'])('on a phone (%s)', (os) => {
    beforeEach(() => {
      reactNative.Platform.OS = os
    })

    it('the system keeps the place: the first thing it may hold to is a message, not the button', async () => {
      await long()
      const from = host.scroll.maintainVisibleContentPosition?.minIndexForVisible ?? -1
      const children = [...view.getByTestId('chat-scroll').children]
      expect(children[0]?.getAttribute('data-testid')).toBe('chat-earlier')
      expect(children[from]?.textContent).toBe('domanda 3.')
    })

    it('a scroll limited to the height before the messages came in never pulls to the end', async () => {
      await long(90)
      const before = host.toEnd
      const held = 40 * ANSWER
      // The system runs a command before the layout of the same moment.
      host.onScrollTo = (y) => scrolled(Math.min(y, held - VIEWPORT), held)
      press('chat-earlier')
      act(() => host.scroll.onContentSizeChange?.())
      expect(host.scrolledTo).toEqual([])
      expect(host.toEnd).toBe(before)
    })
  })
})

describe('the keyboard of a phone', () => {
  it('the field stays above it, and comes down with it', () => {
    reactNative.Platform.OS = 'ios'
    mount()
    const bottom = (): number =>
      Number(view.getByTestId('chat').getAttribute('data-padding-bottom'))
    const rest = bottom()
    act(() => host.keyboard.get('keyboardWillShow')?.({ endCoordinates: { screenY: 500 } }))
    expect(bottom()).toBe(rest + 344)
    act(() => host.keyboard.get('keyboardWillHide')?.({ endCoordinates: { screenY: 844 } }))
    expect(bottom()).toBe(rest)
  })

  it('a swipe on the conversation closes it', () => {
    mount()
    expect(host.scroll.keyboardDismissMode).toBe('on-drag')
  })
})

describe('trying again', () => {
  it('says why when nobody can answer, until somebody can', async () => {
    mount()
    ask()
    await happens(() => host.engine.fail({ status: 'unavailable', reason: 'hub-unreachable' }))
    host.engine.answer = { state: 'unavailable', reason: 'hub-unreachable' }
    act(bump)
    expect(view.queryByTestId('chat-notice')).toBeNull()
    press('chat-failed-action')
    expect(host.engine.runs).toHaveLength(1)
    expect(it_('chat-notice')).toBe('Il tuo hub non è raggiungibile in questo momento.')
    expect(it_('chat-spoken')).toBe('Il tuo hub non è raggiungibile in questo momento.')
    host.engine.answer = host.engine.ready()
    act(bump)
    expect(view.queryByTestId('chat-notice')).toBeNull()
    press('chat-failed-action')
    expect(host.engine.runs).toHaveLength(2)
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

  it('an open menu goes with its answer: nothing of the earlier person can be copied', async () => {
    await chatOfAnna()
    const [first] = view.getAllByTestId('chat-answer-text')
    if (first === undefined) throw new Error('an answer expected')
    fireEvent.contextMenu(first)
    expect(view.getByTestId('action-copy')).toBeTruthy()
    await personIs('bruno')
    expect(view.queryByTestId('action-copy')).toBeNull()
    expect(host.copied).toEqual([])
  })

  it('Copy tapped just before the change copies nothing after it', async () => {
    await chatOfAnna()
    const [first] = view.getAllByTestId('chat-answer-text')
    if (first === undefined) throw new Error('an answer expected')
    reactNative.Platform.OS = 'ios'
    let closed = (): void => undefined
    host.settled = new Promise((resolve) => {
      closed = () => resolve()
    })
    fireEvent.contextMenu(first)
    await happens(() => press('action-copy'))
    await personIs('bruno')
    await happens(closed)
    expect(host.copied).toEqual([])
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
