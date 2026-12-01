/**
 * What a `--hub` run trusts and knows: the hub's TLS identity, the test user's
 * password, and the login that uses it. Kept apart from the browser run so each
 * rule can be tested against a throwaway CA and a fake page.
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import * as tls from 'node:tls'

export const TEST_USER = 'agent-admin'
const TLS_PROBE_TIMEOUT_MS = 10_000
const GROUP_OTHER_BITS = 0o077

export function defaultDominevoDir(): string {
  return path.join(os.homedir(), '.dominevo')
}

/** SHA-256 of a certificate's public key, base64: Chromium's `spki-list` format. */
export function spkiHash(cert: crypto.X509Certificate): string {
  const der = cert.publicKey.export({ type: 'spki', format: 'der' })
  return crypto.createHash('sha256').update(der).digest('base64')
}

export interface HubTarget {
  readonly hostname: string
  /** `''` means the scheme's default (443). */
  readonly port: string
}

/**
 * Trust the hub without turning verification off. Node connects with the hub's
 * CA file as the only trust anchor and the default host-name check, so the leaf
 * must chain to that CA AND cover the address used. The returned list holds the
 * LEAF's key hash only: Chromium then accepts that one certificate, never
 * "anything the CA signed" (`--ignore-certificate-errors-spki-list`).
 */
export async function trustedSpkiList(
  hub: HubTarget,
  hubKey: string,
  dir: string = defaultDominevoDir(),
): Promise<string[]> {
  const caFile = path.join(dir, `${hubKey}.ca.pem`)
  if (!fs.existsSync(caFile)) {
    throw new Error(`no CA for this hub: ${caFile} is missing (https hubs need it)`)
  }
  const caPem = fs.readFileSync(caFile)
  const port = Number(hub.port !== '' ? hub.port : 443)
  return new Promise<string[]>((resolve, reject) => {
    const socket = tls.connect(
      {
        host: hub.hostname,
        port,
        ca: caPem,
        // An IP is not a legal server name (RFC 6066); the SAN check below still runs on it.
        ...(net.isIP(hub.hostname) === 0 ? { servername: hub.hostname } : {}),
      },
      () => {
        const leaf = socket.getPeerX509Certificate()
        const ok = socket.authorized && leaf !== undefined
        const reason = String(socket.authorizationError)
        socket.end()
        if (!ok || leaf === undefined) {
          reject(new Error(`the hub certificate does not chain to ${caFile}: ${reason}`))
          return
        }
        resolve([spkiHash(leaf)])
      },
    )
    socket.setTimeout(TLS_PROBE_TIMEOUT_MS, () => {
      socket.destroy()
      reject(new Error('timed out reaching the hub for the certificate check'))
    })
    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
        const san =
          'cert' in err && err.cert instanceof Object && 'subjectaltname' in err.cert
            ? String(err.cert.subjectaltname)
            : 'unknown'
        reject(
          new Error(
            `the hub certificate does not cover ${hub.hostname}: its SAN is ${san}. Use an address it lists.`,
          ),
        )
        return
      }
      reject(new Error(`cannot verify the hub certificate: ${err.message}`))
    })
  })
}

/** The test user's password. Refuses an empty file; warns (never prints it) on a wide mode. */
export function readPassword(
  hubKey: string,
  warn: (line: string) => void,
  dir: string = defaultDominevoDir(),
): string {
  const file = path.join(dir, `${hubKey}.${TEST_USER}.pw`)
  if (!fs.existsSync(file)) {
    throw new Error(
      `no ${TEST_USER} password file for this hub: create ${file} (a dev hub test user only)`,
    )
  }
  if ((fs.statSync(file).mode & GROUP_OTHER_BITS) !== 0) {
    warn(`warning: ${file} is readable by others; chmod 600 it`)
  }
  const password = fs.readFileSync(file, 'utf8').trim()
  if (password === '') throw new Error(`${file} is empty`)
  return password
}

/** `text` with every occurrence of `secret` removed. */
export function redact(text: string, secret: string): string {
  return secret === '' ? text : text.split(secret).join('[redacted]')
}

/** The four things a login does; the browser run wires them to a page. */
export interface LoginSteps {
  readonly fillUsername: (value: string) => Promise<void>
  readonly fillPassword: (value: string) => Promise<void>
  readonly submit: () => Promise<void>
  readonly formGone: () => Promise<void>
}

/**
 * Log in. Every failure is replaced by a FIXED message: a Playwright error from
 * `fill()` carries the value it was given (the call log), so the original error
 * is never forwarded, logged or kept as a cause.
 */
export async function loginAs(steps: LoginSteps, user: string, password: string): Promise<void> {
  const run = async (name: string, step: () => Promise<void>): Promise<void> => {
    try {
      await step()
    } catch {
      throw new Error(`login failed at the ${name}`)
    }
  }
  await run('username field', () => steps.fillUsername(user))
  await run('password field', () => steps.fillPassword(password))
  await run('submit button', () => steps.submit())
  await run('form (it is still showing: wrong credentials?)', () => steps.formGone())
}
