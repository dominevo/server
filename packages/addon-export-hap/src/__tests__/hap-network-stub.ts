/**
 * hap-nodejs for real (identifiers, storage, configuration) with its two doors to the network
 * shut: the mDNS responder it takes from ciao, and the TCP server of an accessory.
 */
import { createRequire } from 'node:module'
import { HAPServer, HAPStorage } from '@homebridge/hap-nodejs'
import { type MockInstance, vi } from 'vitest'

interface CiaoModule {
  readonly default: {
    getResponder: (options?: { readonly interface?: string | readonly string[] }) => unknown
  }
}

/** The very module object hap-nodejs reads `getResponder` from. */
const fromHap = createRequire(createRequire(import.meta.url).resolve('@homebridge/hap-nodejs'))
const ciao: CiaoModule = fromHap('@homebridge/ciao')

/** Undone by `vi.restoreAllMocks()`. The spy says on which interface each responder was asked for. */
export function stubHapNetwork(): MockInstance<CiaoModule['default']['getResponder']> {
  vi.spyOn(HAPServer.prototype, 'listen').mockImplementation(() => {})
  return vi.spyOn(ciao.default, 'getResponder').mockImplementation(() => ({
    createService: () => ({
      on: () => {},
      updatePort: () => {},
      updateTxt: () => {},
      advertise: async () => {},
    }),
    shutdown: async () => {},
  }))
}

/** What a new process starts from: nothing in memory, everything read again from `dir`. */
export function rereadHapStorage(dir: string): void {
  HAPStorage.storage().initSync({ dir })
}
