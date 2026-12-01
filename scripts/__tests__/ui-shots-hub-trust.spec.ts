/**
 * `ui:shots --hub` trust: the TLS pin, the password file and the login. The TLS
 * cases run against a local server with a throwaway CA made with openssl.
 */
import { execFileSync } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as tls from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  loginAs,
  type LoginSteps,
  readPassword,
  redact,
  spkiHash,
  TEST_USER,
  trustedSpkiList,
} from '../ui/shots/lib/hub-trust.js'

const KEY_ARGS = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes']
const HUB_KEY = '127.0.0.1_0'

let dir = ''

function openssl(...args: string[]): void {
  execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' })
}

function makeCa(name: string): void {
  openssl(
    'req',
    '-x509',
    ...KEY_ARGS,
    '-keyout',
    `${name}.key`,
    '-out',
    `${name}.pem`,
    '-days',
    '2',
    '-subj',
    `/CN=${name}`,
  )
}

function makeLeaf(name: string, ca: string, san: string): void {
  openssl(
    'req',
    ...KEY_ARGS,
    '-keyout',
    `${name}.key`,
    '-out',
    `${name}.csr`,
    '-subj',
    `/CN=${name}`,
  )
  fs.writeFileSync(path.join(dir, `${name}.ext`), `subjectAltName=${san}\n`)
  openssl(
    'x509',
    '-req',
    '-in',
    `${name}.csr`,
    '-CA',
    `${ca}.pem`,
    '-CAkey',
    `${ca}.key`,
    '-CAcreateserial',
    '-out',
    `${name}.pem`,
    '-days',
    '2',
    '-extfile',
    `${name}.ext`,
  )
}

const read = (f: string): Buffer => fs.readFileSync(path.join(dir, f))

/** A TLS server presenting `leaf`; resolves with its port. */
async function serve(leaf: string): Promise<{ port: number; close: () => void }> {
  const server = tls.createServer({ key: read(`${leaf}.key`), cert: read(`${leaf}.pem`) }, (s) =>
    s.end(),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  return { port: address.port, close: () => server.close() }
}

/** Put `ca` where the hub's CA file would be, under a fresh dotdir. */
function dotDirWith(ca: string | null): string {
  const d = fs.mkdtempSync(path.join(dir, 'dot-'))
  if (ca !== null) fs.copyFileSync(path.join(dir, `${ca}.pem`), path.join(d, `${HUB_KEY}.ca.pem`))
  return d
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-shots-hub-'))
  makeCa('ca')
  makeCa('rogue')
  makeLeaf('good', 'ca', 'IP:127.0.0.1')
  makeLeaf('rogue-leaf', 'rogue', 'IP:127.0.0.1')
  makeLeaf('wrong-name', 'ca', 'DNS:other.example')
})

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('the TLS pin', () => {
  it('holds the verified LEAF key only, never the CA key', async () => {
    const srv = await serve('good')
    try {
      const list = await trustedSpkiList(
        { hostname: '127.0.0.1', port: String(srv.port) },
        HUB_KEY,
        dotDirWith('ca'),
      )
      const leaf = spkiHash(new crypto.X509Certificate(read('good.pem')))
      const ca = spkiHash(new crypto.X509Certificate(read('ca.pem')))
      expect(list).toEqual([leaf])
      expect(list).not.toContain(ca)
    } finally {
      srv.close()
    }
  })

  it('refuses a hub with no CA file', async () => {
    await expect(
      trustedSpkiList({ hostname: '127.0.0.1', port: '1' }, HUB_KEY, dotDirWith(null)),
    ).rejects.toThrow(/no CA/)
  })

  it('refuses a leaf the CA did not sign', async () => {
    const srv = await serve('rogue-leaf')
    try {
      await expect(
        trustedSpkiList(
          { hostname: '127.0.0.1', port: String(srv.port) },
          HUB_KEY,
          dotDirWith('ca'),
        ),
      ).rejects.toThrow(/cannot verify|does not chain/)
    } finally {
      srv.close()
    }
  })

  it('refuses a certificate that does not cover the address, naming its SAN', async () => {
    const srv = await serve('wrong-name')
    try {
      await expect(
        trustedSpkiList(
          { hostname: '127.0.0.1', port: String(srv.port) },
          HUB_KEY,
          dotDirWith('ca'),
        ),
      ).rejects.toThrow(/does not cover 127\.0\.0\.1.*other\.example/)
    } finally {
      srv.close()
    }
  })
})

describe('the password file', () => {
  const write = (content: string, mode: number): string => {
    const d = fs.mkdtempSync(path.join(dir, 'pw-'))
    const file = path.join(d, `${HUB_KEY}.${TEST_USER}.pw`)
    fs.writeFileSync(file, content, { mode })
    fs.chmodSync(file, mode)
    return d
  }

  it('refuses an empty file', () => {
    expect(() => readPassword(HUB_KEY, () => undefined, write('  \n', 0o600))).toThrow(/is empty/)
  })

  it('refuses a missing file', () => {
    expect(() => readPassword(HUB_KEY, () => undefined, dotDirWith(null))).toThrow(
      /no agent-admin password file/,
    )
  })

  it('warns on a wide mode without printing the content, and stays quiet on 0600', () => {
    const lines: string[] = []
    expect(readPassword(HUB_KEY, (l) => lines.push(l), write('s3cret-value\n', 0o644))).toBe(
      's3cret-value',
    )
    expect(lines).toHaveLength(1)
    expect(lines.join('\n')).not.toContain('s3cret-value')
    const quiet: string[] = []
    readPassword(HUB_KEY, (l) => quiet.push(l), write('s3cret-value\n', 0o600))
    expect(quiet).toEqual([])
  })
})

describe('the login', () => {
  const PASSWORD = 'hunter2-not-a-real-password'
  const steps = (over: Partial<LoginSteps>): LoginSteps => ({
    fillUsername: async () => undefined,
    fillPassword: async () => undefined,
    submit: async () => undefined,
    formGone: async () => undefined,
    ...over,
  })

  it('throws a fixed message when fill() fails with the value in its call log', async () => {
    const leaky = steps({
      fillPassword: async (v) => {
        throw new Error(`locator.fill: Timeout 30000ms exceeded.\nCall log:\n  - fill("${v}")`)
      },
    })
    const err = await loginAs(leaky, TEST_USER, PASSWORD).then(
      () => null,
      (e: unknown) => e,
    )
    if (!(err instanceof Error)) throw new Error('expected a failure')
    expect(err.message).toBe('login failed at the password field')
    expect(`${err.message}${err.stack ?? ''}${String(err.cause)}`).not.toContain(PASSWORD)
  })

  it('succeeds when every step does', async () => {
    await expect(loginAs(steps({}), TEST_USER, PASSWORD)).resolves.toBeUndefined()
  })

  it('redacts the secret from any text', () => {
    expect(redact(`a ${PASSWORD} b ${PASSWORD}`, PASSWORD)).toBe('a [redacted] b [redacted]')
  })
})
