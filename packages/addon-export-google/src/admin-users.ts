/** Whether `userId` is an ENABLED admin: a disabled administrator derives no authority. */
export function isEnabledAdmin(
  users: readonly { readonly id: string; readonly isAdmin: boolean; readonly disabled?: boolean }[],
  userId: string,
): boolean {
  return users.some((u) => u.id === userId && u.isAdmin && u.disabled !== true)
}
