import {
  ARTIFACT_LINK_MAX_TTL_MS,
  ARTIFACT_RESERVATION_KEPT_MS,
  ARTIFACT_STAGED_TTL_MS,
  type ArtifactLinkRow,
  ArtifactLinkRowSchema,
  type ArtifactReservation,
  ArtifactReservationSchema,
  type ArtifactRow,
  ArtifactRowSchema,
  type DefinedRecordKind,
  defineRecordKinds,
} from '@dominevo/types'
import type { z } from 'zod'

/** `artifacts`: one row per stored body; the row id is the artifact id. */
const defined = defineRecordKinds({
  artifacts: {
    schema: ArtifactRowSchema,
    database: 'settings',
    class: 'config',
    writeTrigger:
      'an addon uploads, imports or derives an image or imports a media body (a staged row), commits it with setOwned, or deletes it by dropping it from its owner record; a staged row nobody committed is deleted after an hour',
    device: 'none',
    at: 'none',
    indexes: [
      { name: 'owner', fields: ['owner.addonId', 'owner.kind', 'owner.recordId'] },
      { name: 'staged', fields: ['state', 'createdAt'] },
      { name: 'device', fields: ['placement', 'deviceId'] },
    ],
    retention: {
      none: `a committed artifact lives with its owner record; a staged one is swept after ${String(ARTIFACT_STAGED_TTL_MS / 60_000)} minutes`,
    },
    deviceRemoval: 'none',
  },
  'artifact-links': {
    schema: ArtifactLinkRowSchema,
    database: 'settings',
    class: 'ephemeral',
    writeTrigger:
      'an addon mints a link for a stored artifact (a hashed ticket); a read that starts the body spends one use; deleting the artifact deletes its links',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'artifact', fields: ['artifactId'] }],
    retention: { ttlMs: ARTIFACT_LINK_MAX_TTL_MS, from: 'write' },
    deviceRemoval: 'none',
  },
  'artifact-reservations': {
    schema: ArtifactReservationSchema,
    database: 'settings',
    class: 'ephemeral',
    writeTrigger:
      'an addon reserves the id of a body it is still making; the arrival of the body or its giving up changes the state once; removing the device deletes them',
    device: 'none',
    at: 'none',
    indexes: [{ name: 'device', fields: ['deviceId'] }],
    retention: { ttlMs: ARTIFACT_RESERVATION_KEPT_MS, from: 'write' },
    deviceRemoval: 'none',
  },
})

export type ArtifactRecordKindsMap = {
  readonly artifacts: DefinedRecordKind<z.ZodType<ArtifactRow>>
  readonly 'artifact-links': DefinedRecordKind<z.ZodType<ArtifactLinkRow>>
  readonly 'artifact-reservations': DefinedRecordKind<z.ZodType<ArtifactReservation>>
}

export const artifactRecordKinds: ArtifactRecordKindsMap = defined
