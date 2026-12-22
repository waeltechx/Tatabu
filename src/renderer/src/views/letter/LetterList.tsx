/** The saved cover letters: what each one is, whether it has a PDF, and how to open or delete it. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FileText, Trash2, TriangleAlert } from 'lucide-react'
import type { LetterSummary } from '@shared/letter'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/apps'
import { usePrefs } from '@/lib/prefs'
import { Tabs } from '@/components/ui'

export interface LetterRow extends LetterSummary {
  languageName: string
  /** False for a letter that was only opened: there is nothing to delete yet. */
  saved: boolean
  /** False when its language was removed from the settings: it can be deleted, not opened. */
  usable: boolean
}

const keyOf = (l: LetterRow): string => `${l.applicationId}:${l.language}`

export function LetterList({
  job,
  all,
  active,
  onOpen,
  onOpenPdf,
  onDelete,
  footer
}: {
  job: LetterRow[]
  all: LetterRow[]
  /** "application:language" of the letter on screen. */
  active: string
  onOpen: (l: LetterRow) => void
  onOpenPdf: (fileId: string) => void
  onDelete: (l: LetterRow) => void
  /** Below this job's letters: starting another one. */
  footer?: ReactNode
}) {
  const { t } = useTranslation()
  const { prefs } = usePrefs()
  const [scope, setScope] = useState<'job' | 'all'>('job')
  const rows = scope === 'job' ? job : all

  return (
    <>
      <div className="mt-3 mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="font-head text-[15px] leading-snug font-bold">{t('letter.listTitle')}</h2>
        <Tabs
          label={t('letter.scopeLabel')}
          value={scope}
          onChange={setScope}
          options={[
            { value: 'job', label: t('letter.scopeJob', { count: job.filter((l) => l.saved).length }) },
            { value: 'all', label: t('letter.scopeAll', { count: all.length }) }
          ]}
        />
      </div>
      {rows.length === 0 && (
        <p className="rounded-card border-ui border-dashed border-soft px-3 py-3 text-center text-[12.5px] text-muted">
          {t('letter.noneSaved')}
        </p>
      )}
      <ul className="flex max-h-[264px] flex-col gap-1.5 overflow-y-auto">
        {rows.map((l) => {
          const on = keyOf(l) === active
          const job = [l.company || t('apps.noCompany'), l.jobTitle].filter(Boolean).join(' · ')
          const names = { lang: l.languageName, job }
          const state = !l.saved ? 'notStarted' : l.words ? 'written' : 'draft'
          return (
            <li
              key={keyOf(l)}
              className={cn(
                'flex shrink-0 items-center gap-1 rounded-card border-ui pe-1.5',
                on ? 'border-strong bg-yellow text-on-accent' : 'border-soft bg-field hover:border-strong'
              )}
            >
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  disabled={!l.usable}
                  aria-current={on ? 'true' : undefined}
                  aria-label={t('letter.openLetter', names)}
                  onClick={() => onOpen(l)}
                  className="block w-full cursor-pointer px-2.5 pt-1.5 text-start disabled:cursor-default"
                >
                  {scope === 'all' && (
                    <span className="block truncate text-[12.5px] font-semibold" dir="auto" title={job}>
                      {job}
                    </span>
                  )}
                  <span className="flex min-w-0 items-baseline gap-2 text-[12px]">
                    <span className={cn('shrink-0', scope === 'job' && 'text-[13px] font-semibold')}>{l.languageName}</span>
                    <span className={cn('truncate', !on && 'text-muted')}>
                      {t(`letter.state.${state}`)}
                      {l.updatedAt && ` · ${t('letter.changedOn', { date: formatDate(l.updatedAt, prefs.language) })}`}
                    </span>
                  </span>
                </button>
                <div className={cn('flex min-w-0 px-2.5 pt-0.5 pb-1.5 text-[11.5px]', !on && 'text-muted')}>
                  {l.file && !l.file.missing ? (
                    <button
                      type="button"
                      onClick={() => onOpenPdf(l.file!.id)}
                      title={l.file.filename}
                      aria-label={t('letter.openPdfNamed', { name: l.file.filename })}
                      className="flex min-w-0 cursor-pointer items-center gap-1 underline"
                    >
                      <FileText size={12} className="shrink-0" aria-hidden />
                      <span className="truncate" dir="auto">
                        {l.file.filename}
                      </span>
                      <ExternalLink size={11} className="shrink-0" aria-hidden />
                    </button>
                  ) : (
                    <span>{l.file?.missing ? t('letter.pdfMissing') : t('letter.noPdf')}</span>
                  )}
                </div>
                {l.pdfOutdated && (
                  <div className="-mt-1 flex items-center gap-1 px-2.5 pb-1.5 text-[11.5px] font-medium">
                    <TriangleAlert size={12} className="shrink-0" aria-hidden />
                    {t('letter.pdfOutdated')}
                  </div>
                )}
              </div>
              {l.saved && (
                <button
                  type="button"
                  onClick={() => onDelete(l)}
                  aria-label={t('letter.deleteNamed', names)}
                  title={t('letter.deleteNamed', names)}
                  className={cn(
                    'flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-semibold',
                    on ? 'hover:bg-black/10' : 'text-muted hover:bg-surface hover:text-ink'
                  )}
                >
                  <Trash2 size={14} aria-hidden />
                  {t('common.delete')}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {scope === 'job' && footer}
    </>
  )
}
