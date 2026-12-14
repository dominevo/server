import { describe, expect, it } from 'vitest'
import {
  UnknownShareProtocolError,
  createShareBackendRegistry,
  shareBackends,
  sftpShareBackend,
} from '../reach/share-backend.js'

describe('share backend registry', () => {
  it('resolves a share by its one protocol field', () => {
    expect(shareBackends.resolveForShare({ protocol: 'sftp' })).toBe(sftpShareBackend)
  })

  it('refuses an unknown protocol by name with a typed error', () => {
    expect(() => shareBackends.resolve('smb')).toThrow(UnknownShareProtocolError)
    expect(() => shareBackends.resolveForShare({ protocol: 'gopher' })).toThrow(/"gopher"/)
  })

  it('refuses a known protocol no backend was registered for', () => {
    expect(() => createShareBackendRegistry([]).resolve('sftp')).toThrow(UnknownShareProtocolError)
  })

  it('lists the protocols a backend serves', () => {
    expect(shareBackends.protocols()).toEqual(['sftp'])
    expect(createShareBackendRegistry([]).protocols()).toEqual([])
  })
})
