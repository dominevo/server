import { describe, expect, it } from 'vitest'
import { EN, IT } from '../i18n/index.js'
import { NET_HOST_SYSTEMS, NET_SHARE_PROTOCOLS } from '../net-schemas.js'
import {
  fieldsOf,
  initialProtocol,
  isShareDraftDirty,
  isShareDraftValid,
  newShareDraft,
  PROTOCOL_ICON,
  shareDraftOf,
  shareSignInId,
  suggestedProtocol,
  toShareBody,
} from '../net-share.js'
import { hostFixture } from './net-fixtures.js'

describe('the protocol a host suggests', () => {
  it('windows, mac and nas share over smb; everything else over sftp', () => {
    const suggested = Object.fromEntries(NET_HOST_SYSTEMS.map((s) => [s, suggestedProtocol(s)]))
    expect(suggested).toEqual({
      linux: 'sftp',
      nas: 'smb',
      windows: 'smb',
      mac: 'smb',
      network: 'sftp',
      web: 'sftp',
      printer: 'sftp',
      other: 'sftp',
    })
  })
  it('opens on the suggestion only when a backend serves it', () => {
    expect(initialProtocol('nas', ['sftp'])).toBe('sftp')
    expect(initialProtocol('nas', ['sftp', 'smb'])).toBe('smb')
    expect(initialProtocol('linux', ['sftp'])).toBe('sftp')
    expect(initialProtocol('nas', [])).toBe('smb')
    expect(initialProtocol('nas', undefined)).toBe('smb')
  })
})

describe('the share draft', () => {
  const host = hostFixture({ system: 'nas', identityId: 'host-signin' })
  it('a new share opens on the served suggestion with the host sign-in', () => {
    const draft = newShareDraft(host, ['sftp'])
    expect(draft).toMatchObject({ protocol: 'sftp', name: '', startPath: '', readOnly: false })
    expect(shareSignInId(host, draft)).toBe('host-signin')
  })
  it('an edit round-trips every field of the stored share', () => {
    const stored = {
      id: 's1',
      protocol: 'sftp',
      name: 'marker-name',
      label: 'marker-label',
      startPath: '/marker/path',
      port: 2222,
      identityId: 'marker-identity',
      readOnly: true,
      smbSigning: 'required',
      smbEncryption: 'if-offered',
      smbMinDialect: 'SMB2',
    } as const
    expect(toShareBody(shareDraftOf(stored))).toEqual({
      protocol: 'sftp',
      name: 'marker-name',
      label: 'marker-label',
      startPath: '/marker/path',
      port: 2222,
      identityId: 'marker-identity',
      readOnly: true,
    })
  })
  it('a field the protocol does not take is sent empty, never kept from a previous protocol', () => {
    const draft = {
      ...newShareDraft(host, ['sftp']),
      protocol: 'nfs',
      name: '/export',
      port: '2049',
      identityId: 'i1',
    } as const
    expect(fieldsOf('nfs')).toMatchObject({ port: false, signIn: false })
    expect(toShareBody(draft)).toMatchObject({ port: null, identityId: null })
    expect(shareSignInId(host, draft)).toBeNull()
  })
  it('a name is required and a typed port must be a real port', () => {
    const draft = newShareDraft(host, ['sftp'])
    expect(isShareDraftValid(draft)).toBe(false)
    expect(isShareDraftValid({ ...draft, name: 'x' })).toBe(true)
    expect(isShareDraftValid({ ...draft, name: 'x', port: '99999' })).toBe(false)
    expect(isShareDraftValid({ ...draft, name: 'x', port: '' })).toBe(true)
  })
})

describe('the protocol marks and words', () => {
  it('every protocol has its own glyph', () => {
    expect(Object.keys(PROTOCOL_ICON).sort()).toEqual([...NET_SHARE_PROTOCOLS].sort())
    expect(new Set(Object.values(PROTOCOL_ICON)).size).toBe(NET_SHARE_PROTOCOLS.length)
  })
  it('every protocol has a name and a hint in both languages, because the keys are built from its id', () => {
    for (const protocol of NET_SHARE_PROTOCOLS)
      for (const catalog of [EN, IT])
        for (const prefix of ['net.share.nameLabel.', 'net.share.nameHint.'])
          expect(catalog.strings[`${prefix}${protocol}`]).toBeDefined()
  })
  const host = hostFixture({ system: 'nas', identityId: 'host-signin' })
  it('an smb share sends its connection settings; another protocol sends none of them', () => {
    const base = { ...newShareDraft(host, ['smb', 'sftp']), name: 'media' }
    const smb = toShareBody({
      ...base,
      protocol: 'smb',
      smbSigning: 'if-offered',
      smbEncryption: 'required',
      smbMinDialect: 'SMB3',
    })
    expect(smb).toMatchObject({
      smbSigning: 'if-offered',
      smbEncryption: 'required',
      smbMinDialect: 'SMB3',
    })
    const sftp = toShareBody({ ...base, protocol: 'sftp', smbSigning: 'if-offered' })
    expect(sftp).not.toHaveProperty('smbSigning')
  })
  it('a new draft opens on the safe SMB defaults and an edit that changes one is dirty', () => {
    const draft = newShareDraft(host, ['smb'])
    expect(draft).toMatchObject({
      smbSigning: 'required',
      smbEncryption: 'if-offered',
      smbMinDialect: 'SMB2',
    })
    expect(isShareDraftDirty({ ...draft, smbMinDialect: 'SMB3' }, draft)).toBe(true)
  })
})
