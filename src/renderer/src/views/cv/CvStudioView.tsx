import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Download,
  ExternalLink,
  FolderOpen,
  LoaderCircle,
  Plus,
  RotateCcw,
  ShieldCheck,
  TriangleAlert
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/cn'
import { textWriter, type ProviderId } from '@shared/ai'
import { languageCode } from '@shared/docs/common'
import { atsCvDoc } from '@shared/docs/cv'
import { myDesignDoc } from '@shared/design'
import {
  allItems,
  CV_SECTION_KEYS,
  applyChoices,
  cvLabels,
  describeSource,
  resolveCv,
  type CvChange,
  type CvSectionKey,
  type CvTailorState,
  type TailoredCv,
  type TItem
} from '@shared/tailor'
import { EMPTY_PROFILE } from '@shared/profile'
import type { DocLanguage } from '@shared/settings'
import { errorCode, invoke, useAiErrorToast, useErrorToast, useLanguages, useSettings } from '@/lib/api'
import { appKeys, useFiles } from '@/lib/apps'
import { docKeys, useProfile } from '@/lib/docs'
import type { LayoutProblem } from '@/lib/layoutCheck'
import { onCtrlEnter, shortcutLabel, useSaveShortcut } from '@/lib/shortcuts'
import { useUndoToast } from '@/lib/undo'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button, FieldLabel, Tabs } from '@/components/ui'
import { MicButton } from '@/components/MicButton'
import { DocPreview } from '@/components/docs/DocPreview'
import { AppPicker, NoApplications, useChosenApp } from '@/components/docs/AppPicker'
import { FactWarnings, showField, type WarningGroup } from '@/components/docs/FactWarnings'
import { designKey } from './TeachDesignView'

const areaClass =
  'w-full resize-y rounded-card border-ui border-soft bg-field px-2.5 py-1.5 text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-muted focus:border-strong'

const cardClass = 'min-w-0 rounded-card border-ui border-strong bg-surface'

function langMeta(l: DocLanguage | undefined): { code: string; dir: 'ltr' | 'rtl' } {
  return l ? { code: languageCode(l), dir: l.dir } : { code: 'en', dir: 'ltr' }
}

/** Small drawing of each look, as in the mockup. */
function LookThumb({ side }: { side?: boolean }) {
  return (
    <div className="flex h-12 gap-1 overflow-hidden rounded-[4px] border border-[#cfccc3] bg-white p-1.5">
      {side && <div className="w-[26%] rounded-[2px] bg-[#28406b]" />}
      <div className="flex flex-1 flex-col gap-1">
        <i className={cn('block h-1 w-[60%] rounded-full', side ? 'bg-[#28406b]' : 'bg-[#202329]')} />
        {[100, 80, 100, 70].map((w, i) => (
          <i key={i} className="block h-[3px] rounded-full bg-[#d9d6cd]" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  )
}

/** One change: what it was, what it is now, where it came from, and two plain buttons to decide. */
function ChangeCard({
  change,
  before,
  after,
  source,
  on,
  onChoose,
  onPoint
}: {
  change: CvChange
  /** What the CV said, or the order it had. */
  before: string
  after: string
  source: string
  on: boolean
  onChoose: (on: boolean) => void
  /** The pointer or the keyboard is on this card: the page shows the place. */
  onPoint: (inside: boolean) => void
}) {
  const { t } = useTranslation()
  const leftOut = change.kind === 'left_out'
  const moved = change.kind === 'reordered'
  const title = t(`cvStudio.chg.${change.kind}.${change.target}`)
  const [yes, no] = leftOut
    ? ['leaveOut', 'putBack']
    : change.id === 'order:sections'
      ? ['move', 'stay']
      : ['keep', 'undo']
  const choice = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={on === value}
      onClick={() => onChoose(value)}
      className={cn(
        'h-6 cursor-pointer rounded-[5px] px-2 text-[11.5px]',
        on === value ? 'bg-ink font-semibold text-surface' : 'font-medium text-muted hover:text-ink'
      )}
    >
      {t(`cvStudio.choice.${label}`)}
    </button>
  )
  return (
    <div
      onMouseEnter={() => onPoint(true)}
      onMouseLeave={() => onPoint(false)}
      onFocus={() => onPoint(true)}
      onBlur={() => onPoint(false)}
      className={cn('rounded-card border-ui px-3 py-2 hover:border-strong', on ? 'border-soft bg-field' : 'border-soft bg-surface')}
    >
      <div className="flex items-start justify-between gap-2">
        <b className="pt-0.5 text-[12.5px] font-semibold">{title}</b>
        {change.revertible && (
          <div
            role="group"
            aria-label={title}
            className="flex shrink-0 rounded-[7px] border-ui border-soft bg-surface p-px"
          >
            {choice(true, yes!)}
            {choice(false, no!)}
          </div>
        )}
      </div>
      {moved ? (
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[12px]">
          {before && (
            <>
              <dt className="text-muted">{t('cvStudio.before')}</dt>
              <dd className="text-muted" dir="auto">
                {before}
              </dd>
            </>
          )}
          <dt className="font-medium">{on ? t('cvStudio.now') : t('cvStudio.suggested')}</dt>
          <dd dir="auto">{after}</dd>
        </dl>
      ) : (
        <>
          {before && (
            <p
              className={cn(
                'mt-1 text-[12px]',
                on ? 'text-muted line-through decoration-1' : leftOut && 'font-medium'
              )}
              dir="auto"
            >
              {before}
            </p>
          )}
          {after && (
            <p className={cn('mt-1 text-[12px]', !on && 'text-muted line-through decoration-1')} dir="auto">
              {after}
            </p>
          )}
        </>
      )}
      {source && !leftOut && !moved && <p className="mt-1 text-[11.5px] text-muted">{t('cvStudio.from', { src: source })}</p>}
      {!change.revertible && <p className="mt-1 text-[11.5px] text-muted">{t('cvStudio.cantUndo')}</p>}
    </div>
  )
}

/** Every line of the tailored CV as a field the user can change. */
function CvEditor({
  cv,
  original,
  edits,
  dir,
  onEdit
}: {
  cv: TailoredCv
  original: Map<string, string>
  edits: Record<string, string>
  dir: 'ltr' | 'rtl'
  onEdit: (id: string, text: string | null) => void
}) {
  const { t } = useTranslation()
  const field = (it: TItem, rows = 2) => (
    <textarea
      key={it.id}
      data-fact={it.id}
      dir={dir}
      rows={rows}
      value={edits[it.id] ?? it.text}
      onChange={(e) => onEdit(it.id, e.target.value === original.get(it.id) ? null : e.target.value)}
      className={cn(areaClass, typeof edits[it.id] === 'string' && '!border-strong')}
    />
  )
  const group = (title: string, children: React.ReactNode) => (
    <div className="flex flex-col gap-2">
      <div className="label-mono mt-2">{title}</div>
      {children}
    </div>
  )
  return (
    <div className="flex flex-col gap-1">
      {group(t('cvStudio.fields.headline'), field(cv.headline, 1))}
      {group(t('cvStudio.fields.summary'), field(cv.summary, 4))}
      {cv.experience.map((r) =>
        group(`${t('cvStudio.fields.role')} · ${r.title.text}`, [field(r.title, 1), ...r.bullets.map((b) => field(b))])
      )}
      {cv.education.length > 0 &&
        group(
          t('cvStudio.fields.education'),
          cv.education.flatMap((e) => [field(e.degree, 1), ...e.details.map((d) => field(d))])
        )}
      {cv.skills.length > 0 &&
        group(
          t('cvStudio.fields.skills'),
          <div className="grid grid-cols-2 gap-2">{cv.skills.map((s) => field(s, 1))}</div>
        )}
      {cv.languages.length > 0 &&
        group(
          t('cvStudio.fields.languages'),
          cv.languages.map((l) => field(l, 1))
        )}
      {[...cv.certificates, ...cv.projects].length > 0 &&
        group(
          t('cvStudio.fields.entries'),
          [...cv.certificates, ...cv.projects].flatMap((c) => [
            field(c.name, 1),
            ...(c.detail.text ? [field(c.detail)] : [])
          ])
        )}
      {cv.other.map((s) => group(s.title.text, [field(s.title, 1), ...s.lines.map((l) => field(l))]))}
    </div>
  )
}

export function CvStudioView() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const onError = useErrorToast()
  const onAiError = useAiErrorToast()
  const { app, apps, setApp, isPending } = useChosenApp()
  const { data: languages = [] } = useLanguages()
  const { data: settings } = useSettings()
  const { data: profile = EMPTY_PROFILE } = useProfile()
  const {
    data: masterState,
    error: masterError,
    refetch: refetchMaster
  } = useQuery({ queryKey: docKeys.master, queryFn: () => invoke('cv:get'), staleTime: 0 })
  const { data: designState } = useQuery({ queryKey: designKey, queryFn: () => invoke('design:get'), staleTime: 0 })
  const design = designState?.saved ?? null
  const { data: files = [] } = useFiles(app?.id)
  const undoToast = useUndoToast()
  const master = masterState?.cv ?? null

  const [active, setActive] = useState('')
  const [drafts, setDrafts] = useState<Record<string, CvTailorState>>({})
  const [tab, setTab] = useState<'setup' | 'changes' | 'edit'>('setup')
  const [busy, setBusy] = useState<'' | 'tailor' | 'print'>('')
  const [fixing, setFixing] = useState<string | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  /** The change the pointer is on. */
  const [pointed, setPointed] = useState<string | null>(null)
  /** Text that still overlaps something on the page after it was fitted. */
  const [problems, setProblems] = useState<LayoutProblem[]>([])
  const [lastFile, setLastFile] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Loading the saved draft failed: shown in place of the preview with a Retry, never an endless spinner. */
  const [draftError, setDraftError] = useState<unknown>(null)
  const [reload, setReload] = useState(0)
  // The newest drafts for code that runs later, and the application they belong to.
  const latest = useRef<Record<string, CvTailorState>>({})
  const appRef = useRef('')
  /** Choices not saved yet, each with its own application, so switching jobs never loses one. */
  const unsaved = useRef(new Map<string, { appId: string; state: CvTailorState }>())
  const timer = useRef(0)
  const appId = app?.id ?? ''

  const put = (id: string, state: CvTailorState): void => {
    latest.current = { ...latest.current, [id]: state }
    setDrafts(latest.current)
  }

  /** Saves what is waiting; the answer carries fresh warnings. */
  const flush = async (): Promise<void> => {
    window.clearTimeout(timer.current)
    const list = [...unsaved.current.values()]
    unsaved.current.clear()
    if (!list.length) return
    try {
      for (const x of list) {
        const saved = await invoke('cvs:save', x.appId, x.state)
        const cur = latest.current[saved.language]
        if (appRef.current === x.appId && cur) put(saved.language, { ...cur, warnings: saved.warnings })
      }
    } catch (err) {
      onError(err)
    } finally {
      if (!unsaved.current.size) setSaving(false)
    }
  }
  const flushRef = useRef(flush)
  useEffect(() => {
    flushRef.current = flush
  })
  useEffect(() => () => void flushRef.current(), [])

  // A new application: start from the language of its posting.
  useEffect(() => {
    if (!appId || !languages.length) return
    void flushRef.current()
    const match = languages.find((l) => languageCode(l) === app?.language) ?? languages[0]!
    appRef.current = appId
    latest.current = {}
    setDrafts({})
    setActive(match.id)
    setDraftError(null)
    setLastFile(null)
    setHighlight(null)
    setPointed(null)
    setTab('setup')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, languages.length])

  useEffect(() => {
    if (!appId || !active || appRef.current !== appId || latest.current[active]) return
    let alive = true
    setDraftError(null)
    invoke('cvs:get', appId, active)
      .then((s) => {
        if (!alive || latest.current[active]) return
        put(active, s)
        // A tailored CV opens on its changes; there is nothing to set up any more.
        setTab((cur) => (s.tailored ? (cur === 'setup' ? 'changes' : cur) : 'setup'))
      })
      .catch((err: unknown) => {
        if (!errorCode(err)) console.error(err)
        if (alive) setDraftError(err)
      })
    return () => {
      alive = false
    }
  }, [appId, active, reload])

  const draft = drafts[active]
  const language = languages.find((l) => l.id === active)
  const meta = langMeta(language)
  const labels = useMemo(() => cvLabels(meta.code, draft?.labels), [meta.code, draft?.labels])
  /** Section keys as the names the CV prints, without the sections this CV doesn't have. */
  const sectionNames = (keys: readonly string[]): string =>
    keys
      .filter((k) => !master || (master[k as CvSectionKey] ?? []).length > 0)
      .map((k) =>
        k === 'other'
          ? (master?.other.map((o) => o.title).filter(Boolean).join(' / ') ?? '')
          : (labels[k as keyof typeof labels] ?? k)
      )
      .filter(Boolean)
      .join(' → ')

  // What the page shows: the AI's CV with the user's choices and edits.
  const shown = useMemo(
    () =>
      master && draft?.tailored ? applyChoices(master, draft.tailored, draft.changes, draft.rejected, draft.edits) : null,
    [master, draft?.tailored, draft?.changes, draft?.rejected, draft?.edits]
  )
  const original = useMemo(() => {
    const plain = master && draft?.tailored ? applyChoices(master, draft.tailored, draft.changes, draft.rejected, {}) : null
    return new Map(plain ? allItems(plain).map((i) => [i.id, i.text]) : [])
  }, [master, draft?.tailored, draft?.changes, draft?.rejected])

  const doc = useMemo(() => {
    if (!master) return null
    const mine = draft?.look === 'mine' && design
    if (!shown || !draft) {
      if (mine) {
        return myDesignDoc({
          design,
          master,
          tailored: null,
          resolved: { ...master },
          labels: cvLabels(meta.code),
          lang: meta.code,
          dir: meta.dir,
          paper: settings?.paper
        })
      }
      return atsCvDoc({
        cv: { ...master },
        profile,
        labels: cvLabels(meta.code),
        lang: meta.code,
        dir: meta.dir,
        paper: settings?.paper
      })
    }
    const { cv, keys } = resolveCv(master, shown, labels, meta.code)
    if (mine)
      return myDesignDoc({
        design,
        master,
        tailored: shown,
        resolved: cv,
        labels,
        lang: meta.code,
        dir: meta.dir,
        paper: settings?.paper
      })
    // Highlight lines whose change is on: rewritten and reworded text.
    const marks = new Set<string>()
    for (const c of draft.changes) {
      if (draft.rejected.includes(c.id)) continue
      if (c.id === 'summary' && keys.s) marks.add(keys.s)
      if (c.id === 'headline' && keys.h) marks.add(keys.h)
      if (c.id.startsWith('word:')) {
        const k = keys[c.id.slice(5)]
        if (k) marks.add(k)
      }
    }
    return atsCvDoc({ cv, profile, labels, lang: meta.code, dir: meta.dir, paper: settings?.paper, marks, order: shown.order })
  }, [master, shown, draft, labels, meta.code, meta.dir, profile, settings?.paper, design])

  useSaveShortcut(() => void print())

  /** Tailored lines the saved design has no place for. */
  const unplaced = (doc as { unplaced?: string[] } | null)?.unplaced ?? []

  if (!isPending && apps.length === 0) {
    return (
      <>
        <PageHeader page="cvStudio" />
        <NoApplications />
      </>
    )
  }
  if (!app) return <PageHeader page="cvStudio" />

  const edit = (patch: Partial<CvTailorState>): void => {
    const cur = latest.current[active]
    if (!cur) return
    const next = { ...cur, ...patch }
    put(active, next)
    setSaving(true)
    unsaved.current.set(`${appId}:${active}`, { appId, state: next })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flushRef.current(), 700)
  }
  /** Shows a CV the main process saved, unless the user has moved on to another job. */
  const replace = (forApp: string, s: CvTailorState): void => {
    unsaved.current.delete(`${forApp}:${s.language}`)
    if (!unsaved.current.size) setSaving(false)
    if (appRef.current === forApp) put(s.language, s)
  }

  const writer = settings ? textWriter(settings) : { name: 'Groq', model: '' }
  const hasMaster = !!master
  // An order that only moves sections this CV doesn't have changes nothing.
  const changes = (draft?.changes ?? []).filter(
    (c) => c.id !== 'order:sections' || sectionNames(c.new.split(' · ')) !== sectionNames(CV_SECTION_KEYS)
  )

  async function tailor(provider?: ProviderId): Promise<void> {
    if (!draft || busy || !hasMaster) return
    const before = draft
    setBusy('tailor')
    try {
      replace(appId, await invoke('cvs:tailor', appId, before, provider))
      if (appRef.current === appId) setTab('changes')
      if (!before.tailored) toast.success(t('cvStudio.tailored'))
      else {
        undoToast(t('cvStudio.retailored'), () => {
          invoke('cvs:restore', appId, before)
            .then((s) => replace(appId, s))
            .catch(onError)
        })
      }
    } catch (err) {
      onAiError(err, { retry: () => void tailor(), tryWith: (p) => void tailor(p) })
    } finally {
      setBusy('')
    }
  }

  const openFile = (id: string): void => void invoke('files:open', id).catch(onError)

  async function print(): Promise<void> {
    if (!draft || busy || !shown) return
    setBusy('print')
    try {
      unsaved.current.delete(`${appId}:${draft.language}`)
      if (!unsaved.current.size) setSaving(false)
      const saved = await invoke('cvs:print', appId, draft)
      client.setQueryData(appKeys.files(appId), saved.files)
      if (appRef.current === appId) setLastFile(saved.fileId)
      toast.success(t('docs.savedToFolder', { name: saved.filename }), {
        action: { label: t('docs.openPdf'), onClick: () => openFile(saved.fileId) }
      })
    } catch (err) {
      onError(err)
    } finally {
      setBusy('')
    }
  }

  async function fix(group: WarningGroup, provider?: ProviderId): Promise<void> {
    if (!app || !draft) return
    setFixing(group.itemId)
    try {
      replace(appId, await invoke('cvs:fix', appId, draft, group.itemId, provider))
      toast.success(t('facts.fixed'))
    } catch (err) {
      onAiError(err, { retry: () => void fix(group), tryWith: (p) => void fix(group, p) })
    } finally {
      setFixing(null)
    }
  }

  function showMe(group: WarningGroup): void {
    if (tab === 'edit') showField(`[data-fact="${CSS.escape(group.itemId)}"]`, group.warnings[0]?.token)
    setHighlight(null)
    window.setTimeout(() => setHighlight(group.text), 0)
  }

  function choose(c: CvChange, on: boolean): void {
    if (!draft || !c.revertible) return
    const rest = draft.rejected.filter((x) => x !== c.id)
    edit({ rejected: on ? rest : [...rest, c.id] })
  }

  function undoAll(): void {
    if (!draft) return
    const { rejected, edits, language: forLang } = draft
    edit({ rejected: changes.filter((c) => c.revertible).map((c) => c.id), edits: {} })
    undoToast(t('cvStudio.undone'), () => {
      const cur = latest.current[forLang]
      if (appRef.current !== appId || !cur) return
      const next = { ...cur, rejected, edits }
      put(forLang, next)
      invoke('cvs:save', appId, next)
        .then((s) => replace(appId, { ...next, warnings: s.warnings }))
        .catch(onError)
    })
  }

  /** What a change card compares. Orders are worked out here, in words the CV itself uses. */
  function compare(c: CvChange): { before: string; after: string } {
    if (!master || c.kind !== 'reordered') return { before: c.old, after: c.new }
    if (c.id === 'order:sections') {
      // "My design" has its own order, which only its page shows.
      return {
        before: draft?.look === 'mine' && design ? '' : sectionNames(CV_SECTION_KEYS),
        after: sectionNames(c.new.split(' · '))
      }
    }
    if (c.id === 'order:skills') return { before: master.skills.slice(0, 4).join(', '), after: c.new }
    const kept = new Set(draft?.tailored?.experience.map((r) => r.id))
    return {
      before: master.experience
        .filter((r) => kept.has(r.id))
        .map((r) => r.title)
        .join(' · '),
      after: c.new
    }
  }

  // The words to mark on the page for the change under the pointer: what is there now.
  const pointedChange = changes.find((c) => c.id === pointed)
  const pointedText =
    pointedChange && draft && pointedChange.id !== 'order:sections'
      ? draft.rejected.includes(pointedChange.id)
        ? compare(pointedChange).before
        : pointedChange.new
      : null

  // Warnings about text the user has since changed disappear right away.
  const current = new Map(shown ? allItems(shown).map((i) => [i.id, i.text]) : [])
  const warnings = (draft?.warnings ?? []).filter(
    (w) => current.get(w.itemId) === w.text && typeof draft?.edits[w.itemId] !== 'string'
  )
  const onCount = changes.filter((c) => !draft?.rejected.includes(c.id)).length
  /** The page has yellow lines, so it needs a word on what they mean. */
  const hasMarks =
    !!shown &&
    !(draft?.look === 'mine' && design) &&
    changes.some((c) => (c.kind === 'rewritten' || c.kind === 'reworded') && !draft?.rejected.includes(c.id))
  // The PDF saved just now, else the application's newest CV.
  const pdf = files.find((f) => f.id === lastFile) ?? files.filter((f) => f.type === 'cv' && !f.missing).at(-1)

  const loadError = masterError ?? draftError
  const loadCode = loadError ? errorCode(loadError) : null
  function retryLoad(): void {
    if (masterError) void refetchMaster()
    if (draftError) {
      setDraftError(null)
      setReload((n) => n + 1)
    }
  }

  const look = draft?.look === 'mine' && design ? 'mine' : 'ats'
  const lookClass = (on: boolean): string =>
    cn(
      'flex min-w-0 flex-col rounded-card border-ui p-2 text-start',
      on ? 'border-strong bg-yellow text-on-accent shadow-hard' : 'border-soft bg-field'
    )

  const checks = draft?.generatedAt && master && (
    <FactWarnings
      warnings={warnings}
      busyItem={fixing}
      onShow={showMe}
      onFix={(g) => void fix(g)}
      onKeep={(g) => {
        invoke('cvs:keep', appId, draft, g.itemId)
          .then((s) => replace(appId, s))
          .catch(onError)
      }}
    />
  )

  return (
    <>
      <PageHeader page="cvStudio" />
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(400px,46%)] items-start gap-3">
        <div className="flex min-w-0 flex-col gap-3">
          <section className={cn(cardClass, 'p-3')}>
            <FieldLabel className="!mt-0">{t('docs.application')}</FieldLabel>
            <AppPicker value={app.id} apps={apps} onChange={setApp} />
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('cvStudio.language')}>
              <span className="me-1 text-[12px] font-semibold" aria-hidden>
                {t('cvStudio.language')}
              </span>
              {languages.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  aria-pressed={active === l.id}
                  onClick={() => {
                    setActive(l.id)
                    setHighlight(null)
                    setTab(latest.current[l.id]?.tailored ? 'changes' : 'setup')
                  }}
                  className={cn(
                    'h-7 cursor-pointer rounded-card border-ui px-2.5 text-[12.5px]',
                    active === l.id
                      ? 'border-strong bg-yellow font-semibold text-on-accent'
                      : 'border-soft bg-field font-medium'
                  )}
                >
                  {l.name}
                </button>
              ))}
              <Link
                to="/settings"
                title={t('cvStudio.addLanguage')}
                aria-label={t('cvStudio.addLanguage')}
                className="flex size-7 items-center justify-center rounded-card border-ui border-soft bg-field text-muted hover:text-ink"
              >
                <Plus size={14} />
              </Link>
            </div>
          </section>

          <section className={cardClass}>
            <div className="border-b-[1.5px] border-soft px-3 py-2">
              <Tabs
                label={t('cvStudio.tabsLabel')}
                value={tab}
                onChange={(v) => {
                  setTab(v)
                  setHighlight(null)
                  setPointed(null)
                }}
                options={[
                  { value: 'setup', label: t('cvStudio.tabs.setup') },
                  {
                    value: 'changes',
                    disabled: !shown,
                    label: (
                      <>
                        {t('cvStudio.tabs.changes')}
                        {changes.length > 0 && (
                          <span
                            className={cn(
                              'rounded-full px-1.5 text-[10.5px] font-bold',
                              tab === 'changes' ? 'bg-yellow text-on-accent' : 'bg-field'
                            )}
                          >
                            {onCount}
                          </span>
                        )}
                      </>
                    )
                  },
                  { value: 'edit', disabled: !shown, label: t('cvStudio.tabs.edit') }
                ]}
              />
            </div>

            <div className="p-3">
              {loadError ? (
                <div role="alert" className="flex flex-col items-center justify-center gap-2.5 py-12 text-center">
                  <TriangleAlert size={18} className="text-muted" />
                  <p className="max-w-[360px] text-[12.5px] text-muted">
                    {loadCode ? t(`errors.${loadCode}`) : t('errors.generic')}
                  </p>
                  <Button size="sm" onClick={retryLoad}>
                    <RotateCcw />
                    {t('common.retry')}
                  </Button>
                </div>
              ) : !draft || !masterState ? (
                <div className="flex h-60 items-center justify-center text-muted">
                  <LoaderCircle className="animate-spin" />
                </div>
              ) : tab === 'changes' && shown && master ? (
                <div className="flex flex-col gap-2">
                  {checks}
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] text-muted">
                      {changes.length ? t('cvStudio.hoverHint') : t('cvStudio.noChanges')}
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        !changes.some((c) => c.revertible && !draft.rejected.includes(c.id)) &&
                        !Object.keys(draft.edits).length
                      }
                      onClick={undoAll}
                    >
                      <RotateCcw />
                      {t('cvStudio.undoAll')}
                    </Button>
                  </div>
                  {draft.sourceLanguage && draft.sourceLanguage !== meta.code && (
                    <p className="text-[12px] text-muted">{t('cvStudio.translatedNote')}</p>
                  )}
                  {changes.map((c) => (
                    <ChangeCard
                      key={c.id}
                      change={c}
                      {...compare(c)}
                      source={[...new Set(c.sources.map((k) => describeSource(master, k)))]
                        .map((x) => t(`cvStudio.src.${x}`, { defaultValue: x }))
                        .join(' + ')}
                      on={!draft.rejected.includes(c.id)}
                      onChoose={(on) => choose(c, on)}
                      onPoint={(inside) => setPointed((cur) => (inside ? c.id : cur === c.id ? null : cur))}
                    />
                  ))}
                  {draft.matched.length > 0 && (
                    <div className="rounded-card border-ui border-paper-ink bg-green px-3 py-2.5 text-paper-ink">
                      <b className="text-[12.5px] font-semibold">{t('cvStudio.matched')}</b>
                      <ul className="mt-1 space-y-0.5 text-[12px]">
                        {draft.matched.map((m) => (
                          <li key={m.requirement} dir="auto">
                            <span className="font-medium">{m.requirement}</span>
                            <span className="opacity-75">
                              {' '}
                              ←{' '}
                              {[...new Set(m.sources.map((k) => describeSource(master, k)))].join(
                                meta.dir === 'rtl' ? '، ' : ', '
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-1 text-[11.5px]">{t('cvStudio.matchedSub')}</p>
                    </div>
                  )}
                  {draft.missing.length > 0 && (
                    <div className="rounded-card border-ui border-paper-ink bg-pink px-3 py-2.5 text-paper-ink">
                      <b className="text-[12.5px] font-semibold">{t('cvStudio.missing')}</b>
                      <p className="mt-1 text-[12px]" dir="auto">
                        {draft.missing.join(meta.dir === 'rtl' ? '، ' : ', ')}
                      </p>
                      <p className="mt-1 text-[11.5px]">{t('cvStudio.missingSub')}</p>
                    </div>
                  )}
                </div>
              ) : tab === 'edit' && shown ? (
                <>
                  {checks}
                  <CvEditor
                    cv={shown}
                    original={original}
                    edits={draft.edits}
                    dir={meta.dir}
                    onEdit={(id, text) => {
                      const edits = { ...draft.edits }
                      if (text === null) delete edits[id]
                      else edits[id] = text
                      edit({ edits })
                    }}
                  />
                </>
              ) : (
                <div onKeyDown={onCtrlEnter(() => void tailor())}>
                  <h2 className="text-[12.5px] font-semibold">{t('cvStudio.lookTitle')}</h2>
                  <div className="mt-1.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={look === 'ats'}
                      onClick={() => edit({ look: 'ats' })}
                      className={cn(lookClass(look === 'ats'), 'cursor-pointer')}
                    >
                      <LookThumb />
                      <b className="mt-1.5 block text-[12px] font-semibold">{t('cvStudio.ats')}</b>
                      <span className="mt-0.5 block text-[11px] leading-snug opacity-80">{t('cvStudio.atsSub')}</span>
                    </button>
                    {design ? (
                      <div className="flex min-w-0 flex-col">
                        <button
                          type="button"
                          aria-pressed={look === 'mine'}
                          onClick={() => edit({ look: 'mine' })}
                          className={cn(lookClass(look === 'mine'), 'flex-1 cursor-pointer')}
                        >
                          <LookThumb side />
                          <b className="mt-1.5 block text-[12px] font-semibold">{t('cvStudio.mine')}</b>
                          <span className="mt-0.5 block text-[11px] leading-snug opacity-80">{t('cvStudio.mineSub')}</span>
                        </button>
                        <Link to="/cv/design" className="mt-1.5 self-end text-[11.5px] font-semibold text-ink underline">
                          {t('cvStudio.recheck')}
                        </Link>
                      </div>
                    ) : (
                      // Nothing to choose yet: the card says so and offers the one step that is missing.
                      <div className="flex min-w-0 flex-col rounded-card border-ui border-dashed border-soft p-2">
                        <div className="opacity-50">
                          <LookThumb side />
                        </div>
                        <b className="mt-1.5 block text-[12px] font-semibold">{t('cvStudio.mine')}</b>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted">{t('cvStudio.mineSoon')}</span>
                        <Link
                          to="/cv/design"
                          className="mt-2 inline-flex h-7 items-center gap-1.5 self-start rounded-card border-ui border-strong bg-surface px-2.5 text-[12px] font-semibold text-ink no-underline hover:bg-field"
                        >
                          {t('cvStudio.mineSetup')}
                          <span aria-hidden className="inline-block rtl:rotate-180">
                            →
                          </span>
                        </Link>
                      </div>
                    )}
                  </div>

                  <div className="mt-3.5 flex items-center justify-between gap-2">
                    <label htmlFor="cv-focus" className="text-[12.5px] font-semibold">
                      {t('cvStudio.focus')} <span className="font-normal text-muted">{t('cvStudio.optional')}</span>
                    </label>
                    <MicButton
                      className="h-7"
                      onText={(spoken) => {
                        const cur = draft.highlight
                        edit({ highlight: cur.trim() ? `${cur.trimEnd()} ${spoken}` : spoken })
                      }}
                    />
                  </div>
                  <textarea
                    id="cv-focus"
                    dir="auto"
                    rows={2}
                    value={draft.highlight}
                    placeholder={t('cvStudio.focusPlaceholder')}
                    onChange={(e) => edit({ highlight: e.target.value })}
                    className={cn(areaClass, 'mt-1.5')}
                  />
                  <p className="mt-1 text-[11.5px] text-muted">{t('cvStudio.focusHint')}</p>

                  {/* Without a master CV nothing can be tailored: say so where the button is. */}
                  {!hasMaster && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border-ui border-paper-ink bg-yellow px-3 py-2 text-[12px] text-paper-ink">
                      <TriangleAlert size={14} className="shrink-0" />
                      <b className="font-semibold">{t('letter.noMaster')}</b>
                      <Link to="/cv/master" className="ms-auto font-semibold text-paper-ink underline">
                        {t('profile.openMaster')}
                      </Link>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Button
                      variant="primary"
                      disabled={!!busy || !hasMaster}
                      title={shortcutLabel('Enter')}
                      onClick={() => void tailor()}
                    >
                      {busy === 'tailor' && <LoaderCircle className="animate-spin" />}
                      {busy === 'tailor'
                        ? t('cvStudio.tailoring')
                        : draft.tailored
                          ? t('cvStudio.retailor')
                          : t('cvStudio.tailor')}
                    </Button>
                    <span
                      className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted"
                      title={hasMaster ? `${t('letter.grounded')}: ${t('cvStudio.groundedSub')}` : undefined}
                    >
                      {hasMaster && <ShieldCheck size={13} className="shrink-0" aria-hidden />}
                      <span className="truncate">
                        {t('letter.model')}: {writer.name}
                        {writer.model ? ` · ${writer.model}` : ''}
                      </span>
                    </span>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>

        {/* The page itself, always in view: every choice beside it shows here at once. */}
        <section className={cn(cardClass, 'sticky top-3 flex max-h-[calc(100vh-7rem)] flex-col')}>
          <div className="flex items-center gap-2 border-b-[1.5px] border-soft px-3 py-2">
            <h2 className="font-head text-[14px] font-bold">{t('letter.preview')}</h2>
            <span role="status" className="label-mono">
              {!draft?.generatedAt ? t('cvStudio.fromMaster') : saving ? t('letter.saving') : t('letter.saved')}
            </span>
          </div>
          {unplaced.length > 0 && (
            <p className="border-b-[1.5px] border-soft bg-yellow px-3 py-1.5 text-[12px] text-paper-ink">
              {t('cvStudio.unplaced', { count: unplaced.length })}
            </p>
          )}
          {problems.length > 0 && (
            <div
              role="alert"
              className="flex items-center gap-2 border-b-[1.5px] border-soft bg-pink px-3 py-1.5 text-[12px] text-paper-ink"
            >
              <TriangleAlert size={14} className="shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">
                {t('cvStudio.overlap')} <b dir="auto">{problems[0]!.text.slice(0, 60)}</b>
              </span>
              {shown && (
                <Button size="sm" variant="paper" onClick={() => setTab('edit')}>
                  {t('cvStudio.tabs.edit')}
                </Button>
              )}
            </div>
          )}
          <div className="min-h-[200px] flex-1 overflow-auto bg-white">
            {doc && <DocPreview doc={doc} paper={settings?.paper} highlight={pointedText ?? highlight} onProblems={setProblems} />}
          </div>
          <div className="border-t-[1.5px] border-soft px-3 py-2">
            {!shown && master && <p className="mb-1.5 text-[12px] text-muted">{t('cvStudio.previewHint')}</p>}
            {!master && masterState && <p className="mb-1.5 text-[12px] text-muted">{t('cvStudio.noMasterSub')}</p>}
            {hasMarks && (
              <p className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-muted">
                <i className="size-3 shrink-0 rounded-[3px] border border-[#d9c86a] bg-[#fff3a8]" aria-hidden />
                {t('cvStudio.legend')}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button onClick={() => invoke('apps:openFolder', app.id).catch(onError)}>
                <FolderOpen />
                {t('cvStudio.openFolder')}
              </Button>
              {pdf && (
                <Button title={pdf.filename} onClick={() => openFile(pdf.id)}>
                  <ExternalLink />
                  {t('docs.openPdf')}
                </Button>
              )}
              <Button variant="primary" disabled={!!busy || !shown} title={shortcutLabel('S')} onClick={() => void print()}>
                {busy === 'print' ? <LoaderCircle className="animate-spin" /> : <Download />}
                {t('cvStudio.savePdf')}
              </Button>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
