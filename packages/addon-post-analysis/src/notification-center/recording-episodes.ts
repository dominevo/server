/**
 * Which cameras were announced as not recording (planning#1580).
 *
 * The recorder keeps its stall reports in RAM, so after a restart it reports a
 * stall that is hours old as if it had just begun, and says healthy for every
 * camera whose first segment lands. This ledger remembers what was SAID: a stall
 * the recorder cannot date (`sinceStart`) is news only when none is open, and a
 * healthy is news only when one is.
 *
 * It never holds back a stall the recorder can date. A lost "healthy" event
 * therefore cannot silence the next real stall (D8).
 */
import type { IScopedLogger } from '@dominevo/types'
import { DurableLedger, type DurableLedgerSpec } from '../durable/durable-ledger.js'
import { type DurableKindDeps } from '../durable/durable-wiring.js'
import { DurableGate } from './durable-gate.js'
import type { NcIncomingEvent } from './event-intake.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'
import type { NcSystemEventSubject } from './rule-engine.js'

/**
 * @durable class=ledger owner=notification-center
 *   write="a recording stall was announced; the camera recording again deletes the row"
 *   retention="a row lives while its camera is not recording; a deleted device's row goes with the device-removal hook (D871)"
 */
const NC_RECORDING_EPISODES_COLLECTION = 'notification-center:recording-episodes'

const NC_RECORDING_EPISODES_COLUMNS = [
  { name: 'subject', type: 'TEXT' as const, primaryKey: true, notNull: true },
  { name: 'deviceId', type: 'INTEGER' as const, notNull: true },
  { name: 'since', type: 'INTEGER' as const, notNull: true },
] as const

interface EpisodeRow {
  readonly subject: string
  readonly deviceId: number
  readonly since: number
}

const SPEC: DurableLedgerSpec<EpisodeRow> = {
  collection: NC_RECORDING_EPISODES_COLLECTION,
  columns: NC_RECORDING_EPISODES_COLUMNS,
  writeMode: 'write-behind',
  keyOf: (row) => row.subject,
  toValue: (row) => ({ deviceId: row.deviceId, since: row.since }),
  fromRecord: (subject, data) => {
    const { deviceId, since } = data
    return typeof deviceId === 'number' && typeof since === 'number'
      ? { subject, deviceId, since }
      : null
  },
  deviceIdOf: (row) => row.deviceId,
}

export interface NcRecordingEpisodesDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly deliver: (event: NcIncomingEvent) => void
}

export class NcRecordingEpisodes {
  private readonly ledger: DurableLedger<EpisodeRow>
  private readonly gate: DurableGate

  constructor(private readonly deps: NcRecordingEpisodesDeps) {
    this.ledger = new DurableLedger({
      spec: SPEC,
      kind: deps.records.kind(ncDurableRecordKinds['recording-episodes']),
      logger: deps.logger,
    })
    this.gate = new DurableGate({
      load: () => this.ledger.load(),
      hasAnswered: () => this.ledger.hasAnswered(),
      logger: deps.logger,
      now: deps.now,
      name: 'recording-episodes',
    })
  }

  /** The boot load, and the retry of every tick until the ledger answers. */
  load(): Promise<void> {
    return this.gate.open()
  }

  evictDevice(deviceId: number): number {
    return this.ledger.evictDevice(deviceId)
  }

  /** Takes a recording event; `false` when it is none of this ledger's kinds. */
  observe(system: NcSystemEventSubject, incoming: NcIncomingEvent, sinceStart: boolean): boolean {
    const { deviceId, subject, kind } = system
    if (deviceId === undefined) return false
    if (kind !== 'recording-stalled' && kind !== 'recording-healthy') return false
    this.gate.run(() => {
      const open = this.ledger.get(subject)
      if (kind === 'recording-stalled') {
        if (open !== undefined && sinceStart) {
          this.deps.logger.info('recording stall not notified: announced before the restart', {
            tags: { deviceId },
            meta: { subject, since: open.since },
          })
          return
        }
        void this.ledger.put({ subject, deviceId, since: this.deps.now() })
        this.deps.deliver(incoming)
        return
      }
      if (open === undefined) {
        this.deps.logger.debug('recording healthy not notified: no stall was announced', {
          tags: { deviceId },
          meta: { subject },
        })
        return
      }
      void this.ledger.forget(subject)
      this.deps.deliver(incoming)
    })
    return true
  }
}
