/** One way to delete everywhere: do it at once and offer Undo in the toast, instead of asking first. */
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { UndoToken } from '@shared/documents'
import { invoke, useErrorToast } from './api'

/** A toast with an Undo button. */
export function useUndoToast(): (message: string, undo: () => void) => void {
  const { t } = useTranslation()
  return (message, undo) => {
    toast(message, { duration: 10_000, action: { label: t('common.undo'), onClick: undo } })
  }
}

/** The Undo toast for something the main process deleted; `after` refreshes the screen once it is back. */
export function useDeletedToast(): (message: string, token: UndoToken, after: () => void) => void {
  const onError = useErrorToast()
  const show = useUndoToast()
  return (message, token, after) => show(message, () => void invoke('undo:delete', token).then(after).catch(onError))
}
