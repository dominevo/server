const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi
const IPV4_IN_TEXT = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g

/** The words of a failure as an administrator's tool may repeat them: an error can quote its source. */
export function withoutAddresses(text: string): string {
  return text.replace(URL_IN_TEXT, '(address)').replace(IPV4_IN_TEXT, '(address)')
}
