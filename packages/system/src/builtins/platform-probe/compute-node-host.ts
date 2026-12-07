import * as fs from 'node:fs'
import * as os from 'node:os'
import type { ComputeInventory } from '@dominevo/types'
import type { ComputeFsView } from './compute-inventory-probe.js'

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
