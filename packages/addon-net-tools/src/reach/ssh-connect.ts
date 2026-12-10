import type {
  NetReachRefusal,
  NetReachScanResult,
  NetReachSignIn,
  NetReachSshTarget,
  NetSshHostKey,
} from '@dominevo/types'
import { Client } from 'ssh2'
import { describeHostKey } from './ssh-host-key.js'

export const SSH_READY_TIMEOUT_MS = 15_000

export type PinnedSshOpen = { readonly kind: 'ready'; readonly client: Client } | NetReachRefusal

/** ssh2 marks where a failure happened in `level`. */
function errorLevel(err: Error): string | null {
  return 'level' in err && typeof err.level === 'string' ? err.level : null
}

function refusalOf(err: Error): NetReachRefusal {
  const level = errorLevel(err)
  if (level === 'client-authentication')
    return {
      kind: 'refused',
      reason: 'sign-in-failed',
      detail: 'the server refused the sign-in',
    }
  if (level === 'client-socket' || level === 'client-timeout' || level === 'client-dns')
    return { kind: 'refused', reason: 'unreachable', detail: err.message }
  return { kind: 'refused', reason: 'failed', detail: err.message }
}

/**
 * Open an SSH connection that speaks ONLY to the pinned key. The verifier runs
 * during key exchange, before any sign-in: a server presenting another key is
 * hung up on with nothing sent, and the answer names what it presented.
 */
export function openPinnedSsh(
  target: NetReachSshTarget,
  signIn: NetReachSignIn,
  readyTimeoutMs: number = SSH_READY_TIMEOUT_MS,
): Promise<PinnedSshOpen> {
  return new Promise((resolve) => {
    const client = new Client()
    let mismatch: NetSshHostKey | null = null
    let settled = false
    const settle = (result: PinnedSshOpen): void => {
      if (settled) return
      settled = true
      if (result.kind !== 'ready') client.end()
      resolve(result)
    }
    client.once('ready', () => settle({ kind: 'ready', client }))
    client.on('error', (err) =>
      settle(
        mismatch !== null
          ? { kind: 'refused', reason: 'host-key-changed', presented: mismatch }
          : refusalOf(err),
      ),
    )
    client.once('close', () =>
      settle({
        kind: 'refused',
        reason: 'failed',
        detail: 'the connection closed before it was ready',
      }),
    )
    client.connect({
      host: target.address,
      port: target.port,
      username: signIn.username,
      ...(signIn.password !== undefined ? { password: signIn.password } : {}),
      ...(signIn.privateKey !== undefined ? { privateKey: signIn.privateKey } : {}),
      ...(signIn.passphrase !== undefined ? { passphrase: signIn.passphrase } : {}),
      readyTimeout: readyTimeoutMs,
      hostVerifier: (key: Buffer): boolean => {
        const presented = describeHostKey(key)
        if (presented.sha256 === target.pinnedSha256) return true
        mismatch = presented
        return false
      },
    })
  })
}

/**
 * Read the host key a server presents and hang up. The verifier always answers
 * "no", so the handshake stops before the sign-in step: no user name and no
 * secret is ever sent by a scan.
 */
export function scanSshHostKey(
  address: string,
  port: number,
  readyTimeoutMs: number = SSH_READY_TIMEOUT_MS,
): Promise<NetReachScanResult> {
  return new Promise((resolve) => {
    const client = new Client()
    let presented: NetSshHostKey | null = null
    let settled = false
    const settle = (result: NetReachScanResult): void => {
      if (settled) return
      settled = true
      client.end()
      resolve(result)
    }
    const finish = (err: Error | null): void => {
      if (presented !== null) return settle({ kind: 'presented', hostKey: presented })
      if (err === null)
        return settle({
          kind: 'refused',
          reason: 'failed',
          detail: 'no host key was presented',
        })
      const refusal = refusalOf(err)
      settle({
        kind: 'refused',
        reason: refusal.reason === 'unreachable' ? 'unreachable' : 'failed',
        detail: err.message,
      })
    }
    client.on('error', (err) => finish(err))
    client.once('close', () => finish(null))
    client.connect({
      host: address,
      port,
      // Required by the client, never sent: the verifier below stops the handshake first.
      username: 'host-key-scan',
      readyTimeout: readyTimeoutMs,
      hostVerifier: (key: Buffer): boolean => {
        presented = describeHostKey(key)
        return false
      },
    })
  })
}
