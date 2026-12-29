/**
 * AI — Profiles / Runtimes / Usage / Test under SectionedPage (OSD template).
 *
 * Sidebar chrome from `navChromeForPath`; section bodies are embedded, so the
 * page header carries what belongs to the ACTIVE section: its one-sentence
 * subtitle, and "Add model" on Profiles (`ai-models/ModelsSection`, whose dialogs are
 * `?instance=` / `?instance-new=`).
 *
 * The whole page is the `llm` capability's surface, so it asks the registry
 * first (D315): not-yet-known renders a placeholder, never "not installed".
 */
import { EmptyState, ErrorBox, Skeleton, useCapabilityPresence } from '@dominevo/ui-library'
import { Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { AdminPage } from '../../components/AdminPage'
import { AdminSectionedPage } from '../../components/AdminSectionedPage'

import { navChromeForPath } from '../../lib/nav-items'
import { AiProvidersSection } from './AiProviders'
import { OwnAccountsCard } from './OwnAccountsCard'
import { AiRuntimesPage } from './AiRuntimes'
import { AiUsagePage } from './AiUsage'
import { MODEL_PARAMS, ModelsSection } from './ai-models/ModelsSection'
import { ModelTests } from './ai-models/ModelTests'
import { TEST_MODEL_PARAM } from './ai-models/test-start'

const LLM_CAPABILITY = 'llm'
const SECTION_IDS = ['providers', 'profiles', 'runtimes', 'usage', 'test'] as const
type AiSectionId = (typeof SECTION_IDS)[number]
const TEST_PARAMS = [TEST_MODEL_PARAM] as const

function isSectionId(value: string | null): value is AiSectionId {
  return SECTION_IDS.some((id) => id === value)
}

export function AiProfilesPage() {
  const { t } = useTranslation()
  const presence = useCapabilityPresence(LLM_CAPABILITY)
  const [searchParams] = useSearchParams()
  const chrome = navChromeForPath('/system/ai', { t, isAdmin: true }) ?? {
    icon: Sparkles,
    title: t('system.ai', 'AI'),
  }

  if (presence !== 'present') {
    return (
      <AdminPage icon={chrome.icon} title={chrome.title}>
        <AiPresenceState presence={presence} />
      </AdminPage>
    )
  }

  const rawTab = searchParams.get('tab')
  const active: AiSectionId = isSectionId(rawTab) ? rawTab : 'providers'

  const subtitles: Readonly<Record<AiSectionId, string>> = {
    profiles: t('ai.profilesSubtitle', 'The models people can use, and for what.'),
    providers: t('ai.providersSubtitle', 'The accounts and the machines your models run on.'),
    runtimes: t(
      'ai.runtimesSubtitle',
      'Nodes advertising the ai-engine-runtime capability: what each has loaded, what it is downloading, and how much model data sits on its disk.',
    ),
    usage: t(
      'ai.usageSubtitle',
      'What each feature asked, per day and model: totals only, never the text. Errors are counted, so a model that always fails shows here first.',
    ),
    test: t('ai.testSubtitle', 'Test what a model can do, then turn on the functions that passed.'),
  }

  return (
    <AdminSectionedPage
      icon={chrome.icon}
      title={chrome.title}
      subtitle={subtitles[active]}
      defaultSection="providers"
      sectionsLabel={`${chrome.title} sections`}
      sections={[
        {
          id: 'providers',
          label: t('ai.tabProviders', 'Providers'),
          content: (
            <div className="space-y-4">
              <AiProvidersSection />
              <OwnAccountsCard />
            </div>
          ),
        },
        {
          id: 'profiles',
          label: t('ai.tabProfiles', 'Profiles'),
          content: <ModelsSection />,
          ownedParams: MODEL_PARAMS,
        },
        {
          id: 'runtimes',
          label: t('ai.tabRuntimes', 'Runtimes'),
          content: <AiRuntimesPage />,
        },
        {
          id: 'usage',
          label: t('ai.tabUsage', 'Usage'),
          content: <AiUsagePage />,
        },
        {
          id: 'test',
          label: t('ai.tabTest', 'Test'),
          content: <ModelTests />,
          ownedParams: TEST_PARAMS,
        },
      ]}
    />
  )
}

interface AiPresenceStateProps {
  readonly presence: 'pending' | 'absent' | 'unknown'
}

/** The three answers that are not "present" — each says something different. */
function AiPresenceState({ presence }: AiPresenceStateProps) {
  const { t } = useTranslation()
  if (presence === 'pending') {
    return (
      <div className="space-y-3" data-testid="ai-presence-pending">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }
  if (presence === 'unknown') {
    return (
      <ErrorBox
        title={t('ai.presenceUnknownTitle', 'Could not check whether AI is installed')}
        message={t(
          'ai.presenceUnknown',
          'The hub did not answer the capability check. Reload the page to try again.',
        )}
      />
    )
  }
  return (
    <EmptyState
      icon={Sparkles}
      title={t('ai.absentTitle', 'AI is not installed')}
      description={t(
        'ai.absentDescription',
        'Install the AI addon from System → Addons to add models.',
      )}
    />
  )
}

export default AiProfilesPage
