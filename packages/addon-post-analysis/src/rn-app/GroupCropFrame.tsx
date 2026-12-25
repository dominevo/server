/**
 * GroupCropFrame — the picture behind a round mask that stands still (planning#1600): one finger or the mouse drags
 * it, two fingers grow it, the slider does the same. `RoundCrop` is the bare picture cut to the mask; the preview row
 * draws the same one small, so the preview cannot differ from what is framed.
 */
import React, { useMemo, useRef, useState } from 'react'
import { PanResponder, StyleSheet, View, type GestureResponderEvent } from 'react-native'
import { Image } from 'expo-image'
import { Icon, useAuthHeaders, useHubUrl, useKitTheme } from '@dominevo/viewer-kit'
import {
  gestureCrop,
  pictureBox,
  resizeCrop,
  sizeOfZoom,
  zoomOf,
  type GestureStart,
  type GroupImageCrop,
  type ImageDimensions,
  type Point,
} from './group-image-crop.js'
import { artifactReadPath } from './nc-artifact-thumb.js'
import { ICON, RADIUS, SPACING } from './nc-tokens.js'
import { useNcT } from './use-nc-t.js'

const BOX_MAX = 420
/** The mask leaves some of the picture in sight around it. */
const MASK_SHARE = 0.8
const RING = 2
const KNOB = 22
const ZOOM_STEP = 0.1

export interface Framing {
  readonly artifactId: string
  /** `null` until the picture is drawn and says how big it is. */
  readonly size: ImageDimensions | null
  readonly crop: GroupImageCrop | null
}

function CropPicture({
  framing,
  mask,
  onSize,
  onError,
}: {
  readonly framing: Framing
  readonly mask: number
  readonly onSize?: (size: ImageDimensions) => void
  readonly onError?: () => void
}): React.JSX.Element {
  const hubUrl = useHubUrl()
  const authHeaders = useAuthHeaders()
  const uri = hubUrl(artifactReadPath(framing.artifactId))
  const credential = JSON.stringify(authHeaders(uri))
  // One object while it says the same: a new one makes the picture load again on every drag.
  const source = useMemo(() => ({ uri, headers: authHeaders(uri) }), [uri, credential])
  const { size, crop } = framing
  const place =
    size === null || crop === null
      ? { left: 0, top: 0, width: mask, height: mask, opacity: 0 }
      : pictureBox(crop, size, mask)
  return (
    <Image
      source={source}
      style={[styles.picture, place]}
      contentFit="cover"
      cachePolicy="memory-disk"
      onLoad={(e) => onSize?.({ width: e.source.width, height: e.source.height })}
      {...(onError === undefined ? {} : { onError })}
    />
  )
}

/** The framed part alone, round. */
export function RoundCrop({
  framing,
  size,
}: {
  readonly framing: Framing
  readonly size: number
}): React.JSX.Element {
  return (
    <View style={[styles.round, { width: size, height: size, borderRadius: size / 2 }]}>
      <CropPicture framing={framing} mask={size} />
    </View>
  )
}

const fingersOf = (e: GestureResponderEvent): readonly Point[] => {
  const { touches, pageX, pageY } = e.nativeEvent
  return touches === undefined || touches.length === 0
    ? [{ x: pageX, y: pageY }]
    : touches.slice(0, 2).map((p) => ({ x: p.pageX, y: p.pageY }))
}

export function GroupCropFrame({
  framing,
  onCrop,
  onSize,
  onError,
}: {
  readonly framing: Framing
  readonly onCrop: (crop: GroupImageCrop) => void
  readonly onSize: (size: ImageDimensions) => void
  readonly onError: () => void
}): React.JSX.Element {
  const { colors } = useKitTheme()
  const [width, setWidth] = useState(0)
  const height = Math.min(width, BOX_MAX)
  const mask = Math.round(height * MASK_SHARE)
  const live = useRef({ framing, onCrop, mask })
  live.current = { framing, onCrop, mask }
  const start = useRef<GestureStart | null>(null)
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        // The page around it scrolls: a drag that began on the picture stays with the picture.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          start.current = null
        },
        onPanResponderMove: (e) => {
          const { framing: now, onCrop: tell, mask: px } = live.current
          if (now.size === null || now.crop === null || px === 0) return
          const fingers = fingersOf(e)
          // A finger came or went: what follows is measured from here.
          if (start.current === null || start.current.fingers.length !== fingers.length)
            start.current = { crop: now.crop, fingers }
          tell(gestureCrop(start.current, fingers, now.size, px))
        },
        onPanResponderRelease: () => {
          start.current = null
        },
      }),
    [],
  )
  const left = (width - mask) / 2
  const top = (height - mask) / 2
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.box, { height, backgroundColor: colors.mediaBlack }]}
      testID="nc-group-crop"
      {...responder.panHandlers}
    >
      {width === 0 ? null : (
        <>
          <View pointerEvents="none" style={[styles.at, { left, top, width: mask, height: mask }]}>
            <CropPicture framing={framing} mask={mask} onSize={onSize} onError={onError} />
          </View>
          {/* A ring as wide as the box: what is outside the mask is dimmed, the mask stays clear. */}
          <View
            pointerEvents="none"
            style={[
              styles.at,
              {
                left: left - width,
                top: top - width,
                width: mask + 2 * width,
                height: mask + 2 * width,
                borderRadius: mask / 2 + width,
                borderWidth: width,
                borderColor: colors.scrim,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.at,
              {
                left,
                top,
                width: mask,
                height: mask,
                borderRadius: mask / 2,
                borderWidth: RING,
                borderColor: colors.onPicture,
              },
            ]}
          />
        </>
      )}
    </View>
  )
}

/** How close: the whole shorter side at the left, a tenth of it at the right. */
export function GroupZoom({
  framing,
  onCrop,
}: {
  readonly framing: Framing
  readonly onCrop: (crop: GroupImageCrop) => void
}): React.JSX.Element {
  const t = useNcT()
  const { colors } = useKitTheme()
  const [width, setWidth] = useState(0)
  const { size, crop } = framing
  const zoom = crop === null ? 0 : zoomOf(crop.size)
  const to = (next: number): void => {
    if (size !== null && crop !== null) onCrop(resizeCrop(crop, sizeOfZoom(next), size))
  }
  const live = useRef({ to, width })
  live.current = { to, width }
  const from = useRef(0)
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const at = (e.nativeEvent.locationX - KNOB / 2) / Math.max(1, live.current.width - KNOB)
          from.current = Math.min(1, Math.max(0, at))
          live.current.to(from.current)
        },
        onPanResponderMove: (_e, g) =>
          live.current.to(from.current + g.dx / Math.max(1, live.current.width - KNOB)),
      }),
    [],
  )
  const reach = Math.max(0, width - KNOB) * zoom
  return (
    <View style={styles.zoom}>
      <Icon name="zoom-out" size={ICON.lg} color={colors.foregroundMuted} />
      <View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={t('app.groups.image.zoom')}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) =>
          to(zoom + (e.nativeEvent.actionName === 'increment' ? ZOOM_STEP : -ZOOM_STEP))
        }
        style={styles.slider}
        testID="nc-group-zoom"
        {...responder.panHandlers}
      >
        <View pointerEvents="none" style={[styles.track, { backgroundColor: colors.border }]}>
          <View
            style={[styles.track, { width: reach + KNOB / 2, backgroundColor: colors.primary }]}
          />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.knob,
            { left: reach, backgroundColor: colors.onPicture, borderColor: colors.border },
          ]}
        />
      </View>
      <Icon name="zoom-in" size={ICON.lg} color={colors.foregroundMuted} />
    </View>
  )
}

const styles = StyleSheet.create({
  box: { width: '100%', borderRadius: RADIUS.xl, overflow: 'hidden', touchAction: 'none' },
  at: { position: 'absolute' },
  picture: { position: 'absolute' },
  round: { overflow: 'hidden' },
  zoom: { flexDirection: 'row', alignItems: 'center', gap: SPACING.lg },
  slider: { flex: 1, height: 44, justifyContent: 'center', touchAction: 'none' },
  track: { height: 4, borderRadius: RADIUS.pill },
  knob: {
    position: 'absolute',
    top: (44 - KNOB) / 2,
    width: KNOB,
    height: KNOB,
    borderRadius: RADIUS.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
