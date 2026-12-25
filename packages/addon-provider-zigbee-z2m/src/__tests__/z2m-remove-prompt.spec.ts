import { readFileSync } from 'node:fs'
import { CatalogFileSchema, localizeConfigTree } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildProviderZigbeeZ2mConnectionForm } from '../provider-zigbee-z2m-instances.js'

const NS = 'provider-zigbee-z2m'

function catalog(lang: 'en' | 'it') {
  const url = new URL(`../../i18n/${lang}.json`, import.meta.url)
  return CatalogFileSchema.parse(JSON.parse(readFileSync(url, 'utf8')))
}

/** The prompt of a button as the hub sends it to an operator reading `lang`. */
function promptOf(key: string, lang: 'en' | 'it'): string {
  const texts = catalog(lang)
  const field = buildProviderZigbeeZ2mConnectionForm('z2m-1')
    .sections.flatMap((section) => section.fields)
    .find((f) => 'key' in f && f.key === key)
  if (field?.type !== 'addon-action-button') throw new Error(`no button ${key}`)
  return JSON.stringify(
    localizeConfigTree(field.prompt, (ns, k) => (ns === NS ? texts[k] : undefined)),
  )
}

/** The prompt is all the dialog shows: the field's description is not in it. */
describe.each(['__remove-device', '__remove-device-force'])('the prompt of %s', (key) => {
  it('says the Dominevo device goes too, with its history, and rules stop working', () => {
    expect(promptOf(key, 'en')).toMatch(
      /IEEE address.*also deleted from Dominevo, with its history.*Rules that use it stop working/,
    )
  })

  it('says it in Italian too', () => {
    const text = promptOf(key, 'it')
    expect(text).toMatch(
      /indirizzo IEEE.*anche da Dominevo, con la sua cronologia.*regole che lo usano smettono/,
    )
    expect(text).toMatch(/un dispositivo/)
  })
})
