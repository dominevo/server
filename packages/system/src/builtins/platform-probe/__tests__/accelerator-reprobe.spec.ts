/**
 * The accelerator re-probe (D919): a Coral pulled out or plugged in while the
 * process runs changes the node's inference device list without a restart.
 * The full probe runs once; `reprobeAccelerators` re-reads only `/sys` and
 * `/dev` and rebuilds the device enumeration from the new Coral answer.
 */
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger, PlatformCapabilities } from '@dominevo/types'

// The scorer reads the host from node:os. Pin a Linux arm64 host: on an x64
// Linux CI runner a node with no accelerator also gets the OpenVINO CPU target
// (planning#996), which would make these Coral-only diffs depend on the runner.
const fakeHost: { arch: 'arm64' | 'x64' } = { arch: 'arm64' }
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, platform: () => 'linux', arch: () => fakeHost.arch }
})

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const execFile = Object.assign(() => undefined, {
    [promisify.custom]: async () => {
      throw new Error('no subprocess in this spec')
    },
  })
  return { ...actual, execFile }
})

import type { ComputeProbeHost } from '../compute-inventory-probe.js'
import type { CoralFs } from '../coral-accelerators.js'
import { PlatformScorer } from '../platform-scorer.js'
import { diffInferenceDevices } from '../accelerator-reprobe.js'

interface LoggedLine {
  readonly msg: string
  readonly meta: unknown
}

function recordingLogger(lines: LoggedLine[]): IScopedLogger {
  const push = (msg: string, opts?: { meta?: unknown }): void => {
    lines.push({ msg, meta: opts?.meta })
  }
  const l: IScopedLogger = {
    debug: push,
    info: push,
    warn: push,
    error: push,
    child: () => l,
    withTags: () => l,
  }
  return l
}

const STICK_NODE = '/dev/bus/usb/002/005'

const STICK_ATTRS: Readonly<Record<string, string>> = {
  idVendor: '18d1',
  idProduct: '9302',
  busnum: '2',
  devnum: '5',
}

/** What {@link usbHost} hands a spec: the fake view and its two switches. */
interface UsbHost {
  readonly fs: CoralFs
  /** Whether the stick is on the bus at all. */
  readonly plug: (on: boolean) => void
  /** Whether its `/dev/bus/usb` node is passed into this view (sysfs lists it either way). */
  readonly map: (on: boolean) => void
}

/** A host whose USB bus is readable, with one Coral stick on it. */
function usbHost(): UsbHost {
  let plugged = true
  let mapped = true
  const fs: CoralFs = {
    listUsbDevices: () => (plugged ? ['usb1', '1-1', '2-2'] : ['usb1', '1-1']),
    readUsbAttr: (device, attr) =>
      device === '2-2' ? (STICK_ATTRS[attr] ?? '') : attr === 'idVendor' ? '8086' : '1',
    listPciDevices: () => [],
    readPciAttr: () => '',
    listApexClass: () => [],
    canOpen: (p) => mapped && p === STICK_NODE,
    // The delegate stays installed after the stick leaves — the 2026-10-23 hub.
    exists: (p) => p.endsWith('libedgetpu.so.1') || (mapped && p === STICK_NODE),
  }
  return { fs, plug: (on) => (plugged = on), map: (on) => (mapped = on) }
}

const edgetpuKeys = (keys: readonly { key: string }[]): string[] =>
  keys.map((d) => d.key).filter((k) => k.startsWith('edgetpu'))

describe('PlatformScorer.reprobeAccelerators', () => {
  it('is null before the first full probe', () => {
    expect(new PlatformScorer(undefined, null, usbHost().fs).reprobeAccelerators()).toBeNull()
  })

  it('on an x64 Linux host, the last accelerator leaving brings in the OpenVINO CPU target', async () => {
    fakeHost.arch = 'x64'
    try {
      const host = usbHost()
      const scorer = new PlatformScorer(recordingLogger([]), null, host.fs)
      await scorer.probe()
      host.plug(false)
      expect(scorer.reprobeAccelerators()?.change).toEqual({
        appeared: ['openvino:cpu'],
        disappeared: ['edgetpu:usb'],
      })
    } finally {
      fakeHost.arch = 'arm64'
    }
  })

  it('a stick pulled out disappears from the device list; plugged back, it reappears', async () => {
    const host = usbHost()
    const lines: LoggedLine[] = []
    const scorer = new PlatformScorer(recordingLogger(lines), null, host.fs)
    const first = await scorer.probe()
    expect(edgetpuKeys(first.devices)).toEqual(['edgetpu:usb'])

    // Nothing moved: no change, no log line on the periodic cadence.
    const quiet = scorer.reprobeAccelerators()
    expect(quiet?.change).toEqual({ appeared: [], disappeared: [] })
    expect(lines.some((l) => l.msg === 'Coral Edge TPU probe changed')).toBe(false)

    host.plug(false)
    const gone = scorer.reprobeAccelerators()
    expect(gone?.change).toEqual({
      appeared: [],
      disappeared: ['edgetpu:usb'],
    })
    expect(gone?.detection).toMatchObject({
      usbBus: 'observed',
      decidedBy: 'none',
    })
    expect(edgetpuKeys(gone!.caps.devices)).toEqual([])
    // The cached capabilities the provider serves follow the re-probe.
    expect(edgetpuKeys((await scorer.probe()).devices)).toEqual([])
    expect((await scorer.probe()).hardware.coral).toBeNull()
    expect(lines.some((l) => l.msg === 'Coral Edge TPU probe changed')).toBe(true)

    host.plug(true)
    const back = scorer.reprobeAccelerators()
    expect(back?.change).toEqual({
      appeared: ['edgetpu:usb'],
      disappeared: [],
    })
    expect(edgetpuKeys((await scorer.probe()).devices)).toEqual(['edgetpu:usb'])
  })
})

describe('PlatformScorer.reprobeAccelerators — a stick whose /dev/bus/usb mapping was removed', () => {
  it('leaves the device list: sysfs alone is not presence, so it is absent, not unusable', async () => {
    const host = usbHost()
    const lines: LoggedLine[] = []
    const scorer = new PlatformScorer(recordingLogger(lines), null, host.fs)
    expect(edgetpuKeys((await scorer.probe()).devices)).toEqual(['edgetpu:usb'])

    host.map(false)
    const unmapped = scorer.reprobeAccelerators()
    expect(unmapped?.change).toEqual({
      appeared: [],
      disappeared: ['edgetpu:usb'],
    })
    expect(unmapped?.detection).toMatchObject({
      usbBus: 'observed',
      decidedBy: 'none',
      inaccessibleUsbNodes: [],
    })
    const changed = lines.filter((l) => l.msg === 'Coral Edge TPU probe changed')
    expect(changed).toHaveLength(1)

    // Unchanged on the next tick: no second line.
    scorer.reprobeAccelerators()
    expect(lines.filter((l) => l.msg === 'Coral Edge TPU probe changed')).toHaveLength(1)

    host.map(true)
    expect(scorer.reprobeAccelerators()?.change).toEqual({
      appeared: ['edgetpu:usb'],
      disappeared: [],
    })
  })
})

describe('PlatformScorer.reprobeAccelerators — the inventory and the coral slot are one answer', () => {
  const tpuUnits = (caps: PlatformCapabilities): number =>
    (caps.inventory?.units ?? []).filter((u) => u.kind === 'tpu' && u.openable).length
  const slotUnits = (caps: PlatformCapabilities): number =>
    (caps.hardware.coral?.units ?? []).reduce((n, u) => n + u.count, 0)

  it('agree after a Coral arrives and after it leaves, reading the host the scorer was given', async () => {
    const host = usbHost()
    host.plug(false)
    const scorer = new PlatformScorer(recordingLogger([]), null, host.fs)
    const first = await scorer.probe()
    expect([tpuUnits(first), slotUnits(first)]).toEqual([0, 0])

    host.plug(true)
    const arrived = scorer.reprobeAccelerators()?.caps
    expect(arrived).toBeDefined()
    expect([tpuUnits(arrived!), slotUnits(arrived!)]).toEqual([1, 1])
    expect(arrived!.inventory?.units.find((u) => u.kind === 'tpu')?.bus).toBe('usb')

    host.plug(false)
    const left = scorer.reprobeAccelerators()?.caps
    expect([tpuUnits(left!), slotUnits(left!)]).toEqual([0, 0])
    expect(left!.hardware.coral).toBeNull()
  })
})

describe('PlatformScorer.reprobeAccelerators — one seam', () => {
  it('re-reads the Coral through the injected compute host, not the constructor coralFs', async () => {
    const stick = usbHost()
    const empty = usbHost()
    empty.plug(false)
    const computeHost: ComputeProbeHost = {
      os: { platform: () => 'linux', arch: () => 'arm64', cpuModel: () => 'Cortex-A76' },
      fs: { list: () => [], read: () => '', exists: () => false, canOpen: () => false },
      coral: stick.fs,
      nvidiaSmi: async () => null,
      windows: async () => ({ gpu: null, nvidia: null, npu: null, source: 'none' }),
    }
    const scorer = new PlatformScorer(recordingLogger([]), null, empty.fs, null, computeHost)
    stick.plug(false)
    expect(edgetpuKeys((await scorer.probe()).devices)).toEqual([])
    stick.plug(true)
    expect(scorer.reprobeAccelerators()?.change.appeared).toEqual(['edgetpu:usb'])
  })
})

describe('diffInferenceDevices', () => {
  const d = (key: string) => ({
    key,
    backend: 'x',
    device: 'x',
    format: 'onnx' as const,
    runtime: 'python' as const,
    score: 1,
    available: true,
  })
  it('names appeared and disappeared keys, sorted', () => {
    expect(
      diffInferenceDevices([d('cpu'), d('edgetpu:usb')], [d('edgetpu:pci'), d('cpu')]),
    ).toEqual({
      appeared: ['edgetpu:pci'],
      disappeared: ['edgetpu:usb'],
    })
  })
})
