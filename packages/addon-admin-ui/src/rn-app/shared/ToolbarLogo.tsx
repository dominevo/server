/**
 * ToolbarLogo — an addon's logo in a screen's toolbar (host API 6: `ScreenToolbar.logo`), from the same
 * source as the rows' thumbnails (`useAddonLogos`). Drawn by the host's `expo-image`, which decodes an
 * SVG on a phone too and sends the hub credential. No declared logo, or one that failed to load, is
 * no logo: the toolbar keeps its title alone. A host below API 6 ignores the prop.
 */
import React, { useMemo, useState } from 'react'
import { StyleSheet } from 'react-native'
import { Image } from 'expo-image'
import { SPACING } from './admin-tokens.js'
import { useAddonLogos } from './use-addon-logos.js'

/** The side of the toolbar logo, inside the 24-28 pt the host asks for. */
const LOGO_SIZE = SPACING['2xl']
/** The glyph of the thumbnail request; the toolbar draws none. */
const NO_GLYPH = ''

interface ToolbarLogoImageProps {
  readonly uri: string
  readonly headers: Readonly<Record<string, string>> | undefined
}

function ToolbarLogoImage({ uri, headers }: ToolbarLogoImageProps): React.JSX.Element | null {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <Image
      source={headers === undefined ? { uri } : { uri, headers }}
      style={styles.logo}
      contentFit="contain"
      onError={() => setFailed(true)}
    />
  )
}

/** The toolbar logo of the addon a hint names (an addon id or a bare provider name), or `undefined`. */
export function useToolbarLogo(hint: string | null | undefined): React.ReactNode | undefined {
  const logoFor = useAddonLogos()
  const { uri, headers } = logoFor(hint, NO_GLYPH)
  // The headers are a new object on every render: their text is what the element depends on.
  const headersKey = headers === undefined ? '' : JSON.stringify(headers)
  return useMemo(
    () =>
      uri === undefined ? undefined : <ToolbarLogoImage key={uri} uri={uri} headers={headers} />,
    [uri, headersKey],
  )
}

const styles = StyleSheet.create({
  logo: { width: LOGO_SIZE, height: LOGO_SIZE },
})
