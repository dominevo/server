/** A move as it runs: how far it is, the three steps, and Interrupt while it can be interrupted. */
import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { MediaMoveStatus } from '@dominevo/types'
import { Section, useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import { errorKey, formatBytes } from '../media-files.js'
import { moveFraction, moveSteps, timeLeft } from '../media-folder.js'
import { RADIUS, SPACING, TYPOGRAPHY } from '../media-tokens.js'
import { useHasPhone, useStopMove } from '../use-media-folder.js'
import { useMediaLanguage } from '../use-media.js'
import { useMediaNotice } from '../use-media-notice.js'
import { useMediaT } from '../use-media-t.js'
import { MediaOutlineButton } from './MediaOutlineButton.js'
import { MediaPageNote } from './MediaPageNote.js'
import { MediaValueRow } from './MediaValueRow.js'

export function MediaMoveProgress({
  status,
}: {
  readonly status: MediaMoveStatus
}): React.JSX.Element {
  const t = useMediaT()
  const locale = useMediaLanguage()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const notice = useMediaNotice()
  const stop = useStopMove()
  const hasPhone = useHasPhone()
  const notifies = status.startedByYou && hasPhone
  const undoes = status.step !== 'remove'
  // Only a last step that no pass is working on says why it waits.
  const pending = status.reason
  const effect = t(undoes ? 'media.files.running.stopCopy' : 'media.files.running.stopRemove')
  const left = timeLeft(status.secondsLeft, t)
  const under = [left, status.currentFile].filter((part) => part !== null).join(' · ')
  const percent = `${Math.round(moveFraction(status) * 100)}%` as const

  const interrupt = async (): Promise<void> => {
    const ok = await confirm({
      title: t('media.files.running.stopTitle'),
      message: effect,
      confirmLabel: t('media.files.running.stop'),
      cancelLabel: t('media.files.running.goOn'),
      destructive: true,
    })
    if (!ok) return
    stop.mutate(status.operationId, {
      onSuccess: (stopping) => {
        if (!stopping) notice({ title: t('media.files.running.cannotStop') })
      },
      onError: (error) => notice({ title: t(errorKey(error)) }),
    })
  }

  return (
    <>
      <Section title={t('media.files.running.title')}>
        <View testID="media-folder-moving" style={styles.card}>
          <View style={styles.head}>
            <Text style={[styles.files, { color: colors.foreground }]}>
              {t('media.files.running.files', {
                done: status.filesDone,
                total: status.filesTotal,
              })}
            </Text>
            {status.bytesTotal === 0 ? null : (
              <Text style={[styles.under, { color: colors.foregroundMuted }]}>
                {t('media.files.running.bytes', {
                  done: formatBytes(status.bytesDone, locale),
                  total: formatBytes(status.bytesTotal, locale),
                })}
              </Text>
            )}
          </View>
          <View style={[styles.track, { backgroundColor: colors.border }]}>
            <View style={[styles.fill, { width: percent, backgroundColor: colors.primary }]} />
          </View>
          {under === '' ? null : (
            <Text style={[styles.under, { color: colors.foregroundMuted }]}>{under}</Text>
          )}
        </View>
      </Section>
      {pending === null ? null : (
        <MediaPageNote
          tone="warning"
          testID="media-folder-pending"
          text={t('media.files.running.pending', {
            reason: t(`media.files.refusal.${pending}`),
          })}
        />
      )}
      {status.waitingForPlayback ? (
        <MediaPageNote tone="warning" text={t('media.files.running.waiting')} />
      ) : null}
      <Section title={t('media.files.running.steps')}>
        {moveSteps(status).map(({ step, state }, index) => (
          <MediaValueRow
            key={step}
            testID={`media-folder-step-${step}`}
            label={t(`media.files.running.step.${step}`)}
            line={null}
            value={t(`media.files.running.state.${state}`)}
            last={index === 2}
          />
        ))}
      </Section>
      <MediaPageNote
        text={[
          t('media.files.running.leave'),
          ...(notifies ? [t('media.files.running.told')] : []),
          ...(undoes
            ? [t('media.files.running.safe')]
            : pending === null
              ? [t('media.files.running.finishing')]
              : []),
        ].join(' ')}
      />
      {status.canStop ? (
        <View style={styles.stop}>
          <MediaOutlineButton
            label={t('media.files.running.stop')}
            testID="media-folder-stop"
            busy={stop.isPending}
            onPress={() => void interrupt()}
          />
          <MediaPageNote text={effect} />
        </View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  card: { padding: SPACING.xl, gap: SPACING.md },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: SPACING.lg },
  files: { flexShrink: 1, fontSize: TYPOGRAPHY.size.md, fontWeight: TYPOGRAPHY.weight.bold },
  track: { height: SPACING.sm, borderRadius: RADIUS.sm, overflow: 'hidden' },
  fill: { height: '100%' },
  under: { fontSize: TYPOGRAPHY.size.sm },
  stop: { gap: SPACING.md },
})
