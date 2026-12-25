/**
 * The look of a group on the instance door (planning#1259 S2.4).
 *
 * Disarm: drop the strip of `image` and the form write replaces the image the cap methods own; drop
 * the derive and a group with a phone member reads without `hasAppMember`; drop the uppercase and a
 * lower-case colour is stored as sent.
 */
import {
  HexColorSchema,
  buildNotificationTargetInstances,
  DOMINEVO_APP_TARGET_KIND,
  HEX_COLOR_PATTERN,
  type IScopedLogger,
  NotificationTargetStore,
  type TargetOwnership,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { groupConfigSchema, groupRecordKinds, groupTargetKind } from '../group-descriptor.js'
import { groupInstancesSpec, validateGroupLook } from '../group-instances.js'
import { withGroupLook } from '../group-look-instances.js'

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}
const NO_ADMIN: TargetOwnership = {
  logger: quiet,
  breakGlassAdmin: async () => null,
}

const IMAGE = {
  artifactId: 'art_' + 'a'.repeat(22),
  original: {
    artifactId: 'art_' + 'b'.repeat(22),
    crop: { x: 0, y: 0, size: 1 },
  },
}

async function world(
  kinds: Readonly<Record<string, string>>,
  mode: 'ok' | 'throws' | 'partial' = 'ok',
  codes: () => Promise<ReadonlySet<string>> = async () => new Set(),
) {
  const records = await makeRecordsAccessForOwner('core-notifier')
  await records.declare(groupRecordKinds)
  const store = NotificationTargetStore.of(records, 'core-notifier', groupRecordKinds, [
    groupTargetKind(),
  ])
  const provider = withGroupLook(
    buildNotificationTargetInstances(
      records,
      groupInstancesSpec({ mintId: () => 'g-1' }),
      NO_ADMIN,
    ),
    {
      readMemberKinds: async () => {
        if (mode === 'throws') throw new Error('read failed')
        return { kinds: new Map(Object.entries(kinds)), complete: mode === 'ok' }
      },
      groupsWithCode: codes,
      logger: quiet,
    },
  )
  return { provider, store }
}

describe('hasMagicCode', () => {
  const twoGroups = async (codes: () => Promise<ReadonlySet<string>>) => {
    const w = await world({}, 'ok', codes)
    for (const id of ['g-a', 'g-b'])
      await w.provider.createInstance({ id, name: id, kind: 'group' })
    return w
  }

  it('says of each group whether it has a code, on get and list', async () => {
    const w = await twoGroups(async () => new Set(['g-a']))
    const listed = await w.provider.listInstances({})
    expect(new Map(listed.map((i) => [i.id, i.formValues['hasMagicCode']]))).toEqual(
      new Map([
        ['g-a', true],
        ['g-b', false],
      ]),
    )
    expect((await w.provider.getInstance({ id: 'g-a' }))?.formValues['hasMagicCode']).toBe(true)
  })

  it('is left out, not false, when it could not be read', async () => {
    const w = await twoGroups(async () => {
      throw new Error('keychain busy')
    })
    const [first] = await w.provider.listInstances({})
    expect(first !== undefined && 'hasMagicCode' in first.formValues).toBe(false)
  })

  it('is never stored, whatever a form sends back', async () => {
    const w = await twoGroups(async () => new Set())
    await w.provider.updateInstance({ id: 'g-a', values: { hasMagicCode: true } })
    expect((await w.store.getById('g-a'))?.config).not.toHaveProperty('hasMagicCode')
    expect((await w.provider.getInstance({ id: 'g-a' }))?.formValues['hasMagicCode']).toBe(false)
  })
})

describe('hasAppMember', () => {
  it('is true with a phone member and false with only external members, on get and list', async () => {
    const withApp = await world({
      'dominevo-app-1': DOMINEVO_APP_TARGET_KIND,
      ntfy: 'ntfy',
    })
    await withApp.provider.createInstance({
      name: 'G',
      kind: 'group',
      values: { members: [{ targetId: 'dominevo-app-1' }] },
    })
    expect((await withApp.provider.getInstance({ id: 'g-1' }))?.formValues['hasAppMember']).toBe(
      true,
    )
    const listed = await withApp.provider.listInstances({})
    expect(listed[0]?.formValues['hasAppMember']).toBe(true)

    const external = await world({ ntfy: 'ntfy' })
    await external.provider.createInstance({
      name: 'G',
      kind: 'group',
      values: { members: [{ targetId: 'ntfy' }] },
    })
    expect((await external.provider.getInstance({ id: 'g-1' }))?.formValues['hasAppMember']).toBe(
      false,
    )
  })

  it('is absent, not false, when the kinds could not be read', async () => {
    const w = await world({}, 'throws')
    await w.provider.createInstance({ name: 'G', kind: 'group' })
    const read = await w.provider.getInstance({ id: 'g-1' })
    expect(read !== null && 'hasAppMember' in read.formValues).toBe(false)
  })

  it('is false in a list for a group with no app member, true beside one that has it', async () => {
    const w = await world({ 'dominevo-app-1': DOMINEVO_APP_TARGET_KIND, ntfy: 'ntfy' })
    await w.provider.createInstance({
      id: 'g-a',
      name: 'A',
      kind: 'group',
      values: { members: [{ targetId: 'ntfy' }] },
    })
    await w.provider.createInstance({
      id: 'g-b',
      name: 'B',
      kind: 'group',
      values: { members: [{ targetId: 'dominevo-app-1' }] },
    })
    const byId = new Map((await w.provider.listInstances({})).map((i) => [i.id, i.formValues]))
    expect(byId.get('g-a')?.['hasAppMember']).toBe(false)
    expect(byId.get('g-b')?.['hasAppMember']).toBe(true)
  })

  it('is omitted in a list when the kinds are unreadable', async () => {
    const w = await world({}, 'throws')
    await w.provider.createInstance({ id: 'g-a', name: 'A', kind: 'group' })
    const listed = await w.provider.listInstances({})
    expect(listed).toHaveLength(1)
    expect('hasAppMember' in (listed[0]?.formValues ?? {})).toBe(false)
  })

  it('stays true when another holder is unreadable, and is omitted when no app member is known', async () => {
    const w = await world({ 'dominevo-app-1': DOMINEVO_APP_TARGET_KIND }, 'partial')
    await w.provider.createInstance({
      id: 'g-a',
      name: 'A',
      kind: 'group',
      values: { members: [{ targetId: 'dominevo-app-1' }] },
    })
    await w.provider.createInstance({
      id: 'g-b',
      name: 'B',
      kind: 'group',
      values: { members: [{ targetId: 'ntfy' }] },
    })
    const byId = new Map((await w.provider.listInstances({})).map((i) => [i.id, i.formValues]))
    expect(byId.get('g-a')?.['hasAppMember']).toBe(true)
    expect('hasAppMember' in (byId.get('g-b') ?? {})).toBe(false)
  })

  it('is never stored: a form that sends it writes nothing', async () => {
    const w = await world({})
    await w.provider.createInstance({
      name: 'G',
      kind: 'group',
      values: { hasAppMember: true },
    })
    expect((await w.store.getById('g-1'))?.config['hasAppMember']).toBeUndefined()
  })
})

describe('the generic save and the look image', () => {
  it('ignores image on create and update, keeping the one the cap methods wrote', async () => {
    const w = await world({})
    await w.provider.createInstance({
      name: 'G',
      kind: 'group',
      values: { image: IMAGE },
    })
    expect((await w.store.getById('g-1'))?.config['image']).toBeUndefined()
    const stored = await w.store.getById('g-1')
    if (stored === null) throw new Error('no group')
    await w.store.upsert({
      ...stored,
      config: { ...stored.config, image: IMAGE },
    })
    await w.provider.updateInstance({
      id: 'g-1',
      values: { image: null, glyph: 'camera' },
    })
    const after = await w.store.getById('g-1')
    expect(after?.config['image']).toEqual(IMAGE)
    expect(after?.config['glyph']).toBe('camera')
  })

  it('keeps the stored image when a form save echoes back a stale one, and changes the other fields', async () => {
    const w = await world({})
    await w.provider.createInstance({ name: 'G', kind: 'group' })
    const stored = await w.store.getById('g-1')
    if (stored === null) throw new Error('no group')
    await w.store.upsert({ ...stored, config: { ...stored.config, image: IMAGE } })
    const staleImage = { ...IMAGE, artifactId: 'art_' + 'z'.repeat(22) }
    await w.provider.updateInstance({
      id: 'g-1',
      name: 'Renamed',
      values: { image: staleImage, color: '#aabbcc', hasAppMember: true },
    })
    const after = await w.store.getById('g-1')
    expect(after?.config['image']).toEqual(IMAGE)
    expect(after?.config['color']).toBe('#AABBCC')
  })

  it('a group whose stored image is the legacy {hash,mime} shape can still be renamed and edited, and reads without it', async () => {
    const w = await world({})
    await w.provider.createInstance({ name: 'G', kind: 'group' })
    const stored = await w.store.getById('g-1')
    if (stored === null) throw new Error('no group')
    const legacy = { hash: '0123456789ab', mime: 'image/png' }
    await w.store.upsert({ ...stored, config: { ...stored.config, image: legacy } })
    expect((await w.provider.getInstance({ id: 'g-1' }))?.formValues['image']).toBeUndefined()
    expect((await w.provider.listInstances({}))[0]?.formValues['image']).toBeUndefined()
    await w.provider.updateInstance({ id: 'g-1', name: 'Renamed', values: { color: '#aabbcc' } })
    await w.provider.updateInstance({ id: 'g-1', values: { glyph: 'camera' } })
    await w.provider.updateInstance({ id: 'g-1', values: { members: [] } })
    const after = await w.store.getById('g-1')
    expect(after?.name).toBe('Renamed')
    expect(after?.config['glyph']).toBe('camera')
  })

  it('stores the colour upper-case on update too', async () => {
    const w = await world({})
    await w.provider.createInstance({ name: 'G', kind: 'group' })
    await w.provider.updateInstance({ id: 'g-1', values: { color: '#aabbcc' } })
    expect((await w.store.getById('g-1'))?.config['color']).toBe('#AABBCC')
  })

  it('stores the colour upper-case', async () => {
    const w = await world({})
    await w.provider.createInstance({
      name: 'G',
      kind: 'group',
      values: { color: '#aabbcc' },
    })
    expect((await w.store.getById('g-1'))?.config['color']).toBe('#AABBCC')
  })
})

describe('the look fields of the group form', () => {
  it('declares color, image and glyph, shown only with an app member', () => {
    const look = groupConfigSchema().sections.find((section) => section.id === 'look')
    const byKey = new Map(look?.fields.map((field) => [field.key, field]))
    expect(byKey.get('color')).toMatchObject({ type: 'color' })
    expect(byKey.get('image')).toMatchObject({
      type: 'image',
      cap: 'notification-groups',
    })
    for (const key of ['glyph', 'color', 'image']) {
      expect(Reflect.get(byKey.get(key) ?? {}, 'showWhen')).toEqual({
        field: 'hasAppMember',
        equals: true,
      })
    }
  })

  it('accepts and refuses the same colours as HexColorSchema, through HEX_COLOR_PATTERN', () => {
    for (const color of ['#aabbcc', '#AABBCC', '#12345', '#12345G', 'red', '#1234567']) {
      const viaSchema = HexColorSchema.safeParse(color).success
      const viaSave = (() => {
        try {
          validateGroupLook({ color })
          return true
        } catch {
          return false
        }
      })()
      expect(viaSave, color).toBe(viaSchema)
      expect(viaSchema, color).toBe(HEX_COLOR_PATTERN.test(color))
    }
  })

  it('refuses a colour that is not #RRGGBB, with the one shared pattern', () => {
    expect(() => validateGroupLook({ color: '#12345' })).toThrow()
    expect(() => validateGroupLook({ color: 'red' })).toThrow()
    expect(() => validateGroupLook({ color: '#12345G' })).toThrow()
    expect(() => validateGroupLook({ color: '#aabbcc' })).not.toThrow()
  })
})
