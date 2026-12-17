/**
 * device-manager's side of `repointDeviceReferences`: move everything that
 * refers to device `from` onto device `to` BEFORE `from` is removed (planning#1204).
 *
 * Every `device-removal-hook` implementer is asked through its own
 * `repointDeviceReferences` — the registry the delete fans out to, concurrently,
 * bounded by a timeout, modelled on `getDeviceUse`. An implementer that throws,
 * times out or answers `failed` is reported `failed`; one without the method is
 * `not-implemented`. Never absent, never an empty list standing in for an unknown
 * one (D315, D393). device-manager adds its OWN stores through the same report:
 * the cameras' linked-device lists and the parent's primary child.
 *
 * A re-point never copies per-device settings: they are cleared with the removed
 * device (D865), so the report names the scopes that will be lost.
 */
import {
  type DeviceRepointedReference,
  type DeviceRepointReport,
  type DeviceUseProvider,
  errMsg,
  type IScopedLogger,
  StaleStampError,
} from '@dominevo/types'
import { isCapMethodAbsent } from '@dominevo/types/addon'
import {
  applyLinkedDevicesPatch,
  LINKED_IDS_CONFIG_KEY,
  LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY,
  LINKED_NOTIFICATION_SHOWN_CONFIG_KEY,
  LINKED_TRACKED_IDS_CONFIG_KEY,
  linkedDevicesStamp,
} from './device-linked-devices.js'
import type { ProviderContext } from './device-provider-context.js'
import {
  DEVICE_REMOVAL_HOOK_CAP,
  type RemovalHookApi,
  type SettingsScopeAccess,
} from './device-removal-hooks.js'

/** How long one implementer has to answer. */
export const DEVICE_REPOINT_TIMEOUT_MS = 10_000

/** The pseudo-provider that names device-manager's own stores in the report. */
export const DEVICE_MANAGER_REPOINT_OWNER = 'device-manager'

/**
 * Owners whose answer a fold needs before it removes the child: what they hold
 * would otherwise be deleted with the device, or left pointing at nothing.
 * `apply` (the fold) refuses while one of them is `failed` or `not-implemented`.
 */
export const REPOINT_REQUIRED: readonly string[] = [
  DEVICE_MANAGER_REPOINT_OWNER,
  'core-blocks',
  'pipeline-analytics',
  'export-hap',
  'export-alexa',
  'export-google',
  'homeassistant-export',
  'export-onvif',
]

export interface DeviceRepointDeps {
  readonly api: RemovalHookApi | undefined
  readonly logger: IScopedLogger
  /** Which addons keep per-device settings: the ones a re-point cannot carry over. */
  readonly settings: SettingsScopeAccess | undefined
  readonly timeoutMs?: number
}

interface ProviderAnswer {
  readonly provider: DeviceUseProvider
  readonly references: readonly DeviceRepointedReference[]
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

async function ask(
  api: RemovalHookApi,
  addonId: string,
  input: { readonly from: number; readonly to: number; readonly dryRun: boolean },
  timeoutMs: number,
  logger: IScopedLogger,
): Promise<ProviderAnswer> {
  try {
    const result = await withTimeout(
      api.deviceRemovalHook.repointDeviceReferences.mutate({
        addonId,
        fromDeviceId: input.from,
        toDeviceId: input.to,
        dryRun: input.dryRun,
      }),
      timeoutMs,
    )
    if (result.read === 'failed') {
      logger.warn('device re-point: an owner could not read', {
        tags: { deviceId: input.from },
        meta: { addonId, to: input.to, error: result.error },
      })
      return {
        provider: { addonId, read: 'failed', error: result.error ?? 'the provider could not read' },
        references: [],
      }
    }
    for (const ref of result.references) {
      logRepoint(logger, input.from, input.to, input.dryRun, ref)
    }
    return { provider: { addonId, read: 'ok', error: null }, references: result.references }
  } catch (err: unknown) {
    if (isCapMethodAbsent(err)) {
      logger.warn('device re-point: an owner does not implement re-pointing', {
        tags: { deviceId: input.from },
        meta: { addonId, to: input.to },
      })
      return { provider: { addonId, read: 'not-implemented', error: null }, references: [] }
    }
    logger.warn('device re-point: an owner did not answer', {
      tags: { deviceId: input.from },
      meta: { addonId, to: input.to, error: errMsg(err) },
    })
    return { provider: { addonId, read: 'failed', error: errMsg(err) }, references: [] }
  }
}

function logRepoint(
  logger: IScopedLogger,
  from: number,
  to: number,
  dryRun: boolean,
  ref: DeviceRepointedReference,
): void {
  if (dryRun) return
  const line =
    ref.outcome === 'cannot-repoint'
      ? 'device re-point: a reference cannot be re-pointed'
      : 'device re-point: a reference was re-pointed'
  logger.info(line, {
    tags: { deviceId: from },
    meta: { to, owner: ref.owner, kind: ref.kind, refId: ref.refId, outcome: ref.outcome },
  })
}

/** `list` with `from` replaced by `to`; `merged` when `to` was already there. */
function replaced(
  list: readonly number[],
  from: number,
  to: number,
  self: number,
): { readonly next: readonly number[]; readonly merged: boolean } {
  const without = list.filter((id) => id !== from)
  if (to === self || without.includes(to)) return { next: without, merged: true }
  return {
    next: [...without.slice(0, list.indexOf(from)), to, ...without.slice(list.indexOf(from))],
    merged: false,
  }
}

function idList(blob: Record<string, unknown>, key: string): readonly number[] {
  const raw = blob[key]
  if (!Array.isArray(raw)) return []
  return raw.filter((n): n is number => typeof n === 'number' && Number.isInteger(n))
}

const LINK_LIST_KEYS: readonly { readonly key: string; readonly label: string }[] = [
  { key: LINKED_IDS_CONFIG_KEY, label: 'linked devices' },
  { key: LINKED_TRACKED_IDS_CONFIG_KEY, label: 'tracked events' },
  { key: LINKED_NOTIFICATION_SHOWN_CONFIG_KEY, label: 'shown in notifications' },
  { key: LINKED_NOTIFICATION_HIDDEN_CONFIG_KEY, label: 'hidden in notifications' },
]

function ownReference(
  refId: string,
  label: string,
  outcome: DeviceRepointedReference['outcome'],
  detail: string,
): DeviceRepointedReference {
  return {
    kind: 'device-link',
    owner: DEVICE_MANAGER_REPOINT_OWNER,
    refId,
    label,
    outcome,
    detail,
  }
}

/**
 * The cameras' linked-device lists (picks, tracked-event opt-in, notification
 * choices) that name `from`. One write per camera through the linked-devices
 * write path with the stamp it read; a stamp that moved meanwhile is reported
 * `cannot-repoint` (run it again), never overwritten.
 */
async function repointLinkedLists(
  pctx: ProviderContext,
  from: number,
  to: number,
  dryRun: boolean,
): Promise<readonly DeviceRepointedReference[]> {
  const logger = pctx.host.ctx.logger
  const out: DeviceRepointedReference[] = []
  const ids = await pctx.settings.listDeviceStoreIds()
  for (const cameraId of ids) {
    if (cameraId === from) continue
    const blob = await pctx.settings.readDeviceStore(cameraId)
    const hits = LINK_LIST_KEYS.filter(({ key }) => idList(blob, key).includes(from))
    if (hits.length === 0) continue
    const label = `Linked devices of device ${cameraId}`
    if (dryRun) {
      out.push(
        ownReference(String(cameraId), label, 'would-repoint', hits.map((h) => h.label).join(', ')),
      )
      continue
    }
    try {
      const patch: Record<string, unknown> = {}
      let merged = false
      for (const { key } of hits) {
        const result = replaced(idList(blob, key), from, to, cameraId)
        merged = merged || result.merged
        patch[key] = [...result.next]
      }
      await applyLinkedDevicesPatch(pctx, cameraId, patch, linkedDevicesStamp(blob))
      out.push(
        ownReference(
          String(cameraId),
          label,
          merged ? 'merged' : 'repointed',
          hits.map((h) => h.label).join(', '),
        ),
      )
    } catch (err: unknown) {
      const stale = err instanceof StaleStampError
      logger.warn('device re-point: the linked devices of a camera were not re-pointed', {
        tags: { deviceId: cameraId },
        meta: { from, to, stale, error: errMsg(err) },
      })
      out.push(
        ownReference(
          String(cameraId),
          label,
          'cannot-repoint',
          stale ? 'the list changed while it was being moved — run it again' : errMsg(err),
        ),
      )
    }
  }
  return out
}

/** The parent's own pick of a child entity: it names the folded child, so it is cleared. */
async function repointPrimaryChild(
  pctx: ProviderContext,
  from: number,
  to: number,
  dryRun: boolean,
): Promise<readonly DeviceRepointedReference[]> {
  const rows = await pctx.metaStore.rows.getMany([from, to])
  const child = rows.get(from)
  const parent = rows.get(to)
  if (child === undefined || parent === undefined) return []
  const pick = parent.meta.primaryChildEntityId
  if (pick === undefined || pick === null || pick !== child.meta.stableId) return []
  const label = `Primary child of device ${to}`
  if (dryRun)
    return [
      ownReference(String(to), label, 'would-repoint', 'cleared: the parent becomes the device'),
    ]
  await pctx.metaStore.withMetaWriteLock(async () => {
    await pctx.metaStore.rows.patch(to, { primaryChildEntityId: null })
  })
  return [ownReference(String(to), label, 'repointed', 'cleared: the parent becomes the device')]
}

async function ownStores(
  pctx: ProviderContext,
  from: number,
  to: number,
  dryRun: boolean,
): Promise<ProviderAnswer> {
  try {
    const links = await repointLinkedLists(pctx, from, to, dryRun)
    const primary = await repointPrimaryChild(pctx, from, to, dryRun)
    return {
      provider: { addonId: DEVICE_MANAGER_REPOINT_OWNER, read: 'ok', error: null },
      references: [...links, ...primary],
    }
  } catch (err: unknown) {
    pctx.host.ctx.logger.warn('device re-point: device-manager stores could not be read', {
      tags: { deviceId: from },
      meta: { to, error: errMsg(err) },
    })
    return {
      provider: { addonId: DEVICE_MANAGER_REPOINT_OWNER, read: 'failed', error: errMsg(err) },
      references: [],
    }
  }
}

/** The addons holding per-device settings of `from`, which are cleared with it. */
export async function lostSettings(
  access: SettingsScopeAccess | undefined,
  from: number,
): Promise<readonly string[]> {
  if (access === undefined) return ['unknown: the settings store is not reachable']
  const scopes = await access.list()
  return [...new Set(scopes.filter((s) => s.deviceId === from).map((s) => s.addonId))]
}

export async function repointDeviceReferences(
  pctx: ProviderContext,
  deps: DeviceRepointDeps,
  input: { readonly fromDeviceId: number; readonly toDeviceId: number; readonly dryRun: boolean },
): Promise<DeviceRepointReport> {
  const api = deps.api
  if (api === undefined) throw new Error('device re-point: no api on this context')
  const { fromDeviceId: from, toDeviceId: to, dryRun } = input
  if (from === to) throw new Error('device re-point: a device cannot be re-pointed onto itself')
  // Failing to enumerate the implementers throws: an empty answer would read as "nothing to move".
  const listed = await api.addons.listCapabilityProviders.query({
    capName: DEVICE_REMOVAL_HOOK_CAP,
  })
  const timeoutMs = deps.timeoutMs ?? DEVICE_REPOINT_TIMEOUT_MS
  const [own, ...answers] = await Promise.all([
    ownStores(pctx, from, to, dryRun),
    ...listed.map((p) => ask(api, p.addonId, { from, to, dryRun }, timeoutMs, deps.logger)),
  ])
  const all = own === undefined ? answers : [own, ...answers]
  const references = all.flatMap((a) => a.references)
  const settingsLost = await lostSettings(deps.settings, from).catch((err: unknown) => {
    deps.logger.warn('device re-point: the settings of the source could not be listed', {
      tags: { deviceId: from },
      meta: { error: errMsg(err) },
    })
    return [`unknown: ${errMsg(err)}`]
  })
  return {
    from,
    to,
    dryRun,
    providers: all.map((a) => a.provider),
    references,
    settingsLost: [...settingsLost],
    externalIdentityChange: references
      .filter((r) => r.kind === 'export' && r.outcome !== 'cannot-repoint')
      .map((r) => `${r.owner}: ${r.label}`),
  }
}
