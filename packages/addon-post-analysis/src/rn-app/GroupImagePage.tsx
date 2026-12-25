/**
 * GroupImagePage — the picture of a group that exists (planning#1600): bring one over, frame it, use it, or remove it.
 * Each button writes at once and says so; the form's draft behind it is not touched. A picture chosen while the group
 * was being made arrives as `pending` and is brought over on opening: when that fails the page says that the group is
 * there, and offers to try again. Leaving the page stops what is on its way: a picture that arrives later is not used.
 */
import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useConfirm, useKitTheme } from '@dominevo/viewer-kit'
import { GroupAvatar } from './GroupAvatar.js'
import { GroupCropFrame, GroupZoom, RoundCrop, type Framing } from './GroupCropFrame.js'
import { GroupImageSources } from './GroupImageSources.js'
import { SheetFrame } from './SheetFrame.js'
import {
  useGroupImage,
  useHeldFile,
  usePageSignal,
  type ImageOutcome,
  type PickedImage,
} from './group-image-api.js'
import { centeredCrop } from './group-image-crop.js'
import { groupProblem, imageProblem } from './group-problems.js'
import type { GroupLook, GroupOriginal } from './groups-model.js'
import { Button } from './kit24.js'
import { ActionButton, Block, CardRow, Muted } from './NcUi.js'
import { SPACING, TYPOGRAPHY } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const FACE = 44

export function GroupImagePage({
  groupId,
  name,
  look,
  original,
  pending,
  onDone,
  onLateChange,
  onBack,
}: {
  readonly groupId: string
  readonly name: string
  readonly look: GroupLook
  /** What the group's present picture was cut from. */
  readonly original: GroupOriginal | null
  /** Chosen before the group existed, or `null`. */
  readonly pending: PickedImage | null
  /** The picture changed at the hub. */
  readonly onDone: () => void
  /** It changed after the page was left: something to read again, nothing to close. */
  readonly onLateChange: () => void
  readonly onBack: () => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const confirm = useConfirm()
  const api = useGroupImage()
  const page = usePageSignal()
  const [framing, setFraming] = useState<Framing | null>(
    original === null ? null : { ...original, size: null },
  )
  /** The picture on the page is not yet the group's. */
  const [fresh, setFresh] = useState(false)
  const [work, setWork] = useState<'bringing' | 'writing' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** Picked and not at the hub yet: on its way, or to be tried again. */
  const [waiting, setWaiting] = useState<PickedImage | null>(pending)
  useHeldFile(waiting)

  const say = (out: Extract<ImageOutcome<object>, { readonly ok: false }>): void =>
    setProblem(out.error === undefined ? imageProblem(out.reason, t) : groupProblem(out.error, t))

  const write = async (send: () => Promise<ImageOutcome<object>>): Promise<void> => {
    setWork('writing')
    setProblem(null)
    const signal = page()
    const out = await send()
    if (signal.aborted) {
      if (out.ok) onLateChange()
      return
    }
    setWork(null)
    if (out.ok) onDone()
    else say(out)
  }
  const bring = async (picked: PickedImage): Promise<void> => {
    setWork('bringing')
    setProblem(null)
    setWaiting(picked)
    const signal = page()
    const out = await api.stage(groupId, picked, signal)
    if (signal.aborted) return
    setWork(null)
    if (!out.ok) {
      say(out)
      return
    }
    setWaiting(null)
    const { artifactId, size } = out.image
    const crop = size === null ? null : centeredCrop(size)
    setFresh(true)
    setFraming({ artifactId, size, crop })
    if (picked.kind === 'url' && picked.centred && crop !== null)
      await write(() => api.use(groupId, artifactId, crop))
  }
  const begun = useRef(false)
  useEffect(() => {
    if (begun.current || pending === null) return
    begun.current = true
    void bring(pending)
  })

  const remove = async (): Promise<void> => {
    if (original === null) {
      setFraming(null)
      setFresh(false)
      return
    }
    const ok = await confirm({
      title: t('app.groups.image.removeTitle'),
      message: t('app.groups.image.removeMessage'),
      confirmLabel: t('app.groups.image.remove'),
      destructive: true,
    })
    if (ok && !page().aborted) await write(() => api.clear(groupId))
  }
  const crop = framing?.crop ?? null
  const busy = work !== null

  return (
    <SheetFrame
      title={t(framing === null ? 'app.groups.image.title' : 'app.groups.image.frame')}
      onBack={onBack}
      onClose={onBack}
      testID="nc-group-image"
      footer={
        <View style={styles.row}>
          <Button
            label={t('app.groups.cancel')}
            kind="secondary"
            size="lg"
            grow
            // What was sent to be used is used: only what is still on its way can be cancelled.
            disabled={work === 'writing'}
            onPress={onBack}
          />
          <Button
            label={t('app.groups.image.use')}
            size="lg"
            grow
            busy={work === 'writing'}
            disabled={busy || crop === null}
            onPress={() => {
              if (framing === null || crop === null) return
              void write(() => api.use(groupId, fresh ? framing.artifactId : null, crop))
            }}
            testID="nc-group-image-use"
          />
        </View>
      }
    >
      {problem === null ? null : (
        <View style={styles.problem} accessibilityRole="alert" testID="nc-group-image-problem">
          <Text style={[styles.problemText, { color: colors.danger }]}>
            {pending === null ? problem : `${t('app.groups.image.created')} ${problem}`}
          </Text>
          {waiting === null ? null : (
            <ActionButton
              label={t('app.retry')}
              icon="refresh-cw"
              onPress={() => void bring(waiting)}
            />
          )}
        </View>
      )}
      {framing === null ? (
        <Muted text={t(work === null ? 'app.groups.image.none' : 'app.groups.image.bringing')} />
      ) : (
        <>
          <View style={styles.frame}>
            <GroupCropFrame
              framing={framing}
              onCrop={(next) => setFraming({ ...framing, crop: next })}
              onSize={(size) =>
                setFraming((now) =>
                  now === null || now.size !== null
                    ? now
                    : { ...now, size, crop: now.crop ?? centeredCrop(size) },
                )
              }
              onError={() => {
                setFraming(null)
                setFresh(false)
                setProblem(imageProblem('unreadable', t))
              }}
            />
            <Text style={[styles.hint, { color: colors.foregroundMuted }]}>
              {t('app.groups.image.frameHint')}
            </Text>
            <GroupZoom
              framing={framing}
              onCrop={(next) => setFraming({ ...framing, crop: next })}
            />
          </View>
          <Block title={t('app.groups.preview')}>
            <CardRow first>
              <View style={styles.preview}>
                {crop === null ? (
                  <GroupAvatar look={{ ...look, imageId: null }} name={name} size={FACE} />
                ) : (
                  <RoundCrop framing={framing} size={FACE} />
                )}
                <View style={styles.words}>
                  <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={1}>
                    {name}
                  </Text>
                  <Muted text={t('app.groups.image.sample')} />
                </View>
              </View>
            </CardRow>
          </Block>
        </>
      )}
      <View style={styles.sources}>
        <GroupImageSources
          another={framing !== null}
          disabled={busy}
          onPicked={(picked) => void bring(picked)}
        />
        {framing === null ? null : (
          <ActionButton
            label={t('app.groups.image.remove')}
            icon="trash"
            tone="danger-text"
            disabled={busy}
            onPress={() => void remove()}
          />
        )}
      </View>
    </SheetFrame>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: SPACING.lg },
  problem: { gap: SPACING.lg },
  problemText: { fontSize: TYPOGRAPHY.size.md },
  frame: { gap: SPACING.md },
  hint: { fontSize: TYPOGRAPHY.size.sm, textAlign: 'center' },
  preview: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xl },
  words: { flex: 1, minWidth: 0, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.lg, fontWeight: TYPOGRAPHY.weight.bold },
  sources: { gap: SPACING.md },
})
