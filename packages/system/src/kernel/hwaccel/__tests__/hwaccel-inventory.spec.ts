/**
 * D1137 P4 — the decode backend choice over simulated hosts. Nothing here
 * touches the real host: os, filesystem, nvidia-smi and WMI are injected into
 * the ONE compute probe, and `createKernelHwAccel` answers from its inventory.
 * A spec that went through `probePlatform` would answer for the developer's
 * own machine instead of the fixture.
 */
import { describe, expect, it } from 'vitest'
import type { IScopedLogger, LogExtras, NvidiaProbe } from '@dominevo/types'
import {
  probeComputeInventory,
  type ComputeProbeHost,
} from '../../../builtins/platform-probe/compute-inventory-probe.js'
import { probeWindowsHardware } from '../../../builtins/platform-probe/windows-hardware.js'
import type { WindowsHardware } from '../../../builtins/platform-probe/windows-hardware.js'
import { createDecodeInventoryCache, createKernelHwAccel } from '../hwaccel-resolver.js'
import { hwaccelOfInventory } from '../hwaccel-table.js'
import type { VaapiInitStatus } from '../vaapi-init-probe.js'

type NodeState = 'open' | 'locked'

interface HostFixture {
  readonly platform: 'darwin' | 'linux' | 'win32'
  readonly arch: 'arm64' | 'x64'
  readonly cpu: string
  readonly nodes?: Readonly<Record<string, NodeState>>
  readonly sysfs?: Readonly<Record<string, string>>
  readonly smi?: NvidiaProbe | null
  readonly powershell?: string
}

const NO_WINDOWS: WindowsHardware = {
  gpu: null,
  nvidia: null,
  npu: null,
  source: 'none',
}

function childrenOf(dir: string, paths: readonly string[]): readonly string[] {
  const prefix = dir.endsWith('/') ? dir : `${dir}/`
  const names = new Set<string>()
  for (const p of paths) {
    if (!p.startsWith(prefix)) continue
    const head = p.slice(prefix.length).split('/')[0]
    if (head !== undefined && head !== '') names.add(head)
  }
  return [...names]
}

function hostOf(fx: HostFixture): ComputeProbeHost {
  const nodes = fx.nodes ?? {}
  const sysfs = fx.sysfs ?? {}
  return {
    os: {
      platform: () => fx.platform,
      arch: () => fx.arch,
      cpuModel: () => fx.cpu,
    },
    fs: {
      list: (dir) => childrenOf(dir, Object.keys(nodes)),
      read: (path) => sysfs[path] ?? '',
      exists: (path) => nodes[path] !== undefined,
      canOpen: (path) => nodes[path] === 'open',
    },
    coral: {
      listUsbDevices: () => [],
      readUsbAttr: () => '',
      listPciDevices: () => [],
      readPciAttr: () => '',
      listApexClass: () => [],
      canOpen: () => false,
      exists: () => false,
    },
    delegateHost: {
      platform: fx.platform,
      dataDir: '/nowhere',
      override: undefined,
    },
    nvidiaSmi: async () => fx.smi ?? null,
    windows: async () =>
      fx.powershell === undefined
        ? NO_WINDOWS
        : probeWindowsHardware(async () => fx.powershell ?? ''),
  }
}

const VA_OK: VaapiInitStatus = {
  state: 'ok',
  summary: 'vaapi: ok',
  vaApiVersion: '1.22',
  driverPath: null,
  driverNeedsVaApi: null,
}

interface LoggedLine {
  readonly level: 'error' | 'warn' | 'info' | 'debug'
  readonly message: string
  readonly extras: LogExtras | undefined
}

function recordingLogger(lines: LoggedLine[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: (message, extras) => lines.push({ level: 'debug', message, extras }),
    info: (message, extras) => lines.push({ level: 'info', message, extras }),
    warn: (message, extras) => lines.push({ level: 'warn', message, extras }),
    error: (message, extras) => lines.push({ level: 'error', message, extras }),
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

interface Resolved {
  readonly preferred: readonly string[]
  readonly vaProbes: number
  readonly lines: readonly LoggedLine[]
}

async function resolveOn(fx: HostFixture): Promise<Resolved> {
  const lines: LoggedLine[] = []
  let vaProbes = 0
  const hw = createKernelHwAccel({
    inventoryCache: createDecodeInventoryCache(),
    logger: recordingLogger(lines),
    probeInventory: () => probeComputeInventory(hostOf(fx)),
    probeVaapi: async () => {
      vaProbes += 1
      return VA_OK
    },
    reportOnce: { reported: false },
  })
  const res = await hw.resolve(null)
  return { preferred: res.preferred, vaProbes, lines }
}

const RENDER = (vendor: string): Pick<HostFixture, 'nodes' | 'sysfs'> => ({
  nodes: { '/dev/dri/renderD128': 'open' },
  sysfs: { '/sys/class/drm/renderD128/device/vendor': vendor },
})

describe('decode backends are answered from the compute inventory (D1137 P4)', () => {
  it('Intel iGPU through /dev/dri (UHD 630): qsv then vaapi, libva probed', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) Core(TM) i7-9700',
      ...RENDER('0x8086'),
    })
    expect(r.preferred).toEqual(['qsv', 'vaapi'])
    expect(r.vaProbes).toBe(1)
  })

  it('AMD Mesa VAAPI: vaapi only', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'AMD Ryzen 7 7840HS',
      ...RENDER('0x1002'),
    })
    expect(r.preferred).toEqual(['vaapi'])
    expect(r.vaProbes).toBe(1)
  })

  it('Apple Silicon: videotoolbox', async () => {
    const r = await resolveOn({
      platform: 'darwin',
      arch: 'arm64',
      cpu: 'Apple M2 Pro',
    })
    expect(r.preferred).toEqual(['videotoolbox'])
    expect(r.vaProbes).toBe(0)
  })

  it('Intel Mac (no GPU unit in the inventory): videotoolbox is the platform decoder', async () => {
    const r = await resolveOn({
      platform: 'darwin',
      arch: 'x64',
      cpu: 'Intel(R) Core(TM) i9',
    })
    expect(r.preferred).toEqual(['videotoolbox'])
  })

  it('NVIDIA with an openable /dev/nvidia0: cuda, nvdec', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) Xeon(R)',
      nodes: { '/dev/nvidia0': 'open', '/dev/nvidiactl': 'open' },
      smi: { name: 'RTX 3060', memoryMB: 12288 },
    })
    expect(r.preferred).toEqual(['cuda', 'nvdec'])
  })

  it('NVIDIA node that exists but does not open: software, and the refusal is logged', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) Xeon(R)',
      nodes: { '/dev/nvidia0': 'locked' },
    })
    expect(r.preferred).toEqual([])
    const warn = r.lines.find((l) => l.level === 'warn')
    expect(warn?.message).toContain('hardware decode')
    expect(JSON.stringify(warn?.extras)).toContain('/dev/nvidia0')
  })

  it('WSL2 (/dev/dxg + nvidia-smi, no /dev/nvidiaN): the NVIDIA unit offers cuda, nvdec', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'AMD Ryzen 9',
      nodes: { '/dev/dxg': 'open' },
      smi: { name: 'RTX 4070', memoryMB: 12288 },
    })
    expect(r.preferred).toEqual(['cuda', 'nvdec'])
  })

  it('CPU-only container, sysfs lists a GPU but /dev/dri was never passed: software, no libva probe', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Intel(R) N100',
      sysfs: { '/sys/class/drm/renderD128/device/vendor': '0x8086' },
    })
    expect(r.preferred).toEqual([])
    expect(r.vaProbes).toBe(0)
  })

  it('a render node whose vendor the inventory does not know creates no unit: software', async () => {
    const r = await resolveOn({
      platform: 'linux',
      arch: 'x64',
      cpu: 'Some CPU',
      ...RENDER('0x1af4'),
    })
    expect(r.preferred).toEqual([])
    expect(r.vaProbes).toBe(0)
  })

  it('Windows with an Intel iGPU and an NVIDIA card: still d3d11va, dxva2 only (the consumers take the first ranked backend and do not fall through)', async () => {
    const r = await resolveOn({
      platform: 'win32',
      arch: 'x64',
      cpu: 'Intel(R) Core(TM) i7',
      smi: { name: 'RTX 2060', memoryMB: 6144 },
      powershell: JSON.stringify({
        gpu: [
          {
            Name: 'Intel(R) UHD Graphics 630',
            PNPDeviceID: 'PCI\\VEN_8086&DEV_3E92',
          },
        ],
        npu: [],
      }),
    })
    expect(r.preferred).toEqual(['d3d11va', 'dxva2'])
  })

  it('Windows with no vendor GPU: the platform decoders only', async () => {
    const r = await resolveOn({
      platform: 'win32',
      arch: 'x64',
      cpu: 'Intel(R) Core(TM) i5',
    })
    expect(r.preferred).toEqual(['d3d11va', 'dxva2'])
  })

  it('libva init failure still withholds vaapi and qsv but keeps cuda on a mixed host', async () => {
    const failed: VaapiInitStatus = {
      state: 'init-failed',
      summary: 'vaapi: init-failed (driver iHD needs VA-API >= 1.22, libva has 1.20)',
      vaApiVersion: '1.20',
      driverPath: null,
      driverNeedsVaApi: '1.22',
    }
    const hw = createKernelHwAccel({
      inventoryCache: createDecodeInventoryCache(),
      probeInventory: () =>
        probeComputeInventory(
          hostOf({
            platform: 'linux',
            arch: 'x64',
            cpu: 'Intel(R) Core(TM) i7',
            nodes: { '/dev/dri/renderD128': 'open', '/dev/nvidia0': 'open' },
            sysfs: { '/sys/class/drm/renderD128/device/vendor': '0x8086' },
          }),
        ),
      probeVaapi: async () => failed,
      reportOnce: { reported: false },
    })
    expect((await hw.resolve(null)).preferred).toEqual(['cuda', 'nvdec'])
  })

  it('an inventory that cannot be read answers software, logs it, and asks again next time', async () => {
    const lines: LoggedLine[] = []
    let calls = 0
    const hw = createKernelHwAccel({
      inventoryCache: createDecodeInventoryCache(),
      logger: recordingLogger(lines),
      probeInventory: async () => {
        calls += 1
        if (calls === 1) throw new Error('boom')
        return probeComputeInventory(hostOf({ platform: 'darwin', arch: 'arm64', cpu: 'Apple M1' }))
      },
      reportOnce: { reported: false },
    })
    expect((await hw.resolve(null)).preferred).toEqual([])
    expect(lines.some((l) => l.level === 'warn' && l.message.includes('boom'))).toBe(true)
    expect((await hw.resolve(null)).preferred).toEqual(['videotoolbox'])
  })

  it('an explicit override never reads the inventory', async () => {
    let calls = 0
    const hw = createKernelHwAccel({
      inventoryCache: createDecodeInventoryCache(),
      probeInventory: async () => {
        calls += 1
        throw new Error('must not be asked')
      },
    })
    expect((await hw.resolve('vaapi')).preferred).toEqual(['vaapi'])
    expect((await hw.resolve('none')).preferred).toEqual([])
    expect(calls).toBe(0)
  })
})

describe('hwaccelOfInventory', () => {
  it('a GPU unit that is present but not openable offers no backend', () => {
    const res = hwaccelOfInventory({
      platform: 'linux',
      arch: 'x64',
      units: [
        {
          id: 'gpu:renderD128',
          kind: 'gpu',
          vendor: 'intel',
          devicePath: '/dev/dri/renderD128',
          openable: false,
          evidence: 'present, refused',
        },
      ],
    })
    expect(res.preferred).toEqual([])
  })
})
