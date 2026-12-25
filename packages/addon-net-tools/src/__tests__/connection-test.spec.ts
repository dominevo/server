import type {
  NetKnownHost,
  NetReachProbeResult,
  NetReachScanResult,
  NetReachTcpProbeResult,
  NetSshHostKey,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { runConnectionTest, type ConnectionTestDeps } from '../hosts/connection-test.js'
import type { ResolvedSignIn } from '../hosts/identity-vault.js'
import { permissionsOfMode } from '../reach/permissions.js'
import { ALICE, hostInput, hubFixture, keyOf } from './hub-fixture.js'

interface Script {
  open?: boolean
  scan?: NetReachScanResult
  pinned?: NetSshHostKey | null
  signIn?: ResolvedSignIn
  probe?: NetReachProbeResult
  tcp?: NetReachTcpProbeResult
}

/** Fake hub dependencies; `calls` records what reached the connector, secrets included. */
function fakeDeps(script: Script = {}) {
  const calls: string[] = []
  const sentSignIns: unknown[] = []
  let clock = 0
  const deps: ConnectionTestDeps = {
    reach: {
      scanSshHostKey: async () => {
        calls.push('scan')
        if (script.open === false)
          return {
            kind: 'refused',
            reason: 'unreachable',
            detail: 'connection refused',
          }
        return script.scan ?? { kind: 'presented', hostKey: keyOf('a') }
      },
      shareProbe: async (_node, route) => {
        calls.push(
          `probe:${route.protocol}:${'pinnedSha256' in route.connection.target ? route.connection.target.pinnedSha256 : (route.connection.target.share ?? 'no-share')}`,
        )
        sentSignIns.push(route.connection.signIn)
        return script.probe ?? { kind: 'reachable' }
      },
      shareList: async () => {
        throw new Error('not used')
      },
      shareOfferFile: async () => {
        throw new Error('not used')
      },
      shareStat: async () => {
        throw new Error('not used')
      },
      shareOfferRead: async () => {
        throw new Error('not used')
      },
      shareSaveFromTicket: async () => {
        throw new Error('not used')
      },
      shareOfferSaveStream: async () => {
        throw new Error('not used')
      },
      shareMkdir: async () => {
        throw new Error('not used')
      },
      shareRename: async () => {
        throw new Error('not used')
      },
      shareRemove: async () => {
        throw new Error('not used')
      },
      shareWriteFromTicket: async () => {
        throw new Error('not used')
      },
      sshOfferShell: async () => {
        throw new Error('not used')
      },
      shareOfferDownloadStream: async () => {
        throw new Error('not used')
      },
      shareOfferUploadStream: async () => {
        throw new Error('not used')
      },
      nodeOffline: async () => false,
      tcpProbe: async (_node, address, port) => {
        calls.push(`tcp:${address}:${port}`)
        return script.tcp ?? { kind: 'open', latencyMs: 5 }
      },
      shareBackends: async () => [],
      reachNodes: async () => [],
    },
    now: () => (clock += 4),
    pinFor: async (hostId, port): Promise<NetKnownHost | null> =>
      script.pinned === null || script.pinned === undefined
        ? null
        : {
            hostId,
            ownerUserId: ALICE.userId,
            address: 'nas.example.com',
            port,
            hostKey: script.pinned,
            pinnedAt: 1,
          },
    resolveSignIn: async () =>
      script.signIn ?? {
        kind: 'sign-in',
        signIn: { username: 'admin', password: 'p4ss' },
      },
  }
  return { deps, calls, sentSignIns }
}

const input = {
  address: 'nas.example.com',
  port: 22,
  reachNodeId: 'hub',
  identityId: 'i1',
  hostId: 'h1',
}

const outcomes = (steps: readonly { step: string; outcome: string; reason: string | null }[]) =>
  steps.map((s) => `${s.step}:${s.outcome}${s.reason === null ? '' : `:${s.reason}`}`)

describe('runConnectionTest', () => {
  it('names each step ok when the port answers, the key matches the pin and the sign-in lists', async () => {
    const { deps, calls, sentSignIns } = fakeDeps({ pinned: keyOf('a') })
    const result = await runConnectionTest(deps, input)
    expect(outcomes(result.steps)).toEqual(['reach:ok', 'host-key:ok', 'sign-in:ok'])
    expect(result.steps[0]?.latencyMs).toBe(4)
    expect(calls).toEqual(['scan', `probe:sftp:${keyOf('a').sha256}`])
    expect(sentSignIns).toHaveLength(1)
  })

  it('another protocol is refused by name before anything is scanned or sent', async () => {
    const { deps, calls, sentSignIns } = fakeDeps({ pinned: keyOf('a') })
    const result = await runConnectionTest(deps, { ...input, protocol: 'nfs' })
    expect(outcomes(result.steps)).toEqual([
      'reach:failed:failed',
      'host-key:skipped:earlier-step-failed',
      'sign-in:skipped:earlier-step-failed',
    ])
    expect(result.steps[0]?.detail).toContain('"nfs"')
    expect(calls).toEqual([])
    expect(sentSignIns).toEqual([])
  })

  describe('smb', () => {
    const smbInput = { ...input, port: undefined, protocol: 'smb' as const, shareName: 'media' }

    it('reaches by TCP on 445, has no host key to confirm, and signs in through the backend probe', async () => {
      const { deps, calls, sentSignIns } = fakeDeps()
      const result = await runConnectionTest(deps, smbInput)
      expect(outcomes(result.steps)).toEqual([
        'reach:ok',
        'host-key:skipped:not-applicable',
        'sign-in:ok',
      ])
      expect(calls).toEqual(['tcp:nas.example.com:445', 'probe:smb:media'])
      expect(sentSignIns).toHaveLength(1)
    })

    it('signs in without a tree connect when no share is named', async () => {
      const { deps, calls } = fakeDeps()
      await runConnectionTest(deps, { ...smbInput, shareName: undefined })
      expect(calls).toContain('probe:smb:no-share')
    })

    it('a closed port stops at reach and no secret is sent', async () => {
      const { deps, sentSignIns } = fakeDeps({
        tcp: { kind: 'refused', reason: 'unreachable', detail: 'connection refused' },
      })
      const result = await runConnectionTest(deps, smbInput)
      expect(outcomes(result.steps)).toEqual([
        'reach:failed:unreachable',
        'host-key:skipped:earlier-step-failed',
        'sign-in:skipped:earlier-step-failed',
      ])
      expect(sentSignIns).toEqual([])
    })

    it('names a refused sign-in, and a node that cannot serve smb', async () => {
      const wrong = fakeDeps({
        probe: { kind: 'refused', reason: 'sign-in-failed', detail: 'wrong password' },
      })
      expect(outcomes((await runConnectionTest(wrong.deps, smbInput)).steps)[2]).toBe(
        'sign-in:failed:sign-in-failed',
      )
      const unserved = fakeDeps({
        probe: {
          kind: 'refused',
          reason: 'kind-not-supported',
          detail: 'the smb share client is not available on node-b: no Python',
        },
      })
      const answer = await runConnectionTest(unserved.deps, smbInput)
      expect(answer.steps[2]).toMatchObject({
        outcome: 'failed',
        detail: expect.stringContaining('node-b'),
      })
    })

    it('a sign-in with no identity chosen is no-sign-in, nothing is sent', async () => {
      const { deps, sentSignIns } = fakeDeps()
      const result = await runConnectionTest(deps, { ...smbInput, identityId: null })
      expect(outcomes(result.steps)[2]).toBe('sign-in:failed:no-sign-in')
      expect(sentSignIns).toEqual([])
    })
  })

  it('an explicit sftp protocol runs the same three steps through the backend probe', async () => {
    const { deps, calls } = fakeDeps({ pinned: keyOf('a') })
    const result = await runConnectionTest(deps, { ...input, protocol: 'sftp' })
    expect(outcomes(result.steps)).toEqual(['reach:ok', 'host-key:ok', 'sign-in:ok'])
    expect(calls).toEqual(['scan', `probe:sftp:${keyOf('a').sha256}`])
  })

  it('a closed port stops at reach: nothing is scanned and no secret is sent', async () => {
    const { deps, calls } = fakeDeps({ open: false, pinned: keyOf('a') })
    const result = await runConnectionTest(deps, input)
    expect(outcomes(result.steps)).toEqual([
      'reach:failed:unreachable',
      'host-key:skipped:earlier-step-failed',
      'sign-in:skipped:earlier-step-failed',
    ])
    expect(calls).toEqual(['scan'])
  })

  it('an unconfirmed key is shown as unknown and the sign-in is NOT sent', async () => {
    const { deps, calls, sentSignIns } = fakeDeps({ pinned: null })
    const result = await runConnectionTest(deps, input)
    expect(outcomes(result.steps)).toEqual([
      'reach:ok',
      'host-key:failed:host-key-unknown',
      'sign-in:skipped:host-key-unknown',
    ])
    expect(result.steps[1]?.hostKey).toEqual(keyOf('a'))
    expect(calls).toEqual(['scan'])
    expect(sentSignIns).toEqual([])
  })

  it('an unsaved host (no hostId) has nothing pinned: unknown, never a sign-in', async () => {
    const { deps, sentSignIns } = fakeDeps({ pinned: keyOf('a') })
    const result = await runConnectionTest(deps, {
      ...input,
      hostId: undefined,
    })
    expect(outcomes(result.steps)).toEqual([
      'reach:ok',
      'host-key:failed:host-key-unknown',
      'sign-in:skipped:host-key-unknown',
    ])
    expect(sentSignIns).toEqual([])
  })

  it('a changed key is a hard stop that shows what the server presented', async () => {
    const { deps, sentSignIns } = fakeDeps({ pinned: keyOf('b') })
    const result = await runConnectionTest(deps, input)
    expect(outcomes(result.steps)).toEqual([
      'reach:ok',
      'host-key:failed:host-key-changed',
      'sign-in:skipped:host-key-changed',
    ])
    expect(result.steps[1]?.hostKey).toEqual(keyOf('a'))
    expect(sentSignIns).toEqual([])
  })

  it('names why the sign-in step failed, per cause', async () => {
    const wrong = fakeDeps({
      pinned: keyOf('a'),
      probe: { kind: 'refused', reason: 'sign-in-failed', detail: 'rejected' },
    })
    expect(outcomes((await runConnectionTest(wrong.deps, input)).steps)[2]).toBe(
      'sign-in:failed:sign-in-failed',
    )
    const none = fakeDeps({ pinned: keyOf('a') })
    expect(
      outcomes((await runConnectionTest(none.deps, { ...input, identityId: null })).steps)[2],
    ).toBe('sign-in:failed:no-sign-in')
    const locked = fakeDeps({
      pinned: keyOf('a'),
      signIn: { kind: 'unavailable', detail: 'keychain locked' },
    })
    const result = await runConnectionTest(locked.deps, input)
    expect(outcomes(result.steps)[2]).toBe('sign-in:failed:sign-in-unavailable')
    expect(locked.sentSignIns).toEqual([])
  })

  it('a pin lookup that throws is a named host-key failure, never a throw', async () => {
    const { deps } = fakeDeps({ pinned: keyOf('a') })
    const broken: ConnectionTestDeps = {
      ...deps,
      pinFor: async () => {
        throw new Error('trust ledger offline')
      },
    }
    const result = await runConnectionTest(broken, input)
    expect(outcomes(result.steps)[1]).toBe('host-key:failed:failed')
    expect(result.steps[1]?.detail).toBe('trust ledger offline')
    expect(outcomes(result.steps)[2]).toBe('sign-in:skipped:failed')
  })

  it('a sign-in lookup that throws is a named sign-in-unavailable failure', async () => {
    const { deps } = fakeDeps({ pinned: keyOf('a') })
    const broken: ConnectionTestDeps = {
      ...deps,
      resolveSignIn: async () => {
        throw new Error('vault locked')
      },
    }
    const result = await runConnectionTest(broken, input)
    expect(outcomes(result.steps)[2]).toBe('sign-in:failed:sign-in-unavailable')
    expect(result.steps[2]?.detail).toBe('vault locked')
  })

  it('never puts a secret in the answer', async () => {
    const { deps } = fakeDeps({
      pinned: keyOf('a'),
      probe: { kind: 'refused', reason: 'failed', detail: 'boom' },
    })
    expect(JSON.stringify(await runConnectionTest(deps, input))).not.toContain('p4ss')
  })
})

describe('net-hosts testConnection', () => {
  it('runs from the host reach node and uses the hub-resolved identity', async () => {
    const fx = hubFixture()
    const identity = await fx.hosts.saveIdentity({
      label: 'nas',
      username: 'admin',
      method: 'password',
      password: 'fixture-host-secret',
    })
    const host = await fx.hosts.createHost(
      hostInput({
        label: 'NAS',
        address: 'nas.example.com',
        reachNodeId: 'node-02',
      }),
    )
    await fx.hosts.checkHostKey({ hostId: host.id })
    await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
    fx.calls.length = 0
    const result = await fx.hosts.testConnection({
      address: 'nas.example.com',
      port: 22,
      reachNodeId: 'node-02',
      identityId: identity.id,
      hostId: host.id,
      smbSigning: 'required',
      smbEncryption: 'if-offered',
      smbMinDialect: 'SMB2',
    })
    expect(outcomes(result.steps)).toEqual(['reach:ok', 'host-key:ok', 'sign-in:ok'])
    expect(fx.calls.map((c) => `${c.op}@${c.nodeId}`)).toEqual(['scan@node-02', 'probe@node-02'])
    expect(JSON.stringify(result)).not.toContain('fixture-host-secret')
  })
})

describe('permissionsOfMode', () => {
  it('spells the bits and keeps an unknown mode unknown', () => {
    expect(permissionsOfMode(0o100644)).toBe('rw-r--r--')
    expect(permissionsOfMode(0o040755)).toBe('rwxr-xr-x')
    expect(permissionsOfMode(0o104755)).toBe('rwsr-xr-x')
    expect(permissionsOfMode(0o041777)).toBe('rwxrwxrwt')
    expect(permissionsOfMode(undefined)).toBeNull()
  })
})
