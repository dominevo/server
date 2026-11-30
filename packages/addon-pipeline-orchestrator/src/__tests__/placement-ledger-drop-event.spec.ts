/**
 * Dropping an assignment is announced, whatever dropped it.
 *
 * Failover cleanup, remote-health replace and session teardown used to delete
 * the entry with no event, so a view of `getPipelineAssignment` could only find
 * out by polling.
 */
import type { IEventBus, IScopedLogger, SystemEvent } from '@dominevo/types'
import { EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { PlacementLedger } from '../placement-ledger.js'

function makeLedger(): { ledger: PlacementLedger; emitted: SystemEvent[] } {
  const emitted: SystemEvent[] = []
  const eventBus: IEventBus = {
    emit: (event: SystemEvent) => {
      emitted.push(event)
    },
    subscribe: () => () => {},
    getRecent: () => [],
  }
  const logger: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: () => logger,
    withTags: () => logger,
  }
  return { ledger: new PlacementLedger({ eventBus, logger }), emitted }
}

const unassigned = (emitted: readonly SystemEvent[]): SystemEvent[] =>
  emitted.filter((e) => e.category === EventCategory.PipelineCameraUnassigned)

describe('PlacementLedger.dropAssignment', () => {
  it('announces the drop of an existing assignment', () => {
    const { ledger, emitted } = makeLedger()
    ledger.recordAssignment(5, 'agent-a', 'capacity', false)

    ledger.dropAssignment(5)

    expect(unassigned(emitted)).toHaveLength(1)
    expect(unassigned(emitted)[0]?.data).toMatchObject({ deviceId: 5, agentNodeId: 'agent-a' })
    expect(ledger.getAssignment(5)).toBeNull()
  })

  it('an internal drop says released, an operator unassign says unassigned', () => {
    const { ledger, emitted } = makeLedger()
    ledger.recordAssignment(5, 'agent-a', 'capacity', false)
    ledger.dropAssignment(5)
    ledger.recordAssignment(6, 'agent-a', 'capacity', false)
    ledger.dropAssignment(6, 'unassigned')

    const reasons = unassigned(emitted).map((e) => e.data['reason'])
    expect(reasons).toEqual(['released', 'unassigned'])
  })

  it('announces nothing when there was no assignment', () => {
    const { ledger, emitted } = makeLedger()

    ledger.dropAssignment(5)

    expect(unassigned(emitted)).toHaveLength(0)
  })
})
