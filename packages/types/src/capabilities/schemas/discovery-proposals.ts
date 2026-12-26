import { z } from 'zod'
import { DiscoveryCandidateSchema } from '../device-provider.cap.js'

/**
 * What the passive listener of `local-network` saw on the wire, before any
 * provider classified it. Device-manager turns an observation into the hits
 * of the providers whose declared discovery modes it matches.
 */
export const DiscoveryObservationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('mdns'),
    /** Normalised DNS-SD service type, e.g. `_esphomelib._tcp`. */
    serviceType: z.string(),
    instance: z.string(),
    host: z.string(),
    /** The A record address when the announcement carried one. */
    address: z.string().nullable(),
    port: z.number().int(),
    txt: z.record(z.string(), z.string()),
  }),
  z.object({
    kind: z.literal('ssdp'),
    /** Sender address of the datagram. */
    host: z.string(),
    port: z.number().int(),
    /** `NT` of a NOTIFY, `ST` of a search response. */
    target: z.string(),
    headers: z.record(z.string(), z.string()),
  }),
])
export type DiscoveryObservation = z.infer<typeof DiscoveryObservationSchema>

/** The persisted body of one proposal (record kind `discovery-proposals`). */
export type DiscoveryProposalBody = {
  /** The device-provider addon that can adopt the candidate. */
  addonId: string
  candidate: z.infer<typeof DiscoveryCandidateSchema>
  firstSeenAt: number
  lastSeenAt: number
  /** Dismissed stays dismissed when the device is seen again. */
  dismissed: boolean
}
export const DiscoveryProposalBodySchema: z.ZodType<DiscoveryProposalBody> = z.object({
  addonId: z.string(),
  candidate: DiscoveryCandidateSchema,
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
  dismissed: z.boolean(),
})

/** Where a found device would go if it were added now. Computed at every read, never stored. */
export const DiscoveryTargetSchema = z.discriminatedUnion('kind', [
  /** `enabled: false`: that integration is switched off, and nothing can be added to it. */
  z.object({
    kind: z.literal('integration'),
    integrationId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
  }),
  /** The addon has no integration yet: the hub creates its default one, with this name. */
  z.object({ kind: z.literal('create'), name: z.string() }),
  /** Not a device: an integration the operator sets up. */
  z.object({ kind: z.literal('setup') }),
  /** The devices of the addon have no integration. */
  z.object({ kind: z.literal('none') }),
  /** Not known now, or the addon needs an integration first: adding it answers with the reason. */
  z.object({ kind: z.literal('undecided') }),
])
export type DiscoveryTarget = z.infer<typeof DiscoveryTargetSchema>

/** The device ANOTHER addon already made of what was found: it cannot be added a second time. */
export const DiscoveryAddedAsSchema = z.object({
  deviceId: z.number().int(),
  name: z.string(),
  /** The name of its integration; null when it has none, or it is not known. */
  integration: z.string().nullable(),
})
export type DiscoveryAddedAs = z.infer<typeof DiscoveryAddedAsSchema>

/** A candidate as a scan answers it: with where it would go, and what it already is. */
export const OfferedCandidateSchema = DiscoveryCandidateSchema.extend({
  target: DiscoveryTargetSchema,
  addedAs: DiscoveryAddedAsSchema.nullable(),
})
export type OfferedCandidate = z.infer<typeof OfferedCandidateSchema>

export type DiscoveryProposal = DiscoveryProposalBody & { id: string }
export const DiscoveryProposalSchema: z.ZodType<DiscoveryProposal> = z.object({
  id: z.string(),
  addonId: z.string(),
  candidate: DiscoveryCandidateSchema,
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
  dismissed: z.boolean(),
})

/** A proposal as the list answers it. */
export const OfferedProposalSchema = z.object({
  id: z.string(),
  addonId: z.string(),
  candidate: DiscoveryCandidateSchema,
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
  dismissed: z.boolean(),
  target: DiscoveryTargetSchema,
  addedAs: DiscoveryAddedAsSchema.nullable(),
})
export type OfferedProposal = z.infer<typeof OfferedProposalSchema>
