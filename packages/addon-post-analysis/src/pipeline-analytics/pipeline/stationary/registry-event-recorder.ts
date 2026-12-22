/**
 * Where the three writers of parked-registry events meet: the registry (retired,
 * absorbed, strikes), the confirmation look, and the birth of an entry. It owns
 * the "no ledger on this runner" warning, said once per process, and the rule
 * that a record failure never reaches the caller.
 */
import type {
  IScopedLogger,
  ParkedRegistryEventDraft,
  ParkedRegistryEventKind,
} from '@dominevo/types'
import type { ParkedRegistryEventStore } from '../../store/parked-registry-event-store.js'

export interface RegistryEventRecorderDeps {
  readonly logger: IScopedLogger
  readonly store: () => ParkedRegistryEventStore | null
}

/** The fields a writer states; every other column is `null`. */
export interface ParkedRegistryEventInput {
  readonly kind: ParkedRegistryEventKind
  readonly at: number
  readonly deviceId: number
  readonly entryId?: string | null
  readonly className?: string | null
  readonly cause?: string | null
  readonly reason?: string | null
  readonly absentReads?: number | null
  readonly strikeAgeMs?: number | null
  readonly parkedForMs?: number | null
  readonly armedBy?: string | null
  readonly look?: 'answered' | 'refused' | 'failed' | null
  readonly detail?: ParkedRegistryEventDraft['detail']
}

export function buildParkedRegistryEvent(
  input: ParkedRegistryEventInput,
): ParkedRegistryEventDraft {
  return {
    kind: input.kind,
    at: input.at,
    deviceId: input.deviceId,
    entryId: input.entryId ?? null,
    className: input.className ?? null,
    cause: input.cause ?? null,
    reason: input.reason ?? null,
    absentReads: input.absentReads ?? null,
    strikeAgeMs: input.strikeAgeMs ?? null,
    parkedForMs: input.parkedForMs ?? null,
    armedBy: input.armedBy ?? null,
    look: input.look ?? null,
    detail: input.detail ?? {},
  }
}

export class RegistryEventRecorder {
  private absenceLogged = false

  constructor(private readonly deps: RegistryEventRecorderDeps) {}

  /** Fire and forget: `ParkedRegistryEventStore.append` never throws, so the promise cannot reject. */
  record(input: ParkedRegistryEventInput): void {
    const store = this.deps.store()
    if (store === null) {
      if (!this.absenceLogged) {
        this.absenceLogged = true
        this.deps.logger.warn(
          'parked-registry events are NOT being recorded — no ledger on this runner',
          {
            tags: { deviceId: input.deviceId },
          },
        )
      }
      return
    }
    void store.append(buildParkedRegistryEvent(input))
  }
}
