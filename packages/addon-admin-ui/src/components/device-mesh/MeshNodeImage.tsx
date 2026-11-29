/**
 * The product picture of a mesh node, from its hub-relative `imageRef`. A node with no
 * picture, or one that fails to load, shows a neutral chip icon instead.
 */
import { hubPath } from '@dominevo/ui-library'
import { Cpu } from 'lucide-react'
import { useState } from 'react'

const BOX = { sm: 'h-8 w-8', lg: 'h-28 w-28' } as const
const ICON = { sm: 'h-4 w-4', lg: 'h-10 w-10' } as const

export function MeshNodeImage({
  imageRef,
  alt,
  size,
}: {
  readonly imageRef: string | null | undefined
  readonly alt: string
  readonly size: keyof typeof BOX
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = imageRef ?? null
  const showImage = src !== null && failed !== src
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border-subtle bg-surface ${BOX[size]}`}
    >
      {showImage ? (
        <img
          src={hubPath(src)}
          alt={alt}
          loading="lazy"
          className="h-full w-full object-contain"
          onError={() => setFailed(src)}
        />
      ) : (
        <Cpu className={`${ICON[size]} text-foreground-subtle`} aria-hidden />
      )}
    </span>
  )
}
