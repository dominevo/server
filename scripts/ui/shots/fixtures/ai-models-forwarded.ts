/**
 * System → AI → Profiles with a model that a server at home forwards online, and one whose set-up is
 * not complete. The provider is `online` for all its models; the hub's verdict tells them apart.
 */
import { defineFixtures } from './_define'
import aiArea, { INSTANCES, POLICY_VIEW } from './ai'

const [first] = INSTANCES
if (first === undefined) throw new Error('the AI fixture has no model')

const FORWARDED = {
  ...first,
  id: 'p-forwarded',
  name: 'Giant 400',
  formValues: {
    providerId: 'prov-lmstudio',
    model: 'giant-400:cloud',
    abilities: [{ ability: 'chat', origin: 'server', on: true, test: null }],
  },
}
const INCOMPLETE = { ...first, configured: false }

export const FORWARDED_HANDLERS = {
  ...aiArea.handlers,
  'integrationInstances.listInstances': [INCOMPLETE, ...INSTANCES.slice(1), FORWARDED],
  'aiAssist.getPolicy': {
    ...POLICY_VIEW,
    policy: {
      ...POLICY_VIEW.policy,
      // It was at home when it was given the home.
      features: { ...POLICY_VIEW.policy.features, 'ai:p-forwarded': ['home-questions'] },
    },
    verdict: {
      ...POLICY_VIEW.verdict,
      profiles: [
        ...POLICY_VIEW.verdict.profiles,
        {
          model: 'ai:p-forwarded',
          reach: 'hub-cloud',
          destination: {
            providerType: 'openai-compatible',
            address: 'http://192.0.2.40:1234/v1',
            fingerprint: 'fixture-forwarded',
          },
          onlinePermitted: false,
          blockedBy: 'cloud-not-allowed',
        },
      ],
    },
  },
  'mut:integrationInstances.testInstance': {
    success: false,
    status: 'rejected',
    error: 'the server has no model "oak-30-q4_k_m"',
  },
}

export default defineFixtures({
  area: 'ai-models-forwarded',
  description: 'System → AI → Profiles with a model forwarded online by a server at home',
  handlers: FORWARDED_HANDLERS,
})
