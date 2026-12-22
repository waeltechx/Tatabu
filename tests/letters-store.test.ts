/** Cover letters as the app stores them: the list, deleting with undo, and the PDF in the job's folder. */
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_JOB } from '@shared/applications'
import { documentFilename } from '@shared/documents'
import { openDatabase, type Db } from '../src/main/db/open'

const env = vi.hoisted(() => ({ db: null as unknown, root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => '' }, BrowserWindow: class {}, safeStorage: {}, shell: {}, net: {} }))
vi.mock('../src/main/services', () => ({ getDb: () => env.db, dataFolder: () => env.root, getSecrets: () => ({}) }))

const { createApplication, editApplication, listFiles } = await import('../src/main/applications')
const { enclosureOptions, letterList, letterState, removeLetter, saveLetter } = await import('../src/main/letters')
const { storePdf } = await import('../src/main/documents')
const { getDocument } = await import('../src/main/repo/documents')

const PDF = new TextEncoder().encode('%PDF-1.4 test')
let app = ''
const folder = (): string =>
  join(
    env.root,
    readdirSync(env.root).find((n) => n !== '_Library')!
  )
const pdfFor = (person: string, language = 'en'): ReturnType<typeof storePdf> =>
  storePdf(
    app,
    'cover_letter',
    language,
    documentFilename({ label: 'Cover Letter', person, company: 'Nordlicht', jobTitle: 'Engineer' }),
    PDF,
    letterState(app, language)
  )

beforeEach(() => {
  env.db = openDatabase(':memory:')
  env.root = mkdtempSync(join(tmpdir(), 'tatabu-letters-'))
  app = createApplication(
    { ...EMPTY_JOB, company: 'Nordlicht', jobTitle: 'Engineer', status: 'saved', rawText: '' } as never,
    []
  ).id
})
afterEach(() => {
  ;(env.db as Db).close()
  rmSync(env.root, { recursive: true, force: true })
})

describe('stored cover letters', () => {
  it('are listed with their job, their length and their PDF', () => {
    saveLetter(app, { ...letterState(app, 'en'), body: 'Dear Ms Weber, hello.' })
    saveLetter(app, letterState(app, 'ar'))
    const { fileId, filename } = pdfFor('Lina Haddad')
    const en = letterList().find((l) => l.language === 'en')!
    expect(letterList(app)).toHaveLength(2)
    expect(en).toMatchObject({ company: 'Nordlicht', jobTitle: 'Engineer', words: 4, pdfOutdated: false })
    expect(en.file).toEqual({ id: fileId, filename, missing: false })
    // Written long before the last change: the list says so.
    utimesSync(join(folder(), filename), new Date(2020, 1, 1), new Date(2020, 1, 1))
    expect(letterList(app).find((l) => l.language === 'en')!.pdfOutdated).toBe(true)
  })

  it('are deleted with their PDF and come back whole', () => {
    saveLetter(app, { ...letterState(app, 'en'), body: 'Hello' })
    const { fileId, filename } = pdfFor('Lina Haddad')
    const gone = removeLetter(app, 'en')
    expect(letterList(app)).toEqual([])
    expect(gone.files).toEqual([])
    expect(letterState(app, 'en').body).toBe('')
    // Until the time to undo is over the file waits where it was, also in a renamed folder.
    editApplication(app, { company: 'Nordlicht AG' })
    expect(existsSync(gone.path()!)).toBe(true)
    gone.restore()
    expect(letterState(app, 'en').body).toBe('Hello')
    expect(letterList(app)[0]!.file).toEqual({ id: fileId, filename, missing: false })
    expect(listFiles(app)[0]!.missing).toBe(false)
  })

  it('are deleted without a PDF too', () => {
    saveLetter(app, { ...letterState(app, 'en'), body: 'Hello' })
    const gone = removeLetter(app, 'en')
    expect(gone.path()).toBeNull()
    gone.restore()
    expect(letterState(app, 'en').body).toBe('Hello')
  })
})

describe('saving a document as PDF again', () => {
  it('replaces the file, also when its name changed', () => {
    const first = pdfFor('Lina')
    expect(pdfFor('Lina').fileId).toBe(first.fileId)
    const renamed = pdfFor('Lina Haddad')
    expect(renamed.fileId).toBe(first.fileId)
    expect(renamed.filename).toBe('Cover Letter – Lina Haddad – Nordlicht – Engineer.pdf')
    expect(readdirSync(folder())).toEqual([renamed.filename])
    expect(getDocument(env.db as Db, app, 'cover_letter', 'en')?.fileId).toBe(first.fileId)
  })

  it('never overwrites another file with the same name', () => {
    const en = pdfFor('Lina', 'en')
    const ar = pdfFor('Lina', 'ar')
    expect(ar.fileId).not.toBe(en.fileId)
    expect(readdirSync(folder())).toHaveLength(2)
    expect(pdfFor('Lina', 'ar').fileId).toBe(ar.fileId)
    expect(readdirSync(folder())).toHaveLength(2)
  })

  it('offers the CV as an enclosure by what it is, not by its file name', () => {
    storePdf(app, 'cv', 'en', 'CV – Lina – Nordlicht – Engineer.pdf', PDF, {})
    expect(enclosureOptions(app).map((o) => o.label)).toEqual(['CV'])
  })
})
