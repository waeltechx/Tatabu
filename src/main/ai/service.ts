/**
 * The AI layer as the rest of the app sees it: which provider, key and model
 * each role uses, plus the Settings test. Keys are read here and go no further
 * than the provider's HTTPS endpoint.
 */
import type { ModelInfo, ProviderId } from '@shared/ai'
import { providerName, textProvider, visionOrder } from '@shared/ai'
import { CLI_NAMES, type CliEngine } from '@shared/settings'
import { getAiSettings, getChecks, setCheck } from '../repo/settings'
import { getDb, getSecrets, settingsView } from '../services'
import { AiError, type FetchFn } from './http'
import { chatJson, chatText, promptJson, singlePrompt, type ChatTarget } from './chat'
import { runCli } from './cli'
import { findVisionModel, listModelsLenient, testProvider } from './check'
import { PROVIDERS, pickDefaultModel } from './providers'
import { transcribe } from './voice'

let fetchFn: FetchFn = (input, init) => fetch(input, init)

/** For tests: replace the network. */
export function setFetch(fn: FetchFn): void {
  fetchFn = fn
}

function keyFor(provider: ProviderId): string {
  const key = getSecrets().get(provider)
  // The custom endpoint may be a local server that takes no key; its URL is what it can't do without.
  if (provider === 'custom') {
    if (!getAiSettings(getDb()).customBaseUrl) throw new AiError('AI_NO_ENDPOINT', provider)
    return key ?? ''
  }
  if (!key) throw new AiError('AI_NO_KEY', provider)
  return key
}

/** The base URL to call instead of the built-in one (only the custom provider has one). */
function baseUrlFor(provider: ProviderId): string | undefined {
  return provider === 'custom' ? getAiSettings(getDb()).customBaseUrl : undefined
}

/** The model the user picked for a provider, or '' to let the test / default decide. */
function userModelFor(provider: ProviderId): string {
  const ai = getAiSettings(getDb())
  if (provider === 'custom') return ai.customModel
  return provider !== 'groq' && ai.altProvider === provider ? ai.altModel : ''
}

/** The text model for a provider: the user's pick, else the one the last test chose, else the default. */
export function modelFor(provider: ProviderId): string {
  return userModelFor(provider) || getChecks(getDb())[provider]?.model || PROVIDERS[provider].defaultModel
}

/** Where a text task goes. `override` is the explicit "Try with <other provider>". */
export function textTarget(override?: ProviderId): ChatTarget {
  const provider = override ?? textProvider(settingsView())
  const key = keyFor(provider)
  const model = modelFor(provider)
  if (!model) throw new AiError('AI_MODEL_MISSING', 'no model chosen')
  return { provider, key, model, baseUrl: baseUrlFor(provider) }
}

/** A model of `provider` that reads images (found once, then remembered), or null if it has none. */
async function visionOn(provider: ProviderId): Promise<ChatTarget | null> {
  const text = textTarget(provider)
  const known = getChecks(getDb())[provider]
  if (known?.visionModel) return { ...text, model: known.visionModel }
  const models = await listModelsLenient(fetchFn, provider, text.key, text.baseUrl)
  const visionModel = await findVisionModel(fetchFn, provider, text.key, text.model, models, text.baseUrl)
  if (!visionModel) return null
  setCheck(getDb(), provider, {
    model: known?.model ?? text.model,
    testedAt: known?.testedAt ?? new Date().toISOString(),
    visionModel
  })
  return { ...text, model: visionModel }
}

/**
 * Where an image-reading task goes: the provider chosen for images, or (on "auto") the writing
 * provider and then every other provider with a key. `override` is the explicit "Try with <other>".
 */
export async function visionTarget(override?: ProviderId): Promise<ChatTarget> {
  const order = override ? [override] : visionOrder(settingsView())
  let failure: unknown = null
  let sawNoVision = false
  for (const provider of order) {
    try {
      const target = await visionOn(provider)
      if (target) return target
      sawNoVision = true
    } catch (err) {
      // One chosen provider: its own error (no key, offline...) says what to fix.
      if (order.length === 1) throw err
      failure ??= err
    }
  }
  if (failure && !sawNoVision) throw failure
  throw new AiError('AI_NO_VISION', order.join(', '))
}

const modelCache = new Map<ProviderId, { at: number; models: ModelInfo[] }>()
const MODEL_CACHE_MS = 10 * 60_000

export async function modelsFor(provider: ProviderId): Promise<ModelInfo[]> {
  const cached = modelCache.get(provider)
  if (cached && Date.now() - cached.at < MODEL_CACHE_MS) return cached.models
  const models = await listModelsLenient(fetchFn, provider, keyFor(provider), baseUrlFor(provider))
  modelCache.set(provider, { at: Date.now(), models })
  return models
}

/** Forgets what we learned about a provider (its key or model changed). */
export function forgetProvider(provider: ProviderId): void {
  modelCache.delete(provider)
  setCheck(getDb(), provider, null)
}

/** The Settings "Test" button. Remembers the result so the chips survive a restart. */
export async function testAndRemember(provider: ProviderId): Promise<void> {
  const userModel = userModelFor(provider)
  const outcome = await testProvider(
    fetchFn,
    provider,
    keyFor(provider),
    (models) => userModel || pickDefaultModel(provider, models),
    baseUrlFor(provider)
  )
  modelCache.set(provider, { at: Date.now(), models: outcome.models })
  setCheck(getDb(), provider, {
    model: outcome.model,
    testedAt: new Date().toISOString(),
    visionModel: outcome.visionModel
  })
}

export function transcribeAudio(audio: Uint8Array, mimeType: string, language?: string): Promise<string> {
  return transcribe(fetchFn, keyFor('groq'), audio, mimeType, language)
}

/**
 * The AI app on this computer that does the text work, or null for an API provider.
 * An explicit "Try with <provider>" after a failure always means an API provider.
 */
function activeCli(override?: ProviderId): { id: CliEngine; model: string } | null {
  if (override) return null
  const ai = getAiSettings(getDb())
  return ai.cliEngine ? { id: ai.cliEngine, model: ai.cliModels[ai.cliEngine] ?? '' } : null
}

/** Who answers a text task, for "Read with …" labels. Never throws for a missing key. */
export function writerLabel(override?: ProviderId): { provider: string; model: string } {
  const cli = activeCli(override)
  if (cli) return { provider: CLI_NAMES[cli.id], model: cli.model }
  const provider = override ?? textProvider(settingsView())
  return { provider: providerName(provider, getAiSettings(getDb())), model: modelFor(provider) }
}

/** The apps start up and think before they answer: give them more time than an API call. */
const cliTimeout = (ms?: number): number => Math.min(Math.max((ms ?? 90_000) * 2, 240_000), 600_000)

/** A text task on the active provider (or the one the user picked after a failure). */
export async function runText(
  system: string,
  user: string,
  opts?: Parameters<typeof chatText>[4],
  override?: ProviderId
): Promise<string> {
  const cli = activeCli(override)
  if (cli && !opts?.images?.length) {
    const reply = await runCli({ ...cli, prompt: singlePrompt(system, user), timeoutMs: cliTimeout(opts?.timeoutMs) })
    const fenced = reply.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```$/)
    return fenced?.[1] !== undefined ? fenced[1].trim() : reply
  }
  return chatText(fetchFn, textTarget(override), system, user, opts)
}

/** A structured task on the active provider. */
export function runJson<T>(req: Parameters<typeof chatJson<T>>[2], override?: ProviderId) {
  const cli = activeCli(override)
  if (cli && !req.images?.length) {
    return promptJson((prompt) => runCli({ ...cli, prompt, timeoutMs: cliTimeout(req.timeoutMs) }), req)
  }
  return chatJson(fetchFn, textTarget(override), req)
}

/** Settings "Test" for an AI app: a tiny question, timed. */
export async function testCli(id: CliEngine): Promise<{ ms: number; reply: string }> {
  const started = Date.now()
  const reply = await runCli({
    id,
    model: getAiSettings(getDb()).cliModels[id] ?? '',
    prompt: 'Reply with exactly the word: ready',
    timeoutMs: 180_000
  })
  return { ms: Date.now() - started, reply: reply.slice(0, 80) }
}

/** A structured task that looks at images, on a model of the active provider that can read them. */
export async function runVisionJson<T>(req: Parameters<typeof chatJson<T>>[2], override?: ProviderId) {
  return chatJson(fetchFn, await visionTarget(override), req)
}
