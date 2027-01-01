/**
 * The decisions of a streamed film that need no screen: which player may be given one, what an
 * ended or sleeping stream asks for, and what of the hub's answer is believed.
 */
import { describe, expect, it } from 'vitest'
import type { MediaStreamState } from '@dominevo/types'
import {
  afterRenew,
  fileOfTrack,
  parseStreamAnswer,
  streamPlayerOf,
  streamTextTracks,
  trackOfFile,
} from '../media-stream.js'

const ended = (endReason: MediaStreamState['endReason']): MediaStreamState => ({
  state: 'ended',
  endReason,
  waitingFor: null,
})

describe('the player named to the hub', () => {
  it('is the phone’s own, and none for a browser that cannot play a segmented stream', () => {
    expect(streamPlayerOf('ios')).toBe('ios')
    expect(streamPlayerOf('android')).toBe('android')
    expect(streamPlayerOf('web')).toBeNull()
    expect(streamPlayerOf('windows')).toBeNull()
  })
})

describe('after a renewal', () => {
  it.each([
    [{ state: 'running', endReason: null, waitingFor: null } as const, 'keep'],
    [
      {
        state: 'sleeping',
        endReason: null,
        waitingFor: 'converter-busy',
      } as const,
      'reopen',
    ],
    [ended('lease-expired'), 'reopen'],
    [ended(null), 'reopen'],
    [ended('detection-busy'), 'stopped'],
    [ended('converter-failed'), 'give-up'],
    [ended('too-slow'), 'give-up'],
    [ended('replaced'), 'give-up'],
  ])('%j: %s', (state, next) => {
    expect(afterRenew(state)).toBe(next)
  })
})

describe('the answer of openStream', () => {
  it('is nothing when it cannot be read', () => {
    expect(parseStreamAnswer(null)).toBeNull()
    expect(parseStreamAnswer({ delivery: 'stream', streamId: 's' })).toBeNull()
  })

  it('keeps a refusal whose reason this app does not know, without a reason', () => {
    expect(
      parseStreamAnswer({
        delivery: 'refused',
        reason: 'new-one',
        slots: null,
      }),
    ).toEqual({
      delivery: 'refused',
      why: null,
    })
  })
})

describe('the titles of the renditions', () => {
  it('are read from the answer; an older hub sends none', () => {
    const answer = parseStreamAnswer({
      delivery: 'stream',
      streamId: 's',
      url: 'https://hub/s/index.m3u8',
      renewEveryMs: 1,
      cause: { kind: 'container', value: 'mkv' },
      soundConverted: false,
      audioStream: null,
      subtitles: [
        { name: 'Chinese · chs[AAA]', fileId: null, forced: false, title: 'chs[AAA]' },
        { name: 'Italian', fileId: null, forced: false },
      ],
    })
    expect(answer?.delivery === 'stream' ? answer.subtitles.map((s) => s.title) : []).toEqual([
      'chs[AAA]',
      undefined,
    ])
  })
})

describe('the subtitle renditions of a stream', () => {
  const renditions = [
    { name: 'Italian', fileId: null, forced: false },
    { name: 'Italian (forced)', fileId: null, forced: true },
    { name: 'Italian (forced, file)', fileId: 'f', forced: true },
  ]
  const reported = renditions.map(({ name }, index) => ({ index, title: name, language: 'it' }))

  it('are labelled by language, with what the language does not say', () => {
    const words = { forced: 'Forced', file: 'File' }
    expect(streamTextTracks(reported, renditions, words).map((track) => track.marks)).toEqual([
      [],
      ['Forced'],
      ['Forced', 'File'],
    ])
    expect(streamTextTracks([{ index: 0, title: 'Other' }], renditions, words)[0]?.title).toBe(
      'Other',
    )
  })

  it("keep the title the file gives a track, not the hub's name for the rendition", () => {
    const titled = [{ name: 'Chinese · chs[AAA]', fileId: null, forced: false, title: 'chs[AAA]' }]
    const made = streamTextTracks(
      [{ index: 0, title: 'Chinese · chs[AAA]', language: 'zh' }],
      titled,
      { forced: 'Forced', file: 'File' },
    )
    expect(made[0]?.title).toBe('chs[AAA]')
  })

  it('say which number a file has, and which file a number is', () => {
    expect(trackOfFile(reported, renditions, 'f')).toBe(2)
    expect(trackOfFile(reported, renditions, 'absent')).toBeNull()
    expect(fileOfTrack(reported, renditions, 2)).toBe('f')
    expect(fileOfTrack(reported, renditions, 0)).toBeNull()
  })

  it('come with the hub’s answer, and what cannot be read is left out', () => {
    const answer = parseStreamAnswer({
      ...{ delivery: 'stream', streamId: 's', url: '/u', renewEveryMs: 100, audioStream: null },
      subtitles: [renditions[0], { name: 3 }, null],
    })
    expect(answer).toMatchObject({ subtitles: [renditions[0]] })
  })
})
