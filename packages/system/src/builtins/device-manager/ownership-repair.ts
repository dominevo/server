/**
 * Gives a device without a valid integration the one it can only belong to (D1259), replacing the
 * boot backfill and the claim an integration's delete used to make.
 *
 * A pass is asked for (the hub came up, an addon came up, integrations changed, a device registered
 * without one), never timed. It starts over from what is stored, so running it again changes nothing.
 * The hub writes by itself only a day after its first report is on record, or as soon as an
 * administrator asks for the repair: until then the report can be read with nothing changed. While
 * it waits, each pass logs what the report says that no pass said before: the first one can run
 * before the addons are up.
 */
import {
  type DeviceOwnerIssue,
  type DeviceOwnershipRepairResult,
  type DeviceOwnershipReport,
  errMsg,
  type IDeviceManagerProvider,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { homeAddonOf } from './device-owner.js'
import type { OwnershipAlerts } from './ownership-alerts.js'
import {
  type OwnershipSurvey,
  type OwnershipSurveyDeps,
  surveyOwnership,
} from './ownership-survey.js'
import { deviceManagerRecordKinds, type OwnershipRepairBody } from './record-kinds.js'

/** How long the first report stands before the hub acts on it by itself. */
export const REPORT_FIRST_MS: number = 24 * 60 * 60_000

const START_ID = 'start'

/** What one repair is limited to; nothing = the whole hub. */
export type OwnershipRepairScope = Parameters<IDeviceManagerProvider['repairOwnership']>[0]

/** When the hub starts repairing by itself, across restarts. */
export class OwnershipRepairStart {
  constructor(private readonly kind: RecordKindHandle<OwnershipRepairBody>) {}

  static of(records: Pick<RecordsAccess, 'kind'>): OwnershipRepairStart {
    return new OwnershipRepairStart(records.kind(deviceManagerRecordKinds['ownership-repair']))
  }

  /** Null before the first report. */
  async read(): Promise<number | null> {
    return (await this.kind.get(START_ID))?.data.repairsFrom ?? null
  }

  async write(repairsFrom: number): Promise<void> {
    await this.kind.put({ id: START_ID, data: { repairsFrom } })
  }
}

export interface OwnershipRepairDeps extends OwnershipSurveyDeps {
  readonly start: Pick<OwnershipRepairStart, 'read' | 'write'>
  readonly alerts: Pick<OwnershipAlerts, 'tell'>
  readonly now?: () => number
}

type Repaired = Extract<DeviceOwnershipRepairResult, { status: 'answered' }>

export class OwnershipRepair {
  private tail: Promise<unknown> = Promise.resolve()
  private passQueued = false
  /** What the report was last logged to say of each device. */
  private readonly toldReport = new Map<number, string>()
  /** What was last logged about each device left alone. */
  private readonly toldLeft = new Map<number, string>()
  private readonly now: () => number

  constructor(private readonly deps: OwnershipRepairDeps) {
    this.now = deps.now ?? ((): number => Date.now())
  }

  /** Writes nothing. */
  async report(): Promise<DeviceOwnershipReport> {
    try {
      const survey = await surveyOwnership(this.deps)
      return {
        status: 'answered',
        repairsFrom: await this.deps.start.read(),
        checked: survey.checked,
        owned: survey.owned,
        byDeclaration: [...survey.byDeclaration].map(([addonId, devices]) => ({
          addonId,
          devices,
        })),
        issues: [...survey.issues],
      }
    } catch (err) {
      return { status: 'unreadable', reason: errMsg(err) }
    }
  }

  /** Asked for: by an administrator, or by the delete of an integration for its addon. */
  repair({
    addonId,
    unownedOnly,
  }: OwnershipRepairScope = {}): Promise<DeviceOwnershipRepairResult> {
    return this.serialized(async () => {
      const survey = await this.survey(addonId)
      if ('reason' in survey) return { status: 'unreadable', reason: survey.reason }
      if (unownedOnly === true) {
        return this.apply(survey.issues.filter((issue) => issue.problem === 'unowned'))
      }
      if (addonId === undefined) await this.deps.start.write(this.now())
      return this.apply(survey.issues)
    })
  }

  /** Queue one pass; a pass already queued (not started) absorbs this request. */
  requestPass(): void {
    if (this.passQueued) return
    this.passQueued = true
    void this.serialized(async () => {
      this.passQueued = false
      await this.pass()
    }).catch((err: unknown) => {
      this.deps.logger.warn('device ownership: the pass failed, the next change asks again', {
        meta: { error: errMsg(err) },
      })
    })
  }

  /** Resolves when everything queued has run. */
  async settled(): Promise<void> {
    await this.serialized(async () => undefined)
  }

  private async pass(): Promise<void> {
    // A start that cannot be read throws: the pass ends with nothing written.
    const repairsFrom = await this.deps.start.read()
    const survey = await this.survey()
    if ('reason' in survey) return
    if (repairsFrom === null) {
      await this.reportFirst(survey)
      return
    }
    if (this.now() < repairsFrom) {
      this.deps.logger.debug('device ownership: nothing changed, the first report stands', {
        meta: { repairsFrom: new Date(repairsFrom).toISOString() },
      })
      this.logReport(survey)
      return
    }
    const { left } = await this.apply(survey.issues)
    this.logLeft(left)
    await this.deps.alerts.tell(left)
  }

  private async reportFirst(survey: OwnershipSurvey): Promise<void> {
    const repairsFrom = this.now() + REPORT_FIRST_MS
    await this.deps.start.write(repairsFrom)
    this.deps.logger.info('device ownership: first report, nothing changed yet', {
      meta: {
        checked: survey.checked,
        owned: survey.owned,
        issues: survey.issues.length,
        repairsFrom: new Date(repairsFrom).toISOString(),
      },
    })
    this.logReport(survey)
  }

  /** Each device once per answer: an addon that came up since changes what is said of its devices. */
  private logReport(survey: OwnershipSurvey): void {
    for (const issue of survey.issues) {
      const said = JSON.stringify([issue.problem, issue.repair])
      if (this.toldReport.get(issue.deviceId) === said) continue
      this.toldReport.set(issue.deviceId, said)
      this.deps.logger.info('device ownership: a device has no valid integration', {
        tags: { deviceId: issue.deviceId },
        meta: { problem: issue.problem, had: issue.integrationId, repair: issue.repair },
      })
    }
  }

  private async apply(issues: readonly DeviceOwnerIssue[]): Promise<Repaired> {
    const assigned: Repaired['assigned'] = []
    const failed: Repaired['failed'] = []
    const created = new Map<string, Promise<string>>()
    for (const issue of issues) {
      if (issue.repair.kind === 'none') continue
      const { deviceId } = issue
      try {
        const integrationId =
          issue.repair.kind === 'assign'
            ? issue.repair.integrationId
            : await this.createOnce(created, issue.addonId)
        await this.deps.owners.assign(deviceId, integrationId)
        assigned.push({ deviceId, integrationId })
        this.deps.logger.info('device ownership: the device was given its integration', {
          tags: { deviceId, integrationId },
          meta: { problem: issue.problem, had: issue.integrationId },
        })
      } catch (err) {
        failed.push({ deviceId, error: errMsg(err) })
        this.deps.logger.warn('device ownership: the device was not given its integration', {
          tags: { deviceId },
          meta: { problem: issue.problem, error: errMsg(err) },
        })
      }
    }
    return {
      status: 'answered',
      assigned,
      failed,
      left: issues.filter((issue) => issue.repair.kind === 'none'),
    }
  }

  /** One integration per addon, asked for once even when it is refused. */
  private createOnce(created: Map<string, Promise<string>>, addonId: string): Promise<string> {
    const home = homeAddonOf(addonId)
    const running = created.get(home)
    if (running !== undefined) return running
    const run = this.create(addonId)
    created.set(home, run)
    return run
  }

  private async create(addonId: string): Promise<string> {
    const owner = await this.deps.owners.resolve({ addonId })
    if (owner.kind === 'none') throw new Error(`"${addonId}" no longer has integrations`)
    return owner.id
  }

  private async survey(addonId?: string): Promise<OwnershipSurvey | { readonly reason: string }> {
    try {
      return await surveyOwnership(this.deps, addonId)
    } catch (err) {
      const reason = errMsg(err)
      this.deps.logger.warn('device ownership: nothing was changed, the hub could not be read', {
        meta: { error: reason },
      })
      return { reason }
    }
  }

  /** Each device left alone is logged once per reason, not once per pass. */
  private logLeft(issues: readonly DeviceOwnerIssue[]): void {
    const present = new Set(issues.map((issue) => issue.deviceId))
    for (const id of this.toldLeft.keys()) if (!present.has(id)) this.toldLeft.delete(id)
    for (const issue of issues) {
      const reason = issue.repair.kind === 'none' ? issue.repair.reason : issue.repair.kind
      if (this.toldLeft.get(issue.deviceId) === reason) continue
      this.toldLeft.set(issue.deviceId, reason)
      this.deps.logger.warn('device ownership: the device stays without a valid integration', {
        tags: { deviceId: issue.deviceId },
        meta: { problem: issue.problem, had: issue.integrationId, reason },
      })
    }
  }

  private serialized<T>(run: () => Promise<T>): Promise<T> {
    const next = this.tail.then(run)
    this.tail = next.catch(() => undefined)
    return next
  }
}
