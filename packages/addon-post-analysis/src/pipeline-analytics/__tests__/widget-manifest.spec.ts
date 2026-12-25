import { describe, expect, it } from 'vitest'
import { createAnalyticsWidgetsProvider } from '../runtime/widget-manifest.js'

describe('the widgets of the analytics', () => {
  it('are all for a camera, so a dashboard offers no other device for them', async () => {
    const widgets = await createAnalyticsWidgetsProvider().listWidgets()
    expect(widgets).toHaveLength(7)
    for (const { requires } of widgets) expect(requires.deviceTypes).toEqual(['camera'])
  })
})
