/// <reference types="@testing-library/jest-dom" />
/**
 * The track detail's notification items (planning#1377): an unanswered read, an unavailable
 * notification centre and "nothing sent" are three different states, and an image past its shelf
 * says so instead of vanishing.
 *
 * Disarm: render the `unavailable` outcome as the empty branch -> the second case fails; render an
 * `expired` artifact as an image -> the third case fails.
 */
import type { TrackNotification } from '@dominevo/types'
import * as jestDomMatchers from '@testing-library/jest-dom/matchers'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TrackNotificationsView } from '../TrackNotifications'

expect.extend(jestDomMatchers)

const ITEM: TrackNotification = {
  ruleId: 'r1',
  ruleName: 'Person at gate',
  sentAt: 1_700_000_000_000,
  sourceTrackId: 'piece-a',
  targets: [
    { targetId: 'phone', status: 'sent' },
    { targetId: 'chat', status: 'dead', error: 'down' },
  ],
  artifacts: [
    { artifactId: 'live', state: 'available', url: 'https://hub/a/live' },
    { artifactId: 'old', state: 'expired', url: null },
  ],
}

describe('TrackNotificationsView', () => {
  it('shows the rule, the targets with a failed one named, the live image and the expired one', () => {
    render(
      <TrackNotificationsView
        isLoading={false}
        isError={false}
        result={{ outcome: 'ok', notifications: [ITEM] }}
      />,
    )
    expect(screen.getByText('Person at gate')).toBeInTheDocument()
    expect(screen.getByText('phone: sent')).toBeInTheDocument()
    expect(screen.getByText('chat: failed (down)')).toBeInTheDocument()
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://hub/a/live')
    expect(screen.getByText('Image expired')).toBeInTheDocument()
  })

  it('says nothing was sent only for an answered empty list', () => {
    render(
      <TrackNotificationsView
        isLoading={false}
        isError={false}
        result={{ outcome: 'ok', notifications: [] }}
      />,
    )
    expect(screen.getByText('No notification was sent for this track')).toBeInTheDocument()
  })

  it('an unavailable centre and a failed query are errors, never the empty message', () => {
    const { rerender } = render(
      <TrackNotificationsView
        isLoading={false}
        isError={false}
        result={{ outcome: 'unavailable', reason: 'nc down' }}
      />,
    )
    expect(screen.getByText(/did not answer: nc down/)).toBeInTheDocument()
    expect(screen.queryByText('No notification was sent for this track')).toBeNull()
    rerender(<TrackNotificationsView isLoading={false} isError result={undefined} />)
    expect(screen.getByText('Could not read the notifications')).toBeInTheDocument()
    expect(screen.queryByText('No notification was sent for this track')).toBeNull()
  })

  it('an unanswered query shows neither the list nor the empty message', () => {
    render(<TrackNotificationsView isLoading isError={false} result={undefined} />)
    expect(screen.queryByText('No notification was sent for this track')).toBeNull()
    expect(screen.queryByText('Could not read the notifications')).toBeNull()
  })
})
