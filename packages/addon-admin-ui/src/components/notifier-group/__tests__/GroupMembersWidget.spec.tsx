// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ConfigUISchema } from '../../../types/config-ui'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, def: string, opts?: Record<string, unknown>) =>
      opts === undefined ? def : def.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts[k])),
  }),
}))
const hub = vi.hoisted(() => {
  const target = (id: string, name: string, kind = 'ntfy', addonId = 'notifiers') => ({
    id,
    name,
    kind,
    addonId,
    enabled: true,
    config: {},
  })
  const home = [target('g1', 'Other group', 'group', 'core-notifier'), target('n1', 'Phone')]
  return { target, home, targets: home }
})
vi.mock('../../../pages/system/use-notification-targets', () => ({
  useNotificationTargets: () => ({ isError: false, data: hub.targets }),
}))
vi.mock('../use-target-kinds', () => ({
  useTargetKinds: () => ({
    data: [{ kind: 'ntfy', label: 'ntfy.sh', icon: 'bell', addonId: 'notifiers' }],
  }),
}))
vi.mock('../GroupMemberCard', () => ({
  GroupMemberCard: ({ name, kindLabel }: { name: string; kindLabel: string }) => (
    <div data-testid="card">
      {name}|{kindLabel}
    </div>
  ),
}))

import { GroupMembersWidget } from '../GroupMembersWidget'

const SCHEMA: ConfigUISchema = { sections: [] }

afterEach(() => {
  cleanup()
  hub.targets = hub.home
})

describe('GroupMembersWidget', () => {
  it('adds a picked target as a member and never lists a group', () => {
    const onValuesChange = vi.fn()
    render(
      <GroupMembersWidget schema={SCHEMA} values={{ name: 'x' }} onValuesChange={onValuesChange} />,
    )
    expect(screen.queryByText('Other group')).toBeNull()
    expect(screen.getByText('ntfy.sh')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Add/ }))
    expect(onValuesChange).toHaveBeenCalledWith({
      name: 'x',
      members: [{ targetId: 'n1' }],
    })
  })

  it('shows a card per member and hides the picked target from the search', () => {
    render(
      <GroupMembersWidget
        schema={SCHEMA}
        values={{ members: [{ targetId: 'n1' }] }}
        onValuesChange={vi.fn()}
      />,
    )
    expect(screen.getAllByTestId('card')).toHaveLength(1)
    // the catalogue's label, not the raw kind id
    expect(screen.getByTestId('card').textContent).toBe('Phone|ntfy.sh')
    expect(screen.getByText(/No other notifier matches/)).toBeTruthy()
  })

  it('says how many matches the short list leaves out, and nothing when it holds them all', () => {
    hub.targets = Array.from({ length: 9 }, (_, i) => hub.target(`n${i}`, `Phone ${i}`))
    render(<GroupMembersWidget schema={SCHEMA} values={{}} onValuesChange={vi.fn()} />)
    const listed = () => screen.getByTestId('group-member-candidates').children
    expect(listed()).toHaveLength(6)
    expect(screen.getByRole('status').textContent).toBe('Other 3: keep typing')
    fireEvent.change(screen.getByLabelText('Search notifiers to add'), {
      target: { value: 'phone 8' },
    })
    expect(listed()).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
