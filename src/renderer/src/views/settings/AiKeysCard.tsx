import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, Image, KeyRound, LoaderCircle, Mic, Monitor, PenLine, Plug, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { clsx } from 'clsx'
import {
  ALT_PROVIDERS,
  CLI_ENGINES,
  CLI_NAMES,
  VISION_PROVIDERS,
  cleanCliModel,
  normalizeBaseUrl,
  type AltProvider,
  type CliEngine,
  type SettingsView
} from '@shared/settings'
import { providerName, textProvider, textWriter, type ProviderId } from '@shared/ai'
import { errorCode, errorDetail, invoke, keys, useCliModels, useClis, useModels, useWrite } from '@/lib/api'
import { Button, Card, Chip, FieldLabel, inputClass, Segmented, Switch, TextInput } from '@/components/ui'
import { KeyField } from '@/components/KeyField'
import { MicButton } from '@/components/MicButton'

type KeyedProvider = Exclude<AltProvider, 'custom'>

const KEY_PAGES: Record<KeyedProvider, { host: string; url: string; placeholder: string }> = {
  gemini: {
    host: 'aistudio.google.com',
    url: 'https://aistudio.google.com/apikey',
    placeholder: 'AIza…'
  },
  openai: {
    host: 'platform.openai.com',
    url: 'https://platform.openai.com/api-keys',
    placeholder: 'sk-…'
  },
  openrouter: {
    host: 'openrouter.ai',
    url: 'https://openrouter.ai/keys',
    placeholder: 'sk-or-…'
  }
}

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-2" dir="ltr">
      {children}
    </a>
  )
}

/** "Test" for one provider. The result lands in settings (chips); a failure stays on the mutation. */
function useProviderTest(provider: ProviderId, keyMask: string) {
  const client = useQueryClient()
  const test = useMutation({
    mutationFn: () => invoke('ai:test', provider),
    onSuccess: (view) => {
      client.setQueryData(keys.settings, view)
      void client.invalidateQueries({ queryKey: keys.models(provider) })
    }
  })
  const { reset } = test
  // A new key starts with a clean slate: no old error, no old model list.
  useEffect(() => {
    reset()
    client.removeQueries({ queryKey: keys.models(provider) })
  }, [keyMask, provider, reset, client])
  return test
}

function TestButton({ pending, onClick }: { pending: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button onClick={onClick} disabled={pending}>
      {pending && <LoaderCircle className="animate-spin" />}
      {pending ? t('settings.ai.testing') : t('settings.ai.test')}
    </Button>
  )
}

/** Connected / error / saved, then the image chip when this provider does the text work. */
function StatusChips({
  provider,
  settings,
  error,
  children
}: {
  provider: ProviderId
  settings: SettingsView
  error: unknown
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const check = settings.checks[provider]
  const code = error ? errorCode(error) : null
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      {error ? (
        <Chip tone="pink" icon={<TriangleAlert />}>
          {code ? t(`errors.${code}`) : t('errors.generic')}
        </Chip>
      ) : check ? (
        <span title={check.model}>
          <Chip tone="green" icon={<Check />}>
            {t('settings.ai.connected')}
          </Chip>
        </span>
      ) : (
        <Chip tone="green" icon={<Check />}>
          {t('settings.ai.saved')}
        </Chip>
      )}
      {children}
      {!error &&
        check &&
        (settings.ai.visionProvider === 'auto' ? textProvider(settings) : settings.ai.visionProvider) === provider &&
        (check.visionModel ? (
          <span title={check.visionModel}>
            <Chip tone="blue" icon={<Image />}>
              {t('settings.ai.vision')}
            </Chip>
          </span>
        ) : (
          <Chip tone="pink" icon={<TriangleAlert />}>
            {t('settings.ai.noVision')}
          </Chip>
        ))}
    </div>
  )
}

function ModelSelect({ provider, settings }: { provider: KeyedProvider; settings: SettingsView }) {
  const { t } = useTranslation()
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const { data: models, isLoading, isError } = useModels(provider, settings.keys[provider].set)
  const value = settings.ai.altModel
  const check = settings.checks[provider]
  const auto = check && !value ? t('settings.ai.modelAuto', { model: check.model }) : t('settings.ai.modelAutoPlain')
  const list = models ?? []
  const options = value && !list.some((m) => m.id === value) ? [{ id: value, vision: null }, ...list] : list

  return (
    <>
      <FieldLabel htmlFor="alt-model">{t('settings.ai.model')}</FieldLabel>
      <div className="relative">
        <select
          id="alt-model"
          dir="ltr"
          value={value}
          disabled={!settings.keys[provider].set || setAi.isPending}
          onChange={(e) => setAi.mutate([{ altModel: e.target.value }])}
          className={clsx(
            inputClass,
            'cursor-pointer appearance-none pe-9 font-mono text-[12px] disabled:cursor-not-allowed'
          )}
        >
          <option value="">{auto}</option>
          {options.map((m) => (
            <option key={m.id} value={m.id}>
              {m.vision ? `${m.id} · ${t('settings.ai.readsImages')}` : m.id}
            </option>
          ))}
        </select>
        <ChevronDown size={16} className="pointer-events-none absolute end-[11px] top-1/2 -translate-y-1/2 text-muted" />
      </div>
      {(isLoading || isError) && (
        <p className="mt-1.5 text-[11.5px] text-muted">
          {isLoading ? t('settings.ai.modelsLoading') : t('settings.ai.modelsFailed')}
        </p>
      )}
    </>
  )
}

/** True for addresses on this computer, where plain http is fine. */
function isLocalHost(url: string): boolean {
  try {
    return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|.+\.localhost)$/i.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * The user's own OpenAI-compatible provider: a name, a base URL and a model id,
 * plus an optional key (local servers such as Ollama need none).
 */
function CustomProvider({ settings, secureStorage }: { settings: SettingsView; secureStorage: boolean }) {
  const { t } = useTranslation()
  const ids = { name: useId(), url: useId(), model: useId(), list: useId() }
  const { ai } = settings
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const key = settings.keys.custom
  const test = useProviderTest('custom', `${key.masked}|${ai.customBaseUrl}|${ai.customModel}`)
  const { data: models } = useModels('custom', Boolean(ai.customBaseUrl))
  const [draft, setDraft] = useState({
    name: ai.customName,
    url: ai.customBaseUrl,
    model: ai.customModel
  })

  // Follow the saved values whenever they change (after a save, or a reset elsewhere).
  useEffect(() => {
    setDraft({
      name: ai.customName,
      url: ai.customBaseUrl,
      model: ai.customModel
    })
  }, [ai.customName, ai.customBaseUrl, ai.customModel])

  const url = draft.url.trim()
  const normalized = normalizeBaseUrl(url)
  const dirty =
    draft.name.trim() !== ai.customName || normalized !== ai.customBaseUrl || draft.model.trim() !== ai.customModel
  const urlValid = !url || Boolean(normalized)
  const insecure = Boolean(normalized) && url.startsWith('http:') && !isLocalHost(url)

  function save(): void {
    setAi.mutate(
      [
        {
          customName: draft.name,
          customBaseUrl: draft.url,
          customModel: draft.model
        }
      ],
      {
        onSuccess: () => toast.success(t('settings.ai.customSaved'))
      }
    )
  }

  return (
    <div className="mt-2.5 rounded-card border-ui border-soft p-3">
      <div className="flex items-start gap-2.5">
        <Plug size={16} className="mt-0.5 shrink-0 text-muted" />
        <div>
          <b className="block text-[13px] font-semibold">{t('settings.ai.customTitle')}</b>
          <span className="text-[11.5px] leading-snug text-muted">{t('settings.ai.customDesc')}</span>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty && urlValid) save()
        }}
      >
        <div className="grid gap-x-3 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor={ids.name}>{t('settings.ai.customName')}</FieldLabel>
            <TextInput
              id={ids.name}
              dir="auto"
              maxLength={40}
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder={t('settings.ai.customNamePlaceholder')}
            />
          </div>
          <div>
            <FieldLabel htmlFor={ids.model}>{t('settings.ai.customModel')}</FieldLabel>
            <TextInput
              id={ids.model}
              dir="ltr"
              list={ids.list}
              spellCheck={false}
              autoComplete="off"
              value={draft.model}
              onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value }))}
              placeholder={t('settings.ai.customModelPlaceholder')}
              className="font-mono text-[12px]"
            />
            <datalist id={ids.list}>
              {(models ?? []).map((m) => (
                <option key={m.id} value={m.id} />
              ))}
            </datalist>
          </div>
        </div>
        <FieldLabel htmlFor={ids.url}>{t('settings.ai.customUrl')}</FieldLabel>
        <TextInput
          id={ids.url}
          dir="ltr"
          type="url"
          spellCheck={false}
          autoComplete="off"
          value={draft.url}
          aria-invalid={!urlValid}
          onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
          placeholder={t('settings.ai.customUrlPlaceholder')}
          className={clsx('font-mono text-[12px]', !urlValid && 'border-paper-ink')}
        />
        <p className={clsx('mt-1.5 text-[11.5px] leading-snug', urlValid ? 'text-muted' : 'font-medium text-ink')}>
          {urlValid ? t('settings.ai.customUrlHint') : t('errors.AI_NO_ENDPOINT')}
        </p>
        {insecure && (
          <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-ink">
            <TriangleAlert size={13} className="mt-px shrink-0" />
            {t('settings.ai.customLocalHttp')}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <Button type="submit" variant="primary" disabled={!dirty || !urlValid || setAi.isPending}>
            {t('common.save')}
          </Button>
          <TestButton
            pending={test.isPending}
            onClick={() => (ai.customBaseUrl ? test.mutate() : toast.message(t('settings.ai.customNeedsUrl')))}
          />
        </div>
      </form>

      <KeyField
        name="custom"
        status={key}
        label={t('settings.ai.customKey')}
        placeholder="sk-…"
        disabled={!secureStorage}
        className="mt-1"
      />
      {ai.customBaseUrl && (
        <StatusChips provider="custom" settings={settings} error={test.error}>
          <Chip tone="purple">{t('settings.ai.textAll')}</Chip>
        </StatusChips>
      )}
    </div>
  )
}

/** Who reads images. Only "Teach your design" needs it, so writing can stay on Groq. */
function VisionSection({ settings }: { settings: SettingsView }) {
  const { t } = useTranslation()
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const { ai, keys: keyStatus, secureStorage } = settings
  const choice = ai.visionProvider
  const keyed = choice === 'gemini' || choice === 'openai' || choice === 'openrouter' ? choice : null
  const page = keyed ? KEY_PAGES[keyed] : null
  const status = keyed ? keyStatus[keyed] : null
  const test = useProviderTest(keyed ?? 'gemini', status?.masked ?? '')
  // The key (or custom endpoint) is already on screen above: Groq always (writing or voice), the others when they write.
  const shownAbove = choice === 'groq' || (!ai.cliEngine && ai.useAltText && ai.altProvider === choice)
  const writing = textWriter(settings).name

  return (
    <>
      <Divider />
      <SectionHead icon={<Image />} title={t('settings.ai.visionTitle')} desc={t('settings.ai.visionDesc', { name: writing })} />
      <div className="mt-2">
        <Segmented
          label={t('settings.ai.visionTitle')}
          value={choice}
          onChange={(visionProvider) => setAi.mutate([{ visionProvider }])}
          options={VISION_PROVIDERS.map((p) => ({
            value: p,
            label:
              p === 'auto'
                ? t('settings.ai.visionAuto')
                : p === 'custom'
                  ? ai.customName.trim() || t('settings.ai.customShort')
                  : providerName(p),
            icon: p === 'custom' ? <Plug /> : undefined
          }))}
        />
      </div>

      {choice === 'auto' ? (
        <p className="mt-2 text-[11.5px] leading-snug text-muted">{t('settings.ai.visionAutoHint')}</p>
      ) : shownAbove ? (
        <p className="mt-2 text-[11.5px] leading-snug text-muted">
          {t('settings.ai.visionSameKey', { name: providerName(choice, ai) })}
        </p>
      ) : keyed && page && status ? (
        <>
          <KeyField
            key={keyed}
            name={keyed}
            status={status}
            label={`${t('settings.ai.apiKey')} · ${providerName(keyed)}`}
            placeholder={page.placeholder}
            disabled={!secureStorage}
            actions={<TestButton pending={test.isPending} onClick={() => test.mutate()} />}
          />
          {status.set ? (
            <StatusChips provider={keyed} settings={settings} error={test.error} />
          ) : (
            <p className="mt-2 text-[11.5px] leading-snug text-muted">
              {keyed === 'gemini' && <>{t('settings.ai.visionGeminiTip')} </>}
              {t('settings.ai.getKeyAt')} <ExternalLink href={page.url}>{page.host}</ExternalLink>
            </p>
          )}
        </>
      ) : (
        <CustomProvider settings={settings} secureStorage={secureStorage} />
      )}
    </>
  )
}

function TryVoice() {
  const { t } = useTranslation()
  const [heard, setHeard] = useState('')
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <b className="block text-[13px] font-semibold">{t('settings.ai.tryVoice')}</b>
          <span className="text-[11.5px] text-muted">{t('settings.ai.tryVoiceHint')}</span>
        </div>
        <MicButton onText={setHeard} />
      </div>
      {heard && (
        <p className="mt-2.5 rounded-card border-ui border-soft bg-field px-3 py-2 text-[12.5px] leading-relaxed">
          <span className="label-mono me-2">{t('settings.ai.heard')}</span>
          <span dir="auto">{heard}</span>
        </p>
      )}
    </div>
  )
}

function Divider() {
  return <div className="mt-4 h-[1.5px] bg-soft" />
}

/** The heading of one part of the card: what it is for, in one line. */
function SectionHead({ icon, title, desc, aside }: { icon: ReactNode; title: string; desc: string; aside?: ReactNode }) {
  return (
    <div className="mt-3.5 flex items-start justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0 text-muted [&_svg]:size-4">{icon}</span>
        <div>
          <b className="block text-[13.5px] font-semibold">{title}</b>
          <span className="text-[11.5px] leading-snug text-muted">{desc}</span>
        </div>
      </div>
      {aside}
    </div>
  )
}

/** The Groq key: voice always, and text work when Groq is the writer. */
function GroqKey({ settings, writes }: { settings: SettingsView; writes: boolean }) {
  const { t } = useTranslation()
  const groq = settings.keys.groq
  const test = useProviderTest('groq', groq.masked)
  return (
    <>
      <KeyField
        name="groq"
        status={groq}
        label={t('settings.ai.groqKey')}
        placeholder="gsk_…"
        disabled={!settings.secureStorage}
        actions={<TestButton pending={test.isPending} onClick={() => test.mutate()} />}
      />
      {groq.set ? (
        <StatusChips provider="groq" settings={settings} error={test.error}>
          <Chip tone="yellow" icon={<Mic />}>
            {t('settings.ai.voice')}
          </Chip>
          {writes && <Chip tone="purple">{t('settings.ai.textAll')}</Chip>}
        </StatusChips>
      ) : (
        <p className="mt-2 text-[11.5px] leading-snug text-muted">
          {t('settings.ai.getKey')} <ExternalLink href="https://console.groq.com/keys">console.groq.com</ExternalLink>
        </p>
      )}
    </>
  )
}

/** Writing with an API key: Groq, Gemini, OpenAI, OpenRouter or the user's own endpoint. */
function ApiWriter({ settings }: { settings: SettingsView }) {
  const { t } = useTranslation()
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const { ai, keys: keyStatus, secureStorage } = settings
  const current: ProviderId = ai.useAltText ? ai.altProvider : 'groq'
  const alt = keyStatus[ai.altProvider]
  const keyed = ai.useAltText && ai.altProvider !== 'custom' ? ai.altProvider : null
  const altPage = keyed ? KEY_PAGES[keyed] : null
  const altTest = useProviderTest(ai.altProvider, alt.masked)

  return (
    <>
      <FieldLabel>{t('settings.ai.provider')}</FieldLabel>
      <Segmented
        label={t('settings.ai.provider')}
        value={current}
        onChange={(p) => setAi.mutate([p === 'groq' ? { useAltText: false } : { useAltText: true, altProvider: p as AltProvider }])}
        options={(['groq', ...ALT_PROVIDERS] as ProviderId[]).map((p) => ({
          value: p,
          label: p === 'custom' ? ai.customName.trim() || t('settings.ai.customShort') : providerName(p),
          icon: p === 'custom' ? <Plug /> : undefined
        }))}
      />
      {current === 'groq' ? (
        <GroqKey settings={settings} writes />
      ) : keyed && altPage ? (
        <>
          <KeyField
            key={ai.altProvider}
            name={ai.altProvider}
            status={alt}
            label={`${t('settings.ai.apiKey')} · ${providerName(keyed)}`}
            placeholder={altPage.placeholder}
            disabled={!secureStorage}
            actions={<TestButton pending={altTest.isPending} onClick={() => altTest.mutate()} />}
          />
          {alt.set ? (
            <>
              <ModelSelect provider={keyed} settings={settings} />
              <StatusChips provider={ai.altProvider} settings={settings} error={altTest.error}>
                <Chip tone="purple">{t('settings.ai.textAll')}</Chip>
              </StatusChips>
            </>
          ) : (
            <p className="mt-2 text-[11.5px] leading-snug text-muted">
              {t('settings.ai.getKeyAt')} <ExternalLink href={altPage.url}>{altPage.host}</ExternalLink>
            </p>
          )}
        </>
      ) : (
        <CustomProvider settings={settings} secureStorage={secureStorage} />
      )}
    </>
  )
}

const INSTALL: Record<CliEngine, string> = {
  claude: 'irm https://claude.ai/install.ps1 | iex',
  codex: 'npm install -g @openai/codex',
  opencode: 'npm install -g opencode-ai',
  antigravity: 'irm https://antigravity.google/cli/install.ps1 | iex'
}
const INSTALL_UNIX: Record<CliEngine, string> = {
  claude: 'curl -fsSL https://claude.ai/install.sh | bash',
  codex: 'npm install -g @openai/codex',
  opencode: 'npm install -g opencode-ai',
  antigravity: 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
}
const SIGN_IN: Record<CliEngine, string> = {
  claude: 'claude',
  codex: 'codex login',
  opencode: 'opencode auth login',
  antigravity: 'agy'
}

/** The model for one AI app: free text with the app's own suggestions; empty = its default. */
function CliModel({ id, settings }: { id: CliEngine; settings: SettingsView }) {
  const { t } = useTranslation()
  const listId = useId()
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const saved = settings.ai.cliModels[id] ?? ''
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved, id])
  const { data: models } = useCliModels(id, true)
  const clean = cleanCliModel(draft)
  const valid = !draft.trim() || Boolean(clean)
  const commit = (): void => {
    if (valid && clean !== saved) setAi.mutate([{ cliModels: { [id]: clean } }], { onSuccess: () => toast.success(t('settings.ai.cliModelSaved')) })
  }
  return (
    <>
      <FieldLabel htmlFor={`${listId}-in`}>{t('settings.ai.model')}</FieldLabel>
      <TextInput
        id={`${listId}-in`}
        dir="ltr"
        list={listId}
        spellCheck={false}
        autoComplete="off"
        value={draft}
        aria-invalid={!valid}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        placeholder={t('settings.ai.cliModelDefault')}
        className="font-mono text-[12px]"
      />
      <datalist id={listId}>
        {(models ?? []).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <p className="mt-1.5 text-[11.5px] leading-snug text-muted">
        {id === 'claude' ? t('settings.ai.cliModelHintClaude') : t('settings.ai.cliModelHint')}
      </p>
    </>
  )
}

/** Writing with an AI app the user already signed in to on this computer: no key needed. */
function CliWriter({ settings }: { settings: SettingsView }) {
  const { t } = useTranslation()
  const { data: clis, isLoading, refetch, isFetching } = useClis()
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const chosen = settings.ai.cliEngine
  const test = useMutation({ mutationFn: (id: CliEngine) => invoke('ai:testCli', id) })
  const { reset } = test
  useEffect(() => reset(), [chosen, settings.ai.cliModels, reset])
  const mac = navigator.userAgent.includes('Mac') || navigator.userAgent.includes('Linux')
  const code = test.error ? errorCode(test.error) : null

  if (isLoading || !clis) {
    return (
      <p className="mt-3 flex items-center gap-2 text-[12px] text-muted">
        <LoaderCircle size={14} className="animate-spin" />
        {t('settings.ai.cliLooking')}
      </p>
    )
  }
  const status = clis.find((c) => c.id === chosen)

  return (
    <>
      <div role="radiogroup" aria-label={t('settings.ai.sourceCli')} className="mt-3 grid grid-cols-2 gap-2">
        {CLI_ENGINES.map((id) => {
          const c = clis.find((x) => x.id === id)
          const on = chosen === id
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!c?.installed}
              onClick={() => setAi.mutate([{ cliEngine: id }])}
              className={clsx(
                'flex cursor-pointer items-center justify-between gap-2 rounded-card border-ui px-3 py-2 text-start disabled:cursor-not-allowed',
                on ? 'border-strong bg-yellow text-on-accent' : 'border-soft bg-field text-ink',
                !c?.installed && 'opacity-60'
              )}
            >
              <span className="text-[12.5px] font-semibold">{CLI_NAMES[id]}</span>
              <span className="font-mono text-[10.5px] opacity-80">
                {c?.installed ? (c.version ? `v${c.version}` : t('settings.ai.cliInstalled')) : t('settings.ai.cliMissing')}
              </span>
            </button>
          )
        })}
      </div>

      {status?.installed ? (
        <>
          <CliModel id={status.id} settings={settings} />
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <Button onClick={() => test.mutate(status.id)} disabled={test.isPending}>
              {test.isPending && <LoaderCircle className="animate-spin" />}
              {test.isPending ? t('settings.ai.testing') : t('settings.ai.test')}
            </Button>
            {test.data && (
              <Chip tone="green" icon={<Check />}>
                {t('settings.ai.cliAnswered', { seconds: (test.data.ms / 1000).toFixed(1) })}
              </Chip>
            )}
            {test.error ? (
              <span title={errorDetail(test.error)}>
                <Chip tone="pink" icon={<TriangleAlert />}>
                  {code ? t(`errors.${code}`) : t('errors.generic')}
                </Chip>
              </span>
            ) : null}
            <Chip tone="purple">{t('settings.ai.textAll')}</Chip>
          </div>
          {code === 'AI_CLI_SIGNIN' && (
            <p className="mt-2 text-[11.5px] leading-snug text-muted">
              {t('settings.ai.cliSignIn')}{' '}
              <code dir="ltr" className="rounded bg-field px-1 font-mono text-[11px] text-ink">
                {SIGN_IN[status.id]}
              </code>
            </p>
          )}
          <p className="mt-2 text-[11.5px] leading-snug text-muted">{t('settings.ai.cliNote')}</p>
        </>
      ) : (
        <div className="mt-2.5 rounded-card border-ui border-soft p-3 text-[11.5px] leading-relaxed text-muted">
          <p>{clis.some((c) => c.installed) ? t('settings.ai.cliPick') : t('settings.ai.cliNone')}</p>
          <ul className="mt-1.5 space-y-1">
            {CLI_ENGINES.filter((id) => !clis.find((c) => c.id === id)?.installed).map((id) => (
              <li key={id}>
                <b className="text-ink">{CLI_NAMES[id]}:</b>{' '}
                <code dir="ltr" className="rounded bg-field px-1 font-mono text-[11px] text-ink">
                  {mac ? INSTALL_UNIX[id] : INSTALL[id]}
                </code>
              </li>
            ))}
          </ul>
          <Button className="mt-2.5" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching && <LoaderCircle className="animate-spin" />}
            {t('settings.ai.cliRecheck')}
          </Button>
        </div>
      )}
    </>
  )
}

/** Who writes: one choice between an API key and an AI app on this computer. */
function WritingSection({ settings }: { settings: SettingsView }) {
  const { t } = useTranslation()
  const setAi = useWrite(keys.settings, (patch: Partial<SettingsView['ai']>) => invoke('settings:setAi', patch))
  const { data: clis } = useClis()
  const [source, setSource] = useState<'api' | 'cli'>(settings.ai.cliEngine ? 'cli' : 'api')
  useEffect(() => {
    if (settings.ai.cliEngine) setSource('cli')
  }, [settings.ai.cliEngine])
  const writer = textWriter(settings)

  function pick(next: 'api' | 'cli'): void {
    setSource(next)
    if (next === 'api' && settings.ai.cliEngine) setAi.mutate([{ cliEngine: '' }])
    if (next === 'cli' && !settings.ai.cliEngine) {
      const first = clis?.find((c) => c.installed)
      if (first) setAi.mutate([{ cliEngine: first.id }])
    }
  }

  return (
    <>
      <SectionHead
        icon={<PenLine />}
        title={t('settings.ai.writeTitle')}
        desc={t('settings.ai.writeDesc')}
        aside={
          <span className="shrink-0 text-end font-mono text-[11px] leading-snug whitespace-nowrap text-muted" title={writer.model}>
            {writer.name}
            {writer.model ? ` · ${writer.model}` : ''}
          </span>
        }
      />
      <div className="mt-2.5">
        <Segmented
          label={t('settings.ai.writeTitle')}
          value={source}
          onChange={pick}
          options={[
            { value: 'api', label: t('settings.ai.sourceApi'), icon: <KeyRound /> },
            { value: 'cli', label: t('settings.ai.sourceCli'), icon: <Monitor /> }
          ]}
        />
      </div>
      {source === 'api' ? <ApiWriter settings={settings} /> : <CliWriter settings={settings} />}
    </>
  )
}

/** Dictation needs Groq. Its key is shown here unless Groq already writes (then it is above). */
function VoiceSection({ settings }: { settings: SettingsView }) {
  const { t } = useTranslation()
  const groqWrites = !settings.ai.cliEngine && !settings.ai.useAltText
  return (
    <>
      <Divider />
      <SectionHead icon={<Mic />} title={t('settings.ai.voiceTitle')} desc={t('settings.ai.voiceDesc')} />
      {groqWrites ? (
        <p className="mt-2 text-[11.5px] leading-snug text-muted">{t('settings.ai.voiceSameKey')}</p>
      ) : (
        <GroqKey settings={settings} writes={false} />
      )}
      {settings.keys.groq.set && <TryVoice />}
    </>
  )
}

export function AiKeysCard({ settings }: { settings: SettingsView }) {
  const { t } = useTranslation()
  return (
    <Card label={t('settings.ai.label')} title={t('settings.ai.title')} description={t('settings.ai.desc')}>
      {!settings.secureStorage && (
        <div className="mb-2 flex items-start gap-2 rounded-card border-ui border-paper-ink bg-pink px-3 py-2.5 text-[12px] text-paper-ink">
          <TriangleAlert size={15} className="mt-px shrink-0" />
          {t('settings.ai.noSecureStorage')}
        </div>
      )}
      <WritingSection settings={settings} />
      <VoiceSection settings={settings} />
      <VisionSection settings={settings} />
    </Card>
  )
}
