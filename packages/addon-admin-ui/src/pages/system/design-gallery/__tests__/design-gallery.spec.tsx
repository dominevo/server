// @vitest-environment jsdom
/**
 * The design gallery (planning#1208) draws every library component, and says
 * so itself: the list of components comes from the generated catalogue, so a
 * new export with no gallery entry fails here, by name.
 *
 * To record the components still waiting for an entry (the baseline only
 * shrinks): `GALLERY_WRITE_PENDING=1 npm run test:related -- <this spec>`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import {
  colors,
  entries as catalogue,
} from '../../../../../../../docs/reference/ui-components.json'
import { requiredNames } from '../coverage'
import { DesignGalleryPage } from '../DesignGallery'
import { figmaName } from '../gallery-model'
import pending from '../gallery-pending.json'
import { drawnNames, GALLERY_ENTRIES } from '../registry'
import { TOKEN_CLASS_NAMES } from '../TokensBlock'
import { parseColorTokens, parseTypeTokens } from '../tokens-model'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PENDING_FILE = path.join(HERE, '..', 'gallery-pending.json')

const required = requiredNames(catalogue)
const drawn = drawnNames()
const undrawn = required.filter((name) => !drawn.has(name))

if (process.env['GALLERY_WRITE_PENDING'] === '1') {
  fs.writeFileSync(PENDING_FILE, `${JSON.stringify({ names: undrawn }, null, 2)}\n`)
}

describe('design gallery coverage', () => {
  it('has an entry, or a pending line, for every catalogue component', () => {
    const waiting = new Set(pending.names)
    const missing = required.filter((name) => !drawn.has(name) && !waiting.has(name))
    expect(
      missing,
      `No gallery entry for: ${missing.join(', ')}. Add one in packages/addon-admin-ui/src/pages/system/design-gallery/entries-*.tsx (a default render at least).`,
    ).toEqual([])
  })

  it('keeps the pending list to components still undrawn and still in the library', () => {
    const waiting = pending.names
    const drawnButListed = waiting.filter((name) => drawn.has(name))
    const gone = waiting.filter((name) => !required.includes(name))
    expect(
      drawnButListed,
      `Drawn now, remove from gallery-pending.json: ${drawnButListed.join(', ')}`,
    ).toEqual([])
    expect(
      gone,
      `Not in the catalogue any more, remove from gallery-pending.json: ${gone.join(', ')}`,
    ).toEqual([])
  })

  it('draws only components that exist in the catalogue', () => {
    const known = new Set(catalogue.map((entry) => entry.name))
    const unknown = [...drawn].filter((name) => !known.has(name))
    expect(unknown).toEqual([])
  })
})

describe('design gallery entries', () => {
  it('names every variant once, as Component / Axis=value', () => {
    const names = GALLERY_ENTRIES.flatMap((entry) =>
      entry.variants.map((variant) => figmaName(entry.component, variant.name)),
    )
    expect(new Set(names).size).toBe(names.length)
    for (const name of names)
      expect(name).toMatch(/^[A-Za-z]+ \/ [A-Za-z]+=[^,=]+(, [A-Za-z]+=[^,=]+)*$/)
  })

  it('renders every variant without throwing and labels each frame', () => {
    const { container } = render(
      <MemoryRouter>
        <DesignGalleryPage />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Tokens', level: 2 })).toBeTruthy()
    for (const entry of GALLERY_ENTRIES) {
      for (const variant of entry.variants) {
        const name = figmaName(entry.component, variant.name)
        expect(container.querySelector(`[data-figma-name="${name}"]`), name).not.toBeNull()
      }
    }
  })
})

describe('design gallery tokens', () => {
  // Vitest serves a stylesheet import as empty, so the theme is read from disk here;
  // the page itself imports the same file with `?raw`.
  const themeCss = fs.readFileSync(
    path.join(HERE, '../../../../../../ui-library/src/tailwind/dominevo-theme.css'),
    'utf8',
  )

  it('reads every colour token of the theme, dark and light', () => {
    const tokens = parseColorTokens(themeCss)
    expect(tokens.map((token) => token.name).sort()).toEqual(
      colors.map((token) => token.name).sort(),
    )
    const primary = tokens.find((token) => token.name === 'primary')
    expect(primary?.dark).not.toBe(primary?.light)
  })

  it('has a utility for every type token the theme defines', () => {
    const types = parseTypeTokens(themeCss)
    expect(types.length).toBeGreaterThan(0)
    const missing = types
      .map((token) => token.name)
      .filter((name) => !TOKEN_CLASS_NAMES.includes(name))
    expect(missing, `Type tokens with no utility in TokensBlock: ${missing.join(', ')}`).toEqual([])
  })
})
