// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, waitFor } from '@testing-library/react'
import { MediaBlockedFor } from '../components/MediaBlockedFor.js'
import { MediaBlockedItems } from '../components/MediaBlockedItems.js'
import { fakeHost } from './host-stubs/fake-host.js'
import { mountScreen } from './mount.js'

afterEach(cleanup)

const USERS = [
  { id: 'u1', username: 'ann' },
  { id: 'u2', username: 'bob' },
]
const BLOCK = { itemId: 's1', title: 'Show', kind: 'series', users: [USERS[1]] }

function hub(blocks: unknown): Record<string, unknown> {
  return {
    'addons.custom': (input: Readonly<Record<string, unknown>>): unknown => {
      if (input.action === 'listItemBlocks') return blocks
      if (input.action === 'listBlockableUsers') return USERS
      return input.input
    },
  }
}
const admin = (h: typeof fakeHost): void => {
  h.isAdmin = true
}

describe('MediaBlockedFor (detail screens)', () => {
  it('shows nothing to a non-admin and never asks the hub', () => {
    const view = mountScreen(
      createElement(MediaBlockedFor, { itemId: 's1', title: 'Show' }),
      hub([]),
    )
    expect(view.queryByTestId('media-blocked-for')).toBeNull()
    expect(fakeHost.mutations).toEqual([])
  })

  it('says "everyone" only once the hub answered with nothing', async () => {
    const view = mountScreen(
      createElement(MediaBlockedFor, { itemId: 's1', title: 'Show' }),
      hub([]),
      admin,
    )
    expect(view.queryByText('Everyone can see it')).toBeNull()
    await waitFor(() => expect(view.getByText('Everyone can see it')).toBeTruthy())
  })

  it('names the blocked users', async () => {
    const view = mountScreen(
      createElement(MediaBlockedFor, { itemId: 's1', title: 'Show' }),
      hub([BLOCK]),
      admin,
    )
    await waitFor(() => expect(view.getByText('bob')).toBeTruthy())
  })

  it('saves the ticked set through setItemBlocks only on Save', async () => {
    const view = mountScreen(
      createElement(MediaBlockedFor, { itemId: 's1', title: 'Show' }),
      hub([]),
      admin,
    )
    await waitFor(() => view.getByText('Everyone can see it'))
    fireEvent.click(view.getByTestId('media-blocked-for'))
    await waitFor(() => view.getByTestId('media-blocks-user-u1'))
    const before = fakeHost.mutations.filter((m) => m.input.action === 'setItemBlocks')
    fireEvent.click(view.getByTestId('media-blocks-user-u1'))
    expect(fakeHost.mutations.filter((m) => m.input.action === 'setItemBlocks')).toEqual(before)
    fireEvent.click(view.getByTestId('media-blocks-save'))
    await waitFor(() =>
      expect(fakeHost.mutations.some((m) => m.input.action === 'setItemBlocks')).toBe(true),
    )
    const write = fakeHost.mutations.find((m) => m.input.action === 'setItemBlocks')
    expect(write?.input).toMatchObject({
      addonId: 'media-library',
      input: { itemId: 's1', userIds: ['u1'] },
    })
  })
})

describe('MediaBlockedItems (administration)', () => {
  it('is loading, not empty, while the hub has not answered', () => {
    const view = mountScreen(
      createElement(MediaBlockedItems),
      { 'addons.custom': () => new Promise(() => undefined) },
      admin,
    )
    expect(view.getByTestId('media-blocked-pending')).toBeTruthy()
    expect(view.queryByText(/blocked by hand/)).toBeNull()
    expect(view.queryByTestId('media-blocked-add')).toBeNull()
  })

  it('a failed read is an error, not an empty list', async () => {
    const view = mountScreen(
      createElement(MediaBlockedItems),
      {
        'addons.custom': () => {
          throw new Error('down')
        },
      },
      admin,
    )
    await waitFor(() => view.getByText('Could not load the blocked items'))
    expect(view.queryByText(/blocked by hand/)).toBeNull()
  })

  it('an answer of nothing is the empty state, with Add', async () => {
    const view = mountScreen(createElement(MediaBlockedItems), hub([]), admin)
    await waitFor(() => view.getByText('No title is blocked by hand'))
    expect(view.getByTestId('media-blocked-add')).toBeTruthy()
  })

  it('lists a blocked item and unblocks it after a confirm', async () => {
    const view = mountScreen(createElement(MediaBlockedItems), hub([BLOCK]), (h) => {
      admin(h)
    })
    await waitFor(() => view.getByTestId('media-blocked-item-s1'))
    expect(view.getByText(/Series · bob/)).toBeTruthy()
    fireEvent.click(view.getByTestId('media-blocked-remove-s1'))
    await waitFor(() =>
      expect(fakeHost.mutations.some((m) => m.input.action === 'setItemBlocks')).toBe(true),
    )
    expect(fakeHost.confirms.length).toBe(1)
    expect(fakeHost.mutations.find((m) => m.input.action === 'setItemBlocks')?.input).toMatchObject(
      {
        input: { itemId: 's1', userIds: [] },
      },
    )
  })
})
