// @vitest-environment jsdom
/** The pictures of the cameras in an answer: fetched by the person's own session, never a broken one. */
import { AiAssistChatLooksSchema, HomePictureSchema } from '@dominevo/types'
import { act, cleanup, fireEvent, type RenderResult, render } from '@testing-library/react'
import { createElement, type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '../../../i18n/en.json'
import italian from '../../../i18n/it.json'
import { CameraPictures } from '../CameraPictures.js'
import type { CameraPicture } from '../home-looks.js'
import ChatApp from '../index.js'
import { CameraPicturesProvider } from '../use-camera-pictures.js'
import { camera, pictures, said } from './fixtures-home.js'
import { host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const NOW = new Date(2026, 11, 28, 21, 14, 30).getTime()
const LIFE_MS = 120_000
const CAMERA: CameraPicture = {
  deviceId: 7,
  name: 'Giardino',
  picture: 'now',
  takenAt: '21:14',
  why: null,
}

let view: RenderResult
const all = (id: string): readonly (string | null)[] =>
  view.queryAllByTestId(id).map(({ textContent }) => textContent?.replaceAll('\u00a0', ' ') ?? null)
const images = (): readonly (string | null)[] =>
  view.queryAllByTestId('camera-image').map((image) => image.getAttribute('src'))
const settle = (change: () => void): Promise<void> =>
  act(async () => {
    change()
    for (let i = 0; i < 20; i += 1) await Promise.resolve()
  })
const press = (id: string): Promise<void> =>
  settle(() => void fireEvent.click(view.getByTestId(id)))
const links = (): readonly unknown[] =>
  host.hub.filter(({ call }) => call === 'snapshot.getSnapshotLinks').map(({ input }) => input)
const askFor = async (looks: readonly object[]): Promise<void> => {
  fireEvent.change(view.getByTestId('chat-input'), { target: { value: 'Fammi vedere' } })
  await press('chat-send')
  host.looks = said(looks)
  await settle(() => host.engine.finish('Ecco.'))
}
const answered = async (cameras: readonly object[], over: object = {}): Promise<void> => {
  view = render(createElement(ChatApp))
  await askFor([pictures(cameras, over)])
}
const link = (deviceId: number, over: object = {}): object => ({
  deviceId,
  url: `/snapshot/${deviceId}?sig=${host.hub.length}`,
  capturedAt: Date.now() - 1_000,
  ageMs: 1_000,
  expiresAt: Date.now() + LIFE_MS,
  width: 960,
  neverCaptured: false,
  sleeping: false,
  stateReason: null,
  battery: false,
  ...over,
})

beforeEach(() => {
  resetHost()
  host.pictureLink = link
  vi.useFakeTimers({ now: NOW })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the picture of a camera', () => {
  it('is fetched by the app through a signed link of the hub, and named with its time', async () => {
    await answered([camera()])
    expect(links()).toEqual([{ targets: [{ deviceId: 7, width: 960 }] }])
    expect(images()).toHaveLength(1)
    expect(images()[0]).toMatch(/^https:\/\/hub\.example\/snapshot\/7\?sig=/)
    expect(all('chat-camera-name')).toEqual(['Giardino · 21:14'])
    expect(all('chat-camera-why')).toEqual([])
    expect(all('chat-camera-again')).toEqual([])
  })

  it('stands above the words', async () => {
    await answered([camera()])
    const page = (view.container.textContent ?? '').replaceAll('\u00a0', ' ')
    expect(page.indexOf('Giardino · 21:14')).toBeLessThan(page.indexOf('Ecco.'))
  })

  it.each([
    ['asleep', 'sleeping', "È a batteria e sta dormendo: questa è l'ultima immagine."],
    ['offline', 'offline', "Non è raggiungibile: questa è l'ultima immagine."],
    [null, null, "Questa è l'ultima immagine."],
  ])('kept from before, says so with its day: %s', async (why, stateReason, words) => {
    const capturedAt = new Date(2026, 11, 26, 9, 10).getTime()
    host.pictureLink = (id) => link(id, { capturedAt, ageMs: NOW - capturedAt, stateReason })
    await answered([camera({ picture: 'kept', takenAt: '2026-12-26 09:10', why })])
    expect(images()).toHaveLength(1)
    expect(all('chat-camera-name')).toEqual(['Giardino · 26 dic, 09:10'])
    expect(all('chat-camera-why')).toEqual([words])
  })

  it.each([
    ['switched_off', 'GiardinoÈ spenta.'],
    ['asleep', "GiardinoÈ a batteria e sta dormendo: non c'è ancora un'immagine."],
    ['offline', "GiardinoNon è raggiungibile e non c'è un'immagine."],
    ['no_picture', "GiardinoNon c'è ancora un'immagine."],
    ['a-newer-reason', "GiardinoNon c'è ancora un'immagine."],
  ])('there is none, and nothing is asked for: %s', async (why, words) => {
    await answered([camera({ picture: 'none', takenAt: null, why })])
    expect(all('chat-cameras-none-row')).toEqual([words])
    expect(links()).toEqual([])
    expect(images()).toEqual([])
  })

  it('switched off since the answer, it shows none', async () => {
    host.pictureLink = (id) => link(id, { stateReason: 'disabled' })
    await answered([camera()])
    expect(images()).toEqual([])
    expect(all('chat-cameras-none-row')).toEqual(['GiardinoÈ spenta.'])
  })

  it('four of them are asked for one by one: one refused leaves the others', async () => {
    host.pictureLink = (id) => (id === 2 ? null : link(id))
    await answered(
      [1, 2, 3, 4].map((deviceId) => camera({ deviceId, name: `C${deviceId}` })),
      { more: 3 },
    )
    expect(links()).toHaveLength(4)
    expect(images()).toHaveLength(3)
    expect(all('chat-camera-again')).toEqual(['Carica di nuovo'])
    expect(all('chat-camera-name')).toEqual([
      'C1 · 21:14',
      'C2 · 21:14',
      'C3 · 21:14',
      'C4 · 21:14',
    ])
    expect(all('chat-result-more')).toEqual(['Non mostrate: altre 3 telecamere.'])
  })
})

describe('a press on the picture', () => {
  const frame = (): HTMLElement => view.getByTestId('chat-camera')

  it('opens the camera live when the picture is of now', async () => {
    await answered([camera()])
    expect(frame().getAttribute('data-role')).toBe('button')
    expect(frame().getAttribute('aria-label')).toBe('Giardino · 21:14. Apri la telecamera')
    await press('chat-camera')
    expect(host.opened).toEqual([{ deviceId: 7, options: undefined }])
    expect(host.notices).toEqual([])
  })

  it('opens it at the moment a kept picture was taken', async () => {
    const capturedAt = new Date(2026, 11, 26, 9, 10).getTime()
    host.pictureLink = (id) => link(id, { capturedAt, ageMs: NOW - capturedAt })
    await answered([camera({ picture: 'kept', takenAt: '2026-12-26 09:10' })])
    expect(frame().getAttribute('aria-label')).toBe(
      "Giardino · 26 dic, 09:10, Questa è l'ultima immagine. Apri la telecamera a quel momento",
    )
    await press('chat-camera')
    expect(host.opened).toEqual([{ deviceId: 7, options: { atMs: capturedAt } }])
  })

  it.each([
    ['pending', 'La telecamera non si può ancora aprire. Riprova tra un momento.'],
    ['unavailable', 'Questa telecamera non si può aprire.'],
  ] as const)('says in one line that it did not open: %s', async (said, words) => {
    host.opens = said
    await answered([camera()])
    await press('chat-camera')
    expect(host.notices).toEqual([words])
  })

  it('is not there without a picture: only the way to load it again is', async () => {
    host.pictureLink = () => null
    await answered([camera()])
    expect(frame().getAttribute('data-role')).toBeNull()
    await press('chat-camera')
    expect(host.opened).toEqual([])
  })
})

describe('a link that is no longer good', () => {
  it('a picture that does not load is never a broken one: name, time and a way to load it again', async () => {
    await answered([camera()])
    await settle(() => void fireEvent.error(view.getByTestId('camera-image')))
    expect(images()).toEqual([])
    expect(all('chat-camera-name')).toEqual(['Giardino · 21:14'])
    vi.setSystemTime(NOW + 10 * 60_000)
    await press('chat-camera-again')
    expect(links()).toHaveLength(2)
    expect(images()).toHaveLength(1)
    expect(all('chat-camera-name')).toEqual(['Giardino · 21:24'])
  })

  it('drawn while it was good it stays; drawn again past its time it is not asked for by itself', async () => {
    const block = { type: 'pictures' as const, cameras: [CAMERA] }
    const page = (there: boolean): ReactElement =>
      createElement(
        CameraPicturesProvider,
        null,
        there ? createElement(CameraPictures, { block }) : null,
      )
    await settle(() => void (view = render(page(true))))
    vi.setSystemTime(NOW + LIFE_MS + 1_000)
    await settle(() => view.rerender(page(true)))
    expect(images()).toHaveLength(1)
    await settle(() => view.rerender(page(false)))
    await settle(() => view.rerender(page(true)))
    expect(images()).toEqual([])
    expect(all('chat-camera-name')).toEqual(['Giardino · 21:14'])
    expect(all('chat-camera-again')).toEqual(['Carica di nuovo'])
    expect(links()).toHaveLength(1)
    await press('chat-camera-again')
    expect(links()).toHaveLength(2)
    expect(images()).toHaveLength(1)
    expect(all('chat-camera-again')).toEqual([])
  })

  it('without an answer of the hub, the same', async () => {
    host.pictureLink = () => null
    await answered([camera()])
    expect(images()).toEqual([])
    expect(all('chat-camera-name')).toEqual(['Giardino · 21:14'])
    await press('chat-camera-again')
    expect(links()).toHaveLength(2)
    expect(all('chat-camera-again')).toEqual(['Carica di nuovo'])
  })

  it.each([
    [{ url: null }],
    [{ url: 'https://elsewhere.example/a.jpg' }],
    [{ url: '//elsewhere.example/a.jpg' }],
    [{ expiresAt: 'soon' }],
    [{ deviceId: 8 }],
  ])('an answer that is not a link of this hub for this camera draws nothing: %j', async (over) => {
    host.pictureLink = (id) => link(id, over)
    await answered([camera()])
    expect(images()).toEqual([])
    expect(all('chat-camera-again')).toEqual(['Carica di nuovo'])
  })
})

describe('the words', () => {
  it('there is one for every reason of the hub', () => {
    const reasons = HomePictureSchema.shape.why.unwrap().options
    const missing = reasons.flatMap((why) =>
      [`none.${why}`, ...(why === 'asleep' || why === 'offline' ? [`kept.${why}`] : [])].filter(
        (key) => !(`chat.camera.${key}` in en),
      ),
    )
    expect(missing).toEqual([])
  })

  it('the fixtures are what the hub really sends', () => {
    expect(AiAssistChatLooksSchema.safeParse(said([pictures([camera()])])).success).toBe(true)
  })

  it('a camera that cannot be read makes the result unknown, not shorter', async () => {
    await answered([camera(), { name: 'Senza id' }])
    expect(all('chat-result-unknown')).toHaveLength(1)
    expect(links()).toEqual([])
  })
})

describe('what a person agrees to send', () => {
  it.each([
    ['English', en, "when a camera's last picture was taken"],
    ['Italian', italian, "l'ora dell'ultima immagine di una telecamera"],
  ])('says in %s that the time of the last picture is part of it', (_language, texts, said) => {
    expect(texts['chat.home.message']).toContain(said)
    expect(texts['chat.home.given.message']).toContain(said)
  })
})
