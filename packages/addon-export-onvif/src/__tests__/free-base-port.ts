/** A base port whose ONVIF port and RTSP twin are both free, chosen far below the OS's ephemeral range. */
import { createServer } from 'node:net'
import { RTSP_PORT_OFFSET } from '../settings-schema.js'

const SEARCH_START = 20_000
const SEARCH_SPREAD = 20_000
const SEARCH_WINDOW = 2_000

function bindable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(false))
    probe.listen(port, () => probe.close(() => resolve(true)))
  })
}

export async function freeBasePort(): Promise<number> {
  const first = SEARCH_START + Math.floor(Math.random() * SEARCH_SPREAD)
  for (let port = first; port < first + SEARCH_WINDOW; port += 1) {
    if ((await bindable(port)) && (await bindable(port + RTSP_PORT_OFFSET))) return port
  }
  throw new Error(`no free base port from ${first}`)
}
