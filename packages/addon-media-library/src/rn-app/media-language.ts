/**
 * The language a media read asks the hub to translate titles and overviews
 * into. The server falls back to its default language, then to the stored
 * text, so an unsupported language is harmless.
 */
export function withMediaLanguage<T extends object>(
  input: T,
  language: string,
): T & { readonly language: string } {
  return { ...input, language }
}
