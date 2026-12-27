import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { build } from 'esbuild'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { rendererInstallHint } from '../render-install.js'

/**
 * Node looks for `sharp` from where this package lies, not from the author's
 * folder. Each case lays the package out as one way of running it does, asks a
 * real Node process, does what the hint says with a stub, and asks again.
 */
const Answer = z.object({ status: z.string(), install: z.string().optional() })

let base = ''
let bundle = ''

beforeAll(async () => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'render-install-spec-')))
  bundle = path.join(base, 'render.js')
  await build({
    entryPoints: [path.resolve(import.meta.dirname, '../render.ts')],
    outfile: bundle,
    bundle: true,
    format: 'esm',
    platform: 'node',
    external: ['sharp'],
  })
})
afterAll(() => fs.rmSync(base, { recursive: true, force: true }))

function layOut(developDir: string): string {
  const module = path.join(developDir, 'dist', 'icons', 'render.js')
  fs.mkdirSync(path.dirname(module), { recursive: true })
  fs.writeFileSync(path.join(developDir, 'package.json'), '{"type":"module"}')
  fs.copyFileSync(bundle, module)
  return module
}

function stubSharp(nodeModules: string): void {
  const dir = path.join(nodeModules, 'sharp')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.js'), 'module.exports = () => undefined')
}

function ask(module: string, cwd: string): z.infer<typeof Answer> {
  const code = `const m = await import(process.argv[1]); process.stdout.write(JSON.stringify(await m.loadIconRenderer()))`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code, module], {
    cwd,
    encoding: 'utf8',
  })
  return Answer.parse(JSON.parse(out))
}

/** Where npm puts `sharp` when the hint's command runs, by npm's own layout. */
function targetOf(install: string, npxCache: string): string {
  if (install.startsWith('npx ')) {
    expect(install).toMatch(/ -p dominevo -p sharp@/)
    return path.join(npxCache, 'node_modules')
  }
  const prefix = /--prefix "([^"]+)"/.exec(install)?.[1] ?? ''
  expect(prefix).not.toBe('')
  return path.join(prefix, / -g /.test(install) ? 'lib/node_modules' : 'node_modules')
}

describe('what to install when the renderer is missing', () => {
  it.each([
    ['npx', 'npx', '_npx/0a1b/node_modules/@dominevo/develop', /^npx -y -p dominevo /],
    [
      'a global CLI',
      'global',
      'lib/node_modules/dominevo/node_modules/@dominevo/develop',
      /^npm install -g --prefix /,
    ],
    [
      'a staged CLI',
      'staged',
      'cli/1.2.3/node_modules/@dominevo/develop',
      /^npm install --prefix /,
    ],
    ['a project', 'project', 'node_modules/@dominevo/develop', /^npm install --prefix /],
  ])('%s: the hint makes it load, sharp in the author’s folder does not', (_name, root, place, command) => {
    const module = layOut(path.join(base, root, place))
    // What npm leaves where it installed into a folder; a global tree has none.
    if (root === 'staged') fs.writeFileSync(path.join(base, 'staged/cli/1.2.3/package.json'), '{}')
    if (root === 'project') fs.writeFileSync(path.join(base, 'project/package.json'), '{}')
    const author = path.join(base, root, 'author')
    fs.mkdirSync(author, { recursive: true })
    stubSharp(path.join(author, 'node_modules'))

    const missing = ask(module, author)
    expect(missing.status).toBe('not-available')
    // A plain npm install in a global tree or in npx's cache resolves too, and prunes what lies there.
    expect(missing.install).toMatch(command)
    stubSharp(targetOf(missing.install ?? '', path.join(base, root, '_npx/0a1b')))
    expect(ask(module, author).status).toBe('available')
  })

  it('a checkout: names the checkout, whose lockfile has it', () => {
    const module = layOut(path.join(base, 'checkout/packages/develop'))
    expect(ask(module, base).install).toBe(`run npm install in ${path.join(base, 'checkout')}`)
  })

  it('a tree with no package.json, not known as global: does not hand out an npm command', () => {
    const module = layOut(
      path.join(base, 'nodejs/node_modules/dominevo/node_modules/@dominevo/develop'),
    )
    const { install } = ask(module, base)
    expect(install).not.toMatch(/npm install/)
    expect(install).toContain(path.join(base, 'nodejs/node_modules'))
  })

  it('Windows: a global tree is beside node, whatever its folder is called', () => {
    const module = 'C:\\nvm\\v24.1.0\\node_modules\\dominevo\\dist\\cli.js'
    expect(rendererInstallHint(module, 'win32')).toBe(
      'npm install -g --prefix "C:\\nvm\\v24.1.0" sharp@^0.35.2',
    )
  })

  it('npx: names the command of the MCP server too', () => {
    const module = layOut(path.join(base, 'mcp/_npx/1c2d/node_modules/@dominevo/develop'))
    expect(ask(module, base).install).toContain(
      'claude mcp add dominevo -- npx -y -p dominevo -p sharp@^0.35.2 dominevo mcp --toolsets develop',
    )
  })

  it('another package manager: does not hand out an npm command', () => {
    const module = layOut(
      path.join(base, 'p/node_modules/.pnpm/d@1/node_modules/@dominevo/develop'),
    )
    expect(ask(module, base).install).toMatch(/package manager/)
  })
})
