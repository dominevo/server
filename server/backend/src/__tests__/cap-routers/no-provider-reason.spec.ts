import { describe, expect, it } from 'vitest'
import { CapRouteError } from '@dominevo/server/system'
import { noProviderError } from '../../api/trpc/cap-router-runtime.js'

function routeCause(err: Error): CapRouteError | null {
  return err.cause instanceof CapRouteError ? err.cause : null
}

describe('the live no-provider refusal', () => {
  it('carries the typed no-provider reason so a client need not read the message', () => {
    const cause = routeCause(noProviderError('network-access', undefined))
    expect(cause?.reason).toBe('no-provider')
  })

  it('names the node when the cap is missing on one', () => {
    const err = noProviderError('network-access', 'agent-1')
    expect(err.message).toContain('not available on node "agent-1"')
    expect(routeCause(err)).toMatchObject({
      reason: 'no-provider',
      nodeId: 'agent-1',
    })
  })
})
