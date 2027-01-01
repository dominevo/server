/** The parts of an energy system, as the page and the app both draw them. */
import type { EnergySystemStatus } from '@dominevo/types'
import { ENERGY_STILL_BELOW_W, energyFlowsOf } from '@dominevo/ui-library'
import { describe, expect, it } from 'vitest'
import { ENERGY_STATUS } from '../../__fixtures__/readings'
import { energyNodes, STILL_BELOW_W } from '../energy-nodes'

describe('the parts of an energy system', () => {
  it('calls a part still below the power the energy card does', () => {
    expect(STILL_BELOW_W).toBe(ENERGY_STILL_BELOW_W)
  })

  it('reads the storage with the sign the energy card gives it', () => {
    const charging: EnergySystemStatus = {
      ...ENERGY_STATUS,
      storage: ENERGY_STATUS.storage && { ...ENERGY_STATUS.storage, stateOfChargePct: null },
    }
    const storage = energyNodes(charging).find(({ id }) => id === 'storage')
    expect(energyFlowsOf(charging).batteryW).toBe(-2200)
    expect(storage).toMatchObject({ flow: 'charging', value: { unit: 'W', amount: 2200 } })
  })

  it('leaves out a part the system does not have, and keeps one it does not know', () => {
    const nodes = energyNodes({
      ...ENERGY_STATUS,
      solar: null,
      house: { powerW: null, energyKwh: null, todayKwh: null },
    })
    expect(nodes.map(({ id }) => id)).toEqual(['grid', 'house', 'storage'])
    expect(nodes.find(({ id }) => id === 'house')?.value).toBeNull()
  })
})
