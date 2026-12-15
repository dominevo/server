import { describe, expect, it } from 'vitest'
import { NET_SHARE_PROTOCOLS } from '../net-schemas.js'
import { chipLabel, chipTone, hostChipKind } from '../net-chip.js'
import { hostFixture } from './net-fixtures.js'

describe('protocol chip', () => {
  it('colours the terminal primary, sftp info, smb success and the rest muted', () => {
    expect(chipTone({ kind: 'terminal' })).toBe('primary')
    expect(chipTone({ kind: 'share', protocol: 'sftp' })).toBe('info')
    expect(chipTone({ kind: 'share', protocol: 'smb' })).toBe('success')
    expect(chipTone({ kind: 'none' })).toBe('muted')
    for (const protocol of NET_SHARE_PROTOCOLS.filter((p) => p !== 'sftp' && p !== 'smb'))
      expect(chipTone({ kind: 'share', protocol })).toBe('muted')
  })

  it('a failed connection is danger whatever its protocol', () => {
    expect(chipTone({ kind: 'terminal' }, true)).toBe('danger')
    expect(chipTone({ kind: 'share', protocol: 'smb' }, true)).toBe('danger')
  })

  it('names the protocol, and nothing for a host with no connection', () => {
    expect(chipLabel({ kind: 'terminal' })).toBe('SSH')
    expect(chipLabel({ kind: 'share', protocol: 'sftp' })).toBe('SFTP')
    expect(chipLabel({ kind: 'none' })).toBeNull()
  })

  it('marks a host by its terminal, else its first share, else nothing', () => {
    expect(hostChipKind(hostFixture())).toEqual({ kind: 'terminal' })
    const noSsh = hostFixture({
      terminal: { ...hostFixture().terminal, ssh: false },
    })
    expect(hostChipKind(noSsh)).toEqual({ kind: 'share', protocol: 'sftp' })
    expect(
      hostChipKind(
        hostFixture({
          terminal: { ...hostFixture().terminal, ssh: false },
          shares: [],
        }),
      ),
    ).toEqual({
      kind: 'none',
    })
  })
})
