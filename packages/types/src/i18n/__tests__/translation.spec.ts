import { describe, expect, it } from 'vitest'
import { DominevoError, readErrorI18n, userError } from '../dominevo-error.js'
import {
  CatalogFileSchema,
  interpolate,
  localizeConfigTree,
  splitTranslationRef,
  type CatalogLookup,
} from '../translation.js'

const IT: Record<string, string> = {
  'demo:host.label': 'Server',
  'demo:host.description': 'Nome host o IP',
  'demo:sec.title': 'Connessione',
  'demo:notice.content': 'Attenzione',
  'demo:ask.message': 'Quale dispositivo?',
}
const lookupIt: CatalogLookup = (ns, key) => IT[`${ns}:${key}`]

describe('interpolate', () => {
  it('fills known placeholders and leaves unknown ones as written', () => {
    expect(interpolate('Device {id} on {node}', { id: 7 })).toBe('Device 7 on {node}')
    expect(interpolate('no params {id}')).toBe('no params {id}')
  })
})

describe('splitTranslationRef', () => {
  it('splits ns:key and refuses a bare key', () => {
    expect(splitTranslationRef('reolink:creation.host.label')).toEqual({
      ns: 'reolink',
      key: 'creation.host.label',
    })
    expect(splitTranslationRef('nokey')).toBeNull()
    expect(splitTranslationRef(':x')).toBeNull()
    expect(splitTranslationRef('x:')).toBeNull()
  })
})

describe('CatalogFileSchema', () => {
  it('accepts a flat string map and rejects anything else', () => {
    expect(CatalogFileSchema.safeParse({ a: 'b' }).success).toBe(true)
    expect(CatalogFileSchema.safeParse({ a: { b: 'c' } }).success).toBe(false)
    expect(CatalogFileSchema.safeParse(['a']).success).toBe(false)
  })
})

describe('localizeConfigTree', () => {
  const schema = {
    sections: [
      {
        id: 'sec',
        title: 'Connection',
        titleKey: 'demo:sec.title',
        fields: [
          {
            key: 'host',
            label: 'Server',
            labelKey: 'demo:host.label',
            description: 'Host name or IP',
            descriptionKey: 'demo:host.description',
          },
          { key: 'port', label: 'Port', labelKey: 'demo:port.label' },
          { key: 'legacy', label: 'Legacy' },
          {
            type: 'info',
            key: 'notice',
            label: 'Note',
            content: 'Heads up',
            contentKey: 'demo:notice.content',
          },
        ],
      },
    ],
  }

  it('substitutes every key the catalog holds', () => {
    const out = localizeConfigTree(schema, lookupIt)
    expect(JSON.stringify(out)).toContain('"title":"Connessione"')
    expect(JSON.stringify(out)).toContain('"description":"Nome host o IP"')
    expect(JSON.stringify(out)).toContain('"content":"Attenzione"')
  })

  it('substitutes the message of a button prompt', () => {
    const field = { prompt: { message: 'Which device?', messageKey: 'demo:ask.message' } }
    expect(localizeConfigTree(field, lookupIt)).toMatchObject({
      prompt: { message: 'Quale dispositivo?' },
    })
  })

  it('substitutes the question a button asks before it runs', () => {
    const field = { confirmMessage: 'Sure?', confirmMessageKey: 'demo:ask.sure' }
    const out = localizeConfigTree(field, (ns, key) =>
      ns === 'demo' && key === 'ask.sure' ? 'Sicuro?' : undefined,
    )
    expect(out).toEqual({ confirmMessage: 'Sicuro?', confirmMessageKey: 'demo:ask.sure' })
  })

  it('keeps the English text for an unknown key and for a field without keys', () => {
    const out = JSON.stringify(localizeConfigTree(schema, lookupIt))
    expect(out).toContain('"label":"Port"')
    expect(out).toContain('"label":"Legacy"')
  })

  it('returns the same object when nothing resolves, and never mutates the input', () => {
    const before = JSON.stringify(schema)
    expect(localizeConfigTree(schema, () => undefined)).toBe(schema)
    localizeConfigTree(schema, lookupIt)
    expect(JSON.stringify(schema)).toBe(before)
  })
})

describe('localizeConfigTree - addon manifest rows', () => {
  const row = {
    manifest: {
      id: 'demo-addon',
      name: 'Demo',
      nameKey: 'demo:manifest.demo-addon.name',
      description: 'A demo addon',
      descriptionKey: 'demo:manifest.demo-addon.description',
    },
  }
  const lookup = (ns: string, key: string): string | undefined =>
    ns === 'demo' && key === 'manifest.demo-addon.name'
      ? 'Dimostrazione'
      : ns === 'demo' && key === 'manifest.demo-addon.description'
        ? 'Un addon di prova'
        : undefined

  it('swaps the addon name and description for the catalog text', () => {
    const out = JSON.stringify(localizeConfigTree([row], lookup))
    expect(out).toContain('"name":"Dimostrazione"')
    expect(out).toContain('"description":"Un addon di prova"')
  })

  it('keeps the English name when the catalog does not hold the key', () => {
    expect(localizeConfigTree([row], () => undefined)).toEqual([row])
  })
})

describe('DominevoError', () => {
  it('is an Error whose message is the English fallback', () => {
    const err = userError('device.not-found', { id: 3 }, 'Device 3 not found')
    expect(err).toBeInstanceOf(Error)
    expect(err).toBeInstanceOf(DominevoError)
    expect(err.message).toBe('Device 3 not found')
  })

  it('is found through a cause chain, by duck typing', () => {
    const inner = userError('auth.admin-required', undefined, 'Admin required')
    const outer = new Error('wrapped', { cause: inner })
    expect(readErrorI18n(outer)).toEqual({ code: 'auth.admin-required' })
    expect(readErrorI18n({ i18nCode: 'a.b', i18nParams: { n: 1 } })).toEqual({
      code: 'a.b',
      params: { n: 1 },
    })
  })

  it('ignores errors without a well-formed code', () => {
    expect(readErrorI18n(new Error('plain'))).toBeNull()
    expect(readErrorI18n({ i18nCode: 'NOT A CODE' })).toBeNull()
    expect(readErrorI18n(null)).toBeNull()
  })
})

describe('localizeConfigTree: a phrase', () => {
  const lookup: CatalogLookup = (ns, key) =>
    ns === 'demo' ? { name: 'Interfono', count: '{{count}} luci', one: '{n} luce' }[key] : undefined
  const phrase = (key: string) => ({ key, fallback: 'English' })

  it('reads its text in the language, and is not changed itself', () => {
    const app = Object.freeze({ id: 'a', label: Object.freeze(phrase('demo:name')) })
    expect(localizeConfigTree(app, lookup)).toEqual({
      id: 'a',
      label: { key: 'demo:name', fallback: 'Interfono' },
    })
    expect(app.label.fallback).toBe('English')
  })

  it.each([
    'demo:gone',
    'other:name',
    'name',
    // Its text needs a value that a phrase does not carry.
    'demo:count',
    'demo:one',
  ])('keeps the English of %s', (key) => {
    const said = phrase(key)
    expect(localizeConfigTree(said, lookup)).toBe(said)
  })

  it.each([
    { key: 'demo:name', fallback: 'x', type: 'text' },
    { key: 'demo:name', fallback: 3 },
    { key: 'demo:name' },
  ])('leaves alone what is no phrase: %j', (value) => {
    expect(localizeConfigTree(value, lookup)).toBe(value)
  })
})
