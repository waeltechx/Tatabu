import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { readReply, runCli, findCli } from '../src/main/ai/cli'
import { promptJson } from '../src/main/ai/chat'
import { cleanCliModel, CLI_ENGINES } from '../src/shared/settings'
import { isAiError } from '../src/main/ai/http'

describe('reading what the AI apps print', () => {
  it('reads Claude Code’s JSON envelope', () => {
    const stdout = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Hello' })
    expect(readReply('claude', { code: 0, stdout, stderr: '' })).toBe('Hello')
  })

  it('turns a Claude Code error into a sign-in error', () => {
    const stdout = JSON.stringify({
      type: 'result',
      subtype: 'success',
      is_error: true,
      result: 'Not logged in · Please run /login'
    })
    try {
      readReply('claude', { code: 1, stdout, stderr: '' })
      throw new Error('should throw')
    } catch (err) {
      expect(isAiError(err, 'AI_CLI_SIGNIN')).toBe(true)
    }
  })

  it('joins OpenCode text events', () => {
    const stdout = [
      { type: 'step_start', part: { type: 'step-start' } },
      { type: 'text', part: { type: 'text', text: '{"ok":' } },
      { type: 'text', part: { type: 'text', text: 'true}' } },
      { type: 'step_finish', part: {} }
    ]
      .map((e) => JSON.stringify(e))
      .join('\n')
    expect(readReply('opencode', { code: 0, stdout, stderr: '' })).toBe('{"ok":true}')
  })

  it('reads the Antigravity result event', () => {
    const stdout = [
      { event: 'init', init: {} },
      { event: 'result', result: { status: 'SUCCESS', response: 'OK7' } }
    ]
      .map((e) => JSON.stringify(e))
      .join('\n')
    expect(readReply('antigravity', { code: 0, stdout, stderr: '' })).toBe('OK7')
  })

  it('reports an Antigravity failure', () => {
    const stdout = JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'authentication required' } })
    expect(() => readReply('antigravity', { code: 1, stdout, stderr: '' })).toThrow(/AI_CLI_SIGNIN/)
  })
})

describe('model names on the command line', () => {
  it('keeps normal names and refuses anything a shell could read', () => {
    expect(cleanCliModel(' sonnet ')).toBe('sonnet')
    expect(cleanCliModel('openrouter/anthropic/claude-sonnet-4.5')).toBe('openrouter/anthropic/claude-sonnet-4.5')
    expect(cleanCliModel('claude-opus-4-1[1m]')).toBe('claude-opus-4-1[1m]')
    expect(cleanCliModel('x & del *')).toBe('')
    expect(cleanCliModel('a"b')).toBe('')
  })
})

describe('JSON through a plain prompt', () => {
  const schema = z.object({ answer: z.string() })

  it('accepts a fenced reply', async () => {
    const out = await promptJson(async () => '```json\n{"answer":"yes"}\n```', { system: 's', user: 'u', schema })
    expect(out.data.answer).toBe('yes')
    expect(out.repaired).toBe(false)
  })

  it('repairs once', async () => {
    const replies = ['not json', '{"answer":"fixed"}']
    const prompts: string[] = []
    const out = await promptJson(
      async (p) => {
        prompts.push(p)
        return replies.shift()!
      },
      { system: 's', user: 'u', schema }
    )
    expect(out.data.answer).toBe('fixed')
    expect(out.repaired).toBe(true)
    expect(prompts[1]).toContain('WHAT WAS WRONG')
  })
})

// Real calls to the apps installed on this computer: TATABU_LIVE_CLI=1 npx vitest run tests/cli.test.ts
const live = process.env.TATABU_LIVE_CLI === '1'
describe.runIf(live)('live AI apps', () => {
  for (const id of CLI_ENGINES) {
    it.runIf(!!findCli(id))(
      `${id} answers through stdin`,
      async () => {
        const reply = await runCli({
          id,
          model: id === 'claude' ? 'haiku' : '',
          prompt: 'Reply with exactly the word: ready',
          timeoutMs: 240_000
        })
        expect(reply.toLowerCase()).toContain('ready')
      },
      260_000
    )
  }
})
