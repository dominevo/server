/**
 * What the personal devices answer to a device re-point (planning#1301): a phone that is one of
 * several records of the same phone hands everything that pointed at it to the survivor, BEFORE the
 * duplicate is removed. The references are the phone's mutes, its walkie do-not-disturb, the doorbell
 * call lists that name it, the watches paired with it and its saved stays. The push registration moves through its
 * own service, and the pending watch pairing grants of the duplicate end with it (five minutes).
 *
 * Every move leaves nothing behind on the duplicate, so a second pass finds nothing to move, and a
 * refusal (another user, a watch, a target that is no personal device) moves nothing at all.
 */
import type {
  DeviceRepointedReference,
  DeviceRepointResult,
  IDeviceRemovalHookProvider,
  IScopedLogger,
} from '@dominevo/types'
import type { DoorbellCallSettingsStore } from './call/doorbell-call-settings.js'
import type { PhoneMuteStore } from './notify/phone-mutes.js'
import type { PersonalDeviceHandle } from './personal-device-ports.js'
import type { StayRecorder } from './stays/stay-recorder.js'
import type { WalkieDndStore } from './walkie/walkie-dnd-store.js'

const OWNER = 'provider-personal-devices'

/** Who owns a record now, and since when it is not its former owner's (null = it had no other). */
export interface RecordOwnership {
  readonly userId: string | null
  readonly since: number | null
}

export interface PhoneRepointDeps {
  readonly logger: IScopedLogger
  handles(): readonly PersonalDeviceHandle[]
  handle(deviceId: number): PersonalDeviceHandle | null
  /** As device-manager holds it now; throws when it cannot be read. */
  ownership(deviceId: number): Promise<RecordOwnership>
  readonly mutes: Pick<PhoneMuteStore, 'merge'>
  readonly dnd: Pick<WalkieDndStore, 'moveTo'>
  readonly callLists: Pick<DoorbellCallSettingsStore, 'repointRecipient'>
  readonly stays: Pick<StayRecorder, 'moveTo'>
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Why this pair may not be folded, or null. */
function refusalOf(
  source: PersonalDeviceHandle,
  target: PersonalDeviceHandle | null,
  owners: { readonly source: string | null; readonly target: string | null },
): string | null {
  if (target === null) return 'the target is not a personal device'
  const a = source.snapshot()
  const b = target.snapshot()
  if (a.kind === 'watch' || b.kind === 'watch') return 'a watch is never folded into a phone'
  if (a.pairedWith !== null || b.pairedWith !== null) return 'a paired device is never folded'
  if (a.kind !== b.kind) return 'the two records are not the same kind of device'
  // The owner now, not who registered the record: it may have been given to someone else since.
  if (owners.source !== owners.target) return 'the two records belong to different users'
  if (owners.source === null && a.userId !== b.userId) {
    return 'the two records have no owner and were registered by different users'
  }
  return null
}

/** The hook with the optional re-point answered. */
export type PhoneRepointHook = IDeviceRemovalHookProvider &
  Required<Pick<IDeviceRemovalHookProvider, 'repointDeviceReferences'>>

export function withPhoneRepoint(
  hook: IDeviceRemovalHookProvider,
  deps: PhoneRepointDeps,
): PhoneRepointHook {
  return {
    ...hook,
    repointDeviceReferences: async ({
      fromDeviceId,
      toDeviceId,
      dryRun,
    }): Promise<DeviceRepointResult> => {
      const source = deps.handle(fromDeviceId)
      // Not a personal device: this addon holds nothing that points at it.
      if (source === null) return { read: 'ok', error: null, references: [] }
      const references: DeviceRepointedReference[] = []
      const ref = (
        kind: DeviceRepointedReference['kind'],
        refId: string,
        label: string,
        outcome: DeviceRepointedReference['outcome'],
        detail: string,
      ): void => {
        references.push({ kind, owner: OWNER, refId, label, outcome, detail })
      }
      const moved = (outcome: 'repointed' | 'merged'): 'would-repoint' | 'repointed' | 'merged' =>
        dryRun ? 'would-repoint' : outcome
      let from: RecordOwnership
      let to: RecordOwnership
      try {
        from = await deps.ownership(fromDeviceId)
        to = await deps.ownership(toDeviceId)
      } catch (error: unknown) {
        deps.logger.warn('personal device not folded: the owner is not readable', {
          tags: { deviceId: fromDeviceId },
          meta: { to: toDeviceId, error: errorText(error) },
        })
        return { read: 'failed', error: errorText(error), references }
      }
      const refusal = refusalOf(source, deps.handle(toDeviceId), {
        source: from.userId,
        target: to.userId,
      })
      if (refusal !== null) {
        deps.logger.warn('personal device not folded', {
          tags: { deviceId: fromDeviceId },
          meta: { to: toDeviceId, reason: refusal },
        })
        ref('device-link', String(fromDeviceId), 'personal device', 'cannot-repoint', refusal)
        return { read: 'ok', error: null, references }
      }
      try {
        const mutes = await deps.mutes.merge(fromDeviceId, toDeviceId, dryRun)
        if (mutes !== 'none') {
          ref(
            'notification-mute',
            `mutes:${toDeviceId}`,
            'group mutes',
            moved(mutes),
            `${fromDeviceId} -> ${toDeviceId}`,
          )
        }
        const dnd = await deps.dnd.moveTo(fromDeviceId, toDeviceId, dryRun)
        if (dnd !== 'none') {
          ref(
            'notification-mute',
            `walkie-dnd:${toDeviceId}`,
            'walkie do-not-disturb',
            moved(dnd),
            `${fromDeviceId} -> ${toDeviceId}`,
          )
        }
        const stays = await deps.stays.moveTo(fromDeviceId, toDeviceId, dryRun, from.since)
        if (stays !== 'none') {
          ref(
            'device-link',
            `stays:${toDeviceId}`,
            'saved stays',
            moved(stays),
            `${fromDeviceId} -> ${toDeviceId}`,
          )
        }
        for (const move of await deps.callLists.repointRecipient(
          fromDeviceId,
          toDeviceId,
          dryRun,
        )) {
          ref(
            'device-link',
            `doorbell:${move.doorbellId}`,
            'doorbell call list',
            moved(move.outcome),
            `${fromDeviceId} -> ${toDeviceId}`,
          )
        }
        for (const watch of deps.handles()) {
          if (watch.snapshot().pairedWith !== fromDeviceId) continue
          if (!dryRun) await watch.repointPairedWith(toDeviceId)
          ref(
            'device-link',
            `watch:${watch.deviceId}`,
            'paired watch',
            moved('repointed'),
            `${fromDeviceId} -> ${toDeviceId}`,
          )
        }
      } catch (error: unknown) {
        deps.logger.warn('personal device references could not all be moved', {
          tags: { deviceId: fromDeviceId },
          meta: { to: toDeviceId, error: errorText(error) },
        })
        // What was written stays reported: a failure after earlier moves is partial.
        return { read: 'failed', error: errorText(error), references }
      }
      return { read: 'ok', error: null, references }
    },
  }
}
