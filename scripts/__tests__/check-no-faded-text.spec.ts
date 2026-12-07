import { describe, expect, it } from 'vitest'
import { fadedTextFindings } from '../check-no-faded-text.js'

const FILE = 'packages/addon-admin-ui/src/components/X.tsx'

describe('check-no-faded-text', () => {
  it('flags an opacity modifier on a foreground text token', () => {
    const found = fadedTextFindings(FILE, '<p className="text-foreground-subtle/60">x</p>\n')
    expect(found.map((f) => f.match)).toEqual(['text-foreground-subtle/60'])
  })

  it('flags the bare foreground token and a variant prefix', () => {
    const found = fadedTextFindings(
      FILE,
      '<p className="hover:text-foreground/80 text-foreground/90" />\n',
    )
    expect(found).toHaveLength(2)
  })

  it('accepts the tokens themselves and an opacity on a non-text utility', () => {
    const src =
      '<p className="text-foreground-muted bg-primary/10 border-border/40 text-primary/60" />\n'
    expect(fadedTextFindings(FILE, src)).toEqual([])
  })
})
