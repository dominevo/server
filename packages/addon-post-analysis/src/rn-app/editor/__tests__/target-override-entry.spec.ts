/**
 * The app edits only the picture and the schedule of a notifier's override; every other field the
 * hub stores for that notifier must ride through the edit (planning#1499: `debugTools` is set
 * on the admin page and an app edit used to erase it).
 */
import type { NcTargetOverride } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { nextTargetOverrideEntry } from '../sections/target-override-entry.js'

describe('nextTargetOverrideEntry', () => {
  it('keeps debugTools when the person changes the picture', () => {
    const current: NcTargetOverride = { attachment: 'gif', debugTools: true, priority: 4 }
    expect(nextTargetOverrideEntry(current, { attachment: 'image' })).toEqual({
      attachment: 'image',
      debugTools: true,
      priority: 4,
    })
  })

  it('keeps an override that only carries debugTools when the picture choice is cleared', () => {
    expect(
      nextTargetOverrideEntry({ attachment: 'clip', debugTools: true }, { attachment: undefined }),
    ).toEqual({ debugTools: true })
  })

  it('keeps what the notifier opens on, the way back to no choice included', () => {
    expect(
      nextTargetOverrideEntry({ attachment: 'clip', opensOn: 'live' }, { attachment: 'image' }),
    ).toEqual({ attachment: 'image', opensOn: 'live' })
    expect(
      nextTargetOverrideEntry({ attachment: 'clip', opensOn: null }, { attachment: undefined }),
    ).toEqual({ opensOn: null })
  })

  it('is gone when nothing is overridden any more', () => {
    expect(
      nextTargetOverrideEntry({ attachment: 'clip' }, { attachment: undefined }),
    ).toBeUndefined()
  })
})
