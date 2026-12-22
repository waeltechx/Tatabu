import { useEffect, useRef } from 'react'

export const isMac = /Mac/i.test(navigator.platform)
/** "Ctrl+S", or "⌘S" on a Mac: for button titles. */
export const shortcutLabel = (key: string): string => (isMac ? `⌘${key === 'Enter' ? '↵' : key}` : `Ctrl+${key}`)

/** Ctrl/⌘ + S anywhere on the screen. Goes by the key's place, so it works on an Arabic keyboard too. */
export function useSaveShortcut(save: () => void): void {
  const latest = useRef(save)
  useEffect(() => {
    latest.current = save
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.code !== 'KeyS') return
      e.preventDefault()
      if (!e.repeat) latest.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** Ctrl/⌘ + Enter inside an element: put it on `onKeyDown`. */
export function onCtrlEnter(run: () => void): (e: React.KeyboardEvent) => void {
  return (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.repeat) {
      e.preventDefault()
      run()
    }
  }
}
