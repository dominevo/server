/** A hosted block's alert is the one a crash-looping process raises (D877), by the same events. */
import { EventCategory, type SystemEvent } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  foldRunnerEvent,
  isRunnerAlertCategory,
  renderRunnerAlert,
  runnerKeyOf,
} from '../../alerts/runner-alert.js'
import { createBlockAlerts, openRunnerAlerts } from '../block-alerts.js'

describe('the alerts of the block supervisor', () => {
  it('raise the crash-loop alert of the block, and clear it with a running state', () => {
    const events: SystemEvent[] = []
    const alerts = createBlockAlerts(
      { emit: (event: SystemEvent) => void events.push(event) },
      'hub',
    )
    alerts.raise({
      runnerId: 'core-block-a',
      name: 'Porch',
      error: 'it could not start',
      notice: 'automation-stopped',
    })
    alerts.clear('core-block-a')
    const [raised, cleared] = events
    const category = String(raised?.category)
    if (!isRunnerAlertCategory(category) || raised === undefined) {
      throw new Error('setup: not a runner alert event')
    }
    const key = runnerKeyOf(category, raised.data, undefined)
    if (key === null) throw new Error('setup: the event names no runner')
    const rendered = renderRunnerAlert(foldRunnerEvent(null, category, raised.data, key, 1))
    expect(rendered.severity).toBe('critical')
    expect(rendered.title).toBe('Automation stopped')
    expect(rendered.message).toBe('Automation "Porch" stopped: it could not start')
    expect([cleared?.category, cleared?.data]).toMatchObject([
      EventCategory.ProcessStateChanged,
      { runnerId: 'core-block-a', nodeId: 'hub', state: 'running' },
    ])
  })
})

describe('what the shared host says', () => {
  const said = (notice: 'host-restarted' | 'host-left-out'): string => {
    const events: SystemEvent[] = []
    const alerts = createBlockAlerts(
      { emit: (event: SystemEvent) => void events.push(event) },
      'hub',
    )
    alerts.raise({ runnerId: 'automation-host-answering', name: 'x', error: 'e', notice })
    const [raised] = events
    const category = String(raised?.category)
    if (!isRunnerAlertCategory(category) || raised === undefined) {
      throw new Error('setup: not a runner alert event')
    }
    const key = { nodeId: 'hub', runnerId: 'automation-host-answering' }
    return renderRunnerAlert(foldRunnerEvent(null, category, raised.data, key, 1)).message
  }

  it('is what happened, with no count of crashes', () => {
    expect(said('host-restarted')).toContain('was restarted')
    expect(said('host-left-out')).toContain('run on their own')
    expect(`${said('host-restarted')} ${said('host-left-out')}`).not.toMatch(/crash|gave up/)
  })

  it('counts as open until dismissed, on its own node only', () => {
    const list = [
      { id: 'runner:hub:core-block-a', status: 'active' },
      { id: 'runner:hub:core-block-b', status: 'dismissed' },
      { id: 'runner:pi:core-block-c', status: 'active' },
      { id: 'liveness:hub', status: 'active' },
    ]
    expect(openRunnerAlerts(list, 'hub')).toEqual(['core-block-a'])
  })
})
