import { describe, expect, it } from 'vitest'
import type { CAPABILITY_NAMES } from '@dominevo/types'
import type * as Kit from '@dominevo/viewer-kit'
import type { CapQueryOutput, PluginCaps } from '@dominevo/viewer-kit'

/** The host provides the real module at runtime; only its declared type is exercised here. */
declare const useCapQuery: typeof Kit.useCapQuery

/** The plugin's cap calls are type-checked: tsgo (`typecheck:pkg`) fails when one of these stops being an error. */
function compileTimeOnly(): void {
  useCapQuery('mediaLibrary', 'listMovies', { limit: 5 })
  // @ts-expect-error the kebab cap name is not the router key
  useCapQuery('media-library', 'listMovies', { limit: 5 })
  // @ts-expect-error no such method
  useCapQuery('mediaLibrary', 'listFilms', { limit: 5 })
  // @ts-expect-error wrong input
  useCapQuery('mediaLibrary', 'listMovies', { limit: 'five' })
  // @ts-expect-error getItem needs an itemId
  useCapQuery('mediaLibrary', 'getItem', {})
  const page: CapQueryOutput<'mediaLibrary', 'listMovies'> = { items: [], total: 0 }
  // @ts-expect-error the output type is the cap's, not unknown
  const bad: CapQueryOutput<'mediaLibrary', 'listMovies'> = { items: 3 }
  void page
  void bad
}
// The router key must really be the generated one for this cap.
type KeyMatchesName =
  PluginCaps['mediaLibrary']['name'] extends (typeof CAPABILITY_NAMES)['mediaLibrary']
    ? true
    : never
const keyMatchesName: KeyMatchesName = true

describe('plugin cap calls are typed', () => {
  it('compiles only with the router key, a real method and its input', () => {
    expect(typeof compileTimeOnly).toBe('function')
    expect(keyMatchesName).toBe(true)
  })
})
