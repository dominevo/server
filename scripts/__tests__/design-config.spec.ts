import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { type CommandResult, type Probes, runChecks } from '../design/checks.js'
import {
  designConfigPath,
  expandPath,
  loadDesignConfig,
  resolveSetting,
  saveDesignConfig,
  viewportProblem,
} from '../design/config.js'

describe('resolveSetting', () => {
  it('prefers the flag over the file', () => {
    expect(resolveSetting('designDir', '/flag', '/file')).toEqual({ ok: true, value: '/flag' })
  })
  it('falls back to the file', () => {
    expect(resolveSetting('figmaFileUrl', undefined, 'https://figma.example/f')).toEqual({
      ok: true,
      value: 'https://figma.example/f',
    })
  })
  it('names the flag and the setup command when neither is set', () => {
    const r = resolveSetting('designDir', undefined, undefined)
    expect(r).toMatchObject({ ok: false })
    expect(r.ok ? '' : r.error).toContain('--design-dir')
    expect(r.ok ? '' : r.error).toContain('npm run design:setup')
  })
})

describe('the config file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'design-cfg-'))
  const file = designConfigPath(dir)

  it('lives under ~/.dominevo and round-trips, owner-only', () => {
    expect(file).toBe(path.join(dir, '.dominevo', 'design.json'))
    saveDesignConfig(file, {
      designDir: '/p',
      figmaFileUrl: 'https://figma.example/f',
      defaultViewports: ['1440x900'],
    })
    expect(loadDesignConfig(file)).toEqual({
      ok: true,
      value: {
        designDir: '/p',
        figmaFileUrl: 'https://figma.example/f',
        defaultViewports: ['1440x900'],
      },
    })
    expect(fs.statSync(file).mode & 0o077).toBe(0)
  })
  it('treats a missing file as empty and a broken one as an error naming the setup', () => {
    expect(loadDesignConfig(path.join(dir, 'nope.json'))).toEqual({ ok: true, value: {} })
    const bad = path.join(dir, 'bad.json')
    fs.writeFileSync(bad, '{"defaultViewports":["wide"]}')
    const r = loadDesignConfig(bad)
    expect(r.ok ? '' : r.error).toContain('npm run design:setup')
  })
  it('tightens a config file that already existed with looser permissions', () => {
    const loose = path.join(dir, 'loose.json')
    fs.writeFileSync(loose, '{}', { mode: 0o644 })
    saveDesignConfig(loose, { designDir: '/p' })
    expect(fs.statSync(loose).mode & 0o077).toBe(0)
  })
  it('turns a bad viewport into a readable message', () => {
    expect(viewportProblem(['1440x900'])).toBeNull()
    expect(viewportProblem(['1440x900', 'wide'])).toBe(
      '--viewport "wide" is not WIDTHxHEIGHT, e.g. 1440x900',
    )
  })
  it('expands ~ and rejects nothing else', () => {
    expect(expandPath('~/x', '/home/u')).toBe('/home/u/x')
  })
})

function probes(
  over: Partial<{ gh: boolean; repo: boolean; clone: boolean; mcp: string }>,
): Probes {
  const o = {
    gh: true,
    repo: true,
    clone: true,
    mcp: 'figma: https://mcp.figma.com/mcp',
    ...over,
  }
  return {
    run(cmd, args): CommandResult {
      if (cmd === 'gh' && args[0] === 'auth') return { ok: o.gh, out: '' }
      if (cmd === 'gh') return { ok: o.repo, out: '' }
      return { ok: true, out: o.mcp }
    },
    exists: () => o.clone,
  }
}

describe('runChecks', () => {
  const config = { designDir: '/p' }

  it('is all ok when everything is present', () => {
    expect(runChecks(config, probes({})).every((r) => r.ok)).toBe(true)
  })
  it('reports each missing piece with the exact command to run', () => {
    const r = runChecks(config, probes({ clone: false, mcp: 'other: x' }))
    const fix = (id: string): string | undefined => r.find((c) => c.id === id)?.fix
    expect(fix('design-clone')).toBe('git clone https://github.com/dominevo/design.git /p')
    expect(fix('figma-mcp')).toContain('claude mcp add')
  })
  it('cannot confirm repo access without gh and says to log in', () => {
    const r = runChecks(config, probes({ gh: false }))
    expect(r.find((c) => c.id === 'gh-auth')?.fix).toBe('gh auth login')
    expect(r.find((c) => c.id === 'design-access')?.ok).toBe(false)
  })
  it('asks to run setup when designDir is unset', () => {
    const r = runChecks({}, probes({}))
    expect(r.find((c) => c.id === 'design-clone')?.fix).toBe('npm run design:setup')
  })
})
