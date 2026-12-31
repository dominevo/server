import { EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { wireLiveProtocolWord } from '../live-protocol-wiring.js'
import type { TurnServerEntry } from '../turn-servers.js'

describe('when the word of the hub is read', () => {
  it('at start, and again when a provider changes: no restart', async () => {
    let servers: readonly TurnServerEntry[] = []
    const handlers = new Map<EventCategory, () => void>()
    const word = wireLiveProtocolWord(
      {
        registered: async () => [{ addonId: 'static-turn', isActive: true }],
        declared: async () => ['static-turn'],
        servers: async () => servers,
        logger: { info: () => {}, warn: () => {}, debug: () => {} },
      },
      (category, handler) => void handlers.set(category, handler),
    )
    await vi.waitFor(() => expect(word.current()).toBe('hub'))
    servers = [{ urls: 'turn:turn.example.com:3478' }]
    handlers.get(EventCategory.IntegrationInstancesChanged)?.()
    await vi.waitFor(() => expect(word.current()).toBe('webrtc'))
    servers = []
    handlers.get(EventCategory.IntegrationDisabled)?.()
    await vi.waitFor(() => expect(word.current()).toBe('hub'))
  })
})
