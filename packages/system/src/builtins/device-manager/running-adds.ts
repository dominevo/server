/**
 * The found devices being added now, and what was read of the ones just added (D1268).
 *
 * Two addons can find one camera. Whether another addon already has it is read from what the devices
 * declared, and a new device declares nothing until it connects: so an add is known here from before
 * its addon is asked, and what discovery read of it stands in for the device until it declares its
 * MAC. In memory only: it bridges that gap, it is not a second record of what a device is.
 */
import type { DeviceIdentifiers, DiscoveryProposal } from '@dominevo/types'
import type { DeclaredDevice } from './same-device.js'

export type Find = Pick<DiscoveryProposal, 'addonId' | 'candidate'>

/**
 * How long an add keeps others from adding the same device. A call to an addon ends by itself well
 * before; this is for one that runs in the hub and never answers.
 */
const LONGEST_ADD_MS = 5 * 60_000

export interface RunningAdd {
  readonly find: Find
  /** Resolves when the add has ended, well or not. */
  readonly ended: Promise<void>
  /** `deviceId`: what it became; null when nothing was added. */
  readonly end: (deviceId: number | null) => void
}

export class RunningAdds {
  private readonly adds = new Map<RunningAdd, number>()
  private readonly readAtAdd = new Map<number, DeviceIdentifiers>()

  open(find: Find): RunningAdd {
    let resolve = (): void => {}
    const ended = new Promise<void>((done) => {
      resolve = done
    })
    const add: RunningAdd = {
      find,
      ended,
      end: (deviceId) => {
        this.adds.delete(add)
        const { identifiers } = find.candidate
        if (deviceId !== null && identifiers !== undefined) {
          this.readAtAdd.set(deviceId, identifiers)
        }
        resolve()
      },
    }
    this.adds.set(add, Date.now())
    return add
  }

  running(): readonly RunningAdd[] {
    const oldest = Date.now() - LONGEST_ADD_MS
    return [...this.adds].filter(([, since]) => since > oldest).map(([add]) => add)
  }

  /**
   * The devices, each with what it declared. Until that has a MAC, what discovery read of it fills in
   * the kinds it lacks: a camera whose network settings were not read says only its serial number.
   */
  complete(devices: readonly DeclaredDevice[]): readonly DeclaredDevice[] {
    if (this.readAtAdd.size === 0) return devices
    const partial = new Set(
      devices.filter((d) => d.identifiers?.mac === undefined).map((d) => d.deviceId),
    )
    for (const deviceId of [...this.readAtAdd.keys()]) {
      // It speaks for itself now, or it is gone.
      if (!partial.has(deviceId)) this.readAtAdd.delete(deviceId)
    }
    return devices.map((device) => {
      const read = this.readAtAdd.get(device.deviceId)
      return read === undefined
        ? device
        : { ...device, identifiers: { ...read, ...device.identifiers } }
    })
  }
}
