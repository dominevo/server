/**
 * "Disabled on <date>: its last device (#id) was deleted."
 *
 * On a rule / timelapse / digest the hub's deleted-device prune switched off (`nc-prunes.ts` has the why).
 * The picker already shows the kept id as "Device #id — removed"; this line says why the rule is off, so the
 * kept id reads as intentional rather than as a broken rule.
 *
 * Renders NOTHING while pending, on a refused or failed read, for a non-admin, and when there is no such
 * prune: a bonus sentence, never a claim of absence.
 */
import React from 'react'
import { Text, View } from 'react-native'
import { useCapClient, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import { callNcAction, useNcRead } from '../nc-api.js'
import { NcListPrunesResultSchema, pruneBannerFor, type NcPruneRuleKind } from '../nc-prunes.js'
import { RADIUS, SPACING } from '../nc-tokens.js'
import { useNcT } from '../use-nc-t.js'
import { useAdminVerdict } from './editor-data.js'

export interface PruneBannerProps {
  readonly kind: NcPruneRuleKind
  readonly ruleId: string
  /** The SAVED rule's switch: the banner is about the rule, not the draft. */
  readonly enabled: boolean
  /** The SAVED rule's `updatedAt`: a rule touched since the prune gets none. */
  readonly updatedAt: number
}

export function PruneBanner({
  kind,
  ruleId,
  enabled,
  updatedAt,
}: PruneBannerProps): React.JSX.Element | null {
  const t = useNcT()
  const { colors } = useKitTheme()
  const language = useKitLanguage().resolved
  const client = useCapClient()
  const verdict = useAdminVerdict()
  // The action is admin-only and only a switched-off rule has a reason to show.
  const ask = verdict === 'admin' && !enabled
  const prunes = useNcRead(ask ? 'prunes' : null, () =>
    callNcAction(client, 'nc.listPrunes', {}, NcListPrunesResultSchema),
  )
  const prune =
    prunes.data === undefined
      ? null
      : pruneBannerFor(prunes.data.prunes, kind, ruleId, enabled, updatedAt)
  if (prune === null) return null
  const date = new Date(prune.at).toLocaleDateString(language)
  return (
    <View
      testID="nc-prune-banner"
      style={{
        backgroundColor: colors.warningFill,
        borderColor: colors.warning,
        borderWidth: 1,
        borderRadius: RADIUS.md,
        paddingHorizontal: SPACING.lg,
        paddingVertical: SPACING.md,
      }}
    >
      <Text style={{ color: colors.warningOn, fontSize: 13, lineHeight: 18 }}>
        {t(prune.subjectKind === 'device' ? 'v2.nc.prune.device' : 'v2.nc.prune.target', {
          date,
          id: prune.subject,
        })}
      </Text>
    </View>
  )
}
