import type { AiListModelsRequest, AiListModelsResponse, AiModelEntry } from './types'

/**
 * Live model listing + key validation for the BYOK providers. Main-process
 * function: pure HTTP, no file I/O, no persistence, no caching — every call
 * is live. A single DeepSeek call serves as both validation and model fetch;
 * OpenRouter needs a validation call (/key) plus the public model list.
 */

const LIST_MODELS_TIMEOUT_MS = 15_000

/** Effort levels DeepSeek V4 accepts (OpenAI-compatible body: reasoning_effort). */
const DEEPSEEK_V4_EFFORTS = ['off', 'low', 'high', 'max']
const DEEPSEEK_V4_DEFAULT_EFFORT = 'high'

/**
 * DeepSeek's /v1/models may not return reasoning metadata. V4 capabilities are
 * well-known and small (2 models), so the metadata is a static knowledge table
 * keyed by model id; the hardcoded list doubles as the fallback when the live
 * response is empty or malformed.
 */
const DEEPSEEK_V4_REASONING: Record<
  string,
  { mandatory: boolean; supportedEfforts: string[]; defaultEffort: string }
> = {
  'deepseek-v4-flash': {
    mandatory: false,
    supportedEfforts: DEEPSEEK_V4_EFFORTS,
    defaultEffort: DEEPSEEK_V4_DEFAULT_EFFORT,
  },
  'deepseek-v4-pro': {
    mandatory: false,
    supportedEfforts: DEEPSEEK_V4_EFFORTS,
    defaultEffort: DEEPSEEK_V4_DEFAULT_EFFORT,
  },
}

const DEEPSEEK_V4_FALLBACK: AiModelEntry[] = [
  { id: 'deepseek-v4-flash', reasoning: DEEPSEEK_V4_REASONING['deepseek-v4-flash']! },
  { id: 'deepseek-v4-pro', reasoning: DEEPSEEK_V4_REASONING['deepseek-v4-pro']! },
]

const DEEPSEEK_MODELS_URL = 'https://api.deepseek.com/v1/models'
const OPENROUTER_KEY_URL = 'https://openrouter.ai/api/v1/key'
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models'

function entryForDeepSeek(id: string): AiModelEntry {
  return {
    id,
    reasoning: DEEPSEEK_V4_REASONING[id] ?? null,
  }
}

/** Map an OpenRouter model entry into AiModelEntry, filtering on tool support only. */
function entryForOpenRouter(raw: {
  id?: unknown
  supported_parameters?: unknown
  reasoning?: unknown
}): AiModelEntry | null {
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null
  if (!id) return null
  // Tools-only filter: `type` is absent from many entries — use supported_parameters.
  const params = raw.supported_parameters
  if (!Array.isArray(params) || !params.includes('tools')) return null
  const reason = raw.reasoning
  const reasoning =
    reason && typeof reason === 'object' && !Array.isArray(reason)
      ? reasoningFromOpenRouter(reason as Record<string, unknown>)
      : null
  return { id, reasoning }
}

/** OpenRouter `model.reasoning` → effort metadata; null-safe when the shape is unexpected. */
function reasoningFromOpenRouter(
  reason: Record<string, unknown>,
): NonNullable<AiModelEntry['reasoning']> {
  const effort = reason.effort
  const levels: string[] =
    effort && typeof effort === 'object'
      ? (Array.isArray((effort as { levels?: unknown }).levels)
          ? ((effort as { levels?: unknown }).levels as unknown[])
          : []
        ).filter((l): l is string => typeof l === 'string' && !!l)
      : []
  // Keep only the effort names the UI understands; map 'none' → 'off'.
  const normalized = levels
    .map((l) => (l === 'none' ? 'off' : l))
    .filter((l) => ['off', 'low', 'medium', 'high', 'max'].includes(l))
  const supportedEfforts = Array.from(new Set(normalized))
  const defaultEffort = supportedEfforts.includes('medium')
    ? 'medium'
    : (supportedEfforts[0] ?? 'medium')
  return { mandatory: false, supportedEfforts, defaultEffort }
}

function mapError(err: unknown, provider: string): AiListModelsResponse {
  if (err instanceof Error && err.name === 'TimeoutError') {
    return { ok: false, error: `${provider} model list request timed out`, errorCode: 'timeout' }
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return { ok: false, error: `${provider} model list request aborted`, errorCode: 'timeout' }
  }
  return {
    ok: false,
    error: err instanceof Error ? err.message : String(err),
    errorCode: 'network',
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
}

async function listDeepSeekModels(req: AiListModelsRequest): Promise<AiListModelsResponse> {
  let response: Response
  try {
    response = await fetchWithTimeout(
      DEEPSEEK_MODELS_URL,
      {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${req.apiKey}`,
        },
      },
      LIST_MODELS_TIMEOUT_MS,
    )
  } catch (err) {
    return mapError(err, 'DeepSeek')
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, error: 'Invalid DeepSeek API key', errorCode: 'invalid-key' }
  }
  if (!response.ok) {
    return {
      ok: false,
      error: `DeepSeek HTTP ${response.status}`,
      errorCode: 'network',
    }
  }
  let json: unknown
  try {
    json = await response.json()
  } catch (err) {
    return mapError(err, 'DeepSeek')
  }
  const ids: string[] = Array.isArray((json as { data?: unknown })?.data)
    ? (json as { data: unknown[] }).data
        .map((d) => (d as { id?: unknown }).id)
        .filter((id): id is string => typeof id === 'string' && !!id)
    : []
  const models = ids.length > 0 ? ids.map(entryForDeepSeek) : DEEPSEEK_V4_FALLBACK
  return { ok: true, models }
}

async function listOpenRouterModels(req: AiListModelsRequest): Promise<AiListModelsResponse> {
  // 1. Validate the key (auth-level only; no credits spent).
  let keyResponse: Response
  try {
    keyResponse = await fetchWithTimeout(
      OPENROUTER_KEY_URL,
      {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${req.apiKey}`,
        },
      },
      LIST_MODELS_TIMEOUT_MS,
    )
  } catch (err) {
    return mapError(err, 'OpenRouter')
  }
  if (keyResponse.status === 401 || keyResponse.status === 403) {
    return { ok: false, error: 'Invalid OpenRouter API key', errorCode: 'invalid-key' }
  }
  if (!keyResponse.ok) {
    return {
      ok: false,
      error: `OpenRouter HTTP ${keyResponse.status}`,
      errorCode: 'network',
    }
  }

  // 2. Fetch the public model list, keep tool-calling-capable entries only.
  let modelsResponse: Response
  try {
    modelsResponse = await fetchWithTimeout(
      OPENROUTER_MODELS_URL,
      { headers: { Accept: 'application/json' } },
      LIST_MODELS_TIMEOUT_MS,
    )
  } catch (err) {
    return mapError(err, 'OpenRouter')
  }
  if (!modelsResponse.ok) {
    return { ok: false, error: `OpenRouter HTTP ${modelsResponse.status}`, errorCode: 'network' }
  }
  let json: unknown
  try {
    json = await modelsResponse.json()
  } catch (err) {
    return mapError(err, 'OpenRouter')
  }
  const raw = Array.isArray((json as { data?: unknown })?.data)
    ? ((json as { data: unknown[] }).data as unknown[])
    : []
  const models = raw
    .map((m) =>
      entryForOpenRouter(
        m as { id?: unknown; supported_parameters?: unknown; reasoning?: unknown },
      ),
    )
    .filter((m): m is AiModelEntry => m !== null)
    .sort((a, b) => a.id.localeCompare(b.id))
  return { ok: true, models }
}

export async function listModelsForProvider(
  req: AiListModelsRequest,
): Promise<AiListModelsResponse> {
  if (!req.apiKey) {
    return { ok: false, error: 'Missing API key', errorCode: 'invalid-key' }
  }
  switch (req.provider) {
    case 'deepseek':
      return listDeepSeekModels(req)
    case 'openrouter':
      return listOpenRouterModels(req)
    default:
      return { ok: false, error: `Unsupported provider: ${req.provider}`, errorCode: 'network' }
  }
}
