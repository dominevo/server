/**
 * The mapping behind `scripts/ui/codemod-font-size.ts`: a hard-coded
 * `text-[Npx]` becomes the type-scale token (planning#959). Pure — the CLI
 * does the files.
 *
 *   <=11 caption · 12 label · 13 body · 14 body-lg · 15-17 title · 18-23 heading · >=24 display
 */

export const FONT_TOKENS = [
  'caption',
  'label',
  'body',
  'body-lg',
  'title',
  'heading',
  'display',
] as const
export type FontToken = (typeof FONT_TOKENS)[number]

export function tokenForPx(px: number): FontToken {
  if (px <= 11) return 'caption'
  if (px < 13) return 'label'
  if (px < 14) return 'body'
  if (px < 15) return 'body-lg'
  if (px < 18) return 'title'
  if (px < 24) return 'heading'
  return 'display'
}

/** `text-[13px]`, `text-[10.5px]` — the class itself; a variant prefix stays in front of it. */
const PX_CLASS = /(?<![\w[-])text-\[(\d+(?:\.\d+)?)px\](?![\w-])/g
/** Any other `text-[…]` that sets a size we cannot map by number (rem/em/%/var/template), not a colour or `length:`/`color:` hint. */
const OTHER_ARBITRARY = /(?<![\w[-])text-\[([^\]\s]*)\]/g

/**
 * `text-caption sm:text-caption` (from `text-[10px] sm:text-[11px]`): a variant
 * that now repeats the base size does nothing — drop it.
 */
const REDUNDANT_VARIANT = new RegExp(
  `(?<![\\w-])text-(${FONT_TOKENS.join('|')}) ((?:[a-z0-9-]+:)+)text-\\1(?![\\w-])`,
  'g',
)

export function dropRedundantVariants(source: string): string {
  let current = source
  for (;;) {
    const next = current.replace(REDUNDANT_VARIANT, 'text-$1')
    if (next === current) return current
    current = next
  }
}

export interface CodemodResult {
  readonly output: string
  readonly mapped: number
  /** The classes it left, each with its 1-based line. */
  readonly left: readonly { readonly line: number; readonly text: string }[]
}

function looksLikeSize(inner: string): boolean {
  return (
    /^(?:length:)?-?\d*\.?\d+(?:rem|em|%|vw|vh|ch|pt|cqw)$/.test(inner) || /\$\{|var\(/.test(inner)
  )
}

export function transformFontSizes(source: string): CodemodResult {
  let mapped = 0
  const output = dropRedundantVariants(
    source.replace(PX_CLASS, (_m, n: string) => {
      mapped += 1
      return `text-${tokenForPx(Number(n))}`
    }),
  )
  const left: { line: number; text: string }[] = []
  const lines = output.split('\n')
  for (const [i, text] of lines.entries()) {
    for (const m of text.matchAll(OTHER_ARBITRARY)) {
      if (looksLikeSize(m[1] ?? '')) left.push({ line: i + 1, text: m[0] })
    }
  }
  // A `text-[${size}px]` template: the `${` sits inside the brackets and the `px` outside the match above.
  for (const [i, text] of lines.entries()) {
    for (const m of text.matchAll(/text-\[\$\{[^}]*\}[^\]]*\]/g)) {
      if (!left.some((l) => l.line === i + 1 && l.text === m[0]))
        left.push({ line: i + 1, text: m[0] })
    }
  }
  return { output, mapped, left }
}
