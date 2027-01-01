import { describe, expect, it } from 'vitest'
import {
  MEDIA_LIBRARY_CLUSTER_SCHEMA,
  MediaLibrarySettingsSchema,
  resolveOpenSubtitlesAccount,
} from '../settings.js'

const settings = (patch: Record<string, string>) => MediaLibrarySettingsSchema.parse(patch)

describe('the subtitle account setting', () => {
  it('counts only when both the username and the password are set', () => {
    expect(resolveOpenSubtitlesAccount(settings({}))).toBeNull()
    expect(resolveOpenSubtitlesAccount(settings({ opensubtitlesUsername: 'ann' }))).toBeNull()
    expect(resolveOpenSubtitlesAccount(settings({ opensubtitlesPassword: 'x' }))).toBeNull()
    expect(
      resolveOpenSubtitlesAccount(
        settings({ opensubtitlesUsername: ' ann ', opensubtitlesPassword: 'x' }),
      ),
    ).toEqual({ username: 'ann', password: 'x' })
  })

  it('asks for the account alone: no key, no language list', () => {
    const section = MEDIA_LIBRARY_CLUSTER_SCHEMA.sections.find((held) => held.id === 'subtitles')
    expect(section?.fields.map((field) => ('key' in field ? field.key : null))).toEqual([
      'opensubtitlesUsername',
      'opensubtitlesPassword',
    ])
    expect(Object.keys(settings({}))).not.toContain('opensubtitlesApiKey')
    expect(Object.keys(settings({}))).not.toContain('subtitleLanguages')
  })

  it('says where the credit goes and which username to use', () => {
    const section = MEDIA_LIBRARY_CLUSTER_SCHEMA.sections.find((held) => held.id === 'subtitles')
    expect(section?.description).toContain('Subtitles provided by OpenSubtitles.com')
    expect(section?.description).toContain('https://opensubtitles.com')
    expect(JSON.stringify(section?.fields)).toContain('not your e-mail address')
  })
})
