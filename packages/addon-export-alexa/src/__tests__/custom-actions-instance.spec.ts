/**
 * An Alexa action changes ONE skill's tokens, links or endpoints: it names the skill, and a call
 * that does not is refused by the schema before any handler (so before any skill) runs.
 */
import { describe, expect, it } from 'vitest'
import { exportAlexaActions } from '../custom-actions.js'

const CASES = [
  ['regenerateIngressToken', exportAlexaActions.regenerateIngressToken, {}],
  ['revealIngressToken', exportAlexaActions.revealIngressToken, {}],
  ['resyncDiscovery', exportAlexaActions.resyncDiscovery, {}],
  ['unlinkAlexaAccounts', exportAlexaActions.unlinkAlexaAccounts, {}],
  ['rotateBrokerCredential', exportAlexaActions.rotateBrokerCredential, {}],
  ['removeAlexaEndpoints', exportAlexaActions.removeAlexaEndpoints, { endpointIds: 'a,b' }],
] as const

describe('export-alexa actions name their skill', () => {
  it('covers every action of the catalog', () => {
    expect(CASES.map(([name]) => name).toSorted()).toEqual(
      Object.keys(exportAlexaActions).toSorted(),
    )
  })

  for (const [name, spec, body] of CASES) {
    it(`${name} is refused with no instanceId and accepted with one`, () => {
      expect(spec.input.safeParse(undefined).success).toBe(false)
      expect(spec.input.safeParse(body).success).toBe(false)
      expect(spec.input.safeParse({ ...body, instanceId: '' }).success).toBe(false)
      expect(spec.input.safeParse({ ...body, instanceId: 'alexa-skill-1a2b3c4d' }).success).toBe(
        true,
      )
    })
  }
})
