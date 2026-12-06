import { describe, expect, it } from 'vitest'
import {
  BUILDER_MOUNT_PREFIX,
  buildBuilderArgs,
  buildUpstreamHeaders,
} from '../builder-args.js'

describe('buildBuilderArgs', () => {
  const args = buildBuilderArgs({ configDir: '/d/config', socketPath: '/d/run/b.sock' })

  it('listens on a unix socket, with the config directory first', () => {
    expect(args[0]).toBe('/d/config')
    const at = args.indexOf('--socket')
    expect(at).toBeGreaterThan(0)
    expect(args[at + 1]).toBe('/d/run/b.sock')
  })

  it('never opens a TCP listener or a second site', () => {
    for (const forbidden of ['--address', '--port', '--host', '--ingress-port', '--ingress-host']) {
      expect(args).not.toContain(forbidden)
    }
    expect(args).not.toContain('--remote-build-port')
  })

  it('never opts out of the host check with a wildcard', () => {
    expect(args.join(' ')).not.toContain('*')
  })

  it('never puts a credential on the command line', () => {
    expect(args).not.toContain('--password')
    expect(args).not.toContain('--username')
  })
})

describe('buildUpstreamHeaders', () => {
  const headers = buildUpstreamHeaders({
    host: 'hub.example.com:4443',
    cookie: 'dominevo_session=abc',
    authorization: 'Bearer abc',
    'x-dominevo-data-plane-secret': 'listener-secret',
    'x-dominevo-principal': 'admin',
    'x-forwarded-prefix': '/evil',
    'x-ingress-path': '/evil',
    accept: 'text/html',
    upgrade: 'websocket',
  })

  it('tells the builder where it is mounted so the SPA base resolves under the mount', () => {
    expect(headers['x-forwarded-prefix']).toBe(BUILDER_MOUNT_PREFIX)
    expect(BUILDER_MOUNT_PREFIX).toBe('/addon/provider-esphome/builder')
  })

  it('does not let a client choose the base: the ingress header is dropped', () => {
    expect(headers['x-ingress-path']).toBeUndefined()
  })

  it('sends a Host the builder accepts', () => {
    expect(headers['host']).toBe('localhost')
  })

  it('keeps the hub session and listener secret away from the child', () => {
    expect(headers['cookie']).toBeUndefined()
    expect(headers['authorization']).toBeUndefined()
    expect(Object.keys(headers).filter((k) => k.startsWith('x-dominevo-'))).toEqual([])
  })

  it('keeps what the exchange needs', () => {
    expect(headers['accept']).toBe('text/html')
    expect(headers['upgrade']).toBe('websocket')
  })
})
