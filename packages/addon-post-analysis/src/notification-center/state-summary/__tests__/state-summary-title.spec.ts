/**
 * planning#1256 — the TITLE of a scheduled state summary. A rule whose name
 * carries placeholders ("Sostituire {{item}}") and that authors no title is
 * titled by that name, rendered with the summary's variables; an instant
 * send and a plain name keep their own words.
 */
import { describe, expect, it } from 'vitest'
import { buildTemplateVars, renderRowTitle } from '../../dispatcher.js'
import type { NcOutboxEntry } from '../../outbox.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { NC_STATE_SUMMARY_BODY_KEY, NC_STATE_SUMMARY_TITLE_KEY } from '../state-summary-delivery.js'

const NOW = Date.UTC(2026, 11, 17, 13, 0)
const texts = new NcTextCatalog({ language: 'it' })

function entry(input: {
  readonly ruleName: string
  readonly title?: string
  readonly summary: boolean
  readonly groupWindow?: boolean
}): NcOutboxEntry {
  return {
    id: 'r:x:t',
    ruleId: 'r',
    targetId: 't',
    deviceId: 0,
    recordKind: 'system-event',
    recordId: 'state-summary:r:1',
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: NOW,
    updatedAt: NOW,
    payload: {
      ruleName: input.ruleName,
      delivery: 'immediate',
      priority: 3,
      media: 'none',
      ...(input.title !== undefined ? { template: { title: input.title } } : {}),
      subject: {
        deviceId: 0,
        className: 'event',
        zones: [],
        timestamp: NOW,
        systemEvent: {
          kind: 'device-consumable-low',
          subject: 'state-summary:r',
          titleKey: input.summary
            ? NC_STATE_SUMMARY_TITLE_KEY
            : 'system.device-consumable-low.title',
          bodyKey: NC_STATE_SUMMARY_BODY_KEY,
          textParams: {
            summaryText: 'Fontanella:\n• acqua quasi vuota',
            summaryCount: '1',
            summarySection: 'Consumabili',
            item: 'Acqua, Pappa',
          },
          textCount: 1,
          data: input.summary
            ? {
                stateSummary: true,
                ...(input.groupWindow === true ? { groupWindow: true } : {}),
              }
            : {},
        },
      },
    },
  }
}

function title(e: NcOutboxEntry): string {
  return renderRowTitle(texts, e, buildTemplateVars(texts, e, 'x', [], 'UTC'))
}

describe('the title of a scheduled summary (planning#1256)', () => {
  it('is the rule name rendered with {{item}} when the rule authors no title', () => {
    expect(title(entry({ ruleName: 'Sostituire {{item}}', summary: true }))).toBe(
      'Sostituire Acqua, Pappa',
    )
  })

  it('keeps an authored title over the name', () => {
    expect(
      title(
        entry({
          ruleName: 'Sostituire {{item}}',
          title: 'Da {{item}}',
          summary: true,
        }),
      ),
    ).toBe('Da Acqua, Pappa')
  })

  it('keeps the catalog title when the name carries no placeholder', () => {
    expect(title(entry({ ruleName: 'Consumabili', summary: true }))).toBe('Consumabili: 1')
  })

  it('leaves a grouped burst on its catalog title (it has no {{item}})', () => {
    expect(
      title(
        entry({
          ruleName: 'Sostituire {{item}}',
          summary: true,
          groupWindow: true,
        }),
      ),
    ).toBe('Consumabili: 1')
  })

  it('leaves an instant send alone', () => {
    expect(title(entry({ ruleName: 'Sostituire {{item}}', summary: false }))).not.toContain('{{')
    expect(title(entry({ ruleName: 'Sostituire {{item}}', summary: false }))).not.toBe(
      'Sostituire Acqua, Pappa',
    )
  })
})
