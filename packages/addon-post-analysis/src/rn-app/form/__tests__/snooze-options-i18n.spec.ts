/**
 * Every i18n key `snooze-options` can produce resolves in BOTH plugin catalogues.
 *
 * The editor calls `t('v2.nc.snooze.remaining.<key>')` with a key built by
 * `snoozeMinuteLabel` / `remainingLabel`. The plugin ships its own catalogue (the host's does not
 * reach it), so a key missing there prints raw on the phone — and a translator that falls back to
 * the key itself makes that look like a working string to every other check.
 */
import { describe, expect, it } from 'vitest'
import type { NcSnooze } from '../../nc-model.js'
import { EN, IT } from '../../i18n/index.js'
import { createTranslate } from '../../i18n/translate.js'
import {
  NC_SNOOZE_BUTTON_CHOICES,
  remainingLabel,
  snoozeMinuteLabel,
  type SnoozeRemainingLabel,
} from '../snooze-options.js'
import { NC_DEFAULT_SNOOZE_MINUTES } from '../nc-wire.js'

const PREFIX = 'v2.nc.snooze.remaining'

/** A window that ends `minutes` from `now`. */
function windowEnding(minutes: number, now: number): Pick<NcSnooze, 'expiresAt'> {
  return { expiresAt: now + minutes * 60_000 }
}

/** Every label either builder can return, across the whole vocabulary of durations. */
function producedLabels(): readonly SnoozeRemainingLabel[] {
  const now = 1_700_000_000_000
  const minutes = [...NC_SNOOZE_BUTTON_CHOICES, ...NC_DEFAULT_SNOOZE_MINUTES]
  const chips = minutes.map((m) => snoozeMinuteLabel(m))
  // 0 → ended, <60 → minutes, whole hours → hours, otherwise hours + minutes.
  const countdowns = [0, 4, 60, 95, 120].map((m) => remainingLabel(windowEnding(m, now), now))
  return [...chips, ...countdowns]
}

describe('the snooze labels resolve in the plugin catalogues', () => {
  const labels = producedLabels()

  it('produces the four keys the editor can show', () => {
    expect([...new Set(labels.map((l) => l.key))].toSorted()).toEqual([
      'ended',
      'hours',
      'hoursMinutes',
      'minutes',
    ])
  })

  for (const catalog of [EN, IT]) {
    it(`${catalog.locale}: every produced key has its own string, with its params filled`, () => {
      for (const label of labels) {
        const key = `${PREFIX}.${label.key}`
        const text = catalog.strings[key]
        expect(text, `${catalog.locale} lacks ${key}`).toBeDefined()
        const translate = createTranslate(catalog, catalog)
        const out = translate(key, label.params)
        expect(out, key).not.toBe(key)
        expect(out, `${key} left a slot open`).not.toMatch(/\{\{/)
        // Each param the builder passes is used by the string, or it would read the same for every value.
        for (const value of Object.values(label.params)) expect(out, key).toContain(String(value))
      }
    })
  }
})
