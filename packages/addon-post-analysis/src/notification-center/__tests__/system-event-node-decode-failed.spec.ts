/**
 * `pipeline.node-decode-failed` -> the `node-decode-failed` notification kind.
 * Pinned like every starved kind: the intake translates, the wiring subscribes,
 * the catalog resolves the sentence in every language.
 */
import { createEvent, EventCategory } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { NC_SYSTEM_EVENT_CATEGORIES } from '../../pipeline-analytics/runtime/wire-subscriptions.js'
import type { NcDeviceLookup } from '../device-directory.js'
import { incomingFromSystemEvent } from '../event-intake.js'
import { NC_LANGUAGES, NcTextCatalog } from '../text-catalog.js'

const NO_DEVICES: NcDeviceLookup = () => undefined

const DECODE_FAILED = createEvent(
  'pipeline.node-decode-failed',
  { type: 'addon', id: 'pipeline-orchestrator' },
  {
    nodeId: 'mac-agent',
    deviceIds: [615, 617],
    reason: 'no-first-frame',
    decodeBackend: 'videotoolbox',
    excludedForMs: 120_000,
    couldNotExclude: false,
  },
)

describe('a node whose video decode produces no frames', () => {
  it('becomes a node-decode-failed system event scoped to its node', () => {
    const incoming = incomingFromSystemEvent(DECODE_FAILED, NO_DEVICES)
    expect(incoming?.subject.systemEvent).toMatchObject({
      kind: 'node-decode-failed',
      subject: 'node-decode:mac-agent',
      titleKey: 'system.node-decode-failed.title',
      bodyKey: 'system.node-decode-failed.body',
      nodeId: 'mac-agent',
    })
    expect(incoming?.subject.systemEvent?.textParams?.['nodeId']).toBe('mac-agent')
    expect(incoming?.subject.systemEvent?.textParams?.['minutes']).toBe('2')
  })

  it('the only runner: the body says the node could not be excluded', () => {
    const kept = incomingFromSystemEvent(
      { ...DECODE_FAILED, data: { ...DECODE_FAILED.data, excludedForMs: 0, couldNotExclude: true } },
      NO_DEVICES,
    )
    expect(kept?.subject.systemEvent?.bodyKey).toBe('system.node-decode-failed.body-kept')
    const vars = { nodeId: 'mac-agent', devices: '615', backend: 'videotoolbox', minutes: '1' }
    for (const language of NC_LANGUAGES) {
      const body = new NcTextCatalog({ language }).text({
        key: 'system.node-decode-failed.body-kept',
        vars,
      })
      expect(body).toContain('mac-agent')
      expect(body).not.toContain('{{')
      expect(body).not.toContain('excluded from placement for')
    }
  })

  it('refuses a payload with no node', () => {
    expect(
      incomingFromSystemEvent({ ...DECODE_FAILED, data: { deviceIds: [1] } }, NO_DEVICES),
    ).toBeNull()
  })

  it('is a category the Notification Center subscribes to', () => {
    expect(NC_SYSTEM_EVENT_CATEGORIES).toContain(EventCategory.PipelineNodeDecodeFailed)
  })

  it('resolves a real sentence in every shipped language', () => {
    const vars = { nodeId: 'mac-agent', devices: '615, 617', backend: 'videotoolbox', minutes: '2' }
    for (const language of NC_LANGUAGES) {
      const catalog = new NcTextCatalog({ language })
      const title = catalog.text({ key: 'system.node-decode-failed.title', vars })
      const body = catalog.text({ key: 'system.node-decode-failed.body', vars })
      expect(title).toContain('mac-agent')
      expect(body).toContain('mac-agent')
      expect(body).toContain('615, 617')
      expect(body).toContain('2 min')
      expect(body).not.toContain('{{')
    }
  })
})
