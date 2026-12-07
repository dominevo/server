import { describe, expect, it } from 'vitest'
import { buildClipModelRegistry } from '../../../shared/clip/clip-model-registry.js'
import { CLIP_IMAGE_MODELS } from '../../catalogs/embedding-models.js'
import { preprocessForClip } from '../clip-preprocessing.js'

/**
 * `encode` runs `preprocessForClip(crop, w, h, model.inputSize, model.inputSize,
 * model.inputNormalization)` with `model` from this registry. SigLIP2's graphs bake
 * `2x - 1` in (inputNormalization 'none'), so the pixels must reach them as plain
 * RGB / 255: the OpenAI mean/std on top would write mis-scaled vectors into
 * `object-clip-siglip2-b16-224`.
 */
describe('the encode leg honours the entry inputNormalization', () => {
  const model = buildClipModelRegistry(CLIP_IMAGE_MODELS).resolve('siglip2-b16-224')

  it('the registry carries the entry normalization', () => {
    expect(model?.inputNormalization).toBe('none')
  })

  it('siglip2 pixels are RGB / 255, with no CLIP mean/std', () => {
    const rgb = Buffer.from([255, 0, 128, 255, 0, 128, 255, 0, 128, 255, 0, 128])
    const out = preprocessForClip(rgb, 2, 2, 2, 2, model?.inputNormalization)
    expect(Array.from(out.slice(0, 4))).toEqual([1, 1, 1, 1])
    expect(Array.from(out.slice(4, 8))).toEqual([0, 0, 0, 0])
    expect(out[8]).toBeCloseTo(128 / 255, 6)
  })

  it('an entry that does not say none keeps the OpenAI mean/std', () => {
    const rgb = Buffer.from([255, 0, 128])
    const out = preprocessForClip(rgb, 1, 1, 1, 1, undefined)
    expect(out[0]).toBeCloseTo((1 - 0.48145466) / 0.26862954, 5)
  })
})
