/**
 * A step sentence with its parts told apart: device names carry the strongest
 * text, filled-in values are semibold, the template words stay muted.
 */

import type { SentenceToken } from './command-phrase'

const TOKEN_CLASS: Readonly<Record<SentenceToken['kind'], string>> = {
  text: 'text-foreground-muted',
  device: 'font-semibold text-foreground',
  value: 'font-semibold',
}

export function SentenceText({ tokens }: { readonly tokens: readonly SentenceToken[] }) {
  return (
    <>
      {tokens.map((token, i) => (
        <span
          key={`${String(i)}-${token.kind}`}
          data-token={token.kind}
          className={TOKEN_CLASS[token.kind]}
        >
          {token.text}
        </span>
      ))}
    </>
  )
}
