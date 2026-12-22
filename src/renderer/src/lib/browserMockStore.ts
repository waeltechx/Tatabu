/** Dev-only: what several browser mocks share: the application files and the deletes that can be undone. */
import { fileKind, type AppFile, type FileType } from '@shared/applications'

export const mockFiles = new Map<string, AppFile[]>()

export const mockFile = (applicationId: string, filename: string, type: FileType, size = 120_000): AppFile => ({
  id: `file_${Math.random().toString(36).slice(2, 10)}`,
  applicationId,
  type,
  filename,
  kind: fileKind(filename),
  size,
  missing: false,
  dateAdded: new Date().toISOString()
})

const held = new Map<string, () => void>()

export function holdMock(restore: () => void): string {
  const id = Math.random().toString(36).slice(2)
  held.set(id, restore)
  return id
}

export function undoMock(id: string): void {
  const restore = held.get(id)
  if (!restore) throw new Error('UNDO_EXPIRED')
  held.delete(id)
  restore()
}
