/**
 * planning#1168 — a hub-local FORKED addon is handed its dial instruction by
 * `AddonRegistryService.forwardNodeStreamDial`, and may then ask the hub to sign the offerer
 * proof. The runner id the parent records as "delivered to" must be the id the signer sees on
 * that runner's UDS connection: the addon's `execution.group`, else its own id.
 */
import type { AddonDeclaration, NodeStreamDialInstruction } from '@dominevo/types'
import { resolveRunnerId } from '@dominevo/types'
import {
  createForkedChildSigner,
  createLocalTransport,
  LocalChildClient,
  LocalChildRegistry,
  setProcessForkedChildSigner,
  signForForkedChild,
  type ForkedChildSigner,
} from '@dominevo/server/system'
import { afterEach, describe, expect, it } from 'vitest'
import { AddonCallGateway } from '../addon-call-gateway.js'
import { AddonRegistryService } from '../addon-registry.service.js'

const FINGERPRINT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0')).join(':')

const quiet = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => quiet,
  withTags: () => quiet,
}

const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  setProcessForkedChildSigner(null)
  for (const close of closers.splice(0)) await close()
})

function declarationOf(id: string, group?: string): AddonDeclaration {
  return { id, name: id, ...(group !== undefined ? { execution: { group } } : {}) }
}

async function hubWith(declaration: AddonDeclaration) {
  const delivered: string[] = []
  const signer: ForkedChildSigner = createForkedChildSigner({
    getProver: () => async (claims) => ({ ...claims, leafPem: 'LEAF', signature: 'SIG' }),
    logger: quiet,
    nodeId: 'hub',
  })
  const noted = signer.noteDelivered
  const spy: ForkedChildSigner = {
    ...signer,
    noteDelivered: (childId, sessionId) => {
      delivered.push(childId)
      noted(childId, sessionId)
    },
  }
  setProcessForkedChildSigner(spy)

  const socketNode = `fnd-${process.pid}-${Math.random().toString(36).slice(2)}`
  const registry = new LocalChildRegistry({
    server: createLocalTransport().createServer(socketNode),
    nodeStreamSigner: signForForkedChild,
  })
  await registry.start()
  // The runner stand-in connects under the id the spawner gives a runner: `resolveRunnerId`.
  const runnerId = resolveRunnerId(declaration, declaration.id)
  const received: NodeStreamDialInstruction[] = []
  const child = new LocalChildClient({
    nodeId: socketNode,
    childId: runnerId,
    caps: [],
    dispatch: async () => null,
  })
  child.onAddonCall(async (call) => {
    const instruction: unknown = call.args
    if (call.target === 'node-streams' && isInstruction(instruction)) received.push(instruction)
    return { status: 'accepted' }
  })
  await child.start()
  closers.push(async () => {
    await child.close()
    await registry.close()
  })

  // The hub registry in its real shape, built without its boot wiring: only the two members
  // `forwardNodeStreamDial` reads (the gateway and the addon declarations).
  const hub = Object.create(AddonRegistryService.prototype)
  const entries = new Map<string, { declaration: AddonDeclaration }>([
    [declaration.id, { declaration }],
  ])
  Reflect.set(hub, 'addonEntries', entries)
  Reflect.set(
    hub,
    'addonCallGateway',
    new AddonCallGateway({
      hubNodeId: 'hub',
      resolveNode: () => 'hub',
      resolveChildId: (addonId) => {
        const decl = entries.get(addonId)?.declaration
        return decl ? resolveRunnerId(decl, addonId) : addonId
      },
      getChildRegistry: () => registry,
      broker: { registry: null, call: () => Promise.reject(new Error('no remote leg')) },
    }),
  )
  const forward = (instruction: NodeStreamDialInstruction) =>
    hub.forwardNodeStreamDial(declaration.id, instruction)
  return { forward, child, delivered, received, runnerId }
}

function isInstruction(value: unknown): value is NodeStreamDialInstruction {
  return typeof value === 'object' && value !== null && Reflect.has(value, 'sessionId')
}

const instruction = (sessionId: string): NodeStreamDialInstruction =>
  // The instruction's other fields are not read by the hub-side bookkeeping under test.
  Object.assign(Object.create(null), { sessionId })

const claims = (sessionId: string) =>
  ({
    sessionId,
    role: 'offerer',
    hubCertSha256: FINGERPRINT,
    timestampMs: Date.now(),
  }) as const

describe('forwardNodeStreamDial for a hub-local forked addon', () => {
  it.each([
    ['an ungrouped addon', declarationOf('provider-solo'), 'provider-solo'],
    [
      'a grouped addon (the runner id is the GROUP)',
      declarationOf('export-google', 'integrations'),
      'integrations',
    ],
  ])('%s: the runner it noted is the id the signer sees, so the offerer proof is admitted', async (_n, declaration, runnerId) => {
    const w = await hubWith(declaration)
    expect(w.runnerId).toBe(runnerId)
    await w.forward(instruction('sess-1'))
    expect(w.received.map((i) => i.sessionId)).toEqual(['sess-1'])
    expect(w.delivered).toEqual([runnerId])
    const signed = await w.child.signNodeStreamProof(claims('sess-1'))
    expect(signed).toEqual({ signature: 'SIG', leafPem: 'LEAF' })
  })

  it('a session never forwarded to this runner is refused by code', async () => {
    const w = await hubWith(declarationOf('export-google', 'integrations'))
    await expect(w.child.signNodeStreamProof(claims('never'))).rejects.toMatchObject({
      code: 'ticket-unknown',
    })
  })
})
