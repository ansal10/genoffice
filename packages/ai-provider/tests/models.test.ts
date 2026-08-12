import { afterEach, describe, expect, it, vi } from 'vitest'
import { listModelsForProvider } from '../src/models'
import { jsonResponse } from './test-utils'

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch(...responses: Response[]): ReturnType<typeof vi.fn> {
  const fn = vi.fn()
  responses.forEach((r) => fn.mockResolvedValueOnce(r))
  vi.stubGlobal('fetch', fn)
  return fn
}

const OPENROUTER_TOOL_MODEL = {
  id: 'anthropic/claude-sonnet-4',
  supported_parameters: ['tools', 'reasoning', 'vision'],
  reasoning: {
    effort: { type: 'effort', levels: ['none', 'low', 'medium', 'high'] },
    summaries: true,
  },
}

describe('listModelsForProvider — deepseek', () => {
  it('maps a 200 model list with V4 reasoning metadata', async () => {
    stubFetch(
      jsonResponse({
        data: [{ id: 'deepseek-v4-flash' }, { id: 'deepseek-v4-pro' }, { id: 'deepseek-v4-other' }],
      }),
    )
    const res = await listModelsForProvider({ provider: 'deepseek', apiKey: 'sk-test' })
    expect(res.ok).toBe(true)
    expect(res.models?.map((m) => m.id)).toEqual([
      'deepseek-v4-flash',
      'deepseek-v4-pro',
      'deepseek-v4-other',
    ])
    const flash = res.models?.find((m) => m.id === 'deepseek-v4-flash')
    expect(flash?.reasoning).toEqual({
      mandatory: false,
      supportedEfforts: ['off', 'low', 'high', 'max'],
      defaultEffort: 'high',
    })
    expect(res.models?.find((m) => m.id === 'deepseek-v4-other')?.reasoning).toBeNull()
  })

  it('maps 401 to invalid-key', async () => {
    stubFetch(new Response('bad key', { status: 401 }))
    const res = await listModelsForProvider({ provider: 'deepseek', apiKey: 'sk-wrong' })
    expect(res).toEqual({ ok: false, error: 'Invalid DeepSeek API key', errorCode: 'invalid-key' })
  })

  it('falls back to the hardcoded V4 list on an empty response', async () => {
    stubFetch(jsonResponse({ data: [] }))
    const res = await listModelsForProvider({ provider: 'deepseek', apiKey: 'sk-test' })
    expect(res.ok).toBe(true)
    expect(res.models?.map((m) => m.id)).toEqual(['deepseek-v4-flash', 'deepseek-v4-pro'])
  })
})

describe('listModelsForProvider — openrouter', () => {
  it('validates the key, fetches models, filters on supported_parameters (no type check)', async () => {
    const fetch = stubFetch(
      jsonResponse({ data: { label: 'OpenRouter', usage: 0 } }),
      jsonResponse({
        data: [
          OPENROUTER_TOOL_MODEL,
          // chat-type but no tools support → must be excluded
          { id: 'meta-llama/llama-3-8b', type: 'chat', supported_parameters: ['reasoning'] },
          // no type field at all, but tools-capable → must be included
          { id: 'openai/gpt-5', supported_parameters: ['tools'] },
        ],
      }),
    )
    const res = await listModelsForProvider({ provider: 'openrouter', apiKey: 'sk-or-v1-test' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(res.ok).toBe(true)
    expect(res.models?.map((m) => m.id)).toEqual(['anthropic/claude-sonnet-4', 'openai/gpt-5'])
    const claude = res.models?.[0]
    expect(claude?.reasoning).toEqual({
      mandatory: false,
      supportedEfforts: ['off', 'low', 'medium', 'high'],
      defaultEffort: 'medium',
    })
    expect(res.models?.[1]?.reasoning).toBeNull()
  })

  it('maps a 401 key validation to invalid-key without fetching models', async () => {
    const fetch = stubFetch(new Response('invalid key', { status: 401 }))
    const res = await listModelsForProvider({ provider: 'openrouter', apiKey: 'sk-or-v1-bad' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(res).toEqual({
      ok: false,
      error: 'Invalid OpenRouter API key',
      errorCode: 'invalid-key',
    })
  })

  it('sorts the tool-capable models alphabetically', async () => {
    stubFetch(
      jsonResponse({ data: { label: 'OpenRouter' } }),
      jsonResponse({
        data: [
          { id: 'zebra/model', supported_parameters: ['tools'] },
          { id: 'apple/model', supported_parameters: ['tools'] },
        ],
      }),
    )
    const res = await listModelsForProvider({ provider: 'openrouter', apiKey: 'sk-or-v1-test' })
    expect(res.models?.map((m) => m.id)).toEqual(['apple/model', 'zebra/model'])
  })
})

describe('listModelsForProvider — errors', () => {
  it('rejects an empty apiKey before any network call', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const res = await listModelsForProvider({ provider: 'deepseek', apiKey: '' })
    expect(fetch).not.toHaveBeenCalled()
    expect(res.errorCode).toBe('invalid-key')
  })

  it('rejects providers outside deepseek/openrouter', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const res = await listModelsForProvider({ provider: 'genspark', apiKey: 'x' })
    expect(fetch).not.toHaveBeenCalled()
    expect(res.errorCode).toBe('network')
  })

  it('maps a TimeoutError to timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
    )
    const res = await listModelsForProvider({ provider: 'deepseek', apiKey: 'sk-test' })
    expect(res.errorCode).toBe('timeout')
  })

  it('maps malformed JSON to network', async () => {
    stubFetch(new Response('{not json', { status: 200 }))
    const res = await listModelsForProvider({ provider: 'deepseek', apiKey: 'sk-test' })
    expect(res.ok).toBe(false)
    expect(res.errorCode).toBe('network')
  })

  it('maps a fetch rejection to network', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')))
    const res = await listModelsForProvider({ provider: 'openrouter', apiKey: 'sk-or-v1-test' })
    expect(res.ok).toBe(false)
    expect(res.errorCode).toBe('network')
  })
})
