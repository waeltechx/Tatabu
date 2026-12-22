/**
 * AI apps on this computer (Claude Code, Codex, OpenCode, Antigravity) as a text backend.
 *
 * Each runs once per task in "print" mode with the user's own sign-in, so no API key is
 * needed. The prompt always goes through stdin (never the command line, which is short on
 * Windows and would show in process lists); the arguments are fixed flags and a checked
 * model name. The apps run in an empty folder of their own with their tools turned off or
 * denied, so they can only answer.
 */
import { spawn, execFile, execFileSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CLI_ENGINES, cleanCliModel, type CliEngine, type CliStatus } from '@shared/settings'
import { AiError } from './http'

// --- finding the apps --------------------------------------------------------------------

const BINARIES: Record<CliEngine, string> = {
  claude: 'claude',
  codex: 'codex',
  opencode: 'opencode',
  antigravity: 'agy'
}

/** Model names worth suggesting. OpenCode and Antigravity list their own (see `cliModels`). */
const SUGGESTED: Record<CliEngine, string[]> = {
  claude: ['sonnet', 'opus', 'haiku'],
  codex: [],
  opencode: [],
  antigravity: []
}

/** Where the official installers put the apps: an app started from the Start menu / Dock may get a short PATH. */
function extraDirs(): string[] {
  const home = homedir()
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    const roaming = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
    return [
      join(home, '.local', 'bin'),
      join(local, 'Programs', 'OpenAI', 'Codex', 'bin'),
      join(local, 'agy', 'bin'),
      join(home, '.opencode', 'bin'),
      join(roaming, 'npm'),
      join(local, 'Microsoft', 'WinGet', 'Links')
    ]
  }
  return [
    join(home, '.local', 'bin'),
    join(home, '.opencode', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin'
  ]
}

let loginPath: string | null | undefined
/** macOS/Linux apps opened from the Dock don't get the shell's PATH: ask the login shell once. */
function shellPath(): string {
  if (process.platform === 'win32') return ''
  if (loginPath === undefined) {
    try {
      const sh = process.env.SHELL || '/bin/zsh'
      loginPath = execFileSync(sh, ['-ilc', 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 4000 }).trim()
    } catch {
      loginPath = null
    }
  }
  return loginPath ?? ''
}

function searchPath(): string[] {
  const dirs = [...(process.env.PATH ?? process.env.Path ?? '').split(delimiter), ...shellPath().split(':'), ...extraDirs()]
  return [...new Set(dirs.filter(Boolean))]
}

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

export function findCli(id: CliEngine): string | null {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of searchPath()) {
    for (const ext of exts) {
      const p = join(dir, BINARIES[id] + ext)
      if (existsSync(p) && isFile(p)) return p
    }
  }
  return null
}

// --- running -----------------------------------------------------------------------------

function childEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  env.PATH = searchPath().join(delimiter)
  if (process.platform === 'win32') delete env.Path
  delete env.ELECTRON_RUN_AS_NODE // never leak Electron's own switch into the app
  env.NO_COLOR = '1'
  return env
}

/** npm installs give `.cmd` shims, which Windows only runs through cmd.exe. */
const needsShell = (bin: string): boolean => process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)

/** Quotes one argument for cmd.exe. Arguments are fixed flags, a checked model name or a temp path. */
function cmdQuote(arg: string): string {
  if (/["%^&|<>!\r\n]/.test(arg)) throw new AiError('AI_CLI_FAILED', 'unsafe argument')
  return arg === '' ? '""' : /[\s()]/.test(arg) ? `"${arg}"` : arg
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.pid === undefined) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {})
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
}

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
}

/** Runs the app once with `input` on stdin and collects what it prints. */
function run(bin: string, args: string[], input: string, cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const shell = needsShell(bin)
    const child = shell
      ? spawn([cmdQuote(bin), ...args.map(cmdQuote)].join(' '), [], {
          cwd,
          env: childEnv(),
          shell: true,
          windowsHide: true
        })
      : spawn(bin, args, { cwd, env: childEnv(), windowsHide: true, detached: process.platform !== 'win32' })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout!.setEncoding('utf8')
    child.stderr!.setEncoding('utf8')
    child.stdout!.on('data', (d: string) => (stdout += d))
    child.stderr!.on('data', (d: string) => (stderr = (stderr + d).slice(-8000)))
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child)
    }, timeoutMs)
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(new AiError('AI_CLI_FAILED', err.message.slice(0, 200)))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (timedOut) reject(new AiError('AI_TIMEOUT'))
      else resolve({ code, stdout, stderr })
    })
    child.stdin!.on('error', () => {})
    child.stdin!.end(input, 'utf8')
  })
}

/** A folder of our own to run in, so no project settings, hooks or files are picked up. */
function workDir(): string {
  const dir = join(tmpdir(), 'tatabu-ai')
  mkdirSync(dir, { recursive: true })
  // OpenCode reads opencode.json from the folder it runs in: no edits, shell, web or sub-agents.
  const deny = (action: string): { action: string; resource: string; effect: 'deny' } => ({
    action,
    resource: '*',
    effect: 'deny'
  })
  writeFileSync(
    join(dir, 'opencode.json'),
    JSON.stringify({ permissions: ['edit', 'shell', 'webfetch', 'subagent', 'external_directory'].map(deny) }, null, 2)
  )
  return dir
}

const stripAnsi = (s: string): string => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')

/** The app's own words about a failure, shortened, for the error toast. */
function failure(stderr: string, stdout = ''): AiError {
  const text = stripAnsi(`${stderr}\n${stdout}`).replace(/\s+/g, ' ').trim()
  const detail = text.slice(-240)
  if (/not (logged|signed) in|log ?in|sign ?in|authenticat|unauthori[sz]ed|\b401\b|api key/i.test(text)) {
    return new AiError('AI_CLI_SIGNIN', detail)
  }
  if (/rate.?limit|usage limit|quota|\b429\b|too many requests/i.test(text)) return new AiError('AI_RATE_LIMIT', detail)
  return new AiError('AI_CLI_FAILED', detail)
}

/** Each line of output that is a JSON object. */
function jsonLines(stdout: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const line of stdout.split(/\r?\n/)) {
    const t = line.trim()
    if (!t.startsWith('{')) continue
    try {
      out.push(JSON.parse(t) as Record<string, unknown>)
    } catch {
      // A line that only looks like JSON: skip it.
    }
  }
  return out
}

/** Short instructions that replace the coding-agent persona: the real task is in the prompt. */
const PERSONA =
  'You are a careful writing assistant inside a job-application app. Follow the instructions in the message exactly and answer with the requested output only. Do not use tools, read files or browse.'

/** Parses one app's output into the reply text. Exported for tests. */
export function readReply(id: CliEngine, result: RunResult, lastMessageFile?: string): string {
  const { stdout, stderr, code } = result
  switch (id) {
    case 'claude': {
      const env = jsonLines(stdout).find((o) => o.type === 'result') ?? jsonLines(stdout).at(-1)
      if (!env) throw failure(stderr, stdout)
      if (env.is_error === true || (env.subtype && env.subtype !== 'success')) {
        throw failure(String(env.result ?? env.subtype ?? ''), stderr)
      }
      return typeof env.result === 'string' ? env.result : ''
    }
    case 'codex': {
      const text = lastMessageFile && existsSync(lastMessageFile) ? readFileSync(lastMessageFile, 'utf8') : ''
      if (code !== 0 && !text.trim()) throw failure(stderr, stdout)
      return text
    }
    case 'opencode': {
      const events = jsonLines(stdout)
      const error = events.find((e) => e.type === 'error')
      const text = events
        .filter((e) => e.type === 'text')
        .map((e) => String((e.part as { text?: unknown } | undefined)?.text ?? ''))
        .join('')
      if (!text.trim() && (error || code !== 0)) throw failure(JSON.stringify(error?.error ?? error ?? '') + stderr, stdout)
      return text
    }
    case 'antigravity': {
      const events = jsonLines(stdout)
      const result = events.find((e) => e.event === 'result')?.result as
        { status?: string; response?: string; error?: string } | undefined
      if (!result) throw failure(stderr, stdout)
      if (result.status !== 'SUCCESS') throw failure(String(result.error ?? result.status ?? ''), stderr)
      return String(result.response ?? '')
    }
  }
}

export interface CliCall {
  id: CliEngine
  /** Empty = the app's default model. */
  model: string
  prompt: string
  timeoutMs: number
}

/** One question to one app; returns its plain-text answer. */
export async function runCli(call: CliCall): Promise<string> {
  const bin = findCli(call.id)
  if (!bin) throw new AiError('AI_CLI_MISSING', call.id)
  const model = cleanCliModel(call.model)
  const cwd = workDir()
  let args: string[]
  let input = call.prompt
  let lastMessage: string | undefined
  switch (call.id) {
    case 'claude':
      args = [
        '-p',
        '--output-format',
        'json',
        '--tools',
        '',
        '--strict-mcp-config',
        '--no-session-persistence',
        '--disable-slash-commands',
        '--setting-sources',
        '',
        '--system-prompt',
        PERSONA,
        ...(model ? ['--model', model] : [])
      ]
      break
    case 'codex':
      lastMessage = join(cwd, `codex-${randomUUID()}.txt`)
      args = [
        'exec',
        '--skip-git-repo-check',
        '--ephemeral',
        '--ignore-user-config',
        '--ignore-rules',
        '-s',
        'read-only',
        ...(model ? ['-m', model] : []),
        '-o',
        lastMessage,
        '-'
      ]
      input = `${PERSONA}\n\n${call.prompt}`
      break
    case 'opencode':
      args = ['run', '--format', 'json', ...(model ? ['-m', model] : [])]
      input = `${PERSONA}\n\n${call.prompt}`
      break
    case 'antigravity':
      // agy reads a prompt from stdin only as stream-json messages.
      args = [
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--print-timeout',
        `${Math.ceil(call.timeoutMs / 1000)}s`,
        ...(model ? ['--model', model] : []),
        '-p='
      ]
      input = JSON.stringify({ event: 'user', message: { role: 'user', content: `${PERSONA}\n\n${call.prompt}` } }) + '\n'
      break
  }
  try {
    const result = await run(bin, args, input, cwd, call.timeoutMs)
    const text = stripAnsi(readReply(call.id, result, lastMessage)).trim()
    if (!text) throw failure(result.stderr, result.stdout)
    return text
  } finally {
    if (lastMessage) rmSync(lastMessage, { force: true })
  }
}

// --- Settings ------------------------------------------------------------------------------

function quick(bin: string, args: string[], timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve) => {
    const shell = needsShell(bin)
    const child = shell
      ? spawn([cmdQuote(bin), ...args.map(cmdQuote)].join(' '), [], { env: childEnv(), shell: true, windowsHide: true })
      : execFile(bin, args, { env: childEnv(), windowsHide: true, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 })
    let out = ''
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => (out += d))
    child.stderr?.on('data', (d: string) => (out += d))
    const t = setTimeout(() => killTree(child), timeoutMs)
    child.on('close', () => {
      clearTimeout(t)
      resolve(stripAnsi(out))
    })
    child.on('error', () => {
      clearTimeout(t)
      resolve('')
    })
  })
}

/** Which apps are installed, their version, and models to suggest. */
export async function cliStatuses(): Promise<CliStatus[]> {
  return Promise.all(
    CLI_ENGINES.map(async (id) => {
      const bin = findCli(id)
      if (!bin) return { id, installed: false, version: '', models: SUGGESTED[id] }
      const version = /(\d+\.\d+\.\d+)/.exec(await quick(bin, ['--version']))?.[1] ?? ''
      return { id, installed: true, version, models: SUGGESTED[id] }
    })
  )
}

/** The models an app offers (OpenCode and Antigravity can list theirs). */
export async function cliModels(id: CliEngine): Promise<string[]> {
  const bin = findCli(id)
  if (!bin || (id !== 'opencode' && id !== 'antigravity')) return SUGGESTED[id]
  const out = await quick(bin, ['models'], 30_000)
  const names = out
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/)[0] ?? '')
    .filter((l) => cleanCliModel(l) && /[a-z]/i.test(l) && (id === 'opencode' ? l.includes('/') : /\d|-/.test(l)))
  return [...new Set(names)].slice(0, 200)
}
