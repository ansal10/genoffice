import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from './locale'
import type { StringKey } from './locale'
import { AI_PROVIDERS } from '@genoffice/ai-provider'
import type {
  AiListModelsResponse,
  AiModelEntry,
  AiProviderConfig,
  AiProviderId,
  AiSettings,
} from '@genoffice/ai-provider'
import type { AccountStatus, UiTheme } from '../../shared/home-api'
import './settings.css'

// ── Settings modal (opened from the account menu) ─────────
// Zoom-style two-pane dialog: section nav on the left, fields on the right.
// All values go through the existing home IPC; nothing is stored locally.

// sorted by ISO 639 language code — native-script labels have no natural
// shared alphabet, so the code is the ordering key
const LANG_OPTIONS = [
  { value: 'ar', label: 'العربية' },
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  { value: 'he', label: 'עברית' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'id', label: 'Bahasa Indonesia' },
  { value: 'it', label: 'Italiano' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'ms', label: 'Bahasa Melayu' },
  { value: 'nl', label: 'Nederlands' },
  { value: 'pl', label: 'Polski' },
  { value: 'pt', label: 'Português' },
  { value: 'ru', label: 'Русский' },
  { value: 'th', label: 'ไทย' },
  { value: 'zh', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
] as const

const THEME_OPTIONS = [
  { value: 'light', labelKey: 'themeLight' },
  { value: 'dark', labelKey: 'themeDark' },
  { value: 'system', labelKey: 'themeSystem' },
] as const satisfies readonly { value: UiTheme; labelKey: StringKey }[]

const CHANNEL_OPTIONS = [
  { value: 'stable', labelKey: 'channelStable' },
  { value: 'beta', labelKey: 'channelBeta' },
] as const satisfies readonly { value: 'stable' | 'beta'; labelKey: StringKey }[]

type SectionId = 'account' | 'general' | 'about' | 'ai'

const SECTIONS: readonly { id: SectionId; labelKey: StringKey }[] = [
  { id: 'account', labelKey: 'setSecAccount' },
  { id: 'general', labelKey: 'setSecGeneral' },
  { id: 'ai', labelKey: 'setSecAi' },
  { id: 'about', labelKey: 'setSecAbout' },
]

function SectionIcon({ id }: { id: SectionId }) {
  if (id === 'account') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="5.2" r="2.9" stroke="currentColor" strokeWidth="1.3" />
        <path
          d="M2.7 13.6a5.5 5.5 0 0 1 10.6 0"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    )
  }
  if (id === 'general') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M2 5h8M13 5h1M2 11h1M6 11h8"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
        <circle cx="11.5" cy="5" r="1.7" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="4.5" cy="11" r="1.7" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  }
  if (id === 'ai') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M4 2.5c.3 1.2 1.3 2.2 2.5 2.5-1.2.3-2.2 1.3-2.5 2.5C3.7 6.3 2.7 5.3 1.5 5c1.2-.3 2.2-1.3 2.5-2.5zM11.5 8c.35 1.4 1.6 2.65 3 3-1.4.35-2.65 1.6-3 3-.35-1.4-1.6-2.65-3-3 1.4-.35 2.65-1.6 3-3z"
          stroke="currentColor"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.3" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 7.4v3.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="8" cy="5.1" r="0.8" fill="currentColor" />
    </svg>
  )
}

/** label-over-value field row with an optional right-aligned action */
function Field({
  label,
  value,
  valueTitle,
  action,
}: {
  label: string
  value: string
  valueTitle?: string
  action?: ReactNode
}) {
  return (
    <div className="set-field">
      <div className="set-field-text">
        <div className="set-field-label">{label}</div>
        <div className="set-field-value" data-tip={valueTitle}>
          {value}
        </div>
      </div>
      {action}
    </div>
  )
}

// ── AI Settings section (BYOK providers: DeepSeek / OpenRouter) ────────────

/** Standard thinking-effort options; models expose their own supported subset */
const EFFORT_ORDER = ['off', 'low', 'medium', 'high', 'max'] as const

const EFFORT_LABEL_KEYS: Record<string, StringKey> = {
  off: 'aiThinkingOff',
  low: 'aiThinkingLow',
  medium: 'aiThinkingMedium',
  high: 'aiThinkingHigh',
  max: 'aiThinkingMax',
}

/** Clamp an effort to the nearest supported level (e.g. 'medium' → 'high' when unsupported). */
function clampEffort(effort: string, supported: readonly string[]): string | undefined {
  if (supported.length === 0) return effort
  if (supported.includes(effort)) return effort
  const target = EFFORT_ORDER.indexOf(effort as (typeof EFFORT_ORDER)[number])
  let best: string | undefined
  let bestDist = Infinity
  for (const s of supported) {
    const d = Math.abs(EFFORT_ORDER.indexOf(s as (typeof EFFORT_ORDER)[number]) - target)
    if (d < bestDist) {
      bestDist = d
      best = s
    }
  }
  return best
}

interface AiSettingsPaneProps {
  status: AccountStatus | null
  loggingOut: boolean
  loginWaiting: boolean
  loginUrl: string | null
  urlCopied: boolean
  onOpenLoginUrl: () => void
  onCopyLoginUrl: () => void
  onLogin: () => void
  onLogout: () => void
}

/** BYOK AI providers shown in the settings UI (Genspark remains the default pane) */
const BYOK_PROVIDERS: readonly AiProviderId[] = ['deepseek', 'openrouter']

const PROVIDER_OPTIONS: readonly { id: AiProviderId; labelKey: StringKey }[] = [
  { id: 'genspark', labelKey: 'aiProviderGenspark' },
  { id: 'deepseek', labelKey: 'aiProviderDeepseek' },
  { id: 'openrouter', labelKey: 'aiProviderOpenrouter' },
]

function AiSettingsPane({
  status,
  loggingOut,
  loginWaiting,
  loginUrl,
  urlCopied,
  onOpenLoginUrl,
  onCopyLoginUrl,
  onLogin,
  onLogout,
}: AiSettingsPaneProps) {
  const { t } = useI18n()
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [keyStatus, setKeyStatus] = useState<'idle' | 'ok' | 'error'>('idle')
  const [keyErrorKey, setKeyErrorKey] = useState<StringKey | null>(null)
  const [models, setModels] = useState<AiModelEntry[]>([])
  const [modelSearch, setModelSearch] = useState('')
  const [validatedFor, setValidatedFor] = useState<AiProviderId | null>(null)

  useEffect(() => {
    let alive = true
    void window.aiOffice.getAiSettings().then((s) => {
      if (alive) setAiSettings(s)
    })
    return () => {
      alive = false
    }
  }, [])

  const provider: AiProviderId = aiSettings?.provider ?? 'genspark'
  const byok = BYOK_PROVIDERS.includes(provider)
  const providerMeta = AI_PROVIDERS.find((p) => p.id === provider)
  const config = aiSettings?.providers[provider]
  const storedKey = config?.apiKey ?? ''
  const selectedModel = config?.model ?? ''
  const selectedEntry = models.find((m) => m.id === selectedModel)
  const reasoning = selectedEntry?.reasoning ?? null
  const effort = config?.reasoningEffort ?? ''
  const filteredModels = modelSearch
    ? models.filter((m) => m.id.toLowerCase().includes(modelSearch.trim().toLowerCase()))
    : models

  const persistProviderConfig = (patch: Partial<AiProviderConfig>) => {
    if (!aiSettings) return
    const current = aiSettings.providers[provider] ?? {
      apiKey: '',
      model: providerMeta?.defaultModel ?? '',
    }
    const next: AiSettings = {
      ...aiSettings,
      provider,
      providers: { ...aiSettings.providers, [provider]: { ...current, ...patch } },
    }
    setAiSettings(next)
    void window.aiOffice.setAiSettings(next)
  }

  const selectProvider = (p: AiProviderId) => {
    setKeyInput('')
    setKeyStatus('idle')
    setKeyErrorKey(null)
    setModels([])
    setModelSearch('')
    setValidatedFor(null)
    if (aiSettings) {
      const next: AiSettings = { ...aiSettings, provider: p }
      setAiSettings(next)
      void window.aiOffice.setAiSettings(next)
    }
  }

  const validateKey = async (keyToValidate?: string) => {
    const key = (keyToValidate ?? keyInput).trim()
    if (!key || busy) return
    setBusy(true)
    setKeyStatus('idle')
    setKeyErrorKey(null)
    let res: AiListModelsResponse
    try {
      res = await window.aiOffice.listAiModels({ provider, apiKey: key })
    } catch {
      res = { ok: false, error: 'network', errorCode: 'network' }
    }
    setBusy(false)
    if (res.ok && res.models) {
      setModels(res.models)
      setValidatedFor(provider)
      setKeyStatus('ok')
      // keep the stored model when it's still available, else fall back to the default / first tool-calling model
      const currentModel = aiSettings?.providers[provider]?.model
      const entry =
        (currentModel ? res.models.find((m) => m.id === currentModel) : undefined) ?? res.models[0]
      const existingEffort = aiSettings?.providers[provider]?.reasoningEffort
      const defaultEffort =
        existingEffort !== undefined
          ? existingEffort
          : entry?.reasoning && !entry.reasoning.mandatory
            ? (clampEffort('medium', entry.reasoning.supportedEfforts) ??
              entry.reasoning.defaultEffort)
            : ''
      persistProviderConfig({
        apiKey: key,
        model: entry?.id ?? currentModel ?? providerMeta?.defaultModel ?? '',
        reasoningEffort: defaultEffort,
      })
    } else {
      setKeyStatus('error')
      setKeyErrorKey(
        res.errorCode === 'invalid-key'
          ? 'aiKeyInvalid'
          : res.errorCode === 'timeout'
            ? 'aiKeyTimeout'
            : 'aiKeyNetwork',
      )
    }
  }

  // On section open: a stored key for the selected BYOK provider auto-validates + fetches once
  useEffect(() => {
    if (!aiSettings || !byok || busy) return
    if (!storedKey || validatedFor === provider) return
    void validateKey(storedKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiSettings, provider, validatedFor])

  // The key field starts empty and settings load asynchronously; reflect the stored key so it
  // doesn't look "gone" on reopen. Only fills the field while empty so in-progress typing wins.
  useEffect(() => {
    setKeyInput((prev) => (prev === '' ? storedKey : prev))
  }, [provider, storedKey])

  // Persist the typed key before validation succeeds, so pasting a key and closing the modal
  // (there is no explicit Save) doesn't lose it. Debounced; skips empty/unchanged values.
  useEffect(() => {
    if (!aiSettings || !byok || !keyInput.trim()) return
    if (keyInput.trim() === storedKey) return
    const timer = setTimeout(() => persistProviderConfig({ apiKey: keyInput.trim() }), 500)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyInput, provider, byok, storedKey])

  const selectModel = (id: string) => {
    const entry = models.find((m) => m.id === id)
    const r = entry?.reasoning
    if (r && !r.mandatory) {
      persistProviderConfig({
        model: id,
        reasoningEffort: clampEffort('medium', r.supportedEfforts) ?? r.defaultEffort,
      })
    } else {
      persistProviderConfig({ model: id, reasoningEffort: '' })
    }
  }

  const selectEffort = (next: string) => persistProviderConfig({ reasoningEffort: next })

  const refresh = () => {
    if (storedKey) void validateKey(storedKey)
  }

  const loggedIn = status?.loggedIn ?? false
  const email = status?.email ?? ''
  const effortOptions =
    reasoning && !reasoning.mandatory && reasoning.supportedEfforts.length > 0
      ? reasoning.supportedEfforts
      : EFFORT_ORDER

  return (
    <>
      <h3 className="set-pane-title">{t('setSecAi')}</h3>
      <div className="set-field">
        <div className="set-field-text">
          <div className="set-field-label">{t('aiProvider')}</div>
        </div>
      </div>
      <div className="set-radio-row" role="radiogroup" aria-label={t('aiProvider')}>
        {PROVIDER_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            role="radio"
            aria-checked={provider === opt.id}
            className={`set-radio${provider === opt.id ? ' active' : ''}`}
            onClick={() => selectProvider(opt.id)}
          >
            <span className="set-radio-dot" aria-hidden />
            {t(opt.labelKey)}
          </button>
        ))}
      </div>

      {!byok ? (
        <>
          <Field label={t('setEmail')} value={loggedIn ? email : t('setNotLoggedIn')} />
          {loggedIn && (
            <Field
              label={t('credits')}
              value={
                status?.creditBalance === undefined
                  ? '—'
                  : Math.floor(status.creditBalance).toLocaleString('en-US')
              }
              action={
                <button
                  className="set-btn"
                  data-tip={t('creditsTip')}
                  onClick={() => void window.aiOffice.openCreditUsage?.()}
                >
                  {t('setViewUsage')}
                </button>
              }
            />
          )}
          <div className="set-pane-footer">
            {loggedIn ? (
              <button className="set-btn danger" disabled={loggingOut} onClick={onLogout}>
                {loggingOut ? t('loggingOut') : t('logout')}
              </button>
            ) : (
              <>
                {loginWaiting && loginUrl && (
                  <>
                    <button className="set-btn" onClick={onOpenLoginUrl}>
                      {t('loginOpenManually')}
                    </button>
                    <button className="set-btn" onClick={onCopyLoginUrl}>
                      {urlCopied ? t('loginCopied') : t('loginCopyUrl')}
                    </button>
                  </>
                )}
                <button className="set-btn primary" onClick={onLogin}>
                  {loginWaiting ? t('waitingShort') : t('loginGenspark')}
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="set-field set-field-stack">
            <label className="set-field-label" htmlFor="set-ai-key">
              {t('aiApiKey')}
            </label>
            <input
              id="set-ai-key"
              className="set-input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={providerMeta?.keyPlaceholder ?? 'sk-...'}
              value={keyInput}
              disabled={busy}
              onChange={(e) => setKeyInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void validateKey()
              }}
            />
            <div className="set-field-actions">
              <button
                className="set-btn primary"
                disabled={busy || !keyInput.trim()}
                onClick={() => void validateKey()}
              >
                {busy ? t('waitingShort') : t('aiValidate')}
              </button>
            </div>
          </div>
          {keyStatus === 'ok' && (
            <div className="set-status ok">{t('aiKeyValid', { n: models.length })}</div>
          )}
          {keyStatus === 'error' && keyErrorKey && (
            <div className="set-status error">{t(keyErrorKey)}</div>
          )}

          <div className="set-field set-field-stack set-field-model">
            <label className="set-field-label" htmlFor="set-ai-model">
              {t('aiModel')}
            </label>
            <div className="set-model-box">
              <input
                id="set-ai-model"
                className="set-input"
                type="text"
                placeholder={t('aiModelSearchPlaceholder')}
                value={modelSearch}
                disabled={models.length === 0}
                onChange={(e) => setModelSearch(e.target.value)}
              />
              <div className="set-model-list">
                {models.length === 0 ? (
                  <div className="set-model-empty">
                    {keyStatus === 'ok' ? t('aiModelNoResults') : t('aiModelsLoading')}
                  </div>
                ) : filteredModels.length === 0 ? (
                  <div className="set-model-empty">{t('aiModelNoResults')}</div>
                ) : (
                  filteredModels.map((m) => (
                    <button
                      key={m.id}
                      className={`set-model-opt${m.id === selectedModel ? ' active' : ''}`}
                      onClick={() => selectModel(m.id)}
                    >
                      {m.id}
                    </button>
                  ))
                )}
              </div>
            </div>
            <div className="set-field-actions">
              <button className="set-btn" disabled={busy} onClick={refresh}>
                {t('aiRefresh')}
              </button>
            </div>
          </div>

          {reasoning && !reasoning.mandatory && (
            <div className="set-field">
              <div className="set-field-text">
                <label className="set-field-label" htmlFor="set-ai-effort">
                  {t('aiThinking')}
                </label>
              </div>
              <select
                id="set-ai-effort"
                className="set-select"
                value={effort}
                onChange={(e) => selectEffort(e.target.value)}
              >
                {effortOptions.map((o) => (
                  <option key={o} value={o}>
                    {EFFORT_LABEL_KEYS[o] ? t(EFFORT_LABEL_KEYS[o]) : o}
                  </option>
                ))}
              </select>
            </div>
          )}
        </>
      )}
    </>
  )
}

export interface SettingsModalProps {
  status: AccountStatus | null
  loggingOut: boolean
  /** browser sign-in in progress (spinner shows on the account entry) */
  loginWaiting: boolean
  /** device auth URL while waiting — rescue actions when the browser did not auto-open */
  loginUrl: string | null
  urlCopied: boolean
  onOpenLoginUrl: () => void
  onCopyLoginUrl: () => void
  onClose: () => void
  /** closes the modal and launches the Genspark login flow (progress shows on the account entry) */
  onLogin: () => void
  onLogout: () => void
}

export function SettingsModal({
  status,
  loggingOut,
  loginWaiting,
  loginUrl,
  urlCopied,
  onOpenLoginUrl,
  onCopyLoginUrl,
  onClose,
  onLogin,
  onLogout,
}: SettingsModalProps) {
  const { lang, setLang, t } = useI18n()
  const [section, setSection] = useState<SectionId>('account')
  const [theme, setTheme] = useState<UiTheme>('system')
  const [saveDir, setSaveDir] = useState('')
  const [channel, setChannel] = useState<'stable' | 'beta'>('stable')
  const [appVersion, setAppVersion] = useState('')

  useEffect(() => {
    let alive = true
    void window.aiOffice.getTheme?.().then((th) => {
      if (alive) setTheme(th)
    })
    void window.aiOffice.getDefaultSaveDir?.().then((dir) => {
      if (alive && dir) setSaveDir(dir)
    })
    void window.aiOffice.getUpdateChannel?.().then((ch) => {
      if (alive) setChannel(ch)
    })
    void window.aiOffice.getAppVersion?.().then((v) => {
      if (alive && v) setAppVersion(v)
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const applyTheme = (next: UiTheme) => {
    setTheme(next)
    void window.aiOffice.setTheme(next)
    if (next === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', next)
  }

  const changeSaveDir = () => {
    void window.aiOffice.pickDefaultSaveDir?.().then((dir) => {
      if (dir) setSaveDir(dir)
    })
  }

  const loggedIn = status?.loggedIn ?? false
  const email = status?.email ?? ''

  return (
    <div
      className="set-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="set-dialog" role="dialog" aria-modal="true" aria-label={t('settings')}>
        <div className="set-header">
          <h2 className="set-title">{t('settings')}</h2>
          <button className="set-close" onClick={onClose} aria-label={t('cancel')}>
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path
                d="M2 2l10 10M12 2L2 12"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <div className="set-body">
          <nav className="set-nav" aria-label={t('settings')}>
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                className={`set-nav-item${section === s.id ? ' active' : ''}`}
                aria-current={section === s.id}
                onClick={() => setSection(s.id)}
              >
                <SectionIcon id={s.id} />
                {t(s.labelKey)}
              </button>
            ))}
          </nav>
          <div className="set-pane">
            {section === 'account' && (
              <>
                <h3 className="set-pane-title">{t('setSecAccount')}</h3>
                <Field label={t('setEmail')} value={loggedIn ? email : t('setNotLoggedIn')} />
                {loggedIn && (
                  <Field
                    label={t('credits')}
                    value={
                      status?.creditBalance === undefined
                        ? '—'
                        : Math.floor(status.creditBalance).toLocaleString('en-US')
                    }
                    action={
                      <button
                        className="set-btn"
                        data-tip={t('creditsTip')}
                        onClick={() => void window.aiOffice.openCreditUsage?.()}
                      >
                        {t('setViewUsage')}
                      </button>
                    }
                  />
                )}
                <div className="set-pane-footer">
                  {loggedIn ? (
                    <button className="set-btn danger" disabled={loggingOut} onClick={onLogout}>
                      {loggingOut ? t('loggingOut') : t('logout')}
                    </button>
                  ) : (
                    <>
                      {loginWaiting && loginUrl && (
                        <>
                          <button className="set-btn" onClick={onOpenLoginUrl}>
                            {t('loginOpenManually')}
                          </button>
                          <button className="set-btn" onClick={onCopyLoginUrl}>
                            {urlCopied ? t('loginCopied') : t('loginCopyUrl')}
                          </button>
                        </>
                      )}
                      <button className="set-btn primary" onClick={onLogin}>
                        {loginWaiting ? t('waitingShort') : t('loginGenspark')}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
            {section === 'ai' && (
              <AiSettingsPane
                status={status}
                loggingOut={loggingOut}
                loginWaiting={loginWaiting}
                loginUrl={loginUrl}
                urlCopied={urlCopied}
                onOpenLoginUrl={onOpenLoginUrl}
                onCopyLoginUrl={onCopyLoginUrl}
                onLogin={onLogin}
                onLogout={onLogout}
              />
            )}
            {section === 'general' && (
              <>
                <h3 className="set-pane-title">{t('setSecGeneral')}</h3>
                <div className="set-field">
                  <div className="set-field-text">
                    <label className="set-field-label" htmlFor="set-lang">
                      {t('language')}
                    </label>
                  </div>
                  <select
                    id="set-lang"
                    className="set-select"
                    value={lang}
                    onChange={(e) => setLang(e.target.value as typeof lang)}
                  >
                    {LANG_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="set-field">
                  <div className="set-field-text">
                    <label className="set-field-label" htmlFor="set-theme">
                      {t('theme')}
                    </label>
                  </div>
                  <select
                    id="set-theme"
                    className="set-select"
                    value={theme}
                    onChange={(e) => applyTheme(e.target.value as UiTheme)}
                  >
                    {THEME_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {t(opt.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <Field
                  label={t('saveLocation')}
                  value={saveDir || '—'}
                  valueTitle={saveDir}
                  action={
                    <button className="set-btn" onClick={changeSaveDir}>
                      {t('setChange')}
                    </button>
                  }
                />
              </>
            )}
            {section === 'about' && (
              <>
                <h3 className="set-pane-title">{t('setSecAbout')}</h3>
                <Field label={t('versionLabel')} value={appVersion || '—'} />
                <div className="set-field">
                  <div className="set-field-text">
                    <label className="set-field-label" htmlFor="set-channel">
                      {t('updateChannel')}
                    </label>
                  </div>
                  <select
                    id="set-channel"
                    className="set-select"
                    value={channel}
                    onChange={(e) => {
                      const next = e.target.value === 'beta' ? 'beta' : 'stable'
                      setChannel(next)
                      void window.aiOffice.setUpdateChannel(next)
                    }}
                  >
                    {CHANNEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {t(opt.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
