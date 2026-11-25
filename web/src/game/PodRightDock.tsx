import type { ReactNode } from 'react'
import Button from '../ui/Button'
import CloseButton from '../ui/CloseButton'
import { useTranslation } from '../i18n'
import ActionFeed from './ActionFeed'
import './PodRightDock.css'

interface PodRightDockProps {
  stack: ReactNode
  stackCount: number
  logOpen: boolean
  onToggleLog: () => void
}

/** Static right-side dock for the 2x2 Pod UI: auto-shows StackZone while
 *  non-empty immediately left of the collapsible Game Log rail/panel, with
 *  zero slide/fade animations and zero overlap over Pod quadrants. */
export default function PodRightDock({ stack, stackCount, logOpen, onToggleLog }: PodRightDockProps) {
  const { t } = useTranslation()

  return (
    <aside className="pod-right-dock chrome-surface" data-testid="pod-right-dock">
      {stackCount > 0 && (
        <section
          className="pod-dock-panel pod-stack-panel"
          data-testid="pod-stack-panel"
          aria-label={t('game', 'stack')}
        >
          {stack}
        </section>
      )}

      {logOpen && (
        <section
          id="pod-log-panel"
          className="pod-dock-panel pod-log-panel"
          data-testid="pod-log-panel"
          aria-label={t('game', 'tab_log')}
        >
          <header className="pod-log-panel-head">
            <span className="pod-log-panel-title">{t('game', 'tab_log')}</span>
            <CloseButton variant="plain" size="sm" onClick={onToggleLog} />
          </header>
          <div className="pod-log-panel-body">
            <ActionFeed />
          </div>
        </section>
      )}

      <div className="pod-log-rail" data-testid="pod-log-rail">
        <Button
          variant="ghost"
          size="sm"
          icon="history"
          className={`pod-log-toggle${logOpen ? ' is-open' : ''}`}
          data-testid="pod-log-toggle"
          aria-expanded={logOpen}
          aria-controls={logOpen ? 'pod-log-panel' : undefined}
          aria-label={`${t('game', 'tab_log')} (L)`}
          title={`${t('game', 'tab_log')} (L)`}
          onClick={onToggleLog}
        >
          <span className="pod-log-rail-key">L</span>
          <span className="pod-log-rail-label">{t('game', 'tab_log')}</span>
        </Button>
      </div>
    </aside>
  )
}
