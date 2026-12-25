/** `react-native` drawn as plain DOM elements, for the specs that mount a component in jsdom. */
import React from 'react'

interface AnyProps {
  readonly children?: React.ReactNode
  readonly testID?: string
  readonly accessibilityLabel?: string
  readonly onPress?: () => void
}

const el = (tag: string) =>
  function Host(props: AnyProps): React.JSX.Element {
    return React.createElement(
      tag,
      {
        'data-testid': props.testID,
        'aria-label': props.accessibilityLabel,
        onClick: props.onPress,
      },
      props.children,
    )
  }

interface ImageProps {
  readonly source: { readonly uri: string; readonly headers?: Readonly<Record<string, string>> }
  readonly onLoad?: () => void
  readonly onError?: () => void
}

export const View = el('div')
export const Text = el('span')
export const Pressable = el('button')
export const Image = (p: ImageProps): React.JSX.Element =>
  React.createElement('img', {
    src: p.source.uri,
    'data-auth': p.source.headers?.['Authorization'],
    onLoad: p.onLoad,
    onError: p.onError,
  })
export const Platform = { OS: 'ios' }
export const StyleSheet = { create: <T>(s: T): T => s, hairlineWidth: 1 }
