import { useEffect, useState } from 'react'
import { DESKTOP_CONFIG_EVENT } from '../lobby/defaultEndpoints'
import { APP_VERSION, resolveDisplayVersion, type DisplayVersionInfo } from './version'
import './VersionBadge.css'

interface VersionBadgeProps {
  className?: string
  testId?: string
}

export default function VersionBadge({ className, testId = 'version-badge' }: VersionBadgeProps) {
  const [info, setInfo] = useState<DisplayVersionInfo>(() => resolveDisplayVersion())

  useEffect(() => {
    const sync = () => setInfo(resolveDisplayVersion())
    window.addEventListener(DESKTOP_CONFIG_EVENT, sync)
    return () => window.removeEventListener(DESKTOP_CONFIG_EVENT, sync)
  }, [])

  const label = `v${info.version}`
  const title = info.isDesktop
    ? `CommanderLab Desktop v${info.version} (Web v${APP_VERSION})`
    : `CommanderLab v${info.version}`

  return (
    <span
      className={className ? `version-badge ${className}` : 'version-badge'}
      data-testid={testId}
      data-runtime={info.isDesktop ? 'desktop' : 'web'}
      title={title}
    >
      {label}
    </span>
  )
}
