import { describe, expect, it } from 'vitest'
import { streamBrokerWidgets } from '../widget-catalog.js'

describe('the widgets of the stream broker', () => {
  it('are all for a camera, so a dashboard offers no other device for them', () => {
    expect(streamBrokerWidgets).toHaveLength(2)
    for (const { requires } of streamBrokerWidgets) {
      expect(requires.deviceTypes).toEqual(['camera'])
    }
  })
})
