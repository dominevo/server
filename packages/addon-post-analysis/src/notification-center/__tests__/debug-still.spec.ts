/** Where the debug still lands among a notification's attachments (planning#1499). */
import { describe, expect, it } from 'vitest'
import { placeDebugStill } from '../debug-still.js'
import type { NcNotificationAttachment } from '../dispatcher.js'

const STILL: NcNotificationAttachment = { mediaType: 'image', name: 'debug' }
const image: NcNotificationAttachment = { mediaType: 'image', name: 'rule' }
const other: NcNotificationAttachment = { mediaType: 'image', name: 'other-camera' }
const gif: NcNotificationAttachment = { mediaType: 'gif', name: 'gif' }
const video: NcNotificationAttachment = { mediaType: 'video', name: 'clip' }
const audio: NcNotificationAttachment = { mediaType: 'audio', name: 'sound' }

const placed = (list: readonly NcNotificationAttachment[], place: 'second' | 'instead') =>
  placeDebugStill(list, STILL, place).map((a) => a.name)

describe('placeDebugStill', () => {
  it("second: right after the rule's own picture, before its footage and other cameras", () => {
    expect(placed([image, gif, other], 'second')).toEqual(['rule', 'debug', 'gif', 'other-camera'])
  })
  it('second: after the footage of a rule with no picture, first when there is nothing to show', () => {
    expect(placed([gif, video], 'second')).toEqual(['gif', 'debug', 'clip'])
    expect(placed([audio], 'second')).toEqual(['debug', 'sound'])
    expect(placed([], 'second')).toEqual(['debug'])
  })
  it('instead: the picture and the footage give way', () => {
    expect(placed([image, gif, video, audio, other], 'instead')).toEqual(['debug'])
  })
})
