import { afterEach, describe, expect, it } from 'vitest'
import { HttpError, httpExchange } from '../net/http.js'
import { childText, escapeXml, parseXml, XmlError } from '../net/xml.js'
import { descriptionUrl, resolveOnHost } from '../upnp/address.js'
import { describeRenderers } from '../upnp/description.js'
import { didlFor } from '../upnp/didl.js'
import { RendererClient } from '../upnp/renderer-client.js'
import { UpnpError } from '../upnp/soap.js'
import { formatUpnpTime, parseUpnpTime } from '../upnp/time.js'
import { type FakeOptions, FakeRenderer } from './support/fake-renderer.js'

const open: FakeRenderer[] = []
async function tv(options: FakeOptions = {}): Promise<FakeRenderer> {
  const one = await new FakeRenderer(options).on()
  open.push(one)
  return one
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((one) => one.off()))
})

async function clientOf(one: FakeRenderer): Promise<RendererClient> {
  const client = await RendererClient.connect(new URL(one.location), one.udn)
  if (client === null) throw new Error('not that renderer')
  return client
}

describe('reading XML nobody vouches for', () => {
  it('reads names without their prefix, text, CDATA and the five entities', () => {
    const root = parseXml(
      '<?xml version="1.0"?><a:r x="1>2"><b>1 &lt; 2 &#38; 3</b><c><![CDATA[<z>]]></c><d/></a:r>',
    )
    expect(root.name).toBe('r')
    expect(childText(root, 'b')).toBe('1 < 2 & 3')
    expect(childText(root, 'c')).toBe('<z>')
    expect(childText(root, 'd')).toBe('')
  })

  it.each([
    ['a document type', '<!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>'],
    ['an unclosed element', '<r><a></r>'],
    ['a cut document', '<r><oops'],
    ['two roots', '<a/><b/>'],
    ['nothing', ''],
    ['endless nesting', '<a>'.repeat(40) + '</a>'.repeat(40)],
    ['endless elements', `<r>${'<a/>'.repeat(6_000)}</r>`],
  ])('refuses %s', (_what, xml) => {
    expect(() => parseXml(xml)).toThrow(XmlError)
  })

  it('leaves an entity it does not know as text', () => {
    expect(parseXml('<r>&boom; &constructor;</r>').text).toBe('&boom; &constructor;')
  })

  it('escapes every character that could leave a value, and drops what XML cannot hold', () => {
    expect(escapeXml(`<a href="x">'&\u0000`)).toBe('&lt;a href=&quot;x&quot;&gt;&apos;&amp;')
  })
})

describe('the addresses the hub asks', () => {
  it.each([
    ['another host', 'http://192.0.2.99:80/d.xml'],
    ['https', 'https://192.0.2.7/d.xml'],
    ['a login', 'http://a:b@192.0.2.7/d.xml'],
    ['a file', 'file:///etc/passwd'],
    ['nothing', ''],
  ])('takes no description at %s', (_what, location) => {
    expect(descriptionUrl(location, '192.0.2.7')).toBeNull()
  })

  it('keeps a control address on the host of the description', () => {
    const base = new URL('http://192.0.2.7:9000/x/d.xml')
    expect(resolveOnHost(base, '/ctl')?.href).toBe('http://192.0.2.7:9000/ctl')
    expect(resolveOnHost(base, 'http://192.0.2.7:9100/ctl')?.href).toBe('http://192.0.2.7:9100/ctl')
    expect(resolveOnHost(base, 'http://192.0.2.8/ctl')).toBeNull()
    expect(resolveOnHost(base, '//192.0.2.8/ctl')).toBeNull()
  })

  it('a renderer whose controls are on another host is not one the hub can drive', async () => {
    const one = await tv()
    one.options = {
      description: (base) =>
        one.description(base).replaceAll('<controlURL>/', '<controlURL>http://192.0.2.99/'),
    }
    expect(await describeRenderers(new URL(one.location))).toEqual([])
  })

  it('never follows a redirect', async () => {
    const other = await tv()
    const one = await tv({
      onDescription: (_req, res) => {
        res.writeHead(302, { Location: other.location })
        res.end()
      },
    })
    await expect(describeRenderers(new URL(one.location))).rejects.toMatchObject({
      kind: 'redirect',
    })
    expect(other.requests).toEqual([])
  })

  it('stops reading a description that does not end, by size and by time', async () => {
    const huge = await tv({ onDescription: (_req, res) => void res.end('x'.repeat(300 * 1024)) })
    await expect(describeRenderers(new URL(huge.location))).rejects.toMatchObject({
      kind: 'too-large',
    })
    const dripping = await tv({
      onDescription: (_req, res) => {
        const drip = setInterval(() => res.write(' '), 10)
        res.on('close', () => clearInterval(drip))
      },
    })
    const request = { url: new URL(dripping.location), method: 'GET' as const, maxBytes: 1024 }
    const failure = await httpExchange({ ...request, timeoutMs: 80 }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(HttpError)
    expect(failure).toMatchObject({ kind: 'timeout' })
  })
})

describe('commands', () => {
  it('writes the time as hours, minutes and seconds and reads it back', () => {
    expect(formatUpnpTime(3_723_900)).toBe('1:02:03')
    expect(parseUpnpTime('01:02:03.500')).toBe(3_723_000)
    expect(parseUpnpTime('NOT_IMPLEMENTED')).toBeNull()
  })

  it('hands over the address and its metadata intact', async () => {
    const one = await tv()
    const url = 'http://192.0.2.1:4000/f/1?u=a&exp=1&sig=b'
    const metadata = didlFor({
      url,
      contentType: 'video/mp4',
      mediaType: 'movie',
      title: 'Me & <You>',
      imageUrl: undefined,
      subtitleUrls: [],
    })
    await (await clientOf(one)).load(url, metadata)
    expect(one.uri).toBe(url)
    const item = parseXml(one.metadata).children[0]
    expect(childText(item, 'title')).toBe('Me & <You>')
    expect(childText(item, 'res')).toBe(url)
    expect(childText(item, 'class')).toBe('object.item.videoItem.movie')
    expect(one.headers.at(-1)).toBe(
      '"urn:schemas-upnp-org:service:AVTransport:1#SetAVTransportURI"',
    )
  })

  it('a refusal keeps the code and not the words of the renderer, which may hold the link', async () => {
    const one = await tv({ noSeek: true })
    one.uri = 'http://192.0.2.1/f?sig=secret'
    const refusal = await (await clientOf(one)).seek(1).catch((e: unknown) => e)
    expect(refusal).toBeInstanceOf(UpnpError)
    expect(refusal).toMatchObject({ code: 401 })
    expect(String(refusal)).not.toContain('secret')
  })

  it('reads and sets the volume on the scale of the renderer', async () => {
    const one = await tv({ volumeMax: 40 })
    const client = await clientOf(one)
    expect(await client.volume()).toEqual({ level: 50, muted: false })
    await client.setVolume(25)
    expect(one.volume).toBe(10)
  })

  it('an address where another renderer lives is not this one', async () => {
    const one = await tv()
    expect(await RendererClient.connect(new URL(one.location), 'somebody-else')).toBeNull()
  })
})
