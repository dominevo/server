import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The names `@dominevo/viewer-kit` 2 exports, copied from the viewer's `docs/plugin-host-api.md`
 * (section "@dominevo/viewer-kit 2"; another repository, so it cannot be imported). When the viewer
 * adds, renames or removes an export of kit 2, this list and `rn-app/viewer-kit-module.ts` change together.
 */
const VIEWER_KIT_EXPORTS = [
  'EmptyState',
  'GlassSurface',
  'Icon',
  'MenuRow',
  'PickerSheet',
  'ScreenHeader',
  'Section',
  'SelectRow',
  'SettingsSchemaForm',
  'SheetHeader',
  'SheetModal',
  'SkeletonBox',
  'ToggleRow',
  'haptics',
  'kitOrientation',
  'logger',
  'useAuthHeaders',
  'useCapClient',
  'useCapMutation',
  'useCapQuery',
  'useConfirm',
  'useHostBack',
  'useHubUrl',
  'useKitIsAdmin',
  'useKitLanguage',
  'useKitMediaOrigin',
  'useKitShellHeader',
  'useKitShellImmersive',
  'useKitShellTopInset',
  'useKitTheme',
  'useNotice',
  'useT',
] as const

const MODULE = readFileSync(join(__dirname, '..', 'rn-app', 'viewer-kit-module.ts'), 'utf8')

function declaredValueExports(source: string): readonly string[] {
  const names: string[] = []
  for (const m of source.matchAll(/^\s+export (?:function|const) (\w+)/gm)) {
    const name = m[1]
    if (name !== undefined) names.push(name)
  }
  return names.sort()
}

describe('viewer-kit ambient module', () => {
  it('declares exactly the value exports of the viewer-kit 2 contract', () => {
    expect(declaredValueExports(MODULE)).toEqual([...VIEWER_KIT_EXPORTS].sort())
  })

  it('uses the contract spellings the plugin relies on', () => {
    expect(MODULE).toMatch(/readonly mode: 'dark' \| 'light'/)
    expect(MODULE).toMatch(/readonly foreground: string/)
    expect(MODULE).toMatch(/readonly staleTimeMs\?: number/)
    expect(MODULE).toMatch(/readonly body\?: string/)
    expect(MODULE).toMatch(/useAuthHeaders\(\): \(url: string\)/)
    expect(MODULE).not.toMatch(/isDark|readonly text: string/)
  })
})
