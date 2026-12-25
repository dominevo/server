/** The optional half of a widget declaration: what an addon that says nothing gets. */
import { describe, expect, it } from 'vitest'
import type { ConfigUISchema } from '../../interfaces/config-ui.js'
import { WidgetMetadataSchema } from '../addon-widgets-source.cap.js'

const CLOCK = {
  tab: 'dashboard',
  label: 'Clock',
  kind: 'remote',
  remote: { remoteName: 'demo_widgets', exposedModule: './widgets', componentKey: 'clock' },
  stableId: 'clock',
  bundle: 'remoteEntry.js',
  hosts: ['dashboard'],
  requires: {},
}

const SCHEMA: ConfigUISchema = {
  sections: [
    { id: 'look', title: 'Look', fields: [{ type: 'boolean', key: 'seconds', label: 'Seconds' }] },
  ],
}

describe('a widget declaration', () => {
  it('stays as it was when it names neither a host API nor settings', () => {
    const read = WidgetMetadataSchema.parse(CLOCK)
    expect(read.requires).toEqual({ deviceContext: false, integrationContext: false })
    expect(read).not.toHaveProperty('configSchema')
  })

  it('carries the host API it was built against and its settings to the page', () => {
    const read = WidgetMetadataSchema.parse({
      ...CLOCK,
      requires: { hostApi: 2 },
      configSchema: SCHEMA,
    })
    expect(read.requires.hostApi).toBe(2)
    expect(read.configSchema).toEqual(SCHEMA)
  })

  it('carries the keys of its texts, for the hub to translate', () => {
    const keys = { labelKey: 'demo:widget.clock.label', descriptionKey: 'demo:widget.clock.about' }
    expect(WidgetMetadataSchema.parse({ ...CLOCK, ...keys })).toMatchObject({
      ...keys,
      label: 'Clock',
    })
    expect(WidgetMetadataSchema.parse(CLOCK)).not.toHaveProperty('labelKey')
  })

  it.each([0, 1.5, '2'])('refuses %j as a host API', (hostApi) => {
    expect(WidgetMetadataSchema.safeParse({ ...CLOCK, requires: { hostApi } }).success).toBe(false)
  })

  it('does not judge the settings: the page that draws them does', () => {
    expect(WidgetMetadataSchema.safeParse({ ...CLOCK, configSchema: 'broken' }).success).toBe(true)
  })
})
