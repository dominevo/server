/** The sentence on top of a page: drawn in the colours of what it says, read in one piece. */
import { useKitTheme } from '@dominevo/viewer-kit'
import type { ReactElement } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { useDashboardHost } from '../../dashboards/data/host'
import type { TileRead } from '../../dashboards/data/page-tiles'
import {
  pageSentence,
  type SentencePiece,
  type SentenceTone,
  sentenceBudget,
} from '../../dashboards/model/page-sentence'
import { roomDevicesOf } from '../../dashboards/model/room-tiles'
import { tenths } from '../../dashboards/model/tenths'
import { localTile } from '../map/local'
import { useOnPage } from './PageBackground'
import { useWords } from '../words'
import type { SentenceScope } from './sentence-scope'

const LINE_HEIGHT = 1.3

/** A piece cut where its values are, which stand out. */
function parts({ text, marks }: SentencePiece): readonly { text: string; marked: boolean }[] {
  let rest = text
  const out: { text: string; marked: boolean }[] = []
  for (const mark of marks) {
    const at = rest.indexOf(mark)
    if (at < 0) continue
    out.push({ text: rest.slice(0, at), marked: false }, { text: mark, marked: true })
    rest = rest.slice(at + mark.length)
  }
  return [...out, { text: rest, marked: false }].filter((one) => one.text !== '')
}

interface PageSentenceProps {
  readonly scope: SentenceScope
  readonly tileOf: (deviceId: number) => TileRead
  readonly width: number
}

export function PageSentence({ scope, tileOf, width }: PageSentenceProps): ReactElement | null {
  const { colors, spacing, typography, mode } = useKitTheme()
  const onPage = useOnPage()
  const text = useWords()
  const { language } = useDashboardHost()
  const { fontScale } = useWindowDimensions()
  const found = roomDevicesOf(scope.deviceIds, tileOf)
  if (found.status === 'pending') return null
  const failed = found.status === 'failed'
  // A device that is gone never answered either.
  const gone = scope.deviceIds.some((id) => tileOf(id).status === 'gone')
  const size = typography.size.xl
  const pieces = pageSentence({
    devices: failed ? [] : found.devices.map(({ tile }) => localTile(tile, language)),
    unread: scope.unread || failed || gone || found.unread > 0,
    readings: scope.readings,
    say: (id, vars) => text(`dashboardsApp.sentence.${id}`, vars),
    write: (value) => tenths(value, language),
    budget: sentenceBudget(width - 2 * spacing.sm, size, fontScale),
  })
  if (pieces.length === 0) return null
  const color: Readonly<Record<SentenceTone, string>> = {
    muted: colors.foregroundMuted,
    strong: colors.foreground,
    // The bright ambers of the dark theme do not read on a light page.
    lights: onPage(mode === 'light' ? colors.warningFill : colors.primary),
    open: onPage(mode === 'light' ? colors.warningFill : colors.warning),
    danger: onPage(colors.danger),
  }
  return (
    <View
      testID="page-sentence"
      accessible
      accessibilityRole="header"
      accessibilityLabel={pieces.map((piece) => piece.text).join(' ')}
      style={{ paddingHorizontal: spacing.sm, paddingBottom: spacing.lg }}
    >
      <Text
        style={{
          color: colors.foregroundMuted,
          fontSize: size,
          lineHeight: size * LINE_HEIGHT,
          fontWeight: typography.weight.medium,
        }}
      >
        {pieces.map((piece, at) => (
          <Text key={piece.id} testID={`sentence-${piece.id}`} style={{ color: color[piece.tone] }}>
            {at === 0 ? '' : ' '}
            {parts(piece).map((part) => (
              <Text
                key={part.text}
                style={
                  part.marked || piece.tone !== 'muted'
                    ? {
                        color: part.marked ? colors.foreground : color[piece.tone],
                        fontWeight: typography.weight.bold,
                      }
                    : undefined
                }
              >
                {part.text}
              </Text>
            ))}
          </Text>
        ))}
      </Text>
    </View>
  )
}
