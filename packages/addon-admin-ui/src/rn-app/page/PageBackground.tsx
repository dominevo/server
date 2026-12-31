/** The page's chosen background behind everything it draws, and what that means for words on it. */
import type { DashboardBackground } from '@dominevo/types/client'
import { type ColorTokens, useKitTheme } from '@dominevo/viewer-kit'
import { LinearGradient } from 'expo-linear-gradient'
import { createContext, type ReactElement, type ReactNode, useContext } from 'react'
import { View } from 'react-native'
import { PAGE_TINTS, TINT_STRENGTH } from '../map/page-tints'

const TintedContext = createContext(false)

/**
 * The colour of coloured words that lie straight on the page. The light theme's ambers and reds barely
 * reach their contrast on the plain page, so on a tinted one the words are written in the foreground.
 */
export function useOnPage(): (color: string) => string {
  const tinted = useContext(TintedContext)
  const { colors, mode } = useKitTheme()
  return (color) => (tinted && mode === 'light' ? colors.foreground : color)
}

/** Down to the plain page: two tints that stayed to the bottom would colour the whole screen. */
function stopsOf(
  preset: DashboardBackground,
  colors: ColorTokens,
): readonly [string, string, ...string[]] {
  const [top, bottom] = PAGE_TINTS[preset]
  return bottom === 'background'
    ? [colors[top], colors.background]
    : [colors[top], colors[bottom], colors.background]
}

interface PageBackgroundProps {
  readonly preset: DashboardBackground | null
  readonly children: ReactNode
}

export function PageBackground({ preset, children }: PageBackgroundProps): ReactElement {
  const { colors, mode } = useKitTheme()
  return (
    <View style={{ flex: 1 }}>
      {preset === null ? null : (
        <View
          testID="page-background"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            opacity: TINT_STRENGTH[mode],
          }}
        >
          <LinearGradient colors={stopsOf(preset, colors)} style={{ flex: 1 }} />
        </View>
      )}
      <TintedContext.Provider value={preset !== null}>{children}</TintedContext.Provider>
    </View>
  )
}
