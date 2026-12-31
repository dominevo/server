/** Whether a modal of this app is over the page: what is under it can send nothing. */
import { createContext, useContext } from 'react'

export const CoveredContext = createContext(false)

export const useCovered = (): boolean => useContext(CoveredContext)
