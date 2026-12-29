/**
 * Durable storage for the actions the operator authors here (`internal:<uuid>`)
 * and for the links between cameras and actions.
 *
 * Both are `core-blocks` record kinds. An action declared by an addon is NOT
 * stored: the `actions` surface asks the `action-source` providers live (D3).
 *
 * @durable class=config owner=core-blocks
 *   write="the operator creates / edits / deletes an internal action, or picks a camera's links"
 *   retention="operator delete only; a camera's links go with the camera (deviceRemoval 'delete')"
 */
import { randomUUID } from 'node:crypto'
import {
  type ActionEntry,
  ActionError,
  type ActionInput,
  CORE_BLOCKS_ADDON_ID,
  canonicalStoredStepTargets,
  IDLE_ACTION_STATUS,
  INTERNAL_ACTION_PREFIX,
  type IScopedLogger,
  internalActionId,
  isInternalActionId,
  normalizeTags,
  type RecordKindHandle,
  repointDeviceIds,
  StaleStampError,
} from '@dominevo/types'
import { KeyedSerialiser } from '../shared/serialise-per-key.js'
import { type ActionLinksRowBody, type ActionRowBody, ActionRowBodySchema } from './record-kinds.js'

/** What a camera's links row says, with its absent fields read as empty. */
export interface LinksState {
  readonly actionIds: readonly string[]
  readonly notificationHiddenActionIds: readonly string[]
  readonly updatedAt: number
}

/** One internal action whose steps name the device being re-pointed. */
export interface ActionStepsRepoint {
  readonly actionId: string
  readonly name: string
  /**
   * `repointed` once written (never on a dry run); `unreadable` when the rewritten body would not
   * parse; `changed-meanwhile` when the action was edited (or removed) between the scan and the write.
   */
  readonly outcome: 'would-repoint' | 'repointed' | 'unreadable' | 'changed-meanwhile'
  readonly detail: string
}

/** The camera's action links moved onto another camera. */
export interface LinksRepoint {
  readonly outcome: 'would-repoint' | 'repointed'
  readonly moved: number
}

/** What one read of the internal actions found. */
export interface ActionRowsRead {
  readonly entries: ActionEntry[]
  /** Rows that do not parse: no steps, and the reason in `unreadable`. */
  readonly unreadable: ActionEntry[]
  readonly complete: boolean
}

export interface ActionsStoreOptions {
  readonly actions: RecordKindHandle<ActionRowBody>
  readonly links: RecordKindHandle<ActionLinksRowBody>
  readonly logger?: IScopedLogger
  readonly now?: () => number
  readonly newId?: () => string
}

/** The stored `tags` of a write: normalised, and absent when there are none. */
function tagsBody(tags: readonly string[] | undefined): { tags?: string[] } {
  const normalized = normalizeTags(tags ?? [])
  return normalized.length === 0 ? {} : { tags: normalized }
}

/** The stored hidden list: absent when empty, so a row never written with it stays as it was. */
function hiddenBody(ids: readonly string[]): { notificationHiddenActionIds?: string[] } {
  return ids.length === 0 ? {} : { notificationHiddenActionIds: [...ids] }
}

function uuidOf(actionId: string): string {
  return actionId.slice(INTERNAL_ACTION_PREFIX.length)
}

export class ActionsStore {
  private readonly actions: RecordKindHandle<ActionRowBody>
  private readonly links: RecordKindHandle<ActionLinksRowBody>
  private readonly logger: IScopedLogger | undefined
  private readonly now: () => number
  private readonly serial = new KeyedSerialiser()
  private readonly newId: () => string

  constructor(options: ActionsStoreOptions) {
    this.actions = options.actions
    this.links = options.links
    this.logger = options.logger
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
  }

  private static entryOf(id: string, body: ActionRowBody): ActionEntry {
    return {
      id: internalActionId(id),
      name: body.name,
      addonId: CORE_BLOCKS_ADDON_ID,
      source: 'internal',
      readOnly: false,
      steps: body.steps,
      ...(body.variables === undefined ? {} : { variables: body.variables }),
      ...(body.minDelaySec === undefined || body.minDelaySec === 0
        ? {}
        : { minDelaySec: body.minDelaySec }),
      ...(body.runMode === undefined ? {} : { runMode: body.runMode }),
      ...(body.tags === undefined || body.tags.length === 0 ? {} : { tags: body.tags }),
      status: IDLE_ACTION_STATUS,
    }
  }

  /**
   * A stored row is served with its steps only while it still parses. A row written
   * under an older step shape (a `cap` step, from before steps were stored by action
   * id) never reaches a run: it is logged and listed with the reason in place of its
   * steps, and stays on disk until the operator saves the action again from the editor, which
   * overwrites it without reading its steps (`update`).
   */
  private readable(id: string, data: unknown): ActionEntry {
    const parsed = ActionRowBodySchema.safeParse(withCanonicalStepTargets(data))
    if (parsed.success) return ActionsStore.entryOf(id, parsed.data)
    const reason = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    this.logger?.warn(
      'internal action not usable — its stored body no longer parses; save it again',
      {
        meta: { actionId: internalActionId(id), reason },
      },
    )
    return {
      id: internalActionId(id),
      name: storedName(data) ?? internalActionId(id),
      addonId: CORE_BLOCKS_ADDON_ID,
      source: 'internal',
      readOnly: false,
      unreadable: reason,
      status: IDLE_ACTION_STATUS,
    }
  }

  async list(): Promise<ActionEntry[]> {
    return (await this.read()).entries
  }

  /** The readable rows, whether that is every row there is, and the ones that do not parse. */
  async read(): Promise<ActionRowsRead> {
    const entries: ActionEntry[] = []
    const unreadable: ActionEntry[] = []
    let cursor: string | undefined
    do {
      const page = await this.actions.query({ ...(cursor === undefined ? {} : { cursor }) })
      for (const row of page.records) {
        const entry = this.readable(row.id, row.data)
        if (entry.unreadable === undefined) entries.push(entry)
        else unreadable.push(entry)
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return { entries, unreadable, complete: unreadable.length === 0 }
  }

  async get(actionId: string): Promise<ActionEntry | null> {
    if (!isInternalActionId(actionId)) return null
    const row = await this.actions.get(uuidOf(actionId))
    if (row === null) return null
    const entry = this.readable(row.id, row.data)
    return entry.unreadable === undefined ? entry : null
  }

  /** Why the row stored under this id cannot be used, or null when it can (or there is none). */
  async unreadableReason(actionId: string): Promise<string | null> {
    if (!isInternalActionId(actionId)) return null
    const row = await this.actions.get(uuidOf(actionId))
    return row === null ? null : (this.readable(row.id, row.data).unreadable ?? null)
  }

  /** Whether a row is stored under this id, readable or not. */
  async exists(actionId: string): Promise<boolean> {
    if (!isInternalActionId(actionId)) return false
    return (await this.actions.get(uuidOf(actionId))) !== null
  }

  async create(input: ActionInput): Promise<ActionEntry> {
    const id = this.newId()
    const at = this.now()
    const body: ActionRowBody = {
      name: input.name,
      steps: input.steps,
      ...(input.variables === undefined ? {} : { variables: input.variables }),
      ...(input.minDelaySec === undefined || input.minDelaySec === 0
        ? {}
        : { minDelaySec: input.minDelaySec }),
      ...(input.runMode === undefined ? {} : { runMode: input.runMode }),
      ...tagsBody(input.tags),
      createdAt: at,
      updatedAt: at,
    }
    await this.actions.put({ id, data: body })
    return ActionsStore.entryOf(id, body)
  }

  async update(actionId: string, input: ActionInput): Promise<ActionEntry> {
    return this.serial.run(`action:${uuidOf(actionId)}`, () => this.updateRow(actionId, input))
  }

  private async updateRow(actionId: string, input: ActionInput): Promise<ActionEntry> {
    const existing = isInternalActionId(actionId) ? await this.actions.get(uuidOf(actionId)) : null
    if (existing === null) throw new ActionError('not-found', `no internal action "${actionId}"`)
    const body: ActionRowBody = {
      name: input.name,
      steps: input.steps,
      ...(input.variables === undefined ? {} : { variables: input.variables }),
      ...(input.minDelaySec === undefined || input.minDelaySec === 0
        ? {}
        : { minDelaySec: input.minDelaySec }),
      ...(input.runMode === undefined ? {} : { runMode: input.runMode }),
      ...tagsBody(input.tags),
      createdAt: existing.data.createdAt,
      updatedAt: this.now(),
    }
    await this.actions.put({ id: existing.id, data: body })
    return ActionsStore.entryOf(existing.id, body)
  }

  /** Replace the tags of an internal action; its steps and `updatedAt` are left as they are. */
  async setTags(actionId: string, tags: readonly string[]): Promise<void> {
    return this.serial.run(`action:${uuidOf(actionId)}`, () => this.setTagsRow(actionId, tags))
  }

  private async setTagsRow(actionId: string, tags: readonly string[]): Promise<void> {
    const existing = isInternalActionId(actionId) ? await this.actions.get(uuidOf(actionId)) : null
    if (existing === null) throw new ActionError('not-found', `no internal action "${actionId}"`)
    const { tags: _previous, ...rest } = existing.data
    await this.actions.put({ id: existing.id, data: { ...rest, ...tagsBody(tags) } })
  }

  /** Replace the tag ids of an internal action (D1089); everything else is left as it is. */
  async setTagIds(actionId: string, tagIds: readonly string[]): Promise<void> {
    return this.serial.run(`action:${uuidOf(actionId)}`, () => this.setTagIdsRow(actionId, tagIds))
  }

  private async setTagIdsRow(actionId: string, tagIds: readonly string[]): Promise<void> {
    const existing = isInternalActionId(actionId) ? await this.actions.get(uuidOf(actionId)) : null
    if (existing === null) throw new ActionError('not-found', `no internal action "${actionId}"`)
    const { tagIds: _previous, ...rest } = existing.data
    const unique = [...new Set(tagIds)]
    await this.actions.put({
      id: existing.id,
      data: unique.length === 0 ? rest : { ...rest, tagIds: unique },
    })
  }

  async delete(actionId: string): Promise<boolean> {
    if (!isInternalActionId(actionId)) return false
    return this.actions.delete(uuidOf(actionId))
  }

  /**
   * Re-point the device ids the steps of every internal action name, `from` to `to` (planning#1204).
   * A step's `devices` target and a notification button are rewritten; a body that would no longer
   * parse is left as it is and reported `unreadable`. A dry run writes nothing. `selects` limits the
   * move to the actions (by id) it accepts.
   */
  async repointStepDevices(
    from: number,
    to: number,
    dryRun: boolean,
    selects: (actionId: string) => boolean = () => true,
  ): Promise<readonly ActionStepsRepoint[]> {
    const out: ActionStepsRepoint[] = []
    let cursor: string | undefined
    do {
      const page = await this.actions.query({ ...(cursor === undefined ? {} : { cursor }) })
      for (const listed of page.records) {
        if (!selects(internalActionId(listed.id))) continue
        if (!repointDeviceIds(canonicalStoredStepTargets(listed.data.steps), from, to).changed) {
          continue
        }
        if (dryRun) {
          out.push(this.repointedRow(listed.id, listed.data.name, 'would-repoint', from, to))
          continue
        }
        // Read again under the action's own serialisation and write only the row that was read: an
        // edit that landed after the scan page was read must not be overwritten (D49).
        out.push(
          await this.serial.run(`action:${listed.id}`, async () => {
            const row = await this.actions.get(listed.id)
            const actionId = internalActionId(listed.id)
            if (row === null || JSON.stringify(row.data) !== JSON.stringify(listed.data)) {
              return {
                actionId,
                name: listed.data.name,
                outcome: 'changed-meanwhile' as const,
                detail: 'the action was edited while it was being re-pointed: re-point it yourself',
              }
            }
            const steps = repointDeviceIds(canonicalStoredStepTargets(row.data.steps), from, to)
            if (!steps.changed)
              return this.repointedRow(row.id, row.data.name, 'repointed', from, to)
            const parsed = ActionRowBodySchema.safeParse({
              ...row.data,
              steps: steps.value,
              updatedAt: nextStamp(row.data.updatedAt, this.now()),
            })
            if (!parsed.success) {
              return {
                actionId,
                name: row.data.name,
                outcome: 'unreadable' as const,
                detail: parsed.error.issues[0]?.message ?? 'the rewritten steps do not parse',
              }
            }
            await this.actions.put({ id: row.id, data: parsed.data })
            return this.repointedRow(row.id, row.data.name, 'repointed', from, to)
          }),
        )
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return out
  }

  private repointedRow(
    id: string,
    name: string,
    outcome: 'would-repoint' | 'repointed',
    from: number,
    to: number,
  ): ActionStepsRepoint {
    return {
      actionId: internalActionId(id),
      name,
      outcome,
      detail: `device ${from} became ${to} in its steps`,
    }
  }

  /**
   * Move the actions camera `from` links onto camera `to`, merged with the ones it already links.
   * Null when `from` links nothing. The save carries `to`'s stamp, so a concurrent edit refuses it.
   * `leaves` also empties the links of `from`: a fold leaves them to die with the child it removes,
   * but the parent of a device that goes back stays, and would keep a second copy.
   */
  async repointLinks(
    from: number,
    to: number,
    dryRun: boolean,
    leaves = false,
  ): Promise<LinksRepoint | null> {
    const source = await this.linksStateOf(from)
    if (source.actionIds.length === 0) return null
    const target = await this.linksStateOf(to)
    const moved = source.actionIds.filter((id) => !target.actionIds.includes(id)).length
    if (dryRun) return { outcome: 'would-repoint', moved }
    await this.setLinks(to, [...target.actionIds, ...source.actionIds], target.updatedAt, [
      ...target.notificationHiddenActionIds,
      ...source.notificationHiddenActionIds,
    ])
    if (leaves) await this.setLinks(from, [], source.updatedAt, [])
    return { outcome: 'repointed', moved }
  }

  /** The action ids a camera links (possibly dangling: the caller joins them with the live list). */
  async linksOf(deviceId: number): Promise<readonly string[]> {
    const row = await this.links.get(String(deviceId))
    return row === null ? [] : row.data.actionIds
  }

  /** The camera's links with the stamp a save must carry (D1098): 0 when nothing was written. */
  async linksStateOf(deviceId: number): Promise<LinksState> {
    const row = await this.links.get(String(deviceId))
    return row === null
      ? { actionIds: [], notificationHiddenActionIds: [], updatedAt: 0 }
      : {
          actionIds: row.data.actionIds,
          notificationHiddenActionIds: row.data.notificationHiddenActionIds ?? [],
          updatedAt: row.data.updatedAt ?? 0,
        }
  }

  /**
   * Drop `actionId` from every camera that links it. The camera keeps its row, empty, so its stamp
   * only ever moves forward. Each camera is read again under its own serialisation, so a save of
   * that camera's links in flight is not overwritten by the page this scan read earlier.
   */
  async unlinkAction(actionId: string): Promise<number> {
    let touched = 0
    let cursor: string | undefined
    do {
      const page = await this.links.query({ ...(cursor === undefined ? {} : { cursor }) })
      for (const listed of page.records) {
        if (!listed.data.actionIds.includes(actionId)) continue
        const changed = await this.serial.run(`links:${listed.id}`, async () => {
          const row = await this.links.get(listed.id)
          if (row === null || !row.data.actionIds.includes(actionId)) return false
          await this.links.put({
            id: row.id,
            ...(row.deviceId === null ? {} : { deviceId: row.deviceId }),
            data: {
              actionIds: row.data.actionIds.filter((id) => id !== actionId),
              ...hiddenBody(
                (row.data.notificationHiddenActionIds ?? []).filter((id) => id !== actionId),
              ),
              updatedAt: nextStamp(row.data.updatedAt ?? 0, this.now()),
            },
          })
          return true
        })
        if (changed) touched += 1
      }
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return touched
  }

  /**
   * Replace a camera's links. The save carries the stamp it read (D1098): links changed since
   * are refused by name. Read, check and write are one serialised step per camera, so two saves
   * that read the same stamp cannot both pass. An empty list keeps its row, so the stamp survives.
   */
  async setLinks(
    deviceId: number,
    actionIds: readonly string[],
    expectedUpdatedAt: number,
    notificationHiddenActionIds?: readonly string[],
  ): Promise<LinksState> {
    return this.serial.run(`links:${deviceId}`, async () => {
      const before = await this.linksStateOf(deviceId)
      const stored = before.updatedAt
      if (stored !== expectedUpdatedAt) {
        throw new StaleStampError(
          `the action links of device ${deviceId}`,
          stored,
          expectedUpdatedAt,
        )
      }
      const unique = [...new Set(actionIds)]
      // A write without the list leaves it as stored; an action this write drops leaves it too.
      const hidden = [
        ...new Set(notificationHiddenActionIds ?? before.notificationHiddenActionIds),
      ].filter((id) => unique.includes(id))
      const updatedAt = nextStamp(stored, this.now())
      await this.links.put({
        id: String(deviceId),
        deviceId,
        data: { actionIds: unique, ...hiddenBody(hidden), updatedAt },
      })
      return { actionIds: unique, notificationHiddenActionIds: hidden, updatedAt }
    })
  }
}

/** The name of a row that does not parse, when it still has one that can be shown. */
function storedName(data: unknown): string | null {
  const name = data !== null && typeof data === 'object' ? Reflect.get(data, 'name') : null
  return typeof name === 'string' && name.length > 0 && name.length <= 120 ? name : null
}

/** A stored row with any retired device type (D1033) in its step targets rewritten to its canonical one. */
function withCanonicalStepTargets(data: unknown): unknown {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return data
  const steps = Reflect.get(data, 'steps')
  return steps === undefined ? data : { ...data, steps: canonicalStoredStepTargets(steps) }
}

/** The stamp of a write: strictly above the stored one, so two writes in one millisecond differ. */
function nextStamp(stored: number, now: number): number {
  return Math.max(stored + 1, now)
}
