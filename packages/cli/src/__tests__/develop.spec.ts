import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assembleIcon } from '@dominevo/develop'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { developHelp, peekCapability, runDevelop } from '../commands/develop.js'

describe('dominevo develop', () => {
  it('exposes help text with core subcommands', () => {
    const help = developHelp()
    expect(help).toContain('list-addons')
    expect(help).toContain('scaffold addon')
    expect(help).toContain('find-example')
    expect(help).toContain('validate')
  })

  it('can resolve a known capability from the workspace', () => {
    expect(peekCapability('smtp-provider')).toBe('smtp-provider')
  })
})

describe('dominevo develop icon commands', () => {
  const svg = assembleIcon({
    label: 'Sample',
    body: '<rect x="14" y="10" width="36" height="38" rx="6" fill="url(#dg)"/>',
  })
  const made: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()
    process.exitCode = undefined
    for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })

  function workDir(content: string): { readonly dir: string; readonly file: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'develop-icons-spec-'))
    made.push(dir)
    const file = path.join(dir, 'my-idea.svg')
    fs.writeFileSync(file, content)
    return { dir, file }
  }

  /** Runs one command and returns what it printed. */
  async function run(...args: string[]): Promise<string> {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    await runDevelop(args)
    return log.mock.calls.map((call) => call.join(' ')).join('\n')
  }

  it('prints the kit with the examples asked for', async () => {
    const printed = await run('icon-kit', 'chat')
    expect(printed).toContain('"skeleton"')
    expect(printed).toContain('"id": "chat"')
  })

  it('exits non-zero for a refused icon only', async () => {
    expect(await run('check-icon', workDir(svg).file)).toContain('icon ok')
    expect(process.exitCode).toBeUndefined()
    const bad = workDir(svg.replace('<rect', '<script/><rect'))
    expect(await run('check-icon', bad.file)).toContain('element-not-allowed')
    expect(process.exitCode).toBe(1)
  })

  it('writes the sheet where it is told', async () => {
    const { dir, file } = workDir(svg)
    const printed = await run('preview-icons', file, '--out', path.join(dir, 'sheet'))
    expect(printed).toContain('my-idea')
    expect(fs.readdirSync(path.join(dir, 'sheet')).toSorted()).toEqual([
      'icon-preview.html',
      'icon-preview.png',
    ])
  })

  it('installs into the addon, and not on a dry run', async () => {
    const { dir, file } = workDir(svg)
    const manifest = path.join(dir, 'package.json')
    fs.writeFileSync(manifest, JSON.stringify({ dominevo: { addons: [{ id: 'a' }] } }))
    const args = ['install-icon', file, '--addon', dir, '--target', 'addon']
    await run(...args, '--dry-run')
    expect(fs.existsSync(path.join(dir, 'assets'))).toBe(false)
    await run(...args)
    expect(fs.existsSync(path.join(dir, 'assets', 'icon.svg'))).toBe(true)
  })
})
