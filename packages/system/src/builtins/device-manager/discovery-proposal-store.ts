/**
 * Persistent discovery proposals (D994) — `discovery-proposals` record kind.
 *
 * One row per (addon, candidate stableId). A device seen again moves
 * `lastSeenAt` and refreshes the candidate, never `dismissed` and never
 * `firstSeenAt`. What the operator already owns is filtered at READ time, so an
 * adoption done by any other path hides the proposal without a write.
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

/** What a read hides: devices and integrations the operator already has. */
export interface ProposalOwnership {
  readonly deviceStableIds: ReadonlySet<string>
  readonly integrationOriginIds: ReadonlySet<string>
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
 */
function readStoredProposal(
  data: DiscoveryProposalBody,
):
  | { readonly ok: true; readonly body: DiscoveryProposalBody }
  | { readonly ok: false; readonly reason: string } {
  const parsed = DiscoveryProposalBodySchema.safeParse({
    ...data,
    candidate: {
      ...data.candidate,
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

export class DiscoveryProposalStore {
  /** Proposals already reported unofferable: the UI polls the list, so each is named once. */
  private readonly reportedUnofferable = new Set<string>()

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

  /** Record what a provider classified. Returns how many proposals are NEW. */
  async observe(addonId: string, candidates: readonly CandidateOf[]): Promise<number> {
    const at = this.now()
    let created = 0
    for (const candidate of candidates) {
      if (candidate.alreadyOnboarded === true) continue
      const id = proposalId(addonId, candidate.stableId)
      const existing = await this.kind.get(id)
      if (existing === null) created += 1
      await this.kind.put({
        id,
        at,
        data: {
          addonId,
          candidate,
          firstSeenAt: existing?.data.firstSeenAt ?? at,
          lastSeenAt: at,
          dismissed: existing?.data.dismissed ?? false,
        },
      })
    }
    return created
  }

  /**
   * Not dismissed, not already a device, not an integration the operator owns,
   * and readable by the current schema — a row that is not goes to `unofferable`,
   * once per proposal id for the life of this store.
   */
  async listVisible(
    owned: ProposalOwnership,
    unofferable?: UnofferableProposalSink,
  ): Promise<readonly DiscoveryProposal[]> {
    return (await this.listReadable(unofferable)).filter(
      ({ dismissed, candidate }) =>
        !dismissed &&
        !owned.deviceStableIds.has(candidate.stableId) &&
        !owned.integrationOriginIds.has(candidate.stableId),
    )
  }

  /** Every proposal the current schema reads, hidden ones included. */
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

  async dismiss(id: string): Promise<boolean> {
    const existing = await this.kind.get(id)
    if (existing === null) return false
    await this.kind.put({
      id,
      at: existing.data.lastSeenAt,
      data: { ...existing.data, dismissed: true },
    })
    return true
  }
}
