// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import { useMediaNotice } from '../use-media-notice.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'

beforeEach(resetFakeHost)
afterEach(cleanup)

describe('useMediaNotice', () => {
  it('shows a single-OK notice through the kit, never a confirm', () => {
    const { result } = renderHook(() => useMediaNotice())
    result.current({ title: 'Could not mark it watched' })
    expect(fakeHost.notices).toEqual([{ title: 'Could not mark it watched', dismissLabel: 'OK' }])
    expect(fakeHost.confirms).toHaveLength(0)
  })
})
