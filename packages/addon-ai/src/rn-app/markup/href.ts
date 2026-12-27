/**
 * href — which addresses of an answer may become a link, and where one goes.
 *
 * A short list of what is accepted: a name or a number of a host in plain letters, as it is shown. Any other address
 * stays text.
 */

/** The host and its port, after an optional name to sign in with. */
const WEB =
  /^https?:\/\/(?:[\w.~!$&'()*+,;=:%-]*@)?((?:[a-z\d._-]+|\[[a-f\d:.]+\])(?::\d+)?)(?=[/?#]|$)/i
const MAIL = /^mailto:([\w.+'~!$&*=/,;@-]+)(?=\?|$)/i
/** Spaces, control characters, `\`, and the ones that are not seen or that turn the reading direction around. */
const REFUSED =
  // eslint-disable-next-line no-control-regex -- a control character is exactly what is refused
  /[\s\\\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff0-\ufffb]/
/** A host that ends in a number is an address of the network, and there is one way to write it. */
const NUMBER = /(?:^|\.)(?:\d+|0x[\da-f]*)\.?(?::\d+)?$/
const NETWORK = /^(?:(?:0|[1-9]\d{0,2})\.){3}(?:0|[1-9]\d{0,2})(?::\d+)?$/

/** What a person must see before they go: the host, or who a mail is for. `null` when there is none. */
export function hostOf(href: string): string | null {
  const mail = MAIL.exec(href)?.[1]
  if (mail !== undefined) return mail
  const host = WEB.exec(href)?.[1]?.toLowerCase()
  return host === undefined || (NUMBER.test(host) && !NETWORK.test(host)) ? null : host
}

/** The address when a tap may offer to open it, else `null`: only the web and mail, and only what can be read whole. */
export function safeHref(raw: string): string | null {
  const href = raw.trim()
  return !REFUSED.test(href) && hostOf(href) !== null ? href : null
}
