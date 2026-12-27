import { PERSONAL_DEVICE_POSITION_PERMISSIONS } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import it_ from '../../../i18n/it.json'
import { positionAccessSections } from '../devices/position-access-section.js'

const english: Readonly<Record<string, string>> = en
const italian: Readonly<Record<string, string>> = it_

function infoFields(sections: ReturnType<typeof positionAccessSections>) {
  return sections.flatMap((s) => s.fields).flatMap((f) => (f.type === 'info' ? [f] : []))
}

describe('positionAccessSections', () => {
  it('says "not known yet" for a phone that never told, never "off"', () => {
    const [field] = infoFields(positionAccessSections('phone', null))
    expect(field?.contentKey).toBe('server:personalDevicesAddon.positionAccess.unknown')
    expect(field?.content).not.toMatch(/^Off/)
  })

  it('shows nothing for a kind that reports no position and never told', () => {
    expect(positionAccessSections('watch', null)).toEqual([])
    expect(
      positionAccessSections('e-reader', { background: true, permission: 'always' }),
    ).toHaveLength(1)
  })

  it('says why the background position is off, one text per permission', () => {
    const texts = PERSONAL_DEVICE_POSITION_PERMISSIONS.map(
      (permission) =>
        infoFields(positionAccessSections('phone', { background: false, permission }))[0]?.content,
    )
    expect(new Set(texts).size).toBe(PERSONAL_DEVICE_POSITION_PERMISSIONS.length)
    expect(texts.every((t) => t?.startsWith('Off'))).toBe(true)
  })

  it('says the person does not send it when the phone allows it, and keeps the reason of a phone that does not', () => {
    const keyOf = (permission: 'always' | 'when-in-use' | 'denied', sent?: boolean) =>
      infoFields(positionAccessSections('phone', { background: false, permission, sent }))[0]
        ?.contentKey
    const notSent = 'server:personalDevicesAddon.positionAccess.notSent'
    expect(keyOf('when-in-use', false)).toBe(notSent)
    expect(keyOf('always', false)).toBe(notSent)
    expect(keyOf('denied', false)).toBe('server:personalDevicesAddon.positionAccess.denied')
    expect(keyOf('when-in-use', true)).toBe('server:personalDevicesAddon.positionAccess.whenInUse')
    expect(keyOf('when-in-use')).toBe('server:personalDevicesAddon.positionAccess.whenInUse')
  })

  it('adds the approximate-position line only when the phone said it is not precise', () => {
    const on = { background: true, permission: 'always' } as const
    expect(infoFields(positionAccessSections('phone', on))).toHaveLength(1)
    expect(infoFields(positionAccessSections('phone', { ...on, precise: true }))).toHaveLength(1)
    expect(infoFields(positionAccessSections('phone', { ...on, precise: false }))).toHaveLength(2)
  })

  it('has every text in both catalogs, the English one as shown', () => {
    const sections = [
      ...positionAccessSections('phone', null),
      ...positionAccessSections('phone', {
        background: true,
        permission: 'always',
        precise: false,
      }),
      ...PERSONAL_DEVICE_POSITION_PERMISSIONS.flatMap((permission) =>
        positionAccessSections('phone', { background: false, permission }),
      ),
      ...positionAccessSections('phone', { background: false, permission: 'always', sent: false }),
    ]
    const pairs = [
      ...sections.map((s) => [s.titleKey, s.title]),
      ...infoFields(sections).flatMap((f) => [
        [f.labelKey, f.label],
        [f.contentKey, f.content],
      ]),
    ]
    for (const [key, text] of pairs) {
      const bare = String(key).replace(/^server:/, '')
      expect(english[bare]).toBe(text)
      expect(italian[bare]).toBeTruthy()
    }
  })
})
