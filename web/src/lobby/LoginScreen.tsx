import { useEffect, useRef, useState } from 'react'
import IconButton from '../ui/IconButton'
import CloseButton from '../ui/CloseButton'
import { clearError, doConnect, useStore, loadConn, clearActiveGame, clearActiveDraft, clearActiveConstruct, isSameAccount, setStoreError } from '../state/store'
import CountryFlag from './CountryFlag'
import AvatarImage from './AvatarImage'
import AvatarPickerModal from './AvatarPickerModal'
import { guessDefaultFlag } from './defaultFlag'
import LanguageSelector from '../i18n/LanguageSelector'
import SettingsModal from '../settings/SettingsModal'
import AboutModal from '../system/AboutModal'
import { useNewsBadge } from '../system/useNewsBadge'
import Icon from '../ui/Icon'
import { clickableProps } from '../ui/clickable'
import { useTranslation } from '../i18n'
import { SETUP_CONN_EVENT, openSetupWizard } from '../setup/setupFlag'
import { parseAutoConnect } from './autoConnect'
import { DESKTOP_CONFIG_EVENT, isLoopbackHost, resolveDefaultEndpoints } from './defaultEndpoints'
import { PUBLIC_RANKING_HASH } from './publicRankingRoute'
import { fetchHttpProfileLeaderboard } from '../system/profileSync'
import type { ProfileLeaderboardEntry } from '../net/commands'
import type { ConnectionInfo } from '../state/persistence'
import ManaPips from './ManaPips'
import { usePointerVars } from './usePointerVars'
import VersionBadge from '../system/VersionBadge'
import './LoginScreen.css'

const MOTES = [
  { color: 'w', left: '8%', size: 10, duration: 19, delay: -4 },
  { color: 'u', left: '18%', size: 6, duration: 23, delay: -11 },
  { color: 'b', left: '29%', size: 8, duration: 17, delay: -2 },
  { color: 'r', left: '41%', size: 12, duration: 26, delay: -9 },
  { color: 'g', left: '53%', size: 7, duration: 21, delay: -15 },
  { color: 'w', left: '64%', size: 9, duration: 18, delay: -7 },
  { color: 'u', left: '75%', size: 11, duration: 24, delay: -13 },
  { color: 'r', left: '86%', size: 6, duration: 20, delay: -5 },
  { color: 'g', left: '94%', size: 8, duration: 27, delay: -17 },
  { color: 'b', left: '13%', size: 7, duration: 22, delay: -21 },
  { color: 'w', left: '36%', size: 5, duration: 16, delay: -10 },
  { color: 'u', left: '58%', size: 9, duration: 25, delay: -6 },
] as const

const TAGLINE_KEYS = ['tagline_1', 'tagline_2', 'tagline_3'] as const
const TAGLINE_MS = 4200

function usePrefersReducedMotion() {
  const [reduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  return reduced
}

function urlProxyPort(): number | null {
  return parseAutoConnect(window.location.search).proxyPort ?? null
}

import { sortedFlags, countryName, type ServerPreset } from './flags'
import Button from '../ui/Button'
import Field from '../ui/Field'
import Select from '../ui/Select'
import WhatsNewButton from '../system/WhatsNew'

function parsePort(raw: string): number | null {
  const value = raw.trim()
  if (!/^\d+$/.test(value)) return null
  const port = Number(value)
  return port >= 1 && port <= 65535 ? port : null
}

const isDefaultServer = (host: string, defaultServerHost: string) =>
  isLoopbackHost(host) || host === defaultServerHost

const presetOf = (host: string, defaultServerHost: string): ServerPreset =>
  isDefaultServer(host, defaultServerHost) ? 'local' : 'custom'

const CONTRIBUTORS = ['NovaGlow', 'DarioBarrabinoDev']

export default function LoginScreen() {
  const { t, tError, lang } = useTranslation()
  const phase = useStore((s) => s.phase)
  const error = useStore((s) => s.error)
  const initialDefaults = resolveDefaultEndpoints()
  const [proxyHost, setProxyHost] = useState(initialDefaults.proxyHost)
  const [proxyPort, setProxyPort] = useState(initialDefaults.proxyPort)
  const [serverHost, setServerHost] = useState(initialDefaults.serverHost)
  const [port, setPort] = useState(initialDefaults.serverPort)
  const [username, setUsername] = useState(import.meta.env.DEV ? 'player1' : '')
  const [flagName, setFlagName] = useState(() => loadConn()?.flagName ?? guessDefaultFlag())
  const [avatarId, setAvatarId] = useState(10)
  const [showAvatarPicker, setShowAvatarPicker] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showAbout, setShowAbout] = useState(false)
  const { unseen: unseenNews, refresh: refreshNews } = useNewsBadge()
  const [preset, setPreset] = useState<ServerPreset>(() =>
    presetOf(initialDefaults.serverHost, initialDefaults.serverHost),
  )
  const [customOpen, setCustomOpen] = useState(false)
  const [savedProfiles, setSavedProfiles] = useState<ProfileLeaderboardEntry[]>([])
  const wrapRef = useRef<HTMLDivElement>(null)
  const avatarRef = useRef<HTMLDivElement>(null)
  const submitRef = useRef<HTMLButtonElement>(null)
  const reducedMotion = usePrefersReducedMotion()
  const [taglineIdx, setTaglineIdx] = useState(0)
  usePointerVars(wrapRef)
  usePointerVars(avatarRef)
  usePointerVars(submitRef)

  useEffect(() => {
    if (reducedMotion) return
    const id = window.setInterval(() => setTaglineIdx((i) => (i + 1) % TAGLINE_KEYS.length), TAGLINE_MS)
    return () => window.clearInterval(id)
  }, [reducedMotion])

  useEffect(() => {
    const syncDefaults = () => {
      const defaults = resolveDefaultEndpoints()
      const url = parseAutoConnect(window.location.search)
      const saved = loadConn()
      const staleLocalConn = !!saved && defaults.remoteProxy && isLoopbackHost(saved.wsHost)
      if (saved && !staleLocalConn) {
        const target = url.serverHost ?? saved.serverHost
        const isLegacyPublic = target === 'beta.xmage.today' || target === 'mage.xdhs.net'
        if (!isLegacyPublic) {
          setProxyHost(url.proxyHost ?? saved.wsHost)
          setProxyPort(String(url.proxyPort ?? saved.proxyPort))
          setServerHost(target)
          setPort(String(url.serverPort ?? saved.port))
          const nextPreset = presetOf(target, defaults.serverHost)
          setPreset(nextPreset)
          if (nextPreset === 'custom') setCustomOpen(true)
        }
        setUsername(url.username ?? saved.username)
        if (saved.flagName) setFlagName(saved.flagName)
        if (saved.avatarId) setAvatarId(saved.avatarId)
      } else {
        setProxyHost(url.proxyHost ?? defaults.proxyHost)
        setProxyPort(String(url.proxyPort ?? defaults.proxyPort))
        setServerHost(url.serverHost ?? defaults.serverHost)
        setPort(String(url.serverPort ?? defaults.serverPort))
        if (url.username) setUsername(url.username)
        if (url.proxyHost || url.serverHost) {
          const nextPreset = url.serverHost ? presetOf(url.serverHost, defaults.serverHost) : 'custom'
          setPreset(nextPreset)
          if (nextPreset === 'custom') setCustomOpen(true)
        }
      }
    }
    syncDefaults()
    const applySetupConn = (e: Event) => {
      const defaults = resolveDefaultEndpoints()
      const conn = (e as CustomEvent<ConnectionInfo>).detail
      if (!conn) return
      setProxyHost(conn.wsHost)
      // un ?proxyPort= explícito en la URL SIEMPRE gana (lo fijan los e2e para
      // el FixtureServer; el wizard/defaults no debe pisarlo)
      setProxyPort(String(urlProxyPort() ?? conn.proxyPort))
      setServerHost(conn.serverHost)
      setPort(String(conn.port))
      setUsername(conn.username)
      if (conn.flagName) setFlagName(conn.flagName)
      if (conn.avatarId) setAvatarId(conn.avatarId)
      const nextPreset = presetOf(conn.serverHost, defaults.serverHost)
      setPreset(nextPreset)
      setCustomOpen(nextPreset === 'custom')
    }
    window.addEventListener(SETUP_CONN_EVENT, applySetupConn)
    window.addEventListener(DESKTOP_CONFIG_EVENT, syncDefaults)
    return () => {
      window.removeEventListener(SETUP_CONN_EVENT, applySetupConn)
      window.removeEventListener(DESKTOP_CONFIG_EVENT, syncDefaults)
    }
  }, [])

  const handleSelectPreset = (nextPreset: ServerPreset) => {
    setPreset(nextPreset)
    if (nextPreset === 'local') {
      const defaults = resolveDefaultEndpoints()
      setProxyHost(defaults.proxyHost)
      setProxyPort(defaults.proxyPort)
      setServerHost(defaults.serverHost)
      setPort(defaults.serverPort)
      setCustomOpen(false)
    } else if (nextPreset === 'custom') {
      setCustomOpen(true)
    }
  }

  const busy = phase === 'connecting'

  useEffect(() => {
    if (isLoopbackHost(proxyHost)) {
      setSavedProfiles([])
      return
    }
    let cancelled = false
    void fetchHttpProfileLeaderboard(proxyHost).then((profiles) => {
      if (!cancelled) setSavedProfiles(profiles.slice(0, 8))
    })
    return () => { cancelled = true }
  }, [proxyHost])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const wsPort = parsePort(proxyPort)
    const serverPort = parsePort(port)
    if (wsPort === null || serverPort === null) {
      setStoreError(t('errors', 'invalid_port'))
      return
    }
    // the same account logging in again (its session was lost) resumes its game
    if (!isSameAccount(loadConn(), serverHost.trim() || proxyHost.trim(), serverPort, username.trim())) {
      clearActiveGame()
      clearActiveDraft()
      clearActiveConstruct()
    }
    void doConnect(
      proxyHost.trim(),
      wsPort,
      serverHost.trim() || proxyHost.trim(),
      serverPort,
      username.trim(),
      '',
      flagName,
      avatarId,
    )
  }

  return (
    <div className="login-wrap" ref={wrapRef}>
      <div className="login-mana-clip" aria-hidden="true">
        <div className="login-mana-field">
          {MOTES.map((m, i) => (
            <span
              key={i}
              className="mana-mote"
              data-color={m.color}
              style={{
                left: m.left,
                width: `${m.size}px`,
                height: `${m.size}px`,
                animationDuration: `${m.duration}s`,
                animationDelay: `${m.delay}s`,
              }}
            />
          ))}
        </div>
      </div>
      <div className="login-top-bar">
        <VersionBadge className="login-version-badge" />
        <LanguageSelector showCardLangToggle={true} />
        <IconButton label={t('lobby', 'public_open_link')} icon="trophy" size="lg"
          className="login-settings-btn"
          onClick={() => { window.location.hash = PUBLIC_RANKING_HASH }}
          data-testid="open-public-ranking" />
        <IconButton label={t('common', 'settings')} icon="settings" size="lg"
          className="login-settings-btn"
          onClick={() => setShowSettings(true)}
          data-testid="open-settings" />
        <WhatsNewButton unseen={unseenNews} onSeen={refreshNews} className="login-settings-btn" />
        <IconButton label={t('system', 'about_title')} icon="info" size="lg"
          className="login-settings-btn"
          onClick={() => setShowAbout(true)}
          data-testid="open-about" />
      </div>

      <div className="login-bg-glow login-bg-glow-1" />
      <div className="login-bg-glow login-bg-glow-2" />

      <div className="login-stage">
        <form className="login-card panel" onSubmit={submit}>
          <div className="login-header">
            <div className="login-hero" aria-hidden="true">
              <span className="hero-card hero-card-1" />
              <span className="hero-card hero-card-2" />
              <span className="hero-card hero-card-3" />
            </div>
            <img src="/favicon.svg" alt="CommanderLab" className="login-logo-img" />
            <p className="login-tagline" key={taglineIdx} data-testid="login-tagline">
              {t('login', TAGLINE_KEYS[taglineIdx])}
            </p>
            <p className="subtitle">{t('login.subtitle')}</p>
          </div>
  
          {/* User Identity Section */}
          <div className="login-user-section">
            <div
              ref={avatarRef}
              className="user-avatar-preview"
              onClick={() => setShowAvatarPicker(true)}
              title={t('lobby', 'avatar_pick_title')}
              {...clickableProps(() => setShowAvatarPicker(true))}
            >
              <AvatarImage avatarId={avatarId} username={username} size="large" />
              <div className="user-avatar-flag-pill">
                <CountryFlag flagName={flagName} />
              </div>
              <span className="user-avatar-badge-edit"><Icon name="pencil" size={12} /></span>
            </div>
            <div className="user-inputs-col">
              <div className="user-name-and-flag-grid">
                <Field className="login-field-username" label={t('login.username')}>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={14}
                    placeholder={t('login.username')}
                    autoComplete="username"
                    required
                  />
                </Field>
                <Field className="login-field-flag" label={t('login.flag')}>
                  <Select
                    value={flagName}
                    onChange={setFlagName}
                    options={sortedFlags(lang).map((f) => ({ value: f.code, label: `${f.emoji} ${countryName(f.code, lang)}`, text: countryName(f.code, lang) }))}
                    data-testid="login-flag"
                  />
                </Field>
              </div>
              <p className="login-no-password-hint" data-testid="login-no-password-hint">
                {t('login', 'no_password_hint')}
              </p>
            </div>
          </div>

          {savedProfiles.length > 0 && (
            <div className="login-profiles-bar" data-testid="login-profile-chips">
              <span className="login-profiles-label">{t('login', 'profiles_quick_pick')}</span>
              <div className="login-profiles-chips">
                {savedProfiles.map((p) => (
                  <button
                    key={p.username}
                    type="button"
                    className={`login-profile-chip ${username.trim().toLowerCase() === p.username ? 'is-selected' : ''}`}
                    onClick={() => {
                      setUsername(p.displayName || p.username)
                      if (p.flagName) setFlagName(p.flagName)
                      if (p.avatarId != null) setAvatarId(p.avatarId)
                    }}
                  >
                    <AvatarImage avatarId={p.avatarId} username={p.displayName || p.username} size="small" />
                    <span>{p.displayName || p.username}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
  
          {/* Optional Custom Network Connection Box */}
          <details
            className="login-network-box"
            open={customOpen}
            onToggle={(e) => setCustomOpen((e.currentTarget as HTMLDetailsElement).open)}
          >
            <summary className="login-network-header" data-testid="login-custom-toggle">
              <span className="network-box-title" title={t('login.network_config')}>
                {preset === 'custom' ? t('login.server_custom') : t('login.server_local')} · {t('login.network_config')}
              </span>
              <span className="network-box-hint">{serverHost}:{port}</span>
            </summary>
            <div className="login-network-fields">
              {preset === 'custom' && (
                <div className="network-reset-row">
                  <Button variant="ghost" size="sm" onClick={() => handleSelectPreset('local')} data-testid="login-reset-default-server">
                    {t('login.server_local')}
                  </Button>
                </div>
              )}
              <div className="network-field-row">
                <Field className="network-field-proxy" label={t('login.proxy')}>
                  <input
                    value={proxyHost}
                    onChange={(e) => {
                      setProxyHost(e.target.value)
                      setPreset('custom')
                    }}
                  />
                </Field>
                <Field className="network-field-port" label={t('login.proxy_port')}>
                  <input
                    value={proxyPort}
                    onChange={(e) => {
                      setProxyPort(e.target.value)
                      setPreset('custom')
                    }}
                    type="number"
                  />
                </Field>
              </div>
              <div className="network-field-row">
                <Field className="network-field-host" label={t('login.xmage_server')}>
                  <input
                    value={serverHost}
                    onChange={(e) => {
                      setServerHost(e.target.value)
                      setPreset('custom')
                    }}
                  />
                </Field>
                <Field className="network-field-port" label={t('login.port')}>
                  <input
                    value={port}
                    onChange={(e) => {
                      setPort(e.target.value)
                      setPreset('custom')
                    }}
                    type="number"
                  />
                </Field>
              </div>
            </div>
          </details>
  
          {error && (
            <div className="error-box">
              <span className="error-icon"><Icon name="alert" size={14} /></span>
              <span className="error-msg">{tError(error)}</span>
              <CloseButton variant="plain" size="sm" onClick={clearError} />
            </div>
          )}
  
          <Button ref={submitRef} variant="primary" className="login-submit-btn" disabled={busy} type="submit">
            {busy ? (
              <span className="btn-connecting-wrap">
                <ManaPips />
                <span>{t('login.connecting')}</span>
              </span>
            ) : (
              <span>{t('login.connect_btn')}</span>
            )}
          </Button>
          <Button variant="link" size="sm" onClick={openSetupWizard} data-testid="login-open-setup">
            {t('setup', 'first_time')}
          </Button>
          <div className="login-attribution">
            {t('login.attribution')}
          </div>
        </form>

        <aside className="login-contributors panel" data-testid="login-contributors">
          <h2 className="login-contributors-title">{t('login.contributors_title')}</h2>
          <ul className="login-contributors-list">
            {CONTRIBUTORS.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </aside>
      </div>

      {showAvatarPicker && (
        <AvatarPickerModal
          selectedAvatarId={avatarId}
          onSelect={(id) => setAvatarId(id)}
          onClose={() => setShowAvatarPicker(false)}
        />
      )}
      {showSettings && (
        <SettingsModal onClose={() => setShowSettings(false)} />
      )}
      {showAbout && (
        <AboutModal
          onClose={() => {
            setShowAbout(false)
            refreshNews()
          }}
        />
      )}
    </div>
  )
}
