/** @vitest-environment jsdom */

import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MeshFeatures, MeshPageSnapshot } from '@dominevo/types'
import { Z2M_BLOCK_SECTION, Z2M_SECTIONS, sectionsFor } from '../z2m-sections.js'

interface FakeSection {
  readonly id: string
  readonly label: string
  readonly icon: string
  readonly render: () => React.ReactElement
}

const state: { snapshot: MeshPageSnapshot | undefined } = { snapshot: undefined }
const host: { inset: (() => number) | undefined } = { inset: () => 80 }
const sectionsSeen: { initial?: string; ids: string[] } = { ids: [] }

vi.mock('react-native', () => {
  const el = (tag: string) => (props: { children?: React.ReactNode; testID?: string }) =>
    React.createElement(tag, { 'data-testid': props.testID }, props.children)
  return {
    View: el('div'),
    ScrollView: el('div'),
    Text: el('span'),
    StyleSheet: { create: <T,>(s: T): T => s, hairlineWidth: 1 },
  }
})
vi.mock('@dominevo/viewer-kit', () => ({
  get useKitBottomInset() {
    return host.inset
  },
  AppSections: (props: {
    sections: readonly FakeSection[]
    initial?: string
    settings?: unknown
  }) => {
    sectionsSeen.ids = props.sections.map((s) => s.id)
    if (props.initial !== undefined) sectionsSeen.initial = props.initial
    return React.createElement(
      'div',
      null,
      props.sections.map((s) =>
        React.createElement(
          'section',
          { key: s.id, 'data-section': s.id, 'data-label': s.label, 'data-icon': s.icon },
          s.render(),
        ),
      ),
    )
  },
  ScreenToolbar: (props: { title?: string }) =>
    React.createElement('header', { 'data-title': props.title }),
  EmptyState: () => null,
  Section: (props: { children?: React.ReactNode }) =>
    React.createElement('div', null, props.children),
  SelectRow: () => null,
  SkeletonBox: () => null,
  useKitTheme: () => ({ colors: { background: '#000' } }),
}))
const block = (name: string) => () => React.createElement('div', { 'data-block': name })
vi.mock('../NodeTable.js', () => ({ NodeTable: block('nodes') }))
vi.mock('../JoinSection.js', () => ({ JoinSection: block('join') }))
vi.mock('../KpiRow.js', () => ({ KpiRow: block('kpi') }))
vi.mock('../ScanSection.js', () => ({ ScanSection: block('scan') }))
vi.mock('../NodeSheet.js', () => ({ NodeSheet: block('sheet') }))
vi.mock('../use-mesh.js', () => ({
  errorText: String,
  useMeshSnapshot: () => ({
    snapshot: state.snapshot,
    error: null,
    clockOffsetMs: 0,
    reload: () => undefined,
  }),
}))
vi.mock('../use-z2m-t.js', () => ({ useZ2mT: () => (key: string) => key }))

const { NetworkApp } = await import('../NetworkApp.js')

function features(supportsJoin: boolean): MeshFeatures {
  return { supportsJoin } as MeshFeatures
}
function snapshot(supportsJoin: boolean): MeshPageSnapshot {
  return {
    topology: { nodes: [], links: [], readAt: null, network: null },
    features: features(supportsJoin),
    join: { open: false },
    scan: { running: false, result: null, error: null },
    serverNow: 0,
  } as unknown as MeshPageSnapshot
}

function mount() {
  return render(
    <NetworkApp
      api={{} as never}
      networkId="n1"
      networkName="Home"
      networks={[{ id: 'n1', name: 'Home' }] as never}
      onPick={() => undefined}
      onReloadNetworks={() => undefined}
    />,
  )
}
function blocksOf(container: HTMLElement, id: string): string[] {
  const section = container.querySelector(`[data-section="${id}"]`)
  return Array.from(section?.querySelectorAll('[data-block]') ?? []).map(
    (b) => b.getAttribute('data-block') ?? '',
  )
}

afterEach(() => {
  cleanup()
  host.inset = () => 80
})

describe('the Zigbee app on AppSections', () => {
  it('draws Devices, Pairing, Network in order, opening on Devices', () => {
    state.snapshot = snapshot(true)
    const { container } = mount()
    expect(sectionsSeen.ids).toEqual(['devices', 'pairing', 'network'])
    expect(sectionsSeen.initial).toBe('devices')
    expect(
      Array.from(container.querySelectorAll('[data-section]')).map((s) =>
        s.getAttribute('data-label'),
      ),
    ).toEqual(['z2m.sections.devices', 'z2m.sections.pairing', 'z2m.sections.network'])
  })

  it('puts each block of the former page under its section', () => {
    state.snapshot = snapshot(true)
    const { container } = mount()
    expect(blocksOf(container, 'devices')).toEqual(['nodes'])
    expect(blocksOf(container, 'pairing')).toEqual(['join'])
    expect(blocksOf(container, 'network')).toEqual(['kpi', 'scan'])
    expect(Z2M_BLOCK_SECTION).toEqual({
      nodes: 'devices',
      join: 'pairing',
      kpi: 'network',
      scan: 'network',
    })
  })

  it('offers no Pairing section on a network that cannot permit join', () => {
    state.snapshot = snapshot(false)
    mount()
    expect(sectionsSeen.ids).toEqual(['devices', 'network'])
    expect(sectionsFor(features(false)).map((s) => s.id)).toEqual(['devices', 'network'])
  })

  it('declares an icon for every section and at most four of them', () => {
    expect(Z2M_SECTIONS.length).toBeLessThanOrEqual(4)
    for (const section of Z2M_SECTIONS) expect(section.icon).not.toBe('')
  })

  it('ends the scrolling Pairing and Network pages with the shell bar inset (host API 8)', () => {
    state.snapshot = snapshot(true)
    const { container } = mount()
    for (const id of ['pairing', 'network']) {
      expect(
        container.querySelector(`[data-section="${id}"] [data-testid="bottom-inset-spacer"]`),
      ).not.toBeNull()
    }
  })

  it('adds no spacer on a host without useKitBottomInset (host API 7)', () => {
    host.inset = undefined
    state.snapshot = snapshot(true)
    const { container } = mount()
    expect(container.querySelector('[data-testid="bottom-inset-spacer"]')).toBeNull()
  })
})
