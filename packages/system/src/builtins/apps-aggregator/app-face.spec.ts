import { type AppDeclaration, FACE_DEFAULT_COLOR, NotificationFaceSchema } from '@dominevo/types'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { type AppFaceDeps, AppFaces, appFaceId } from './app-face.js'
import { renderAppFaceImage } from './app-face-image.js'

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#d02020"/></svg>',
)

const IMAGE = `art_${'a'.repeat(22)}`

const app = (over: Partial<AppDeclaration> = {}): AppDeclaration => ({
  id: 'planner',
  label: { key: 'app-planner:label', fallback: 'Planner' },
  icon: { kind: 'image', asset: 'icon.svg' },
  entry: { kind: 'native', route: '/planner' },
  reach: { kind: 'hub' },
  adminOnly: false,
  nav: [],
  takesSharedSearch: false,
  settings: null,
  ...over,
})

function facesWith(over: Partial<AppFaceDeps> = {}) {
  const warn = vi.fn()
  const keep = vi.fn<AppFaceDeps['keep']>(async () => ({ artifactId: IMAGE }))
  const logger: AppFaceDeps['logger'] = {
    debug: vi.fn(),
    info: vi.fn(),
    warn,
    error: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  const faces = new AppFaces({
    logger,
    appsOf: async () => [app()],
    colorOf: async () => '#336699',
    lookup: (language) => (namespace, key) =>
      language === 'it' && namespace === 'app-planner' && key === 'label' ? 'Agenda' : undefined,
    readAsset: async () => SVG,
    render: renderAppFaceImage,
    keep,
    ...over,
  })
  return { faces, keep, warn }
}

describe('the face of an app on a notification', () => {
  it('is what the addon declares: its name, its icon as a kept picture, its colour', async () => {
    const { faces } = facesWith()
    const face = await faces.faceOf({ addonId: 'one' })
    expect(face).toEqual({
      id: appFaceId('planner'),
      name: 'Planner',
      image: { artifactId: IMAGE },
      color: '#336699',
    })
    expect(NotificationFaceSchema.safeParse(face).success).toBe(true)
  })

  it('says the name in the language asked for', async () => {
    const { faces } = facesWith()
    expect((await faces.faceOf({ addonId: 'one', language: 'it' }))?.name).toBe('Agenda')
  })

  it('turns an SVG into a picture the phone takes', async () => {
    const { faces, keep } = facesWith()
    await faces.faceOf({ addonId: 'one' })
    const png = keep.mock.calls[0]?.[1]
    if (png === undefined) throw new Error('nothing was kept')
    const { format, width, height } = await sharp(png).metadata()
    expect({ format, width, height }).toEqual({ format: 'png', width: 256, height: 256 })
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) =>
      [...data.subarray((y * info.width + x) * info.channels)].slice(0, 3)
    expect(at(128, 128)).toEqual([0xd0, 0x20, 0x20])
    expect(at(2, 2)).toEqual([0xff, 0xff, 0xff])
  })

  it('keeps one picture for a burst and for later, and another when the icon changed', async () => {
    let icon = SVG
    const { faces, keep } = facesWith({ readAsset: async () => icon })
    await Promise.all([1, 2, 3].map(() => faces.faceOf({ addonId: 'one' })))
    await faces.faceOf({ addonId: 'one' })
    expect(keep).toHaveBeenCalledTimes(1)
    icon = Buffer.from(SVG.toString().replace('#d02020', '#20d020'))
    await faces.faceOf({ addonId: 'one' })
    expect(keep).toHaveBeenCalledTimes(2)
  })

  it('is the app it opens when it declares several, else the first the shell shows', async () => {
    const { faces } = facesWith({
      appsOf: async () => [
        app({ id: 'late', order: 9, label: { key: 'x', fallback: 'Late' } }),
        app({ id: 'early', order: 1, label: { key: 'y', fallback: 'Early' } }),
      ],
    })
    expect((await faces.faceOf({ addonId: 'one' }))?.name).toBe('Early')
    expect((await faces.faceOf({ addonId: 'one', appId: 'late' }))?.name).toBe('Late')
  })

  it('wears its glyph when it has no picture, and a colour when the manifest names none', async () => {
    const { faces, keep } = facesWith({
      appsOf: async () => [app({ icon: { kind: 'glyph', name: 'bell' } })],
      colorOf: async () => undefined,
    })
    expect(await faces.faceOf({ addonId: 'one' })).toMatchObject({
      glyph: 'bell',
      color: FACE_DEFAULT_COLOR,
    })
    expect(keep).not.toHaveBeenCalled()
  })

  it.each([
    ['the file is not there', { readAsset: async () => null }],
    ['it cannot be drawn', { readAsset: async () => Buffer.from('not a picture') }],
    [
      'the store refuses it',
      {
        keep: async () => {
          throw new Error('full')
        },
      },
    ],
  ])('still names the app when %s, and says why there is no picture', async (_why, over) => {
    const { faces, warn } = facesWith(over)
    const face = await faces.faceOf({ addonId: 'one' })
    expect(face?.name).toBe('Planner')
    expect(face).not.toHaveProperty('image')
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('is null for an addon that declares no app', async () => {
    const { faces } = facesWith({ appsOf: async () => [] })
    expect(await faces.faceOf({ addonId: 'one' })).toBeNull()
  })

  it('files under a UUID, the same after every restart', () => {
    expect(appFaceId('planner')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(appFaceId('planner')).toBe(appFaceId('planner'))
    expect(appFaceId('planner')).not.toBe(appFaceId('other'))
  })
})
