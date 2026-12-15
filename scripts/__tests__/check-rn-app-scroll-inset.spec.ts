import { describe, expect, it } from 'vitest'
import { scanSource } from '../check-rn-app-scroll-inset.js'

describe('check-rn-app-scroll-inset', () => {
  it('refuses a raw ScrollView', () => {
    const found = scanSource('a.tsx', '<ScrollView contentContainerStyle={s}>\n</ScrollView>')
    expect(found).toHaveLength(1)
    expect(found[0]?.line).toBe(1)
  })
  it('accepts KitScreenScroll', () => {
    expect(scanSource('a.tsx', '<KitScreenScroll contentContainerStyle={s}>\n</KitScreenScroll>')).toEqual([])
  })
  it('refuses a FlatList or SectionList without kitScrollBottomPadding, across lines', () => {
    const bare = '<FlatList\n  data={x}\n  contentContainerStyle={{ paddingBottom: 8 }}\n/>'
    expect(scanSource('a.tsx', bare)).toHaveLength(1)
    expect(scanSource('a.tsx', '<SectionList\n  sections={x}\n/>')).toHaveLength(1)
  })
  it('accepts a list padded through kitScrollBottomPadding', () => {
    const padded =
      '<FlatList\n  data={x}\n  contentContainerStyle={{ paddingBottom: kitScrollBottomPadding(8, useKitBottomInset()) }}\n/>'
    expect(scanSource('a.tsx', padded)).toEqual([])
  })
  it('honours the allowlist comment on the line or the line above', () => {
    expect(scanSource('a.tsx', '{/* scroll-inset-ok: a horizontal strip */}\n<ScrollView horizontal>')).toEqual([])
    expect(scanSource('a.tsx', '<ScrollView horizontal> // scroll-inset-ok: a strip')).toEqual([])
  })

  it('does not take a kitScrollBottomPadding mention in a comment or a string for the call', () => {
    const inComment =
      '<FlatList\n  data={x}\n  // kitScrollBottomPadding(8, 0)\n  contentContainerStyle={{ paddingBottom: 8 }}\n/>'
    expect(scanSource('a.tsx', inComment)).toHaveLength(1)
    const inString = "<FlatList\n  testID=\"kitScrollBottomPadding(\"\n/>"
    expect(scanSource('a.tsx', inString)).toHaveLength(1)
  })
  it('refuses an import that renames a scroller, from either module, across lines', () => {
    expect(scanSource('a.ts', "import { ScrollView as Scroller, View } from 'react-native'")).toHaveLength(1)
    expect(
      scanSource('a.ts', "import {\n  FlatList as L,\n} from 'react-native-gesture-handler'"),
    ).toHaveLength(1)
    expect(scanSource('a.ts', "import { ScrollView, View } from 'react-native'")).toEqual([])
    expect(
      scanSource('a.ts', "// scroll-inset-ok: a test double\nimport { SectionList as S } from 'react-native'"),
    ).toEqual([])
  })
  it('refuses animated and bottom-sheet scrollers unless escaped', () => {
    expect(scanSource('a.tsx', '<Animated.ScrollView>')).toHaveLength(1)
    expect(scanSource('a.tsx', '<Animated.FlatList data={x} />')).toHaveLength(1)
    expect(scanSource('a.ts', 'const A = Animated.createAnimatedComponent(FlatList)')).toHaveLength(1)
    expect(scanSource('a.ts', 'const A = createAnimatedComponent( ScrollView )')).toHaveLength(1)
    expect(scanSource('a.tsx', '<BottomSheetScrollView>')).toHaveLength(1)
    expect(scanSource('a.tsx', '{/* scroll-inset-ok: a sheet body */}\n<BottomSheetScrollView>')).toEqual([])
  })
  it('does not flag a scroller named only in a comment', () => {
    expect(scanSource('a.tsx', '// the old <ScrollView> was replaced\nconst a = 1')).toEqual([])
  })
})
