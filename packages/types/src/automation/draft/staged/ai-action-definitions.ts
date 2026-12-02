/**
 * The two draft actions phase 1 offers (#375, #747). Each owner addon builds
 * its own over the ports it can reach; the descriptors are fixed here so the
 * two providers agree on ids.
 */
import { runAutomationDraft } from './automation-stages.js'
import type { AiActionDefinition } from './ai-actions-provider.js'
import { type DraftSiteReader, readDraftSite } from './draft-site-reader.js'
import { type NcTargetChoice, runNcRuleDraft } from './nc-rule-stages.js'

export const AUTOMATION_DRAFT_ACTION_ID = 'automation.draft'
export const NC_RULE_DRAFT_ACTION_ID = 'notification-rule.draft'
/** The `llm.generate` consumer names; a profile's per-consumer tuning keys on them. */
export const AUTOMATION_DRAFT_CONSUMER = 'bys-draft'
export const NC_RULE_DRAFT_CONSUMER = 'rule-draft'

export function automationDraftAction(
  addonId: string,
  reader: DraftSiteReader,
): AiActionDefinition {
  return {
    descriptor: {
      id: AUTOMATION_DRAFT_ACTION_ID,
      addonId,
      name: 'Draft an automation',
      description: 'Describe what should happen and get an automation to review and save.',
      appliesTo: ['/automations'],
      requires: { llm: 'text' },
      inputKind: 'description',
      output: { entityKind: 'automation', editorRoute: '/automations' },
    },
    consumer: AUTOMATION_DRAFT_CONSUMER,
    run: async ({ description, generate }) => {
      const { site } = await readDraftSite(reader)
      return runAutomationDraft({ site, description, generate })
    },
  }
}

export function ncRuleDraftAction(
  addonId: string,
  reader: DraftSiteReader,
  targets: () => Promise<readonly NcTargetChoice[]>,
): AiActionDefinition {
  return {
    descriptor: {
      id: NC_RULE_DRAFT_ACTION_ID,
      addonId,
      name: 'Draft a notification rule',
      description: 'Describe what to be told about and get a notification rule to review and save.',
      appliesTo: ['/notifications'],
      requires: { llm: 'text' },
      inputKind: 'description',
      output: { entityKind: 'notification-rule', editorRoute: '/notifications' },
    },
    consumer: NC_RULE_DRAFT_CONSUMER,
    run: async ({ description, generate }) => {
      const [{ site, zoneIds }, choices] = await Promise.all([readDraftSite(reader), targets()])
      return runNcRuleDraft({ input: { site, targets: choices, zoneIds }, description, generate })
    },
  }
}
