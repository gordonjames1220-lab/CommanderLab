import pkg from '../../package.json'
import { isDesktopRuntime } from '../lobby/defaultEndpoints'

export const APP_VERSION: string = pkg.version ?? '0.0.0'
export const DESKTOP_VERSION: string = ((import.meta.env.VITE_DESKTOP_VERSION as string | undefined) ?? '').trim()

export interface DisplayVersionInfo {
  version: string
  isDesktop: boolean
}

function queryDesktopVersion(): string {
  if (typeof window === 'undefined') return ''
  try {
    const raw = new URLSearchParams(window.location.search).get('desktopVersion')?.trim() ?? ''
    return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(raw) ? raw : ''
  } catch {
    return ''
  }
}

/** Resolves the version string for UI badges: desktop shell version when running in desktop, web app version otherwise. */
export function resolveDisplayVersion(): DisplayVersionInfo {
  const injectedDesktop = typeof window !== 'undefined' ? window.__COMMANDERLAB_DESKTOP__?.desktopVersion?.trim() ?? '' : ''
  if (injectedDesktop) {
    return { version: injectedDesktop, isDesktop: true }
  }
  const urlDesktop = queryDesktopVersion()
  if (urlDesktop) {
    return { version: urlDesktop, isDesktop: true }
  }
  if (isDesktopRuntime() && DESKTOP_VERSION) {
    return { version: DESKTOP_VERSION, isDesktop: true }
  }
  return { version: APP_VERSION, isDesktop: false }
}
