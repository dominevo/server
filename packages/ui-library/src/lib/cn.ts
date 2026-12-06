import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/** The type-scale tokens (`--text-*` in dominevo-theme.css), spelled as utilities `text-<name>`. */
export const FONT_SIZE_TOKENS = [
  'caption',
  'label',
  'body',
  'body-lg',
  'title',
  'heading',
  'display',
] as const

// Without this, tailwind-merge reads `text-label` as a text COLOUR and lets it
// evict (or be evicted by) `text-foreground-muted`.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: [...FONT_SIZE_TOKENS] }],
      'max-w': [{ 'max-w': ['page'] }],
    },
  },
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
