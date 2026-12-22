import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronDown,
  ClipboardCopy,
  Download,
  ExternalLink,
  FolderOpen,
  LoaderCircle,
  MessageCircleQuestion,
  PenLine,
  Plus,
  RotateCcw,
  ShieldCheck,
  TriangleAlert,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/cn'
import { textWriter, type ProviderId } from '@shared/ai'
import { languageCode } from '@shared/docs/common'
import { letterDoc } from '@shared/docs/letter'
import { LTR_LAYOUTS, RTL_LAYOUTS, wordCount, type LetterLayout, type LetterState, type LetterSummary } from '@shared/letter'
import { EMPTY_PROFILE, type Profile } from '@shared/profile'
import type { DocLanguage } from '@shared/settings'
import { errorCode, invoke, useAiErrorToast, useErrorToast, useLanguages, useSettings } from '@/lib/api'
import { appKeys } from '@/lib/apps'
import { docKeys, useLetters, useProfile } from '@/lib/docs'
import { onCtrlEnter, shortcutLabel, useSaveShortcut } from '@/lib/shortcuts'
import { useDeletedToast, useUndoToast } from '@/lib/undo'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button, FieldLabel, TextInput } from '@/components/ui'
import { MicButton } from '@/components/MicButton'
import { DocPreview } from '@/components/docs/DocPreview'
import { AppPicker, NoApplications, SelectField, useChosenApp } from '@/components/docs/AppPicker'
import { FactWarnings, type WarningGroup } from '@/components/docs/FactWarnings'
import { LetterList, type LetterRow } from './LetterList'

const areaClass =
  'w-full resize-y rounded-card border-ui border-soft bg-field px-2.5 py-1.5 text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-muted focus:border-strong'

const cardClass = 'min-w-0 rounded-card border-ui border-strong bg-surface p-3'

/** A street address has a number in it or more than one line; "Munich, Germany" does not. */
const hasStreet = (address: string): boolean => /\d/.test(address) || address.trim().includes('\n')

/**
 * The sender block of the letter: name and postal address. They live in the profile,
 * but a letter without them is the first thing people notice, so they can be typed here.
 */
function SenderFields({ profile }: { profile: Profile }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const onError = useErrorToast()
  const missing = !profile.fullName.trim() || !hasStreet(profile.address)
  // Stays open once typed in, so the fields don't vanish while the address is being written.
  const [touched, setTouched] = useState(false)
  const [name, setName] = useState(profile.fullName)
  const [address, setAddress] = useState(profile.address)
  useEffect(() => {
    setName(profile.fullName)
    setAddress(profile.address)
  }, [profile.fullName, profile.address])
  const save = (patch: Partial<Profile>): void => {
    invoke('profile:save', patch)
      .then((p) => client.setQueryData(docKeys.profile, p))
      .catch(onError)
  }
  if (!missing && !touched) return null
  return (
    <div
      className={cn(
        'mt-3 rounded-card border-ui px-3 py-2.5',
        missing ? 'border-paper-ink bg-yellow text-paper-ink' : 'border-soft bg-field'
      )}
    >
      <div className="flex items-center gap-2 text-[12.5px] font-semibold">
        {missing ? <TriangleAlert size={14} className="shrink-0" /> : <Check size={14} className="shrink-0" />}
        {missing ? t('letter.senderMissing') : t('letter.senderDone')}
      </div>
      <p className="mt-0.5 text-[11.5px]">{t('letter.senderSub')}</p>
      <div className="mt-2 grid grid-cols-2 gap-x-3">
        <div className="min-w-0">
          <label htmlFor="l-name" className="mb-1 block text-[12px] font-semibold">
            {t('profile.fullName')}
          </label>
          <TextInput
            id="l-name"
            dir="auto"
            value={name}
            onChange={(e) => {
              setTouched(true)
              setName(e.target.value)
            }}
            onBlur={() => name.trim() !== profile.fullName && save({ fullName: name })}
            className="!bg-[#fffdf9] !text-paper-ink"
          />
        </div>
        <div className="min-w-0">
          <label htmlFor="l-address" className="mb-1 block text-[12px] font-semibold">
            {t('letter.senderAddress')}
          </label>
          <textarea
            id="l-address"
            dir="auto"
            rows={2}
            value={address}
            placeholder={t('letter.senderAddressPlaceholder')}
            onChange={(e) => {
              setTouched(true)
              setAddress(e.target.value)
            }}
            onBlur={() => address.trim() !== profile.address && save({ address })}
            className={cn(areaClass, '!bg-[#fffdf9] !text-paper-ink')}
          />
        </div>
      </div>
    </div>
  )
}

function langMeta(l: DocLanguage | undefined): { code: string; dir: 'ltr' | 'rtl' } {
  return l ? { code: languageCode(l), dir: l.dir } : { code: 'en', dir: 'ltr' }
}

export function CoverLetterView() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const onError = useErrorToast()
  const onAiError = useAiErrorToast()
  const undoToast = useUndoToast()
  const deletedToast = useDeletedToast()
  const { app, apps, setApp, isPending } = useChosenApp()
  const { data: languages = [] } = useLanguages()
  const { data: settings } = useSettings()
  const { data: profile = EMPTY_PROFILE } = useProfile()
  const { data: letters, isError: lettersFailed } = useLetters()
  const { data: master } = useQuery({ queryKey: docKeys.master, queryFn: () => invoke('cv:get'), staleTime: 0 })
  const { data: options = [] } = useQuery({
    queryKey: ['letter-options', app?.id ?? ''],
    queryFn: () => invoke('letter:options', app!.id),
    enabled: !!app,
    staleTime: 0
  })

  /** The language of the letter on screen. */
  const [active, setActive] = useState('')
  /** Letters started on this visit that have nothing saved yet. */
  const [opened, setOpened] = useState<string[]>([])
  const [drafts, setDrafts] = useState<Record<string, LetterState>>({})
  /** Whether the AI card is open, per letter: open while there is no text, folded once there is. */
  const [aiOpen, setAiOpen] = useState<Record<string, boolean>>({})
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<'' | 'ask' | 'write' | 'print'>('')
  const [saving, setSaving] = useState(false)
  const [fixing, setFixing] = useState<string | null>(null)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [customEncl, setCustomEncl] = useState('')
  /** Loading a saved letter failed: shown in place of the editor with a Retry, never an endless spinner. */
  const [loadError, setLoadError] = useState<unknown>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  // The newest drafts for code that runs later, and the application they belong to.
  const latest = useRef<Record<string, LetterState>>({})
  const appRef = useRef('')
  /** Edits not saved yet, each with its own application, so switching jobs never loses or misplaces one. */
  const unsaved = useRef(new Map<string, { appId: string; state: LetterState }>())
  const timer = useRef(0)
  /** What to open after the job changes, when a letter was picked from the list of all letters. */
  const wanted = useRef('')
  /** "Why this company?" carried over to a letter just started in another language. */
  const carry = useRef<{ language: string; motivation: string } | null>(null)

  const appId = app?.id ?? ''
  const lettersReady = !!letters || lettersFailed

  const put = (id: string, state: LetterState): void => {
    latest.current = { ...latest.current, [id]: state }
    setDrafts(latest.current)
  }

  /** Saves what is waiting. */
  const flush = async (): Promise<void> => {
    window.clearTimeout(timer.current)
    const list = [...unsaved.current.values()]
    unsaved.current.clear()
    if (!list.length) return
    try {
      for (const x of list) await invoke('letter:save', x.appId, x.state)
      void client.invalidateQueries({ queryKey: docKeys.letters })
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

  // A new application: the letter picked from the list, else the one in the posting's language, else the newest.
  useEffect(() => {
    if (!appId || !languages.length || !lettersReady) return
    void flushRef.current()
    const mine = (letters ?? []).filter((l) => l.applicationId === appId).map((l) => l.language)
    const known = (id: string | undefined): boolean => languages.some((l) => l.id === id)
    const posting = (languages.find((l) => languageCode(l) === app?.language) ?? languages[0]!).id
    const pick = known(wanted.current) ? wanted.current : mine.includes(posting) ? posting : (mine.find(known) ?? posting)
    wanted.current = ''
    appRef.current = appId
    latest.current = {}
    setDrafts({})
    setAiOpen({})
    setOpened([pick])
    setActive(pick)
    setLoadError(null)
    setHighlight(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, languages.length, lettersReady])

  // Load the letter on screen once.
  useEffect(() => {
    if (!appId || !active || appRef.current !== appId || latest.current[active]) return
    let alive = true
    setLoadError(null)
    invoke('letter:get', appId, active)
      .then((s) => {
        if (!alive || latest.current[active]) return
        const from = carry.current?.language === active && !s.motivation && !s.body ? carry.current.motivation : ''
        carry.current = null
        put(active, from ? { ...s, motivation: from } : s)
        setAiOpen((o) => ({ ...o, [active]: !s.body.trim() }))
      })
      .catch((err: unknown) => {
        if (!errorCode(err)) console.error(err)
        if (alive) setLoadError(err)
      })
    return () => {
      alive = false
    }
  }, [appId, active, reload])

  const draft = drafts[active]
  const language = languages.find((l) => l.id === active)
  const meta = langMeta(language)
  const shown = useDeferredValue(draft)
  const doc = useMemo(
    () =>
      shown
        ? letterDoc({
            layout: shown.layout,
            profile,
            recipient: shown.recipient,
            subject: shown.subject,
            body: shown.body,
            enclosures: shown.enclosures,
            signature: shown.signature,
            date: shown.date,
            lang: meta.code,
            dir: meta.dir,
            labels: shown.labels,
            paper: settings?.paper
          })
        : null,
    [shown, profile, meta.code, meta.dir, settings?.paper]
  )

  useSaveShortcut(() => void print())

  if (!isPending && apps.length === 0) {
    return (
      <>
        <PageHeader page="coverLetter" />
        <NoApplications />
      </>
    )
  }
  if (!app) return <PageHeader page="coverLetter" />

  const editActive = (patch: Partial<LetterState>): void => {
    const cur = latest.current[active]
    if (!cur) return
    const next = { ...cur, ...patch }
    put(active, next)
    setHighlight(null)
    setSaving(true)
    unsaved.current.set(`${appId}:${active}`, { appId, state: next })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flushRef.current(), 700)
  }
  /** Shows a letter the main process saved, unless the user has moved on to another job. */
  const replace = (forApp: string, s: LetterState): void => {
    unsaved.current.delete(`${forApp}:${s.language}`)
    if (!unsaved.current.size) setSaving(false)
    if (appRef.current === forApp) put(s.language, s)
    void client.invalidateQueries({ queryKey: docKeys.letters })
  }

  const hasMaster = !!master?.cv
  const writer = settings ? textWriter(settings) : { name: 'Groq', model: '' }
  const langName = (id: string): string => languages.find((l) => l.id === id)?.name ?? id
  const hasText = !!draft?.body.trim()
  const showAi = aiOpen[active] ?? true

  // This job's letters: the saved ones and those just started, in the order of the language settings.
  const mine = (letters ?? []).filter((l) => l.applicationId === app.id)
  const ids = [...new Set([...languages.map((l) => l.id), ...mine.map((l) => l.language)])].filter(
    (id) => opened.includes(id) || mine.some((l) => l.language === id)
  )
  const row = (l: LetterSummary): LetterRow => ({
    ...l,
    languageName: langName(l.language),
    saved: true,
    usable: languages.some((x) => x.id === l.language)
  })
  const jobRows: LetterRow[] = ids.map((id) => {
    const saved = mine.find((l) => l.language === id)
    return saved
      ? row(saved)
      : {
          applicationId: app.id,
          company: app.company,
          jobTitle: app.jobTitle,
          language: id,
          languageName: langName(id),
          subject: '',
          words: 0,
          updatedAt: '',
          file: null,
          pdfOutdated: false,
          saved: false,
          usable: true
        }
  })
  const current = mine.find((l) => l.language === active)

  function open(id: string): void {
    setOpened((o) => (o.includes(id) ? o : [...o, id]))
    setHighlight(null)
    setActive(id)
  }

  function openRow(l: LetterRow): void {
    if (l.applicationId === appId) return open(l.language)
    wanted.current = l.language
    setApp(l.applicationId)
  }

  function addLanguage(id: string): void {
    carry.current = { language: id, motivation: draft?.motivation ?? '' }
    open(id)
  }

  async function remove(l: LetterRow): Promise<void> {
    const key = `${l.applicationId}:${l.language}`
    unsaved.current.delete(key)
    if (!unsaved.current.size) setSaving(false)
    try {
      const { files, undo } = await invoke('letter:delete', l.applicationId, l.language)
      const refresh = (): void => {
        void client.invalidateQueries({ queryKey: docKeys.letters })
        void client.invalidateQueries({ queryKey: appKeys.files(l.applicationId) })
      }
      client.setQueryData(appKeys.files(l.applicationId), files)
      client.setQueryData<LetterSummary[]>(docKeys.letters, (list) =>
        list?.filter((x) => `${x.applicationId}:${x.language}` !== key)
      )
      const forget = (): void => {
        const { [l.language]: _gone, ...rest } = latest.current
        latest.current = rest
        setDrafts(rest)
      }
      if (appRef.current === l.applicationId) {
        forget()
        const left = ids.filter((id) => id !== l.language)
        setOpened((o) => (left.length ? o.filter((id) => id !== l.language) : [l.language]))
        if (active === l.language && left.length) setActive(left[0]!)
        else setReload((n) => n + 1)
      }
      deletedToast(
        t('letter.deleted', { name: [l.company || l.jobTitle, l.languageName].filter(Boolean).join(' · ') }),
        undo,
        () => {
          refresh()
          if (appRef.current !== l.applicationId) return
          unsaved.current.delete(key)
          forget()
          open(l.language)
          setReload((n) => n + 1)
        }
      )
    } catch (err) {
      onError(err)
    }
  }

  async function ask(provider?: ProviderId): Promise<void> {
    if (!draft) return
    setBusy('ask')
    try {
      replace(appId, await invoke('letter:prepare', appId, draft, provider))
    } catch (err) {
      onAiError(err, { retry: () => void ask(), tryWith: (p) => void ask(p) })
    } finally {
      setBusy('')
    }
  }

  async function write(provider?: ProviderId): Promise<void> {
    if (!draft || busy || !hasMaster) return
    const before = draft
    setBusy('write')
    try {
      replace(appId, await invoke('letter:generate', appId, before, provider))
      setAiOpen((o) => ({ ...o, [before.language]: false }))
      if (!before.body.trim()) toast.success(t('letter.written'))
      else {
        undoToast(t('letter.rewritten'), () => {
          invoke('letter:save', appId, before)
            .then((s) => replace(appId, s))
            .catch(onError)
        })
      }
    } catch (err) {
      onAiError(err, { retry: () => void write(), tryWith: (p) => void write(p) })
    } finally {
      setBusy('')
    }
  }

  /** Marks the sentence on the page and selects it in the text. */
  function showMe(group: WarningGroup): void {
    setHighlight(null)
    window.setTimeout(() => setHighlight(group.text), 0)
    const el = editor.current
    const i = draft?.body.indexOf(group.text) ?? -1
    if (!el || i < 0) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(i, i + group.text.length)
    // Scroll the textarea so the selected sentence sits near the top.
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20
    const charsPerLine = Math.max(20, Math.floor(el.clientWidth / 7))
    const rows = el.value
      .slice(0, i)
      .split('\n')
      .reduce((n, l) => n + Math.max(1, Math.ceil(l.length / charsPerLine)), 0)
    el.scrollTop = Math.max(0, (rows - 2) * lineHeight)
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    el.classList.add('fact-flash')
    window.setTimeout(() => el.classList.remove('fact-flash'), 1800)
  }

  async function fix(group: WarningGroup, provider?: ProviderId): Promise<void> {
    if (!draft) return
    setFixing(group.itemId)
    try {
      replace(appId, await invoke('letter:fix', appId, draft, group.itemId, provider))
      toast.success(t('facts.fixed'))
    } catch (err) {
      onAiError(err, { retry: () => void fix(group), tryWith: (p) => void fix(group, p) })
    } finally {
      setFixing(null)
    }
  }

  const openFile = (id: string): void => void invoke('files:open', id).catch(onError)

  async function print(): Promise<void> {
    if (!draft || busy || !hasText) return
    setBusy('print')
    try {
      unsaved.current.delete(`${appId}:${draft.language}`)
      if (!unsaved.current.size) setSaving(false)
      const saved = await invoke('letter:print', appId, draft)
      client.setQueryData(appKeys.files(appId), saved.files)
      void client.invalidateQueries({ queryKey: docKeys.letters })
      toast.success(t('docs.savedToFolder', { name: saved.filename }), {
        action: { label: t('docs.openPdf'), onClick: () => openFile(saved.fileId) }
      })
    } catch (err) {
      onError(err)
    } finally {
      setBusy('')
    }
  }

  async function copyPrompt(): Promise<void> {
    if (!draft) return
    try {
      await navigator.clipboard.writeText(await invoke('letter:prompt', appId, draft))
      toast.success(t('letter.promptCopied'))
    } catch (err) {
      onError(err)
    }
  }

  // Warnings about sentences the user has since changed disappear.
  const warnings = (draft?.warnings ?? []).filter((w) => draft?.body.includes(w.text))
  const layouts: readonly LetterLayout[] = meta.dir === 'rtl' ? RTL_LAYOUTS : LTR_LAYOUTS

  return (
    <>
      <PageHeader page="coverLetter" />
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(400px,46%)] items-start gap-3">
        <div className="flex min-w-0 flex-col gap-3">
          <section className={cardClass}>
            <FieldLabel className="!mt-0">{t('docs.application')}</FieldLabel>
            <AppPicker value={app.id} apps={apps} onChange={setApp} />
            <LetterList
              job={jobRows}
              all={(letters ?? []).map(row)}
              active={`${app.id}:${active}`}
              onOpen={openRow}
              onOpenPdf={openFile}
              onDelete={(l) => void remove(l)}
              footer={
                languages.some((l) => !ids.includes(l.id)) && (
                  <div className="relative mt-1.5">
                    <Plus
                      size={14}
                      className="pointer-events-none absolute start-2.5 top-1/2 z-1 -translate-y-1/2 text-muted"
                    />
                    <select
                      value=""
                      aria-label={t('letter.addLanguage')}
                      onChange={(e) => e.target.value && addLanguage(e.target.value)}
                      className="h-8 w-full cursor-pointer appearance-none rounded-card border-ui border-dashed border-soft bg-transparent ps-8 pe-3 text-[12.5px] font-medium text-muted outline-none hover:text-ink focus:border-strong"
                    >
                      <option value="">{t('letter.addLanguage')}</option>
                      {languages
                        .filter((l) => !ids.includes(l.id))
                        .map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )
              }
            />
          </section>

          {!draft && loadError ? (
            <section role="alert" className={cn(cardClass, 'flex flex-col items-center gap-2.5 py-12 text-center')}>
              <TriangleAlert size={18} className="text-muted" />
              <p className="max-w-[360px] text-[12.5px] text-muted">
                {errorCode(loadError) ? t(`errors.${errorCode(loadError)!}`) : t('errors.generic')}
              </p>
              <Button size="sm" onClick={() => setReload((n) => n + 1)}>
                <RotateCcw />
                {t('common.retry')}
              </Button>
            </section>
          ) : !draft ? (
            <section className={cn(cardClass, 'flex h-60 items-center justify-center text-muted')}>
              <LoaderCircle className="animate-spin" />
            </section>
          ) : (
            <>
              <section
                className="rounded-card border-ui border-strong bg-purple p-3 text-paper-ink"
                onKeyDown={onCtrlEnter(() => void write())}
              >
                <button
                  type="button"
                  aria-expanded={showAi}
                  onClick={() => setAiOpen((o) => ({ ...o, [active]: !showAi }))}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 text-start"
                >
                  <h2 className="font-head text-[15px] leading-snug font-bold">
                    {hasText ? t('letter.aiAgain') : t('letter.aiTitle')}
                  </h2>
                  <ChevronDown size={16} className={cn('shrink-0 transition-transform', showAi && 'rotate-180')} />
                </button>
                {showAi && (
                  <div>
                    {/* Without a master CV nothing can be written: say so where the button is. */}
                    {!hasMaster && master !== undefined && (
                      <div
                        className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border-ui border-paper-ink bg-yellow px-3 py-2 text-[12px]"
                        title={t('letter.noMasterSub')}
                      >
                        <TriangleAlert size={14} className="shrink-0" />
                        <b className="font-semibold">{t('letter.noMaster')}</b>
                        <Link to="/cv/master" className="ms-auto font-semibold text-paper-ink underline">
                          {t('profile.openMaster')}
                        </Link>
                      </div>
                    )}
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <label htmlFor="l-why" className="text-[12px] font-semibold">
                        {t('letter.why')} <span className="font-normal opacity-70">{t('cvStudio.optional')}</span>
                      </label>
                      <MicButton
                        className="h-7 !border-paper-ink !bg-[#fffdf9] !text-paper-ink"
                        onText={(spoken) =>
                          editActive({
                            motivation: draft.motivation.trim() ? `${draft.motivation.trimEnd()} ${spoken}` : spoken
                          })
                        }
                      />
                    </div>
                    <textarea
                      id="l-why"
                      dir="auto"
                      rows={2}
                      value={draft.motivation}
                      placeholder={t('letter.whyPlaceholder')}
                      onChange={(e) => editActive({ motivation: e.target.value })}
                      className={cn(
                        areaClass,
                        'mt-1.5 !border-paper-ink !bg-[#fffdf9] !text-paper-ink placeholder:!text-[#6b6680]'
                      )}
                    />
                    {draft.questions.length > 0 && (
                      <div className="mt-3 flex flex-col gap-2.5">
                        <div>
                          <h3 className="text-[12.5px] font-bold">{t('letter.questions')}</h3>
                          <p className="text-[11.5px] opacity-80">{t('letter.answersHint')}</p>
                        </div>
                        {draft.questions.map((q, i) => (
                          <div key={q}>
                            <div className="mb-1 flex items-start justify-between gap-2">
                              <label htmlFor={`l-q${i}`} className="min-w-0 text-[12px] font-semibold" dir="auto">
                                {q}
                              </label>
                              <MicButton
                                className="h-7 !border-paper-ink !bg-[#fffdf9] !text-paper-ink"
                                onText={(spoken) => {
                                  const answers = [...draft.answers]
                                  answers[i] = answers[i]?.trim() ? `${answers[i]!.trimEnd()} ${spoken}` : spoken
                                  editActive({ answers })
                                }}
                              />
                            </div>
                            <textarea
                              id={`l-q${i}`}
                              dir="auto"
                              rows={2}
                              value={draft.answers[i] ?? ''}
                              onChange={(e) => {
                                const answers = [...draft.answers]
                                answers[i] = e.target.value
                                editActive({ answers })
                              }}
                              className={cn(areaClass, '!border-paper-ink !bg-[#fffdf9] !text-paper-ink')}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <Button
                        variant="primary"
                        disabled={!!busy || !hasMaster}
                        title={shortcutLabel('Enter')}
                        onClick={() => void write()}
                      >
                        {busy === 'write' && <LoaderCircle className="animate-spin" />}
                        {busy === 'write' ? t('letter.writing') : hasText ? t('letter.rewrite') : t('letter.write')}
                      </Button>
                      <Button variant="paper" disabled={!!busy || !hasMaster} onClick={() => void ask()}>
                        {busy === 'ask' ? <LoaderCircle className="animate-spin" /> : <MessageCircleQuestion />}
                        {busy === 'ask'
                          ? t('letter.asking')
                          : draft.questions.length
                            ? t('letter.askAgain')
                            : t('letter.askFirst')}
                      </Button>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px]">
                      <span
                        className="flex min-w-0 items-center gap-1.5"
                        title={hasMaster ? `${t('letter.grounded')}: ${t('letter.groundedSub')}` : undefined}
                      >
                        {hasMaster && <ShieldCheck size={13} className="shrink-0" aria-hidden />}
                        <span className="truncate">
                          {t('letter.model')}: {writer.name}
                          {writer.model ? ` · ${writer.model}` : ''}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={!hasMaster}
                        onClick={() => void copyPrompt()}
                        className="flex cursor-pointer items-center gap-1.5 font-semibold underline disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <ClipboardCopy size={13} aria-hidden />
                        {t('letter.copyPrompt')}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className={cardClass}>
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-head text-[15px] leading-snug font-bold">{t('letter.textTitle')}</h2>
                  <span className="label-mono">{t('letter.words', { count: wordCount(draft.body) })}</span>
                </div>
                <SenderFields profile={profile} />

                <FieldLabel htmlFor="l-subject">{t('letter.subject')}</FieldLabel>
                <TextInput
                  id="l-subject"
                  dir="auto"
                  value={draft.subject}
                  placeholder={t('letter.subjectPlaceholder')}
                  onChange={(e) => editActive({ subject: e.target.value })}
                />
                {draft.subjects.some((s) => s !== draft.subject) && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label={t('letter.subjectOptions')}>
                    {draft.subjects
                      .filter((s) => s !== draft.subject)
                      .map((s) => (
                        <button
                          key={s}
                          type="button"
                          dir="auto"
                          onClick={() => editActive({ subject: s })}
                          className="cursor-pointer rounded-[6px] border-ui border-soft bg-field px-2 py-1 text-start text-[11.5px] text-muted hover:border-strong hover:text-ink"
                        >
                          {s}
                        </button>
                      ))}
                  </div>
                )}

                <FieldLabel htmlFor="l-recipient">{t('letter.recipient')}</FieldLabel>
                <textarea
                  id="l-recipient"
                  dir="auto"
                  rows={4}
                  value={draft.recipient}
                  onChange={(e) => editActive({ recipient: e.target.value })}
                  className={areaClass}
                />

                <FieldLabel htmlFor="l-body">{t('letter.body')}</FieldLabel>
                <textarea
                  id="l-body"
                  ref={editor}
                  dir={draft.body ? meta.dir : 'auto'}
                  rows={16}
                  value={draft.body}
                  placeholder={hasMaster ? t('letter.bodyPlaceholder') : t('letter.noMasterSub')}
                  onChange={(e) => editActive({ body: e.target.value })}
                  className={cn(areaClass, 'min-h-[320px] !text-[13.5px] !leading-[1.7]')}
                />

                {draft.generatedAt && hasText && (
                  <div className="mt-3">
                    <FactWarnings
                      warnings={warnings}
                      busyItem={fixing}
                      onShow={showMe}
                      onFix={(g) => void fix(g)}
                      onKeep={(g) => {
                        invoke('letter:keep', appId, draft, g.itemId)
                          .then((s) => replace(appId, s))
                          .catch(onError)
                      }}
                    />
                  </div>
                )}

                <details className="group mt-3 border-t border-soft pt-2.5">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold">
                    <ChevronDown size={14} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden />
                    {t('letter.extras')}
                    <span className="min-w-0 truncate font-normal text-muted" dir="auto">
                      {draft.enclosures.join(meta.dir === 'rtl' ? '، ' : ', ')}
                    </span>
                  </summary>
                  <FieldLabel>{t('letter.enclosures')}</FieldLabel>
                  <div className="flex flex-wrap items-center gap-1.5 rounded-card border-ui border-soft bg-field px-2.5 py-1.5">
                    {[...new Set([...options.map((o) => o.label), ...draft.enclosures])].map((label) => {
                      const on = draft.enclosures.includes(label)
                      return (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            editActive({
                              enclosures: on ? draft.enclosures.filter((e) => e !== label) : [...draft.enclosures, label]
                            })
                          }
                          className={cn(
                            'flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] border-ui px-2 text-[12px]',
                            on ? 'border-strong bg-surface font-semibold' : 'border-transparent text-muted hover:text-ink'
                          )}
                          dir="auto"
                        >
                          {on ? <Check size={13} /> : <Plus size={13} />}
                          {label}
                          {on && !options.some((o) => o.label === label) && <X size={12} />}
                        </button>
                      )
                    })}
                    <form
                      className="flex items-center gap-1"
                      onSubmit={(e) => {
                        e.preventDefault()
                        const label = customEncl.trim()
                        if (label && !draft.enclosures.includes(label))
                          editActive({ enclosures: [...draft.enclosures, label] })
                        setCustomEncl('')
                      }}
                    >
                      <input
                        value={customEncl}
                        onChange={(e) => setCustomEncl(e.target.value)}
                        placeholder={t('letter.addEnclosure')}
                        aria-label={t('letter.addEnclosure')}
                        className="h-7 w-[140px] min-w-0 bg-transparent px-1 text-[12px] outline-none placeholder:text-muted"
                        dir="auto"
                      />
                    </form>
                  </div>
                  <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[12px] font-medium">
                    <input
                      type="checkbox"
                      checked={draft.signature}
                      onChange={(e) => editActive({ signature: e.target.checked })}
                    />
                    <PenLine size={14} />
                    {profile.signature ? t('letter.signature') : t('letter.noSignature')}
                  </label>
                </details>
              </section>
            </>
          )}
        </div>

        {/* The page itself, always in view while the text beside it changes. */}
        <section className="sticky top-3 flex max-h-[calc(100vh-7rem)] min-w-0 flex-col rounded-card border-ui border-strong bg-surface">
          <div className="flex items-center gap-2 border-b-[1.5px] border-soft px-3 py-2">
            <h2 className="font-head text-[14px] font-bold">{t('letter.preview')}</h2>
            <span role="status" className="label-mono">
              {saving ? t('letter.saving') : current ? t('letter.saved') : ''}
            </span>
            {draft && (
              <div className="ms-auto flex items-center gap-1.5">
                <span className="text-[12px] text-muted" aria-hidden>
                  {t('letter.layout')}
                </span>
                <SelectField
                  label={t('letter.layout')}
                  value={draft.layout}
                  onChange={(v) => editActive({ layout: v as LetterLayout })}
                  className="w-[150px]"
                >
                  {layouts.map((l) => (
                    <option key={l} value={l}>
                      {t(`letter.layouts.${l}`)}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto bg-white">
            {doc && <DocPreview doc={doc} paper={settings?.paper} highlight={highlight} />}
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t-[1.5px] border-soft px-3 py-2">
            {draft && !hasText && <span className="text-[12px] text-muted">{t('letter.previewEmpty')}</span>}
            <div className="ms-auto flex flex-wrap gap-2">
              {current?.file && !current.file.missing && (
                <>
                  <Button
                    aria-label={t('apps.openFolder')}
                    title={t('apps.openFolder')}
                    className="!px-2"
                    onClick={() => invoke('apps:openFolder', appId).catch(onError)}
                  >
                    <FolderOpen />
                  </Button>
                  <Button onClick={() => openFile(current.file!.id)}>
                    <ExternalLink />
                    {t('docs.openPdf')}
                  </Button>
                </>
              )}
              <Button
                variant="primary"
                disabled={!!busy || !hasText}
                title={shortcutLabel('S')}
                onClick={() => void print()}
              >
                {busy === 'print' ? <LoaderCircle className="animate-spin" /> : <Download />}
                {t('letter.savePdf')}
              </Button>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
