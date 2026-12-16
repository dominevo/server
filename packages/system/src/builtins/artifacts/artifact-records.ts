import {
  ARTIFACT_STAGED_TTL_MS,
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
      'an addon uploads, imports or derives an image (a staged row), commits it with setOwned, or deletes it by dropping it from its owner record; a staged row nobody committed is deleted after an hour',
    device: 'none',
    at: 'none',
    indexes: [
      { name: 'owner', fields: ['owner.addonId', 'owner.kind', 'owner.recordId'] },
      { name: 'staged', fields: ['state', 'createdAt'] },
    ],
    retention: {
      none: `a committed artifact lives with its owner record; a staged one is swept after ${String(ARTIFACT_STAGED_TTL_MS / 60_000)} minutes`,
    },
    deviceRemoval: 'none',
  },
})

export type ArtifactRecordKindsMap = {
  readonly artifacts: DefinedRecordKind<z.ZodType<ArtifactRow>>
}

export const artifactRecordKinds: ArtifactRecordKindsMap = defined
