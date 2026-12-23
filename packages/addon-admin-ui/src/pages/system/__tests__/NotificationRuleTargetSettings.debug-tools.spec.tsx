/**
 * The Debug tools switch (planning#1499) is offered only for a rule kind that ships a picture
 * (`ruleKindHasPictures`), and a flag already stored on a rule of a hidden kind survives edits and Save.
 */
import {
  NC_RULE_KIND_SPECS,
  type NcTargetOverrides,
  type Target,
  type TargetKindCaps,
  ruleKindHasPictures,
  sanitizeTargetOverride,
} from '@dominevo/types'
import { selectOption } from '@dominevo/ui-library/testing'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithTemplateHub } from '../../../test-setup/device-template-hub'
import { NotificationRuleTargetSettings } from '../NotificationRuleTargetSettings'
import { overridesForSave } from '../rule-form-target-settings'

const CAPS: TargetKindCaps = {
  attachments: { mediaTypes: ['image'], mode: 'both', max: 1 },
  actions: 3,
  levels: [
    { id: 'low', label: 'Low', ordinal: 1 },
    { id: 'high', label: 'High', ordinal: 5 },
  ],
  format: ['text'],
  clickUrl: true,
  sound: false,
  ttl: false,
  bodyMaxLen: 4096,
}
const TARGETS: readonly Target[] = [
  { id: 'phone', name: 'Phones', kind: 'push', addonId: 'n', enabled: true, config: {} },
]

function mount(
  offered: boolean,
  overrides: NcTargetOverrides = {},
  onOverridesChange: (next: NcTargetOverrides) => void = () => undefined,
): void {
  render(
    renderWithTemplateHub(
      <NotificationRuleTargetSettings
        targetIds={['phone']}
        targets={TARGETS}
        kinds={[{ kind: 'push', addonId: 'n', caps: CAPS }]}
        overrides={overrides}
        targetParams={{}}
        rulePriority={3}
        debugToolsOffered={offered}
        onOverridesChange={onOverridesChange}
        varsFor={() => undefined}
      />,
    ),
  )
  if (Object.keys(overrides).length === 0)
    fireEvent.click(screen.getByTestId('rule-target-settings-phone'))
}

afterEach(cleanup)

describe('the Debug tools switch per rule kind', () => {
  it('is offered for every real kind that ships a picture and for none of the others', () => {
    const seen: Record<string, boolean> = {}
    for (const spec of NC_RULE_KIND_SPECS) {
      mount(ruleKindHasPictures(spec))
      seen[spec.kind] = screen.queryByTestId('rule-target-phone-debug-tools') !== null
      cleanup()
    }
    expect(seen['alarm']).toBe(true)
    expect(seen['device-events']).toBe(false)
    expect(seen['system']).toBe(false)
    expect(seen['mixed']).toBe(false)
    for (const spec of NC_RULE_KIND_SPECS) expect(seen[spec.kind]).toBe(ruleKindHasPictures(spec))
  })
})

describe('a flag stored on a rule whose kind hides the switch', () => {
  it('survives an edit of another field', () => {
    const onChange = vi.fn()
    mount(false, { phone: { debugTools: true } }, onChange)
    selectOption(screen.getByTestId('rule-target-phone-priority'), '5')
    expect(onChange).toHaveBeenCalledWith({ phone: { debugTools: true, priority: 5 } })
  })

  it('survives Save: the save path never reads the rule kind', () => {
    const saved = overridesForSave(['phone'], { phone: { debugTools: true, priority: 5 } }, () => [
      'title',
      'attachments',
      'priority',
    ])
    expect(saved).toEqual({ phone: { debugTools: true, priority: 5 } })
    expect(sanitizeTargetOverride({ debugTools: true }, ['attachments'])).toEqual({
      debugTools: true,
    })
  })
})
