// packages/types/src/__tests__/addon-capability-provider.test.ts
import { describe, it, expectTypeOf } from 'vitest'
import type { IDominevoAddon } from '../interfaces/addon.js'

describe('IDominevoAddon interface', () => {
  it('does not have getCapabilityProvider (removed — use registerProvider instead)', () => {
    // Verify the method no longer exists on the interface
    type Keys = keyof IDominevoAddon
    expectTypeOf<'getCapabilityProvider' extends Keys ? true : false>().toEqualTypeOf<false>()
  })
})
