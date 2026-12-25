/** Whether a manifest's capability list names a capability: by its bare name or as `{ name }`. */
export function namesCapability(declared: readonly unknown[], name: string): boolean {
  return declared.some((entry) =>
    typeof entry === 'object' && entry !== null
      ? Reflect.get(entry, 'name') === name
      : entry === name,
  )
}
