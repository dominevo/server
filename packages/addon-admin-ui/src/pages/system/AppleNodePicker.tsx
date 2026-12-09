/**
 * WHERE an `apple-foundation` profile runs — the only thing that kind has to
 * configure.
 *
 * Every node running the ai addon is listed with its Apple Foundation Models
 * state, and only one that REPORTED `available` can be picked. The others are
 * shown, disabled, with the reason to act on ("Apple Intelligence off", "model
 * downloading") — and a node that did not answer says `unknown`, never "not
 * available" (D315). A node already saved on the profile stays selected even
 * when it is not available right now, so reopening a profile never silently
 * rewrites where it runs.
 */
import type { LlmRuntimeNode } from '@dominevo/types'
import { Badge, useSystem, ViewSwitch } from '@dominevo/ui-library'
import { useQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { describeAppleNode, RUNTIME_NODES_KEY } from './ai-page.helpers'

interface AppleNodePickerProps {
  readonly value: string | null
  readonly onChange: (nodeId: string) => void
}

export function AppleNodePicker({ value, onChange }: AppleNodePickerProps) {
  const { t } = useTranslation()
  const system = useSystem()
  const nodesQuery = useQuery({
    queryKey: RUNTIME_NODES_KEY,
    queryFn: (): Promise<readonly LlmRuntimeNode[]> =>
      system.trpcClient.llm.listRuntimeNodes.query({}),
  })

  return (
    <div>
      <div className="mb-1 text-caption font-medium text-foreground">
        {t('ai.appleNode', 'Mac that runs it')}
      </div>
      {nodesQuery.isPending && (
        <div className="flex items-center gap-1.5 text-caption text-foreground-subtle">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('ai.appleAsking', 'Asking the nodes…')}
        </div>
      )}
      {nodesQuery.isError && (
        <p className="text-caption text-danger">
          {nodesQuery.error instanceof Error
            ? nodesQuery.error.message
            : t('ai.runtimesFailed', 'Failed to read runtime nodes')}
        </p>
      )}
      {nodesQuery.isSuccess && nodesQuery.data.length === 0 && (
        <p className="text-caption text-foreground-subtle">
          {t('ai.noRuntimes', 'No node advertises the llm-runtime capability.')}
        </p>
      )}
      {nodesQuery.isSuccess && nodesQuery.data.length > 0 && (
        <ViewSwitch<string>
          appearance="cards"
          allowSingle
          ariaLabel={t('ai.appleNode', 'Node running Apple Foundation Models')}
          value={value ?? undefined}
          onChange={onChange}
          options={nodesQuery.data.map((node) => {
            const view = describeAppleNode(node)
            return {
              id: view.nodeId,
              label: view.nodeId,
              ...(view.detail !== null ? { description: view.detail } : {}),
              disabled: !view.selectable && view.nodeId !== value,
              trailing: <Badge variant={view.tone}>{t(view.labelKey, view.labelDefault)}</Badge>,
            }
          })}
        />
      )}
      <p className="mt-1.5 text-caption leading-relaxed text-foreground-subtle">
        {t(
          'ai.appleHint',
          'Text only for now — notification titles and summaries. Apple refuses prompts framed as surveillance; when it does, the next profile in the chain answers instead.',
        )}
      </p>
    </div>
  )
}
