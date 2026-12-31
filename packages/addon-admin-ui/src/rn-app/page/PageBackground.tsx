/** The page's chosen background behind everything it draws, and what that means for words on it. */
import type { DashboardBackground } from '@dominevo/types/client'
import { useKitTheme } from '@dominevo/viewer-kit'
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
          <LinearGradient
            colors={[colors[PAGE_TINTS[preset][0]], colors[PAGE_TINTS[preset][1]]]}
            style={{ flex: 1 }}
          />
        </View>
      )}
      <TintedContext.Provider value={preset !== null}>{children}</TintedContext.Provider>
    </View>
  )
}
