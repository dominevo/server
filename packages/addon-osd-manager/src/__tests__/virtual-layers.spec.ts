/**
 * Virtual OSD layers (planning#983): per-camera lines the hub renders with no
 * character limit and serves to viewers. They are never written to the camera.
 */
import type {
  DeviceTemplateRender,
  IScopedLogger,
  OsdStatus,
  OsdVirtualLayer,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_BINDINGS, type BindingsHandle, type OsdDeviceBindings } from '../bindings-store.js'
import type { BoundIndexHandle } from '../bound-index.js'
import { OsdManager } from '../osd-manager.js'
import type { VirtualLayersHandle } from '../virtual-layers-store.js'

const CAMERA = 101
const SENSOR = 7
const FIRMWARE_LIMIT = 12
const LONG_TEXT = 'Garage 21.5 C, humidity 48 percent, door closed since this morning'

const STATUS: OsdStatus = {
  overlays: [
    {
      id: 'text-1',
      kind: 'text',
      enabled: true,
      text: '',
      availablePositions: [],
      maxCharacters: FIRMWARE_LIMIT,
    },
  ],
}

function silentLogger(): IScopedLogger {
  const noop = (): void => undefined
  const self: IScopedLogger = {
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    child: () => self,
    withTags: () => self,
  }
  return self
}

function layer(id: string, text: string, extra: Partial<OsdVirtualLayer> = {}): OsdVirtualLayer {
  return { id, enabled: true, source: { kind: 'static', text }, position: 'top-left', ...extra }
}

interface Harness {
  readonly manager: OsdManager
  readonly writes: string[]
  readonly emitted: number[]
  readonly layers: Map<number, OsdVirtualLayer[]>
  readonly firmware: Map<number, OsdDeviceBindings>
  readonly snapshot: Map<number, Record<string, unknown>>
  /** Per template text: what the hub renderer answers. */
  answer: (text: string) => DeviceTemplateRender
  /** While set, a template batch waits on it (a pass held mid-flight). */
  gate: Promise<void> | null
  failLayerRead: boolean
  failTemplatesRead: boolean
  /** Devices every template reads, as the hub's checker reports them. */
  readsDevices: number[]
  /** Overlay status served to the manager (`null` = the camera has no osd cap). */
  status: OsdStatus | null
}

function makeHarness(options: { index?: number[] | null } = {}): Harness {
  const writes: string[] = []
  const emitted: number[] = []
  const layers = new Map<number, OsdVirtualLayer[]>()
  const firmware = new Map<number, OsdDeviceBindings>()
  const snapshot = new Map<number, Record<string, unknown>>()
  const bindings = (deviceId: number): BindingsHandle => ({
    get: async () => firmware.get(deviceId) ?? EMPTY_BINDINGS,
    set: async (next) => {
      firmware.set(deviceId, next)
    },
    update: async (fn) => {
      firmware.set(deviceId, fn(firmware.get(deviceId) ?? EMPTY_BINDINGS))
    },
  })
  const virtualLayers = (deviceId: number): VirtualLayersHandle => ({
    get: async () => {
      if (harness.failLayerRead) throw new Error('store down')
      return layers.get(deviceId) ?? []
    },
    set: async (next) => {
      layers.set(deviceId, [...next])
    },
    update: async (fn) => {
      layers.set(deviceId, [...fn(layers.get(deviceId) ?? [])])
    },
  })
  let index: number[] | null = options.index === undefined ? [CAMERA] : options.index
  const boundIndex: BoundIndexHandle = {
    get: async () => index,
    set: async (value) => {
      index = value === null ? null : [...value]
    },
  }
  const harness: Harness = {
    manager: undefined as never,
    writes,
    emitted,
    layers,
    firmware,
    snapshot,
    answer: (text) => ({ ok: true, text, trace: [] }),
    gate: null,
    failLayerRead: false,
    failTemplatesRead: false,
    readsDevices: [],
    status: STATUS,
  }
  const manager = new OsdManager({
    logger: silentLogger(),
    readOsdStatus: async () => harness.status,
    writeOverlay: async (_deviceId, _overlayId, patch) => {
      if (patch.text !== undefined) writes.push(patch.text)
    },
    readDeviceSnapshot: async (deviceId) => snapshot.get(deviceId) ?? {},
    listCameras: async () => [{ id: CAMERA, name: 'Gate' }],
    readLatestRecognitions: async () => ({}),
    renderTemplates: async (input) => {
      if (harness.gate !== null) await harness.gate
      return input.templates.map((text) => harness.answer(text))
    },
    checkTemplates: async (input) =>
      input.templates.map(() => ({
        ok: true,
        readsClock: false,
        aliases: harness.readsDevices.map((deviceId) => ({ alias: `d${deviceId}`, deviceId })),
      })),
    bindings,
    virtualLayers,
    emitVirtualOsdChanged: (deviceId) => {
      emitted.push(deviceId)
    },
    boundIndex,
    templates: {
      get: async () => {
        if (harness.failTemplatesRead) throw new Error('template store down')
        return []
      },
      set: async () => undefined,
    },
    now: () => Date.now(),
  })
  return Object.assign(harness, { manager })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 6, 9, 5, 20))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('virtual OSD layers', () => {
  it('virtual layer renders past the firmware limit untruncated', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', LONG_TEXT) })
    const out = await h.manager.getVirtualOsd({ deviceId: CAMERA })

    expect(LONG_TEXT.length).toBeGreaterThan(FIRMWARE_LIMIT)
    expect(out.lines).toEqual([{ id: 'a', text: LONG_TEXT, position: 'top-left' }])
  })

  it('virtual layer never writes the camera', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', LONG_TEXT) })
    await h.manager.renderDevice({ deviceId: CAMERA })

    expect(h.writes).toEqual([])
  })

  it('closed gate removes the line', async () => {
    const h = makeHarness()
    const gated = layer('a', 'Door open', {
      conditions: { deviceState: { deviceId: SENSOR, states: ['open'] } },
    })
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: gated })

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([])
  })

  it('camera with only virtual layers is rendered on tick', async () => {
    const h = makeHarness({ index: null })
    h.layers.set(CAMERA, [layer('a', 'Hello')])
    await h.manager.start(60_000)
    await h.manager.settleReconcile()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(h.manager.boundDeviceIds).toEqual([CAMERA])
    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([
      { id: 'a', text: 'Hello', position: 'top-left' },
    ])
    h.manager.stop()
  })

  it('getVirtualOsd returns the rendered lines', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.setVirtualLayer({
      deviceId: CAMERA,
      layer: layer('b', 'Two', { position: 'bottom-right' }),
    })
    const out = await h.manager.getVirtualOsd({ deviceId: CAMERA })

    expect(out.lines).toEqual([
      { id: 'a', text: 'One', position: 'top-left' },
      { id: 'b', text: 'Two', position: 'bottom-right' },
    ])
  })

  it('a throwing template drops only its own line', async () => {
    const h = makeHarness()
    h.answer = (text) =>
      text === 'broken'
        ? { ok: false, refusal: { reason: 'timeout', message: 'too slow' }, trace: [] }
        : { ok: true, text, trace: [] }
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('bad', 'broken') })
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('good', 'fine') })
    await h.manager.renderDevice({ deviceId: CAMERA })

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([
      { id: 'good', text: 'fine', position: 'top-left' },
    ])
  })

  it('a template that renders empty is absent', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', '   ') })

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([])
  })

  it('a removed layer is gone at the next read, and its camera is unbound', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.removeVirtualLayer({ deviceId: CAMERA, id: 'a' })

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([])
    expect(h.manager.boundDeviceIds).toEqual([])
  })

  it('a disabled layer shows no line', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.setVirtualLayer({
      deviceId: CAMERA,
      layer: layer('a', 'One', { enabled: false }),
    })

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([])
  })

  it('announces a change once, not on every identical pass', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.renderDevice({ deviceId: CAMERA })
    await h.manager.renderDevice({ deviceId: CAMERA })
    expect(h.emitted).toEqual([CAMERA])

    await h.manager.removeVirtualLayer({ deviceId: CAMERA, id: 'a' })
    expect(h.emitted).toEqual([CAMERA, CAMERA])
  })

  it('getDeviceOsd lists the layers, even on a camera with no firmware overlay', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    const view = await h.manager.getDeviceOsd({ deviceId: CAMERA })

    expect(view.virtualLayers.map((l) => l.id)).toEqual(['a'])
  })

  it('copyDeviceConfiguration carries the virtual layers', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.copyDeviceConfiguration({ sourceDeviceId: CAMERA, targetDeviceId: 202 })

    expect(h.layers.get(202)?.map((l) => l.id)).toEqual(['a'])
    expect(h.manager.boundDeviceIds).toContain(202)
  })
  it('a read during a pass returns the previous lines', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    let release: () => void = () => undefined
    h.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const pass = h.manager.renderDevice({ deviceId: CAMERA })
    await vi.advanceTimersByTimeAsync(0)

    const during = await h.manager.getVirtualOsd({ deviceId: CAMERA })
    release()
    await pass

    expect(during.lines).toEqual([{ id: 'a', text: 'One', position: 'top-left' }])
  })

  it('a failed pass keeps the previous lines', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    const announced = h.emitted.length
    h.failTemplatesRead = true

    await expect(h.manager.renderDevice({ deviceId: CAMERA })).rejects.toThrow()

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([
      { id: 'a', text: 'One', position: 'top-left' },
    ])
    expect(h.emitted.length).toBe(announced)
  })

  it('a failed layer read keeps lines and watchers', async () => {
    const h = makeHarness()
    h.readsDevices = [SENSOR]
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    const announced = h.emitted.length
    h.failLayerRead = true
    await h.manager.renderDevice({ deviceId: CAMERA })
    h.failLayerRead = false

    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines).toEqual([
      { id: 'a', text: 'One', position: 'top-left' },
    ])
    expect(h.emitted.length).toBe(announced)
    // The watcher survived: a state change still re-renders the virtual slot.
    h.answer = (text) => ({ ok: true, text: `${text}!`, trace: [] })
    await vi.advanceTimersByTimeAsync(10_000)
    h.manager.onDeviceStateChanged(SENSOR)
    await vi.advanceTimersByTimeAsync(0)
    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines[0]?.text).toBe('One!')
  })

  it('a state change on a virtual slot wakes it at once, then throttles', async () => {
    const h = makeHarness()
    h.readsDevices = [SENSOR]
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await vi.advanceTimersByTimeAsync(10_000)
    h.answer = (text) => ({ ok: true, text: `${text}1`, trace: [] })
    h.manager.onDeviceStateChanged(SENSOR)
    await vi.advanceTimersByTimeAsync(0)
    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines[0]?.text).toBe('One1')

    h.answer = (text) => ({ ok: true, text: `${text}2`, trace: [] })
    h.manager.onDeviceStateChanged(SENSOR)
    await vi.advanceTimersByTimeAsync(0)
    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines[0]?.text).toBe('One1')
    await vi.advanceTimersByTimeAsync(3_000)
    expect((await h.manager.getVirtualOsd({ deviceId: CAMERA })).lines[0]?.text).toBe('One2')
  })

  it('clearing the last firmware binding keeps the camera bound while layers remain', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.setSlotBinding({
      deviceId: CAMERA,
      slotId: 'text-1',
      binding: { enabled: true, source: { kind: 'static', text: 'Hi' } },
    })
    await h.manager.clearSlotBinding({ deviceId: CAMERA, slotId: 'text-1' })

    expect(h.manager.boundDeviceIds).toEqual([CAMERA])
  })

  it('copy onto a camera with no osd cap carries the layers only and counts what it copied', async () => {
    const h = makeHarness()
    await h.manager.setVirtualLayer({ deviceId: CAMERA, layer: layer('a', 'One') })
    await h.manager.setSlotBinding({
      deviceId: CAMERA,
      slotId: 'text-1',
      binding: { enabled: true, source: { kind: 'static', text: 'Hi' } },
    })
    h.status = null
    const out = await h.manager.copyDeviceConfiguration({
      sourceDeviceId: CAMERA,
      targetDeviceId: 202,
    })

    expect(out.copied).toBe(1)
    expect(h.layers.get(202)?.map((l) => l.id)).toEqual(['a'])
    expect(h.firmware.get(202) ?? {}).toEqual({})
  })

  it('copy refuses a firmware-only source when the target has no slots', async () => {
    const h = makeHarness()
    await h.manager.setSlotBinding({
      deviceId: CAMERA,
      slotId: 'text-1',
      binding: { enabled: true, source: { kind: 'static', text: 'Hi' } },
    })
    h.status = null
    await expect(
      h.manager.copyDeviceConfiguration({ sourceDeviceId: CAMERA, targetDeviceId: 202 }),
    ).rejects.toThrow()
  })

  it('copy from a source with no layers keeps the target layers', async () => {
    const h = makeHarness()
    await h.manager.setSlotBinding({
      deviceId: CAMERA,
      slotId: 'text-1',
      binding: { enabled: true, source: { kind: 'static', text: 'Hi' } },
    })
    await h.manager.setVirtualLayer({ deviceId: 202, layer: layer('keep', 'Mine') })
    await h.manager.copyDeviceConfiguration({ sourceDeviceId: CAMERA, targetDeviceId: 202 })

    expect(h.layers.get(202)?.map((l) => l.id)).toEqual(['keep'])
    expect(h.manager.boundDeviceIds).toContain(202)
  })
})
