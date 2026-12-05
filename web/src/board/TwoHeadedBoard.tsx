import { useEffect, useMemo, useState } from 'react'
import type { GameView, PlayerView } from '../net/types'
import OpponentZone from './OpponentZone'
import PlayerZone from './PlayerZone'
import BoardShell, { BoardColDivider, BoardDivider } from './BoardShell'
import { useBoardPresenter, useBoardPlayers } from './useBoardPresenter'
import { isPlayerOut, useSeatStates, useSwitchedHand, type BoardProps } from './boardShared'
import { EMPTY_TARGET_ZONES } from './targetZones'
import DefeatedSeat from './DefeatedSeat'
import { opponentRevealedCards } from './revealedCards'
import { turnOrderSeats } from './TurnOrderRing'
import { useTranslation } from '../i18n'
import './TwoHeadedBoard.css'

export type { BoardProps as TwoHeadedBoardProps }

type GameWithPriorityId = GameView & { priorityPlayerId?: string | null }

/** Debounce opponent-to-opponent priority switches so fast AI passes do not
 *  strobe the Pod priority border while keeping human priority instantaneous. */
export const PRIORITY_HIGHLIGHT_DEBOUNCE_MS = 175

function useDebouncedPriorityPlayerId(
  rawPriorityPlayerId: string | null,
  humanPlayerIds: ReadonlySet<string>,
): string | null {
  const [debouncedId, setDebouncedId] = useState<string | null>(() => rawPriorityPlayerId)

  useEffect(() => {
    const isHumanRaw = !!rawPriorityPlayerId && humanPlayerIds.has(rawPriorityPlayerId)
    if (isHumanRaw) {
      setDebouncedId(rawPriorityPlayerId)
      return
    }
    if (debouncedId !== null && humanPlayerIds.has(debouncedId) && rawPriorityPlayerId !== debouncedId) {
      setDebouncedId(null)
    }
    if (rawPriorityPlayerId === debouncedId) return
    const timer = window.setTimeout(() => {
      setDebouncedId(rawPriorityPlayerId)
    }, PRIORITY_HIGHLIGHT_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [rawPriorityPlayerId, debouncedId, humanPlayerIds])

  if (rawPriorityPlayerId && humanPlayerIds.has(rawPriorityPlayerId)) {
    return rawPriorityPlayerId
  }
  if (debouncedId && humanPlayerIds.has(debouncedId)) {
    return null
  }
  return debouncedId
}

function resolveActivePlayerId(game: GameView | null): string | null {
  if (!game) return null
  if (game.activePlayerId) return game.activePlayerId
  return game.players?.find((p) => p.isActive)?.playerId ?? null
}

function resolvePriorityPlayerId(game: GameView | null): string | null {
  if (!game) return null
  const explicit = (game as GameWithPriorityId).priorityPlayerId
  if (explicit) return explicit
  const byFlag = game.players?.find((p) => p.hasPriority)?.playerId
  if (byFlag) return byFlag
  if (game.priorityPlayerName) {
    return game.players?.find((p) => p.name === game.priorityPlayerName)?.playerId ?? null
  }
  return null
}

export function podQuadrantOrder(
  players: readonly PlayerView[] | undefined,
): [PlayerView | undefined, PlayerView | undefined, PlayerView | undefined, PlayerView | undefined] {
  const ordered = turnOrderSeats(players ? [...players] : undefined)
  if (ordered.length === 0) return [undefined, undefined, undefined, undefined]
  const meIdx = ordered.findIndex((p) => p.controlled)
  const rotated = meIdx >= 0 ? [...ordered.slice(meIdx), ...ordered.slice(0, meIdx)] : ordered
  // Clockwise starting at Bottom-Left: BL (me) -> TL (next) -> TR (2nd) -> BR (acts right before me)
  return [rotated[1], rotated[2], rotated[0], rotated[3]]
}

export default function TwoHeadedBoard({
  game,
  targetIds = [],
  chosenTargetIds = [],
  onTargetClick,
  targetZone = null,
  targetZones = EMPTY_TARGET_ZONES,
  playableIds = [],
  onPlayableClick,
  onCardHover,
  combatSelectable = [],
  combatMode = null,
  combatChosen = [],
  onCombatClick,
  attackingIds = [],
  blockingIds = [],
  crossZonePlayables = [],
  onPlayCrossZone,
}: BoardProps) {
  const { t } = useTranslation()
  const { allPlayers, me, isSpectator } = useBoardPlayers(game, true)
  const switchedHand = useSwitchedHand(game)
  const { seatState, toggleSeat } = useSeatStates()
  const presenter = useBoardPresenter({
    game,
    targetIds,
    chosenTargetIds,
    targetZone,
    playableIds,
    combatSelectable,
    combatMode,
    combatChosen,
    crossZonePlayables,
    onTargetClick,
    onPlayableClick,
    onCombatClick,
    onCardHover,
  })
  const { handleCardHover, handleCardClick, targetIdSet, playableIdSet } = presenter

  const activePlayerId = useMemo(() => resolveActivePlayerId(game), [game])
  const rawPriorityPlayerId = useMemo(() => resolvePriorityPlayerId(game), [game])
  const humanPlayerIds = useMemo(
    () => new Set((game?.players ?? []).filter((p) => p.controlled).map((p) => p.playerId)),
    [game?.players],
  )
  const priorityPlayerId = useDebouncedPriorityPlayerId(rawPriorityPlayerId, humanPlayerIds)

  /**
   * Pod layout — always a 2×2 grid ordered clockwise in true XMage turn order:
   *
   * [topLeft (next)]  [topRight (2nd)]
   * [botLeft (me)]    [botRight (acts right before me)]
   *
   * With 3 players botRight is undefined (collapsed) while preserving clockwise order.
   */
  const [topLeft, topRight, botLeft, botRight] = useMemo(
    () => podQuadrantOrder(allPlayers),
    [allPlayers],
  )

  const seatCellClass = (player: PlayerView | undefined) => {
    const state = seatState(player)
    return state === 'collapsed' ? ' seat-cell--out' : state === 'open' ? ' seat-cell--open' : ''
  }

  const quadrantStatus = (player: PlayerView | undefined) => {
    if (!player || isPlayerOut(player)) return { isTurn: false, hasPriority: false }
    return {
      isTurn: player.playerId === activePlayerId,
      hasPriority: player.playerId === priorityPlayerId,
    }
  }

  const renderOpponent = (player: PlayerView, mirrored: boolean, isTurn: boolean, hasPriority: boolean) => {
    const state = seatState(player)
    const seat = state !== 'alive' && (
      <DefeatedSeat player={player} open={state === 'open'} onToggle={() => toggleSeat(player.playerId)} />
    )
    if (state === 'collapsed') return seat
    return (
      <>
        {seat}
        <OpponentZone
          player={player}
          onCardClick={handleCardClick}
          onCardHover={handleCardHover}
          targetIds={targetIdSet}
          targetZone={targetZone}
          targetZones={targetZones}
          revealedCards={opponentRevealedCards(game, player)}
          playableIds={playableIdSet}
          combatSelectable={combatSelectable}
          combatMode={combatMode}
          combatChosen={combatChosen}
          attackingIds={attackingIds}
          blockingIds={blockingIds}
          mirrored={mirrored}
          compactPod
          podRowSort
          isTurn={isTurn}
          hasPriority={hasPriority}
        />
      </>
    )
  }

  const renderQuadrantHighlights = (player: PlayerView | undefined, isTurn: boolean, hasPriority: boolean) => {
    if (!player || (!isTurn && !hasPriority)) return null
    return (
      <>
        {isTurn && (
          <div
            className="pod-highlight-box pod-highlight-box--turn"
            data-testid={`pod-turn-highlight-${player.playerId}`}
            aria-hidden="true"
          />
        )}
        {hasPriority && (
          <div
            className="pod-highlight-box pod-highlight-box--priority"
            data-testid={`pod-priority-highlight-${player.playerId}`}
            aria-hidden="true"
          />
        )}
        <div
          className="pod-highlight-badges"
          data-testid={`pod-highlight-badges-${player.playerId}`}
          aria-hidden="true"
        >
          {isTurn && (
            <span
              className="pod-highlight-tag pod-highlight-tag--turn"
              data-testid={`pod-turn-badge-${player.playerId}`}
            >
              {player.controlled ? t('game', 'your_turn') : t('board', 'turn_active_badge')}
            </span>
          )}
          {hasPriority && (
            <span
              className="pod-highlight-tag pod-highlight-tag--priority"
              data-testid={`pod-priority-badge-${player.playerId}`}
            >
              {t('game', 'priority')}
            </span>
          )}
        </div>
      </>
    )
  }

  const renderPodCell = (
    player: PlayerView | undefined,
    key: 'tl' | 'tr' | 'bl' | 'br',
    row: 'top' | 'bottom',
    options: { mirrored?: boolean; isMeSlot?: boolean } = {},
  ) => {
    const { mirrored = false, isMeSlot = false } = options
    const { isTurn, hasPriority } = quadrantStatus(player)
    const isEmpty = isMeSlot ? isSpectator && !player : !player
    const cellClasses = [
      'pod-cell',
      isMeSlot ? 'pod-cell--me' : '',
      isEmpty ? 'pod-cell--empty' : '',
      (!isMeSlot || isSpectator) ? seatCellClass(player).trim() : '',
      isTurn ? 'pod-cell--active-turn' : '',
      hasPriority ? 'pod-cell--priority' : '',
    ].filter(Boolean).join(' ')

    const zoneContent = isMeSlot && !isSpectator && player === me ? (
      <PlayerZone
        player={me}
        hand={game?.myHand ?? {}}
        onCardClick={handleCardClick}
        onHandCardClick={onPlayableClick}
        onCardHover={handleCardHover}
        targetIds={targetIdSet}
        targetZone={targetZone}
        targetZones={targetZones}
        playableIds={playableIdSet}
        combatSelectable={combatSelectable}
        combatMode={combatMode}
        combatChosen={combatChosen}
        attackingIds={attackingIds}
        blockingIds={blockingIds}
        crossZonePlayables={crossZonePlayables}
        onPlayCrossZone={onPlayCrossZone}
        helperEmblems={game?.myHelperEmblems}
        compactPod
        podRowSort
        showHand={false}
        isTurn={isTurn}
        hasPriority={hasPriority}
      />
    ) : player ? (
      renderOpponent(player, mirrored, isTurn, hasPriority)
    ) : null

    return (
      <div
        className={cellClasses}
        key={key}
        data-testid={player ? `pod-quadrant-${player.playerId}` : `pod-quadrant-empty-${key}`}
        data-quadrant-seat={key}
        data-quadrant-row={row}
        data-active-turn={isTurn ? 'true' : undefined}
        data-has-priority={hasPriority ? 'true' : undefined}
      >
        {zoneContent}
        {renderQuadrantHighlights(player, isTurn, hasPriority)}
      </div>
    )
  }

  const rowIsOut = (cells: (PlayerView | undefined)[]) => {
    const present = cells.filter((c): c is PlayerView => !!c)
    return present.length > 0 && present.every((c) => seatState(c) === 'collapsed')
  }

  const isTopFull = !topLeft || !topRight
  const isBottomFull = !botRight
  const brOut = !!botRight && seatState(botRight) === 'collapsed'
  const shellClass = `pod-board${isBottomFull ? ' pod-board--bottom-full' : ''}${isTopFull ? ' pod-board--top-full' : ''}${brOut ? ' pod-board--br-out' : ''}`

  return (
    <BoardShell
      className={shellClass}
      layout="pod"
      presenter={presenter}
      handBar={!isSpectator ? {
        cards: switchedHand ?? game?.myHand ?? {},
        onCardClick: onPlayableClick,
        onHover: (card, rect) => handleCardHover(card, rect, { fromHand: true }),
        playableIds: playableIdSet,
        targetIds: targetIdSet,
      } : null}
    >
      {/* ── Top row ── */}
      <div className={`pod-row pod-row--top${rowIsOut([topLeft, topRight]) ? ' pod-row--out' : ''}`}>
        {renderPodCell(topLeft, 'tl', 'top')}
        {topLeft && topRight && <BoardColDivider />}
        {renderPodCell(topRight, 'tr', 'top')}
      </div>

      {/* ── Horizontal board divider ── */}
      <BoardDivider labels={isBottomFull} />

      {/* ── Bottom row ── */}
      <div className={`pod-row pod-row--bottom${rowIsOut([botLeft, botRight]) ? ' pod-row--out' : ''}`}>
        {renderPodCell(botLeft, 'bl', 'bottom', { mirrored: true, isMeSlot: true })}
        {botRight && <BoardColDivider />}
        {/* Bottom-right: always an opponent (mirrored to face the center) */}
        {renderPodCell(botRight, 'br', 'bottom', { mirrored: true })}
      </div>
    </BoardShell>
  )
}
