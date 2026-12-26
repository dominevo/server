/**
 * Two addons' views of ONE physical device: a device one of them made, or something it found. The
 * proof is the identity index's own grade for a link nobody confirms ({@link isProvenSame}, D1059).
 */
import { type DeviceIdentifiers, type DiscoveryProposal, isSameAddonId } from '@dominevo/types'
import { isProvenSame, strongKeysOf } from './device-identity-index.js'

/** What one addon has of a physical device. */
export interface AddonView {
  readonly addonId: string
  readonly stableId: string
  /** `null`: only found, not a device yet. */
  readonly deviceId: number | null
  /** As the device declared it, and as the network last showed it. */
  readonly identities: readonly DeviceIdentifiers[]
}

/** A device, as the hub knows it. */
export interface DeclaredDevice {
  readonly deviceId: number
  readonly addonId: string
  readonly stableId: string
  readonly identifiers: DeviceIdentifiers | null
}

type Find = Pick<DiscoveryProposal, 'addonId' | 'candidate'>

/**
 * The find is this device (or this very find) of its addon: by the id it has, or because the addon
 * said which of its devices it is. An addon may store a device under another id than it finds it by.
 */
export function isOf(
  { addonId, candidate }: Find,
  view: Pick<AddonView, 'addonId' | 'stableId' | 'deviceId'>,
): boolean {
  return (
    isSameAddonId(addonId, view.addonId) &&
    (candidate.stableId === view.stableId ||
      (view.deviceId !== null && candidate.onboardedDeviceId === view.deviceId))
  )
}

function asFound({ addonId, candidate }: Find): AddonView {
  const { stableId, identifiers } = candidate
  return {
    addonId,
    stableId,
    deviceId: null,
    identities: identifiers === undefined ? [] : [identifiers],
  }
}

export function provesSame(a: AddonView, b: AddonView): boolean {
  return (
    !isSameAddonId(a.addonId, b.addonId) &&
    a.identities.some((one) => b.identities.some((other) => isProvenSame(one, other)))
  )
}

export class SameDevices {
  /** Strong key → the views that carry it: a proof always needs one. */
  private readonly byKey = new Map<string, Set<AddonView>>()

  private constructor(readonly views: readonly AddonView[]) {
    for (const view of views) {
      for (const key of view.identities.flatMap(strongKeysOf)) {
        const holders = this.byKey.get(key) ?? new Set<AddonView>()
        holders.add(view)
        this.byKey.set(key, holders)
      }
    }
  }

  /**
   * The devices, and the finds that are not one. A device takes what its own find says too: one just
   * added has declared nothing yet, and one that is off may have an old address.
   */
  static of(devices: readonly DeclaredDevice[], finds: readonly Find[]): SameDevices {
    const byId = new Map<string | number, Set<Find>>()
    for (const find of finds) {
      const { stableId, onboardedDeviceId } = find.candidate
      for (const id of [stableId, onboardedDeviceId ?? stableId]) {
        byId.set(id, (byId.get(id) ?? new Set<Find>()).add(find))
      }
    }
    const taken = new Set<Find>()
    const views = devices.map(({ deviceId, addonId, stableId, identifiers }): AddonView => {
      const near = new Set([...(byId.get(stableId) ?? []), ...(byId.get(deviceId) ?? [])])
      const own = [...near].filter((f) => isOf(f, { addonId, stableId, deviceId }))
      for (const find of own) taken.add(find)
      return {
        deviceId,
        addonId,
        stableId,
        identities: [identifiers, ...own.map((f) => f.candidate.identifiers)].flatMap(
          (i) => i ?? [],
        ),
      }
    })
    return new SameDevices([...views, ...finds.filter((f) => !taken.has(f)).map(asFound)])
  }

  viewOf(find: Find): AddonView {
    return this.views.find((view) => isOf(find, view)) ?? asFound(find)
  }

  /**
   * Two finds of ONE addon are two devices whatever they share, and for that reason a match with two
   * of them proves neither.
   */
  same(x: AddonView, y: AddonView): boolean {
    return provesSame(x, y) && this.isOnly(x, y) && this.isOnly(y, x)
  }

  /** The device ANOTHER addon already made of it; null when nothing proves there is one. */
  deviceOf(view: AddonView): AddonView | null {
    return (
      this.near(view).find((other) => other.deviceId !== null && this.same(view, other)) ?? null
    )
  }

  private isOnly(a: AddonView, b: AddonView): boolean {
    return (
      this.near(a).filter((c) => isSameAddonId(c.addonId, b.addonId) && provesSame(a, c)).length ===
      1
    )
  }

  private near(view: AddonView): readonly AddonView[] {
    const keys = view.identities.flatMap(strongKeysOf)
    return [...new Set(keys.flatMap((key) => [...(this.byKey.get(key) ?? [])]))]
  }
}
