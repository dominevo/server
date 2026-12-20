/**
 * The `pickable-entities` provider (planning#1348): one typed list of what an admin picker may choose,
 * composed from the three authorities that already own it. It stores nothing.
 *
 * - devices: `deviceManager.listAll` (slim);
 * - actions: `actions.list`;
 * - notifiers: the instances of `notification-output` (`listNotificationTargets`).
 *
 * A phone's `dominevo-app-<deviceId>` target is folded into its device entry (`appTargetId`) and left
 * out of the notifiers, so the phone shows once (D1162). A target of that kind whose device is NOT in
 * the device list stays a notifier: dropping it would hide a reachable target.
 *
 * A source that fails is named in `unreadable`, never an empty list (D315); the others still answer.
 */
import {
  type AddonApi,
  type DeviceInfo,
  type IPickableEntitiesProvider,
  type IScopedLogger,
  type ActionEntry,
  type NotificationTargetsRead,
  type PickableEntitiesListInput,
  type PickableEntitiesListOutput,
  type PickableEntity,
  type PickableKind,
  appTargetId,
  deviceIdOfAppTarget,
  listNotificationTargets,
} from '@dominevo/types'

/** The three reads, as seams: a spec swaps them, production reads through `ctx.api`. */
export interface PickableSources {
  readonly devices: () => Promise<readonly DeviceInfo[]>
  readonly actions: () => Promise<readonly ActionEntry[]>
  readonly targets: () => Promise<NotificationTargetsRead>
}

export function pickableSourcesOver(api: () => AddonApi | undefined): PickableSources {
  const need = (): AddonApi => {
    const current = api()
    if (current === undefined) {
      throw new Error('core-blocks: no ctx.api on this node — the pickable entities cannot be read')
    }
    return current
  }
  return {
    devices: () => need().deviceManager.listAll.query({ projection: 'slim' }),
    actions: () => need().actions.list.query({}),
    targets: () => listNotificationTargets(need()),
  }
}

const ALL_KINDS: readonly PickableKind[] = ['device', 'action', 'notifier']

type Settled<T> = { readonly ok: true; readonly value: T } | { readonly ok: false }

export class PickableEntitiesService implements IPickableEntitiesProvider {
  constructor(
    private readonly sources: PickableSources,
    private readonly logger: IScopedLogger,
  ) {}

  async list(input: PickableEntitiesListInput): Promise<PickableEntitiesListOutput> {
    const wanted = new Set<PickableKind>(input.kinds ?? ALL_KINDS)
    const unreadable: PickableKind[] = []
    // The fold needs the device ids even when only notifiers are asked for.
    const needDevices = wanted.has('device') || wanted.has('notifier')
    const [devices, actions, targets] = await Promise.all([
      needDevices ? this.read('device', this.sources.devices) : undefined,
      wanted.has('action') ? this.read('action', this.sources.actions) : undefined,
      wanted.has('notifier') ? this.read('notifier', this.sources.targets) : undefined,
    ])
    // Also when the devices were read only for the phone fold: the fold was then skipped (D315).
    if (devices?.ok === false) unreadable.push('device')
    if (actions?.ok === false) unreadable.push('action')
    if (targets?.ok === false) unreadable.push('notifier')
    // A notifier read that named an unreadable holder is partial: its absences prove nothing.
    if (targets?.ok === true && targets.value.unreadable.length > 0) {
      unreadable.push('notifier')
      for (const holder of targets.value.unreadable) {
        this.logger.warn('pickable-entities: a notification-output holder could not be read', {
          meta: { addonId: holder.addonId, error: holder.error },
        })
      }
    }

    const knownDevices = devices?.ok === true ? devices.value : []
    const deviceIds = new Set(knownDevices.map((d) => d.id))
    const phoneTargets = new Map<number, string>()
    const notifiers: PickableEntity[] = []
    if (targets?.ok === true && wanted.has('notifier')) {
      for (const t of targets.value.targets) {
        const phone = deviceIdOfAppTarget(t.id)
        if (phone !== null && deviceIds.has(phone)) continue
        notifiers.push({
          kind: 'notifier',
          targetId: t.id,
          name: t.name,
          targetKind: t.kind,
          addonId: t.addonId,
          enabled: t.enabled,
        })
      }
    }
    if (targets?.ok === true) {
      for (const t of targets.value.targets) {
        const phone = deviceIdOfAppTarget(t.id)
        if (phone !== null && deviceIds.has(phone)) phoneTargets.set(phone, appTargetId(phone))
      }
    }

    const entries: PickableEntity[] = []
    if (wanted.has('device') && devices?.ok === true) {
      for (const d of devices.value) {
        const phoneTarget = phoneTargets.get(d.id)
        entries.push({
          kind: 'device',
          deviceId: d.id,
          name: d.name,
          type: d.type,
          addonId: d.addonId,
          ...(d.location !== null ? { providerLabel: d.location } : {}),
          ...(d.areaId != null ? { areaId: d.areaId } : {}),
          ...(phoneTarget !== undefined ? { appTargetId: phoneTarget } : {}),
        })
      }
    }
    if (wanted.has('action') && actions?.ok === true) {
      for (const a of actions.value) {
        entries.push({
          kind: 'action',
          actionId: a.id,
          name: a.name,
          source: a.source,
          addonId: a.addonId,
          stepCount: a.steps?.length ?? 0,
        })
      }
    }
    entries.push(...notifiers)
    return { entries, unreadable }
  }

  private async read<T>(kind: PickableKind, source: () => Promise<T>): Promise<Settled<T>> {
    try {
      return { ok: true, value: await source() }
    } catch (error) {
      this.logger.warn(`pickable-entities: the ${kind} source could not be read`, {
        meta: {
          error: error instanceof Error ? error.message : String(error),
        },
      })
      return { ok: false }
    }
  }
}
