// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DESKTOP_TAILSCALE_HOST, resolveDefaultEndpoints } from './defaultEndpoints'

const REPO_ROOT = join(__dirname, '..', '..', '..')
const TAURI_DIR = join(REPO_ROOT, 'launcher', 'src-tauri')

describe('defaultEndpoints', () => {
  afterEach(() => {
    delete window.__COMMANDERLAB_DESKTOP__
    vi.unstubAllEnvs()
    window.history.replaceState({}, '', '/')
  })

  it('defaults to localhost outside desktop/Tauri builds so local dev and tests remain unchanged', () => {
    const resolved = resolveDefaultEndpoints()
    expect(resolved.proxyHost).toBe('localhost')
    expect(resolved.proxyPort).toBe('8787')
    expect(resolved.serverHost).toBe('localhost')
    expect(resolved.serverPort).toBe('17171')
    expect(resolved.remoteProxy).toBe(false)
    expect(resolved.desktopRuntime).toBe(false)
  })

  it('defaults to Tailscale server 100.88.183.66 in Tauri desktop builds', () => {
    vi.stubEnv('VITE_TAURI_BUILD', '1')
    const resolved = resolveDefaultEndpoints()
    expect(resolved.desktopRuntime).toBe(true)
    expect(resolved.proxyHost).toBe(DESKTOP_TAILSCALE_HOST)
    expect(resolved.proxyPort).toBe('8787')
    expect(resolved.serverHost).toBe(DESKTOP_TAILSCALE_HOST)
    expect(resolved.serverPort).toBe('17171')
    expect(resolved.remoteProxy).toBe(true)
  })

  it('prefers URL defaultProxy/defaultServer query params when navigated by Tauri remote loader', () => {
    window.history.replaceState(
      {},
      '',
      '/?defaultProxy=http%3A%2F%2F100.88.183.66%3A8787&defaultServer=100.88.183.66%3A17171',
    )
    const resolved = resolveDefaultEndpoints()
    expect(resolved.proxyHost).toBe('100.88.183.66')
    expect(resolved.proxyPort).toBe('8787')
    expect(resolved.serverHost).toBe('100.88.183.66')
    expect(resolved.serverPort).toBe('17171')
    expect(resolved.remoteProxy).toBe(true)
  })

  it('keeps configurable HTTPS/WSS tunnel URLs intact in injected desktop config', () => {
    window.__COMMANDERLAB_DESKTOP__ = {
      webUrl: 'https://play.commanderlab.example',
      proxyUrl: 'https://ws.commanderlab.example/socket',
      serverHost: '100.88.183.66',
      serverPort: 17172,
    }
    const resolved = resolveDefaultEndpoints()
    expect(resolved.desktopRuntime).toBe(true)
    expect(resolved.proxyHost).toBe('https://ws.commanderlab.example/socket')
    expect(resolved.proxyPort).toBe('443')
    expect(resolved.serverHost).toBe('100.88.183.66')
    expect(resolved.serverPort).toBe('17172')
    expect(resolved.remoteProxy).toBe(true)
  })
})

describe('launcher CommanderLab Tauri bundle metadata', () => {
  it('configures CommanderLab branding, titles, GitHub auto-updater, and existing icon assets', () => {
    const conf = JSON.parse(readFileSync(join(TAURI_DIR, 'tauri.conf.json'), 'utf8')) as {
      productName: string
      identifier: string
      app: { windows: Array<{ label: string; title: string }> }
      plugins: { updater: { active: boolean; endpoints: string[]; pubkey: string; dialog: boolean } }
      bundle: { icon: string[]; createUpdaterArtifacts: boolean }
    }
    expect(conf.productName).toBe('CommanderLab')
    expect(conf.identifier).toBe('app.commanderlab.desktop')
    expect(conf.plugins.updater.active).toBe(true)
    expect(conf.plugins.updater.dialog).toBe(false)
    expect(conf.plugins.updater.endpoints).toContain(
      'https://github.com/gordonjames1220-lab/CommanderLab/releases/latest/download/latest.json',
    )
    expect(conf.plugins.updater.pubkey.trim().length).toBeGreaterThan(0)
    expect(conf.bundle.createUpdaterArtifacts).toBe(true)
    for (const win of conf.app.windows) {
      expect(win.title).toBe('CommanderLab')
    }
    for (const relIcon of conf.bundle.icon) {
      expect(existsSync(join(TAURI_DIR, relIcon)), relIcon).toBe(true)
    }
  })
})
