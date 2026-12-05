/** A source's absolute URLs, and the credentials inside them, never reach a client. */
import { describe, expect, it } from 'vitest'
import { MAX_MAPPED_URLS, UrlMap, withoutUserinfo } from '../rewrite.js'

const UP = 'rtsp://10.0.0.5:8554/11/high'
const CLIENT = 'rtsp://hub.example:29100/profile_0'

function mapOf(): UrlMap {
  return new UrlMap(UP, CLIENT)
}

describe('rtsp rewrite', () => {
  it('keeps the part under the source base when the URL is the source itself', () => {
    expect(mapOf().clientUrl('rtsp://u:p@10.0.0.5:8554/11/high/trackID=1')).toBe(
      `${CLIENT}/trackID=1`,
    )
  })

  it('rewrites every URL in a text and leaves relative controls alone', () => {
    const out = mapOf().rewrite(
      'a=control:rtsp://cam:pw@192.0.2.9:554/a/trackID=1\r\na=control:trackID=2\r\nurl=rtsp://192.0.2.9/a/trackID=1;seq=4',
    )
    expect(out).not.toContain('192.0.2.9')
    expect(out).not.toContain('pw')
    expect(out).toContain('a=control:trackID=2')
    expect(out).toContain(`url=${CLIENT}/trackID=1;seq=4`)
  })

  it.each([
    'pwA1,xq7Z',
    'pwA1;xq7Z',
    'k9;w2,z8;',
  ])('a password holding , or ; (%s) leaks neither its tail nor the host, in headers or SDP', (password) => {
    const url = `rtsp://cam:${password}@192.0.2.9:554/Streaming/Channels/101/trackID=1`
    const map = mapOf()
    const header = map.rewrite(`url=${url};seq=1`)
    const sdp = map.rewriteSdp(`v=0\r\na=control:${url}\r\n`)
    for (const out of [header, sdp]) {
      expect(out).not.toContain('192.0.2.9')
      expect(out).not.toContain('cam:')
      for (const fragment of password.split(/[,;]/).filter((f) => f.length > 0)) {
        expect(out).not.toContain(fragment)
      }
    }
  })

  it('a request on a rewritten URL reaches the original path and query', () => {
    const map = mapOf()
    const aggregate = map.clientUrl('rtsp://u:p@192.0.2.9:554/Streaming/Channels/101')
    const track = map.clientUrl(
      'rtsp://u:p@192.0.2.9:554/Streaming/Channels/101/trackID=1?transportmode=unicast',
    )
    expect(aggregate).not.toBe(track)
    expect(map.upstreamTarget(aggregate.slice(CLIENT.length))).toBe(
      'rtsp://192.0.2.9:554/Streaming/Channels/101',
    )
    expect(map.upstreamTarget(track.slice(CLIENT.length))).toBe(
      'rtsp://192.0.2.9:554/Streaming/Channels/101/trackID=1?transportmode=unicast',
    )
  })

  it('a relative control resolves against the source Content-Base', () => {
    const map = mapOf()
    expect(map.base('rtsp://u:p@192.0.2.9:554/Streaming/Channels/101/')).toBe(`${CLIENT}/`)
    expect(map.upstreamTarget('/trackID=2')).toBe(
      'rtsp://192.0.2.9:554/Streaming/Channels/101/trackID=2',
    )
  })

  it('without a foreign base a request falls back to the source base', () => {
    expect(mapOf().upstreamTarget('/trackID=2')).toBe(`${UP}/trackID=2`)
  })

  it('the SDP origin and connection addresses become the front host; a wildcard stays', () => {
    const out = mapOf().rewriteSdp(
      'v=0\r\no=- 1796 1796 IN IP4 192.168.50.137\r\nc=IN IP4 192.168.50.137\r\nm=video 0 RTP/AVP 96\r\nc=IN IP4 0.0.0.0\r\n',
    )
    expect(out).not.toContain('192.168.50.137')
    expect(out).toContain('o=- 1796 1796 IN IP4 hub.example')
    expect(out).toContain('c=IN IP4 hub.example')
    expect(out).toContain('c=IN IP4 0.0.0.0')
  })

  it('stops recording past the cap, answers with the last segment, and tells its owner each time', () => {
    let full = 0
    const map = new UrlMap(UP, CLIENT, () => {
      full += 1
    })
    for (let i = 0; i < MAX_MAPPED_URLS; i += 1) map.clientUrl(`rtsp://192.0.2.9/a/track${i}`)
    expect(full).toBe(0)
    const over = map.clientUrl('rtsp://192.0.2.9/a/extra')
    expect(over).toBe(`${CLIENT}/extra`)
    expect(map.upstreamTarget('/extra')).toBe(`${UP}/extra`)
    map.clientUrl('rtsp://192.0.2.9/a/extra2')
    expect(full).toBe(2)
    // what was recorded before the cap still maps back
    expect(map.upstreamTarget('/track0')).toBe('rtsp://192.0.2.9/a/track0')
  })

  it('strips userinfo from anything it is asked to make loggable', () => {
    expect(withoutUserinfo('open rtsp://u:p@h:554/x failed')).toBe('open rtsp://h:554/x failed')
    expect(withoutUserinfo('rtsp://u:p;x,y@h/x')).toBe('rtsp://h/x')
  })
})
