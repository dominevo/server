import { Children, isValidElement, type ComponentType, type ReactNode } from 'react'

/** One page of the app's stack, as the app declared it (the stand-in shows none of them). */
export interface DeclaredScreen {
  readonly name: string
  readonly component: ComponentType<never>
  readonly options?: Readonly<Record<string, unknown>>
}

/** The pages of the last navigator drawn. */
export const declaredScreens: DeclaredScreen[] = []

const Screen = (_props: DeclaredScreen): null => null
const Navigator = ({ children }: { readonly children?: ReactNode }): null => {
  declaredScreens.length = 0
  Children.forEach(children, (child) => {
    if (isValidElement<DeclaredScreen>(child)) declaredScreens.push(child.props)
  })
  return null
}
export const createNativeStackNavigator = (): {
  readonly Navigator: typeof Navigator
  readonly Screen: typeof Screen
} => ({ Navigator, Screen })
