/** Types shared by the main process and the renderer for settings and storage. */
import type { ProviderCheck } from './ai'

/**
 * Providers that can take over text work (or read images) while Groq keeps voice.
 * `custom` is any OpenAI-compatible endpoint the user adds themselves.
 */
export const ALT_PROVIDERS = ['gemini', 'openai', 'openrouter', 'custom'] as const
export type AltProvider = (typeof ALT_PROVIDERS)[number]

/**
 * Who reads images (only "Teach your design" needs it). `auto` tries the writing provider first,
 * then any other provider that has a key, so writing can stay on Groq.
 */
export const VISION_PROVIDERS = ['auto', 'groq', ...ALT_PROVIDERS] as const
export type VisionProvider = (typeof VISION_PROVIDERS)[number]

/** Every API key the app can hold. Stored encrypted, never sent to the renderer in full unless revealed. */
export const SECRET_NAMES = ['groq', ...ALT_PROVIDERS] as const
export type SecretName = (typeof SECRET_NAMES)[number]

/**
 * AI apps installed on the user's computer that can do the text work instead of an API key:
 * they run with the user's own sign-in (Claude, ChatGPT, Google…), so no key is needed.
 */
export const CLI_ENGINES = ['claude', 'codex', 'opencode', 'antigravity'] as const
export type CliEngine = (typeof CLI_ENGINES)[number]

export const CLI_NAMES: Record<CliEngine, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  antigravity: 'Antigravity'
}

/** A model name a CLI may be given on its command line: letters, digits and a few separators only. */
export function cleanCliModel(raw: string): string {
  const value = raw.trim().slice(0, 120)
  return /^[\w.:/@#\[\]-]*$/.test(value) ? value : ''
}

/** What Settings knows about one installed AI app. */
export interface CliStatus {
  id: CliEngine
  installed: boolean
  version: string
  /** Model names worth suggesting (the user may type any other). */
  models: string[]
}

export interface AiSettings {
  /**
   * When set, analysis and writing run on this AI app on the computer instead of an API.
   * Voice stays on Groq and images on an API provider.
   */
  cliEngine: CliEngine | ''
  /** The model chosen per AI app; empty = the app's own default. */
  cliModels: Partial<Record<CliEngine, string>>
  /** When true, analysis and writing use `altProvider`; Groq stays on voice. */
  useAltText: boolean
  altProvider: AltProvider
  /** Chosen model id for the alternative provider. Empty = provider default (picked in Phase 2). */
  altModel: string
  /** The user's own provider: a display name, an OpenAI-compatible base URL and a model id. */
  customName: string
  customBaseUrl: string
  customModel: string
  /** The provider that reads images; writing is unaffected. */
  visionProvider: VisionProvider
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  cliEngine: '',
  cliModels: {},
  useAltText: false,
  altProvider: 'gemini',
  altModel: '',
  customName: '',
  customBaseUrl: '',
  customModel: '',
  visionProvider: 'auto'
}

/** A usable custom base URL: http(s) with a host. Returns the trimmed URL without a trailing slash, or ''. */
export function normalizeBaseUrl(raw: string): string {
  const value = raw.trim().replace(/\/+$/, '')
  if (!value) return ''
  try {
    const url = new URL(value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) return ''
    return value
  } catch {
    return ''
  }
}

export interface KeyStatus {
  set: boolean
  /** Masked form for display, e.g. "gsk_••••••••••••••••7Qx2". Empty when not set. */
  masked: string
}

export interface SettingsView {
  ai: AiSettings
  keys: Record<SecretName, KeyStatus>
  /** Absolute path of the documents folder (per-application folders live here). */
  dataFolder: string
  onboarded: boolean
  /** False when the OS offers no secure storage; keys can't be saved then. */
  secureStorage: boolean
  /** Last successful connection test per provider. */
  checks: Partial<Record<SecretName, ProviderCheck>>
  /** Paper size for every printed document. */
  paper: 'A4' | 'Letter'
}

export interface Referee {
  id: string
  name: string
  affiliation: string
  relationship: string
  /** Print the relationship line on the References page. Off by default. */
  includeRelationship: boolean
  email: string
  phone: string
  address: string
}

export type RefereeInput = Omit<Referee, 'id'> & { id?: string }

export const EMPTY_REFEREE: RefereeInput = {
  name: '',
  affiliation: '',
  relationship: '',
  includeRelationship: false,
  email: '',
  phone: '',
  address: ''
}

export interface DocLanguage {
  id: string
  name: string
  dir: 'ltr' | 'rtl'
  /** English and Arabic ship with the app and can't be removed. */
  builtin: boolean
}

export interface ImportedFile {
  id: string
  filename: string
}

/** Error codes thrown by the main process; the renderer translates them. */
export const ERROR_CODES = [
  'SECURE_STORAGE_UNAVAILABLE',
  'FOLDER_NOT_EMPTY',
  'FOLDER_INSIDE_CURRENT',
  'LANGUAGE_EXISTS',
  'LANGUAGE_NAME_EMPTY',
  'LANGUAGE_BUILTIN',
  'REFEREE_NAME_EMPTY',
  'NOT_FOUND',
  // AI and voice
  'AI_NO_KEY',
  'AI_NO_ENDPOINT',
  'AI_AUTH',
  'AI_RATE_LIMIT',
  'AI_MODEL_MISSING',
  'AI_SERVER',
  'AI_TIMEOUT',
  'AI_NETWORK',
  'AI_BAD_REQUEST',
  'AI_INVALID_OUTPUT',
  'AI_NO_VISION',
  'AI_CLI_MISSING',
  'AI_CLI_FAILED',
  'AI_CLI_SIGNIN',
  'AUDIO_TOO_LARGE',
  'AUDIO_EMPTY',
  // Applications and files
  'UNDO_EXPIRED',
  'NOTHING_TO_COMBINE',
  'FILE_MISSING',
  'TEXT_EMPTY',
  'UNSUPPORTED_FILE',
  'CV_NO_TEXT',
  'PDF_FAILED',
  'MASTER_CV_MISSING',
  'FILE_TOO_LARGE',
  'DESIGN_ROUNDS',
  'NO_APPLICATIONS',
  'BACKUP_INVALID',
  'BACKUP_TOO_NEW',
  // Raised in the renderer
  'MIC_DENIED',
  'MIC_UNAVAILABLE'
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]
