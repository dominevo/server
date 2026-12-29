/**
 * The default gateways of this host. A gateway that translates addresses stands for everybody behind
 * it, so a request that comes from one does not say where its caller is (D1313).
 *
 * A reader of a table answers `null` when there is no route in it at all: such a table was not read,
 * which is not the same as a host without a gateway.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { normalizeIp } from '@dominevo/server/system'
import type { HubPlaces } from '../api/health/hub-proof-judge.js'
import { listOwnAddresses } from './client-address.js'

const run = promisify(execFile)
const COMMAND = { timeout: 1_500, maxBuffer: 4 * 1024 * 1024, windowsHide: true } as const

const lines = (text: string): readonly string[] => text.split(/\r?\n/)
const addresses = (found: readonly (string | undefined)[]): readonly string[] =>
  found.map((ip) => normalizeIp(ip ?? '').toLowerCase()).filter((ip) => isIP(ip) !== 0)

/** `/proc/net/route`: hexadecimal, each address with its bytes reversed. */
export function gatewaysOfProcRoute(table: string): readonly string[] | null {
  const routes = lines(table).filter((line) => /^\S+\s+[0-9A-F]{8}\s+[0-9A-F]{8}\s/i.test(line))
  if (routes.length === 0) return null
  return addresses(
    routes.map((line) => {
      const [, destination, gateway, , , , , mask] = line.trim().split(/\s+/)
      const isDefault = destination === '00000000' && mask === '00000000'
      if (!isDefault || gateway === undefined || !/^(?!0{8})[0-9A-F]{8}$/i.test(gateway)) return
      return [...Buffer.from(gateway, 'hex')].reverse().join('.')
    }),
  )
}

/** `/proc/net/ipv6_route`: 32 hexadecimal digits for an address. */
export function gatewaysOfProcRoute6(table: string): readonly string[] | null {
  const routes = lines(table).filter((line) => /^[0-9a-f]{32}\s+[0-9a-f]{2}\s/i.test(line))
  if (routes.length === 0) return null
  return addresses(
    routes.map((line) => {
      const [destination, prefix, , , gateway] = line.trim().split(/\s+/)
      const isDefault = prefix === '00' && /^0{32}$/.test(destination ?? '')
      if (!isDefault || gateway === undefined || !/^(?!0{32})[0-9a-f]{32}$/i.test(gateway)) return
      const groups = gateway.match(/.{4}/g) ?? []
      return new URL(`http://[${groups.join(':')}]`).hostname.slice(1, -1)
    }),
  )
}

/** `netstat -rn` of macOS. */
export function gatewaysOfNetstat(table: string): readonly string[] | null {
  const routes = lines(table).filter((line) => /^\S+\s+\S+\s+U\w*\s/.test(line))
  if (routes.length === 0) return null
  return addresses(routes.map((line) => /^default\s+(\S+)/.exec(line)?.[1]))
}

/** `route print` of Windows. The words are in the language of the system, the columns are not. */
export function gatewaysOfRoutePrint(table: string): readonly string[] | null {
  if (!/^\s*\d+(\.\d+){3}\s+\d+(\.\d+){3}\s|\s[0-9a-f:]*::?[0-9a-f:]*\/\d+\s/m.test(table))
    return null
  const v4 = [...table.matchAll(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\S+)/gm)].map((found) => found[1])
  const v6 = [...table.matchAll(/\s::\/0\s+(\S+)/g)].map((found) => found[1])
  return addresses([...v4, ...v6])
}

/** The gateways of all tables. Throws when none of them has a route. */
export function gatewaysOf(tables: readonly (readonly string[] | null)[]): readonly string[] {
  const read = tables.filter((gateways) => gateways !== null)
  if (read.length === 0) throw new Error('there is no route in the routing table')
  return read.flat()
}

/** A host without IPv6 has no such file. */
async function readProcRoute6(): Promise<string> {
  try {
    return await readFile('/proc/net/ipv6_route', 'utf8')
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return ''
    throw error
  }
}

async function readDefaultGateways(): Promise<readonly string[]> {
  switch (process.platform) {
    case 'linux':
      return gatewaysOf([
        gatewaysOfProcRoute(await readFile('/proc/net/route', 'utf8')),
        gatewaysOfProcRoute6(await readProcRoute6()),
      ])
    case 'darwin':
      return gatewaysOf([
        gatewaysOfNetstat((await run('/usr/sbin/netstat', ['-rn'], COMMAND)).stdout),
      ])
    case 'win32': {
      const route = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'route.exe')
      return gatewaysOf([gatewaysOfRoutePrint((await run(route, ['print'], COMMAND)).stdout)])
    }
    default:
      throw new Error(`the routes of ${process.platform} are not read`)
  }
}

/** The addresses of this host and its default gateways. Rejects when the routes cannot be read. */
export async function readHubPlaces(): Promise<HubPlaces> {
  const gateways = await readDefaultGateways()
  return { own: listOwnAddresses(), gateways: new Set(gateways) }
}
