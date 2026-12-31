import type { DiscardBarProposal } from '@dominevo/types'
import type { TFunction } from 'i18next'
import { formatBar } from './format'

export interface ProposalWords {
  readonly headline: string | null
  readonly headlineClass: string
  readonly detail: string
}

const KEEP_DETAIL = {
  'gate-off': 'pipeline.discarded.proposal.gateOffDetail',
  'bar-at-floor': 'pipeline.discarded.proposal.barAtFloor',
  'too-few-real': 'pipeline.discarded.proposal.tooFewReal',
  'too-many-wrong': 'pipeline.discarded.proposal.tooManyWrong',
} as const

/** Every proposal kind and every reason to keep the bar has its own words. */
export function proposalWords(t: TFunction, proposal: DiscardBarProposal): ProposalWords {
  switch (proposal.kind) {
    case 'lower':
      return {
        headline: formatBar(proposal.bar),
        headlineClass: 'font-semibold text-warning',
        detail: `${t('pipeline.discarded.proposal.recovers', {
          recovered: proposal.realRecovered,
          total: proposal.realTotal,
        })}, ${t('pipeline.discarded.proposal.letsIn', { count: proposal.wrongAdmitted })}`,
      }
    case 'needs-labels':
      return {
        headline: null,
        headlineClass: '',
        detail: t('pipeline.discarded.proposal.needsLabels', { count: proposal.missing }),
      }
    case 'keep':
      return {
        headline:
          proposal.reason === 'gate-off'
            ? t('pipeline.discarded.proposal.gateOff')
            : t('pipeline.discarded.proposal.keep'),
        headlineClass: proposal.reason === 'gate-off' ? 'text-foreground-muted' : 'text-success',
        detail: t(KEEP_DETAIL[proposal.reason]),
      }
    case 'cannot-measure':
      return {
        headline: t('pipeline.discarded.proposal.cannotMeasure'),
        headlineClass: 'text-foreground-muted',
        detail: t('pipeline.discarded.proposal.cannotMeasureDetail'),
      }
  }
}
