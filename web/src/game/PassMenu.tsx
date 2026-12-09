import { useRef } from 'react'
import * as cmds from '../net/commands'
import { menuKeyDown, useMenuFocus } from '../ui/anchoredPanel'
import MenuItem from '../ui/MenuItem'
import Checkbox from '../ui/Checkbox'
import { useSettings, setSetting, toggleHandPopupOpen, markLocalPriorityAction, useStore } from '../state/store'
import type { GameView } from '../net/types'
import { useTranslation } from '../i18n'
import {
  CANCEL_SKIP_ACTION,
  CANCEL_SKIP_SHORTCUT,
  PASS_UNTIL_AFFECTED_ACTION,
  PASS_UNTIL_AFFECTED_SHORTCUT,
  SKIPS,
  activeSkipOf,
} from './skips'
import { describeSkipTarget } from './seatPhaseStops'
import './PassMenu.css'

interface PassMenuProps {
  game: GameView | null
  onSkip: (action: string) => void
  onCloseMenu?: () => void
  focusFirst?: boolean
}

export default function PassMenu({ game, onSkip, onCloseMenu, focusFirst = false }: PassMenuProps) {
  const { t } = useTranslation()
  const settings = useSettings()
  const gameId = useStore((s) => s.gameId)
  const seatPhaseStops = useStore((s) => s.seatPhaseStops)
  const handPopupOpen = useStore((s) => s.handPopupOpen)
  const passUntilAffected = useStore((s) => s.passUntilAffected)
  const me = game?.players?.find((p) => p.controlled)
  const activeSkip = activeSkipOf(me)
  const panelRef = useRef<HTMLDivElement>(null)
  useMenuFocus(focusFirst, panelRef)

  return (
    <div ref={panelRef} className="ui-popover ui-menu-panel pass-menu" role="menu" data-testid="pass-menu" onKeyDown={(e) => menuKeyDown(e, panelRef.current)}>
      <div className="pass-menu-section-label">{t('game', 'pass_options')}</div>
      {SKIPS.map((skip) => {
        const info = describeSkipTarget(skip, game, seatPhaseStops, settings.phaseStops)
        return (
          <MenuItem
            key={skip.key}
            role="menuitem"
            selected={!passUntilAffected && activeSkip?.key === skip.key}
            className="pass-menu-item"
            data-testid={`skip-${skip.key}`}
            title={`${t('game', skip.labelKey)} (${info.tooltip})`}
            onClick={() => onSkip(skip.action)}
          >
            <span className="pass-menu-item-label">
              {t('game', skip.labelKey)}
              {info.targetText && (
                <span
                  className={`pass-menu-target${info.resolution.interceptedBy ? ' is-intercepted' : ''}`}
                  data-testid={`pass-target-${skip.key}`}
                >
                  {info.targetText}
                </span>
              )}
            </span>
            <kbd className="pass-menu-key">{skip.shortcut}</kbd>
          </MenuItem>
        )
      })}
      <MenuItem
        role="menuitem"
        selected={passUntilAffected}
        className="pass-menu-item"
        data-testid="skip-affected"
        title={t('game', 'skip_affected_hint')}
        onClick={() => onSkip(PASS_UNTIL_AFFECTED_ACTION)}
      >
        <span className="pass-menu-item-label">{t('game', 'skip_affected')}</span>
        <kbd className="pass-menu-key">{PASS_UNTIL_AFFECTED_SHORTCUT}</kbd>
      </MenuItem>
      {(activeSkip || passUntilAffected) && (
        <MenuItem
          role="menuitem"
          danger
          className="pass-menu-item"
          data-testid="skip-cancel"
          title={`${t('game', 'skip_cancel')} (${CANCEL_SKIP_SHORTCUT})`}
          onClick={() => onSkip(CANCEL_SKIP_ACTION)}
        >
          <span className="pass-menu-item-label">✕ {t('game', 'skip_cancel')}</span>
          <kbd className="pass-menu-key">{CANCEL_SKIP_SHORTCUT}</kbd>
        </MenuItem>
      )}
      <div className="pass-menu-divider" />
      <div className="pass-menu-section-label">{t('game', 'automation')}</div>
      <Checkbox
        className={`pass-menu-check hold-priority-toggle ${settings.holdPriority ? 'is-active' : ''}`}
        title={t('game', 'hold_priority_title')}
        onClick={(e) => e.stopPropagation()}
        checked={settings.holdPriority}
        onChange={(val) => {
          setSetting('holdPriority', val)
          if (val && me?.hasPriority) markLocalPriorityAction(true)
          if (gameId) void cmds.sendPlayerAction(val ? 'HOLD_PRIORITY' : 'UNHOLD_PRIORITY', gameId)
        }}
        icon="zap"
        label={t('game', 'hold_priority')}
      />
      <Checkbox
        className="pass-menu-check"
        onClick={(e) => e.stopPropagation()}
        checked={settings.smartStops}
        onChange={(next) => setSetting('smartStops', next)}
        label={t('game', 'smart_stops')}
        title={t('game', 'smart_stops_hint')}
        data-testid="smart-stops-toggle"
      />
      {!!me && (
        <>
          <div className="pass-menu-divider" />
          <MenuItem
            role="menuitem"
            icon="hand"
            selected={handPopupOpen}
            className="pass-menu-action"
            data-testid="pass-menu-hand-popup"
            title={t('game', handPopupOpen ? 'hand_popup_close' : 'hand_popup_open')}
            onClick={() => {
              toggleHandPopupOpen()
              onCloseMenu?.()
            }}
          >
            <span>{t('game', handPopupOpen ? 'hand_popup_close' : 'hand_popup_open')}</span>
          </MenuItem>
        </>
      )}
    </div>
  )
}
