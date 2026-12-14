// The device table asks `deviceManager.listAll` again (full projection) for the
// hardware of the rows it draws. The library imports that hook by relative path,
// so a spec that mocks the library's tRPC hooks does not reach it: every spec
// starts from "no hardware answered". The query itself is proved in the library
// (`device-fleet-table.test.tsx`).
import { vi } from 'vitest'

vi.mock(
  '../../../ui-library/src/composites/device-table/use-device-hardware',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>()
    return { ...actual, useDeviceHardware: () => ({ byId: new Map(), status: 'idle' }) }
  },
)
