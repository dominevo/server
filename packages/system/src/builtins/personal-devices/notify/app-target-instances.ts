import {
  type IIntegrationInstancesProvider,
  type IntegrationInstance,
  type IScopedLogger,
  NOTIFICATION_OUTPUT_CAP,
  TARGET_LATE_MEDIA_KEY,
  TARGET_OWNER_KEY,
  type TargetLateMedia,
  scopeInstancesToCaller,
} from '@dominevo/types'
import { DOMINEVO_APP_KIND, appTargetId, deviceIdOfAppTarget, logoOf } from './app-target-kind.js'

/** The reason every write to a derived target is refused with. */
export const APP_TARGET_MANAGED_REASON =
  "this target is managed by the device's push registration: register or unregister the phone, or opt it out in the rule"

/** What the derived instance list reads. */
export interface AppTargetInstancePorts {
  readonly logger: IScopedLogger
  /** The device id of every push registration. */
  registrations(): Promise<readonly number[]>
  /** The device's name and owner; null when the device is gone. */
  device(deviceId: number): Promise<{
    readonly name: string
    readonly ownerUserId: string | null
    /** What the phone's app does with media still being made (`push/late-media.ts`); absent = it waits. */
    readonly lateMedia?: TargetLateMedia
  } | null>
  /** One test push to the device behind a target. */
  test(deviceId: number): Promise<{ readonly success: boolean; readonly error?: string }>
}

function refuse(): never {
  throw new Error(APP_TARGET_MANAGED_REASON)
}

/**
 * The `dominevo-app` targets as `integration-instances`: one per push registration that gets
 * notifications (a phone registered for calls only, D1337, has none), COMPUTED on
 * every read. Nothing is stored, so a registration that goes (unregister, removal hook) takes its
 * target with it and the two can never disagree.
 */
export function buildAppTargetInstances(
  ports: AppTargetInstancePorts,
): IIntegrationInstancesProvider {
  /** One instance of a registration; a lookup that throws skips that phone, never every phone. */
  async function instanceOf(deviceId: number): Promise<IntegrationInstance | null> {
    try {
      const device = await ports.device(deviceId)
      if (device === null) return null
      return {
        id: appTargetId(deviceId),
        name: device.name,
        configured: true,
        enabled: true,
        kind: DOMINEVO_APP_KIND,
        // Derived from the push registration: nothing to edit, and the registration owns its end.
        allows: { edit: false, delete: false },
        formValues: {
          ...(device.ownerUserId === null ? {} : { [TARGET_OWNER_KEY]: device.ownerUserId }),
          ...(device.lateMedia === undefined ? {} : { [TARGET_LATE_MEDIA_KEY]: device.lateMedia }),
        },
      }
    } catch (err: unknown) {
      ports.logger.warn('dominevo-app target skipped: the device could not be read', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }

  async function all(): Promise<readonly IntegrationInstance[]> {
    const out: IntegrationInstance[] = []
    for (const deviceId of await ports.registrations()) {
      const instance = await instanceOf(deviceId)
      if (instance !== null) out.push(instance)
    }
    return out
  }

  const inner: IIntegrationInstancesProvider = {
    describe: async () => ({
      role: 'services',
      instanceMode: 'multiple',
      kind: DOMINEVO_APP_KIND,
      canTest: true,
      kinds: [
        {
          id: DOMINEVO_APP_KIND,
          label: 'Dominevo app',
          functionCap: NOTIFICATION_OUTPUT_CAP,
          role: 'services',
          canTest: true,
          creatable: false,
          ...logoOf(DOMINEVO_APP_KIND),
        },
      ],
    }),
    instanceFormSchema: async () => ({ sections: [] }),
    listInstances: async () => all(),
    getInstance: async ({ id }) => {
      const deviceId = deviceIdOfAppTarget(id)
      if (deviceId === null || !(await ports.registrations()).includes(deviceId)) return null
      return instanceOf(deviceId)
    },
    createInstance: async () => refuse(),
    updateInstance: async () => refuse(),
    setInstanceEnabled: async () => refuse(),
    deleteInstance: async () => refuse(),
    testInstance: async ({ id }) => {
      const deviceId = id === null ? null : deviceIdOfAppTarget(id)
      if (deviceId === null) {
        return {
          success: false,
          status: 'unsupported',
          error: 'a draft app target cannot be tested',
        }
      }
      const result = await ports.test(deviceId)
      return result.success
        ? { success: true, status: 'validated' }
        : {
            success: false,
            status: 'inconclusive',
            error: result.error ?? 'the push was not sent',
          }
    },
  }
  return scopeInstancesToCaller(inner, ports.logger, { userScoped: true })
}
