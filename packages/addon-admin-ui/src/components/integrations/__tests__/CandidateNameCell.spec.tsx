import { DeviceType, type DiscoveredChildDevice } from '@dominevo/types'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import '../../../i18n'
import { CandidateNameCell } from '../AdoptDevicesModal'

const candidate = (over: Partial<DiscoveredChildDevice>): DiscoveredChildDevice => ({
  childNativeId: 'alexa:G0014D060156024W',
  name: 'Echo Flex Giardino',
  type: DeviceType.MediaPlayer,
  status: 'online',
  metadata: {},
  alreadyAdopted: false,
  adoptedDeviceId: null,
  capabilities: [],
  children: [],
  ...over,
})

function renderCell(c: DiscoveredChildDevice, containerName?: string, adopted = false): void {
  render(
    <CandidateNameCell
      candidate={c}
      depth={0}
      {...(containerName !== undefined ? { containerName } : {})}
      expandable={false}
      expanded={false}
      onToggleExpand={vi.fn()}
      adopted={adopted}
      deviceId={null}
      onNavigate={vi.fn()}
      typeLabel="Speaker"
    />,
    { wrapper: MemoryRouter },
  )
}

describe('CandidateNameCell — a group (planning#1528)', () => {
  const group = (over: Partial<DiscoveredChildDevice>): DiscoveredChildDevice =>
    candidate({ childNativeId: 'switch.all_pumps', name: 'All pumps', ...over })

  it('says it is a group and how many members it has', () => {
    renderCell(group({ group: { memberCount: 3, allMembersAdopted: false } }))
    expect(screen.getByTestId('candidate-group').textContent).toBe('Group · 3 members')
    expect(screen.queryByTestId('candidate-group-members-here')).toBeNull()
  })

  it('uses the singular for one member', () => {
    renderCell(group({ group: { memberCount: 1, allMembersAdopted: false } }))
    expect(screen.getByTestId('candidate-group').textContent).toBe('Group · 1 member')
  })

  it('claims no member count when the source did not give one', () => {
    renderCell(group({ group: { memberCount: null, allMembersAdopted: false } }))
    expect(screen.getByTestId('candidate-group').textContent).toBe('Group')
  })

  it('suggests a group made here when every member is already a device here', () => {
    renderCell(group({ group: { memberCount: 2, allMembersAdopted: true } }))
    const hint = screen.getByTestId('candidate-group-members-here')
    expect(hint.textContent).toContain('already devices here')
    // The whole sentence is read: a hint is never cut to one line.
    expect(hint.className).not.toContain('truncate')
  })

  it('says in plain words that a rename at the source makes it a new device', () => {
    renderCell(group({ identityFollowsName: true }))
    expect(screen.getByTestId('candidate-identity-follows-name').textContent).toContain(
      'renamed there',
    )
  })

  it('drops both hints once the group is adopted: there is nothing left to decide', () => {
    renderCell(
      group({ group: { memberCount: 2, allMembersAdopted: true }, identityFollowsName: true }),
      undefined,
      true,
    )
    expect(screen.getByTestId('candidate-group')).not.toBeNull()
    expect(screen.queryByTestId('candidate-group-members-here')).toBeNull()
    expect(screen.queryByTestId('candidate-identity-follows-name')).toBeNull()
  })

  it('says nothing of the kind for a plain candidate', () => {
    renderCell(candidate({}))
    expect(screen.queryByTestId('candidate-group')).toBeNull()
    expect(screen.queryByTestId('candidate-identity-follows-name')).toBeNull()
  })
})

describe('CandidateNameCell', () => {
  it('puts the id tail on its own line under the name, never beside it', () => {
    renderCell(candidate({}))
    const name = screen.getByTestId('candidate-name')
    const subtitle = screen.getByTestId('candidate-subtitle')
    expect(subtitle.textContent).toBe('G0014D060156024W')
    expect(name.parentElement).toBe(subtitle.parentElement)
    expect(name.className).toContain('truncate')
    expect(subtitle.className).toContain('truncate')
    // No flex row shares the name with the subtitle: they stack, each on its own line.
    expect(name.parentElement?.classList.contains('flex')).toBe(false)
    expect(name.tagName).toBe('DIV')
    expect(name.compareDocumentPosition(subtitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders no subtitle when there is nothing to tell the row apart', () => {
    renderCell(candidate({ childNativeId: '' }))
    expect(screen.queryByTestId('candidate-subtitle')).toBeNull()
  })

  it('draws no leading dash, with or without a chevron slot', () => {
    const { container } = render(
      <CandidateNameCell
        candidate={candidate({})}
        depth={0}
        expandable
        expanded={false}
        onToggleExpand={vi.fn()}
        adopted={false}
        deviceId={null}
        onNavigate={vi.fn()}
        typeLabel="Speaker"
      />,
    )
    expect(container.textContent).not.toMatch(/[—–-]/)
    renderCell(candidate({}))
    expect(screen.getAllByTestId('candidate-name')).toHaveLength(2)
  })

  it('names the container a child sits under on a secondary line', () => {
    renderCell(candidate({}), 'Hue Bridge')
    expect(screen.getByTestId('candidate-container').textContent).toBe('in Hue Bridge')
  })

  it('names no container for a top-level row', () => {
    renderCell(candidate({}))
    expect(screen.queryByTestId('candidate-container')).toBeNull()
  })

  it('marks an adopted row with the library badge and a link to its device', () => {
    render(
      <MemoryRouter>
        <CandidateNameCell
          candidate={candidate({ alreadyAdopted: true, adoptedDeviceId: 42 })}
          depth={0}
          expandable={false}
          expanded={false}
          onToggleExpand={vi.fn()}
          adopted
          deviceId={42}
          onNavigate={vi.fn()}
          typeLabel="Speaker"
        />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('adopted-mark').textContent).toContain('Adopted')
    expect(screen.getByRole('link').getAttribute('href')).toBe('/devices/42')
  })
})
