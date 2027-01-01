/**
 * MediaOnlineAllowance — above the results of the online search: the downloads left today, that the
 * operator's account was refused, and the way to the settings for who can change them.
 */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { MenuRow, useKitIsAdmin, useKitLanguage, useKitTheme } from '@dominevo/viewer-kit'
import {
  ANONYMOUS_DAILY_DOWNLOADS,
  describeSubtitleError,
  formatResetTime,
  type OnlineQuota,
} from '../media-online-subtitles.js'
import { SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useMediaT } from '../use-media-t.js'

export interface MediaOnlineAllowanceProps {
  readonly quota: OnlineQuota
  readonly onOpenSettings: () => void
}

export function MediaOnlineAllowance({
  quota,
  onOpenSettings,
}: MediaOnlineAllowanceProps): React.JSX.Element | null {
  const t = useMediaT()
  const locale = useKitLanguage().resolved
  const { colors } = useKitTheme()
  const isAdmin = useKitIsAdmin()
  if (!quota.configured) return null

  const left = (): string => {
    if (quota.remaining === null) return t('media.player.onlineQuotaUnknown')
    if (quota.remaining === 0) {
      return quota.resetAt === null
        ? t('media.player.onlineQuotaNone')
        : t('media.player.onlineQuotaNoneUntil', {
            time: formatResetTime(quota.resetAt, locale),
          })
    }
    return quota.account === 'set'
      ? t('media.player.onlineQuota', { remaining: quota.remaining })
      : t('media.player.onlineQuotaAnonymous', {
          remaining: quota.remaining,
          total: ANONYMOUS_DAILY_DOWNLOADS,
        })
  }

  const refused = quota.account === 'refused'
  const settingsLabel = ((): string | null => {
    if (!isAdmin) return null
    if (refused) {
      return describeSubtitleError('rejected', isAdmin).action === 'settings'
        ? t('media.player.onlineOpenSettings')
        : null
    }
    return quota.account === 'none' ? t('media.player.onlineSignInForMore') : null
  })()

  const line = [styles.line, { color: colors.foregroundMuted }]
  const notice = [styles.line, { color: colors.warning }]
  return (
    <View>
      {refused ? <Text style={notice}>{t('media.player.onlineRefused')}</Text> : null}
      <Text testID="media-online-quota" style={line}>
        {left()}
      </Text>
      {settingsLabel === null ? null : <MenuRow label={settingsLabel} onPress={onOpenSettings} />}
    </View>
  )
}

const styles = StyleSheet.create({
  line: {
    fontSize: TYPOGRAPHY.size.sm,
    paddingHorizontal: SPACING.xl,
    paddingVertical: SPACING.sm,
  },
})
