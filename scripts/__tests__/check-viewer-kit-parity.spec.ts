import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  appBuildFindings,
  hostApiOfPackage,
  hostApiOfRegistry,
  hostRequired,
  hostValueExports,
  packageFindings,
  packageValueExports,
  parityFindings,
} from '../check-viewer-kit-parity'

const KIT = `
import { useCallback } from 'react'
// export function commented(): void {}
/** export const docBlock = 1 */
export { SheetModal } from '../components/ui/SheetModal.js'
export { DataList, type DataListProps } from '../components/ui/DataList.js'
export type { Ignored } from './x.js'
export { useAppSectionsHidden as useHidden } from './AppSections.js'
export interface KitTheme { readonly mode: string }
export function useKitTheme(): KitTheme { return { mode: 'dark' } }
export async function load(): Promise<void> {}
export const haptics = { tap: 1 } as const
const notExported = 1
`

const DTS = `
export type HOST_API = 4
export interface KitTheme { readonly mode: string }
export declare function useKitTheme(): KitTheme
export declare function load(): Promise<void>
export declare const haptics: { readonly tap: number }
export declare function SheetModal(props: object): null
export declare function DataList(props: object): null
export declare function useHidden(): void
`

const REGISTRY = `export const HOST_API = 4\n`

const input = { kitSource: KIT, registrySource: REGISTRY, dts: DTS }

describe('check-viewer-kit-parity parsing', () => {
  it('reads functions, consts and export lists, and skips types, comments and aliased sources', () => {
    expect(hostValueExports(KIT).names.sort()).toEqual([
      'DataList',
      'SheetModal',
      'haptics',
      'load',
      'useHidden',
      'useKitTheme',
    ])
  })

  it('reads the declared value names of the package, not its types', () => {
    expect(packageValueExports(DTS).sort()).toEqual([
      'DataList',
      'SheetModal',
      'haptics',
      'load',
      'useHidden',
      'useKitTheme',
    ])
  })

  it('reads both HOST_API numbers', () => {
    expect(hostApiOfRegistry(REGISTRY)).toBe(4)
    expect(hostApiOfPackage(DTS)).toBe(4)
  })
})

describe('check-viewer-kit-parity', () => {
  it('passes when the package declares exactly what the host exports', () => {
    expect(parityFindings(input)).toEqual([])
  })

  it('fails on a host export the package lacks', () => {
    const findings = parityFindings({
      ...input,
      kitSource: `${KIT}\nexport function useNewThing(): void {}\n`,
    })
    expect(findings).toEqual([
      { kind: 'missing-in-package', detail: expect.stringContaining('useNewThing') },
    ])
  })

  it('fails on a package declaration the host does not export', () => {
    const findings = parityFindings({
      ...input,
      dts: `${DTS}\nexport declare function usePhantom(): void\n`,
    })
    expect(findings).toEqual([
      { kind: 'extra-in-package', detail: expect.stringContaining('usePhantom') },
    ])
  })

  it('fails when HOST_API differs', () => {
    const findings = parityFindings({ ...input, registrySource: 'export const HOST_API = 5\n' })
    expect(findings).toEqual([
      { kind: 'host-api', detail: expect.stringContaining('5 in the host and 4') },
    ])
  })

  it('fails when the package declares HOST_API as a value', () => {
    const findings = packageFindings(`${DTS}\nexport declare const HOST_API: 4\n`)
    expect(findings.map((f) => f.kind)).toContain('host-api-value')
  })

  it('fails on an export form it cannot read (a star re-export)', () => {
    const findings = parityFindings({ ...input, kitSource: `${KIT}\nexport * from './more.js'\n` })
    expect(findings.map((f) => f.kind)).toEqual(['unparsed'])
  })

  it('fails on a name declared twice', () => {
    const findings = packageFindings(`${DTS}\nexport declare function useKitTheme(): KitTheme\n`)
    expect(findings.map((f) => f.kind)).toEqual(['duplicate'])
  })
})

describe('one build of an app, hub and shell', () => {
  const shell = `
export interface PluginBuildFiles {
  readonly native: string
  readonly web: string
  readonly hostApi: number
  readonly version: string
  /** The host modules. */
  readonly nativeModules?: readonly string[]
  readonly signature?: string
}
const beta = parseBuildFiles(raw.beta)
`
  const details = (source: string) => appBuildFindings(source).map((f) => f.detail)

  it('agrees field by field', () => {
    expect(details(shell)).toEqual([])
  })
  it('names a field one side renamed, a shell that requires what is optional, and one that reads no beta', () => {
    expect(details(shell.replace('nativeModules', 'modules'))).toEqual([
      expect.stringContaining('modules: read by the shell'),
      expect.stringContaining('nativeModules: declared by the hub'),
    ])
    expect(details(shell.replace('nativeModules?', 'nativeModules'))).toEqual([
      expect.stringContaining('required by the shell'),
    ])
    expect(details(shell.replace('raw.beta', 'raw.next'))).toEqual([
      expect.stringContaining('beta:'),
    ])
  })
})

describe('check-viewer-kit-parity on the real files', () => {
  const root = path.resolve(import.meta.dirname, '..', '..')
  const dts = readFileSync(path.join(root, 'packages/viewer-kit/index.d.ts'), 'utf8')

  it('the package is well formed', () => {
    expect(packageFindings(dts)).toEqual([])
  })

  const kit = path.join(root, 'viewer/src/plugins/viewer-kit.ts')
  const registry = path.join(root, 'viewer/src/plugins/host-registry.ts')
  const catalog = path.join(root, 'viewer/src/apps/app-catalog.ts')
  it.skipIf(!existsSync(catalog))(
    'reads the builds the hub declares (submodule checked out)',
    () => {
      expect(appBuildFindings(readFileSync(catalog, 'utf8'))).toEqual([])
    },
  )
  it.skipIf(!existsSync(kit) || !existsSync(registry))(
    'agrees with the viewer host (submodule checked out)',
    () => {
      expect(
        parityFindings({
          kitSource: readFileSync(kit, 'utf8'),
          registrySource: readFileSync(registry, 'utf8'),
          dts,
        }),
      ).toEqual([])
    },
  )
})

describe('check-viewer-kit-parity host requirement', () => {
  it('requires the host in CI or with --require-host, not in a plain local run', () => {
    expect(hostRequired({ CI: 'true' }, [])).toBe(true)
    expect(hostRequired({}, ['--require-host'])).toBe(true)
    expect(hostRequired({}, [])).toBe(false)
    expect(hostRequired({ CI: 'false' }, [])).toBe(false)
  })
})

describe('the package keeps the contract spellings plugins rely on', () => {
  const dts = readFileSync(
    path.resolve(import.meta.dirname, '..', '..', 'packages/viewer-kit/index.d.ts'),
    'utf8',
  )

  it('spells the theme, query options, empty state and auth headers as the host does', () => {
    expect(dts).toMatch(/readonly mode: ThemeMode/)
    expect(dts).toMatch(/type ThemeMode = 'dark' \| 'light'/)
    expect(dts).toMatch(/readonly foreground: string/)
    expect(dts).toMatch(/readonly staleTimeMs\?: number/)
    expect(dts).toMatch(/readonly body\?: string/)
    expect(dts).toMatch(/useAuthHeaders\(\): \(url: string\)/)
    expect(dts).not.toMatch(/isDark/)
    // The theme names its ink `foreground`, never `text`; other props (rich text, a shared file) may say `text`.
    const colorTokens = dts.match(/export interface ColorTokens \{[^}]*\}/)?.[0] ?? ''
    expect(colorTokens).toMatch(/readonly foreground: string/)
    expect(colorTokens).not.toMatch(/readonly text: string/)
  })
})
