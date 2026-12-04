/**
 * The identity the bridge boots with. A paired controller knows the bridge by username, uuid, setup
 * code and pairing directory: they must come back byte-identical whether the identity sits in the
 * default instance record or still only in the legacy settings, and a bridge whose identity cannot
 * be READ must refuse to boot instead of minting a new one.
 */
import { describe, expect, it } from 'vitest'
import { type IdentityPorts, resolveDefaultBridge, type StoredBridge } from '../hap-identity.js'
import type { HapBridgeBody } from '../hap-instance-kinds.js'

const PAIRED = {
  username: 'AA:BB:CC:11:22:33',
  uuid: '6f1d6c9e-0a52-5d0b-9d2e-0b1f3a9a7e44',
  pincode: '246-80-135',
}
const BODY: HapBridgeBody = {
  name: 'Home',
  ...PAIRED,
}
const FRESH: HapBridgeBody = {
  name: 'Home',
  username: '00:00:00:00:00:01',
  uuid: 'fresh-uuid',
  pincode: '135-79-246',
}

function ports(stored: StoredBridge, others = false) {
  const calls: string[] = []
  const impl: IdentityPorts = {
    readRecord: async () => stored,
    otherBridgesExist: async () => others,
    putFresh: async (body) => void calls.push(`put:${body.username}`),
    mint: () => FRESH,
  }
  return { impl, calls }
}

describe('resolveDefaultBridge', () => {
  it('serves the record identity byte for byte', async () => {
    const { impl, calls } = ports({ kind: 'resolved', body: BODY })
    const boot = await resolveDefaultBridge(impl)
    expect(boot).toEqual({ kind: 'existing', identity: PAIRED })
    expect(calls).toEqual([])
  })

  it('mints only when neither the record nor another bridge exists', async () => {
    const { impl, calls } = ports({ kind: 'absent' })
    const boot = await resolveDefaultBridge(impl)
    expect(boot.kind).toBe('minted')
    expect(calls).toEqual([`put:${FRESH.username}`])
  })

  it('does not bring a deleted default bridge back while another bridge exists', async () => {
    const { impl, calls } = ports({ kind: 'absent' }, true)
    expect(await resolveDefaultBridge(impl)).toEqual({ kind: 'none' })
    expect(calls).toEqual([])
  })

  it('refuses to mint over an identity the keychain cannot serve', async () => {
    const { impl, calls } = ports({ kind: 'unavailable' })
    await expect(resolveDefaultBridge(impl)).rejects.toThrow(/keychain cannot serve/)
    expect(calls).toEqual([])
  })
})
