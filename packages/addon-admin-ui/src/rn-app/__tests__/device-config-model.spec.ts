/**
 * A device's Config tab in the Admin app: which sections of the hub's merged form it shows (the
 * web page's rules, from the engine), and how they are arranged for a phone.
 */
import type { ConfigUISchemaWithValues } from '@dominevo/types'
import { deviceWriter, hasConfigTabContent } from '@dominevo/ui-library/headless'
import { describe, expect, it } from 'vitest'
import {
  configLayout,
  configSchema,
  configVisibility,
  parseDeviceAggregate,
  showsConfigTab,
  type DeviceAggregate,
} from '../devices/detail/device-config-model.js'
import { startValues } from '../forms/form-schema.js'
import type { ReadState } from '../shared/read-model.js'

const WRITER = { writerCapName: 'motion-settings', writerAddonId: 'provider-cameras' }

const RAW_SETTINGS = {
  tabs: [
    { id: 'general', label: 'General' },
    { id: 'video', label: 'Video' },
    { id: 'unused', label: 'Unused' },
  ],
  sections: [
    {
      id: 'stream',
      title: 'Stream',
      tab: 'video',
      order: 2,
      fields: [{ type: 'number', key: 'fps', label: 'Fps', value: 15, ...WRITER }],
    },
    {
      id: 'motion',
      title: 'Motion',
      order: 1,
      fields: [
        {
          type: 'boolean',
          key: 'motion',
          label: 'Motion',
          value: true,
          immediate: true,
          ...WRITER,
        },
        {
          type: 'number',
          key: 'sensitivity',
          label: 'Sensitivity',
          value: 5,
          min: 1,
          max: 10,
          showWhen: { field: 'online', equals: true },
          ...WRITER,
        },
      ],
    },
    {
      id: 'zones',
      title: 'Zones',
      order: 3,
      fields: [{ type: 'tags', key: 'zones', label: 'Zones', value: ['a'], ...WRITER }],
    },
    {
      id: 'hero',
      title: 'Hero',
      location: 'hero',
      fields: [{ type: 'boolean', key: 'armed', label: 'Armed', ...WRITER }],
    },
    {
      id: 'own-tab',
      title: 'Own tab',
      location: 'top-tab',
      fields: [{ type: 'text', key: 'elsewhere', label: 'Elsewhere', ...WRITER }],
    },
    {
      id: 'admins',
      title: 'Admins',
      tab: 'video',
      order: 1,
      fields: [{ type: 'text', key: 'profile', label: 'Profile', minRole: 'admin', ...WRITER }],
    },
  ],
}

const RAW_LIVE = {
  sections: [
    {
      id: 'state',
      title: 'State',
      fields: [{ type: 'boolean', key: 'online', label: 'Online', value: true }],
    },
  ],
}

function aggregateOf(raw: unknown): DeviceAggregate {
  const aggregate = parseDeviceAggregate(raw)
  if (aggregate === null) throw new Error('the fixture is not an aggregate')
  return aggregate
}

function ready(data: DeviceAggregate): ReadState<DeviceAggregate> {
  return { status: 'ready', data, staleDetail: null }
}

function schemaFor(aggregate: DeviceAggregate, isAdmin = true): ConfigUISchemaWithValues {
  const schema = configSchema(aggregate, isAdmin)
  if (schema === null) throw new Error('the device has no Config form')
  return schema
}

const AGGREGATE = aggregateOf({ settings: RAW_SETTINGS, live: RAW_LIVE })
const ELSEWHERE_ONLY = aggregateOf({
  settings: { sections: RAW_SETTINGS.sections.filter((s) => s.location !== undefined) },
  live: null,
})

describe('the answer of the hub', () => {
  it('either side may be absent; an answer that is not an aggregate is refused', () => {
    expect(parseDeviceAggregate({ settings: null })).toEqual({ settings: null, live: null })
    expect(parseDeviceAggregate('x')).toBeNull()
    expect(parseDeviceAggregate({ settings: { sections: 'x' }, live: null })).toBeNull()
    expect(
      parseDeviceAggregate({ settings: null, live: { sections: [{ fields: [] }] } }),
    ).toBeNull()
  })
})

describe('whether a device has a Config tab', () => {
  it('a read that has not answered, or failed, keeps the tab', () => {
    expect(showsConfigTab({ status: 'pending' })).toBe(true)
    expect(showsConfigTab({ status: 'error', reason: 'failed', detail: 'x' })).toBe(true)
  })

  it('a device with nothing to configure, or only sections another surface hosts, has none', () => {
    expect(showsConfigTab(ready(aggregateOf({ settings: null, live: RAW_LIVE })))).toBe(false)
    expect(showsConfigTab(ready(ELSEWHERE_ONLY))).toBe(false)
    expect(showsConfigTab(ready(AGGREGATE))).toBe(true)
  })

  it('is the rule of the web device page for a surface with no extensions card', () => {
    for (const aggregate of [
      AGGREGATE,
      ELSEWHERE_ONLY,
      aggregateOf({ settings: null, live: null }),
    ]) {
      const sections = aggregate.settings?.sections
      for (const isAdmin of [true, false]) {
        expect(showsConfigTab(ready(aggregate))).toBe(
          hasConfigTabContent(sections, undefined, isAdmin, true),
        )
      }
    }
    expect(showsConfigTab({ status: 'pending' })).toBe(
      hasConfigTabContent(undefined, undefined, true, false),
    )
  })
})

describe('the form of the Config tab', () => {
  it('holds only the sections Config hosts, by tab then order, and only the tabs in use', () => {
    const schema = schemaFor(AGGREGATE)
    expect(schema.sections.map((section) => section.id)).toEqual([
      'motion',
      'zones',
      'admins',
      'stream',
    ])
    expect(schema.tabs?.map((tab) => tab.id)).toEqual(['general', 'video'])
    expect(configSchema(ELSEWHERE_ONLY, true)).toBeNull()
    expect(configSchema(aggregateOf({ settings: null, live: null }), true)).toBeNull()
  })

  it('a condition may read what the device reports, not only what the form holds', () => {
    expect(configVisibility(AGGREGATE)).toMatchObject({ online: true, fps: 15 })
  })
})

describe('the rows of the Config tab', () => {
  function layoutFor(isAdmin: boolean, aggregate: DeviceAggregate = AGGREGATE) {
    const schema = schemaFor(aggregate, isAdmin)
    return configLayout(schema, startValues(schema, {}), {
      isAdmin,
      visibilityContext: configVisibility(aggregate),
    })
  }

  it('a row per section a sheet can draw, under the tab of the form', () => {
    expect(layoutFor(true).groups).toEqual([
      { id: 'general', label: 'General', rows: [{ sectionId: 'motion', title: 'Motion' }] },
      {
        id: 'video',
        label: 'Video',
        rows: [
          { sectionId: 'admins', title: 'Admins' },
          { sectionId: 'stream', title: 'Stream' },
        ],
      },
    ])
  })

  it('a section with nothing a sheet can draw has no row, and what it holds is counted', () => {
    expect(layoutFor(true).leftOut).toEqual([{ key: 'zones', label: 'Zones', blocking: false }])
  })

  it('a section a role cannot edit is still a row: it is shown, not hidden', () => {
    expect(layoutFor(false).groups[1]?.rows.map((row) => row.sectionId)).toContain('admins')
  })
})

describe('what a Save of a device section sends', () => {
  it('one batched call to the device manager, each change with the provider that owns it', () => {
    const schema = schemaFor(AGGREGATE)
    const plan = deviceWriter(schema, 7).toCalls({ fps: 20, motion: false })
    expect(plan.calls).toEqual([
      {
        cap: 'device-manager',
        method: 'updateDeviceFieldsBatch',
        input: {
          deviceId: 7,
          changes: [
            { ...WRITER, key: 'fps', value: 20 },
            { ...WRITER, key: 'motion', value: false },
          ],
        },
      },
    ])
  })
})
