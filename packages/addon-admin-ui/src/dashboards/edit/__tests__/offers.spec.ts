import { CoreWidgetIdSchema } from '@dominevo/types/client'
import { expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import italian from '../../../i18n/it.json'
import { CORE_OFFERS, coreOfferOf, needsDevice, needsStyle, offersFor, sizeOf } from '../offers'

it('offers every core widget, and to who is not an admin only what the hub gives them', () => {
  const ids = CORE_OFFERS.map(({ id }) => id)
  expect([...ids].sort()).toEqual([...CoreWidgetIdSchema.options].sort())
  const forAll = offersFor(false).map(({ id }) => id)
  expect(ids.filter((id) => !forAll.includes(id))).toEqual([
    // Offered to nobody: they are added as a device.
    'sensor-chart',
    'battery',
    'scene-button',
    'media-player',
    'device-card',
    'auto-list',
    'computed-value',
    // What only an administrator may read.
    'system',
  ])
  expect(offersFor(true).map(({ id }) => id)).toContain('system')
})

it.each([
  true,
  false,
])('has one entry for a device, which asks how it looks (admin: %s)', (isAdmin) => {
  const offered = offersFor(isAdmin)
  expect(offered.filter(needsStyle).map(({ id }) => id)).toEqual(['device-tile'])
  expect(offered.filter(needsDevice).map(({ id }) => id)).toEqual([
    'device-tile',
    'camera',
    'energy',
    'camera-events',
  ])
})

it.each([
  'sensor-chart',
  'battery',
  'scene-button',
  'media-player',
  'device-card',
])('still knows %s, for the settings of the ones on pages already', (id) => {
  const offer = coreOfferOf(id)
  expect(offer).toMatchObject({ id, placedOnly: true })
  expect(offer && sizeOf(offer)).toBeDefined()
})

/**
 * The Add panel reads a title and a description per offer by its id. An offer without them was listed
 * under its raw keys (`dashboards.edit.offer.attention.title`): the tile itself had its words.
 */
it.each([
  ['en', en],
  ['it', italian],
] as const)('has a title and a description for everything the Add panel lists, in %s', (_language, catalogue) => {
  const words: Readonly<
    Record<string, { readonly title?: string; readonly description?: string }>
  > = catalogue.dashboards.edit.offer
  for (const { id } of offersFor(true)) {
    expect(words[id]?.title, `${id}: title`).toMatch(/\S/)
    expect(words[id]?.description, `${id}: description`).toMatch(/\S/)
  }
})
