// @vitest-environment jsdom
/** The photos on the screen: added, taken back, sent, drawn, and drawn again in a chat that was kept. */
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { bump, host, resetHost } from './host-stubs/fake-host.js'
import { NOTHING, photosOf } from './host-stubs/fake-photos.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => {
  const { kit, KEEPS, WITH_PHOTOS } = await import('./host-stubs/fake-host.js')
  return { ...kit, ...KEEPS, ...WITH_PHOTOS }
})
vi.mock('expo-image', () => import('./host-stubs/expo-image.js'))

let view: RenderResult
const lands = (): Promise<void> =>
  act(async () => {
    for (let index = 0; index < 5; index += 1)
      await new Promise((resolve) => setTimeout(resolve, 0))
  })
const mount = async (): Promise<void> => {
  view = render(createElement(ChatApp))
  await lands()
}
const press = async (id: string): Promise<void> => {
  fireEvent.click(view.getByTestId(id))
  await lands()
}
const type = (value: string): void =>
  void fireEvent.change(view.getByTestId('chat-input'), { target: { value } })
const words = (id: string): string | null => view.queryByTestId(id)?.textContent ?? null
const sources = (): (string | null)[] =>
  view.queryAllByTestId('camera-image').map((image) => image.getAttribute('src'))
const isOff = (id: string): boolean => view.getByTestId(id).getAttribute('aria-disabled') === 'true'
const add = async (...ids: string[]): Promise<void> => {
  await press('chat-add')
  await press('action-library')
  await act(async () => host.photos.picked(photosOf(...ids)))
  await lands()
}
const send = async (text: string): Promise<void> => {
  type(text)
  await press('chat-send')
}
const sent = () => host.engine.runs.at(-1)?.input.turns.at(-1)

beforeEach(() => {
  resetHost()
  host.engine.offer([])
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('adding a photo', () => {
  it('asks from where, waits, and draws it above the field with a way to take it back', async () => {
    await mount()
    await press('chat-add')
    expect(words('sheet')).toBe('Scatta una fotoLibreria foto')
    await press('action-camera')
    expect(view.queryByTestId('sheet')).toBeNull()
    expect(host.photos.asked).toEqual([{ source: 'camera', max: 4 }])
    type('Che pianta è?')
    expect(view.getByTestId('chat-photo-adding')).toBeTruthy()
    expect([isOff('chat-send'), isOff('chat-add')]).toEqual([true, true])
    await act(async () => host.photos.picked(photosOf('leaf')))
    await lands()
    expect(sources()).toEqual(['file:///photos/leaf.jpg'])
    expect(isOff('chat-send')).toBe(false)
    await press('chat-photo-remove')
    expect(view.queryByTestId('chat-draft-photos')).toBeNull()
    expect(host.photos.removed).toEqual(['leaf'])
  })

  it('with one place to take them from there is nothing to ask: the browser opens it from the tap itself', async () => {
    host.photos.sources = ['library']
    await mount()
    fireEvent.click(view.getByTestId('chat-add'))
    expect(host.photos.asked).toEqual([{ source: 'library', max: 4 }])
    expect(view.queryByTestId('sheet')).toBeNull()
  })

  it('no more than four; closed without one, nothing is said', async () => {
    await mount()
    await add('a', 'b', 'c')
    await press('chat-add')
    await press('action-library')
    expect(host.photos.asked.at(-1)).toEqual({ source: 'library', max: 1 })
    await act(async () => host.photos.picked(NOTHING))
    expect(view.queryByTestId('chat-notice')).toBeNull()
    await add('d')
    expect(isOff('chat-add')).toBe(true)
  })

  it('no button where this device has no way to give one', async () => {
    host.photos.sources = []
    await mount()
    expect(view.queryByTestId('chat-add')).toBeNull()
  })

  it('one that comes after the app went belongs to nobody', async () => {
    await mount()
    await press('chat-add')
    await press('action-library')
    view.unmount()
    await act(async () => host.photos.picked(photosOf('late')))
    await lands()
    expect(host.photos.removed).toEqual(['late'])
  })
})

describe('one that is not added', () => {
  it.each([
    ['type-not-supported', 'non è una foto'],
    ['too-large', 'troppo grande'],
    ['too-many', 'al massimo 4 foto'],
    ['storage-full', 'spazio'],
    ['failed', 'non è stata aggiunta'],
  ] as const)('%s is said, and those that fit are there', async (problem, said) => {
    await mount()
    await press('chat-add')
    await press('action-library')
    await act(async () => host.photos.picked({ ...photosOf('a'), problems: [problem] }))
    await lands()
    expect(words('chat-notice')).toContain(said)
    expect(sources()).toHaveLength(1)
  })

  it('a phone that does not allow it: the way to its settings; in a browser, words', async () => {
    await mount()
    const refuse = async (): Promise<void> => {
      await press('chat-add')
      await press('action-camera')
      await act(async () => host.photos.picked({ images: [], problems: ['permission-denied'] }))
      await lands()
    }
    await refuse()
    expect(host.questions).toMatchObject([{ title: 'La fotocamera non è permessa' }])
    expect(host.photos.settingsOpened).toBe(1)
    host.sure = false
    await refuse()
    expect(host.photos.settingsOpened).toBe(1)
    host.photos.openSystemSettings = null
    await refuse()
    expect(words('chat-notice')).toContain('permesso')
  })
})

describe('sent', () => {
  it('goes with the words, stands above them, and is kept with the chat', async () => {
    await mount()
    await add('leaf')
    await send('Che pianta è?')
    expect(sent()).toEqual({ role: 'person', text: 'Che pianta è?', images: ['leaf'] })
    expect(view.queryByTestId('chat-draft-photos')).toBeNull()
    expect(words('chat-question')).toBe('Che pianta è?')
    expect(sources()).toEqual(['file:///photos/leaf.jpg'])
    host.engine.finish('Un basilico.')
    await lands()
    expect(host.photos.kept).toContain('leaf')
    expect(host.photos.removed).toEqual([])
  })

  it('a photo alone is a message, and has a name in the list', async () => {
    await mount()
    await add('leaf')
    await press('chat-send')
    expect(sent()).toEqual({ role: 'person', text: '', images: ['leaf'] })
    host.engine.finish('Un basilico.')
    await lands()
    await press('action-list')
    expect(words('chat-past-today')).toMatch(/^OggiFoto/)
  })

  it('the viewer moved the file: it is looked for again, once', async () => {
    await mount()
    await add('leaf')
    await send('Che pianta è?')
    host.photos.folder = 'file:///kept'
    fireEvent.error(view.getByTestId('camera-image'))
    await lands()
    expect(sources()).toEqual(['file:///kept/leaf.jpg'])
    fireEvent.error(view.getByTestId('camera-image'))
    await lands()
    expect(sources()).toEqual([])
    expect(words('chat-photo-why')).toBe('Ora la foto non si può mostrare.')
  })
})

describe('a chat opened again', () => {
  const kept = async (): Promise<void> => {
    await mount()
    await add('leaf', 'cat')
    await send('Che cosa sono?')
    host.engine.finish('Un basilico e un gatto.')
    await lands()
    view.unmount()
    await lands()
  }
  const reopen = async (): Promise<void> => {
    await mount()
    await press('action-list')
    await press('chat-past-open')
  }

  it('has its photos', async () => {
    await kept()
    await reopen()
    expect(sources()).toEqual(['file:///photos/leaf.jpg', 'file:///photos/cat.jpg'])
  })

  it('says which are not there any more, and goes on without them', async () => {
    await kept()
    host.photos.gone.add('cat')
    await reopen()
    expect(sources()).toEqual(['file:///photos/leaf.jpg'])
    expect(words('chat-photo-why')).toBe('Una foto non è più su questo dispositivo.')
    await send('E poi?')
    expect(host.engine.runs.at(-1)?.input.turns[0]).toMatchObject({ images: ['leaf'] })
  })
})

describe('who looks at them', () => {
  it('nobody is named when the last photo is not there any more', async () => {
    const { engine } = host
    const seeing = { label: 'Lince', reach: 'hub-local', provider: null } as const
    engine.chatChoices = () => [
      { ability: 'chat', choices: [engine.model('m1', 'Quercia 30')], seeing },
    ]
    await mount()
    await add('leaf')
    expect(words('chat-photo-eye')).toBe('Le foto le guarda Lince, sul tuo hub')
    host.photos.gone.add('leaf')
    fireEvent.error(view.getByTestId('camera-image'))
    await lands()
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
  })

  const images = { maxPerRun: 4, maxBytes: 1 }
  const seeing = { label: 'Lince', reach: 'hub-cloud', provider: 'Nuvola Esempio' } as const

  it('is named before anything is sent, only while there is a photo and another one looks', async () => {
    const { engine } = host
    const choices = [engine.model('m1', 'Quercia 30'), engine.model('m2', 'Faggio', { images })]
    engine.offer(choices)
    const group = [{ ability: 'chat', choices, seeing } as const]
    engine.chatChoices = () => group
    await mount()
    await press('chat-who')
    expect(words('chat-pick-m1')).toBe('Quercia 30Il tuo hub')
    expect(words('chat-pick-m2')).toBe('FaggioIl tuo hub · guarda le foto')
    await press('chat-pick-m1')
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
    await add('leaf')
    expect(words('chat-photo-eye')).toBe('Le foto le guarda Lince, online: Nuvola Esempio')
    await press('chat-who')
    await press('chat-pick-m2')
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
  })

  it('nobody can: it is said, and another one can be picked', async () => {
    const { engine } = host
    engine.offer([
      engine.model('m2', 'Faggio', {
        availability: { state: 'unavailable', reason: 'images-not-supported' },
      }),
    ])
    host.usual = { chat: 'm2', ownFirst: true }
    await mount()
    await act(async () => bump())
    expect(words('chat-unavailable')).toContain('non può guardare le foto')
    await press('chat-unavailable-action')
    expect(words('chat-pick-m2')).toBe('FaggioNon può guardare le foto')
  })
})
