/** The WebVTT the hub serves, read into cues the app draws itself. */
import { describe, expect, it } from 'vitest'
import { activeCues, parseVtt } from '../media-vtt.js'

const text = (cue: { readonly lines: readonly (readonly { readonly text: string }[])[] }) =>
  cue.lines.map((line) => line.map((run) => run.text).join(''))

describe('parseVtt', () => {
  it('reads cue times with and without hours, and keeps every line', () => {
    const cues = parseVtt(
      'WEBVTT\r\n\r\n1\r\n00:01.500 --> 00:03.000 line:0\r\nFirst line\r\nSecond line\r\n\r\n01:00:02.000 --> 01:00:04.250\r\nLater\r\n',
    )
    expect(cues.map((c) => [c.startMs, c.endMs])).toEqual([
      [1500, 3000],
      [3_602_000, 3_604_250],
    ])
    expect(text(cues[0]!)).toEqual(['First line', 'Second line'])
  })

  it('keeps italics, bold and underline, and strips every other tag', () => {
    const [cue] = parseVtt(
      'WEBVTT\n\n00:01.000 --> 00:02.000\n<v Anna><i>Softly</i> and <b>loud</b> <c.red><u>under</u></c> <00:00:01.500>end',
    )
    expect(cue!.lines[0]).toEqual([
      { text: 'Softly', italic: true },
      { text: ' and ' },
      { text: 'loud', bold: true },
      { text: ' ' },
      { text: 'under', underline: true },
      { text: ' end' },
    ])
  })

  it('leaves a name that is no entity as it was written', () => {
    const [cue] = parseVtt('WEBVTT\n\n00:01.000 --> 00:02.000\n&constructor; &toString;')
    expect(text(cue!)).toEqual(['&constructor; &toString;'])
  })

  it('reads the entities, and takes an encoded tag for text', () => {
    const [cue] = parseVtt(
      'WEBVTT\n\n00:01.000 --> 00:02.000\nTom &amp; Anna &lt;i&gt; &nbsp;&#39;&#x21;',
    )
    expect(text(cue!)).toEqual(["Tom & Anna <i> \u00a0'!"])
  })

  it('moves the times by the timestamp map of a segment', () => {
    const [cue] = parseVtt(
      'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:02.000\n\n00:03.000 --> 00:04.000\nHello',
    )
    expect([cue!.startMs, cue!.endMs]).toEqual([11_000, 12_000])
  })

  it('leaves out notes, styles, empty and unreadable cues', () => {
    const cues = parseVtt(
      'WEBVTT\n\nNOTE not a cue\n00:01.000 --> 00:02.000\n\nSTYLE\n::cue { color: red }\n\n00:05.000 --> 00:04.000\nbackwards\n\nxx --> yy\nbad\n\n00:06.000 --> 00:07.000\n<i></i>\n',
    )
    expect(cues).toEqual([])
    expect(parseVtt('<html>not found</html>')).toEqual([])
  })
})

describe('activeCues', () => {
  const cues = parseVtt(
    'WEBVTT\n\n00:04.000 --> 00:06.000\nsecond\n\n00:01.000 --> 00:05.000\nfirst\n\n00:04.000 --> 00:06.000\nsecond\n',
  )

  it('answers every cue of the moment, in start order, each once', () => {
    expect(activeCues(cues, 4500).map((c) => text(c)[0])).toEqual(['first', 'second'])
    expect(activeCues(cues, 1000).map((c) => text(c)[0])).toEqual(['first'])
    expect(activeCues(cues, 6000)).toEqual([])
  })
})
