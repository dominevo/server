/**
 * Persistent discovery proposals (D994) — `discovery-proposals` record kind.
 *
 * One row per (addon, candidate stableId). A device seen again moves
 * `lastSeenAt` and refreshes the candidate, never `dismissed` and never
 * `firstSeenAt`. What of them is offered is decided at READ time
 * (`discovery-offers.ts`), so an adoption done by any other path hides the
 * proposal without a write.
 */
import {
  canonicalStoredDeviceType,
  DiscoveryProposalBodySchema,
  type DiscoveryProposal,
  type DiscoveryProposalBody,
  type RecordKindHandle,
  type RecordsAccess,
} from '@dominevo/types'
import { readAllRows } from '../../records/read-all-rows.js'
import { deviceManagerRecordKinds } from './record-kinds.js'

type CandidateOf = DiscoveryProposalBody['candidate']

/**
 * The integration, as an addon from before the typed field names it: inside the candidate's
 * configuration.
 */
export function untypedIntegrationOf(candidate: CandidateOf): string | undefined {
  const { integrationId, prefilledConfig } = candidate
  const untyped = prefilledConfig['integrationId']
  return integrationId === undefined && typeof untyped === 'string' && untyped !== ''
    ? untyped
    : undefined
}

/** Told about a stored proposal a read could not offer, and why. */
export type UnofferableProposalSink = (proposalId: string, reason: string) => void

/**
 * A stored proposal as the CURRENT schema reads it, or the reason it cannot be.
 * The records layer does not re-validate on read, so a candidate written before
 * its device type was retired (`hub`) would reach the adopt call and fail its
 * input schema there. A retired type that has a live alias is read as it
 * (`canonicalStoredDeviceType`); one without stays unknown and is not offered —
 * the provider writes a live candidate the next time it sees the device.
 *
 * A row from before the typed `integrationId` is read with it, so an update of the hub hides nothing
 * it had offered. The untyped one stays where it was: an addon not updated yet still reads it there.
 */
function readStoredProposal(
  data: DiscoveryProposalBody,
):
  | { readonly ok: true; readonly body: DiscoveryProposalBody }
  | { readonly ok: false; readonly reason: string } {
  const integrationId = untypedIntegrationOf(data.candidate)
  const parsed = DiscoveryProposalBodySchema.safeParse({
    ...data,
    candidate: {
      ...data.candidate,
      ...(integrationId === undefined ? {} : { integrationId }),
      type: canonicalStoredDeviceType(data.candidate.type),
    },
  })
  if (parsed.success) return { ok: true, body: parsed.data }
  const issue = parsed.error.issues[0]
  return {
    ok: false,
    reason: issue === undefined ? 'invalid body' : `${issue.path.join('.')}: ${issue.message}`,
  }
}

export function proposalId(addonId: string, stableId: string): string {
  return `${addonId}::${stableId}`
}

/** Which device of its addon a find is, null for none, and when that was looked at or done. */
interface FindVerdict {
  readonly at: number
  readonly deviceId: number | null
}

export class DiscoveryProposalStore {
  /** Proposals already reported unofferable: the UI polls the list, so each is named once. */
  private readonly reportedUnofferable = new Set<string>()

  private marks = 0

  /** The newest verdict on each find, by proposal id. In memory: it orders what runs at one time. */
  private readonly verdicts = new Map<string, FindVerdict>()

  constructor(
    private readonly kind: RecordKindHandle<DiscoveryProposalBody>,
    private readonly now: () => number = (): number => Date.now(),
  ) {}

  static of(records: Pick<RecordsAccess, 'kind'>, now?: () => number): DiscoveryProposalStore {
    return new DiscoveryProposalStore(
      records.kind(deviceManagerRecordKinds['discovery-proposals']),
      now,
    )
  }

  /** This moment, for `since`. Counted, not timed: two in one millisecond have an order too. */
  mark(): number {
    this.marks += 1
    return this.marks
  }

  /**
   * Record what a provider classified, `since` being the {@link mark} from before it was asked.
   * Returns how many proposals are NEW. One the provider already has as a device makes none; a
   * proposal there was is told which device it is. A find the provider does not name a device for is
   * none, unless it became one after `since`.
   */
  async observe(
    addonId: string,
    candidates: readonly CandidateOf[],
    since: number,
  ): Promise<number> {
    const at = this.now()
    let created = 0
    for (const candidate of candidates) {
      if (candidate.alreadyOnboarded === true) {
        if (candidate.onboardedDeviceId !== undefined) {
          await this.linkTo(addonId, candidate.stableId, candidate.onboardedDeviceId, since)
        }
        continue
      }
      const id = proposalId(addonId, candidate.stableId)
      const existing = await this.kind.get(id)
      if (existing === null) created += 1
      const { deviceId } = this.newestOf(id, {
        at: since,
        deviceId: candidate.onboardedDeviceId ?? null,
      })
      await this.kind.put({
        id,
        at,
        data: {
          addonId,
          candidate: deviceId === null ? candidate : { ...candidate, onboardedDeviceId: deviceId },
          firstSeenAt: existing?.data.firstSeenAt ?? at,
          lastSeenAt: at,
          dismissed: existing?.data.dismissed ?? false,
        },
      })
    }
    return created
  }

  /**
   * The proposal, when there is one, is this device of its addon since that {@link mark}, unless
   * something newer is known of it.
   */
  async linkTo(addonId: string, stableId: string, deviceId: number, since: number): Promise<void> {
    const id = proposalId(addonId, stableId)
    if (this.newestOf(id, { at: since, deviceId }).deviceId !== deviceId) return
    const existing = await this.kind.get(id)
    if (existing === null || existing.data.candidate.onboardedDeviceId === deviceId) return
    await this.kind.put({
      id,
      at: existing.data.lastSeenAt,
      data: {
        ...existing.data,
        candidate: { ...existing.data.candidate, onboardedDeviceId: deviceId },
      },
    })
  }

  private newestOf(id: string, verdict: FindVerdict): FindVerdict {
    const known = this.verdicts.get(id)
    if (known !== undefined && known.at > verdict.at) return known
    this.verdicts.set(id, verdict)
    return verdict
  }

  /**
   * Every proposal the current schema reads, whether or not it is offered. One it does not read goes
   * to `unofferable`, once per proposal id for the life of this store.
   */
  async listReadable(unofferable?: UnofferableProposalSink): Promise<readonly DiscoveryProposal[]> {
    const rows = await readAllRows(this.kind, { order: 'at' })
    const out: DiscoveryProposal[] = []
    for (const row of rows) {
      const read = readStoredProposal(row.data)
      if (!read.ok) {
        // A dismissed one is not offered whatever it holds, and only a caller that reports counts.
        if (
          unofferable !== undefined &&
          !row.data.dismissed &&
          !this.reportedUnofferable.has(row.id)
        ) {
          this.reportedUnofferable.add(row.id)
          unofferable(row.id, read.reason)
        }
        continue
      }
      out.push({ id: row.id, ...read.body })
    }
    return out
  }

  dismiss(id: string): Promise<boolean> {
    return this.setDismissed(id, true)
  }

  restore(id: string): Promise<boolean> {
    return this.setDismissed(id, false)
  }

  /** False: there is no such proposal. */
  private async setDismissed(id: string, dismissed: boolean): Promise<boolean> {
    const existing = await this.kind.get(id)
    if (existing === null) return false
    await this.kind.put({
      id,
      at: existing.data.lastSeenAt,
      data: { ...existing.data, dismissed },
    })
    return true
  }
}
