/**
 * A whole transfer, without a network: in-memory file systems behind a scripted reach port whose
 * byte paths are the real ones (loopback HTTP for tickets on the hub's node, the in-memory node
 * stream for an agent). What the pipes do is therefore what production does; only the SFTP
 * connection at the far end of each share is a Map.
 */
import { posix } from 'node:path'
import type {
  AddonNodeStreams,
  NetFileEntry,
  NetLostAccess,
  NetReachListResult,
  NetReachRefusal,
  NetShareRoute,
  NodeStreamSession,
} from '@dominevo/types'
import type { ReachPort } from '../reach-port.js'
import { writtenAnswer } from '../shared/upload-answer.js'
import type { PipeEnvironment, PipePlace } from '../transfers/byte-pipe.js'
import {
  ALICE,
  type HubFixtureOptions,
  hostInput,
  hubFixture,
  keyOf,
  shareInput,
  silentLogger,
} from './hub-fixture.js'
import { type NodeStreamsPair, nodeStreamsPair } from './node-streams-fixture.js'
import { type LoopbackPeerBytes, loopbackPeerBytes } from './peer-bytes-fixture.js'

interface FsEntry {
  readonly kind: 'file' | 'folder' | 'link'
  readonly bytes: Buffer
  readonly modifiedAt: number
}

/** One share's file system. Paths are absolute inside it. */
export class FakeFs {
  readonly entries = new Map<string, FsEntry>([['/data', folder(0)]])
  /** Writes finished and discarded, for assertions. */
  readonly discarded: string[] = []
  put(path: string, content: string | Buffer, modifiedAt = 1_000): void {
    this.mkdirs(posix.dirname(path))
    this.entries.set(path, {
      kind: 'file',
      bytes: typeof content === 'string' ? Buffer.from(content) : content,
      modifiedAt,
    })
  }
  link(path: string): void {
    this.mkdirs(posix.dirname(path))
    this.entries.set(path, { kind: 'link', bytes: Buffer.alloc(0), modifiedAt: 0 })
  }
  mkdirs(path: string): void {
    if (path === '/' || this.entries.has(path)) return
    this.mkdirs(posix.dirname(path))
    this.entries.set(path, folder(0))
  }
  has(path: string): boolean {
    return this.entries.has(path)
  }
  read(path: string): string | null {
    return this.entries.get(path)?.bytes.toString('utf8') ?? null
  }
  size(path: string): number | null {
    return this.entries.get(path)?.bytes.length ?? null
  }
  children(path: string): string[] {
    return [...this.entries.keys()].filter((key) => key !== path && posix.dirname(key) === path)
  }
  /** Every path under `path`, files and folders, relative to it. */
  tree(path: string): string[] {
    return [...this.entries.keys()]
      .filter((key) => key.startsWith(`${path}/`))
      .map((key) => key.slice(path.length + 1))
      .sort()
  }
}

const folder = (modifiedAt: number): FsEntry => ({
  kind: 'folder',
  bytes: Buffer.alloc(0),
  modifiedAt,
})

const refusal = (reason: 'not-found' | 'exists' | 'failed', detail: string): NetReachRefusal => ({
  kind: 'refused',
  reason,
  detail,
})

export interface WorldHost {
  readonly name: string
  readonly node: string
  readonly fs: FakeFs
  hostId: string
  shareId: string
}

export interface World {
  readonly fx: ReturnType<typeof hubFixture>
  readonly bytes: LoopbackPeerBytes
  readonly pairs: Map<string, NodeStreamsPair>
  readonly hosts: ReadonlyMap<string, WorldHost>
  /** Nodes the registry reports gone. */
  readonly offline: Set<string>
  /** Reads open at this moment and the most there ever were. */
  readonly reads: { open: number; peak: number }
  /** Every sink the world finished writing, in order. */
  readonly landed: string[]
  /** Hold every read open until released: lets a spec stop a copy halfway. */
  gate: { hold: Promise<void> | null }
  /** Hold the sink's reading of an agent upload until released: lets a spec watch backpressure. */
  sinkStall: { hold: Promise<void> | null }
  /** The next `n` node-stream opens are refused as exhausted. */
  pressure: { remaining: number; opened: number }
  /** Cut the next source after this many bytes. */
  cutAfter: { bytes: number | null; always: boolean }
  /** Paths whose removal the share refuses. */
  readonly refuseRemove: Set<string>
  /** Every node the hub asked about being offline, in order. */
  readonly asked: string[]
  /** What the node says of a finished write: who may not read the file any more. */
  lostAccess: { value: NetLostAccess | null }
  /** Slow every chunk by this many ms. */
  chunkDelayMs: { value: number }
  /** What the node's connector was asked, by operation name. */
  readonly ops: string[]
  /** Every `<protocol>:<address>` a connector call was routed to. */
  readonly routed: ReadonlySet<string>
  host(name: string): WorldHost
  /** The pipe's environment, wired to this world's transports. */
  pipeEnv(overrides?: { idleMs?: number }): PipeEnvironment
  /** A file on a world host as the pipe addresses it. */
  place(name: string, path: string): Promise<PipePlace>
  /** The share address a transfer names. */
  at(name: string, path?: string): { hostId: string; shareId: string; path: string }
  close(): Promise<void>
}

const CHUNK = 16 * 1024

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** `hosts`: name → node. The share of each starts at `/data`. */
export async function transferWorld(
  hostNodes: Readonly<Record<string, string>>,
  options: Omit<HubFixtureOptions, 'reach' | 'peerBytes' | 'nodeStreams'> = {},
  /** The share protocol of a host; every host not named is SFTP. */
  protocols: Readonly<Record<string, 'sftp' | 'smb'>> = {},
): Promise<World> {
  const bytes = await loopbackPeerBytes('hub')
  const pairs = new Map<string, NodeStreamsPair>()
  const nodeStreams: AddonNodeStreams = {
    offer: () => ({ kind: 'refused', code: 'dial-failed', detail: 'the hub only opens' }),
    open: async (offer) => {
      world.pressure.opened += 1
      if (world.pressure.remaining > 0) {
        world.pressure.remaining -= 1
        return { kind: 'refused', code: 'node-sessions-exhausted', detail: 'the pool is full' }
      }
      const pair = pairs.get(offer.nodeId)
      if (pair === undefined) return { kind: 'refused', code: 'node-offline', detail: offer.nodeId }
      return pair.hub.open(offer)
    },
  }
  const worldHosts = new Map<string, WorldHost>()
  const byAddress = new Map<string, FakeFs>()
  const reads = { open: 0, peak: 0 }
  const landed: string[] = []
  const ops: string[] = []
  const offline = new Set<string>()
  const pressure = { remaining: 0, opened: 0 }
  const cutAfter: { bytes: number | null; always: boolean } = { bytes: null, always: false }
  const refuseRemove = new Set<string>()
  const asked: string[] = []
  const chunkDelayMs = { value: 0 }
  const lostAccess: { value: NetLostAccess | null } = { value: null }
  const gate: { hold: Promise<void> | null } = { hold: null }
  const sinkStall: { hold: Promise<void> | null } = { hold: null }

  const routed = new Set<string>()
  const fsOf = (route: NetShareRoute): FakeFs => {
    routed.add(`${route.protocol}:${route.connection.target.address}`)
    const fs = byAddress.get(route.connection.target.address)
    if (fs === undefined) throw new Error(`no fake host at ${route.connection.target.address}`)
    return fs
  }
  const pairOf = (node: string): NodeStreamsPair => {
    let pair = pairs.get(node)
    if (pair === undefined) {
      pair = nodeStreamsPair(node)
      pairs.set(node, pair)
    }
    return pair
  }
  /** Feed a file out, a chunk at a time, honouring the consumer. */
  const streamOut = async (
    fs: FakeFs,
    path: string,
    out: {
      write(chunk: Buffer): boolean
      once(e: 'drain', l: () => void): unknown
      end(): unknown
      destroy(err?: Error): unknown
      readonly destroyed: boolean
    },
  ): Promise<void> => {
    const data = fs.entries.get(path)?.bytes ?? Buffer.alloc(0)
    reads.open += 1
    reads.peak = Math.max(reads.peak, reads.open)
    try {
      if (gate.hold !== null) await gate.hold
      const limit = cutAfter.bytes
      if (!cutAfter.always) cutAfter.bytes = null
      for (let at = 0; at < data.length; at += CHUNK) {
        if (out.destroyed) return
        if (limit !== null && at >= limit) {
          // Let what was written reach the reader first: a cut is a stream that BROKE, not one that never began.
          await sleep(30)
          out.destroy(new Error('cut'))
          return
        }
        if (chunkDelayMs.value > 0) await sleep(chunkDelayMs.value)
        if (!out.write(data.subarray(at, at + CHUNK)))
          await new Promise<void>((resolve) => out.once('drain', resolve))
      }
      out.end()
    } finally {
      reads.open -= 1
    }
  }

  const commitWrite = (
    fs: FakeFs,
    path: string,
    mode: 'create' | 'replace',
    body: Buffer,
  ): NetReachRefusal | null => {
    if (!fs.has(posix.dirname(path))) return refusal('not-found', 'no such folder')
    if (mode === 'create' && fs.has(path)) return refusal('exists', 'already there')
    fs.put(path, body, 5_000)
    landed.push(path)
    return null
  }

  const unused = async (): Promise<never> => {
    throw new Error('unused in a transfer world')
  }
  const reach: ReachPort = {
    shareBackends: async () => [
      { protocol: 'sftp', client: 'builtin', state: 'ready', detail: '' },
      { protocol: 'smb', client: 'python', state: 'ready', detail: '' },
    ],
    tcpProbe: async () => ({ kind: 'open', latencyMs: 1 }),
    reachNodes: async () => [...new Set(Object.values(hostNodes))],
    scanSshHostKey: async () => ({ kind: 'presented', hostKey: keyOf('a') }),
    shareProbe: async () => ({ kind: 'reachable' }),
    sshOfferShell: unused,
    shareStat: unused,
    shareOfferRead: unused,
    shareSaveFromTicket: unused,
    shareOfferSaveStream: unused,
    nodeOffline: async (node) => {
      asked.push(node)
      return offline.has(node)
    },
    shareList: async (_node, route, path): Promise<NetReachListResult> => {
      ops.push(`list ${path}`)
      const fs = fsOf(route)
      const here = fs.entries.get(path)
      if (here === undefined) return refusal('not-found', 'no such folder')
      if (here.kind !== 'folder') return refusal('failed', 'not a folder')
      const entries: NetFileEntry[] = fs.children(path).map((child) => {
        const entry = fs.entries.get(child)
        return {
          name: posix.basename(child),
          kind: entry?.kind ?? 'other',
          size: entry?.kind === 'file' ? entry.bytes.length : null,
          modifiedAt: entry?.modifiedAt ?? null,
          permissions: null,
        }
      })
      return { kind: 'listed', path, entries }
    },
    shareMkdir: async (_node, route, path) => {
      ops.push(`mkdir ${path}`)
      const fs = fsOf(route)
      if (fs.has(path)) return refusal('exists', 'already there')
      if (!fs.has(posix.dirname(path))) return refusal('not-found', 'no parent')
      fs.mkdirs(path)
      return { kind: 'done' }
    },
    shareRename: async (_node, route, from, to) => {
      ops.push(`rename ${from} ${to}`)
      const fs = fsOf(route)
      if (!fs.has(from)) return refusal('not-found', 'no such entry')
      if (fs.has(to)) return refusal('exists', 'already there')
      for (const key of [...fs.entries.keys()])
        if (key === from || key.startsWith(`${from}/`)) {
          const moved = fs.entries.get(key)
          fs.entries.delete(key)
          if (moved !== undefined) fs.entries.set(`${to}${key.slice(from.length)}`, moved)
        }
      return { kind: 'done' }
    },
    shareRemove: async (_node, route, path, recursive) => {
      ops.push(`remove ${path}${recursive ? ' -r' : ''}`)
      const fs = fsOf(route)
      if (!fs.has(path)) return refusal('not-found', 'no such entry')
      if (refuseRemove.has(path)) return refusal('failed', 'the share refuses')
      if (fs.children(path).length > 0) return refusal('failed', 'folder not empty')
      fs.entries.delete(path)
      return { kind: 'done' }
    },
    shareOfferFile: async (_node, route, path) => {
      ops.push(`offer ${path}`)
      const fs = fsOf(route)
      const file = fs.entries.get(path)
      if (file === undefined) return refusal('not-found', 'no such file')
      if (file.kind !== 'file') return refusal('failed', 'not a file')
      const offered = await bytes.peerBytes.offer({
        label: 'world source',
        declaredBytes: file.bytes.length,
        handler: (_req, res) => {
          res.writeHead(200, { 'content-type': 'application/octet-stream' })
          return streamOut(fs, path, res)
        },
      })
      if (offered.kind !== 'ticket') return refusal('failed', 'no ticket')
      return {
        kind: 'offered',
        name: posix.basename(path),
        size: file.bytes.length,
        ticket: offered.ticket,
      }
    },
    shareOfferDownloadStream: async (node, _hostId, route, path) => {
      ops.push(`offer-download ${path}`)
      const fs = fsOf(route)
      const file = fs.entries.get(path)
      if (file === undefined) return refusal('not-found', 'no such file')
      if (file.kind !== 'file') return refusal('failed', 'not a file')
      const made = pairOf(node).node.offer({
        purpose: 'net-files-download',
        label: 'world download',
        handler: (session: NodeStreamSession) => {
          session.stream.on('error', () => undefined)
          return streamOut(fs, path, session.stream)
        },
      })
      if (made.kind !== 'offer') return refusal('failed', 'no offer')
      return {
        kind: 'offer',
        offer: made.offer,
        name: posix.basename(path),
        size: file.bytes.length,
      }
    },
    shareWriteFromTicket: async (_node, route, path, ticket, mode) => {
      ops.push(`write ${path} ${mode}`)
      const fs = fsOf(route)
      const opened = await bytes.peerBytes.open(ticket).catch(() => null)
      if (opened === null) {
        fs.discarded.push(path)
        return refusal('failed', 'the source closed before a byte')
      }
      if (opened.kind !== 'body') return refusal('failed', `ticket: ${opened.code}`)
      const chunks: Buffer[] = []
      try {
        for await (const chunk of opened.body.stream) chunks.push(Buffer.from(chunk))
      } catch (err) {
        fs.discarded.push(path)
        return refusal('failed', err instanceof Error ? err.message : 'stream broke')
      }
      const body = Buffer.concat(chunks)
      const refused = commitWrite(fs, path, mode, body)
      return refused ?? writtenAnswer(body.length, lostAccess.value)
    },
    shareOfferUploadStream: async (node, _hostId, route, path, mode) => {
      ops.push(`offer-upload ${path} ${mode}`)
      const fs = fsOf(route)
      if (!fs.has(posix.dirname(path))) return refusal('not-found', 'no such folder')
      const made = pairOf(node).node.offer({
        purpose: 'net-files-upload',
        label: 'world upload',
        handler: (session: NodeStreamSession) => {
          const chunks: Buffer[] = []
          const wire = session.stream
          const listen = (): void => {
            wire.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
          }
          if (sinkStall.hold === null) listen()
          else void sinkStall.hold.then(listen)
          wire.once('end', () => {
            const body = Buffer.concat(chunks)
            const refused = commitWrite(fs, path, mode, body)
            wire.end(`${JSON.stringify(refused ?? writtenAnswer(body.length, lostAccess.value))}\n`)
          })
          wire.once('error', () => undefined)
          wire.once('close', () => {
            if (!landed.includes(path) || !fs.has(path)) fs.discarded.push(path)
          })
        },
      })
      if (made.kind !== 'offer') return refusal('failed', 'no offer')
      return { kind: 'offer', offer: made.offer, name: posix.basename(path), size: null }
    },
  }

  const fx = hubFixture([], {
    ...options,
    reach,
    peerBytes: bytes.peerBytes,
    nodeStreams,
    ownNodeId: 'hub',
  })
  const identity = await fx.hosts.saveIdentity({
    label: 'world',
    username: 'u',
    method: 'password',
    password: 'world-secret',
  })
  for (const [name, node] of Object.entries(hostNodes)) {
    const host = await fx.hosts.createHost(
      hostInput({ label: name, address: name, reachNodeId: node, identityId: identity.id }),
    )
    const protocol = protocols[name] ?? 'sftp'
    const share = await fx.hosts.addShare({
      hostId: host.id,
      share: shareInput({ protocol, name: 'data', startPath: '/data' }),
    })
    if (share === null) throw new Error('share not added')
    // An SMB share has no host key to pin.
    if (protocol === 'sftp') {
      await fx.hosts.checkHostKey({ hostId: host.id })
      await fx.hosts.trustHostKey({ hostId: host.id, sha256: keyOf('a').sha256 })
    }
    const fs = new FakeFs()
    byAddress.set(name, fs)
    worldHosts.set(name, { name, node, fs, hostId: host.id, shareId: share.id })
  }
  const world: World = {
    fx,
    bytes,
    pairs,
    hosts: worldHosts,
    offline,
    reads,
    landed,
    gate,
    sinkStall,
    pressure,
    cutAfter,
    refuseRemove,
    asked,
    lostAccess,
    chunkDelayMs,
    ops,
    routed,
    host: (name) => {
      const found = worldHosts.get(name)
      if (found === undefined) throw new Error(`no world host ${name}`)
      return found
    },
    pipeEnv: (overrides = {}) => ({
      reach,
      peerBytes: bytes.peerBytes,
      nodeStreams,
      ownNodeId: 'hub',
      logger: silentLogger(),
      ...overrides,
    }),
    place: async (name, path) => {
      const host = world.host(name)
      const routed = await fx.router(ALICE.userId, host.hostId, host.shareId, path, 'write')
      if (routed.kind !== 'route') throw new Error(`no route: ${routed.reason}`)
      return {
        hostId: host.hostId,
        reachNodeId: routed.reachNodeId,
        route: routed.route,
        path: routed.path,
      }
    },
    at: (name, path = '') => {
      const host = world.host(name)
      return { hostId: host.hostId, shareId: host.shareId, path }
    },
    close: () => bytes.close(),
  }
  return world
}
