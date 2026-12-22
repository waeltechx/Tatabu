import { afterEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_JOB } from '@shared/applications'
import { documentFilename, sameFilename } from '@shared/documents'
import { openDatabase, type Db } from '../src/main/db/open'
import {
  getFileRow,
  insertApplication,
  insertFileRow,
  listFileRows,
  putBackFileRow,
  takeFileRow,
  takenPath,
  updateApplication
} from '../src/main/repo/applications'
import { getDocument, listDocuments, saveDocument, takeDocument } from '../src/main/repo/documents'
import { addLibraryFile, getLibraryRow, takeLibraryRow } from '../src/main/repo/library'
import { flushDeletes, hasHeldDeletes, holdDelete, UNDO_MS, undoDelete } from '../src/main/undo'

const newApp = (db: Db, company: string): string =>
  insertApplication(db, { ...EMPTY_JOB, company, jobTitle: 'Engineer', status: 'saved', rawText: '' } as never, company).id

describe('undoing a delete', () => {
  afterEach(async () => {
    vi.useRealTimers()
    await flushDeletes()
  })

  it('trashes the file only when the time to undo is over', async () => {
    vi.useFakeTimers()
    const restore = vi.fn()
    const commit = vi.fn()
    const token = holdDelete({ restore, commit })
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1)
    expect(commit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(commit).toHaveBeenCalledOnce()
    expect(() => undoDelete(token)).toThrow('UNDO_EXPIRED')
    expect(restore).not.toHaveBeenCalled()
  })

  it('never trashes a file whose delete was undone', async () => {
    vi.useFakeTimers()
    const restore = vi.fn()
    const commit = vi.fn()
    undoDelete(holdDelete({ restore, commit }))
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2)
    expect(restore).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
  })

  it('finishes every waiting delete on quit, even when one file is locked', async () => {
    const ok = vi.fn()
    holdDelete({ restore: vi.fn(), commit: () => Promise.reject(new Error('locked')) })
    holdDelete({ restore: vi.fn(), commit: ok })
    expect(hasHeldDeletes()).toBe(true)
    await flushDeletes()
    expect(ok).toHaveBeenCalledOnce()
    expect(hasHeldDeletes()).toBe(false)
  })

  it('puts a letter back with its PDF, also after the folder was renamed', () => {
    const db = openDatabase(':memory:')
    const app = newApp(db, 'Nordlicht')
    const file = insertFileRow(db, {
      applicationId: app,
      type: 'cover_letter',
      relPath: 'Nordlicht/Letter.pdf',
      filename: 'Letter.pdf'
    })
    saveDocument(db, { applicationId: app, kind: 'cover_letter', language: 'en', data: { body: 'Hello' }, fileId: file.id })
    saveDocument(db, { applicationId: app, kind: 'cover_letter', language: 'ar', data: { body: 'مرحبا' } })

    const pdf = takeFileRow(db, file.id)
    const putBack = takeDocument(db, app, 'cover_letter', 'en')
    expect(listDocuments(db, 'cover_letter', app).map((d) => d.language)).toEqual(['ar'])
    expect(listFileRows(db, app)).toEqual([])

    updateApplication(db, app, { company: 'Nordlicht AG' }, 'Nordlicht AG')
    expect(takenPath(db, pdf)).toBe('Nordlicht AG/Letter.pdf')
    // A new letter started in the meantime makes way for the one being put back.
    saveDocument(db, { applicationId: app, kind: 'cover_letter', language: 'en', data: { body: 'New' } })
    putBack()
    putBackFileRow(db, pdf)
    const back = getDocument<{ body: string }>(db, app, 'cover_letter', 'en')
    expect(back?.data.body).toBe('Hello')
    expect(back?.fileId).toBe(file.id)
    expect(getFileRow(db, file.id).relPath).toBe('Nordlicht AG/Letter.pdf')
    expect(listDocuments(db, 'cover_letter', app)).toHaveLength(2)
  })

  it('lists the letters of all applications or of one', () => {
    const db = openDatabase(':memory:')
    const [a, b] = [newApp(db, 'A'), newApp(db, 'B')]
    for (const id of [a, b]) saveDocument(db, { applicationId: id, kind: 'cover_letter', language: 'en', data: {} })
    saveDocument(db, { applicationId: a, kind: 'cv', language: 'en', data: {} })
    expect(listDocuments(db, 'cover_letter')).toHaveLength(2)
    expect(listDocuments(db, 'cover_letter', b).map((d) => d.applicationId)).toEqual([b])
  })

  it('puts a library document back and links the master CV to it again', () => {
    const db = openDatabase(':memory:')
    const { id } = addLibraryFile(db, { label: 'CV', kind: 'cv_source', filename: 'cv.pdf', relPath: '_Library/cv.pdf' })
    db.prepare('UPDATE cv_master SET source_file_id = ? WHERE id = 1').run(id)
    const taken = takeLibraryRow(db, id)
    const source = (): unknown =>
      (db.prepare('SELECT source_file_id AS s FROM cv_master WHERE id = 1').get() as { s: unknown }).s
    expect(source()).toBeNull()
    taken.putBack()
    expect(getLibraryRow(db, id).filename).toBe('cv.pdf')
    expect(source()).toBe(id)
  })
})

describe('document file names', () => {
  it('say what it is, whose, and for which job', () => {
    expect(
      documentFilename({
        label: 'Cover Letter',
        person: 'Lina Haddad',
        company: 'Nordlicht GmbH',
        jobTitle: 'Frontend Engineer (m/w/d)'
      })
    ).toBe('Cover Letter – Lina Haddad – Nordlicht GmbH – Frontend Engineer (m w d).pdf')
    expect(documentFilename({ label: 'CV', person: 'Lina Haddad', language: 'Français' })).toBe(
      'CV – Lina Haddad – Français.pdf'
    )
    expect(documentFilename({ label: '', person: '' })).toBe('Document.pdf')
  })

  it('cut long names at a word', () => {
    const name = documentFilename({
      label: 'CV',
      person: 'Lina Haddad',
      company: 'Institute for Hydraulic Engineering and Water Resources Management',
      jobTitle: 'Research Associate in Hydraulic Engineering and River Restoration, 75%'
    })
    expect(name).toBe(
      'CV – Lina Haddad – Institute for Hydraulic Engineering – Research Associate in Hydraulic Engineering.pdf'
    )
  })

  it('know their own name with a number added', () => {
    expect(sameFilename('CV – Lina (2).pdf', 'CV – Lina.pdf')).toBe(true)
    expect(sameFilename('CV – Lina.pdf', 'CV – Lina – Nordlicht.pdf')).toBe(false)
  })
})
