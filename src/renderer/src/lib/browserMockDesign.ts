/**
 * Dev-only: master CV, "My design" and cover letter channels for the browser mock.
 * The design is really measured (the same shared code the app runs), so the compare
 * screen can be worked on in a browser tab with any PDF.
 */
import type { IpcArgs, IpcChannel, IpcResult } from '@shared/ipc'
import { buildClone } from '@shared/clone/build'
import type { DesignDraft, DesignSource, DesignState } from '@shared/design'
import { documentFilename } from '@shared/documents'
import { EMPTY_LETTER, layoutFor, wordCount, type LetterState, type LetterSummary } from '@shared/letter'
import { cleanRawPages } from '@shared/pdf/clean'
import { EMPTY_TAILOR, type CvTailorState } from '@shared/tailor'
import { DEMO_MASTER, demoLetter, demoTailor } from './browserMockShowcase'
import { holdMock, mockFile, mockFiles } from './browserMockStore'

type Handlers = { [C in IpcChannel]?: (...args: IpcArgs<C>) => IpcResult<C> | Promise<IpcResult<C>> }

/** Lets the person pick a PDF from disk, or takes one put on `window.__devPdf` from the console. */
function pickPdf(): Promise<DesignSource | null> {
  const preset = (window as unknown as { __devPdf?: DesignSource }).__devPdf
  if (preset) return Promise.resolve(preset)
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/pdf'
    input.onchange = async () => {
      const file = input.files?.[0]
      resolve(file ? { filename: file.name, data: new Uint8Array(await file.arrayBuffer()) } : null)
    }
    input.oncancel = () => resolve(null)
    input.click()
  })
}

export function createDesignMocks(): Handlers {
  let draft: DesignDraft | null = null
  let saved: DesignDraft | null = null
  const state = (): DesignState => ({ draft, saved })
  const letters = new Map<string, LetterState>()
  const letterPdfs = new Map<string, string>()
  const changed = new Map<string, string>()
  const cvs = new Map<string, CvTailorState>()
  // `?demo` fills the master CV, and a few applications come already tailored.
  const demo = new URLSearchParams(location.search).has('demo')
  const JOBS: Record<string, [company: string, jobTitle: string]> = {
    app_demo0: ['Nordlicht GmbH', 'Frontend Engineer'],
    app_demo5: ['شركة المدار', 'مطوّر واجهات']
  }
  if (demo) {
    for (const key of ['app_demo0:en', 'app_demo5:ar']) {
      const [id, language] = key.split(':') as [string, string]
      const l = demoLetter(id, language)
      if (l) letters.set(key, l)
      changed.set(key, new Date().toISOString())
    }
  }
  const store = (id: string, s: LetterState): LetterState => {
    letters.set(`${id}:${s.language}`, s)
    changed.set(`${id}:${s.language}`, new Date().toISOString())
    return s
  }
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  return {
    'cv:get': () =>
      demo
        ? { cv: DEMO_MASTER, source: { id: 'lib_cv', filename: 'Omar_Haddad_CV.pdf' }, unread: false, updatedAt: new Date().toISOString(), warnings: [] }
        : { cv: null, source: null, unread: false, updatedAt: '', warnings: [] },
    'design:get': state,
    'design:pick': pickPdf,
    'design:masterPdf': () => null,
    'design:read': (input) => {
      const raw = input.ai ? null : cleanRawPages(input.layout)
      const measured = raw ? buildClone(raw) : null
      // The vision model is not available in a browser tab.
      if (!measured) throw new Error('AI_NO_VISION')
      draft = {
        html: '',
        css: '',
        layout: measured.doc,
        sourceName: input.filename,
        pages: input.pages,
        photo: '',
        photoBox: null,
        found: [],
        differences: [],
        round: 1,
        feedback: [],
        updatedAt: new Date().toISOString()
      }
      return state()
    },
    'design:photo': state,
    'design:save': () => {
      saved = draft ?? saved
      draft = null
      return state()
    },
    'design:recheck': () => {
      draft = saved
      return state()
    },
    'design:discard': () => {
      draft = null
      return state()
    },
    'design:remove': () => {
      saved = null
      return state()
    },
    // Tailoring needs the AI, so the browser only keeps the user's choices.
    'cvs:get': (id, language) =>
      cvs.get(`${id}:${language}`) ?? (demo ? demoTailor(id, language) : null) ?? { ...EMPTY_TAILOR, language },
    'cvs:tailor': (id, s) => {
      const made = demo ? demoTailor(id, s.language) : null
      if (!made) throw new Error('AI_NO_KEY')
      const next = { ...made, look: s.look, highlight: s.highlight }
      cvs.set(`${id}:${s.language}`, next)
      return next
    },
    'cvs:restore': (id, s) => {
      cvs.set(`${id}:${s.language}`, s)
      return s
    },
    'cvs:save': (id, s) => {
      const next = { ...EMPTY_TAILOR, ...cvs.get(`${id}:${s.language}`), ...s } as CvTailorState
      cvs.set(`${id}:${next.language}`, next)
      return next
    },
    'letter:options': () => [],
    'letter:get': (id, language) =>
      letters.get(`${id}:${language}`) ?? {
        ...EMPTY_LETTER,
        language,
        layout: layoutFor(language, language === 'ar' ? 'rtl' : 'ltr'),
        recipient: 'Anna Weber\nNordlicht GmbH\nSeidlstraße 3\n80335 Munich'
      },
    'letter:save': store,
    'letter:list': (only) =>
      [...letters.entries()]
        .map(([key, s]): LetterSummary => {
          const id = key.slice(0, key.lastIndexOf(':'))
          const file = (mockFiles.get(id) ?? []).find((f) => f.id === letterPdfs.get(key))
          return {
            applicationId: id,
            company: JOBS[id]?.[0] ?? '',
            jobTitle: JOBS[id]?.[1] ?? '',
            language: s.language,
            subject: s.subject,
            words: wordCount(s.body),
            updatedAt: changed.get(key) ?? '',
            file: file ? { id: file.id, filename: file.filename, missing: false } : null,
            pdfOutdated: !!file && (changed.get(key) ?? '') > file.dateAdded
          }
        })
        .filter((l) => !only || l.applicationId === only),
    'letter:delete': (id, language) => {
      const key = `${id}:${language}`
      const letter = letters.get(key)
      const files = mockFiles.get(id) ?? []
      letters.delete(key)
      mockFiles.set(
        id,
        files.filter((f) => f.id !== letterPdfs.get(key))
      )
      return {
        files: mockFiles.get(id) ?? [],
        undo: holdMock(() => {
          if (letter) letters.set(key, letter)
          mockFiles.set(id, files)
        })
      }
    },
    'letter:prepare': async (id, s) => {
      await wait(500)
      return store(id, {
        ...s,
        questions: ['Which project are you most proud of?', 'When could you start?'],
        answers: ['', ''],
        subjects: ['Application for the open position', 'Your opening'],
        subject: s.subject || 'Application for the open position'
      })
    },
    // Writing needs the AI: the browser brings the demo letter, or an invented one.
    'letter:generate': async (id, s) => {
      await wait(900)
      const made = demoLetter(id, s.language)
      const body = made?.body ?? 'Dear Hiring Team,\n\nThis is an invented letter for the browser preview.\n\nKind regards,'
      return store(id, { ...s, body, generatedAt: new Date().toISOString(), date: new Date().toISOString().slice(0, 10) })
    },
    'letter:keep': (id, s, itemId) => store(id, { ...s, warnings: s.warnings.filter((w) => w.itemId !== itemId) }),
    'letter:prompt': () => 'Write a cover letter.',
    'letter:print': async (id, s) => {
      await wait(400)
      const key = `${id}:${s.language}`
      store(id, s)
      const filename = documentFilename({
        label: s.language === 'ar' ? 'رسالة تقديم' : 'Cover Letter',
        person: 'Omar Haddad',
        company: JOBS[id]?.[0],
        jobTitle: JOBS[id]?.[1]
      })
      const file = mockFile(id, filename, 'cover_letter')
      mockFiles.set(id, [...(mockFiles.get(id) ?? []).filter((f) => f.id !== letterPdfs.get(key)), file])
      letterPdfs.set(key, file.id)
      return { files: mockFiles.get(id) ?? [], fileId: file.id, filename }
    },
    'cvs:print': async (id, s) => {
      await wait(400)
      cvs.set(`${id}:${s.language}`, s)
      const filename = documentFilename({ label: 'CV', person: 'Omar Haddad', company: JOBS[id]?.[0], jobTitle: JOBS[id]?.[1] })
      const file = mockFile(id, filename, 'cv')
      mockFiles.set(id, [...(mockFiles.get(id) ?? []).filter((f) => f.type !== 'cv'), file])
      return { files: mockFiles.get(id) ?? [], fileId: file.id, filename }
    }
  }
}
