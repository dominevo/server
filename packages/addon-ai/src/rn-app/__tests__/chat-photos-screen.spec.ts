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
  await press('chat-add-library')
  await act(async () => host.photos.picked(photosOf(...ids)))
  await lands()
}
const icon = (id: string): string | null => view.getByTestId(id).getAttribute('data-icon')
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
    expect(words('chat-add-sheet')).toBe(
      'AggiungiScatta una fotoLibreria fotoFino a 4 foto per chat',
    )
    expect(['camera', 'library'].map((id) => icon(`chat-add-${id}`))).toEqual(['camera', 'image'])
    await press('chat-add-camera')
    expect(view.queryByTestId('chat-add-sheet')).toBeNull()
    expect(host.photos.asked).toEqual([{ source: 'camera', max: 4 }])
    type('Che pianta è?')
    expect(view.getByTestId('chat-photo-adding').querySelector('[data-spinner]')).not.toBeNull()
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
    expect(view.queryByTestId('chat-add-sheet')).toBeNull()
  })

  it('no more than four; closed without one, nothing is said', async () => {
    await mount()
    await add('a', 'b', 'c')
    await press('chat-add')
    await press('chat-add-library')
    expect(host.photos.asked.at(-1)).toEqual({ source: 'library', max: 1 })
    await act(async () => host.photos.picked(NOTHING))
    expect(view.queryByTestId('chat-notice')).toBeNull()
    await add('d')
    await press('chat-add')
    expect(words('chat-add-sheet')).toContain('In questa chat ci sono già 4 foto')
    expect([isOff('chat-add-camera'), isOff('chat-add-library')]).toEqual([true, true])
  })

  it('counts the photos already in the chat, and in a new one there is room again', async () => {
    host.photos.sources = ['library']
    await mount()
    const one = async (id: string): Promise<void> => {
      await press('chat-add')
      await act(async () => host.photos.picked(photosOf(id)))
      await lands()
    }
    for (const id of ['a', 'b', 'c']) await one(id)
    await send('Che cosa sono?')
    host.engine.finish('Tre foglie.')
    await lands()
    await one('d')
    expect(host.photos.asked.at(-1)).toEqual({ source: 'library', max: 1 })
    // One place to take them from: there is no list to choose from, but the reason is said in it.
    await press('chat-add')
    expect(host.photos.asked).toHaveLength(4)
    expect(isOff('chat-add-library')).toBe(true)
    await press('chat-photo-remove')
    await press('action-new')
    await press('chat-add')
    expect(host.photos.asked.at(-1)).toEqual({ source: 'library', max: 4 })
  })

  it('no button where this device has no way to give one', async () => {
    host.photos.sources = []
    await mount()
    expect(view.queryByTestId('chat-add')).toBeNull()
  })

  it('one that comes after the app went belongs to nobody', async () => {
    await mount()
    await press('chat-add')
    await press('chat-add-library')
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
    ['too-many', 'Una chat può avere al massimo 4 foto'],
    ['storage-full', 'spazio'],
    ['failed', 'non è stata aggiunta'],
  ] as const)('%s is said, and those that fit are there', async (problem, said) => {
    await mount()
    await press('chat-add')
    await press('chat-add-library')
    await act(async () => host.photos.picked({ ...photosOf('a'), problems: [problem] }))
    await lands()
    expect(words('chat-notice')).toContain(said)
    expect(sources()).toHaveLength(1)
  })

  it('a phone that does not allow it: the way to its settings; in a browser, words', async () => {
    await mount()
    const refuse = async (): Promise<void> => {
      await press('chat-add')
      await press('chat-add-camera')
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

describe('one that the phone cannot keep, or read', () => {
  it('not kept: it is logged and said on its message, until it is', async () => {
    host.photos.unkept.add('cat')
    await mount()
    await add('leaf', 'cat')
    await send('Che cosa sono?')
    expect(words('chat-photo-why')).toBe(
      'Una foto non è stata salvata: resta qui finché non chiudi Dominevo.',
    )
    expect(host.logged).toContainEqual(['chat', 'photos of a chat were not kept', { count: 1 }])
    expect(JSON.stringify(host.logged)).not.toContain('cat')
    host.photos.unkept.clear()
    host.engine.finish('Un basilico e un gatto.')
    await lands()
    expect(view.queryByTestId('chat-photo-why')).toBeNull()
  })

  it('alone or more of them, and one that is gone is only gone', async () => {
    host.photos.unkept.add('leaf').add('cat').add('sea')
    await mount()
    await add('leaf')
    await send('Che pianta è?')
    expect(words('chat-photo-why')).toBe(
      'La foto non è stata salvata: resta qui finché non chiudi Dominevo.',
    )
    host.engine.finish('Un basilico.')
    await lands()
    await press('action-new')
    host.photos.gone.add('sea')
    await add('leaf', 'cat', 'sea')
    await send('E queste?')
    expect(words('chat-photo-why')).toBe(
      'Una foto non è più su questo dispositivo. 2 foto non sono state salvate: restano qui finché non chiudi Dominevo.',
    )
  })

  it('not kept, of the chat before: the new one says nothing of it', async () => {
    host.photos.unkept.add('cat')
    await mount()
    await add('cat')
    await send('Che cos’è?')
    host.engine.finish('Un gatto.')
    await lands()
    await press('action-new')
    await add('leaf')
    await send('E questo?')
    expect(view.queryByTestId('chat-photo-why')).toBeNull()
  })

  it('not read when it was sent: the photo is named, and the message can be sent again', async () => {
    await mount()
    await add('leaf', 'cat')
    await send('Che cosa sono?')
    const failure = { status: 'error', photo: 'cat' } as const
    host.engine.fail(failure)
    await lands()
    expect(words('chat-failed')).toContain('La foto 2 di 2 non si può leggere')
    await press('chat-failed-action')
    expect(host.engine.runs).toHaveLength(2)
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

  it('while an answer is written it says who looks for that one, whatever is picked meanwhile', async () => {
    const { engine } = host
    const eye = { label: 'Lince', reach: 'hub-local', provider: null } as const
    const choices = [engine.model('m1', 'Quercia 30'), engine.model('m2', 'Faggio', { images })]
    engine.offer(choices)
    const group = [{ ability: 'chat', choices, seeing: eye } as const]
    engine.chatChoices = () => group
    await mount()
    await add('leaf')
    await send('Che pianta è?')
    await press('chat-who')
    await press('chat-pick-m2')
    expect(words('chat-who')).toBe('Risponde il tuo hub ›')
    expect(words('chat-photo-eye')).toBe('Le foto le guarda Lince, sul tuo hub')
    engine.finish('Un basilico.')
    await lands()
    expect(words('chat-who')).toBe('Risponde Faggio ›')
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
    await send('E poi?')
    await press('chat-who')
    await press('chat-pick-m1')
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
  })

  it('a photo added while an answer without any is written is not said to be looked at yet', async () => {
    const { engine } = host
    const eye = { label: 'Lince', reach: 'hub-local', provider: null } as const
    const group = [
      { ability: 'chat', choices: [engine.model('m1', 'Quercia 30')], seeing: eye } as const,
    ]
    engine.chatChoices = () => group
    await mount()
    await send('Ciao')
    await add('leaf')
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
    engine.finish('Ciao.')
    await lands()
    expect(words('chat-photo-eye')).toBe('Le foto le guarda Lince, sul tuo hub')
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
    expect(words('chat-pick-m1')).toBe('Quercia 30Il tuo hub · le foto le guarda Lince, online')
    expect(words('chat-pick-m2')).toBe('FaggioIl tuo hub · guarda le foto')
    await press('chat-pick-m2')
    expect(view.queryByTestId('chat-photo-eye')).toBeNull()
  })

  it('nobody looks for a model that cannot: it is off and says so, with a photo there and not without', async () => {
    const { engine } = host
    const choices = [engine.model('m1', 'Quercia 30'), engine.model('m2', 'Faggio', { images })]
    const group = [{ ability: 'chat', choices, seeing: null } as const]
    engine.chatChoices = () => group
    await mount()
    await press('chat-who')
    expect([words('chat-pick-m1'), isOff('chat-pick-m1')]).toEqual(['Quercia 30Il tuo hub', false])
    await add('leaf')
    expect([words('chat-pick-m1'), isOff('chat-pick-m1')]).toEqual([
      'Quercia 30Non può guardare le foto',
      true,
    ])
    expect(isOff('chat-pick-m2')).toBe(false)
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
