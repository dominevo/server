import { describe, expect, it } from 'vitest'
import vectors from '../tile-contract-vectors.json'
import { TILE_LOOK, TILE_SECONDARY, tileLookOf, tileLookRows } from '../tile-look.js'
import {
  TILE_GLYPH_KEYS,
  TILE_KINDS,
  TILE_ROLES,
  TILE_ROLE_STATES,
  TILE_STATES,
} from '../tile-vocabulary.js'

interface Vector {
  kind: string
  role: string
  state: string
  tone: string
  animation: string
  primary: string | null
  confirm: string | null
  secondary: { type: string; options?: string[] }[]
}

const VECTORS: Vector[] = vectors

describe('TILE_LOOK holds the operator-approved table row for row', () => {
  it('has the 151 approved rows', () => {
    expect(VECTORS).toHaveLength(151)
  })

  it('every vector is a row of TILE_LOOK with the same tone, animation, primary and confirm', () => {
    for (const v of VECTORS) {
      const found = tileLookOf(v.kind, v.role, v.state)
      expect(found, `${v.kind}.${v.role}.${v.state}`).not.toBeNull()
      expect(found?.tone, `${v.kind}.${v.role}.${v.state} tone`).toBe(v.tone)
      expect(found?.animation, `${v.kind}.${v.role}.${v.state} animation`).toBe(v.animation)
      expect(found?.primary, `${v.kind}.${v.role}.${v.state} primary`).toBe(v.primary)
      expect(found?.confirm, `${v.kind}.${v.role}.${v.state} confirm`).toBe(v.confirm)
    }
  })

  it('TILE_LOOK has no row the vectors do not (the generic kind is the only extra)', () => {
    const wanted = new Set(VECTORS.map((v) => `${v.kind}.${v.role}.${v.state}`))
    const extra = tileLookRows()
      .filter((r) => r.kind !== 'generic')
      .map((r) => `${r.kind}.${r.role}.${r.state}`)
      .filter((key) => !wanted.has(key))
    expect(extra).toEqual([])
  })

  it('the secondary controls of a kind are the vectors', () => {
    for (const v of VECTORS) {
      const spec = Object.entries(TILE_SECONDARY).find(([k]) => k === v.kind)?.[1] ?? []
      expect(
        spec.map((s) =>
          s.type === 'modes' ? { type: s.type, options: [...s.options] } : { type: s.type },
        ),
        `${v.kind}.${v.role}.${v.state} secondary`,
      ).toEqual(v.secondary)
    }
  })

  it('an unknown or offline state never carries an action', () => {
    for (const row of tileLookRows()) {
      if (row.state === 'unknown' || row.state === 'offline') {
        expect(row.primary, `${row.kind}.${row.role}.${row.state}`).toBeNull()
        expect(row.tone).toBe('muted')
      }
    }
  })
})

describe('the vocabulary lists agree with the role table', () => {
  it('TILE_ROLES, TILE_STATES and TILE_GLYPH_KEYS are exactly what TILE_ROLE_STATES holds', () => {
    const roles = new Set<string>()
    const states = new Set<string>()
    const glyphs = new Set<string>()
    for (const kind of TILE_KINDS) {
      for (const [role, list] of Object.entries(TILE_ROLE_STATES[kind])) {
        roles.add(role)
        glyphs.add(`${kind}.${role}`)
        for (const s of list) states.add(s)
      }
    }
    expect(new Set(TILE_ROLES)).toEqual(roles)
    expect(new Set(TILE_STATES)).toEqual(states)
    expect(new Set(TILE_GLYPH_KEYS)).toEqual(glyphs)
  })

  it('TILE_LOOK covers exactly the states each role declares', () => {
    for (const kind of TILE_KINDS) {
      for (const [role, list] of Object.entries(TILE_ROLE_STATES[kind])) {
        const looks = Object.entries(TILE_LOOK[kind]).find(([r]) => r === role)?.[1] ?? {}
        expect(Object.keys(looks).sort(), `${kind}.${role}`).toEqual([...list].sort())
      }
    }
  })
})
