import { describe, expect, it } from 'vitest'
import { DEVICE_AGGREGATE_FIXTURE } from '../fixtures'
import type { FieldWidgetRegistry } from '../field-kinds'
import { planSettingsForm, type PlanField } from '../form-plan'
import { extractValues } from '../schema'

/** A platform that draws everything the fixture holds except the host widget. */
const REGISTRY: FieldWidgetRegistry<true> = {
  text: true,
  number: true,
  boolean: true,
  select: true,
  slider: true,
  group: true,
  info: true,
}

function lines(fields: readonly PlanField[], indent = ''): string[] {
  return fields.flatMap((f) => [
    `${indent}${f.key}:${f.disposition.kind === 'readonly' ? `readonly(${f.disposition.reason})` : f.disposition.kind}`,
    ...lines(f.children, `${indent}  `),
  ])
}

describe('planSettingsForm on the shared device fixture', () => {
  const values = extractValues(DEVICE_AGGREGATE_FIXTURE)

  it('plans tabs, sections and every field disposition', () => {
    const plan = planSettingsForm(DEVICE_AGGREGATE_FIXTURE, values, {
      registry: REGISTRY,
      isAdmin: false,
    })
    expect(plan.tabs.map((t) => t.id)).toEqual(['general', 'motion'])
    expect(plan.sections.flatMap((s) => [`# ${s.id} (${s.tab})`, ...lines(s.fields)])).toEqual([
      '# basic (general)',
      'name:widget',
      'fps:widget',
      'ledOn:widget',
      'serial:readonly(readonlyField)',
      'adminNote:readonly(role)',
      'hint:widget',
      '# motion (motion)',
      'sensitivity:widget',
      'threshold:hidden',
      'advanced:widget',
      '  zoneName:widget',
      'zones:unsupported',
    ])
  })

  it('shows the field its showWhen waits for once the value says so, and lets an admin edit', () => {
    const plan = planSettingsForm(
      DEVICE_AGGREGATE_FIXTURE,
      { ...values, sensitivity: 'high' },
      {
        registry: REGISTRY,
        isAdmin: true,
      },
    )
    const motion = plan.sections.find((s) => s.id === 'motion')
    expect(motion?.fields.find((f) => f.key === 'threshold')?.disposition.kind).toBe('widget')
    const basic = plan.sections.find((s) => s.id === 'basic')
    expect(basic?.fields.find((f) => f.key === 'adminNote')?.disposition.kind).toBe('widget')
  })

  it('reads showWhen from another tab through the visibility context', () => {
    const slice = {
      sections: DEVICE_AGGREGATE_FIXTURE.sections.filter((s) => s.id === 'motion'),
    }
    const withoutContext = planSettingsForm(
      slice,
      { threshold: 40 },
      { registry: REGISTRY, isAdmin: false },
    )
    const withContext = planSettingsForm(
      slice,
      { threshold: 40 },
      {
        registry: REGISTRY,
        isAdmin: false,
        visibilityContext: { sensitivity: 'high' },
      },
    )
    const kindOf = (p: typeof withContext) =>
      p.sections[0]?.fields.find((f) => f.key === 'threshold')?.disposition.kind
    expect(kindOf(withoutContext)).toBe('hidden')
    expect(kindOf(withContext)).toBe('widget')
  })

  it('appends ad-hoc and sticky tabs after the declared ones, once each', () => {
    const plan = planSettingsForm(
      {
        sections: [{ id: 's', title: 'S', tab: 'extra', fields: [] }],
        tabs: DEVICE_AGGREGATE_FIXTURE.tabs,
      },
      {},
      {
        registry: REGISTRY,
        isAdmin: false,
        stickyTabs: ['gone', 'extra', 'general'],
      },
    )
    expect(plan.tabs.map((t) => t.id)).toEqual(['general', 'motion', 'extra', 'gone'])
  })

  it('marks a section with no visible field as not visible', () => {
    const plan = planSettingsForm(
      {
        sections: [
          {
            id: 's',
            title: 'S',
            fields: [
              {
                type: 'text',
                key: 'a',
                label: 'A',
                showWhen: { field: 'x', equals: 1 },
              },
            ],
          },
        ],
      },
      {},
      { registry: REGISTRY, isAdmin: false },
    )
    expect(plan.sections[0]?.visible).toBe(false)
  })
})

describe('planSettingsForm showWhenScope', () => {
  // The other section's field carries the default the gate reads while the form holds no value.
  const schema = {
    sections: [
      {
        id: 'a',
        title: 'A',
        fields: [{ type: 'boolean' as const, key: 'on', label: 'On', default: true }],
      },
      {
        id: 'b',
        title: 'B',
        fields: [
          {
            type: 'text' as const,
            key: 'extra',
            label: 'Extra',
            showWhen: { field: 'on', equals: true },
          },
        ],
      },
    ],
  }

  it('reads the gate default from the section by default: another section default is not seen', () => {
    const plan = planSettingsForm(schema, {}, { registry: REGISTRY, isAdmin: true })
    expect(plan.sections[1]?.visible).toBe(false)
  })

  it('reads the gate default from every field of the form when asked', () => {
    const plan = planSettingsForm(
      schema,
      {},
      { registry: REGISTRY, isAdmin: true, showWhenScope: 'form' },
    )
    expect(plan.sections[1]?.visible).toBe(true)
  })

  it('still follows a value the form holds, in either scope', () => {
    const off = planSettingsForm(
      schema,
      { on: false },
      { registry: REGISTRY, isAdmin: true, showWhenScope: 'form' },
    )
    expect(off.sections[1]?.visible).toBe(false)
  })
})
