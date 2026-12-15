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
})
