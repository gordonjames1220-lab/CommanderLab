import { useTranslation } from '../i18n'
import { STEPS, STEP_GROUPS, activeStepIndex, isDamageStep, usePhaseStopToggles } from './phaseSteps'
import { useChangeFlag } from './useChangeFlag'
import { toggleHandHidden, toggleHandPopupOpen, togglePodFocusedSeat, setLoopPanelOpen, useStore } from '../state/store'
import { detectRepeatedLoop } from './actionLoop'
import Icon from '../ui/Icon'
import './PhaseBar.css'

export interface PhaseBarProps {
  step: string
  showHandToggle?: boolean
  showHandPopupToggle?: boolean
  showLoopToggle?: boolean
  podFocusSeatId?: string | null
}

export function PhaseName({ step }: { step: string }) {
  const { t } = useTranslation()
  const def = STEPS.find((s) => s.key === step)
  if (isDamageStep(step)) {
    return (
      <span className="phase-name" data-testid="phase-name" aria-live="polite" key={step}>
        {t('game', 'combat_damage_title')}
      </span>
    )
  }
  if (!def) return null
  return (
    <span className="phase-name" data-testid="phase-name" aria-live="polite" key={def.key}>
      {t('game', def.nameKey)}
    </span>
  )
}

export default function PhaseBar({ step, showHandToggle, showHandPopupToggle, showLoopToggle, podFocusSeatId = null }: PhaseBarProps) {
  const { t } = useTranslation()
  const activeIdx = activeStepIndex(step)
  const { phaseStops, toggleStop, toggleOpponentStop } = usePhaseStopToggles()
  const [wiping, clearWipe] = useChangeFlag(step)
  const handHidden = useStore((s) => s.handHidden)
  const handPopupOpen = useStore((s) => s.handPopupOpen)
  const focusedSeatId = useStore((s) => s.podFocusedSeatId)
  const actionLoop = useStore((s) => s.actionLoop)
  const storeIsPlayer = useStore((s) => !!s.game?.players?.some((p) => p.controlled))
  const storeCanToggleHand = useStore(
    (s) => !!s.game?.players?.some((p) => p.controlled) && !s.settings.handRail && !s.settings.handRow,
  )
  const canToggleHand = showHandToggle ?? storeCanToggleHand
  const canToggleHandPopup = showHandPopupToggle ?? storeIsPlayer
  const canToggleLoop = showLoopToggle ?? storeIsPlayer
  const isLocalSeatFocused = !!podFocusSeatId && focusedSeatId === podFocusSeatId
  const hasDetectedLoop = actionLoop.recordedSteps.length > 0 || detectRepeatedLoop(actionLoop.recentActions) != null
  const isLoopActive = actionLoop.panelOpen || actionLoop.recording || actionLoop.status === 'running'

  return (
    <div className="phase-bar" role="navigation" aria-label={t('game', 'phase')}>
      {STEP_GROUPS.map((g, gi) => {
        const groupSteps = STEPS.map((s, i) => ({ ...s, idx: i })).filter((s) => s.group === g)
        return (
          <span key={g} className="phase-group">
            {gi > 0 && <span className="phase-sep" aria-hidden="true">|</span>}
            {groupSteps.map((s) => {
              let cls = 'phase-badge'
              if (s.idx < activeIdx) cls += ' past'
              else if (s.idx === activeIdx) {
                cls += ' active'
                if (wiping) cls += ' phase-wipe'
              }

              const hasYourStop = s.stopKey ? !!phaseStops?.yourTurn?.[s.stopKey] : false
              const hasOppStop = s.stopKey ? !!phaseStops?.opponentTurn?.[s.stopKey] : false

              if (hasYourStop || hasOppStop) cls += ' has-stop'

              const stepFullName = t('game', s.nameKey)
              const onLabel = t('common', 'yes')
              const offLabel = t('common', 'no')

              return (
                <button
                  type="button"
                  key={s.key}
                  className={cls}
                  data-testid={`phase-bar-step-${s.key}`}
                  title={`${stepFullName}${s.stopKey ? ` (${t('game', 'you')}: ${hasYourStop ? onLabel : offLabel}, ${t('game', 'opponent')}: ${hasOppStop ? onLabel : offLabel})` : ''}`}
                  onClick={(e) => toggleStop(s.stopKey, e)}
                  onAnimationEnd={s.idx === activeIdx && wiping ? clearWipe : undefined}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    toggleOpponentStop(s.stopKey)
                  }}
                >
                  {hasOppStop && <span className="stop-dot stop-dot-opp" title={t('game', 'opponent')} />}
                  <span className="phase-label">{s.label}</span>
                  {hasYourStop && <span className="stop-dot stop-dot-you" title={t('game', 'you')} />}
                </button>
              )
            })}
          </span>
        )
      })}
      {(canToggleHand || canToggleHandPopup || canToggleLoop || !!podFocusSeatId) && (
        <>
          <span className="phase-sep" aria-hidden="true">|</span>
          <span className="phase-bar-actions">
            {canToggleHand && (
              <button
                type="button"
                className={`phase-bar-action${handHidden ? ' is-active' : ''}`}
                data-testid="hand-visibility-toggle"
                aria-pressed={handHidden}
                aria-label={t('board', handHidden ? 'hand_show' : 'hand_hide')}
                title={t('board', handHidden ? 'hand_show' : 'hand_hide')}
                onClick={() => toggleHandHidden()}
              >
                <Icon name={handHidden ? 'eye' : 'eyeOff'} size={13} />
              </button>
            )}
            {podFocusSeatId && (
              <button
                type="button"
                className={`phase-bar-action${isLocalSeatFocused ? ' is-active' : ''}`}
                data-testid="seat-focus-toggle"
                aria-pressed={isLocalSeatFocused}
                aria-label={t('board', isLocalSeatFocused ? 'pod_focus_4box' : 'seat_focus')}
                title={t('board', isLocalSeatFocused ? 'pod_focus_4box' : 'seat_focus')}
                onClick={() => togglePodFocusedSeat(podFocusSeatId)}
              >
                <Icon name={isLocalSeatFocused ? 'grid' : 'maximize'} size={13} />
              </button>
            )}
            {canToggleLoop && (
              <button
                type="button"
                className={`phase-bar-action${isLoopActive ? ' is-active' : ''}${hasDetectedLoop ? ' has-loop-ready' : ''}`}
                data-testid="loop-helper-toggle"
                aria-pressed={actionLoop.panelOpen}
                aria-label={t('game', 'loop_title')}
                title={t('game', 'loop_title')}
                onClick={() => setLoopPanelOpen(!actionLoop.panelOpen)}
              >
                <Icon name="refresh" size={13} />
              </button>
            )}
            {canToggleHandPopup && (
              <button
                type="button"
                className={`phase-bar-action${handPopupOpen ? ' is-active' : ''}`}
                data-testid="hand-popup-toggle"
                aria-pressed={handPopupOpen}
                aria-label={t('game', handPopupOpen ? 'hand_popup_close' : 'hand_popup_open')}
                title={t('game', handPopupOpen ? 'hand_popup_close' : 'hand_popup_open')}
                onClick={() => toggleHandPopupOpen()}
              >
                <Icon name="hand" size={13} />
              </button>
            )}
          </span>
        </>
      )}
    </div>
  )
}
