import { describe, expect, it } from 'vitest'
import { resolveLinkBase } from '../mcp/link-base.js'

const addresses = {
  roles: {
    appConnections: {
      resolved: ['http://127.0.0.1:4480', 'http://192.168.1.9:4480/'],
    },
  },
}

describe('resolveLinkBase', () => {
  it('builds links from the flagged app address and never from loopback', async () => {
    const link = await resolveLinkBase({ call: async () => addresses })
    expect(link.base).toBe('http://192.168.1.9:4480')
  })

  it('reports why there are no links when only loopback is flagged', async () => {
    const link = await resolveLinkBase({
      call: async () => ({
        roles: { appConnections: { resolved: ['http://127.0.0.1:4480'] } },
      }),
    })
    expect(link.base).toBeNull()
    expect(link.reason).toContain('non-loopback')
  })
})
