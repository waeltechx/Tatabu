/** Types for generated documents (references, cover letters, CVs) shared by both processes. */
import type { Referee } from './settings'
import type { AppFile } from './applications'

export type DocKind = 'cv' | 'cover_letter' | 'reference'

/** The References page for one application. */
export interface ReferenceState {
  title: string
  /** Document language id (from the languages list). */
  language: string
  /** True when this application has its own referee list instead of the defaults. */
  custom: boolean
  referees: Referee[]
}

/** Part of a file name that Windows and macOS both accept. */
const namePart = (s: string): string =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Cuts at a word, so a long job title doesn't end in half a word. */
function shorten(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max + 1)
  const at = cut.lastIndexOf(' ')
  return (at > max / 2 ? cut.slice(0, at) : s.slice(0, max)).replace(/[\s,;:·–—(/-]+$/, '')
}

/** "Cover Letter – Lina Haddad – Nordlicht – Frontend Engineer.pdf": says what it is, whose, and for which job. */
export function documentFilename(p: {
  label: string
  person: string
  company?: string
  jobTitle?: string
  /** Named only when the label is not in the document's own language. */
  language?: string
}): string {
  const name = [
    namePart(p.label),
    shorten(namePart(p.person), 40),
    shorten(namePart(p.company ?? ''), 36),
    shorten(namePart(p.jobTitle ?? ''), 44),
    namePart(p.language ?? '')
  ]
    .filter(Boolean)
    .join(' – ')
    .replace(/[. ]+$/, '')
  return `${name || 'Document'}.pdf`
}

/** The same name, apart from the " (2)" a taken name gets. */
export function sameFilename(actual: string, wanted: string): boolean {
  const plain = (n: string): string =>
    n
      .replace(/\.pdf$/i, '')
      .replace(/ \(\d+\)$/, '')
      .toLocaleLowerCase()
  return plain(actual) === plain(wanted)
}

/** A delete that can be taken back: the token to pass to `undo:delete`. */
export type UndoToken = string

export interface SavedPdf {
  files: AppFile[]
  /** The file that was written. */
  fileId: string
  filename: string
}
