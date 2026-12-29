/**
 * The invariants an added or removed built-in model can break. Properties, not a copy of the list:
 * asserting the names would fail on every legitimate addition.
 */
import { AiModelCatalogSchema, ManagedModelSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { catalogById, LLM_MODEL_CATALOG } from '../runtime/llm-model-catalog.js'

const GB = 1_000_000_000
const builds = LLM_MODEL_CATALOG.flatMap(({ meta }) => meta.builds)
const vision = LLM_MODEL_CATALOG.filter(({ meta }) => meta.abilities.includes('pictures'))

const weightsBytes = (id: string): number =>
  catalogById(id)?.meta.builds[0]?.files.find(({ role }) => role === 'model')?.sizeBytes ?? 0

describe('the built-in models', () => {
  it('have the shape the capability promises', () => {
    for (const { meta } of LLM_MODEL_CATALOG) {
      expect(ManagedModelSchema.safeParse(meta).success, meta.id).toBe(true)
    }
    expect(AiModelCatalogSchema.safeParse({ status: 'ok' }).success).toBe(false)
  })

  it('pin the size and the digest of every file', () => {
    for (const build of builds) {
      for (const file of build.files) {
        expect(file.sha256, `${build.id} ${file.filename}`).toMatch(/^[0-9a-f]{64}$/)
        expect(file.sizeBytes, `${build.id} ${file.filename}`).toBeGreaterThan(0)
      }
    }
  })

  it('claim no memory figure, because none was measured', () => {
    expect(builds.filter(({ minRamBytes }) => minRamBytes !== undefined)).toEqual([])
  })

  it('no two files of the list share a name on a node', () => {
    const digests = new Map<string, string>()
    for (const { filename, sha256 } of builds.flatMap(({ files }) => files)) {
      expect(digests.get(filename) ?? sha256, filename).toBe(sha256)
      digests.set(filename, sha256)
    }
  })

  it('one that sees pictures brings its projector, in both halves of its entry', () => {
    // Without it the model loads and then answers confidently about a picture it never got.
    expect(vision.length).toBeGreaterThan(0)
    for (const { meta, entry } of vision) {
      for (const build of meta.builds) {
        const projector = build.files.find(({ role }) => role === 'projector')
        expect(projector, build.id).toBeDefined()
        expect(entry.extraFiles?.map(({ filename }) => filename)).toEqual([projector?.filename])
      }
    }
  })

  it('the two halves of an entry are the same model', () => {
    for (const { meta, entry } of LLM_MODEL_CATALOG) {
      expect(entry.id).toBe(meta.id)
      expect(catalogById(meta.id)?.meta.id).toBe(meta.id)
    }
  })

  it('there is a model that sees for a small node and one for a mid-size node', () => {
    const sizes = vision.map(({ meta }) => weightsBytes(meta.id))
    expect(sizes.some((bytes) => bytes <= 2 * GB)).toBe(true)
    expect(sizes.some((bytes) => bytes > 2 * GB && bytes <= 6 * GB)).toBe(true)
  })

  it('no projector is larger than the weights it serves', () => {
    for (const { files, id } of builds) {
      const [weights, projector] = files
      expect(weights?.sizeBytes ?? 0, id).toBeGreaterThan(projector?.sizeBytes ?? 0)
    }
  })
})
