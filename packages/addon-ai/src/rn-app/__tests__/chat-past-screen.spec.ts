// @vitest-environment jsdom
/** The past chats on a viewer that deletes an app's files with their person: the list, a chat opened again, a full phone. */
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatApp from '../index.js'
import { card, look, said as looksOf } from './fixtures-home.js'
import { FakeFiles, MAX_TOTAL } from './host-stubs/fake-files.js'
import { bump, host, reactNative, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => {
  const { kit, KEEPS } = await import('./host-stubs/fake-host.js')
  return { ...kit, ...KEEPS }
})

let view: RenderResult
/** Every write, read and answer on its way has landed. */
const lands = (): Promise<void> =>
  act(async () => {
    for (let index = 0; index < 5; index += 1)
      await new Promise((resolve) => setTimeout(resolve, 0))
  })
const mount = async (): Promise<void> => {
  view = render(createElement(ChatApp))
  await lands()
}
const again = async (): Promise<void> => {
  view.unmount()
  await lands()
  await mount()
}
const words = (id: string): string | null => view.queryByTestId(id)?.textContent ?? null
const all = (id: string): (string | null)[] =>
  view.queryAllByTestId(id).map((element) => element.textContent)
const press = async (id: string, index = 0): Promise<void> => {
  const element = view.getAllByTestId(id)[index]
  if (element === undefined) throw new Error(id)
  fireEvent.click(element)
  await lands()
}
const type = (id: string, value: string): void =>
  void fireEvent.change(view.getByTestId(id), { target: { value } })
const ask = async (question: string): Promise<void> => {
  type('chat-input', question)
  await press('chat-send')
}
const talk = async (question: string, answer: string): Promise<void> => {
  await ask(question)
  host.engine.finish(answer)
  await lands()
}
const files = (): FakeFiles => host.files('anna')

beforeEach(() => {
  resetHost()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the chat', () => {
  it('opens on an empty one, with the list in the toolbar, and no longer says that nothing is kept', async () => {
    await mount()
    expect(words('chat-scroll')).toBe('')
    expect(view.queryByTestId('action-new')).toBeNull()
    await talk('Pane?', 'Tre ore.')
    expect(view.getByTestId('action-list')).toBeTruthy()
    expect(view.getByTestId('action-new')).toBeTruthy()
    await again()
    expect(words('chat-scroll')).toBe('')
    await press('action-list')
    expect(words('chat-past-today')).toMatch(/^OggiPane\?Il tuo hub · \d\d:\d\d$/)
    expect(words('chat-past-kept')).toBe('Le chat restano su questo dispositivo e nel suo backup.')
  })

  it('the app closed while an answer is written: what was asked is there, stopped', async () => {
    await mount()
    await ask('Pane?')
    // As the phone has it at that moment: nothing more is written.
    const left = files().reopened()
    view.unmount()
    host.files = () => left
    await mount()
    await press('action-list')
    await press('chat-past-open')
    expect(words('chat-scroll')).toContain('Pane?')
    expect(view.getByTestId('chat-stopped')).toBeTruthy()
  })

  it('left while an answer is written: it is there, stopped', async () => {
    await mount()
    await ask('Pane?')
    await again()
    await press('action-list')
    await press('chat-past-open')
    expect(view.queryByTestId('chat-past')).toBeNull()
    expect(words('chat-scroll')).toContain('Pane?')
    expect(view.getByTestId('chat-stopped')).toBeTruthy()
  })

  it('opened again goes on, with what was said before', async () => {
    await mount()
    await talk('Pane?', 'Tre ore.')
    await press('action-new')
    await press('action-list')
    await press('chat-past-open')
    await talk('E poi?', 'Cuoci.')
    expect(JSON.stringify(host.engine.runs.at(-1)?.input)).toContain('Tre ore.')
    expect(files().chats()).toHaveLength(1)
  })

  it('a new one, or another, while an answer is written: it is asked, and what was written is kept', async () => {
    await mount()
    await talk('Pane?', 'Tre ore.')
    await press('action-new')
    expect(host.confirms).toBe(0)
    await ask('Piante?')
    host.sure = false
    await press('action-list')
    // The first is the one on the screen.
    await press('chat-past-open', 1)
    expect(host.questions.at(-1)).toMatchObject({
      message: 'La risposta in corso si ferma. Questa chat resta fra le tue chat.',
    })
    expect(host.engine.runs.at(-1)?.cancelled).toBe(false)
    host.sure = true
    await press('chat-past-open', 1)
    expect(words('chat-scroll')).toContain('Tre ore.')
    expect(files().chats()).toHaveLength(2)
  })
})

describe('a chat of the past', () => {
  const proposed = async (): Promise<void> => {
    host.looks = looksOf([card()])
    await mount()
    await talk('spegni la luce', 'Confermi?')
    expect(view.getByTestId('chat-change-yes')).toBeTruthy()
  }

  it('a change proposed then takes no answer now', async () => {
    await proposed()
    await again()
    await press('action-list')
    await press('chat-past-open')
    expect(words('chat-change-title')).toContain('Lampada')
    expect(view.queryByTestId('chat-change-yes')).toBeNull()
    expect(view.queryByTestId('chat-change-no')).toBeNull()
    expect(words('chat-change-ending')).toBe('Non può più essere confermata da qui.')
    expect(host.hub.filter(({ call }) => call.startsWith('homeChange'))).toEqual([])
  })

  it('one that was carried out says so', async () => {
    await proposed()
    host.changeSays = { end: 'done', atMs: new Date(2026, 11, 28, 21, 14).getTime(), failed: [] }
    await press('chat-change-yes')
    await again()
    await press('action-list')
    await press('chat-past-open')
    expect(words('chat-change-ending')).toContain('Fatto')
    expect(files().disk.get(files().chats()[0] ?? '')).not.toContain('tok-1')
  })

  it('a picture is not asked for again, and says so', async () => {
    const camera = { deviceId: 7, name: 'Giardino', picture: 'now', takenAt: '21:14', why: null }
    host.looks = looksOf([
      look({ function: 'home_camera', block: { type: 'pictures', cameras: [camera] } }),
    ])
    await mount()
    await talk('il giardino', 'Ecco.')
    await again()
    host.hub = []
    await press('action-list')
    await press('chat-past-open')
    expect(words('chat-past-pictures')).toContain('Questa immagine non si può più mostrare.')
    expect(host.hub.filter(({ call }) => call.startsWith('snapshot'))).toEqual([])
  })
})

describe('the list', () => {
  const two = async (): Promise<void> => {
    await mount()
    await talk('Come preparo il pane?', 'Impasta, poi lascia **lievitare** due ore.')
    await press('action-new')
    await talk('Piante da balcone', 'Felci.')
    await press('action-list')
  }
  const TITLES = ['Piante da balcone', 'Come preparo il pane?']
  const titles = (): (string | null)[] =>
    all('chat-past-open').map((text) => text?.split('Il tuo hub')[0] ?? null)

  it('covers the chat, which is not read under it; Back closes it', async () => {
    await two()
    expect(titles()).toEqual(TITLES)
    expect(view.getByTestId('chat-scroll').closest('[aria-hidden=true]')).not.toBeNull()
    act(() => void host.back?.())
    expect(view.queryByTestId('chat-past')).toBeNull()
    expect(words('chat-scroll')).toContain('Felci.')
  })

  it('finds a word inside the texts and marks it', async () => {
    await two()
    type('chat-past-search', 'LIEVIT')
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(titles()).toEqual(['Come preparo il pane?'])
    expect(words('chat-past-scroll')).toContain('1 chat')
    expect(words('chat-past-passage')).toBe('…poi lascia lievitare due ore.')
    expect(words('chat-past-mark')).toBe('lievit')
    expect(words('chat-past-detail')).toBe('Il tuo hub · oggi')
    type('chat-past-search', 'pasta madre')
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(words('chat-past-scroll')).toContain('Nessuna chat trovata')
  })

  it('renames, and copies the whole text', async () => {
    await two()
    await press('chat-past-more', 1)
    await press('chat-past-rename')
    type('field-name', 'Pane fatto in casa')
    await press('form-save')
    expect(titles()).toEqual(['Piante da balcone', 'Pane fatto in casa'])
    await press('chat-past-more', 1)
    await press('chat-past-copy')
    expect(host.copied).toEqual([
      'Tu: Come preparo il pane?\n\nRisposta: Impasta, poi lascia **lievitare** due ore.',
    ])
  })

  it('deletes one after asking; the one on the screen goes with it', async () => {
    await two()
    host.sure = false
    await press('chat-past-more')
    await press('chat-past-delete')
    expect(host.questions.at(-1)).toMatchObject({
      title: 'Eliminare «Piante da balcone»?',
      destructive: true,
    })
    expect(titles()).toEqual(TITLES)
    host.sure = true
    await press('chat-past-more')
    await press('chat-past-delete')
    expect(titles()).toEqual(['Come preparo il pane?'])
    await press('action-back')
    expect(words('chat-scroll')).toBe('')
    await again()
    expect(files().chats()).toHaveLength(1)
  })

  it('deletes the ones chosen, or all', async () => {
    await two()
    await press('action-choose')
    expect(view.queryByTestId('chat-past-open')).toBeNull()
    await press('action-delete-chosen')
    expect(host.confirms).toBe(0)
    await press('chat-past-pick', 1)
    expect(view.getByTestId('action-delete-chosen').textContent).toBe('Elimina 1 chat')
    await press('action-delete-chosen')
    expect(titles()).toEqual(['Piante da balcone'])
    // It was not the one on the screen.
    await press('action-back')
    expect(words('chat-scroll')).toContain('Felci.')
    await press('action-list')
    await press('action-delete-all')
    expect(words('chat-past-scroll')).toContain('Non hai ancora nessuna chat')
    expect(files().chats()).toEqual([])
  })

  it('all deleted while an answer is written: it goes on, and is of no chat until gone on with', async () => {
    await mount()
    await ask('Pane?')
    await press('action-list')
    await press('action-delete-all')
    host.engine.finish('Tre ore.')
    await lands()
    expect(words('chat-past-scroll')).toContain('Non hai ancora nessuna chat')
    await press('action-back')
    expect(words('chat-scroll')).toContain('Tre ore.')
    expect(view.queryByTestId('chat-notice')).toBeNull()
    expect(files().chats()).toEqual([])
    await talk('E poi?', 'Cuoci.')
    expect(files().chats()).toHaveLength(1)
  })

  it('a deleted chat left with its answer on the way: it is not said that it stays', async () => {
    await mount()
    await ask('Pane?')
    await press('action-list')
    await press('action-delete-all')
    await press('action-new')
    expect(host.questions.at(-1)).toMatchObject({
      message: 'La risposta in corso si ferma e questa chat non viene conservata.',
    })
    expect(files().chats()).toEqual([])
  })

  it('that cannot be read says so, and is read again', async () => {
    files().listFails = true
    await mount()
    await press('action-list')
    expect(words('chat-past-scroll')).toContain('Non è stato possibile leggere le tue chat')
    files().listFails = false
    await press('chat-past-retry')
    expect(words('chat-past-scroll')).toContain('Non hai ancora nessuna chat')
  })

  it('that is read at last has the chat on the screen, which could not be saved until then', async () => {
    files().listFails = true
    await mount()
    await talk('Pane?', 'Tre ore.')
    expect(words('chat-notice')).toContain('Questa chat non è salvata')
    files().listFails = false
    await press('action-list')
    expect(titles()).toEqual(['Pane?'])
    await press('action-back')
    expect(view.queryByTestId('chat-notice')).toBeNull()
  })

  it('chats that cannot be read are counted, and go with all of them', async () => {
    await two()
    files().disk.set('c-x.json', '{')
    await again()
    await press('action-list')
    expect(words('chat-past-unreadable')).toContain('1 chat non si può leggere')
    expect(titles()).toEqual(TITLES)
    await press('action-delete-all')
    expect(host.questions.at(-1)).toMatchObject({
      message: 'Non si possono recuperare. È compresa 1 chat che non si può leggere.',
    })
    expect(files().chats()).toEqual([])
    expect(view.queryByTestId('chat-past-unreadable')).toBeNull()
  })

  it('none but some that cannot be read, on a full phone: it is not empty, and they can be deleted', async () => {
    files().disk.set('c-x.json', '{')
    files().disk.set('c-y.json', '{"v":2}')
    files().filler = MAX_TOTAL
    await mount()
    await press('action-list')
    expect(words('chat-past-scroll')).not.toContain('Non hai ancora nessuna chat')
    expect(words('chat-past-unreadable')).toContain('2 chat non si possono leggere')
    expect(view.queryByTestId('action-choose')).toBeNull()
    expect(view.getByTestId('action-delete-all')).toBeTruthy()
    host.sure = false
    await press('chat-past-full-action')
    expect(files().chats()).toHaveLength(2)
    host.sure = true
    await press('chat-past-full-action')
    expect(files().chats()).toEqual([])
    expect(words('chat-past-scroll')).toContain('Non hai ancora nessuna chat')
  })

  it('a chat that was only not read this time is not called damaged, and is read again', async () => {
    await two()
    files().disk.delete('index.json')
    const { read } = files()
    files().read = async () => ({ ok: false, reason: 'io-error', message: 'no' })
    await again()
    await press('action-list')
    expect(view.queryByTestId('chat-past-unreadable')).toBeNull()
    expect(words('chat-past-unread')).toContain('2 chat non sono state lette')
    await press('chat-past-unread-action')
    expect(host.notices).toEqual(['2 chat non sono state lette'])
    host.sure = false
    await press('action-delete-all')
    expect(host.questions.at(-1)).toMatchObject({
      message: 'Non si possono recuperare. Sono comprese 2 chat che non si possono leggere.',
    })
    expect(files().chats()).toHaveLength(2)
    files().read = read
    await press('chat-past-unread-action')
    expect(titles()).toEqual(TITLES)
    expect(view.queryByTestId('chat-past-unread')).toBeNull()
  })

  it('a chat that is damaged is left out, and the log has no word of any', async () => {
    await two()
    const [first = ''] = files().chats()
    files().disk.set(first, 'Impasta')
    await again()
    await press('action-list')
    expect(titles()).toHaveLength(1)
    expect(files().disk.get(first)).toBe('Impasta')
    expect(host.logged).toHaveLength(1)
    expect(JSON.stringify(host.logged)).not.toMatch(/impasta|pane|felci/i)
  })
})

describe('no room', () => {
  it('nothing is deleted: the chat says it is not saved, the list lets choose what to delete', async () => {
    await mount()
    await talk('Pane?', 'Tre ore.')
    files().filler = MAX_TOTAL - 1000
    await again()
    await talk('Piante?', 'Felci.')
    expect(words('chat-notice')).toContain('Questa chat non è salvata')
    expect(words('chat-scroll')).toContain('Felci.')
    host.sure = false
    await press('action-new')
    expect(host.questions.at(-1)).toMatchObject({ title: 'Lasciare questa chat?' })
    expect(words('chat-scroll')).toContain('Felci.')
    host.sure = true
    await press('action-list')
    expect(words('chat-past-full')).toContain('Lo spazio per le chat è pieno')
    expect(all('chat-past-open')).toHaveLength(1)
    await press('chat-past-full-action')
    expect(all('chat-past-pick')).toHaveLength(1)
  })
})

describe('another person', () => {
  it('finds nothing of the one before: not on the screen, not in the list, not in the files', async () => {
    await mount()
    await talk('Pane?', 'Tre ore.')
    await ask('E poi?')
    await press('action-list')
    const before = files().written.length
    host.person = 'bruno'
    act(bump)
    await lands()
    expect(view.queryByTestId('chat-past')).toBeNull()
    expect(words('chat-scroll')).toBe('')
    expect(files().written).toHaveLength(before)
    expect(host.files('bruno').written).toEqual([])
    await press('action-list')
    expect(all('chat-past-open')).toEqual([])
  })

  it('nobody yet: neither a list nor a word about it', async () => {
    host.person = null
    await mount()
    expect(view.queryByTestId('action-list')).toBeNull()
    expect(words('chat-scroll')).toBe('')
  })
})

it('on a phone the next sheet waits until the first is gone', async () => {
  reactNative.Platform.OS = 'ios'
  let gone = (): void => undefined
  host.settled = new Promise((resolve) => (gone = resolve))
  await mount()
  await talk('Pane?', 'Tre ore.')
  await press('action-list')
  await press('chat-past-more')
  await press('chat-past-rename')
  expect(view.queryByTestId('chat-past-menu')).toBeNull()
  expect(view.queryByTestId('chat-past-name')).toBeNull()
  gone()
  await lands()
  expect(view.getByTestId('chat-past-name')).toBeTruthy()
})
