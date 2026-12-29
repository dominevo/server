import { describe, expect, it } from 'vitest'
import { type AddonFacts, bundlerProblems, FORMS_SERVER } from '../check-resync-bundlers'

const addon = (more: Partial<AddonFacts> = {}): AddonFacts => ({
  name: 'addon-a',
  bundles: true,
  offersForms: true,
  server: FORMS_SERVER,
  ...more,
})

describe('check-resync-bundlers (D1327)', () => {
  it('accepts a named addon with the server it needs', () => {
    expect(bundlerProblems([addon()], ['addon-a'])).toEqual([])
    expect(bundlerProblems([addon({ server: '0.2.0' })], ['addon-a'])).toEqual([])
  })

  it('names an addon that bundles the helper and is not listed, and a listed one that does not', () => {
    expect(bundlerProblems([addon()], [])).toEqual([expect.stringContaining('not in')])
    expect(bundlerProblems([addon({ bundles: false })], ['addon-a'])).toEqual([
      expect.stringContaining('does not bundle'),
    ])
  })

  it('asks an addon that offers forms, and only that one, for the server', () => {
    for (const server of ['0.1.252', '0.0.999', null]) {
      expect(bundlerProblems([addon({ server })], ['addon-a'])).toEqual([
        expect.stringContaining(`>=${FORMS_SERVER}`),
      ])
      expect(bundlerProblems([addon({ server, offersForms: false })], ['addon-a'])).toEqual([])
    }
  })
})
