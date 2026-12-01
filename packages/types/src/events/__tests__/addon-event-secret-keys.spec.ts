import { describe, expect, it } from 'vitest'
import { isSecretPayloadKey, parseAddonEventKinds } from '../addon-event-kinds.js'

function kindWith(key: string) {
  return {
    kind: 'cooling-off',
    label: { key: 'addon:events.cooling-off', en: 'Cooling off' },
    group: 'addons',
    noise: false,
    payload: { type: 'object', properties: { [key]: { type: 'string' } } },
  }
}

describe('a payload key that names a secret', () => {
  it('matches whole camelCase and snake_case segments', () => {
    for (const key of [
      'apiKey',
      'api_key',
      'authToken',
      'password',
      'cookie',
      'client_secret',
      'key',
    ]) {
      expect(isSecretPayloadKey(key), key).toBe(true)
    }
  })

  it('does not match a fragment of a word', () => {
    for (const key of ['keyframe', 'passenger', 'monkey', 'reason', 'seconds', 'tokenizer']) {
      expect(isSecretPayloadKey(key), key).toBe(false)
    }
  })

  it('makes the hub refuse the kind, and accept one with an innocent key', () => {
    const refused = parseAddonEventKinds([kindWith('apiToken')])
    expect(refused.kinds).toEqual([])
    expect(refused.refused[0]).toContain('apiToken')
    expect(parseAddonEventKinds([kindWith('keyframe')]).kinds).toHaveLength(1)
  })
})
