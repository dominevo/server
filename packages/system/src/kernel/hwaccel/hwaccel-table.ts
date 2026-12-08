/**
 * The decode side of D1137: which ffmpeg / node-av hardware-decode backends a
 * node's compute inventory offers. ONE table of rows `{ unit match, backends }`
 * read over `ComputeInventory` — never a vendor `if`, never a probe of its own.
 *
 * A unit counts only if it OPENS in the probing process (`openable`); the CPU
 * is always there and offers no backend, so an empty answer is software decode.
 * The libva init probe (D926) stays the runtime check on top of this answer.
 */

import type {
  ComputeInventory,
  ComputeUnit,
  ComputeVendor,
  HwAccelBackend,
  HwAccelResolution,
} from '@dominevo/types'

type HostPlatform = ComputeInventory['platform']

/**
 * One row. `unit` rows match an openable GPU of that vendor; a `platform` row
 * holds for the whole platform, for hosts whose decoder is the OS's and has no
 * unit to open (VideoToolbox on any Mac, D3D11VA / DXVA2 on any Windows).
 */
type HwAccelRow =
  | {
      readonly platform: HostPlatform
      readonly match: 'platform'
      readonly backends: readonly HwAccelBackend[]
    }
  | {
      readonly platform: HostPlatform
      readonly match: 'gpu'
      readonly vendor: ComputeVendor
      readonly label: string
      readonly backends: readonly HwAccelBackend[]
    }

/**
 * Row order is the preference order. Linux keeps NVIDIA first, then Intel
 * (`qsv` before `vaapi`; the decoder addon re-ranks), then AMD. Windows puts
 * the vendor backends ahead of the always-available D3D11VA / DXVA2.
 */
const HWACCEL_ROWS: readonly HwAccelRow[] = [
  { platform: 'darwin', match: 'platform', backends: ['videotoolbox'] },
  {
    platform: 'linux',
    match: 'gpu',
    vendor: 'nvidia',
    label: 'NVIDIA GPU',
    backends: ['cuda', 'nvdec'],
  },
  {
    platform: 'linux',
    match: 'gpu',
    vendor: 'intel',
    label: 'Intel GPU',
    backends: ['qsv', 'vaapi'],
  },
  {
    platform: 'linux',
    match: 'gpu',
    vendor: 'amd',
    label: 'AMD GPU',
    backends: ['vaapi'],
  },
  {
    platform: 'win32',
    match: 'gpu',
    vendor: 'intel',
    label: 'Intel GPU',
    backends: ['qsv'],
  },
  {
    platform: 'win32',
    match: 'gpu',
    vendor: 'amd',
    label: 'AMD GPU',
    backends: ['amf'],
  },
  {
    platform: 'win32',
    match: 'gpu',
    vendor: 'nvidia',
    label: 'NVIDIA GPU',
    backends: ['cuda'],
  },
  { platform: 'win32', match: 'platform', backends: ['d3d11va', 'dxva2'] },
]

/** The backends that open their device through libva on Linux. */
export const LIBVA_BACKENDS: readonly HwAccelBackend[] = ['vaapi', 'qsv']

/** Whether a unit is an openable GPU whose device node is a DRM render node. */
export function isRenderNodeUnit(unit: ComputeUnit): boolean {
  return unit.kind === 'gpu' && unit.openable && (unit.devicePath?.startsWith('/dev/dri/') ?? false)
}

/** The backends the inventory offers, best-first, and the units that earned them. */
export function hwaccelOfInventory(inventory: ComputeInventory): HwAccelResolution {
  const preferred: HwAccelBackend[] = []
  const reasons: string[] = []
  for (const row of HWACCEL_ROWS) {
    if (row.platform !== inventory.platform) continue
    if (row.match === 'gpu') {
      const holds = inventory.units.some(
        (u) => u.kind === 'gpu' && u.openable && u.vendor === row.vendor,
      )
      if (!holds) continue
      reasons.push(row.label)
    }
    for (const backend of row.backends) {
      if (!preferred.includes(backend)) preferred.push(backend)
    }
  }
  const named = reasons.length === 0 ? 'no GPU unit opens' : `${reasons.join(', ')} opens`
  return {
    preferred,
    rationale: `${inventory.platform} (${inventory.arch}) — ${named}.`,
  }
}
