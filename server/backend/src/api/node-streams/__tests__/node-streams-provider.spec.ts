import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger, NodeStreamOffer } from '@dominevo/types'
import type { NodeStreamDialOutcome } from '@dominevo/server/system'
import {
  createNodeStreamsProvider,
  type NodeStreamsProviderDeps,
} from '../node-streams-provider.js'

const NOW = 1_000_000
const OFFER: NodeStreamOffer = {
  offerId: 'o1',
  nodeId: 'agent-b',
  addonId: 'net-terminal',
  purpose: 'net-terminal',
  expiresAtMs: NOW + 30_000,
}
const STAMPED = { offer: OFFER, callerAddonId: 'ui-host', callerNodeId: 'agent-a' }

const quiet: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

function deps(over: Partial<NodeStreamsProviderDeps> = {}): NodeStreamsProviderDeps {
  return {
    broker: {
      mint: () => ({
        kind: 'minted',
        sessionId: 's1',
        opener: { token: 'tok-o', expiresAtMs: NOW + 15_000 },
        offerer: { token: 'tok-f', expiresAtMs: NOW + 15_000 },
      }),
      cancel: () => undefined,
    },
    logger: quiet,
    hubNodeId: 'hub',
    isNodeOnline: () => true,
    hubCertPins: () => ['AA:BB'],
    hubDialUrl: async (nodeId) => `wss://hub/_kernel/node-stream?for=${nodeId}`,
    dispatchDial: async (): Promise<NodeStreamDialOutcome> => ({ status: 'dialling' }),
    now: () => NOW,
    ...over,
  }
}

describe('node-streams provider', () => {
  it('mints, tells the offering node to dial, and returns the OPENER ticket', async () => {
    const dispatch = vi.fn(async (): Promise<NodeStreamDialOutcome> => ({ status: 'dialling' }))
    const reply = await createNodeStreamsProvider(deps({ dispatchDial: dispatch })).open(STAMPED)
    expect(reply).toMatchObject({
      status: 'ok',
      ticket: { token: 'tok-o', sessionId: 's1', hubCertSha256: ['AA:BB'] },
    })
    expect(dispatch).toHaveBeenCalledWith(
      'agent-b',
      expect.objectContaining({
        offerId: 'o1',
        sessionId: 's1',
        ticket: expect.objectContaining({ token: 'tok-f' }),
      }),
    )
  })

  // Disarm: remove the online check -> a dispatch is made at an offline node.
  it('refuses node-offline with NO dispatch and no mint, naming both nodes', async () => {
    const dispatch = vi.fn()
    const mint = vi.fn()
    const reply = await createNodeStreamsProvider(
      deps({
        isNodeOnline: () => false,
        dispatchDial: dispatch,
        broker: { mint, cancel: () => undefined },
      }),
    ).open(STAMPED)
    expect(reply).toMatchObject({ status: 'refused', code: 'node-offline' })
    expect(JSON.stringify(reply)).toContain('agent-a')
    expect(JSON.stringify(reply)).toContain('agent-b')
    expect(dispatch).not.toHaveBeenCalled()
    expect(mint).not.toHaveBeenCalled()
  })

  // Disarm: default the missing stamp to a name -> the call is served.
  it('refuses a call that carries no addon identity', async () => {
    const reply = await createNodeStreamsProvider(deps()).open({ offer: OFFER })
    expect(reply).toMatchObject({ status: 'refused', code: 'caller-required' })
  })

  it('treats a call with no node stamp as the hub own, and refuses an offer on the hub itself', async () => {
    const onHub = { offer: { ...OFFER, nodeId: 'hub' }, callerAddonId: 'ui-host' }
    const reply = await createNodeStreamsProvider(deps()).open(onHub)
    expect(reply).toMatchObject({ status: 'refused', code: 'same-node' })
  })

  it('refuses an expired offer without minting', async () => {
    const mint = vi.fn()
    const reply = await createNodeStreamsProvider(
      deps({ broker: { mint, cancel: () => undefined } }),
    ).open({ ...STAMPED, offer: { ...OFFER, expiresAtMs: NOW } })
    expect(reply).toMatchObject({ status: 'refused', code: 'offer-expired' })
    expect(mint).not.toHaveBeenCalled()
  })

  it('cancels the session and passes the code when the offering node refuses the dial', async () => {
    const cancel = vi.fn()
    const reply = await createNodeStreamsProvider(
      deps({
        broker: { mint: deps().broker.mint, cancel },
        dispatchDial: async () => ({
          status: 'refused',
          code: 'node-unsupported',
          detail: 'node agent-b does not offer node streams',
        }),
      }),
    ).open(STAMPED)
    expect(reply).toMatchObject({ status: 'refused', code: 'node-unsupported' })
    expect(cancel).toHaveBeenCalledWith('s1', 'error')
  })

  it('refuses when the hub has no certificate to pin, before minting', async () => {
    const mint = vi.fn()
    const reply = await createNodeStreamsProvider(
      deps({ hubCertPins: () => [], broker: { mint, cancel: () => undefined } }),
    ).open(STAMPED)
    expect(reply).toMatchObject({ status: 'refused', code: 'dial-failed' })
    expect(mint).not.toHaveBeenCalled()
  })

  it('passes the broker bound refusals through with both nodes named', async () => {
    const reply = await createNodeStreamsProvider(
      deps({
        broker: {
          mint: () => ({ kind: 'refused', code: 'sessions-exhausted', detail: 'full' }),
          cancel: () => undefined,
        },
      }),
    ).open(STAMPED)
    expect(reply).toMatchObject({ status: 'refused', code: 'sessions-exhausted' })
    expect(JSON.stringify(reply)).toContain('agent-b')
  })
})
