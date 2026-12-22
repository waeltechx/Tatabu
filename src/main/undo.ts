/**
 * Deletes that can be taken back. The record goes at once; the file stays where it is until the
 * time to undo is over (or the app closes), and only then moves to the system trash.
 */
import { randomUUID } from 'node:crypto'

export interface HeldDelete {
  /** Puts the record back. */
  restore: () => void
  /** Moves the file to the trash. */
  commit: () => Promise<void> | void
}

/** Longer than the toast shows, which also waits while the pointer is on it. */
export const UNDO_MS = 60_000

const held = new Map<string, HeldDelete & { timer: ReturnType<typeof setTimeout> }>()

async function finish(id: string): Promise<void> {
  const entry = held.get(id)
  if (!entry) return
  held.delete(id)
  clearTimeout(entry.timer)
  try {
    await entry.commit()
  } catch {
    // Locked or already gone: the record is deleted, the file just stays in the folder.
  }
}

/** Holds a delete and returns the token that undoes it. */
export function holdDelete(entry: HeldDelete): string {
  const id = randomUUID()
  held.set(id, { ...entry, timer: setTimeout(() => void finish(id), UNDO_MS) })
  return id
}

export function undoDelete(id: string): void {
  const entry = held.get(id)
  if (!entry) throw new Error('UNDO_EXPIRED')
  held.delete(id)
  clearTimeout(entry.timer)
  entry.restore()
}

export const hasHeldDeletes = (): boolean => held.size > 0

/** Finishes every held delete now: before quitting, moving the documents folder or a backup. */
export async function flushDeletes(): Promise<void> {
  await Promise.all([...held.keys()].map(finish))
}
