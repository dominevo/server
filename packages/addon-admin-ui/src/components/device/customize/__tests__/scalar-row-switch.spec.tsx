/**
 * Two readings of one capability share one stored feature (D951). The switch
 * of one row writes only that row's paths: its neighbour stays on, and a
 * feature stored whole-off that holds both stays off for the neighbour when
 * one row is switched on (planning#1485).
 */
import {
  type Composition,
  type CompositionFieldsFeature,
  type CompositionSourceRef,
  CompositionSchema,
  CAP_CUSTOMIZE_CATALOG,
  compileScalarOverride,
  type CustomizeCatalogTarget,
  type DeviceInfo,
  DeviceType,
} from '@dominevo/types'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CustomizationHandle } from '../use-customization'
import { featureOf, withScalarTarget } from '../customization-save'

vi.mock('../assignments/use-source-candidates', () => ({
  useCandidateDevices: () => ({ kind: 'known', value: [] }),
}))
vi.mock('../use-confirm-remove', () => ({ useConfirmRemove: () => async () => true }))
vi.mock('@dominevo/ui-library', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDeviceLabel: () => 'label',
}))

import { useState } from 'react'
import { useScalarRow } from '../scalar/use-scalar-row'

const HOST: CompositionSourceRef = { addonId: 'provider-x', stableId: 'plug-1' }
const DEVICE: DeviceInfo = {
  id: 501,
  name: 'host',
  addonId: HOST.addonId,
  stableId: HOST.stableId,
  type: DeviceType.Sensor,
  location: null,
  role: null,
  disabled: false,
  parentDeviceId: null,
  online: true,
  features: [],
  isCamera: false,
  config: {},
}

function target(id: string): CustomizeCatalogTarget {
  const found = CAP_CUSTOMIZE_CATALOG['power-meter']?.targets.find((t) => t.id === id)
  if (found === undefined) throw new Error(`no target ${id}`)
  return found
}

function compiled(targetId: string, stableId: string): CompositionFieldsFeature {
  const out = compileScalarOverride({
    draft: {
      kind: 'scalar',
      cap: 'power-meter',
      targetId,
      source: { addonId: 'provider-x', stableId, cap: 'power-meter', fieldPath: targetId },
      transform: { kind: 'identity' },
    },
    device: HOST,
    apply: 'add',
    sourceValueKind: 'number',
    changedAtField: null,
    sourceUnit: targetId === 'power' ? 'W' : 'kWh',
  })
  if (!out.ok) throw new Error(out.reason)
  return out.value
}

function both(extra: Partial<CompositionFieldsFeature> = {}): Composition {
  const base = withScalarTarget(
    withScalarTarget(null, HOST, compiled('power', 'p'), 'power-meter', 'power'),
    HOST,
    compiled('energy', 'e'),
    'power-meter',
    'energy',
  )
  return CompositionSchema.parse({
    ...base,
    features: base.features.map((f) => (f.kind === 'fields' ? { ...f, ...extra } : f)),
  })
}

function rowOf(composition: Composition, id: string) {
  const saved: (Composition | null)[] = []
  const handle: CustomizationHandle = {
    target: HOST,
    state: { kind: 'none', draft: composition },
    saving: false,
    save: async (next) => {
      saved.push(next)
      return { kind: 'saved' }
    },
  }
  const { result } = renderHook(() => useScalarRow(DEVICE, handle, 'power-meter', target(id)))
  return { result, saved }
}

describe('the activation switch of one scalar row', () => {
  it('switching one row off leaves its neighbour on', async () => {
    const { result, saved } = rowOf(both(), 'power')
    expect(result.current.enabled).toBe(true)
    await act(async () => {
      await result.current.setEnabled(false)
    })
    const stored = featureOf(saved[0] ?? null, 'power-meter')
    const energy = rowOf(saved[0] ?? both(), 'energy').result.current
    const power = rowOf(saved[0] ?? both(), 'power').result.current
    expect(stored?.enabled).not.toBe(false)
    expect(energy.enabled).toBe(true)
    expect(power.enabled).toBe(false)
  })

  it('a feature stored whole-off: switching one row on leaves the other off', async () => {
    const { result, saved } = rowOf(both({ enabled: false }), 'power')
    expect(result.current.enabled).toBe(false)
    await act(async () => {
      await result.current.setEnabled(true)
    })
    const after = saved[0] ?? both()
    expect(rowOf(after, 'power').result.current.enabled).toBe(true)
    expect(rowOf(after, 'energy').result.current.enabled).toBe(false)
  })

  it('two rows switched one after the other: both changes are kept', async () => {
    // A handle whose state really moves with each save, as the query refetch does.
    const { result } = renderHook(() => {
      const [composition, setComposition] = useState<Composition>(both())
      const handle: CustomizationHandle = {
        target: HOST,
        state: { kind: 'none', draft: composition },
        saving: false,
        save: async (next) => {
          if (next !== null) setComposition(next)
          return { kind: 'saved' }
        },
      }
      return {
        power: useScalarRow(DEVICE, handle, 'power-meter', target('power')),
        energy: useScalarRow(DEVICE, handle, 'power-meter', target('energy')),
      }
    })
    await act(async () => {
      await result.current.power.setEnabled(false)
    })
    expect(result.current.power.enabled).toBe(false)
    expect(result.current.energy.enabled).toBe(true)
    await act(async () => {
      await result.current.energy.setEnabled(false)
    })
    expect(result.current.power.enabled).toBe(false)
    expect(result.current.energy.enabled).toBe(false)
    await act(async () => {
      await result.current.power.setEnabled(true)
    })
    expect(result.current.power.enabled).toBe(true)
    expect(result.current.energy.enabled).toBe(false)
  })
})
