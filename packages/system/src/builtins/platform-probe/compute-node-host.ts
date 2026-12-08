import * as fs from 'node:fs'
import { execFile } from 'node:child_process'
import * as os from 'node:os'
import { promisify } from 'node:util'
import { errMsg } from '@dominevo/types/addon'
import type { ComputeInventory, IScopedLogger, NvidiaProbe } from '@dominevo/types'
import type { ComputeFsView, ComputeProbeHost } from './compute-inventory-probe.js'
import { nodeCoralFs } from './coral-accelerators.js'
import type { CoralFs } from './coral-accelerators.js'
import { probeWindowsHardware } from './windows-hardware.js'
import type { WindowsHardware, WindowsProbeRunner } from './windows-hardware.js'

const execFileAsync = promisify(execFile)

/** WMI can be slow on a cold machine, but never worth stalling boot for. */
const WINDOWS_PROBE_TIMEOUT_MS = 15_000

/** The real filesystem as this process sees it. Every failure is "not there". */
export const nodeComputeFs: ComputeFsView = {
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
  exists: (path) => {
    try {
      return fs.existsSync(path)
    } catch {
      return false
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

/** This process's platform, narrowed; an unlisted one (freebsd, ...) probes as linux. */
export function nodeHostPlatform(): ComputeInventory['platform'] {
  const platform = os.platform()
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

/** This process's CPU architecture, narrowed; anything but arm64 probes as x64. */
export function nodeHostArch(): ComputeInventory['arch'] {
  return os.arch() === 'arm64' ? 'arm64' : 'x64'
}

/** NVIDIA's own tool: exact model and VRAM. Null when absent or failing. */
export async function probeNvidiaSmiTool(logger?: IScopedLogger): Promise<NvidiaProbe | null> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader'],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
    )
    const output = stdout.trim()
    if (!output) return null
    const [name, mem] = output.split(',').map((s) => s.trim())
    return { name: name ?? 'NVIDIA GPU', memoryMB: parseInt(mem ?? '0') }
  } catch (err) {
    logger?.debug('NVIDIA GPU detection failed', {
      meta: { error: errMsg(err) },
    })
    return null
  }
}

/** Windows WMI probe; bounded, and a failure is a log line, never a boot failure. */
export async function probeWindowsHardwareBounded(
  logger?: IScopedLogger,
): Promise<WindowsHardware> {
  const run: WindowsProbeRunner = async (file, args) => {
    const { stdout } = await execFileAsync(file, [...args], {
      encoding: 'utf8',
      timeout: WINDOWS_PROBE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    })
    return stdout
  }
  const systemRoot = process.env['SystemRoot']
  try {
    return await probeWindowsHardware(run, {
      ...(systemRoot === undefined ? {} : { systemRoot }),
      onFallback: (reason) => logger?.warn('Windows hardware probe degraded', { meta: { reason } }),
    })
  } catch (err) {
    logger?.warn('Windows hardware probe failed — scoring as a CPU node', {
      meta: { error: errMsg(err) },
    })
    return { gpu: null, nvidia: null, npu: null, source: 'none' }
  }
}

/** This process's own host: os, filesystem, tools and Coral seam. */
export function nodeComputeHost(
  logger?: IScopedLogger,
  coral: CoralFs = nodeCoralFs,
): ComputeProbeHost {
  return {
    os: {
      platform: nodeHostPlatform,
      arch: nodeHostArch,
      cpuModel: () => os.cpus()[0]?.model ?? 'unknown',
    },
    fs: nodeComputeFs,
    coral,
    nvidiaSmi: () => probeNvidiaSmiTool(logger),
    windows: () => probeWindowsHardwareBounded(logger),
  }
}
