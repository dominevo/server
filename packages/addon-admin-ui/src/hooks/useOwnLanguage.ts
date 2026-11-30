/**
 * The signed-in user's profile language (`auth.me.language`) and the one write
 * (`auth.setOwnLanguage`). `null` = Automatic, follow the browser.
 * `useApplyUiLanguage` (mounted once in the shell) switches i18next live
 * whenever the resolved language changes - no reload.
 */
import { useEffect } from 'react'
import type { Locale } from '@dominevo/types'
import { trpc } from '@dominevo/ui-library'

import i18n from '../i18n'
import { switchUiLanguage } from '../i18n/framework-catalogs'
import { browserLanguage, resolveUiLanguage } from '../lib/ui-language'

export interface OwnLanguageState {
  /** `undefined` until `auth.me` answered; `null` = Automatic. */
  readonly language: Locale | null | undefined
  readonly saving: boolean
  readonly error: string | null
  readonly setLanguage: (language: Locale | null) => Promise<void>
}

export function useOwnLanguage(): OwnLanguageState {
  const utils = trpc.useUtils()
  const me = trpc.auth.me.useQuery(undefined, { staleTime: 60_000 })
  const mutation = trpc.auth.setOwnLanguage.useMutation()
  const language =
    me.data === undefined || me.data === null ? undefined : (me.data.language ?? null)

  return {
    language,
    saving: mutation.isPending,
    error: mutation.error?.message ?? null,
    setLanguage: async (next) => {
      await mutation.mutateAsync({ language: next })
      await utils.auth.me.invalidate()
    },
  }
}

export function useApplyUiLanguage(): void {
  const { language } = useOwnLanguage()
  useEffect(() => {
    if (language === undefined) return
    const target = resolveUiLanguage({ profile: language, browser: browserLanguage() })
    if (i18n.language !== target) void switchUiLanguage(target)
  }, [language])
}
