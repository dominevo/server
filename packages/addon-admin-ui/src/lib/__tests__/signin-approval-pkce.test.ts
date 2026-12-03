import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createPkcePair } from '../signin-approval-pkce'

describe('createPkcePair', () => {
  it('the challenge is base64url(sha256(verifier)), as the hub computes it', async () => {
    const pair = await createPkcePair()
    if (pair === null) throw new Error('no crypto.subtle')
    expect(pair.verifier.length).toBeGreaterThanOrEqual(43)
    expect(pair.challenge).toBe(createHash('sha256').update(pair.verifier).digest('base64url'))
    expect(pair.challenge).toHaveLength(43)
  })
})
