import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EnsureTlsResult } from '@dominevo/server/system'

vi.mock('@dominevo/server/system', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dominevo/server/system')>()
  return {
    ...actual,
    retirePreviousLocalCa: () => false,
    readPendingRestart: () => null,
  }
})
vi.mock('../reconcile-lifecycle-jobs.js', () => ({
  reconcileLifecycleJobsAtBoot: async () => ({ resumed: 0, failed: 0 }),
}))

import { PostBootService } from '../post-boot.service'

let dataPath: string
const emitted: Array<{ category: string; data: Record<string, unknown> }> = []

function makeService(): PostBootService {
  const logger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }
  const bus = {
    emit: (e: { category: string; data: Record<string, unknown> }) => emitted.push(e),
  }
  const logging = { createLogger: () => logger }
  return Reflect.construct(PostBootService, [{}, bus, logging])
}

function cert(previousFingerprintSha256: string | null): EnsureTlsResult {
  return {
    certPath: '/d/tls/dominevo.crt',
    keyPath: '/d/tls/dominevo.key',
    caCertPath: '/d/tls/dominevo-ca.crt',
    caKeyPath: '/d/tls/dominevo-ca.key',
    generated: true,
    reason: 'missing',
    caRotated: true,
    fingerprintSha256: 'AA:BB',
    previousFingerprintSha256,
    caFingerprintSha256: 'CC:DD',
    validTo: '2027-01-01T00:00:00.000Z',
    sans: [],
    droppedNames: [],
    reissueError: null,
  }
}

async function boot(tlsCert: EnsureTlsResult): Promise<void> {
  await makeService().run({ port: 1, host: 'h', dataPath, trpcRegistered: true, tlsCert })
}

const changed = () => emitted.filter((e) => e.category === 'system.tls-cert-changed')

beforeEach(() => {
  dataPath = fs.mkdtempSync(path.join(os.tmpdir(), 'post-boot-tls-'))
  emitted.length = 0
})
afterEach(() => {
  fs.rmSync(dataPath, { recursive: true, force: true })
})

describe('the TLS certificate-changed alert', () => {
  it('is not raised for the first certificate of a fresh install (nothing was replaced)', async () => {
    await boot(cert(null))
    expect(changed()).toHaveLength(0)
  })

  it('is raised when a previous certificate was replaced', async () => {
    await boot(cert('11:22'))
    expect(changed()).toHaveLength(1)
  })
})
