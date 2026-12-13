/**
 * add-device-targets — what the Devices page "Add device" flow offers.
 *
 * Every installed integration type (`integrations.getAvailableTypes`) is a way in. Its own
 * `canAdd` is NOT a filter: on the server it means "another instance can be created", so a
 * single-instance addon that is already set up reads `false` and must stay listed. What a type
 * does next depends on how many instances it has: none → its setup wizard, one → that
 * instance's Add device modal, several → a step to pick the instance (`addDeviceRoute`).
 * A FIXED integration is declared by an addon and has no add flow, so it is never offered.
 *
 * Pure: no router, no React. The integration page address is `integrationPageHref`.
 */
import { integrationPageHref } from '@dominevo/types'

export interface AddDeviceType {
  readonly addonId: string
  readonly name: string
  readonly description?: string
  readonly iconUrl?: string | null
}

export interface AddDeviceInstance {
  readonly id: string
  readonly addonId: string
  readonly name: string
  readonly enabled: boolean
  readonly info?: Readonly<Record<string, unknown>>
}

export interface AddDeviceTarget {
  readonly addonId: string
  readonly name: string
  readonly description: string
  readonly iconUrl: string | null
  /** Set-up instances that can take a device; empty = the addon is installed but has none yet. */
  readonly instances: readonly AddDeviceInstance[]
}

export function computeAddDeviceTargets(
  types: readonly AddDeviceType[],
  instances: readonly AddDeviceInstance[],
): readonly AddDeviceTarget[] {
  return types
    .map((type) => ({
      addonId: type.addonId,
      name: type.name,
      description: type.description ?? '',
      iconUrl: type.iconUrl ?? null,
      instances: instances.filter(
        (i) => i.addonId === type.addonId && i.enabled && i.info?.['fixed'] !== true,
      ),
    }))
    .filter(
      (target) =>
        target.instances.length > 0 ||
        !instances.some((i) => i.addonId === target.addonId && i.info?.['fixed'] === true),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** What the By integration view draws for one instance. */
export interface IntegrationGroupSpec {
  readonly addonId: string
  /** The provider's display name; the addon id when the provider type is no longer installed. */
  readonly brand: string
  readonly iconUrl: string | null
  readonly instance: AddDeviceInstance
  /** `active` takes new devices; a disabled or system-managed instance only lists what it owns. */
  readonly status: 'active' | 'disabled' | 'fixed'
}

/**
 * One group per instance that is active or owns a device, so a device is never filed nowhere
 * because its instance is disabled or system-managed; those get a status instead of Add. A
 * provider left with only disabled instances keeps them shown too, so it never vanishes.
 */
export function computeIntegrationGroups(
  types: readonly AddDeviceType[],
  instances: readonly AddDeviceInstance[],
  ownsDevices: (instanceId: string) => boolean,
): readonly IntegrationGroupSpec[] {
  const typeOf = (addonId: string): AddDeviceType | undefined =>
    types.find((type) => type.addonId === addonId)
  return instances
    .map((instance): IntegrationGroupSpec => {
      const type = typeOf(instance.addonId)
      return {
        addonId: instance.addonId,
        brand: type?.name ?? instance.addonId,
        iconUrl: type?.iconUrl ?? null,
        instance,
        status: !instance.enabled
          ? 'disabled'
          : instance.info?.['fixed'] === true
            ? 'fixed'
            : 'active',
      }
    })
    .filter(
      (group) =>
        group.status === 'active' ||
        ownsDevices(group.instance.id) ||
        // A provider whose only instance is switched off is still shown, never made to vanish.
        (group.status === 'disabled' &&
          !instances.some(
            (other) =>
              other.addonId === group.addonId && other.id !== group.instance.id && other.enabled,
          )),
    )
    .sort(
      (a, b) => a.brand.localeCompare(b.brand) || a.instance.name.localeCompare(b.instance.name),
    )
}

/** Installed providers with no instance at all, whatever its state: the ones to offer Set up. */
export function providersWithoutInstance(
  types: readonly AddDeviceType[],
  instances: readonly AddDeviceInstance[],
): readonly AddDeviceType[] {
  return types
    .filter((type) => !instances.some((instance) => instance.addonId === type.addonId))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The integration page opened on that instance's add / scan / adopt flow (`?add=1`). */
export function addDeviceUrl(addonId: string, instanceId: string): string {
  return `${integrationPageHref(addonId, instanceId)}&add=1`
}

/** The existing integration wizard, opened on one addon (`?setup=`). */
export function setupIntegrationUrl(addonId: string): string {
  return `/integrations?setup=${encodeURIComponent(addonId)}`
}

/** What the picker does once a provider is chosen. */
export type AddDeviceRoute =
  | { readonly kind: 'navigate'; readonly url: string }
  | { readonly kind: 'pick-instance' }

/** None → setup wizard, one → that instance's Add device modal, several → the instance step. */
export function addDeviceRoute(target: AddDeviceTarget): AddDeviceRoute {
  const [only, second] = target.instances
  if (only === undefined) return { kind: 'navigate', url: setupIntegrationUrl(target.addonId) }
  if (second === undefined) {
    return { kind: 'navigate', url: addDeviceUrl(target.addonId, only.id) }
  }
  return { kind: 'pick-instance' }
}

/**
 * "Brand · Instance" so two providers' same-named instances stay apart; the instance name alone
 * when it already carries the brand as a whole word, or when there is no brand to show.
 */
export function instanceLabel(brand: string, instanceName: string): string {
  const trimmed = brand.trim()
  if (trimmed === '') return instanceName
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const carriesBrand = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu')
  return carriesBrand.test(instanceName) ? instanceName : `${trimmed} · ${instanceName}`
}

/** What "Add device" does inside an instance; absent when the provider did not say. */
export type AddDeviceMode = 'scan' | 'children' | 'none'

/** The i18n key and default of the one-line mode description of an instance. */
export function addDeviceModeLine(
  mode: AddDeviceMode | undefined,
  instanceName: string,
): { readonly key: string; readonly fallback: string; readonly name: string } | null {
  switch (mode) {
    case 'scan':
      return {
        key: 'devices.addDevice.modeScan',
        fallback: 'Scans the network',
        name: instanceName,
      }
    case 'children':
      return {
        key: 'devices.addDevice.modeChildren',
        fallback: 'Adds devices behind {{name}}',
        name: instanceName,
      }
    case 'none':
      return {
        key: 'devices.addDevice.modeNone',
        fallback: 'Devices are added by hand',
        name: instanceName,
      }
    default:
      return null
  }
}

/** Devices per integration id, from the rows' resolved integration (unresolved rows count nowhere). */
export function countDevicesByIntegration<D>(
  devices: readonly D[],
  integrationIdOf: (device: D) => string | null,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const device of devices) {
    const id = integrationIdOf(device)
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}
