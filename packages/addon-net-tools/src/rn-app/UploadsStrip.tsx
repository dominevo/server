/**
 * UploadsStrip — the files being sent to this share, above the list: one row each with its progress, a
 * cancel while it waits or moves, and its own refusal with a retry when it failed. A name that is taken
 * asks instead: the file is replaced only when the person taps Replace. When the machine would not keep the
 * replaced file's owner or permissions, a copy beside it is offered. A file that arrived is not listed, the folder
 * under the strip shows it, unless somebody lost access to it.
 */
import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Icon, ProgressStrip, useKitTheme, type Progress } from '@dominevo/viewer-kit'
import { ActionButton, Block, CardRow, Muted, Primary } from './NetUi.js'
import {
  REPLACE_REFUSED,
  canCopy,
  canReplace,
  uploadCauseKey,
  uploadFraction,
  uploadName,
  uploadReasonKey,
  uploadsBusy,
  type UploadItem,
} from './net-uploads.js'
import { lostAccessKey } from './edit-words.js'
import { CONTROL, ICON, SPACING, controlHitSlop } from './net-tokens.js'
import type { Translate } from './i18n/index.js'
import { useNetT } from './use-net-t.js'

const BAR_WIDTH = 160
const BAR_HEIGHT = 4
/** Failures sending the same file again cannot change. */
const NO_RETRY: ReadonlySet<string> = new Set(['bad-name', REPLACE_REFUSED])

/** The words under a file's name. */
export function uploadLine(item: UploadItem, t: Translate): string {
  switch (item.state) {
    case 'queued':
      return t('net.upload.queued')
    case 'sending': {
      const fraction = uploadFraction(item)
      return fraction === null
        ? t('net.upload.sending')
        : t('net.upload.percent', { percent: Math.round(fraction * 100) })
    }
    case 'failed':
      if (item.cause !== null) return t(uploadCauseKey(item.cause))
      return canReplace(item) ? t('net.upload.existsAsk') : t(uploadReasonKey(item.reason ?? ''))
    case 'noted':
      return t('net.upload.arrived', { note: t(lostAccessKey(item.lostAccess ?? 'someone')) })
  }
}

function progressOf(item: UploadItem): Progress {
  const fraction = uploadFraction(item)
  return fraction === null ? { kind: 'unknown' } : { kind: 'known', fraction }
}

function IconPress({
  icon,
  label,
  onPress,
}: {
  readonly icon: string
  readonly label: string
  readonly onPress: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={controlHitSlop(CONTROL.sm)}
      style={styles.icon}
    >
      <Icon name={icon} size={ICON.md} color={colors.foregroundMuted} />
    </Pressable>
  )
}

export interface UploadsStripProps {
  readonly items: readonly UploadItem[]
  readonly onCancel: (id: string) => void
  readonly onRetry: (id: string) => void
  readonly onReplace: (id: string) => void
  readonly onCopy: (id: string) => void
  readonly onDismiss: (id: string) => void
  readonly onClear: () => void
}

export function UploadsStrip({
  items,
  onCancel,
  onRetry,
  onReplace,
  onCopy,
  onDismiss,
  onClear,
}: UploadsStripProps): React.JSX.Element | null {
  const t = useNetT()
  const { colors } = useKitTheme()
  if (items.length === 0) return null
  const busy = uploadsBusy(items)
  return (
    <View testID="net-uploads" style={styles.strip}>
      <Block title={t('net.upload.title', { count: items.length })}>
        {items.map((item, index) => (
          <CardRow key={item.id} first={index === 0}>
            <View style={styles.line}>
              <View style={styles.body}>
                <Primary text={uploadName(item)} />
                <Muted text={uploadLine(item, t)} />
                {item.state === 'sending' && typeof ProgressStrip === 'function' ? (
                  <View style={styles.bar}>
                    <ProgressStrip
                      progress={progressOf(item)}
                      width={BAR_WIDTH}
                      height={BAR_HEIGHT}
                      color={colors.primary}
                      trackColor={colors.border}
                    />
                  </View>
                ) : null}
              </View>
              {canReplace(item) ? (
                <ActionButton
                  label={t('net.upload.replace')}
                  tone="danger"
                  onPress={() => onReplace(item.id)}
                />
              ) : canCopy(item) ? (
                <ActionButton label={t('net.upload.asCopy')} onPress={() => onCopy(item.id)} />
              ) : item.state === 'failed' && !NO_RETRY.has(item.reason ?? '') ? (
                <IconPress
                  icon="refresh-cw"
                  label={t('net.transfer.retry')}
                  onPress={() => onRetry(item.id)}
                />
              ) : null}
              {item.state === 'queued' || item.state === 'sending' ? (
                <IconPress
                  icon="x"
                  label={t('net.transfer.cancel')}
                  onPress={() => onCancel(item.id)}
                />
              ) : (
                <IconPress
                  icon="x"
                  label={t('net.transfer.dismiss')}
                  onPress={() => onDismiss(item.id)}
                />
              )}
            </View>
          </CardRow>
        ))}
        {busy || items.length < 2 ? null : (
          <CardRow onPress={onClear} accessibilityLabel={t('net.upload.clear')}>
            <Muted text={t('net.upload.clear')} />
          </CardRow>
        )}
      </Block>
    </View>
  )
}

const styles = StyleSheet.create({
  strip: { paddingHorizontal: SPACING.md },
  bar: { width: BAR_WIDTH, height: BAR_HEIGHT },
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACING.md },
  body: { flex: 1, gap: SPACING.xs },
  icon: { width: CONTROL.sm, height: CONTROL.sm, alignItems: 'center', justifyContent: 'center' },
})
