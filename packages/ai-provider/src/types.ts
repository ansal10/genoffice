import type { AgentMessage, AgentToolCall, AgentToolDef } from '@genoffice/agent-core'

export type AiProviderId =
  'genspark' | 'anthropic' | 'gemini' | 'deepseek' | 'openai' | 'custom' | 'openrouter'

/** Genspark account status (gsk login state; the sole auth source for AI features) */
export interface GenSparkAccountStatus {
  loggedIn: boolean
  email?: string
}

export interface AiProviderConfig {
  apiKey: string
  model: string
  /** only used by the custom (OpenAI-compatible) provider */
  baseUrl?: string | undefined
  /** thinking effort (per-model from supported_efforts), or empty string when off */
  reasoningEffort?: string | undefined
}

export interface AiProviderMeta {
  id: AiProviderId
  label: string
  models: string[]
  defaultModel: string
  keyPlaceholder: string
  needsBaseUrl?: boolean
}

export interface AiSettings {
  provider: AiProviderId
  providers: Record<AiProviderId, AiProviderConfig>
}

/** pre-provider settings shape (single OpenAI-compatible endpoint); migrated into "custom" */
export interface LegacyAiSettings {
  baseUrl?: string
  apiKey?: string
  model?: string
}

export interface AiChatRequest {
  settings: AiSettings
  system: string
  user: string
}

export interface AiChatResponse {
  ok: boolean
  content?: string
  error?: string
}

export interface AiStreamRequest {
  requestId: string
  settings: AiSettings
  system: string
  messages: AgentMessage[]
  tools?: AgentToolDef[]
  maxTokens?: number
}

/** one entry in the live model list (fetch, validate, populate the dropdown) */
export interface AiModelEntry {
  id: string
  /** thinking/reasoning support for the per-model effort dropdown — null when the model doesn't support reasoning controls */
  reasoning: null | {
    /** true → thinking always on, no dropdown (e.g. deepseek-r1) */
    mandatory: boolean
    supportedEfforts: string[]
    defaultEffort: string
  }
}

export interface AiListModelsRequest {
  provider: AiProviderId
  apiKey: string
}

export interface AiListModelsResponse {
  ok: boolean
  models?: AiModelEntry[]
  error?: string
  errorCode?: 'invalid-key' | 'network' | 'timeout'
}

export interface AiStreamChunk {
  requestId: string
  /** 'ping' = wire-level keepalive so the renderer can tell a live stream from a dead one */
  type: 'delta' | 'tool-call' | 'done' | 'error' | 'ping'
  text?: string
  /** complete parsed tool call (emitted once its arguments finish streaming) */
  toolCall?: AgentToolCall
  error?: string
  /** machine-readable error cause ('timeout', exhausted 'credits'); lets the renderer localize the message */
  errorCode?: 'timeout' | 'credits'
  /** normalized stop reason carried on 'done' ('max_tokens' = output cut off by the token limit) */
  stopReason?: string
  /** accumulated reasoning text for the current turn (only when thinking is on) */
  reasoning?: string
  /** phase transition, emitted once per transition on the first delta chunk at each switch */
  phase?: 'thinking' | 'responding'
}
