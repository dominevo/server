/**
 * The node side of a terminal reached from an agent (planning#1168): the SSH shell is opened HERE,
 * on the node the operator chose, and handed to the hub as a node stream.
 *
 * Order matters: the pinned host key and the sign-in are settled FIRST, so their refusals come
 * back as the cap's unary answer, before any offer exists. Only a live shell is offered. An offer
 * nobody takes within its TTL closes the shell again (D391: logged, never silent).
 */
import type {
  AddonNodeStreams,
  IScopedLogger,
  NetReachShellOfferResult,
  NetReachSignIn,
  NetReachSshTarget,
  NodeStreamSession,
} from '@dominevo/types'
import {
  dataFrames,
  FrameDecoder,
  encodeFrame,
  RelayFramingError,
} from '../shared/terminal-relay-framing.js'
import { type OpenLocalShell, openPinnedShell, type TerminalShell } from './ssh-shell.js'

export const NET_TERMINAL_PURPOSE = 'net-terminal'

/** A little past the offer's own expiry, so a take at the last moment is not raced. */
const UNTAKEN_SLACK_MS = 1_000

export interface ShellOfferDeps {
  readonly logger: IScopedLogger
  readonly nodeId: string
  /** Absent when this process has no node-streams facility: refused by name. */
  readonly nodeStreams: AddonNodeStreams | undefined
  readonly openShell?: OpenLocalShell
  readonly now?: () => number
}

export interface ShellOfferInput {
  readonly hostId: string
  readonly target: NetReachSshTarget
  readonly signIn: NetReachSignIn
  readonly cols: number
  readonly rows: number
}

/** Pump the shell and the session into each other, both ways, no byte unread (D447). */
function relay(
  deps: ShellOfferDeps,
  tags: { readonly hostId: string; readonly nodeId: string },
  shell: TerminalShell,
  session: NodeStreamSession,
): void {
  const { logger } = deps
  const wire = session.stream
  const decoder = new FrameDecoder()
  let exit: { code: number | null; signal: string | null } = { code: null, signal: null }
  let over = false
  const finish = (outcome: string): void => {
    if (over) return
    over = true
    shell.stream.destroy()
    shell.close()
    logger.info('net-reach: terminal relay ended', { tags, meta: { outcome } })
  }

  // shell → hub
  shell.stream.on('data', (chunk: Buffer) => {
    let flowing = true
    for (const f of dataFrames(chunk)) flowing = wire.write(f) && flowing
    if (flowing) return
    shell.stream.pause()
    wire.once('drain', () => shell.stream.resume())
  })
  shell.stream.once('exit', (code?: number, signal?: string) => {
    exit = {
      code: typeof code === 'number' ? code : null,
      signal: typeof signal === 'string' ? signal : null,
    }
  })
  shell.stream.once('close', () => {
    if (over) return
    // The exit status is the last thing the hub reads; the half-close tells it nothing follows.
    wire.end(encodeFrame({ type: 'exit', ...exit }))
    finish('shell-exited')
  })
  shell.stream.once('error', () => {
    if (over) return
    wire.end(encodeFrame({ type: 'error', reason: 'shell-error' }))
    finish('shell-error')
  })

  // hub → shell
  wire.on('data', (chunk: Buffer) => {
    let frames
    try {
      frames = decoder.push(chunk)
    } catch (err) {
      const reason = err instanceof RelayFramingError ? err.message : 'bad frame'
      logger.warn('net-reach: terminal relay refused a frame', { tags, meta: { reason } })
      session.end('error')
      return
    }
    for (const f of frames) {
      if (f.type === 'resize') shell.resize({ cols: f.cols, rows: f.rows })
      else if (f.type === 'data') {
        if (!shell.stream.write(f.payload)) {
          wire.pause()
          shell.stream.once('drain', () => wire.resume())
        }
      }
    }
  })
  wire.on('error', () => undefined)
  void session.ended.then((end) => {
    logger.info('net-reach: terminal session ended', {
      tags,
      meta: { reason: end.reason, bytesIn: end.bytesIn, bytesOut: end.bytesOut },
    })
    finish(`session-${end.reason}`)
  })
}

export async function offerShell(
  deps: ShellOfferDeps,
  input: ShellOfferInput,
): Promise<NetReachShellOfferResult> {
  const { logger } = deps
  const tags = { hostId: input.hostId, nodeId: deps.nodeId }
  if (deps.nodeStreams === undefined) {
    logger.warn('net-reach: terminal refused, this node has no node-streams facility', { tags })
    return {
      kind: 'refused',
      reason: 'failed',
      detail: 'this node has no node-streams facility; update it',
    }
  }
  const opened = await (deps.openShell ?? openPinnedShell)(input.target, input.signIn, {
    cols: input.cols,
    rows: input.rows,
  })
  if (opened.kind !== 'shell') {
    logger.warn('net-reach: terminal refused before any offer', {
      tags,
      meta: { reason: opened.reason },
    })
    return opened
  }
  const { shell } = opened
  let taken = false
  const offered = deps.nodeStreams.offer({
    purpose: NET_TERMINAL_PURPOSE,
    label: 'net-tools shell',
    handler: (session) => {
      taken = true
      logger.info('net-reach: terminal offer taken', { tags })
      relay(deps, tags, shell, session)
    },
  })
  if (offered.kind !== 'offer') {
    shell.stream.destroy()
    shell.close()
    logger.warn('net-reach: terminal offer refused', { tags, meta: { code: offered.code } })
    return { kind: 'refused', reason: 'failed', detail: `offer refused: ${offered.code}` }
  }
  const untaken = setTimeout(
    () => {
      if (taken) return
      shell.stream.destroy()
      shell.close()
      logger.warn('net-reach: terminal offer was not taken, the shell is closed', {
        tags,
        meta: { offerId: offered.offer.offerId },
      })
    },
    Math.max(0, offered.offer.expiresAtMs - (deps.now ?? Date.now)()) + UNTAKEN_SLACK_MS,
  )
  untaken.unref()
  logger.info('net-reach: terminal offered', { tags, meta: { offerId: offered.offer.offerId } })
  return { kind: 'offer', offer: offered.offer }
}
