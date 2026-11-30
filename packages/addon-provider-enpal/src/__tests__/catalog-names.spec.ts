/**
 * The house meter and the heat pump meter used to share the name "Consumption",
 * so a 1.1 kW heat-pump reading was read as the house. The ids stay; the
 * labels do not. The device is created with the English name; the Italian name
 * is the addon catalog's entry under the key of `ENPAL_CONSUMPTION_NAMES`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ENPAL_CONSUMPTION_NAMES, findSpec } from '../enpal-catalog.js'

describe('the two consumption meters', () => {
  it('names the house and the heat pump apart, in English and Italian', () => {
    expect(findSpec('house')?.id).toBe('house')
    expect(findSpec('heatpump')?.id).toBe('heatpump')
    expect(findSpec('house')?.name).toBe(ENPAL_CONSUMPTION_NAMES.house.en)
    expect(findSpec('heatpump')?.name).toBe(ENPAL_CONSUMPTION_NAMES.heatpump.en)
    const italian: Readonly<Record<string, string>> = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../i18n/it.json', import.meta.url)), 'utf8'),
    )
    const nameKey = (key: string): string => key.slice('provider-enpal:'.length)
    expect(ENPAL_CONSUMPTION_NAMES.house.en).toBe('House consumption')
    expect(italian[nameKey(ENPAL_CONSUMPTION_NAMES.house.key)]).toBe('Consumo casa')
    expect(ENPAL_CONSUMPTION_NAMES.heatpump.en).toBe('Heat pump consumption')
    expect(italian[nameKey(ENPAL_CONSUMPTION_NAMES.heatpump.key)]).toBe('Consumo pompa di calore')
  })
})
