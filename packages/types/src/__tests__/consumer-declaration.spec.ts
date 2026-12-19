import { describe, expect, it } from 'vitest'
import { formatConsumerUserAgent, parseConsumerUserAgent } from '../consumer-declaration.js'

describe('consumer declaration', () => {
  it('round-trips kind, owner and a label that needs escaping', () => {
    const declaration = { kind: 'homekit', ownerAddonId: 'export-hap', label: 'a/b c' } as const
    expect(parseConsumerUserAgent(formatConsumerUserAgent(declaration))).toEqual(declaration)
  })
  it('ignores a plain agent and an unknown kind', () => {
    expect(parseConsumerUserAgent('Lavf60')).toBeNull()
    expect(parseConsumerUserAgent('consumer/nonsense/x')).toBeNull()
    expect(parseConsumerUserAgent(null)).toBeNull()
  })
})
