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
    expect(app['dashboardsApp.card.away']).toBe(web.dashboards.card.away)
    expect(app['dashboardsApp.homeWord']).toBe(web.dashboards.people.homeWord)
    expect(app['dashboardsApp.owner']).toBe(web.dashboards.people.owner)
    expect(app['dashboardsApp.nameless']).toBe(web.dashboards.people.nameless)
    expect(app['dashboardsApp.people.nobody']).toBe(web.dashboards.people.nobody)
  })

  it('says what an automatic list and a computed value say as the web page does', () => {
    const groups: Readonly<Record<string, object>> = {
      auto: web.dashboards.auto,
      value: web.dashboards.value,
    }
    const said = (prefix: string, words: object): [string, string][] =>
      Object.entries(words).flatMap(([key, one]: [string, unknown]) =>
        key === 'edit'
          ? []
          : typeof one === 'string'
            ? [[`${prefix}.${key}`, one]]
            : said(`${prefix}.${key}`, Object(one)),
      )
    for (const [group, words] of Object.entries(groups)) {
      for (const [key, one] of said(`dashboardsApp.${group}`, words)) {
        expect(app[key], key).toBe(one)
      }
    }
  })

  it('says what came of a command as the web page does', () => {
    const tile = web.dashboards.tile
    const groups = { refused: tile.refused, confirm: tile.confirm }
    for (const [group, words] of Object.entries(groups)) {
      for (const [key, said] of Object.entries(words)) {
        expect(app[`dashboardsApp.command.${group}.${key}`], key).toBe(said)
      }
    }
    expect(app['dashboardsApp.command.notConnected']).toBe(tile.notConnected)
    expect(app['dashboardsApp.command.outcomeUnknown']).toBe(tile.outcomeUnknown)
    expect(app['dashboardsApp.command.commandFailed']).toBe(tile.commandFailed)
  })
})
