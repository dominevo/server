import { linkedTriggerActionValues, type TemplateInstance } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  draftOps,
  EMPTY_DRAFT,
  withAdded,
  withEnabled,
  withoutLanded,
  withParams,
  withRemoval,
  workingInstances,
} from '../trigger-draft'

const PARAMS = {
  targetDeviceId: 1,
  action: { actionId: 'switch.toggle' },
  sources: [{ kind: 'device-fired' as const, deviceId: 12 }],
}
const STORED: TemplateInstance = {
  blockId: 'a',
  name: 'A',
  enabled: true,
  templateId: 'builtin:linked-trigger',
  values: linkedTriggerActionValues(PARAMS),
  updatedAt: 1,
}

describe('trigger draft', () => {
  it('an empty draft writes nothing and shows the stored instances', () => {
    expect(draftOps([STORED], EMPTY_DRAFT)).toEqual([])
    expect(workingInstances([STORED], EMPTY_DRAFT)).toEqual([STORED])
  })

  it('an edit and an enable toggle are two writes, both against the stored block', () => {
    const edited = withParams(EMPTY_DRAFT, STORED, {
      ...PARAMS,
      action: { actionId: 'switch.off' },
    })
    const working = workingInstances([STORED], edited)[0] ?? STORED
    const d = withEnabled(edited, working, false)
    expect(draftOps([STORED], d).map((o) => o.kind)).toEqual(['update', 'enable'])
  })

  it('a removal that empties the automation deletes it; an added one just disappears', () => {
    const del = withRemoval(EMPTY_DRAFT, STORED, { kind: 'delete' })
    expect(draftOps([STORED], del)).toEqual([
      { kind: 'delete', blockId: 'a', expectedUpdatedAt: 1 },
    ])
    expect(workingInstances([STORED], del)).toEqual([])
    const added = withAdded(EMPTY_DRAFT, { ...STORED, name: 'N' })
    const created = workingInstances([], added)[0] ?? STORED
    expect(draftOps([], added).map((o) => o.kind)).toEqual(['create'])
    expect(draftOps([], withRemoval(added, created, { kind: 'delete' }))).toEqual([])
  })

  it('every write names the stamp its draft was made from, whatever was read since', () => {
    const newer: TemplateInstance = { ...STORED, updatedAt: 2 }
    const edited = withParams(EMPTY_DRAFT, STORED, {
      ...PARAMS,
      action: { actionId: 'switch.off' },
    })
    const d = withEnabled(edited, workingInstances([newer], edited)[0] ?? newer, false)
    expect(draftOps([newer], d)).toMatchObject([
      { kind: 'update', instance: { updatedAt: 1 } },
      { kind: 'enable', expectedUpdatedAt: 1 },
    ])
    const removed = withRemoval(d, workingInstances([newer], d)[0] ?? newer, { kind: 'delete' })
    expect(draftOps([newer], removed)).toEqual([
      { kind: 'delete', blockId: 'a', expectedUpdatedAt: 1 },
    ])
  })

  it('a change that landed moves the rest of that block’s draft to the stamp it returned', () => {
    const d = withEnabled(
      withParams(EMPTY_DRAFT, STORED, PARAMS),
      { ...STORED, values: linkedTriggerActionValues(PARAMS) },
      false,
    )
    const rest = withoutLanded(d, [{ op: { kind: 'update', instance: STORED }, updatedAt: 5 }])
    expect(draftOps([{ ...STORED, updatedAt: 5 }], rest)).toEqual([
      { kind: 'enable', blockId: 'a', enabled: false, expectedUpdatedAt: 5 },
    ])
  })
})
