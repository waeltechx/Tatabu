import type { Db } from '../db/open'
import {
  ALT_PROVIDERS,
  CLI_ENGINES,
  VISION_PROVIDERS,
  cleanCliModel,
  type CliEngine,
  DEFAULT_AI_SETTINGS,
  SECRET_NAMES,
  normalizeBaseUrl,
  type AiSettings,
  type SecretName
} from '@shared/settings'
import type { ProviderCheck } from '@shared/ai'

/** Key/value settings stored as JSON in the `settings` table. */
export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return fallback
  try {
    return JSON.parse(row.value) as T
  } catch {
    return fallback
  }
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(
    key,
    JSON.stringify(value)
  )
}

export function getAiSettings(db: Db): AiSettings {
  const raw = getSetting<Partial<AiSettings>>(db, 'ai', {})
  const models: AiSettings['cliModels'] = {}
  const rawModels = raw.cliModels && typeof raw.cliModels === 'object' ? (raw.cliModels as Record<string, unknown>) : {}
  for (const id of CLI_ENGINES) {
    const m = rawModels[id]
    if (typeof m === 'string' && cleanCliModel(m)) models[id] = cleanCliModel(m)
  }
  return {
    cliEngine: CLI_ENGINES.includes(raw.cliEngine as never) ? (raw.cliEngine as CliEngine) : '',
    cliModels: models,
    useAltText: raw.useAltText === true,
    altProvider: ALT_PROVIDERS.includes(raw.altProvider as never) ? raw.altProvider! : DEFAULT_AI_SETTINGS.altProvider,
    altModel: typeof raw.altModel === 'string' ? raw.altModel : '',
    customName: typeof raw.customName === 'string' ? raw.customName : '',
    customBaseUrl: typeof raw.customBaseUrl === 'string' ? normalizeBaseUrl(raw.customBaseUrl) : '',
    customModel: typeof raw.customModel === 'string' ? raw.customModel : '',
    visionProvider: VISION_PROVIDERS.includes(raw.visionProvider as never)
      ? raw.visionProvider!
      : DEFAULT_AI_SETTINGS.visionProvider
  }
}

export function updateAiSettings(db: Db, patch: Partial<AiSettings>): AiSettings {
  const next = { ...getAiSettings(db), ...patch }
  if (!ALT_PROVIDERS.includes(next.altProvider)) next.altProvider = DEFAULT_AI_SETTINGS.altProvider
  if (!VISION_PROVIDERS.includes(next.visionProvider)) next.visionProvider = DEFAULT_AI_SETTINGS.visionProvider
  if (next.cliEngine && !CLI_ENGINES.includes(next.cliEngine)) next.cliEngine = ''
  if (patch.cliModels) next.cliModels = { ...getAiSettings(db).cliModels, ...patch.cliModels }
  // A model belongs to one provider; switching provider clears it.
  if (patch.altProvider && patch.altProvider !== getAiSettings(db).altProvider && patch.altModel === undefined) {
    next.altModel = ''
  }
  setSetting(db, 'ai', next)
  return next
}

// --- provider checks ("Test" results) ----------------------------------------

export function getChecks(db: Db): Partial<Record<SecretName, ProviderCheck>> {
  const raw = getSetting<Record<string, unknown>>(db, 'checks', {})
  const out: Partial<Record<SecretName, ProviderCheck>> = {}
  for (const name of SECRET_NAMES) {
    const c = raw[name] as Partial<ProviderCheck> | undefined
    if (c && typeof c.model === 'string' && typeof c.testedAt === 'string') {
      out[name] = {
        model: c.model,
        testedAt: c.testedAt,
        visionModel: typeof c.visionModel === 'string' ? c.visionModel : null
      }
    }
  }
  return out
}

export function setCheck(db: Db, name: SecretName, check: ProviderCheck | null): void {
  const all = getChecks(db)
  if (check) all[name] = check
  else delete all[name]
  setSetting(db, 'checks', all)
}
