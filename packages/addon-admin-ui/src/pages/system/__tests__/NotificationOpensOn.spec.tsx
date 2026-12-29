/** The "Opens on" row (planning#1715), on a rule and on one destination. */
import { SUMMARY_OPENS_ON } from '@dominevo/types'
import type {
  NcTargetOverride,
  NcTargetOverrides,
  Target,
  TargetKindCaps,
  OpensOnRule,
} from '@dominevo/types'
import { selectOption, selectRows } from '@dominevo/ui-library/testing'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithTemplateHub } from '../../../test-setup/device-template-hub'
import { NotificationRuleTargetSettings } from '../NotificationRuleTargetSettings'
import { RuleOpensOnRow } from '../OpensOnField'

const FREE: OpensOnRule = { live: undefined, clip: undefined, sends: ['video'], hasBoxes: true }
const TIED: OpensOnRule = {
  live: { reason: 'liveNone' },
  clip: { reason: 'clipOff' },
  sends: [],
  hasBoxes: true,
}

afterEach(cleanup)

describe('the row of a rule', () => {
  const trigger = (): HTMLElement => screen.getByTestId('rule-opens-on')

  it('offers the first attachment first, and reports it as no choice', () => {
    const onChange = vi.fn()
    render(
      <RuleOpensOnRow
        value="live"
        rule={FREE}
        debugOn
        onChange={onChange}
        testId="rule-opens-on"
      />,
    )
    expect(selectRows(trigger()).map((row) => [row.label, row.disabled])).toEqual([
      ['First attachment', false],
      ['Live', false],
      ['Clip or GIF', false],
      ['Debug tools', false],
    ])
    selectOption(trigger(), 'first')
    expect(onChange).toHaveBeenLastCalledWith(undefined)
    selectOption(trigger(), 'debug')
    expect(onChange).toHaveBeenLastCalledWith('debug')
  })

  it('says why, in place of the line of an option that is not possible', () => {
    render(
      <RuleOpensOnRow
        value={undefined}
        rule={TIED}
        debugOn={false}
        onChange={vi.fn()}
        testId="rule-opens-on"
      />,
    )
    fireEvent.click(trigger())
    const reason = (name: string, description: string): void => {
      const option = screen.getByRole('option', { name, description })
      expect(option.getAttribute('aria-disabled')).toBe('true')
    }
    reason('Live', 'This rule is not about a camera.')
    reason(
      'Clip or GIF',
      'This rule sends neither a clip nor a GIF. Turn them on in the Notification tab.',
    )
    reason('Debug tools', 'No destination of this rule has debug tools on.')
    expect(screen.queryByTestId('rule-opens-on-warning')).toBeNull()
  })

  it('keeps a saved choice that is no longer possible, and warns under it', () => {
    render(
      <RuleOpensOnRow
        value="live"
        rule={TIED}
        debugOn={false}
        onChange={vi.fn()}
        testId="rule-opens-on"
      />,
    )
    expect(trigger().textContent).toBe('Live')
    expect(screen.getByTestId('rule-opens-on-warning').textContent).toBe(
      'This rule is not about a camera. Until that changes it opens on the first attachment.',
    )
  })

  it('describes the field by its help and, when there is one, by its warning', () => {
    const { rerender } = render(
      <RuleOpensOnRow value="live" rule={FREE} debugOn onChange={vi.fn()} testId="rule-opens-on" />,
    )
    const HELP =
      'What you see first when you open a notification by holding it. If it is missing, it opens on the first attachment.'
    expect(screen.getByRole('combobox', { description: HELP })).toBe(trigger())
    rerender(
      <RuleOpensOnRow value="live" rule={TIED} debugOn onChange={vi.fn()} testId="rule-opens-on" />,
    )
    expect(
      screen.getByRole('combobox', {
        description: `${HELP} This rule is not about a camera. Until that changes it opens on the first attachment.`,
      }),
    ).toBe(trigger())
  })

  it('warns with the reason of any other choice', () => {
    render(
      <RuleOpensOnRow
        value="debug"
        rule={FREE}
        debugOn={false}
        onChange={vi.fn()}
        testId="rule-opens-on"
      />,
    )
    expect(screen.getByTestId('rule-opens-on-warning').textContent).toBe(
      'No destination of this rule has debug tools on. Until that changes it opens on the first attachment.',
    )
  })

  it('does not show an unknown stored word as the first attachment', () => {
    const value = JSON.parse('"hologram"')
    render(
      <RuleOpensOnRow
        value={value}
        rule={FREE}
        debugOn
        onChange={vi.fn()}
        testId="rule-opens-on"
      />,
    )
    expect(trigger().textContent).toBe('A choice this page does not know')
  })
})

describe('the row of a destination', () => {
  const CAPS: TargetKindCaps = {
    attachments: { mediaTypes: ['image', 'video', 'live-grant'], mode: 'both', max: 3 },
    actions: 3,
    levels: [],
    format: ['text'],
    clickUrl: true,
    sound: false,
    ttl: false,
    bodyMaxLen: 4096,
  }
  const TARGETS: readonly Target[] = [
    { id: 'phone', name: 'Hall phone', kind: 'app', addonId: 'n', enabled: true, config: {} },
  ]
  const mount = (
    own: NcTargetOverride,
    over: {
      readonly caps?: TargetKindCaps
      readonly surface?: 'summary' | 'timelapse'
      readonly rule?: OpensOnRule
    } = {},
  ) => {
    const onChange = vi.fn<(next: NcTargetOverrides) => void>()
    render(
      renderWithTemplateHub(
        <NotificationRuleTargetSettings
          targetIds={['phone']}
          targets={TARGETS}
          kinds={[{ kind: 'app', addonId: 'n', caps: over.caps ?? CAPS }]}
          overrides={{ phone: own }}
          {...(over.surface !== undefined ? { surface: over.surface } : {})}
          rulePriority={3}
          debugToolsOffered
          opensOn={{ rule: over.rule ?? FREE, value: 'live' }}
          onOverridesChange={onChange}
          varsFor={() => undefined}
        />,
      ),
    )
    return onChange
  }
  const trigger = (): HTMLElement => screen.getByTestId('rule-target-phone-opens-on')

  it('inherits by default and names what the rule opens on', () => {
    const onChange = mount({ priority: 4 })
    expect(trigger().textContent).toBe('Same as the rule (Live)')
    selectOption(trigger(), 'clip')
    expect(onChange).toHaveBeenLastCalledWith({ phone: { priority: 4, opensOn: 'clip' } })
    selectOption(trigger(), 'first')
    expect(onChange).toHaveBeenLastCalledWith({ phone: { priority: 4, opensOn: null } })
  })

  it('goes back to the rule by dropping its own choice, and keeps the rest', () => {
    const onChange = mount({ priority: 4, opensOn: null })
    expect(trigger().textContent).toBe('First attachment')
    selectOption(trigger(), '')
    expect(onChange).toHaveBeenLastCalledWith({ phone: { priority: 4 } })
  })

  it('needs its own debug tools, and warns when they were turned off after the choice', () => {
    mount({ opensOn: 'debug' })
    expect(screen.getByTestId('rule-target-phone-opens-on-warning').textContent).toBe(
      'Turn on debug tools for this destination first. Until that changes it opens on the first attachment.',
    )
  })

  it('is not offered to a notifier that has no opened view', () => {
    mount(
      { opensOn: 'live' },
      { caps: { ...CAPS, attachments: { ...CAPS.attachments, mediaTypes: ['image'] } } },
    )
    expect(screen.queryByTestId('rule-target-phone-opens-on')).toBeNull()
  })

  it('has nothing to inherit on a summary: the first option is the first attachment', () => {
    const onChange = mount(
      { opensOn: 'live', priority: 4 },
      { surface: 'summary', rule: SUMMARY_OPENS_ON },
    )
    expect(selectRows(trigger()).map((row) => [row.label, row.disabled])).toEqual([
      ['First attachment', false],
      ['Live', true],
      ['Clip or GIF', true],
      ['Debug tools', true],
    ])
    selectOption(trigger(), 'first')
    expect(onChange).toHaveBeenLastCalledWith({ phone: { priority: 4 } })
    expect(screen.getByTestId('rule-target-phone-opens-on-warning').textContent).toBe(
      'A summary is not about one camera. Until that changes it opens on the first attachment.',
    )
  })
})
