import { type DeviceContext, DeviceType } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  lensConfigOf,
  ReolinkLensContainer,
  reolinkLensContainerSchema,
} from '../lens-container.js'
import { type LensMember, reolinkLensGroups } from '../lens-group.js'
import { hubLensPlan } from '../multifocal-topology.js'

interface RuntimeStateLike {
  installCapSchema(capName: string, schema: never): void
}

/**
 * The one type boundary of this spec: `DeviceContext` is a kernel-sized surface and only the
 * pieces `BaseDevice` touches at construction are real here (the same fixture shape
 * `sdk/src/__tests__/base-device.spec.ts` uses).
 */
function containerContext(stableId: string): DeviceContext {
  const persisted = reolinkLensContainerSchema.parse({
    host: '192.0.2.40',
    username: 'admin',
    integrationId: 'hub-1',
    channel: 3,
    lenses: hubLensPlan(3).lenses.map(lensConfigOf),
  })
  let runtimeState: RuntimeStateLike | undefined
  const ctx = {
    id: 900,
    stableId,
    parentDeviceId: null,
    persistedConfig: persisted,
    deviceMeta: {
      id: 900,
      stableId,
      addonId: 'provider-reolink',
      type: DeviceType.Container,
      name: 'Garden',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    eventBus: { emit: vi.fn(), subscribe: vi.fn() },
    persistConfig: vi.fn(),
    bindRuntimeState: (rs: RuntimeStateLike) => {
      runtimeState = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: never }) => {
      if (cap.runtimeState) runtimeState?.installCapSchema(cap.name, cap.runtimeState)
    }),
    fetchDevice: vi.fn(),
  }
  return ctx as unknown as DeviceContext
}

function lens(key: 'wide' | 'tele'): LensMember {
  return {
    key,
    ownsMotion: key === 'wide',
    switchedOff: false,
    markOnline: vi.fn(),
    applyHubSleepState: vi.fn(),
    handleSimpleEvent: vi.fn(),
    sessionReady: vi.fn(),
  }
}

let seq = 0
const group = () => `lens-container-${seq++}`

afterEach(() => vi.clearAllMocks())

describe('the container follows its lenses', () => {
  it('lens sleep puts the container to sleep, and waking undoes it', () => {
    const id = group()
    const container = new ReolinkLensContainer(containerContext(id))
    const wide = lens('wide')
    reolinkLensGroups.attach(id, wide)
    reolinkLensGroups.attach(id, lens('tele'))
    reolinkLensGroups.mirrorSleep(id, wide, true)
    expect(container.sleeping).toBe(true)
    reolinkLensGroups.mirrorSleep(id, wide, false)
    expect(container.sleeping).toBe(false)
  })

  it('lens offline puts the container offline', () => {
    const id = group()
    const container = new ReolinkLensContainer(containerContext(id))
    const wide = lens('wide')
    reolinkLensGroups.attach(id, wide)
    reolinkLensGroups.mirrorOnline(id, wide, false)
    expect(container.online).toBe(false)
    reolinkLensGroups.mirrorOnline(id, wide, true)
    expect(container.online).toBe(true)
  })

  it('keeps following after both lenses detach and reattach (a lens restart)', () => {
    const id = group()
    const container = new ReolinkLensContainer(containerContext(id))
    const wide = lens('wide')
    const tele = lens('tele')
    reolinkLensGroups.attach(id, wide)
    reolinkLensGroups.attach(id, tele)
    reolinkLensGroups.detach(id, wide)
    reolinkLensGroups.detach(id, tele)
    const wideAgain = lens('wide')
    reolinkLensGroups.attach(id, wideAgain)
    reolinkLensGroups.mirrorSleep(id, wideAgain, true)
    reolinkLensGroups.mirrorOnline(id, wideAgain, false)
    expect(container.sleeping).toBe(true)
    expect(container.online).toBe(false)
  })

  it('behind a hub the container publishes no connection of its own', () => {
    const id = group()
    new ReolinkLensContainer(containerContext(id))
    expect(reolinkLensGroups.connectionOf(id)).toBeNull()
  })
})
