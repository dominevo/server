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
interface ListProps {
  readonly data: readonly unknown[]
  readonly renderItem: (info: { readonly item: unknown }) => React.ReactNode
  readonly keyExtractor: (item: unknown) => string
  readonly onRefresh?: () => void
}
/** Every row at once; the last props are kept for the spec that plays the list's events. */
export const lastList: { props: ListProps | null } = { props: null }
export const FlatList = (p: ListProps): React.JSX.Element => {
  lastList.props = p
  return React.createElement(
    'ul',
    null,
    p.data.map((item) =>
      React.createElement('li', { key: p.keyExtractor(item) }, p.renderItem({ item })),
    ),
  )
}
/** Gestures are played on the pure half (`group-image-crop`): here a responder only has to exist. */
export const PanResponder = { create: (): { panHandlers: object } => ({ panHandlers: {} }) }
export const ScrollView = el('div')
export const Platform = { OS: 'ios' }
export const StyleSheet = { create: <T>(s: T): T => s, hairlineWidth: 1 }
