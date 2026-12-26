/**
 * A secret belongs to an addon, not to the runner it shares with others (planning#1626, D1267).
 *
 * The runner, the parent's registry and the keychain are the real ones. The row that was already
 * there is written the way the hub wrote it while a grouped runner was stamped with its group id:
 * its owner is the addon, and only `updatedBy` names the group.
 *
 * Disarm: take `keychain` out of `ADDON_KEYED_CAPS` and the runner is `ml` again, which owns nothing.
 */
import { promises as fsp } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CapCallInput } from '../../../kernel/transport/child-cap-protocol.js'
import { createLocalTransport } from '../../../kernel/transport/create-local-transport.js'
import { LocalChildClient } from '../../../kernel/transport/local-child-client.js'
import { LocalChildRegistry } from '../../../kernel/transport/local-child-registry.js'
import { RunnerOfAddon } from '../../../kernel/transport/runner-of-addon.js'
import { buildKeySourceCandidates } from '../key-sources.js'
import { KeychainService } from '../keychain-service.js'
import { KEYCHAIN_SECRETS_COLLECTION, KeychainRepository } from '../keychain-store.js'
import { createKeychainUsageCheck } from '../keychain-usage.js'
import { MemoryDoor } from './memory-door.js'

const OLD_REF = 'secret://model-studio/global/plusCatalogPlusApiKey'
const SIBLING_REF = 'secret://ai/global/token'

let dataDir: string
let door: MemoryDoor
let service: KeychainService
const open: { close: () => Promise<void> }[] = []

beforeEach(async () => {
  dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'keychain-group-'))
  door = new MemoryDoor()
  service = await bootHub()
  await service.put('model-studio', OLD_REF, 'stored-before-the-change')
  await service.put('ai', SIBLING_REF, 'of-the-sibling')
  const table = door.tables.get(KEYCHAIN_SECRETS_COLLECTION)
  const row = table?.get(OLD_REF)
  if (table === undefined || row === undefined) throw new Error('the fixture row is not there')
  table.set(OLD_REF, { ...row, updatedBy: 'addon:ml' })
})

afterEach(async () => {
  for (const o of open.splice(0)) await o.close()
  await fsp.rm(dataDir, { recursive: true, force: true })
})

async function bootHub(): Promise<KeychainService> {
  const booted = new KeychainService({
    repo: new KeychainRepository(door),
    candidates: () =>
      buildKeySourceCandidates({ dataDir, secretsDir: path.join(dataDir, 'run-secrets') }),
    dataDir,
    events: { emit: () => undefined },
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    usage: createKeychainUsageCheck(door),
  })
  await booted.init()
  return booted
}

/** The `ml` runner of a hub, connected to the hub's own registry, with the keychain behind it. */
async function mlRunner(): Promise<LocalChildClient> {
  const map = new RunnerOfAddon()
  for (const addonId of ['ai', 'model-studio', 'benchmark']) map.record(addonId, 'ml')
  const serve = async ({ method, args, callerAddonId }: CapCallInput): Promise<unknown> => {
    const refs: unknown = Reflect.get(Object(args), 'refs')
    const ref: unknown = Reflect.get(Object(args), 'ref')
    const caller = callerAddonId ?? null
    if (method === 'put') return service.put(caller, String(ref), 'changed-by-the-addon')
    return service.resolve(caller, Array.isArray(refs) ? refs.map(String) : [])
  }
  const registry = new LocalChildRegistry({
    server: createLocalTransport().createServer(`hub-${path.basename(dataDir)}`),
    resolveChildIdForAddon: map.resolve,
    onUnownedCall: serve,
  })
  await registry.start()
  const client = new LocalChildClient({
    nodeId: `hub-${path.basename(dataDir)}`,
    childId: 'ml',
    caps: [],
    dispatch: async () => null,
  })
  await client.start()
  open.push(client, registry)
  return client
}

const resolveAs = (
  runner: LocalChildClient,
  actingAddonId: string,
  refs: readonly string[],
): Promise<unknown> =>
  runner.callOut({ capName: 'keychain', method: 'resolve', args: { refs }, actingAddonId })

describe('the secrets of an addon in a shared runner', () => {
  it('a value stored before the change is read back by its addon, after a restart too', async () => {
    service = await bootHub()
    const runner = await mlRunner()
    expect(await resolveAs(runner, 'model-studio', [OLD_REF])).toEqual({
      [OLD_REF]: { kind: 'value', value: 'stored-before-the-change', version: 1 },
    })
  })

  it('SECURITY: an addon of the runner does not read the value of another', async () => {
    const runner = await mlRunner()
    expect(await resolveAs(runner, 'benchmark', [OLD_REF, SIBLING_REF])).toEqual({
      [OLD_REF]: { kind: 'forbidden' },
      [SIBLING_REF]: { kind: 'forbidden' },
    })
  })

  it('SECURITY: the group id owns nothing', async () => {
    expect(await service.resolve('ml', [OLD_REF])).toEqual({ [OLD_REF]: { kind: 'forbidden' } })
  })

  it('the addon updates its value in place, and the row names the addon', async () => {
    const runner = await mlRunner()
    await runner.callOut({
      capName: 'keychain',
      method: 'put',
      args: { ref: OLD_REF },
      actingAddonId: 'model-studio',
    })
    expect(door.tables.get(KEYCHAIN_SECRETS_COLLECTION)?.get(OLD_REF)).toMatchObject({
      owner: 'model-studio',
      version: 2,
      updatedBy: 'addon:model-studio',
    })
  })
})
