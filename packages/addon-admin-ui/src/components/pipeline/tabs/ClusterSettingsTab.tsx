/**
 * Cluster → Settings — the cluster-wide pipeline settings, one titled card per
 * subject (`cluster-settings-sections.ts`): faces & recognition, semantic
 * search, the enrichment crop, full-resolution crops, streaming, recording,
 * runner defaults and failover. Full width, like the other cluster tabs.
 *
 * The orchestrator's `cluster` section (the role pickers) renders in Roles &
 * nodes; its `load` section (session placement, min fps, node stress handling,
 * low-fps window) is the "Load balancer" card here and nowhere else. Every card
 * writes the owning addon's own store; nothing here keeps a copy.
 */
import { Cpu, Crop, Film, Layers, Radio, Scale, Scan, ShieldAlert, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { SECTION_BODY, SectionCard, TEXT_HINT } from '@dominevo/ui-library'
import { NodeAddonsSettingsPanel } from '../../settings/NodeAddonsSettingsPanel'
import {
  CLUSTER_SETTINGS_SECTIONS,
  type ClusterSettingsSection,
  LOAD_SETTINGS_SECTION_ID,
} from './cluster-settings-sections'
import { useTranslation } from 'react-i18next'

interface ClusterSettingsTabProps {
  readonly refreshToken: number
}

const SECTION_ICONS: Readonly<Record<string, LucideIcon>> = {
  faces: Scan,
  'semantic-search': Sparkles,
  'detail-crop': Crop,
  'native-lease': Layers,
  streaming: Radio,
  recorder: Film,
  'runner-defaults': Cpu,
  'load-balancer': Scale,
  failover: ShieldAlert,
}

/**
 * Orchestrator sections a panel never draws unless it asks for them by id: the
 * role pickers live in Roles & nodes, and the four load-balancer knobs are
 * drawn once, in their own card.
 */
const ELSEWHERE_SECTION_IDS: readonly string[] = ['cluster', LOAD_SETTINGS_SECTION_ID]

function SettingsCard({ section }: { readonly section: ClusterSettingsSection }) {
  const { t } = useTranslation()
  return (
    <div data-settings-section={section.id} className="rounded-lg">
      <SectionCard
        headingId={`cluster-settings-${section.id}`}
        title={section.title}
        {...(SECTION_ICONS[section.id] !== undefined ? { icon: SECTION_ICONS[section.id] } : {})}
      >
        <div className={`${SECTION_BODY} space-y-3`}>
          <p className={TEXT_HINT}>{section.hint}</p>
          {section.panels.map((panel) => (
            <NodeAddonsSettingsPanel
              key={`${panel.addonId}:${panel.capability ?? ''}:${(panel.sectionIds ?? panel.fieldKeys ?? []).join(',')}`}
              nodeId="hub"
              addonIds={[panel.addonId]}
              level="global"
              hideSectionChrome
              omitSectionIds={ELSEWHERE_SECTION_IDS.filter(
                (id) => !(panel.sectionIds ?? []).includes(id),
              )}
              emptyMessage={t(
                'pipeline.clusterSettingsTab.notAvailableTheAddonThat',
                'Not available — the addon that owns these settings did not answer.',
              )}
              {...(panel.capability !== undefined ? { capability: panel.capability } : {})}
              {...(panel.sectionIds !== undefined ? { sectionIds: panel.sectionIds } : {})}
              {...(panel.fieldKeys !== undefined ? { fieldKeys: panel.fieldKeys } : {})}
              {...(panel.omitFieldKeys !== undefined ? { omitFieldKeys: panel.omitFieldKeys } : {})}
              {...(panel.fieldScope !== undefined ? { fieldScope: panel.fieldScope } : {})}
            />
          ))}
        </div>
      </SectionCard>
    </div>
  )
}

// `?section=<card id>` lands on a card through the shell's `SettingsDeepLink`
// (`useScrollToSetting`); every card carries `data-settings-section`.
export function ClusterSettingsTab({ refreshToken: _refreshToken }: ClusterSettingsTabProps) {
  return (
    <div className="space-y-3 sm:space-y-4">
      {CLUSTER_SETTINGS_SECTIONS.map((section) => (
        <SettingsCard key={section.id} section={section} />
      ))}
    </div>
  )
}
