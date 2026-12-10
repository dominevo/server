import type { AutomationRecipe } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { automationRolesOf } from '../used-by-automation'

const camera = (id: number) => ({ id, addonId: 'provider-x', stableId: `cam-${id}` })

function recipe(when: AutomationRecipe['when']): AutomationRecipe {
  return { when, actions: [{ kind: 'wait', seconds: 5 }] }
}

describe('which automations use a device', () => {
  it("a camera an audio row listens through is that automation's trigger", () => {
    const heard = recipe({ kind: 'audio', deviceId: 101, labels: ['alarm'] })
    expect(automationRolesOf(heard, camera(101))).toEqual(['trigger'])
    expect(automationRolesOf(heard, camera(102))).toEqual([])
  })

  it('an audio row with no camera yet names no device', () => {
    const unpicked = recipe({ kind: 'audio', labels: ['alarm'] })
    expect(automationRolesOf(unpicked, camera(101))).toEqual([])
  })
})
