/**
 * The app's catalogue is small and travels in its bundle; the words the web page also says must be the
 * same ones.
 */
import { CoreWidgetIdSchema } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import en from '../../../i18n/en.json'
import itCatalog from '../../../i18n/it.json'
import webEn from '../../i18n/en.json'
import webIt from '../../i18n/it.json'

describe.each([
  ['en', en, webEn],
  ['it', itCatalog, webIt],
] as const)('the app words in %s', (_language, app: Readonly<Record<string, string>>, web) => {
  it('names every widget as the web page does', () => {
    const names: Readonly<Record<string, string>> = web.dashboards.widget
    for (const id of [...CoreWidgetIdSchema.options, 'unknown']) {
      expect(app[`dashboardsApp.widget.${id}`], id).toBe(names[id])
    }
  })

  it('names a device, a home and a person as the web page does', () => {
    expect(app['dashboardsApp.device']).toBe(web.dashboards.tile.device)
    expect(app['dashboardsApp.homeWord']).toBe(web.dashboards.people.homeWord)
    expect(app['dashboardsApp.owner']).toBe(web.dashboards.people.owner)
    expect(app['dashboardsApp.nameless']).toBe(web.dashboards.people.nameless)
  })
})
