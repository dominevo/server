import type { RemoteFetch, RemoteFetchInit } from '../remote-fetch.js'

export interface FakeCall {
  readonly url: string
  readonly init: RemoteFetchInit | undefined
}

/** A fake remote fetch: `route` answers with a body, or throws "HTTP <code>" for a status number. */
export function fakeFetch(route: (call: FakeCall) => unknown | number) {
  const calls: FakeCall[] = []
  const fetch: RemoteFetch = async (url, init) => {
    const call = { url, init }
    calls.push(call)
    const answer = route(call)
    if (typeof answer === 'number') throw new Error(`HTTP ${answer}`)
    return Buffer.from(JSON.stringify(answer))
  }
  return { fetch, calls }
}
