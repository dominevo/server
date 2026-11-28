import { describe, expect, it } from 'vitest'
import { deriveUsername } from '../accessory-publisher.js'
import { actionSwitchUuid } from '../action-switch.js'
import { HAP_DEFAULT_INSTANCE_ID } from '../hap-instance-kinds.js'
import { accessoryUuidFor } from '../mappers/kind.js'

/**
 * The default bridge (`export-hap`) is what every paired controller knows. Its accessory uuids and
 * the MACs derived from them are PINNED (re-taken once, at the product rename, when the seed
 * string changed): changing any of them makes every paired accessory a stranger (#422).
 */
describe('default-instance identity is frozen', () => {
  it('keeps the camera, generic and action accessory uuids byte for byte', () => {
    expect(accessoryUuidFor('camera', 42)).toBe('56d378b2-a6d7-4db0-aa0f-fb4588152214')
    expect(accessoryUuidFor('generic', 42)).toBe('902d7301-9cf5-426b-b98a-853cd97dbe79')
    expect(actionSwitchUuid('internal:abc')).toBe('530a8d00-cbc8-4335-8d31-552f0fdf3c03')
  })

  it('keeps the derived MACs byte for byte', () => {
    expect(deriveUsername('56d378b2-a6d7-4db0-aa0f-fb4588152214')).toBe('96:58:64:0C:C2:11')
    expect(deriveUsername('902d7301-9cf5-426b-b98a-853cd97dbe79')).toBe('96:18:53:B9:4D:44')
    expect(deriveUsername('530a8d00-cbc8-4335-8d31-552f0fdf3c03')).toBe('6E:C0:25:FF:D4:F8')
  })

  it('treats the default instance id and an absent instance as the same legacy identity', () => {
    expect(accessoryUuidFor('camera', 42, HAP_DEFAULT_INSTANCE_ID)).toBe(
      accessoryUuidFor('camera', 42),
    )
    expect(actionSwitchUuid('internal:abc', HAP_DEFAULT_INSTANCE_ID)).toBe(
      actionSwitchUuid('internal:abc'),
    )
  })
})

describe('another instance salts accessory identity', () => {
  it('gives the same camera a different uuid, and so a different MAC, per instance', () => {
    const a = accessoryUuidFor('camera', 42, 'hap_002')
    const b = accessoryUuidFor('camera', 42, 'hap_003')
    expect(a).not.toBe(accessoryUuidFor('camera', 42))
    expect(a).not.toBe(b)
    expect(deriveUsername(a)).not.toBe(deriveUsername(accessoryUuidFor('camera', 42)))
  })

  it('salts generic devices and actions too, and stays deterministic', () => {
    expect(accessoryUuidFor('generic', 7, 'hap_002')).not.toBe(accessoryUuidFor('generic', 7))
    expect(accessoryUuidFor('generic', 7, 'hap_002')).toBe(
      accessoryUuidFor('generic', 7, 'hap_002'),
    )
    expect(actionSwitchUuid('internal:abc', 'hap_002')).not.toBe(actionSwitchUuid('internal:abc'))
  })
})
