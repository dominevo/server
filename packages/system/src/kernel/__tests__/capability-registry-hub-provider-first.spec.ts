/**
 * Which provider of a singleton answers for the cluster when another node also provides it, and no
 * operator chose one: the one of this process, whichever registered first (planning#1626, D1267).
 *
 * Disarm: let `givesWay` answer `false` and an agent that registered first keeps the slot.
 */
import type { IScopedLogger } from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import { CapabilityRegistry } from '../capability-registry.js'

const logger: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => logger,
  withTags: () => logger,
}
const CAP = 'admin-ui'
const AGENT = 'agent-ui@agent-1'

describe('a singleton provided here and on another node', () => {
  let choice: string | undefined
  let registry: CapabilityRegistry

  function start(preferredProvider?: string): void {
    choice = undefined
    registry = new CapabilityRegistry(logger)
    registry.setConfigReader(() => choice)
    registry.declareCapability({
      name: CAP,
      scope: 'system',
      mode: 'singleton',
      methods: {},
      ...(preferredProvider !== undefined ? { preferredProvider } : {}),
    })
    registry.ready()
  }

  beforeEach(() => start())

  it("the other node's serves until one registers here", () => {
    registry.registerProvider(CAP, AGENT, {})
    expect(registry.getSingletonAddonId(CAP)).toBe(AGENT)
    registry.registerProvider(CAP, 'admin-ui', {})
    expect(registry.getSingletonAddonId(CAP)).toBe('admin-ui')
  })

  it('the same when the capability names a preferred provider that is not there yet', () => {
    start('the-preferred')
    registry.registerProvider(CAP, AGENT, {})
    registry.registerProvider(CAP, 'admin-ui', {})
    expect(registry.getSingletonAddonId(CAP)).toBe('admin-ui')
  })

  it('a second provider here takes nothing from the first', () => {
    registry.registerProvider(CAP, 'admin-ui', {})
    registry.registerProvider(CAP, 'another-ui', {})
    registry.registerProvider(CAP, AGENT, {})
    expect(registry.getSingletonAddonId(CAP)).toBe('admin-ui')
  })

  it('when the active one leaves, one registered here comes before one of another node', () => {
    registry.registerProvider(CAP, 'admin-ui', {})
    registry.registerProvider(CAP, AGENT, {})
    registry.registerProvider(CAP, 'another-ui', {})
    registry.unregisterProvider(CAP, 'admin-ui')
    expect(registry.getSingletonAddonId(CAP)).toBe('another-ui')
  })

  it('a choice that names no provider falls back to the one registered here', () => {
    registry.registerProvider(CAP, AGENT, {})
    registry.registerProvider(CAP, 'admin-ui', {})
    registry.setSingletonActiveAddon(CAP, 'not-there')
    expect(registry.getSingletonAddonId(CAP)).toBe('admin-ui')
  })

  it("the operator's choice of another node's provider stands", () => {
    choice = AGENT
    registry.registerProvider(CAP, AGENT, {})
    registry.registerProvider(CAP, 'admin-ui', {})
    expect(registry.getSingletonAddonId(CAP)).toBe(AGENT)
  })
})
