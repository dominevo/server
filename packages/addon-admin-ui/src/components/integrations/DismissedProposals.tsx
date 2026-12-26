/**
 * The found devices the operator dismissed, closed until asked for, each with a way back into the
 * list. Draws nothing when there is none.
 */

import type { DiscoveryProposal } from '@dominevo/types'
import {
  Button,
  CollapsibleCard,
  ErrorBox,
  errorMessageOf,
  useDeviceManagerRestoreDiscoveryProposal,
} from '@dominevo/ui-library'
import { Loader2, Undo2 } from 'lucide-react'
import { type ReactElement, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

interface DismissedProposalsProps {
  readonly proposals: readonly DiscoveryProposal[]
  /** One went back to the list: both lists are stale. */
  readonly onRestored: () => void
}

/**
 * The dismissed ones of an answer. A hub older than this page ignores the question and answers the
 * visible proposals; none of those is dismissed.
 */
export function dismissedOf(
  proposals: readonly DiscoveryProposal[] | undefined,
): readonly DiscoveryProposal[] {
  return (proposals ?? []).filter((p) => p.dismissed === true)
}

export function DismissedProposals(props: DismissedProposalsProps): ReactElement | null {
  return props.proposals.length === 0 ? null : <DismissedList {...props} />
}

function DismissedList({ proposals, onRestored }: DismissedProposalsProps): ReactElement {
  const { t } = useTranslation()
  const restore = useDeviceManagerRestoreDiscoveryProposal()
  const { mutateAsync } = restore
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const onRestore = useCallback(
    async (id: string) => {
      setBusy(id)
      setError(null)
      try {
        await mutateAsync({ id })
        onRestored()
      } catch (err) {
        setError(
          errorMessageOf(err, t('integrations.discoveryProposals.unknownError', 'Unknown error')),
        )
      } finally {
        setBusy(null)
      }
    },
    [mutateAsync, onRestored, t],
  )

  return (
    <CollapsibleCard
      expanded={expanded}
      onExpandedChange={setExpanded}
      header={
        <span className="text-xs font-medium text-foreground-muted">
          {t('integrations.discoveryProposals.dismissed', 'Dismissed ({{count}})', {
            count: proposals.length,
          })}
        </span>
      }
    >
      <div className="space-y-2" data-testid="dismissed-proposals">
        {proposals.map(({ id, addonId, candidate }) => (
          <div key={id} className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-foreground">
                {candidate.suggestedName}
              </p>
              <p className="truncate text-caption text-foreground-subtle">{addonId}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => void onRestore(id)}
            >
              {busy === id ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Undo2 className="h-3.5 w-3.5" aria-hidden />
              )}
              {t('integrations.discoveryProposals.restore', 'Restore')}
            </Button>
          </div>
        ))}
        {error !== null && <ErrorBox message={error} />}
      </div>
    </CollapsibleCard>
  )
}
