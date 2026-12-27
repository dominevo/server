import type { ReactNode } from 'react'
export type LoginResult = { kind: 'ok' }
const user = {
  id: 'u-admin',
  username: 'admin',
  // `?as=person`: who is not an administrator.
  isAdmin: new URLSearchParams(window.location.search).get('as') !== 'person',
  exp: 4102444800,
  scopes: [] as const,
}
const value = {
  user,
  loading: false,
  mustChangePassword: false,
  login: async () => ({ kind: 'ok' as const }),
  verifyTotp: async () => undefined,
  createFirstAdmin: async () => undefined,
  finalizePasskeyLogin: async () => undefined,
  logout: () => undefined,
  clearMustChangePassword: () => undefined,
}
export function AuthProvider({ children }: { children: ReactNode }) {
  return <>{children}</>
}
export function useAuth() {
  return value
}
