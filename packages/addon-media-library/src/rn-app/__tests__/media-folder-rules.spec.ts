import { describe, expect, it } from 'vitest'
import {
  missingLabel,
  movePollMs,
  movePreviewChanged,
  moveSteps,
  startGate,
  timeLeft,
  usePreviewChanged,
} from '../media-folder.js'
import { parseMovePreview, parseMoveStatus } from '../media-folder-parse.js'
import { folderPath, folderPreviewPath, parseMediaPath } from '../media-routes.js'
import { translatorFor } from '../i18n/index.js'
import { movePreview, running, usePreview } from './media-folder-fixture.js'

const t = translatorFor('en')

describe('reading the answers', () => {
  it('takes “never moved” for null and refuses a shape it cannot read', () => {
    expect(parseMoveStatus(null)).toBeNull()
    expect(parseMoveStatus(running())).toEqual(running())
    expect(() => parseMoveStatus({ ...running(), state: 'paused' })).toThrow('unreadable')
    expect(() => parseMovePreview({ ...movePreview(), refusal: 'no-idea' })).toThrow('unreadable')
  })
})

describe('polling a move', () => {
  it('asks again only while it runs and the page is looked at', () => {
    expect(movePollMs(running(), true)).toBe(2000)
    expect(movePollMs(running(), false)).toBe(false)
    expect(movePollMs(running({ state: 'done', step: null }), true)).toBe(false)
    expect(movePollMs(null, true)).toBe(false)
    expect(movePollMs(undefined, true)).toBe(false)
  })

  it('goes on after a read that failed over nothing', () => {
    expect(movePollMs(null, true, true)).toBe(2000)
    expect(movePollMs(undefined, true, true)).toBe(2000)
    expect(movePollMs(undefined, false, true)).toBe(false)
    expect(movePollMs(running({ state: 'done', step: null }), true, true)).toBe(false)
  })
})

describe('the steps of a move', () => {
  const states = (over: Parameters<typeof running>[0]): readonly string[] =>
    moveSteps(running(over)).map((step) => step.state)

  it('says which is on, which are over and which are to come', () => {
    expect(states({})).toEqual(['now', 'later', 'atEnd'])
    expect(states({ step: 'check' })).toEqual(['done', 'now', 'atEnd'])
    expect(states({ step: 'remove' })).toEqual(['done', 'done', 'now'])
  })

  it('is waiting, not running, on a last step that is left pending', () => {
    expect(states({ step: 'remove', reason: 'library-absent' })).toEqual([
      'done',
      'done',
      'waiting',
    ])
  })

  it('has nothing to copy on the same disk', () => {
    expect(states({ step: 'remove', bytesTotal: 0, bytesDone: 0 })[0]).toBe('none')
  })
})

describe('time left', () => {
  it('is said only when it is known', () => {
    expect(timeLeft(null, t)).toBeNull()
    expect(timeLeft(20, t)).toBe('Less than a minute')
    expect(timeLeft(350, t)).toBe('About 6 minutes')
    expect(timeLeft(7300, t)).toBe('About 2 hours')
  })
})

describe('the button of a move', () => {
  it('gives way to the reason when refused, and waits for the disk to be confirmed', () => {
    expect(startGate(movePreview({ refusal: 'no-space' }), true)).toBe('refused')
    expect(startGate(movePreview({ emptyLibrary: true }), false)).toBe('confirm')
    expect(startGate(movePreview({ emptyLibrary: true }), true)).toBe('ready')
    expect(startGate(movePreview(), false)).toBe('ready')
  })
})

describe('a preview asked again before acting', () => {
  it('has changed on a refusal, an emptied library, space turned short or other files', () => {
    const shown = movePreview()
    expect(movePreviewChanged(shown, movePreview())).toBe(false)
    expect(movePreviewChanged(shown, movePreview({ freeBytesAfter: 2 }))).toBe(false)
    expect(movePreviewChanged(shown, movePreview({ refusal: 'no-space' }))).toBe(true)
    expect(movePreviewChanged(shown, movePreview({ emptyLibrary: true }))).toBe(true)
    expect(movePreviewChanged(shown, movePreview({ freeBytesAfter: null }))).toBe(true)
    expect(movePreviewChanged(shown, movePreview({ videos: 26 }))).toBe(true)
  })

  it('has changed when another folder holds other files or loses other marks', () => {
    const shown = usePreview()
    expect(usePreviewChanged(shown, usePreview())).toBe(false)
    expect(usePreviewChanged(shown, usePreview({ found: 23 }))).toBe(true)
    expect(usePreviewChanged(shown, usePreview({ historyLost: 1 }))).toBe(true)
    expect(usePreviewChanged(shown, usePreview({ refusal: 'nothing-found' }))).toBe(true)
  })
})

describe('a missing episode', () => {
  it('is named by its numbers, else by its file', () => {
    expect(missingLabel({ seasonNumber: 2, episodeNumber: 3, name: 'a.mkv' })).toBe('S2 E3')
    expect(missingLabel({ seasonNumber: null, episodeNumber: null, name: 'a.mkv' })).toBe('a.mkv')
  })
})

describe('the paths of the folder pages', () => {
  it('carry the choice to the preview', () => {
    expect(parseMediaPath(folderPath('folder:s:ab'))).toEqual({
      name: 'Folder',
      params: { id: 'folder:s:ab' },
    })
    const choice = { id: 's1', mode: 'use' as const, to: 'lib/1', name: 'A & B (2020)' }
    expect(parseMediaPath(folderPreviewPath(choice))).toEqual({
      name: 'FolderPreview',
      params: choice,
    })
    expect(parseMediaPath('/files/s1/folder/preview?mode=wipe&to=a&name=b')).toBeNull()
  })
})
