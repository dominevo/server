/**
 * The house meter and the heat pump meter used to share the name "Consumption",
 * so a 1.1 kW heat-pump reading was read as the house. The ids stay; the
 * labels do not. The device is created with the English name; the Italian name
 * is kept beside it in `ENPAL_CONSUMPTION_NAMES` (no catalog reads it yet).
 */
import { describe, expect, it } from 'vitest'
import { ENPAL_CONSUMPTION_NAMES, findSpec } from '../enpal-catalog.js'

describe('the two consumption meters', () => {
  it('names the house and the heat pump apart, in English and Italian', () => {
    expect(findSpec('house')?.id).toBe('house')
    expect(findSpec('heatpump')?.id).toBe('heatpump')
    expect(findSpec('house')?.name).toBe(ENPAL_CONSUMPTION_NAMES.house.en)
    expect(findSpec('heatpump')?.name).toBe(ENPAL_CONSUMPTION_NAMES.heatpump.en)
    expect(ENPAL_CONSUMPTION_NAMES.house).toEqual({
      en: 'House consumption',
      it: 'Consumo casa',
    })
    expect(ENPAL_CONSUMPTION_NAMES.heatpump).toEqual({
      en: 'Heat pump consumption',
      it: 'Consumo pompa di calore',
    })
  })
})
