/**
 * media-frame — where a page of the media app is drawn. On a computer with a wide window the
 * sections are a column beside the pages, and it stays on a title's page; everywhere else the kit's
 * section bar has them and this frame adds nothing. The kit offers no such column, so it is Media's
 * own. The player asks for the whole window (`useMediaImmersive`) and the column goes away.
 */
import React, { createContext, useContext, useMemo, useRef, useState } from 'react'
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native'
import { KIT_WIDE_BREAKPOINT } from '@dominevo/viewer-kit'
import { MediaSideColumn, SIDE_COLUMN_WIDTH } from './components/MediaSideColumn.js'
import type { MediaSection } from './media-routes.js'
import { useMediaDevice } from './use-media-device.js'

interface MediaFrame {
  /** The sections are in the column: a page draws no bar of its own. */
  readonly framed: boolean
  /** The section on screen, whichever of the two draws the selector. */
  readonly section: MediaSection
  /** The kit's section bar moved to this one: the column opens on it when the window widens. */
  readonly noteSection: (section: MediaSection) => void
  /** The sections are on top: whatever title a link opened over them was left. */
  readonly noteRoot: () => void
  /** The person chose to stay on the page that held: the section picked meanwhile is forgotten. */
  readonly noteStay: () => void
  readonly setImmersive: (on: boolean) => void
  /** How wide a page is; `null` outside a frame, where a page has the window. */
  readonly width: number | null
}

const NO_FRAME: MediaFrame = {
  framed: false,
  section: 'home',
  noteSection: () => undefined,
  noteRoot: () => undefined,
  noteStay: () => undefined,
  setImmersive: () => undefined,
  width: null,
}

const FrameContext = createContext<MediaFrame>(NO_FRAME)

/** The section last used, for as long as the app is loaded: opening Media again resumes it. */
const memory: { section: MediaSection } = { section: 'home' }

export function forgetSection(): void {
  memory.section = 'home'
}

export interface MediaFrameProviderProps {
  /** The section a link asked for; Home is "none", and resumes the last one. */
  readonly initial: MediaSection
  /** The section of the title a link opened: marked until that title is left, never opened itself. */
  readonly linked?: MediaSection | null
  /** Leave whatever page is above the sections; `false` while a page with a draft holds. */
  readonly onRoot: () => boolean
  readonly onSettings: () => void
  readonly children?: React.ReactNode
}

export function MediaFrameProvider({
  initial,
  linked = null,
  onRoot,
  onSettings,
  children,
}: MediaFrameProviderProps): React.JSX.Element {
  const { computer } = useMediaDevice()
  const window = useWindowDimensions()
  const [section, setSection] = useState<MediaSection>(
    initial === 'home' ? memory.section : initial,
  )
  const [marked, setMarked] = useState<MediaSection | null>(linked)
  const [immersive, setImmersive] = useState(false)
  /** Picked in the column while a page held: shown once the root is on screen. */
  const waiting = useRef<MediaSection | null>(null)
  const [measured, setMeasured] = useState<number | null>(null)
  const framed = computer && window.width >= KIT_WIDE_BREAKPOINT
  const width = measured ?? (framed ? window.width - SIDE_COLUMN_WIDTH : window.width)
  const value = useMemo<MediaFrame>(
    () => ({
      framed,
      section,
      noteSection: (next) => {
        memory.section = next
        setSection(next)
      },
      noteRoot: () => {
        setMarked(null)
        const picked = waiting.current
        waiting.current = null
        if (picked === null) return
        memory.section = picked
        setSection(picked)
      },
      noteStay: () => {
        waiting.current = null
      },
      setImmersive,
      width,
    }),
    [framed, section, width],
  )
  return (
    <FrameContext.Provider value={value}>
      <View style={styles.row}>
        {framed && !immersive ? (
          <MediaSideColumn
            active={marked ?? section}
            onPick={(next) => {
              waiting.current = null
              if (!onRoot()) {
                waiting.current = next
                return
              }
              setMarked(null)
              value.noteSection(next)
            }}
            onSettings={onSettings}
          />
        ) : null}
        <View
          key="pages"
          style={styles.pages}
          onLayout={(e: LayoutChangeEvent) => {
            const next = Math.round(e.nativeEvent.layout.width)
            if (next > 0) setMeasured(next)
          }}
        >
          {children}
        </View>
      </View>
    </FrameContext.Provider>
  )
}

export interface MediaFrameView extends MediaFrame {
  /** How wide the page that asks is. */
  readonly contentWidth: number
}

export function useMediaFrame(): MediaFrameView {
  const frame = useContext(FrameContext)
  const window = useWindowDimensions()
  return { ...frame, contentWidth: frame.width ?? window.width }
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row' },
  pages: { flex: 1 },
})
