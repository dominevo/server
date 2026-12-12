import { utils } from 'ssh2'
import { describe, expect, it } from 'vitest'
import { fixtureHostKeyPem } from './ssh-server-fixture'

describe('ssh fixture host key', () => {
  it('is a key ssh2 parses, every time', () => {
    const parsed = utils.parseKey(fixtureHostKeyPem())
    expect(parsed instanceof Error ? parsed.message : parsed.type).toBe('ssh-ed25519')
  })
})
