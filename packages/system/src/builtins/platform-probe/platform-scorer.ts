import * as os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  errMsg,
  scoreRuntimes,
  enumerateInferenceDevices,
  hardwareInfoFromInventory,
} from '@dominevo/types'
import type {
  HardwareInfo,
  ComputeInventory,
  NvidiaProbe,
  PlatformCapabilities,
  IScopedLogger,
  AcceleratorCompute,
} from '@dominevo/types'
import {
  type CoralDetection,
  type CoralFs,
  detectCoralAccelerator,
  nodeCoralFs,
} from './coral-accelerators.js'
import {
  type AcceleratorReprobe,
  coralSignature,
  diffInferenceDevices,
  withCoral,
} from './accelerator-reprobe.js'
import { probeComputeInventory, type ComputeProbeHost } from './compute-inventory-probe.js'
import { nodeComputeFs, nodeHostArch, nodeHostPlatform } from './compute-node-host.js'
import type { WindowsHardware, WindowsProbeRunner } from './windows-hardware.js'
import { probeWindowsHardware } from './windows-hardware.js'

/** WMI can be slow on a cold machine, but never worth stalling boot for. */
const WINDOWS_PROBE_TIMEOUT_MS = 15_000

/**
 * Promisified `execFile`. Used across the scorer so every subprocess
 * spawn yields the event loop — critical at boot because a single sync
 * spawn of a missing Python module hits its 30s timeout and freezes the
 * entire Node process (WS handshakes, tRPC subscriptions, metrics — all
 * stalled). Keeping it async turns the probe into a true background task.
 */
const execFileAsync = promisify(execFile)

/** Minimal no-op logger for default parameter */
const noopLogger: IScopedLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return noopLogger
  },
  withTags() {
    return noopLogger
  },
}

/**
 * Get reliable "available" RAM in MB, cross-platform.
 * os.freemem() is unreliable on macOS (reports ~200MB on a 36GB system).
 * Uses systeminformation when available, falls back to native commands.
 */
async function getAvailableRAM_MB(): Promise<number> {
  try {
    const si = await import('systeminformation')
    const mem = await si.mem()
    return Math.round(mem.available / 1024 / 1024)
  } catch (err) {
    console.debug(
      `systeminformation not available, using platform-specific RAM probe: ${errMsg(err)}`,
    )
    const platform = os.platform()
    try {
      if (platform === 'darwin') {
        // Parse vm_stat: (free + inactive + purgeable) * pageSize
        const { stdout: output } = await execFileAsync('vm_stat', [], {
          encoding: 'utf8',
          timeout: 3000,
        })
        const pageSize = parseInt(output.match(/page size of (\d+)/)?.[1] ?? '16384')
        const free = parseInt(output.match(/Pages free:\s+(\d+)/)?.[1] ?? '0')
        const inactive = parseInt(output.match(/Pages inactive:\s+(\d+)/)?.[1] ?? '0')
        const purgeable = parseInt(output.match(/Pages purgeable:\s+(\d+)/)?.[1] ?? '0')
        return Math.round(((free + inactive + purgeable) * pageSize) / 1024 / 1024)
      } else if (platform === 'linux') {
        // Parse /proc/meminfo: MemAvailable
        const { readFileSync } = await import('node:fs')
        const meminfo = readFileSync('/proc/meminfo', 'utf8')
        const match = meminfo.match(/MemAvailable:\s+(\d+)\s+kB/)
        if (match) return Math.round(parseInt(match[1]!) / 1024)
      }
    } catch (probeErr) {
      console.debug(`RAM probe failed, using total RAM fallback: ${errMsg(probeErr)}`)
    }
    // Ultimate fallback: total RAM (conservative but safe)
    return Math.round(os.totalmem() / 1024 / 1024)
  }
}

export class PlatformScorer {
  private cached: PlatformCapabilities | null = null
  private readonly logger: IScopedLogger
  /**
   * Path to the embedded portable Python (from `ctx.deps.ensurePython()`).
   * The Docker hub ships NO system `python3` — inference runs on the
   * downloaded portable build — so probing system `python3`/`python` would
   * wrongly report "Python not found". When set, the interpreter lookup
   * tries THIS binary first; `null` falls back to a system `python3`/`python`
   * lookup (dev / agent environments where Python is on PATH).
   */
  private readonly embeddedPythonPath: string | null
  /** Where the Coral scan reads `/sys` and `/dev` (the host's, unless a spec fakes one). */
  private readonly coralFs: CoralFs
  /** Every host access of the compute probe (D1137); a spec injects a fixture host. */
  private readonly computeHost: ComputeProbeHost
  /** The inventory the last `probeHardware` built. */
  private lastInventory: ComputeInventory | null = null
  /**
   * Asks OpenVINO / WebGPU for compute (D930). Null in tests and when this
   * process has no embedded interpreter — the pool's published file is the
   * other way the same facts arrive.
   */
  private readonly readAcceleratorFacts:
    | (() => Promise<readonly AcceleratorCompute[] | null>)
    | null

  constructor(
    logger: IScopedLogger = noopLogger,
    embeddedPythonPath: string | null = null,
    coralFs: CoralFs = nodeCoralFs,
    readAcceleratorFacts: (() => Promise<readonly AcceleratorCompute[] | null>) | null = null,
    computeHost: ComputeProbeHost | null = null,
  ) {
    this.logger = logger
    this.embeddedPythonPath = embeddedPythonPath
    this.coralFs = coralFs
    this.computeHost = computeHost ?? this.defaultComputeHost()
    this.readAcceleratorFacts = readAcceleratorFacts
  }

  /**
   * Probe hardware + derive scores from pure rules and score all backend combos.
   *
   * An optional `onPhase` callback is invoked at each step so consumers
   * (e.g. the platform-probe addon) can emit live progress events on
   * the event bus. The callback takes a phase id + a typed payload; all
   * phases fire in strict order: `started` → `hardware` → `scored` → `done`.
   * On failure, `error` fires once with the exception. Cached after first call.
   *
   * Scores are hardware-driven only (no Python module import subprocess):
   * `scoreRuntimes` from `@dominevo/types` is the single source of truth.
   */
  async probe(
    onPhase?: (phase: string, payload?: Record<string, unknown>) => void,
  ): Promise<PlatformCapabilities> {
    if (this.cached) return this.cached

    const start = Date.now()
    onPhase?.('started', {})
    this.logger.info('Probing hardware...')
    const hardware = await this.probeHardware()
    this.logger.info('Hardware detected', {
      meta: {
        platform: hardware.platform,
        arch: hardware.arch,
        cpuModel: hardware.cpuModel,
        cpuCores: hardware.cpuCores,
        ramGB: Math.round(hardware.totalRAM_MB / 1024),
      },
    })
    if (hardware.gpu) this.logger.info('GPU detected', { meta: { name: hardware.gpu.name } })
    if (hardware.npu) this.logger.info('NPU detected', { meta: { type: hardware.npu.type } })
    onPhase?.('hardware', { hardware })

    const { scores, best: bestScore } = scoreRuntimes(hardware)
    const pythonPath = await this.resolvePythonPath()

    if (pythonPath) {
      this.logger.info('Python interpreter located', { meta: { pythonPath } })
    } else {
      this.logger.info('Python: not found')
    }

    const elapsed = Date.now() - start
    this.logger.info('Scoring complete', {
      meta: { elapsedMs: elapsed, combos: scores.length },
    })
    this.logger.info('Best backend selected', {
      meta: {
        runtime: bestScore.runtime,
        backend: bestScore.backend,
        format: bestScore.format,
        reason: bestScore.reason,
        score: bestScore.score,
      },
    })
    for (const s of scores) {
      this.logger.debug('Score entry', {
        meta: {
          available: s.available,
          runtime: s.runtime,
          backend: s.backend,
          format: s.format,
          score: s.score,
          reason: s.reason,
        },
      })
    }

    this.cached = {
      hardware,
      scores: [...scores],
      bestScore,
      pythonPath,
      devices: enumerateInferenceDevices(hardware),
      ...(this.lastInventory === null ? {} : { inventory: this.lastInventory }),
    }
    onPhase?.('scored', { scores, bestScore, elapsedMs: elapsed })
    onPhase?.('done', { capabilities: this.cached })
    return this.cached
  }

  /**
   * The hardware answer: the compute inventory (D1137) is probed once, and the
   * single gpu / npu / coral / nvidia slots are derived from it.
   */
  async probeHardware(): Promise<HardwareInfo> {
    const totalRAM_MB = Math.round(os.totalmem() / 1024 / 1024)
    const availableRAM_MB = await getAvailableRAM_MB()
    this.logger.debug('RAM probed', { meta: { totalRAM_MB, availableRAM_MB } })

    const { inventory, coral, refused } = await probeComputeInventory(this.computeHost)
    this.lastInventory = inventory
    const hardware = hardwareInfoFromInventory(inventory, {
      cpuCores: os.cpus().length,
      totalRAM_MB,
      availableRAM_MB,
    })
    this.logCompute(inventory, coral, refused, hardware)
    const accelerators = await this.readAcceleratorCompute()
    return accelerators === null ? hardware : { ...hardware, accelerators }
  }

  /** One line per unit the inventory holds, so a node says what it found and why. */
  private logCompute(
    inventory: ComputeInventory,
    coral: CoralDetection,
    refused: readonly string[],
    hardware: HardwareInfo,
  ): void {
    for (const unit of inventory.units) {
      if (unit.kind === 'cpu' || unit.kind === 'tpu') continue
      this.logger.info('Compute unit detected', {
        meta: {
          id: unit.id,
          kind: unit.kind,
          vendor: unit.vendor,
          model: unit.model,
          evidence: unit.evidence,
        },
      })
    }
    // A node that exists but does not open is named: silence would read as "no such device".
    for (const path of refused)
      this.logger.warn('Compute device node present but not openable by this process', {
        meta: { path },
      })
    const nvidia = hardware.nvidia
    if (nvidia?.usable === true) {
      this.logger.info('NVIDIA GPU detected', { meta: { name: nvidia.name } })
    } else if (nvidia !== undefined && nvidia !== null) {
      // Present but unusable: say WHY on every probe, like an unusable Coral.
      this.logger.warn('NVIDIA GPU present but not usable', {
        meta: { name: nvidia.name, memoryMB: nvidia.memoryMB, reason: nvidia.reason },
      })
    }
    this.logCoral(coral)
  }

  /** The default host: this process's own os, filesystem, tools and Coral seam. */
  private defaultComputeHost(): ComputeProbeHost {
    return {
      os: {
        platform: nodeHostPlatform,
        arch: nodeHostArch,
        cpuModel: () => os.cpus()[0]?.model ?? 'unknown',
      },
      fs: nodeComputeFs,
      coral: this.coralFs,
      nvidiaSmi: () => this.probeNvidiaSmi(),
      windows: () => this.probeWindowsHardwareSafely(),
    }
  }

  /** Compute facts, or null when the probe did not run or could not ask. */
  private async readAcceleratorCompute(): Promise<readonly AcceleratorCompute[] | null> {
    const read = this.readAcceleratorFacts
    if (read === null) return null
    try {
      const facts = await read()
      if (facts === null) return null
      this.logger.info('accelerator compute probed', {
        meta: { devices: facts.map((row) => row.deviceKey) },
      })
      return facts
    } catch (err) {
      this.logger.warn('accelerator compute probe failed', { meta: { error: errMsg(err) } })
      return null
    }
  }

  /**
   * The Coral part of the probe, with the evidence that decided it logged —
   * a node that reports a Coral, or stops reporting one, says WHY (D919).
   */
  private logCoral(detection: CoralDetection): void {
    const coral = detection.info
    this.logger.info('Coral Edge TPU probe', {
      meta: {
        usbBus: detection.usbBus,
        decidedBy: detection.decidedBy,
        units: coral?.units ?? [],
        inaccessibleUsbNodes: detection.inaccessibleUsbNodes,
      },
    })
    if (coral) {
      if ((coral.units ?? []).length > 0)
        this.logger.info('Coral Edge TPU detected', {
          meta: { units: coral.units, decidedBy: detection.decidedBy },
        })
      // Present but unusable: say WHY, every probe — silence would read as "no Coral".
      for (const unavailable of coral.unavailable ?? [])
        this.logger.warn('Coral Edge TPU present but unusable', {
          meta: {
            bus: unavailable.bus,
            count: unavailable.count,
            reason: unavailable.reason,
            ...(unavailable.bus === 'usb' ? { nodes: detection.inaccessibleUsbNodes } : {}),
          },
        })
    }
  }

  /**
   * Re-run ONLY the accelerator part (Coral USB ids + PCIe apex units: `/sys`
   * and `/dev` reads, no model load) against the cached probe, and rebuild the
   * device list from it when it changed. `null` before the first full probe
   * completed — there is nothing to compare against yet. Logs the evidence
   * only when the answer changed, so a 60 s cadence stays quiet.
   */
  reprobeAccelerators(): AcceleratorReprobe | null {
    const cached = this.cached
    if (cached === null) return null
    const detection = detectCoralAccelerator(this.computeHost.coral, this.computeHost.delegateHost)
    if (coralSignature(detection.info) === coralSignature(cached.hardware.coral)) {
      return {
        caps: cached,
        change: { appeared: [], disappeared: [] },
        detection,
      }
    }
    this.logger.info('Coral Edge TPU probe changed', {
      meta: {
        usbBus: detection.usbBus,
        decidedBy: detection.decidedBy,
        before: coralSignature(cached.hardware.coral),
        after: coralSignature(detection.info),
        inaccessibleUsbNodes: detection.inaccessibleUsbNodes,
      },
    })
    const next = withCoral(cached, detection.info, detection.decidedBy)
    this.cached = next
    return {
      caps: next,
      change: diffInferenceDevices(cached.devices, next.devices),
      detection,
    }
  }

  /** NVIDIA's own tool: exact model and VRAM. Null when absent or failing. */
  private async probeNvidiaSmi(): Promise<NvidiaProbe | null> {
    try {
      const { stdout } = await execFileAsync(
        'nvidia-smi',
        ['--query-gpu=name,memory.total', '--format=csv,noheader'],
        {
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true,
        },
      )
      const output = stdout.trim()
      if (!output) return null
      const [name, mem] = output.split(',').map((s) => s.trim())
      return {
        name: name ?? 'NVIDIA GPU',
        memoryMB: parseInt(mem ?? '0'),
      }
    } catch (err) {
      this.logger.debug('NVIDIA GPU detection failed', {
        meta: { error: errMsg(err) },
      })
      return null
    }
  }

  /** Windows WMI probe; bounded, and a failure is a log line, never a boot failure. */
  private async probeWindowsHardwareSafely(): Promise<WindowsHardware> {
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
        onFallback: (reason) =>
          this.logger.warn('Windows hardware probe degraded', {
            meta: { reason },
          }),
      })
    } catch (err) {
      this.logger.warn('Windows hardware probe failed — scoring as a CPU node', {
        meta: { error: errMsg(err) },
      })
      return { gpu: null, nvidia: null, npu: null, source: 'none' }
    }
  }

  /**
   * Locates a Python interpreter without importing any module.
   *
   * Tries: embedded path (if configured) → `python3` → `python`.
   * Returns the first executable found, or `null` if none respond.
   * MUST NOT run `-c "import ..."` — interpreter location only.
   */
  private async resolvePythonPath(): Promise<string | null> {
    const candidates: readonly string[] = [
      ...(this.embeddedPythonPath ? [this.embeddedPythonPath] : []),
      'python3',
      'python',
    ]
    for (const cmd of candidates) {
      try {
        await execFileAsync(cmd, ['--version'], { timeout: 5000 })
        return cmd
      } catch (err) {
        this.logger.debug(`Python command "${cmd}" not found`, {
          meta: { error: errMsg(err) },
        })
      }
    }
    return null
  }
}
