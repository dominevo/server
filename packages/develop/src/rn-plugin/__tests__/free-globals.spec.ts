/**
 * The scan of a bundle for what a phone's engine lacks: a bare browser global is named, a use the
 * code asks about first is not, and nothing declared in the bundle is taken for a global.
 */
import { describe, expect, it } from 'vitest'
import { missingGlobalsOf } from '../free-globals.js'
import { PHONE_ENGINE } from '../phone-engine.js'

const names = (source: string): readonly string[] =>
  missingGlobalsOf(source).map(({ name, uses }) => `${name}:${uses}`)

describe('what a phone lacks, in a bundle', () => {
  it('names a browser global used bare, and how often', () => {
    expect(
      names(
        'function newId(){return crypto.getRandomValues(new Uint8Array(12))}' +
          'var a=document.createElement("a");localStorage.setItem("k",crypto.randomUUID())',
      ),
    ).toEqual(['crypto:2', 'document:1', 'localStorage:1'])
  })

  it('lets through what the engine has, and what the viewer hands the bundle', () => {
    expect(
      names(
        'var React=require("react");module.exports.default=function(){' +
          'return fetch(new URL("/x",window.origin)).then(function(r){return structuredClone(r)})};' +
          'exports.hostApi=setTimeout(function(){return navigator.product},0)',
      ),
    ).toEqual([])
  })

  it('takes nothing declared in the bundle for a global', () => {
    expect(
      names(
        'var crypto={getRandomValues:function(b){return b}};function document(){}' +
          'function f(location){try{crypto.getRandomValues(location)}catch(history){document(history)}}',
      ),
    ).toEqual([])
  })

  it('lets through a use the code asks about first', () => {
    expect(
      names(
        'var a=typeof document!=="undefined"?document.title:"";' +
          'if(typeof localStorage!=="undefined"){localStorage.clear()}' +
          'var c=typeof matchMedia==="function"&&matchMedia("x").matches;' +
          'var d=typeof crypto==="undefined"?null:function(){return crypto.randomUUID()}',
      ),
    ).toEqual([])
  })

  it('lets through a use after an if that asks and leaves', () => {
    expect(
      names(
        'function zones(){if(typeof Intl.supportedValuesOf!=="function")return null;' +
          'try{return Intl.supportedValuesOf("timeZone")}catch(e){return null}}' +
          'function player(p){if(p!=="web"||typeof document==="undefined"){p=0;return null}' +
          'return document.createElement("video")}',
      ),
    ).toEqual([])
    // An `if` that asks and goes on is no answer for what follows it.
    expect(
      names('function f(){if(typeof document==="undefined")log();return document.title}'),
    ).toEqual(['document:1', 'log:1'])
  })

  it('still names a use that only another place asks about', () => {
    expect(
      names('var has=typeof document!=="undefined";function f(){return document.title}'),
    ).toEqual(['document:1'])
  })

  it('names a write to a global the engine lacks', () => {
    expect(names('location="/x"')).toEqual(['location:1'])
  })

  it('knows the parts of Intl a phone has from the ones it has not', () => {
    expect(
      names(
        'new Intl.DateTimeFormat("it");new Intl.NumberFormat("it");' +
          'new Intl.PluralRules("it");new Intl.RelativeTimeFormat("it");' +
          'var l=Intl.ListFormat?new Intl.ListFormat("it"):null',
      ),
    ).toEqual(['Intl.PluralRules:1', 'Intl.RelativeTimeFormat:1'])
  })

  it('judges against the engine it is given', () => {
    const browser = {
      globals: new Set([...PHONE_ENGINE.globals, 'crypto']),
      intl: PHONE_ENGINE.intl,
    }
    expect(missingGlobalsOf('crypto.randomUUID();document.title', browser)).toEqual([
      { name: 'document', uses: 1 },
    ])
  })

  it('was measured on an engine without the browser names that closed an app', () => {
    for (const name of ['crypto', 'document', 'localStorage', 'location', 'matchMedia']) {
      expect(PHONE_ENGINE.globals.has(name)).toBe(false)
    }
    for (const name of ['window', 'fetch', 'structuredClone', 'setTimeout', 'URL', 'Intl']) {
      expect(PHONE_ENGINE.globals.has(name)).toBe(true)
    }
  })
})
