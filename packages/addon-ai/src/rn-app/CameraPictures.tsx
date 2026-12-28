/** CameraPictures — the pictures of the cameras in an answer: each with its name and when it was taken, never a broken one. */
import { Icon, SkeletonBox, useKitTheme, useNotice } from '@dominevo/viewer-kit'
import { Image } from 'expo-image'
import { LinearGradient } from 'expo-linear-gradient'
import React, { useContext, useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { CameraPicture, HomeResult } from './home-looks.js'
import { keptPictureWords, kindIcon, noPictureWords, takenText, takenTime } from './home-words.js'
import { Button, useDateLocale, useOpenDevice } from './kit-parts.js'
import { RowCard } from './RowCard.js'
import { ICON, RADIUS, SPACING, TYPOGRAPHY } from './tokens.js'
import { CameraPicturesContext, type PictureState } from './use-camera-pictures.js'
import { useChatText } from './use-chat-text.js'

/** When the picture on the screen was taken; without one, what the answer said. */
function timeOf(camera: CameraPicture, state: PictureState | undefined, locale: string): string {
  const atMs =
    state?.kind === 'ready'
      ? state.link.capturedAt
      : state?.kind === 'gone'
        ? state.capturedAt
        : null
  if (atMs !== null) return takenTime(atMs, Date.now(), locale)
  return camera.takenAt === null ? '' : takenText(camera.takenAt, locale)
}

/** A press on the picture opens the camera: live, or at the moment a kept picture was taken. */
function useOpenCamera(
  { deviceId }: CameraPicture,
  state: PictureState | undefined,
): { readonly words: string; readonly open: () => void } | null {
  const text = useChatText()
  const notice = useNotice()
  const openDevice = useOpenDevice()
  if (openDevice === null || state?.kind !== 'ready' || state.link.url === null) return null
  const { picture, capturedAt } = state.link
  const atMs = picture === 'kept' ? capturedAt : null
  return {
    words: text(atMs === null ? 'chat.camera.open' : 'chat.camera.openThen'),
    open: () => {
      const said = atMs === null ? openDevice(deviceId) : openDevice(deviceId, { atMs })
      if (said !== 'opened') notice({ title: text(`chat.camera.open.${said}`) })
    },
  }
}

function Frame({ camera }: { readonly camera: CameraPicture }): React.JSX.Element {
  const { colors } = useKitTheme()
  const text = useChatText()
  const locale = useDateLocale()
  const pictures = useContext(CameraPicturesContext)
  const held = pictures.of(camera)
  // One already drawn stays; a link past its time, held from before, is not used to draw one again.
  const [stale] = useState(() =>
    held?.kind === 'ready' && held.link.expiresAt <= Date.now() ? held : null,
  )
  const state: PictureState | undefined =
    stale !== null && held === stale ? { kind: 'gone', capturedAt: stale.link.capturedAt } : held
  const url = state?.kind === 'ready' ? state.link.url : null
  const time = timeOf(camera, state, locale)
  const name = time === '' ? camera.name : `${camera.name} · ${time}`
  const ink = { color: url === null ? colors.foregroundMuted : colors.onPicture }
  const kept = state?.kind === 'ready' && state.link.picture === 'kept'
  const why = kept ? keptPictureWords(text, state.link.why) : null
  const label = why === null ? name : `${name}, ${why}`
  const press = useOpenCamera(camera, state)
  const frame = [
    styles.frame,
    { backgroundColor: colors.backgroundElevated, borderColor: colors.border },
  ]
  const inside = (
    <>
      {url === null ? null : (
        <Image
          source={{ uri: url }}
          recyclingKey={url}
          cachePolicy="memory"
          contentFit="cover"
          accessibilityIgnoresInvertColors
          style={styles.fill}
          onError={() => pictures.drop(camera)}
        />
      )}
      {state?.kind === 'gone' ? (
        <View style={styles.again}>
          <Button
            testID="chat-camera-again"
            kind="secondary"
            label={text('chat.camera.again')}
            onPress={() => pictures.load(camera)}
          />
        </View>
      ) : null}
      {state === undefined || state.kind === 'loading' ? <SkeletonBox style={styles.fill} /> : null}
      {url === null ? null : (
        <LinearGradient colors={['transparent', colors.mediaBlack]} style={styles.shade} />
      )}
      <View testID="chat-camera-name" style={styles.caption}>
        {url === null ? (
          <Icon name={kindIcon('camera')} size={ICON.sm} color={colors.foregroundMuted} />
        ) : null}
        <View style={styles.words}>
          <Text numberOfLines={1} style={[styles.name, ink]}>
            {camera.name}
          </Text>
          {/* A long name gives way: when it was taken is always read whole. */}
          {time === '' ? null : (
            <Text numberOfLines={1} style={[styles.time, ink]}>{`\u00a0· ${time}`}</Text>
          )}
        </View>
      </View>
    </>
  )
  return (
    <View style={styles.camera}>
      {press === null ? (
        <View
          testID="chat-camera"
          accessible={url !== null}
          accessibilityLabel={label}
          style={frame}
        >
          {inside}
        </View>
      ) : (
        <Pressable
          testID="chat-camera"
          accessibilityRole="button"
          accessibilityLabel={`${label}${why === null ? '.' : ''} ${press.words}`}
          style={({ pressed }) => [...frame, pressed ? styles.pressed : null]}
          onPress={press.open}
        >
          {inside}
        </Pressable>
      )}
      {why === null ? null : (
        <Text testID="chat-camera-why" style={[styles.why, { color: colors.foregroundMuted }]}>
          {why}
        </Text>
      )}
    </View>
  )
}

/** One has the whole width, more of them stand two on a line. */
function linesOf<T>(items: readonly T[]): readonly (readonly T[])[] {
  return items.flatMap((_item, index) => (index % 2 === 0 ? [items.slice(index, index + 2)] : []))
}

export function CameraPictures({
  block: { cameras },
}: {
  readonly block: Extract<HomeResult, { type: 'pictures' }>
}): React.JSX.Element {
  const text = useChatText()
  const pictures = useContext(CameraPicturesContext)
  const { of, load } = pictures
  const toLoad = cameras.filter((camera) => camera.picture !== 'none' && of(camera) === undefined)
  useEffect(() => toLoad.forEach(load))

  const noneOf = (camera: CameraPicture): string | null => {
    if (camera.picture === 'none') return noPictureWords(text, camera.why)
    const state = of(camera)
    return state?.kind === 'ready' && state.link.picture === 'none'
      ? noPictureWords(text, state.link.why)
      : null
  }
  const shown = cameras.filter((camera) => noneOf(camera) === null)
  const without = cameras.flatMap((camera) => {
    const detail = noneOf(camera)
    if (detail === null) return []
    return [{ id: String(camera.deviceId), icon: kindIcon('camera'), title: camera.name, detail }]
  })
  return (
    <View testID="chat-cameras" style={styles.root}>
      {linesOf(shown).map((line, index) => (
        <View key={index} style={styles.line}>
          {line.map((camera) => (
            <Frame key={camera.deviceId} camera={camera} />
          ))}
        </View>
      ))}
      {without.length === 0 ? null : <RowCard testID="chat-cameras-none" rows={without} />}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { gap: SPACING.md },
  line: { flexDirection: 'row', gap: SPACING.md },
  camera: { flex: 1, gap: SPACING.sm },
  frame: { aspectRatio: 16 / 9, borderRadius: RADIUS.xl, borderWidth: 1, overflow: 'hidden' },
  pressed: { opacity: 0.7 },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 0 },
  shade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: SPACING['3xl'] + SPACING.xl,
  },
  caption: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    bottom: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  words: { flex: 1, flexDirection: 'row' },
  name: { flexShrink: 1, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  time: { flexShrink: 0, fontSize: TYPOGRAPHY.size.sm, fontWeight: TYPOGRAPHY.weight.bold },
  again: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: SPACING.xl },
  why: { fontSize: TYPOGRAPHY.size.sm, lineHeight: SPACING.xl },
})
