import { Duplex } from 'node:stream'
import type {
  AddonNodeStreams,
  IScopedLogger,
  NodeStreamOffer,
  NodeStreamSession,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { openRemoteShell } from '../hub/remote-shell.js'
import { hubFixture } from './hub-fixture.js'

const TARGET = { address: '127.0.0.1', port: 1, pinnedSha256: `SHA256:${'a'.repeat(43)}` }
const SIGN_IN = { username: 'root', password: 'fixture-host-secret' }
const OFFER: NodeStreamOffer = {
  offerId: 'offer-1',
  nodeId: 'node-02',
  addonId: '@dominevo/addon-net-tools',
  purpose: 'net-terminal',
  expiresAtMs: Date.now() + 30_000,
}

function quietLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

/** A node stream whose every write is held until the test completes it. */
function heldWire(): {
  session: NodeStreamSession
  held: Array<(err?: Error | null) => void>
} {
  const held: Array<(err?: Error | null) => void> = []
  const stream = new Duplex({
    read: () => undefined,
    write: (_chunk, _encoding, done) => {
      held.push(done)
    },
  })
  const session: NodeStreamSession = {
    sessionId: 'session-1',
    stream,
    end: () => undefined,
    ended: new Promise(() => undefined),
  }
  return { session, held }
}

describe('remote shell, hub side', () => {
  it('holds the next keystrokes until the node stream has taken the previous ones (D447)', async () => {
    const fx = hubFixture()
    fx.streamAnswer.shell = { kind: 'offer', offer: OFFER }
    const wire = heldWire()
    const nodeStreams: AddonNodeStreams = {
      offer: () => ({ kind: 'refused', code: 'dial-failed', detail: 'hub only opens' }),
      open: async () => ({ kind: 'session', session: wire.session }),
    }
    const opened = await openRemoteShell(
      { reach: fx.reach, nodeStreams, logger: quietLogger() },
      'node-02',
      'host-1',
    )(TARGET, SIGN_IN, { cols: 80, rows: 24 })
    if (opened.kind !== 'shell') throw new Error('expected a shell')
    const { stream } = opened.shell

    const big = Buffer.alloc(100_000, 0x61)
    // Past the high-water mark: the writer is told to wait.
    expect(stream.write(big)).toBe(false)
    expect(wire.held).toHaveLength(1)
    stream.write(big)
    // The second chunk is queued behind the first: the node stream has not been offered it.
    expect(wire.held).toHaveLength(1)
    wire.held[0]?.(null)
    await new Promise((resolve) => setImmediate(resolve))
    expect(wire.held).toHaveLength(2)
    stream.destroy()
  })
})
