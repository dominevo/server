import {
  imageModesForKind as hubImageModesForKind,
  NC_MEDIA_IMAGE_MODES as HUB_MODES,
  NcRuleKindSchema,
  resolveNcMediaImage as hubResolveNcMediaImage,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  imageModesForKind,
  NC_MEDIA_IMAGE_MODES,
  resolveNcMediaImage,
} from '../rule-media-image.js'

describe('the app reads a picture choice exactly as the hub does', () => {
  it('offers the same modes in the same order', () => {
    expect(NC_MEDIA_IMAGE_MODES).toEqual(HUB_MODES)
  })

  it.each(NcRuleKindSchema.options)('agrees on a %s rule', (kind) => {
    expect(imageModesForKind(kind)).toEqual(hubImageModesForKind(kind))
    for (const image of [undefined, ...HUB_MODES]) {
      const media = image === undefined ? {} : { image }
      expect(resolveNcMediaImage(media, kind)).toBe(hubResolveNcMediaImage(media, kind))
    }
  })
})
