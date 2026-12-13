import { createServer } from 'node:https'
import {
  clearHttpsListener,
  generateMeshCa,
  issueMeshLeafForNode,
  leafFingerprintOf,
  registerHttpsListener,
} from '@dominevo/server/system'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { buildHubHttpSource } from '../addon-upload'

function recordingLogger(warnings: string[]): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: (message) => {
      warnings.push(message)
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

afterEach(() => clearHttpsListener())

describe('buildHubHttpSource carries the served hub leaf (planning#1170)', () => {
  it('carries the fingerprint after registerHttpsListener and none after clearHttpsListener', async () => {
    const ca = await generateMeshCa()
    const leaf = await issueMeshLeafForNode(ca, 'hub')
    const pair = { cert: Buffer.from(leaf.certPem), key: Buffer.from(leaf.keyPem) }
    registerHttpsListener(createServer({ key: pair.key, cert: pair.cert }), pair)
    const warnings: string[] = []
    const logger = recordingLogger(warnings)

    const pinned = buildHubHttpSource(Buffer.from('x'), 'https://hub.example:4443', logger)
    expect(pinned.hubCertSha256).toEqual([leafFingerprintOf(pair.cert)])
    expect(warnings).toEqual([])

    clearHttpsListener()
    const bare = buildHubHttpSource(Buffer.from('x'), 'https://hub.example:4443', logger)
    expect(bare.hubCertSha256).toEqual([])
    expect(warnings.join(' ')).toMatch(/no certificate pin.*refuse/)

    warnings.length = 0
    buildHubHttpSource(Buffer.from('x'), 'http://hub.example:4480', logger)
    expect(warnings).toEqual([])
  })
})
