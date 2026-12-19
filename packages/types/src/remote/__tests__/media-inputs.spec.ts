import { describe, expect, it } from 'vitest'

import { mediaInputs } from '../media-inputs.js'

describe('mediaInputs', () => {
  it('keeps apps and inputs, drops channels, in declared order', () => {
    const out = mediaInputs({
      sources: [
        { name: 'HDMI 1', kind: 'input' },
        { name: 'Rai 1', kind: 'channel' },
        { name: 'Netflix', kind: 'app' },
      ],
    })
    expect(out.map((s) => s.name)).toEqual(['HDMI 1', 'Netflix'])
  })

  it('is empty when every source is a channel', () => {
    expect(mediaInputs({ sources: [{ name: '5', kind: 'channel' }] })).toEqual([])
  })
})
