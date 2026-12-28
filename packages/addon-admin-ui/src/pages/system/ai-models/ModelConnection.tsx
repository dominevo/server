/**
 * Where a model runs, whether it is set up, and whether it answers now. The check is one real
 * question to the model, and what its service says is shown as it said it.
 */
import { Button, useClusterNodes, useSystem } from '@dominevo/ui-library'
import { Loader2, PlugZap } from 'lucide-react'
import { useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RestartButton } from '../../../components/integration-hub/addon-controls'
import {
  TestVerdictBanner,
  toTestVerdict,
} from '../../../components/integrations/connection-test-verdict'
import type { TestVerdict } from '../../../components/integrations/connection-test-verdict'
import type { AiModel } from './model-facts'
import { ROW, ROWS, TAP } from './model-parts'
import type { Translate } from './model-parts'
import { useOnlineQuestion } from './use-online-question'

/** The machine that runs it, when one of the cluster does; `null` = a server, or not read. */
function nodeIdOf({ provider }: AiModel): string | null {
  const node = provider?.providerConfig['nodeId']
  return typeof node === 'string' && node !== '' ? node : null
}

function stateLine(model: AiModel, t: Translate): string {
  if (model.row.notRunning !== undefined) {
    return t('aiModels.addonDown', 'What serves it is not running')
  }
  if (model.row.configured) return t('aiModels.configured', 'Set up')
  return model.modelId === ''
    ? t('aiModels.missingModel', 'Missing: which model to use. Choose it in Settings.')
    : t('aiModels.missingProvider', 'Missing: a complete provider. Check it in Providers.')
}

interface FactProps {
  readonly label: string
  readonly value: string
  readonly wrong?: boolean
  readonly children?: ReactNode
}

function Fact({ label, value, wrong = false, children }: FactProps): ReactElement {
  return (
    <div className={`${ROW} gap-3 px-3`}>
      <span className="min-w-0 flex-1 py-1 text-sm">
        {label}
        <span
          className={`block break-words text-xs ${wrong ? 'text-warning' : 'text-foreground-muted'}`}
        >
          {value}
        </span>
      </span>
      {children}
    </div>
  )
}

export function ModelConnection({ model }: { readonly model: AiModel }): ReactElement {
  const { t } = useTranslation()
  const system = useSystem()
  const { nodes } = useClusterNodes()
  const question = useOnlineQuestion()
  const [checking, setChecking] = useState(false)
  const [verdict, setVerdict] = useState<TestVerdict | null>(null)
  const nodeId = nodeIdOf(model)
  const runsOn =
    nodeId === null
      ? (model.verdict?.destination?.address ?? t('aiModels.whereUnknown', 'Not known'))
      : (nodes.find(({ id }) => id === nodeId)?.name ?? nodeId)

  const check = async (): Promise<void> => {
    // It is a real question to the model: asked first unless the hub said that it runs at home.
    if (model.online !== false && !(await question(model))) return
    setChecking(true)
    setVerdict(null)
    try {
      const result = await system.trpcClient.integrationInstances.testInstance.mutate({
        addonId: model.row.addonId,
        id: model.row.id,
        values: {},
      })
      setVerdict(toTestVerdict(result))
    } catch (err) {
      // The call itself failed: that says nothing of the model.
      setVerdict({
        status: 'inconclusive',
        error: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className={ROWS}>
        <Fact label={t('aiModels.runsOn', 'Runs on')} value={runsOn}>
          {model.online === false && (
            <RestartButton
              className={TAP}
              addonId={model.row.addonId}
              displayName={model.row.providerName}
              description={t(
                'providerInstances.restartConfirm',
                'Restarts the addon on the hub. If it shares a runner group, every addon in that group restarts with it.',
              )}
            />
          )}
        </Fact>
        <Fact
          label={t('aiModels.state', 'State')}
          value={stateLine(model, t)}
          wrong={!model.row.configured || model.row.notRunning !== undefined}
        >
          <Button
            size="sm"
            variant="ghost"
            className={TAP}
            aria-label={t('aiModels.check', 'Check connection')}
            disabled={checking}
            onClick={() => void check()}
          >
            {checking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <PlugZap className="h-3.5 w-3.5" />
            )}
            {t('aiModels.checkShort', 'Check')}
          </Button>
        </Fact>
      </div>
      {verdict !== null && <TestVerdictBanner verdict={verdict} />}
    </div>
  )
}
