import { useMemo } from 'react'
import type { PlayerView } from '../net/types'
import { useTranslation } from '../i18n'
import {
  SEAT_STEPS,
  defaultSeatStopMap,
  resolveActivePlayerId,
  seatStepKeyForWireStep,
  type SeatStopState,
} from './seatPhaseStops'
import { cycleSeatPhaseStop, lockSeatPhaseStop, useStore } from '../state/store'
import './SeatPhaseStopBar.css'

export interface SeatPhaseStopBarProps {
  player: PlayerView
  compact?: boolean
  isTurn?: boolean
}

function stopStateHint(state: SeatStopState): string {
  if (state === 'once') return 'Stop once this turn (click again to lock)'
  if (state === 'locked') return 'Locked stop every turn (click to clear)'
  return 'Skipped when empty (click to stop once, double-click to lock)'
}

export default function SeatPhaseStopBar({ player, compact = false, isTurn }: SeatPhaseStopBarProps) {
  const { t } = useTranslation()
  const storedMap = useStore((s) => s.seatPhaseStops[player.playerId])
  const settingsStops = useStore((s) => s.settings.phaseStops)
  const game = useStore((s) => s.game)

  const stopMap = useMemo(
    () => storedMap ?? defaultSeatStopMap(player.controlled === true, settingsStops),
    [storedMap, player.controlled, settingsStops],
  )

  const activePlayerId = resolveActivePlayerId(game)
  const isSeatActiveTurn = Boolean(
    isTurn || player.isActive || (activePlayerId && activePlayerId === player.playerId),
  )
  const activeStepKey = isSeatActiveTurn ? seatStepKeyForWireStep(game?.step) : null

  return (
    <div
      className={`seat-phase-stops${compact ? ' is-compact' : ''}`}
      data-testid={`seat-phase-stops-${player.playerId}`}
      role="group"
      aria-label={`${player.name} ${t('game', 'phase_stops')}`}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {SEAT_STEPS.map((def) => {
        const stopState: SeatStopState = stopMap[def.key] ?? 'off'
        const isActiveStep = activeStepKey === def.key
        const stepName = t('game', def.nameKey)
        return (
          <button
            key={def.key}
            type="button"
            className={`seat-stop-btn seat-stop-btn--${stopState}${player.controlled ? ' is-self' : ''}${isActiveStep ? ' is-active-step' : ''}`}
            data-testid={`seat-stop-${player.playerId}-${def.key}`}
            data-stop-state={stopState}
            data-active-step={isActiveStep ? 'true' : undefined}
            aria-pressed={stopState !== 'off'}
            aria-label={`${player.name} ${stepName} (${stopState})`}
            title={`${stepName} — ${stopStateHint(stopState)}`}
            onClick={(e) => {
              e.stopPropagation()
              cycleSeatPhaseStop(player, def.key)
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              lockSeatPhaseStop(player, def.key)
            }}
          >
            {def.short}
          </button>
        )
      })}
    </div>
  )
}
