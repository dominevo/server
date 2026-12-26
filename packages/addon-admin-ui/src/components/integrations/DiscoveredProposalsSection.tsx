/**
 * The persisted proposals of passive discovery (D994), shown inside the scan
 * modal — the same source as the scan itself.
 *
 * `useDiscoveryProposals` backs the pill on the page's Scan button: `count` is
 * `null` until the query has ANSWERED (an unanswered query is not "0"), and `0`
 * means no pill; a proposal that cannot be added is not counted.
 * `DiscoveredProposalsSection` lists the proposals
 * (`deviceManager.listDiscoveryProposals` already hides what was dismissed,
 * adopted or set up as an integration), says why one cannot be added instead of
 * offering Adopt, keeps the dismissed ones under a closed card, and renders
 * nothing for an empty answer.
 *
 * Adopt reuses the scan modal's flows: a `setupIntegration` proposal opens the
 * integration form, any other goes through `deviceManager.adoptDevice`. The hub decides which
 * integration the device goes under (D1256): the section says which one it was, and a refusal shows
 * its reason on the row.
 */

import {
  Badge,
  Button,
  ErrorBox,
  errorMessageOf,
  TEXT_SECTION_LABEL,
  useDeviceManagerAdoptDevice,
  useDeviceManagerDismissDiscoveryProposal,
  useDeviceManagerListDiscoveryProposals,
} from '@dominevo/ui-library'
import type { OfferedProposal } from '@dominevo/types'
import { Check, Loader2 } from 'lucide-react'
import { type ReactElement, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AddedDeviceLine, type AddedDevice } from './AddedDeviceLine'
import { DismissedProposals, dismissedOf } from './DismissedProposals'
import { integrationSetupSeed, type IntegrationFormSeed } from './integration-setup-seed'
import { offerBlockOf } from './offer-block'
import { OfferBlockNote } from './OfferBlockNote'

/** The list re-reads on this clock; the listener and the sweep fill it in the background. */
const PROPOSALS_REFRESH_MS = 60_000

type Proposal = OfferedProposal

interface DiscoveryProposalsState {
  /** Background-discovered proposals that can be added, or `null` while the query has not answered. */
  readonly count: number | null
  /** Re-read the list (the section and the pill share one cache entry). */
  readonly refresh: () => void
}

export function useDiscoveryProposals(): DiscoveryProposalsState {
  const query = useDeviceManagerListDiscoveryProposals(
    {},
    { refetchInterval: PROPOSALS_REFRESH_MS },
  )
  const { refetch } = query
  const refresh = useCallback(() => void refetch(), [refetch])
  const count =
    query.data === undefined
      ? null
      : query.data.proposals.filter((p) => offerBlockOf(p) === null).length
  return { count, refresh }
}

/** The count pill on the Scan button; nothing for an unanswered query or zero. */
export function DiscoveryProposalPill({
  count,
}: {
  readonly count: number | null
}): ReactElement | null {
  if (count === null || count === 0) return null
  return (
    <Badge variant="info" style="fill" size="sm" data-testid="discovery-pill">
      {count}
    </Badge>
  )
}

interface DiscoveredProposalsSectionProps {
  readonly onSetupIntegration: (seed: IntegrationFormSeed) => void
}

export function DiscoveredProposalsSection({
  onSetupIntegration,
}: DiscoveredProposalsSectionProps): ReactElement | null {
  const { t } = useTranslation()
  const query = useDeviceManagerListDiscoveryProposals(
    {},
    { refetchInterval: PROPOSALS_REFRESH_MS },
  )
  const dismissedQuery = useDeviceManagerListDiscoveryProposals(
    { dismissed: true },
    { refetchInterval: PROPOSALS_REFRESH_MS },
  )
  const adopt = useDeviceManagerAdoptDevice()
  const dismiss = useDeviceManagerDismissDiscoveryProposal()
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(new Map())
  const [added, setAdded] = useState<readonly AddedDevice[]>([])
  const { refetch: refetchOpen } = query
  const { refetch: refetchDismissed } = dismissedQuery
  const refetch = useCallback(() => {
    void refetchOpen()
    void refetchDismissed()
  }, [refetchOpen, refetchDismissed])

  const withBusy = useCallback(
    async (id: string, run: () => Promise<unknown>) => {
      setBusy((prev) => new Set(prev).add(id))
      setFailures((prev) => new Map([...prev].filter(([key]) => key !== id)))
      try {
        await run()
        refetch()
      } catch (error) {
        // The row stays in the list, still actionable, with the hub's reason under it.
        setFailures((prev) =>
          new Map(prev).set(
            id,
            errorMessageOf(
              error,
              t('integrations.discoveryProposals.unknownError', 'Unknown error'),
            ),
          ),
        )
      } finally {
        setBusy((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      }
    },
    [refetch, t],
  )

  const onAdopt = useCallback(
    async (proposal: Proposal) => {
      const seed = integrationSetupSeed(proposal.addonId, proposal.candidate)
      if (seed !== null) {
        onSetupIntegration(seed)
        return
      }
      await withBusy(proposal.id, async () => {
        const device = await adopt.mutateAsync({
          addonId: proposal.addonId,
          candidate: proposal.candidate,
        })
        setAdded((prev) => [
          ...prev,
          // `?? null`: a hub older than this page does not name the integration.
          { id: device.id, name: device.name, integration: device.integration ?? null },
        ])
      })
    },
    [adopt, onSetupIntegration, withBusy],
  )

  const onDismiss = useCallback(
    (proposal: Proposal) => withBusy(proposal.id, () => dismiss.mutateAsync({ id: proposal.id })),
    [dismiss, withBusy],
  )

  const proposals = query.data?.proposals ?? []
  const dismissed = (
    <DismissedProposals
      proposals={dismissedOf(dismissedQuery.data?.proposals)}
      onRestored={refetch}
    />
  )
  if (proposals.length === 0 && added.length === 0) return dismissed

  return (
    <section className="space-y-2" data-testid="discovery-proposals">
      <h3 className="flex items-center gap-2">
        <span className={TEXT_SECTION_LABEL}>
          {t('integrations.discoveryProposals.title', 'Found in the background')}
        </span>
        <span className="text-caption text-foreground-subtle">({proposals.length})</span>
      </h3>
      {added.map((device) => (
        <AddedDeviceLine key={device.id} device={device} />
      ))}
      <div className="space-y-1.5">
        {proposals.map((proposal) => {
          const block = offerBlockOf(proposal)
          return (
            <div
              key={proposal.id}
              data-testid="discovery-proposal"
              className="space-y-2 rounded-lg border border-border bg-surface px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {proposal.candidate.suggestedName}
                  </p>
                  <p className="truncate text-xs text-foreground-muted">{proposal.addonId}</p>
                  {block !== null && <OfferBlockNote block={block} />}
                </div>
                {busy.has(proposal.id) ? (
                  <Loader2 className="h-4 w-4 animate-spin text-foreground-muted" aria-hidden />
                ) : (
                  <>
                    <Button variant="secondary" size="sm" onClick={() => void onDismiss(proposal)}>
                      {t('integrations.discoveryProposals.dismiss', 'Dismiss')}
                    </Button>
                    {block === null && (
                      <Button size="sm" onClick={() => void onAdopt(proposal)}>
                        <Check className="h-3.5 w-3.5" aria-hidden />
                        {t('integrations.discoveryProposals.adopt', 'Adopt')}
                      </Button>
                    )}
                  </>
                )}
              </div>
              {failures.has(proposal.id) && <ErrorBox message={failures.get(proposal.id)} />}
            </div>
          )
        })}
      </div>
      {dismissed}
    </section>
  )
}
