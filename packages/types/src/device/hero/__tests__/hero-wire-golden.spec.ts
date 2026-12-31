/**
 * The hero wire is unchanged by the move of its texts to the vocab catalog (D1112).
 *
 * What this spec is: a golden record. `hero-wire-golden.json` holds 74 devices
 * (every contribution file, one case per capability, the hand-moved texts
 * and a few multi-cap devices) together with the wire model and the row model
 * the hero pipeline produced BEFORE the move, when each text was an inline
 * `{ en, it }` pair. They were picked from a seeded 30800-case sweep of the old
 * pipeline; the same sweep over the new pipeline matched it byte for byte.
 *
 * Here the draft pipeline runs again on the same input, every Phrase is
 * resolved through the REAL catalog loader (`frameworkCatalogLookup`, the
 * shipped `vocab/{en,it}.json`, nothing pre-seeded), and the result must equal
 * the record: same texts, same Italian, same keys, same shape. A catalog entry
 * that is missing, renamed or stale reads as English and fails here.
 *
 * The record was refreshed once for planning#1417: every device type has its own tile
 * kind, so the look of a hero that names a tile state follows that kind's table (the
 * cases pair random types with random caps, which is why many tones moved).
 *
 * And once for planning#1524: a hero that reads a thermostat or a water heater now
 * carries `thermal` (the measured and the target temperature as numbers). The refresh
 * added that one member to 15 cases after proving everything else equal. A second refresh
 * (the review of the same change) took it away from the 9 cases whose random type is neither
 * (a siren or a fan that binds `climate-control` carries none) and dropped the stale band of
 * 2 water heaters outside a range mode, again after proving every other member and every row
 * equal.
 *
 * And once for planning#1422: a water heater and a heat pump name their own tile state, so 15 cases
 * that bind `water-heater` or `heat-pump-status` changed in `state` (the compressor status now
 * decides whether a pump runs), `look`, `background` and `tileState` only, and one sensor carries
 * the reading of its own kind instead of a media player's. Every other member was proved equal.
 * The review of the same change moved 3 more cases, one member each: a pump at rest no longer has
 * a "HEATING" caption (2), and a pump that runs for no known circuit no longer names `heat` as its
 * tile activity (1).
 *
 * And once more for planning#1422: a power meter that reports a power factor carries it in its detail (7 cases,
 * that one entry each, everything else proved equal).
 *
 * And once more for planning#1422: a siren has its own icon and is red while it sounds (its look and background), and a
 * decimal number in an Italian text has a comma. Only those values were changed, one by one.
 *
 * And once for planning#1639: the model and the row carry `lit`, the tile's own verdict. The refresh
 * added that one member to every case after proving everything else equal.
 *
 * And once more for planning#1422: a louvre follows its reading, not a declared feature, as on the web card. 5 cases
 * gained or lost a louvre, everything else proved equal.
 *
 * And once more for planning#1422: a fountain's volume is in litres, as its capability says. The input of 2 cases
 * was written in millilitres and is now in litres; no expected value changed.
 *
 * And once for planning#1705: `1` is a change at an unknown time and has no age. The input of 3 cases
 * had it as a random stamp and now has `2`; no expected value changed.
 *
 * And once for planning#1696: the contact role has its own door icons. One case pairs a heat pump
 * with that role; its model and row icon changed, nothing else.
 */
import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { buildHeroModel, type HeroModelInput } from '../build-hero-model.js'
import type { HeroModel } from '../hero-model.js'
import { type HeroLookups, resolveHeroModel, resolveHeroRow } from '../hero-resolve.js'
import { projectDeviceRow } from '../hero-row.js'

interface GoldenCase {
  readonly label: string
  readonly file: string
  readonly input: HeroModelInput
  readonly expected: { readonly model: unknown; readonly row: unknown }
}

const lookups: HeroLookups = (locale) => frameworkCatalogLookup(locale)
const cases: readonly GoldenCase[] = JSON.parse(
  fs.readFileSync(new URL('./hero-wire-golden.json', import.meta.url), 'utf8'),
)

/** Drops `undefined` members the way the JSON record does. */
function plain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value))
}

function texts(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) value.forEach((v) => texts(v, into))
  else if (typeof value === 'object' && value !== null) {
    const o = Object.entries(value)
    if (
      o.length === 2 &&
      o.every(([k, v]) => (k === 'en' || k === 'it') && typeof v === 'string')
    ) {
      into.add(JSON.stringify(value))
    } else o.forEach(([, v]) => texts(v, into))
  }
}

/** What a client matches a tile or a detail by, and a battery's volts, are newer than the record. */
function withoutPartIds(model: HeroModel): HeroModel {
  const bare = <T extends { readonly id?: string }>({ id: _id, ...rest }: T): Omit<T, 'id'> => rest
  const { left, right } = model.sideTiles
  return {
    ...model,
    sideTiles: { left: left.map(bare), right: right.map(bare) },
    badges: model.badges.map(({ volts: _volts, ...badge }) => badge),
    consumption:
      model.consumption === null || model.consumption.detail === undefined
        ? model.consumption
        : { ...model.consumption, detail: model.consumption.detail.map(bare) },
  }
}

describe('hero wire golden record', () => {
  it('holds at least 40 cases and covers every contribution file', () => {
    expect(cases.length).toBeGreaterThanOrEqual(40)
    const files = new Set(cases.map((c) => c.file))
    for (const f of [
      'hero-contributions.ts',
      'hero-contributions-access.ts',
      'hero-contributions-actuators.ts',
      'hero-contributions-climate.ts',
      'hero-contributions-devices.ts',
      'hero-contributions-groups.ts',
      'hero-contributions-heat-pump.ts',
      'hero-contributions-sensors.ts',
    ]) {
      expect(files.has(f)).toBe(true)
    }
  })

  it('the record carries Italian that differs from English (it would fail on an English fallback)', () => {
    const pairs = new Set<string>()
    cases.forEach((c) => texts(c.expected, pairs))
    const translated = [...pairs].filter((p) => {
      const o: { en: string; it: string } = JSON.parse(p)
      return o.en !== o.it
    })
    expect(translated.length).toBeGreaterThan(100)
  })

  it.each(cases.map((c) => [c.label, c] as const))('%s', (_label, c) => {
    // The record is of the parts every hub sends; the page parts are newer and have their own spec.
    const { page: _page, ...built } = buildHeroModel(c.input)
    const draft = { ...built, gated: built.gated.filter((id) => !id.startsWith('page.')) }
    expect(plain(withoutPartIds(resolveHeroModel(draft, lookups)))).toEqual(c.expected.model)
    expect(plain(resolveHeroRow(projectDeviceRow(draft), lookups))).toEqual(c.expected.row)
  })
})
