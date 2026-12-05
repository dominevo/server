/** A source's absolute URLs, and the credentials inside them, never reach a client. */
import { describe, expect, it } from 'vitest'
import { clientUrlOf, rewriteUrls, withoutUserinfo } from '../rewrite.js'

const UP = 'rtsp://10.0.0.5:8554/11/high'
const CLIENT = 'rtsp://hub:29100/profile_0'

describe('rtsp rewrite', () => {
  it('keeps the part under the source base when the URL is the source itself', () => {
    expect(clientUrlOf('rtsp://u:p@10.0.0.5:8554/11/high/trackID=1', UP, CLIENT)).toBe(
      `${CLIENT}/trackID=1`,
    )
  })

  it('reduces a foreign host to its last path segment, dropping query and userinfo', () => {
    expect(
      clientUrlOf('rtsp://cam:pw@192.0.2.9:554/Streaming/Channels/101/trackID=2?x=y', UP, CLIENT),
    ).toBe(`${CLIENT}/trackID=2`)
    expect(clientUrlOf('rtsp://cam:pw@192.0.2.9:554/Streaming/', UP, CLIENT)).toBe(`${CLIENT}/`)
  })

  it('rewrites every URL in a text and leaves relative controls alone', () => {
    const out = rewriteUrls(
      'a=control:rtsp://cam:pw@192.0.2.9:554/a/trackID=1\r\na=control:trackID=2\r\nurl=rtsp://192.0.2.9/a/trackID=1;seq=4',
      UP,
      CLIENT,
    )
    expect(out).not.toContain('192.0.2.9')
    expect(out).not.toContain('pw')
    expect(out).toContain('a=control:trackID=2')
    expect(out).toContain(`url=${CLIENT}/trackID=1;seq=4`)
  })

  it('strips userinfo from anything it is asked to make loggable', () => {
    expect(withoutUserinfo('open rtsp://u:p@h:554/x failed')).toBe('open rtsp://h:554/x failed')
  })
})
