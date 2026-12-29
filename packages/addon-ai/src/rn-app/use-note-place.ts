/** use-note-place — what the notes of the app must know of where they are read: a browser, a viewer that can pick. */
import { createContext, useContext } from 'react'
import { Platform } from 'react-native'
import type { NotePlace } from './chat-notes.js'

/** Whether the list of who answers can be opened now. */
export const CanPickContext = createContext(false)

export const notePlace = (canPick: boolean): NotePlace => ({
  onWeb: Platform.OS === 'web',
  canPick,
})

export function useNotePlace(): NotePlace {
  return notePlace(useContext(CanPickContext))
}
