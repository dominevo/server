import { describe, expect, it } from 'vitest'
import { isCandidateSettableParam } from '../mcp/configure-camera-adopt.js'

describe('isCandidateSettableParam — the allow-list a scanned candidate params may use', () => {
  it.each([
    'name',
    'displayName',
    'username',
    'user',
    'channel',
    'channelId',
    'enabled',
    'pollIntervalMs',
    'intervalSeconds',
  ])('accepts %s', (key) => expect(isCandidateSettableParam(key)).toBe(true))

  it.each([
    'host',
    'port',
    'uid',
    'region',
    'callbackHost',
    'https',
    'allowSelfSigned',
    // A switch can move where the password goes (a cloud or relay path): no enable* prefix.
    'enableCloud',
    'enableP2p',
    'enableRelay',
    // A poll or interval key that names an address is still routing.
    'pollUrl',
    'pollHost',
    'intervalEndpointPath',
    'pollPort',
  ])('refuses %s', (key) => expect(isCandidateSettableParam(key)).toBe(false))
})
