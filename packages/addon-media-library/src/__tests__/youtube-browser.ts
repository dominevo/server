/**
 * A browser for the YouTube sign-in specs: it calls the addon's public routes as the hub would and
 * keeps the cookies an answer sets, with their attributes, as a real one does.
 */
import type { AddonHttpReply, AddonHttpRequest, IAddonHttpRoute } from '@dominevo/types'

export interface RouteAnswer {
  readonly status: number
  readonly location: string
  readonly body: unknown
  readonly headers: Readonly<Record<string, string>>
}

export class FakeBrowser {
  /** name → value; an empty value or `Max-Age=0` removes it. */
  readonly cookies = new Map<string, string>()
  /** Every `Set-Cookie` this browser was sent, whole. */
  readonly setCookies: string[] = []

  constructor(private readonly routes: () => readonly IAddonHttpRoute[]) {}

  async call(
    method: IAddonHttpRoute['method'],
    path: string,
    init: {
      readonly query?: Record<string, string>
      readonly body?: unknown
      readonly headers?: Record<string, string>
    } = {},
  ): Promise<RouteAnswer> {
    const route = this.routes().find((entry) => entry.method === method && entry.path === path)
    if (route === undefined) throw new Error(`no route ${method} ${path}`)
    let status = 200
    let location = ''
    let body: unknown
    const headers: Record<string, string> = {}
    const reply: AddonHttpReply = {
      status: (code) => {
        status = code
        return reply
      },
      code: (code) => {
        status = code
        return reply
      },
      send: (data) => {
        body = data
      },
      redirect: (url) => {
        status = 302
        location = url
      },
      header: (name, value) => {
        headers[name.toLowerCase()] = value
        return reply
      },
      type: () => reply,
    }
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    const request: AddonHttpRequest = {
      params: {},
      query: init.query ?? {},
      body: init.body,
      headers: { ...(cookie === '' ? {} : { cookie }), ...init.headers },
    }
    await route.handler(request, reply)
    const set = headers['set-cookie']
    if (set !== undefined) {
      this.setCookies.push(set)
      const [pair = ''] = set.split(';')
      const at = pair.indexOf('=')
      const name = pair.slice(0, at).trim()
      const value = pair.slice(at + 1).trim()
      if (value === '' || /max-age=0\b/i.test(set)) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return { status, location, body, headers }
  }
}
