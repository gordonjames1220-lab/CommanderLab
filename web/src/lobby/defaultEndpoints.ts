import { parseAutoConnect } from './autoConnect'

export const DESKTOP_TAILSCALE_HOST = '100.88.183.66'
export const DESKTOP_DEFAULT_PROXY_URL = `http://${DESKTOP_TAILSCALE_HOST}:8787`
export const DESKTOP_DEFAULT_WEB_URL = `http://${DESKTOP_TAILSCALE_HOST}:5173`
export const DESKTOP_CONFIG_EVENT = 'commanderlab:desktop-config'

export interface DesktopInjectedConfig {
  webUrl?: string | null
  proxyUrl?: string
  serverHost?: string
  serverPort?: number
  desktopVersion?: string
}

declare global {
  interface Window {
    __COMMANDERLAB_DESKTOP__?: DesktopInjectedConfig
  }
}

export interface ResolvedEndpoints {
  proxyHost: string
  proxyPort: string
  serverHost: string
  serverPort: string
  remoteProxy: boolean
  desktopRuntime: boolean
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase()
  return h === 'localhost' || h === '127.0.0.1' || h === '::1'
}

export function isDesktopRuntime(): boolean {
  if (import.meta.env.VITE_TAURI_BUILD === '1') return true
  if (typeof window === 'undefined') return false
  return (
    '__TAURI__' in window ||
    '__TAURI_INTERNALS__' in window ||
    Boolean(window.__COMMANDERLAB_DESKTOP__)
  )
}

function splitEndpointHostPort(raw: string, fallbackPort: string): { host: string; port: string } {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) return { host: 'localhost', port: fallbackPort }
  if (trimmed.includes('://')) {
    try {
      const parsed = new URL(trimmed)
      const pathSuffix = parsed.pathname === '/' ? '' : parsed.pathname
      // Keep non-root path or portless HTTPS/WSS tunnel URLs intact so gateway.proxyUrl connects to the full tunnel URL.
      if (pathSuffix || (!parsed.port && (parsed.protocol === 'https:' || parsed.protocol === 'wss:'))) {
        return { host: `${parsed.protocol}//${parsed.host}${pathSuffix}`, port: parsed.port || '443' }
      }
      return {
        host: parsed.hostname,
        port: parsed.port || fallbackPort,
      }
    } catch {
      return { host: trimmed, port: fallbackPort }
    }
  }
  const sep = trimmed.lastIndexOf(':')
  if (sep > 0 && /^\d+$/.test(trimmed.slice(sep + 1))) {
    return { host: trimmed.slice(0, sep).trim(), port: trimmed.slice(sep + 1) }
  }
  return { host: trimmed, port: fallbackPort }
}

export function resolveDefaultEndpoints(): ResolvedEndpoints {
  const desktopRuntime = isDesktopRuntime()
  const injected = typeof window !== 'undefined' ? window.__COMMANDERLAB_DESKTOP__ : undefined
  const query = typeof window !== 'undefined' ? parseAutoConnect(window.location.search) : {}

  const envProxyHost = ((import.meta.env.VITE_DEFAULT_PROXY_HOST as string | undefined) ?? '').trim()
  const envProxyPort = String(Number(import.meta.env.VITE_DEFAULT_PROXY_PORT) || 8787)
  const envServerHost = ((import.meta.env.VITE_DEFAULT_SERVER_HOST as string | undefined) ?? '').trim()
  const envServerPort = (import.meta.env.VITE_DEFAULT_SERVER_PORT as string | undefined)?.trim() || '17171'

  const rawProxy =
    query.defaultProxyHost ||
    injected?.proxyUrl?.trim() ||
    envProxyHost ||
    (desktopRuntime ? DESKTOP_TAILSCALE_HOST : 'localhost')

  const rawProxyPort = String(query.defaultProxyPort ?? (envProxyHost ? envProxyPort : '8787'))
  const proxy = splitEndpointHostPort(rawProxy, rawProxyPort)

  const rawServer =
    query.defaultServerHost ||
    injected?.serverHost?.trim() ||
    envServerHost ||
    (desktopRuntime ? DESKTOP_TAILSCALE_HOST : 'localhost')

  const rawServerPort = String(
    query.defaultServerPort ??
      injected?.serverPort ??
      (envServerHost ? envServerPort : '17171'),
  )
  const server = splitEndpointHostPort(rawServer, rawServerPort)

  const remoteProxy = !isLoopbackHost(proxy.host)
  return {
    proxyHost: proxy.host,
    proxyPort: proxy.port,
    serverHost: server.host,
    serverPort: server.port,
    remoteProxy,
    desktopRuntime,
  }
}
