/**
 * Every widget an addon declares is named in every shipped language. `check-catalogs` proves that a
 * key in source exists and carries the same English; it cannot see a widget that names no key.
 * The widgets of the sign-in page are left out: the page has its own texts for them.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { authWebauthnWidgets } from '../../packages/addon-auth/src/webauthn/widget-catalog.ts'
import { streamBrokerWidgets } from '../../packages/addon-pipeline/src/stream-broker/widget-catalog.ts'
import { pipelineOrchestratorWidgets } from '../../packages/addon-pipeline-orchestrator/src/widget-catalog.ts'
import { createAnalyticsWidgetsProvider } from '../../packages/addon-post-analysis/src/pipeline-analytics/runtime/widget-manifest.ts'
import { homematicWidgets } from '../../packages/addon-provider-homematic/src/widget-catalog.ts'
import { SUPPORTED_LOCALES } from '../../packages/types/src/i18n/locales.ts'

const PACKAGES = path.resolve(import.meta.dirname, '..', '..', 'packages')
const WIDGETS = {
  'addon-auth': authWebauthnWidgets,
  'addon-pipeline': streamBrokerWidgets,
  'addon-pipeline-orchestrator': pipelineOrchestratorWidgets,
  'addon-post-analysis': await createAnalyticsWidgetsProvider().listWidgets(),
  'addon-provider-homematic': homematicWidgets,
}

const textsOf = (addon: string, lang: string): Readonly<Record<string, string>> =>
  JSON.parse(fs.readFileSync(path.join(PACKAGES, addon, 'i18n', `${lang}.json`), 'utf8'))

it('covers every package that declares widgets', () => {
  const declaring = fs
    .readdirSync(PACKAGES)
    .filter((name) => name.startsWith('addon-'))
    .filter((name) => {
      const manifest = path.join(PACKAGES, name, 'package.json')
      return (
        fs.existsSync(manifest) &&
        fs.readFileSync(manifest, 'utf8').includes('"addon-widgets-source"')
      )
    })
  expect(declaring.toSorted()).toEqual(Object.keys(WIDGETS).toSorted())
})

describe.each(Object.entries(WIDGETS))('%s', (addon, widgets) => {
  const namespace = addon.replace('addon-', '')
  const shown = widgets.filter(({ preAuth }) => !preAuth)

  it.each(
    shown.map((widget) => [widget.stableId, widget] as const),
  )('names %s in every language', (_id, { labelKey, descriptionKey }) => {
    for (const ref of [labelKey, descriptionKey]) {
      expect(ref?.startsWith(`${namespace}:`)).toBe(true)
      const key = ref?.slice(namespace.length + 1) ?? ''
      for (const lang of SUPPORTED_LOCALES) expect(textsOf(addon, lang)[key]).toBeTruthy()
    }
  })

  it.each(
    shown.map((widget) => [widget.stableId, widget] as const),
  )('says of %s in its declaration what its English texts say', (id, { label, description }) => {
    const texts = textsOf(addon, 'en')
    expect([label, description]).toEqual([
      texts[`widget.${id}.label`],
      texts[`widget.${id}.description`],
    ])
  })
})
