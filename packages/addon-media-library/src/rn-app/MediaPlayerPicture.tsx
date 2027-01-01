/**
 * MediaPlayerPicture — the picture itself and what is drawn on it without taking a touch: the
 * subtitles the app draws, and what a double tap or a held finger shows on its side. It fills the
 * window, or the band an upright touch window gives it under the top row; the rest follows it
 * there.
 */
import React, { type RefObject } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import Video, {
  type OnAudioTracksData,
  type OnLoadData,
  type OnProgressData,
  type OnTextTracksData,
  type VideoRef,
} from 'react-native-video'
import type { SurfaceBand } from './media-player-gestures.js'
import { playerSubtitleStyle, type SubtitleLook } from './media-subtitle-look.js'
import { audioSelection } from './media-tracks.js'
import { SeekHint, type SeekHintProps } from './MediaPlayerControls.js'
import { MediaPlayerHold } from './MediaPlayerHold.js'
import { MediaSubtitleOverlay } from './MediaSubtitleOverlay.js'
import type { PlayerHold } from './use-player-hold.js'
import type { PlayerSource } from './use-player-source.js'
import type { PlayerSubtitles } from './use-player-subtitles.js'
import type { TrickplayData } from './use-trickplay.js'

interface PictureSize {
  readonly width: number
  readonly height: number
}

/** What the drawn subtitles need to know of the picture and of what stands around it. */
export interface PictureCaptions {
  readonly positionMs: number
  /** The picture moves now. */
  readonly running: boolean
  /** The picture's own size, `null` while not known. */
  readonly video: PictureSize | null
  readonly insets: { readonly left: number; readonly right: number; readonly bottom: number }
  /** What a panel covers at the right, and a sheet at the foot. */
  readonly panelWidth: number
  readonly reserved: number
}

export interface MediaPlayerPictureProps {
  readonly videoRef: RefObject<VideoRef | null>
  /** `null` while there is nothing to play yet. */
  readonly source: PlayerSource['source']
  /** Where the picture is in an upright window; `null` where it covers the window. */
  readonly band: SurfaceBand | null
  readonly window: PictureSize
  readonly paused: boolean
  readonly speed: number
  /** The sound track to play; `null` is the player's own choice. */
  readonly audio: number | null
  readonly subtitles: PlayerSubtitles
  readonly look: SubtitleLook
  readonly pipOnLeave: boolean
  /** A computer's own level; `null` where the device's volume is the only one. */
  readonly level: { readonly volume: number; readonly muted: boolean } | null
  readonly onAudioTracks: (data: OnAudioTracksData) => void
  readonly onTextTracks: (data: OnTextTracksData) => void
  readonly onLoad: (data: OnLoadData) => void
  readonly onProgress: (data: OnProgressData) => void
  readonly onBuffer: (data: { readonly isBuffering: boolean }) => void
  readonly onEnd: () => void
  readonly onError: (error: unknown) => void
  /** The headphones were taken off. */
  readonly onNoisy: () => void
  /** The picture began or stopped floating over another app. */
  readonly onFloating: (status: { readonly isActive: boolean }) => void
  /** `null`: nothing is drawn (the title plays on a TV). */
  readonly captions: PictureCaptions | null
  /** What a double tap and a held finger show on their side of the picture. */
  readonly seekHint: SeekHintProps['hint']
  readonly hold: PlayerHold | null
  readonly trickplay: TrickplayData | null
}

const NO_INSETS = { left: 0, right: 0, bottom: 0 }

export function MediaPlayerPicture({
  videoRef,
  source,
  band,
  window,
  paused,
  speed,
  audio,
  subtitles,
  look,
  pipOnLeave,
  level,
  captions,
  seekHint,
  hold,
  trickplay,
  ...on
}: MediaPlayerPictureProps): React.JSX.Element {
  const place =
    band === null
      ? StyleSheet.absoluteFill
      : [styles.band, { top: band.top, height: band.bottom - band.top }]
  return (
    <>
      {source === null ? null : (
        <Video
          ref={videoRef}
          source={source}
          style={place}
          resizeMode="contain"
          controls={false}
          paused={paused}
          rate={speed}
          selectedAudioTrack={audioSelection(audio)}
          selectedTextTrack={subtitles.selectedTextTrack}
          // where the phone draws the captions itself, the person's size still applies
          subtitleStyle={playerSubtitleStyle(Platform.OS, look.size)}
          onAudioTracks={on.onAudioTracks}
          onTextTracks={on.onTextTracks}
          allowsExternalPlayback
          enterPictureInPictureOnLeave={pipOnLeave}
          {...(level === null
            ? {}
            : { volume: level.muted ? 0 : level.volume, muted: level.muted })}
          progressUpdateInterval={500}
          onLoad={on.onLoad}
          onProgress={on.onProgress}
          onBuffer={on.onBuffer}
          onEnd={on.onEnd}
          onAudioBecomingNoisy={on.onNoisy}
          onPictureInPictureStatusChanged={(status) => {
            on.onFloating(status)
            subtitles.onPictureInPicture(status)
          }}
          onExternalPlaybackChange={subtitles.onExternalPlayback}
          onError={on.onError}
        />
      )}
      {captions === null ? null : (
        <View style={place} pointerEvents="none">
          <MediaSubtitleOverlay
            cues={subtitles.cues}
            positionMs={captions.positionMs}
            running={captions.running}
            speed={speed}
            look={look}
            window={
              band === null ? window : { width: window.width, height: band.bottom - band.top }
            }
            video={captions.video}
            insets={band === null ? captions.insets : NO_INSETS}
            panelWidth={captions.panelWidth}
            // a sheet at the foot of an upright window leaves the picture alone
            reserved={band === null ? captions.reserved : 0}
          />
        </View>
      )}
      <View style={place} pointerEvents="none">
        <SeekHint hint={seekHint} />
        <MediaPlayerHold hold={hold} trickplay={trickplay} />
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  band: { position: 'absolute', left: 0, right: 0 },
})
