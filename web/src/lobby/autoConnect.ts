export interface AutoConnectParams {
  proxyHost?: string
  proxyPort?: number
  serverHost?: string
  serverPort?: number
  defaultProxyHost?: string
  defaultProxyPort?: number
  defaultServerHost?: string
  defaultServerPort?: number
  username?: string
}

function parsePort(raw: string | null | undefined): number | undefined {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : undefined
}

function splitHostPort(value: string): { host: string; port?: number } {
  const sep = value.lastIndexOf(':')
  if (sep > 0 && /^\d+$/.test(value.slice(sep + 1))) {
    return { host: value.slice(0, sep).trim(), port: parsePort(value.slice(sep + 1)) }
  }
  return { host: value }
}

function parseProxyEndpoint(raw: string, explicitPort?: number): { host?: string; port?: number } {
  const trimmed = raw.trim()
  if (trimmed.includes('://')) {
    try {
      const url = new URL(trimmed)
      return {
        host: url.toString().replace(/\/$/, ''),
        port: explicitPort ?? parsePort(url.port),
      }
    } catch {
      return { port: explicitPort }
    }
  }
  if (trimmed) {
    const { host, port } = splitHostPort(trimmed)
    return { host, port: explicitPort ?? port }
  }
  return { port: explicitPort }
}

function parseServerEndpoint(raw: string, explicitPort?: number): { host?: string; port?: number } {
  const trimmed = raw.trim()
  if (!trimmed) return {}
  const { host, port } = splitHostPort(trimmed)
  return { host, port: explicitPort ?? port }
}

export function parseAutoConnect(search: string): AutoConnectParams {
  const params = new URLSearchParams(search)
  const out: AutoConnectParams = {}

  const proxy = parseProxyEndpoint(params.get('proxy') ?? '', parsePort(params.get('proxyPort')))
  if (proxy.host !== undefined) out.proxyHost = proxy.host
  if (proxy.port !== undefined) out.proxyPort = proxy.port

  const server = parseServerEndpoint(params.get('server') ?? '', parsePort(params.get('serverPort')))
  if (server.host !== undefined) out.serverHost = server.host
  if (server.port !== undefined) out.serverPort = server.port

  const defaultProxy = parseProxyEndpoint(params.get('defaultProxy') ?? '', parsePort(params.get('defaultProxyPort')))
  if (defaultProxy.host !== undefined) out.defaultProxyHost = defaultProxy.host
  if (defaultProxy.port !== undefined) out.defaultProxyPort = defaultProxy.port

  const defaultServer = parseServerEndpoint(params.get('defaultServer') ?? '', parsePort(params.get('defaultServerPort')))
  if (defaultServer.host !== undefined) out.defaultServerHost = defaultServer.host
  if (defaultServer.port !== undefined) out.defaultServerPort = defaultServer.port

  const rawUsername = (params.get('username') ?? '').trim()
  if (rawUsername) out.username = rawUsername

  return out
}
