/**
 * Hardware video decode acceleration, answered from the node's compute
 * inventory (D1137, `hwaccel-table.ts`) — only units that open count.
 *
 * Returns an ordered preference list of backend names for the current
 * host. Consumers pick the first one their decoder library supports;
 * if every pick fails, they fall back to software.
 *
 * Backend names are stable identifiers used both:
 *   - as a `-hwaccel <name>` flag to the `ffmpeg` CLI
 *   - as a `FFHWDeviceType` constant name to `HardwareDeviceContext.create()`
 *     in the node-av native bindings.
 *
 * The two layers accept the same string set (`videotoolbox`, `cuda`,
 * `vaapi`, `qsv`, `d3d11va`, `dxva2`, `amf`, `vdpau`, `drm`) so a
 * single resolver drives both without a mapping layer.
 *
 * `probePlatform` / `PlatformSignals` below are NOT the decode path any more:
 * they remain only for the inference default (`inference-resolver`,
 * `local-python-runtimes`) until those read the inventory too.
 */

import * as fs from 'node:fs'
import * as os from 'node:os'
import { errMsg } from '@dominevo/types/addon'
import type {
  ComputeInventory,
  CoralInfo,
  HwAccelBackend,
  HwAccelResolution,
  IKernelHwAccel,
  IScopedLogger,
} from '@dominevo/types'
import {
  probeComputeInventory,
  type ComputeProbeResult,
} from '../../builtins/platform-probe/compute-inventory-probe.js'
import { nodeComputeHost } from '../../builtins/platform-probe/compute-node-host.js'
import {
  classifyCoralAccelerator,
  nodeCoralFs,
} from '../../builtins/platform-probe/coral-accelerators.js'
import { hwaccelOfInventory, isRenderNodeUnit, LIBVA_BACKENDS } from './hwaccel-table.js'
import { probeVaapiInit, type VaapiInitStatus } from './vaapi-init-probe.js'

export interface PlatformSignals {
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly hasNvidiaGpu: boolean
  readonly hasAmdGpu: boolean
  readonly hasIntelGpu: boolean
  readonly hasRenderNode: boolean
  /** Intel NPU (Meteor Lake / Core Ultra "AI Boost") — exposed as /dev/accel/accel0. */
  readonly hasIntelNpu: boolean
  /**
   * Coral Edge TPU hardware (USB and/or PCIe), whole — usable units and the
   * present-but-unusable ones with their reason. `null` ⇒ no Coral found. The
   * SAME classifier as the platform-probe builtin, so the two never disagree.
   */
  readonly coral: CoralInfo | null
}

/**
 * Filesystem seam for the Linux accelerator probe. Hardware PRESENCE is an
 * OPENABLE device node in this process's view — `/sys` is the HOST's view and
 * lists a GPU a container was never given, so a vendor id alone never counts.
 */
export interface GpuProbeFs {
  /** Entry names of a directory; `[]` when it cannot be read. */
  list(dir: string): readonly string[]
  /** A trimmed text attribute (a sysfs `vendor` file); `''` when unreadable. */
  read(path: string): string
  /** Whether the node exists in this view AND opens read/write. */
  canOpen(path: string): boolean
}

const RENDER_NODE_NAME = /^renderD\d+$/
const ACCEL_NODE_NAME = /^accel\d+$/
const NVIDIA_NODE_NAME = /^nvidia\d+$/

/**
 * Classify the Linux GPU / NPU signals from the device nodes this process can
 * OPEN: `/dev/dri/renderD*` (vendor read from the matching sysfs entry),
 * `/dev/nvidia<N>`, `/dev/accel/accel*`. PURE over the injected fs.
 */
export function classifyLinuxGpuSignals(
  fsx: GpuProbeFs,
): Pick<
  PlatformSignals,
  'hasNvidiaGpu' | 'hasAmdGpu' | 'hasIntelGpu' | 'hasRenderNode' | 'hasIntelNpu'
> {
  const signals = {
    // Any openable /dev/nvidia<N>: a host that passed only the second card
    // (`/dev/nvidia1`) has an NVIDIA GPU too.
    hasNvidiaGpu: fsx
      .list('/dev')
      .some((n) => NVIDIA_NODE_NAME.test(n) && fsx.canOpen(`/dev/${n}`)),
    hasAmdGpu: false,
    hasIntelGpu: false,
    hasRenderNode: false,
    hasIntelNpu: fsx
      .list('/dev/accel')
      .some((n) => ACCEL_NODE_NAME.test(n) && fsx.canOpen(`/dev/accel/${n}`)),
  }
  for (const name of fsx.list('/dev/dri')) {
    if (!RENDER_NODE_NAME.test(name) || !fsx.canOpen(`/dev/dri/${name}`)) continue
    signals.hasRenderNode = true
    // PCI vendor ids — 0x10de NVIDIA, 0x1002 AMD, 0x8086 Intel
    const vendor = fsx.read(`/sys/class/drm/${name}/device/vendor`).toLowerCase()
    if (vendor === '0x10de') signals.hasNvidiaGpu = true
    else if (vendor === '0x1002') signals.hasAmdGpu = true
    else if (vendor === '0x8086') signals.hasIntelGpu = true
  }
  return signals
}

const nodeGpuProbeFs: GpuProbeFs = {
  list: (dir) => {
    try {
      return fs.readdirSync(dir)
    } catch {
      return []
    }
  },
  read: (path) => {
    try {
      return fs.readFileSync(path, 'utf8').trim()
    } catch {
      return ''
    }
  },
  canOpen: (path) => {
    try {
      fs.accessSync(path, fs.constants.R_OK | fs.constants.W_OK)
      return true
    } catch {
      return false
    }
  },
}

function probeLinuxGpus(): Pick<
  PlatformSignals,
  'hasNvidiaGpu' | 'hasAmdGpu' | 'hasIntelGpu' | 'hasRenderNode' | 'hasIntelNpu' | 'coral'
> {
  return {
    ...classifyLinuxGpuSignals(nodeGpuProbeFs),
    coral: classifyCoralAccelerator(nodeCoralFs),
  }
}

export function probePlatform(): PlatformSignals {
  const platform = os.platform()
  const arch = os.arch()
  if (platform === 'linux') {
    return { platform, arch, ...probeLinuxGpus() }
  }
  return {
    platform,
    arch,
    hasNvidiaGpu: false,
    hasAmdGpu: false,
    hasIntelGpu: false,
    hasRenderNode: false,
    hasIntelNpu: false,
    // A Coral USB Edge TPU is reachable on non-Linux hosts too (macOS dev): no
    // `/sys` there, so the classifier answers from the installed delegate alone.
    coral: classifyCoralAccelerator(nodeCoralFs),
  }
}

/** How long one inventory answer serves resolves; a card hot-plugged is seen within this. */
export const INVENTORY_TTL_MS = 10_000

/**
 * What resolvers share: the held inventory answer (one in-flight or settled
 * promise per TTL window) and the refusals already reported. Process-wide by
 * default — every addon context builds its own resolver, and each must not
 * re-run nvidia-smi / WMI or repeat the refusal line.
 */
export interface DecodeInventoryCache {
  held: { readonly at: number; readonly answer: Promise<DecodeHostInventory> } | null
  readonly reportedRefusals: Set<string>
}

export function createDecodeInventoryCache(): DecodeInventoryCache {
  return { held: null, reportedRefusals: new Set() }
}

const PROCESS_INVENTORY_CACHE: DecodeInventoryCache = createDecodeInventoryCache()

/** The inventory and the device nodes that exist but do not open. */
export type DecodeHostInventory = Pick<ComputeProbeResult, 'inventory' | 'refused'>

/**
 * The preference list the inventory offers. A `vaapi` verdict of `init-failed`
 * (libva cannot initialise the driver — D926) removes every libva-backed
 * backend and names the cause in the rationale; `ok`, `unknown` or `null`
 * change nothing.
 */
export function pickBackendsForInventory(
  inventory: ComputeInventory,
  vaapi: VaapiInitStatus | null = null,
): HwAccelResolution {
  const res = hwaccelOfInventory(inventory)
  if (inventory.platform !== 'linux' || vaapi?.state !== 'init-failed') return res
  return {
    preferred: res.preferred.filter((b) => !LIBVA_BACKENDS.includes(b)),
    rationale: `${res.rationale} ${vaapi.summary} — vaapi/qsv withheld, decode runs in software.`,
  }
}

/** An explicit override — `system-config.hwaccel.prefer` — wins unconditionally. */
function explicitResolution(prefer: HwAccelBackend | 'none'): HwAccelResolution {
  if (prefer === 'none') return { preferred: [], rationale: 'Explicit override: hwaccel disabled.' }
  return { preferred: [prefer], rationale: `Explicit override: ${prefer}.` }
}

const RENDER_NODE = '/dev/dri/renderD128'

/** Process-wide: the VA init failure is logged once per process, not per resolver. */
const PROCESS_VAAPI_REPORT: VaapiReportOnce = { reported: false }

/** Process-wide: hub-main builds one resolver per in-process addon; vainfo runs once. */
const PROCESS_VAAPI_PROBES = new Map<string, Promise<VaapiInitStatus>>()

function probeVaapiOncePerProcess(renderNode: string): Promise<VaapiInitStatus> {
  const known = PROCESS_VAAPI_PROBES.get(renderNode)
  if (known) return known
  const probe = probeVaapiInit(renderNode)
  PROCESS_VAAPI_PROBES.set(renderNode, probe)
  return probe
}

export interface VaapiReportOnce {
  reported: boolean
}

export interface KernelHwAccelOptions {
  /** Where the ERROR line about a VA driver libva cannot load, and the dropped-path lines, go. */
  readonly logger?: IScopedLogger
  /** Test seams; default to the node's own compute probe and the real libva probe. */
  readonly probeInventory?: () => Promise<DecodeHostInventory>
  readonly probeVaapi?: (renderNode: string) => Promise<VaapiInitStatus>
  readonly reportOnce?: VaapiReportOnce
  /** Clock for the inventory TTL. */
  readonly now?: () => number
  /** Default: the process-wide cache. A spec passes its own to stay isolated. */
  readonly inventoryCache?: DecodeInventoryCache
}

/**
 * Build the `IKernelHwAccel` provider used to populate `ctx.kernel.hwaccel`.
 *
 * The answer comes from the node's compute inventory (D1137): only units that
 * OPEN count, the CPU is always there and offers nothing, so a node with no
 * openable GPU decodes in software. An auto resolve on a Linux host with an
 * openable render node asks libva ONCE per provider whether it can initialise
 * the driver (D926); an explicit override is never second-guessed and never
 * reads the inventory. An inventory that cannot be read answers software and is
 * asked again on the next resolve.
 */
export function createKernelHwAccel(options: KernelHwAccelOptions = {}): IKernelHwAccel {
  const probeInventory =
    options.probeInventory ?? (() => probeComputeInventory(nodeComputeHost(options.logger)))
  const probeVaapi = options.probeVaapi ?? probeVaapiOncePerProcess
  const reportOnce = options.reportOnce ?? PROCESS_VAAPI_REPORT
  const now = options.now ?? Date.now
  let vaapi: Promise<VaapiInitStatus> | null = null
  const cache = options.inventoryCache ?? PROCESS_INVENTORY_CACHE

  const vaapiVerdict = async (): Promise<VaapiInitStatus> => {
    if (vaapi === null) vaapi = probeVaapi(RENDER_NODE)
    const status = await vaapi
    if (status.state === 'init-failed' && !reportOnce.reported) {
      reportOnce.reported = true
      options.logger?.error(
        `hwaccel: ${status.summary} — vaapi/qsv withheld, decode runs in software`,
        {
          meta: {
            renderNode: RENDER_NODE,
            vaApiVersion: status.vaApiVersion,
            driverPath: status.driverPath,
            driverNeedsVaApi: status.driverNeedsVaApi,
          },
        },
      )
    }
    return status
  }

  const inventoryNow = (): Promise<DecodeHostInventory> => {
    if (cache.held !== null && now() - cache.held.at < INVENTORY_TTL_MS) return cache.held.answer
    const answer = probeInventory()
    const mine = { at: now(), answer }
    cache.held = mine
    // A failed read is never served again: the next resolve asks anew.
    answer.catch(() => {
      if (cache.held === mine) cache.held = null
    })
    return answer
  }

  const reportRefusals = (refused: readonly string[]): void => {
    const key = [...refused].sort().join(',')
    if (refused.length === 0 || cache.reportedRefusals.has(key)) return
    cache.reportedRefusals.add(key)
    options.logger?.warn(
      'hwaccel: device nodes exist but this process cannot open them — no hardware decode from them',
      { meta: { refused } },
    )
  }

  return {
    resolve: async (prefer) => {
      if (prefer === 'none' || (prefer !== null && prefer !== undefined && prefer.length > 0)) {
        return explicitResolution(prefer)
      }
      let host: DecodeHostInventory
      try {
        host = await inventoryNow()
      } catch (err) {
        options.logger?.warn(
          `hwaccel: the compute inventory could not be read (${errMsg(err)}) — decode runs in software`,
        )
        return { preferred: [], rationale: 'Compute inventory unavailable — software decode.' }
      }
      reportRefusals(host.refused)
      const { inventory } = host
      if (inventory.platform !== 'linux' || !inventory.units.some(isRenderNodeUnit)) {
        return pickBackendsForInventory(inventory)
      }
      return pickBackendsForInventory(inventory, await vaapiVerdict())
    },
  }
}
