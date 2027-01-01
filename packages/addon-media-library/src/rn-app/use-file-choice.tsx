/**
 * use-file-choice — what a page of files holds of a choice: the ticked files, the options of one,
 * and the confirmation of what goes to the bin. Nothing moves from here: the confirmation does.
 */
import React, { useState } from 'react'
import type { MediaTitleFile } from '@dominevo/types'
import { MediaBinSheet } from './components/MediaBinSheet.js'
import { MediaFileRow, MediaSelectionBar } from './components/MediaFileRows.js'
import { MediaWatchSheet, type MediaWatchTarget } from './components/MediaWatchSheet.js'
import { chosenBytes, fileLabel, lesserCopies, toggled, type EpisodeTitles } from './media-files.js'
import { useMediaT } from './use-media-t.js'

const NONE: ReadonlySet<string> = new Set()

interface Target {
  /** `null`: every file of the title. */
  readonly fileIds: readonly string[] | null
}

export interface FileChoice {
  readonly rows: React.JSX.Element
  /** The bar of the choice, while there is one. */
  readonly bar: React.JSX.Element | null
  /** The sheets: a file's options and the confirmation. */
  readonly sheets: React.JSX.Element
  readonly binAll: () => void
}

export interface FileChoiceInput {
  readonly itemId: string
  readonly files: readonly MediaTitleFile[]
  readonly titles: EpisodeTitles
  /** Told apart among these (every file of the title, when a page shows a part). */
  readonly all: readonly MediaTitleFile[]
}

export function useFileChoice({ itemId, files, titles, all }: FileChoiceInput): FileChoice {
  const t = useMediaT()
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
  const [options, setOptions] = useState<MediaWatchTarget | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  // a file that left the list is no longer chosen
  const ticked = new Set(files.filter((file) => chosen?.has(file.id)).map((file) => file.id))
  const copies = lesserCopies(all)
  const openOptions = (file: MediaTitleFile): void =>
    setOptions({
      title: fileLabel(file, titles),
      actions: [],
      onPick: () => undefined,
      sections: [
        {
          id: 'file',
          entries: [
            {
              id: 'bin',
              icon: 'trash-2',
              label: t('media.files.toBin'),
              onPress: () => setTarget({ fileIds: [file.id] }),
            },
            {
              id: 'choose',
              icon: 'check',
              label: t('media.files.choose'),
              onPress: () => setChosen(new Set([file.id])),
            },
          ],
        },
      ],
    })
  const rows = (
    <>
      {files.map((file, index) => (
        <MediaFileRow
          key={file.id}
          file={file}
          label={fileLabel(file, titles)}
          copy={copies.has(file.id)}
          selecting={chosen !== null}
          chosen={ticked.has(file.id)}
          last={index === files.length - 1}
          onToggle={() => setChosen((held) => toggled(held ?? NONE, file.id))}
          onChoose={() => setChosen(new Set([file.id]))}
          onOptions={() => openOptions(file)}
        />
      ))}
    </>
  )
  return {
    rows,
    bar:
      chosen === null ? null : (
        <MediaSelectionBar
          count={ticked.size}
          bytes={chosenBytes(files, ticked)}
          onCancel={() => setChosen(null)}
          onBin={() => setTarget({ fileIds: [...ticked] })}
        />
      ),
    sheets: (
      <>
        <MediaWatchSheet target={options} onClose={() => setOptions(null)} />
        {target === null ? null : (
          <MediaBinSheet
            itemId={itemId}
            fileIds={target.fileIds}
            titles={titles}
            all={all}
            onClose={() => setTarget(null)}
            onMoved={() => setChosen(null)}
          />
        )}
      </>
    ),
    binAll: () => setTarget({ fileIds: null }),
  }
}
