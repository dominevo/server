/** The invented house of the previews: what the hub could have said, and never what it said. */
import {
  ClusterSummarySchema,
  DeviceAttentionSchema,
  RecordingSummarySchema,
  SystemSummarySchema,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { attentionSections } from '../../model/attention'
import { SYSTEM_VIEWS, systemBoard, systemSourceOf } from '../../model/system'
import { demoAttention, demoSystem } from '../demo'

const say = (key: string): string => key
const NOW = 1_700_000_000_000

describe('the invented house of a preview', () => {
  it('is an answer the hub could have given, with rows in every family', () => {
    const answer = DeviceAttentionSchema.parse(demoAttention(say, NOW))
    const sections = attentionSections({ status: 'ok', answer }, 'all', {
      say,
      now: NOW,
      clock: () => '',
      sent: new Set(),
    })
    expect(sections.map(({ rows }) => rows.length > 0)).toEqual([true, true, true])
    // Nothing of it can be marked as replaced: there is no device behind a row.
    expect(sections.flatMap(({ rows }) => rows).some((row) => row.replace !== null)).toBe(false)
  })

  it('has the three reads of an administrator, and each view draws something of its own', () => {
    const schemas = {
      system: SystemSummarySchema,
      cluster: ClusterSummarySchema,
      recordings: RecordingSummarySchema,
    }
    for (const view of SYSTEM_VIEWS) {
      const told = demoSystem(systemSourceOf(view), say, NOW)
      expect(schemas[told.source].parse(told.answer).status).toBe('ok')
      const board = systemBoard({ status: 'ok', told }, view, {
        say,
        now: NOW,
        clock: () => '',
        language: 'en',
      })
      expect(board.message).toBeNull()
      expect(board.count).not.toBe('–')
    }
  })
})
