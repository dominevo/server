import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { renderSetupHtml } from '../setup/render-setup-html'

type Listener = (event: { preventDefault: () => void }) => unknown

class FakeElement {
  readonly children: FakeElement[] = []
  readonly listeners = new Map<string, Listener[]>()
  textContent = ''
  className = ''
  value = ''
  disabled = false
  type = ''
  submits = 0
  constructor(readonly id: string) {}
  addEventListener(name: string, listener: Listener): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener])
  }
  appendChild(child: FakeElement): void {
    this.children.push(child)
  }
  replaceChildren(): void {
    this.children.length = 0
  }
  focus(): void {}
  requestSubmit(): void {
    this.submits += 1
  }
  async fire(name: string): Promise<void> {
    for (const l of this.listeners.get(name) ?? []) await l({ preventDefault: () => undefined })
  }
}

interface Page {
  readonly els: Map<string, FakeElement>
  readonly saved: unknown[]
  browseCalls: number
}

/** Run the viewer page's inline script against a fake DOM. A SyntaxError or a duplicated block fails here. */
function runPage(result: unknown): Page {
  const html = renderSetupHtml({
    product: 'viewer',
    role: 'viewer',
    hubMode: 'auto',
    hubAddress: '',
    hubPort: 4443,
    agentName: '',
    defaultAgentName: 'x',
    viewerHubUrl: '',
  })
  const source = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const els = new Map<string, FakeElement>()
  const get = (id: string): FakeElement => {
    const found = els.get(id) ?? new FakeElement(id)
    els.set(id, found)
    return found
  }
  const page: Page = { els, saved: [], browseCalls: 0 }
  vm.runInNewContext(source, {
    document: { getElementById: get, createElement: (tag: string) => new FakeElement(tag) },
    window: {
      dominevoSetup: {
        browseHubs: async () => {
          page.browseCalls += 1
          return result
        },
        save: async (data: unknown) => {
          page.saved.push(data)
        },
      },
    },
  })
  return page
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('the viewer setup page script, evaluated', () => {
  it('searches exactly once when the page opens, with one Search again listener', async () => {
    const page = runPage({ status: 'none' })
    await tick()
    expect(page.browseCalls).toBe(1)
    expect(page.els.get('searchAgain')?.listeners.get('click')).toHaveLength(1)
    expect(page.els.get('f')?.listeners.get('submit')).toHaveLength(1)
    expect(page.els.get('hubSuggestions')?.children[0]?.textContent).toBe(
      'No hub found on this network',
    )
  })

  it('"Search again" runs another browse', async () => {
    const page = runPage({ status: 'none' })
    await tick()
    await page.els.get('searchAgain')?.fire('click')
    expect(page.browseCalls).toBe(2)
  })

  it('a suggestion fills the address and submits the form, saving nothing itself', async () => {
    const page = runPage({
      status: 'found',
      hubs: [
        {
          url: 'https://192.168.1.9:4443',
          label: 'hub-0123456789abcdef',
          hubId: null,
          version: '2.0.0',
        },
      ],
    })
    await tick()
    const row = page.els.get('hubSuggestions')?.children[0]
    expect(row?.className).toBe('hub-suggestion')
    expect(row?.textContent).toContain('https://192.168.1.9:4443')
    await row?.fire('click')
    expect(page.els.get('viewerHub')?.value).toBe('https://192.168.1.9:4443')
    expect(page.els.get('f')?.submits).toBe(1)
    expect(page.saved).toEqual([])
  })

  it('shows a failed search, and an empty typed address still errors', async () => {
    const page = runPage({ status: 'error', message: 'bind EADDRINUSE' })
    await tick()
    expect(page.els.get('hubSuggestions')?.children[0]?.textContent).toContain('bind EADDRINUSE')
    await page.els.get('f')?.fire('submit')
    expect(page.els.get('err')?.textContent).toMatch(/Enter the hub's address/)
    expect(page.browseCalls).toBe(1)
    expect(page.saved).toEqual([])
  })
})

describe('macOS local-network permission in both builder configs', () => {
  const dir = resolve(__dirname, '..', '..')
  const viewer = JSON.parse(readFileSync(resolve(dir, 'electron-builder.viewer.json'), 'utf8'))
  const full = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')).build
  for (const [name, config] of [
    ['electron-builder.viewer.json', viewer],
    ['package.json build', full],
  ] as const) {
    it(`${name} declares the usage text and the Bonjour service`, () => {
      expect(config.mac.extendInfo.NSBonjourServices).toEqual(['_dominevo._tcp'])
      expect(config.mac.extendInfo.NSLocalNetworkUsageDescription).toMatch(/local network/i)
    })
  }
})
