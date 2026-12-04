/**
 * glyphs — the few glyphs the ported editor draws, with the viewer's lucide-style names. A glyph the
 * kit's icon catalog has goes through the kit's `Icon`; the rest are drawn as text (chevrons, minus).
 */
import React from 'react'
import { Text } from 'react-native'
import { Icon } from '@dominevo/viewer-kit'

export interface GlyphProps {
  readonly size?: number
  readonly color?: string
}

function catalogGlyph(name: string) {
  return function Glyph({ size = 16, color }: GlyphProps): React.JSX.Element {
    return <Icon name={name} size={size} {...(color === undefined ? {} : { color })} />
  }
}

function textGlyph(char: string) {
  return function Glyph({ size = 16, color }: GlyphProps): React.JSX.Element {
    return (
      <Text
        accessible={false}
        style={{
          fontSize: size,
          lineHeight: Math.round(size * 1.2),
          ...(color === undefined ? {} : { color }),
        }}
      >
        {char}
      </Text>
    )
  }
}

export const Plus = catalogGlyph('plus')
export const X = catalogGlyph('close')
export const Trash2 = catalogGlyph('trash')
export const Check = catalogGlyph('check')
export const Search = catalogGlyph('search')
export const Minus = textGlyph('−')
export const ChevronRight = textGlyph('›')
export const ChevronDown = textGlyph('⌄')
export const ChevronLeft = textGlyph('‹')

/** A glyph component, the shape `Plus` / `Check` / ... share. */
export type LucideIcon = (props: GlyphProps) => React.JSX.Element
