/**
 * net-routes — the pushed screens of one section as a stack. The section renders its TOP route in place of
 * its list (the shell has no router for a plugin), and the host Back pops it. Pure: no React.
 */
export type RouteStack<Route> = readonly Route[]

export function pushRoute<Route>(stack: RouteStack<Route>, route: Route): RouteStack<Route> {
  return [...stack, route]
}

export function popRoute<Route>(stack: RouteStack<Route>): RouteStack<Route> {
  return stack.slice(0, -1)
}

/** Swaps the top route (a screen that is done hands over to the next without growing the stack). */
export function replaceTop<Route>(stack: RouteStack<Route>, route: Route): RouteStack<Route> {
  return [...stack.slice(0, -1), route]
}

export function topRoute<Route>(stack: RouteStack<Route>): Route | null {
  return stack[stack.length - 1] ?? null
}
