import { useEffect, useMemo, useState } from 'react'
import type { GameView, PlayerView } from '../net/types'
import OpponentZone from './OpponentZone'
import PlayerZone from './PlayerZone'
import BoardShell, { BoardColDivider, BoardDivider } from './BoardShell'
import { useBoardPresenter, useBoardPlayers } from './useBoardPresenter'
import { isPlayerOut, useSeatStates, useSwitchedHand, type BoardProps } from './boardShared'
import { setPodFocusedSeat, togglePodFocusedSeat, useStore } from '../state/store'
import { EMPTY_TARGET_ZONES } from './targetZones'
import DefeatedSeat from './DefeatedSeat'
import { opponentRevealedCards } from './revealedCards'
import { turnOrderSeats } from './TurnOrderRing'
import type { SeatFocusControl } from './BoardZone'
import { seatColorVar, seatIndexOf } from './seatColor'
import { BOARD_RELAYOUT_EVENT } from './layout/relayout'
import Icon from '../ui/Icon'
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

export function clockwisePodSeats(players: readonly PlayerView[] | undefined): PlayerView[] {
  const ordered = turnOrderSeats(players ? [...players] : undefined)
  if (ordered.length === 0) return []
  const meIdx = ordered.findIndex((p) => p.controlled)
  return meIdx >= 0 ? [...ordered.slice(meIdx), ...ordered.slice(0, meIdx)] : ordered
}

export function podQuadrantOrder(
  players: readonly PlayerView[] | undefined,
): [PlayerView | undefined, PlayerView | undefined, PlayerView | undefined, PlayerView | undefined] {
  const rotated = clockwisePodSeats(players)
  if (rotated.length === 0) return [undefined, undefined, undefined, undefined]
  if (rotated.length <= 2) {
    return [rotated[1], undefined, rotated[0], undefined]
  }
  const active = rotated.filter((p) => !isPlayerOut(p))
  if (active.length <= 2) {
    const bottomSeat = rotated.find((p) => p.controlled && !isPlayerOut(p))
      ?? rotated.find((p) => p.controlled)
      ?? active[0]
      ?? rotated[0]
    const topOpponent = active.find((p) => p !== bottomSeat)
    const outSeats = rotated.filter((p) => p !== bottomSeat && p !== topOpponent)
    const topLeft = topOpponent ?? outSeats[0]
    const topRight = topOpponent ? outSeats[0] : outSeats[1]
    return [topLeft, topRight, bottomSeat, undefined]
  }
  if (active.length === 3) {
    const controlledActive = rotated.find((p) => p.controlled && !isPlayerOut(p))
    const hasAnyControlled = rotated.some((p) => p.controlled)
    if (controlledActive || !hasAnyControlled) {
      const bottomSeat = controlledActive ?? active[0]
      const [topLeft, topRight] = active.filter((p) => p !== bottomSeat)
      return [topLeft, topRight, bottomSeat, undefined]
    }
  }
  // 4 active players (or defeated local player watching 3 active opponents):
  // preserve clockwise 2x2 seating starting at Bottom-Left:
  // BL (me) -> TL (next) -> TR (2nd) -> BR (acts right before me)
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
   * With 3 active players (or <= 2 active players), botRight is undefined (collapsed)
   * while preserving relative clockwise order:
   * - 3 active: BL (me, full lower half), TL (next active opponent), TR (2nd active opponent)
   * - <= 2 active: BL (me, full lower half), TL (remaining opponent)
   */
  const clockwisePlayers = useMemo(() => clockwisePodSeats(allPlayers), [allPlayers])
  const [topLeft, topRight, botLeft, botRight] = useMemo(
    () => podQuadrantOrder(allPlayers),
    [allPlayers],
  )
  const extraTopOutSeats = useMemo(() => {
    const placedIds = new Set([topLeft, topRight, botLeft, botRight].filter(Boolean).map((p) => p!.playerId))
    return clockwisePlayers.filter((p) => !placedIds.has(p.playerId))
  }, [clockwisePlayers, topLeft, topRight, botLeft, botRight])
  const focusedSeatId = useStore((s) => s.podFocusedSeatId)
  const visiblePlayers = useMemo(
    () => clockwisePlayers.filter((p) => (p.controlled && !isSpectator) || seatState(p) !== 'collapsed'),
    [clockwisePlayers, isSpectator, seatState],
  )
  const canFocus = visiblePlayers.length >= 2
  const effectiveFocusedId = useMemo(
    () => (canFocus && focusedSeatId && visiblePlayers.some((p) => p.playerId === focusedSeatId) ? focusedSeatId : null),
    [canFocus, focusedSeatId, visiblePlayers],
  )
  const focusedPlayer = useMemo(
    () => (effectiveFocusedId ? visiblePlayers.find((p) => p.playerId === effectiveFocusedId) ?? null : null),
    [effectiveFocusedId, visiblePlayers],
  )
  const otherPlayers = useMemo(
    () => (effectiveFocusedId ? visiblePlayers.filter((p) => p.playerId !== effectiveFocusedId) : []),
    [effectiveFocusedId, visiblePlayers],
  )

  useEffect(() => {
    window.dispatchEvent(new Event(BOARD_RELAYOUT_EVENT))
  }, [effectiveFocusedId])

  const seatFocusFor = (player: PlayerView): SeatFocusControl | undefined => {
    if (!canFocus) return undefined
    const isFocused = effectiveFocusedId === player.playerId
    return {
      focused: isFocused,
      onToggle: () => togglePodFocusedSeat(player.playerId),
      showAll: () => setPodFocusedSeat(null),
      hideShowAll: true,
    }
  }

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
          seatFocus={seatFocusFor(player)}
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
    options: { mirrored?: boolean; isMeSlot?: boolean; cellKey?: string } = {},
  ) => {
    const { mirrored = false, isMeSlot = false, cellKey } = options
    const { isTurn, hasPriority } = quadrantStatus(player)
    const isEmpty = isMeSlot ? isSpectator && !player : !player
    const isFocused = effectiveFocusedId != null && player?.playerId === effectiveFocusedId
    const isUnfocused = effectiveFocusedId != null && !isFocused
    const cellClasses = [
      'pod-cell',
      isMeSlot ? 'pod-cell--me' : '',
      isEmpty ? 'pod-cell--empty' : '',
      (!isMeSlot || isSpectator) ? seatCellClass(player).trim() : '',
      isTurn ? 'pod-cell--active-turn' : '',
      hasPriority ? 'pod-cell--priority' : '',
      isFocused ? 'pod-cell--focused' : '',
      isUnfocused ? 'pod-cell--unfocused' : '',
    ].filter(Boolean).join(' ')

    const zoneContent = isMeSlot && !isSpectator && player != null && player === me ? (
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
        seatFocus={seatFocusFor(player)}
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
        key={cellKey ?? key}
        data-testid={player ? `pod-quadrant-${player.playerId}` : `pod-quadrant-empty-${key}`}
        data-quadrant-seat={key}
        data-quadrant-row={row}
        data-active-turn={isTurn ? 'true' : undefined}
        data-has-priority={hasPriority ? 'true' : undefined}
        data-seat-focused={isFocused ? 'true' : undefined}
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

  const rowHasFocus = (cells: (PlayerView | undefined)[]) =>
    effectiveFocusedId != null && cells.some((c) => c?.playerId === effectiveFocusedId)

  const isTopFull = !topLeft || (!topRight && extraTopOutSeats.length === 0)
  const isBottomFull = !botRight
  const brOut = !!botRight && seatState(botRight) === 'collapsed'
  const shellClass = `pod-board${isBottomFull ? ' pod-board--bottom-full' : ''}${isTopFull ? ' pod-board--top-full' : ''}${brOut ? ' pod-board--br-out' : ''}${effectiveFocusedId ? ' pod-board--focused' : ''}`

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
      {focusedPlayer && (
        <div
          className="pod-seat-switcher"
          data-testid="pod-seat-switcher"
          role="toolbar"
          aria-label={t('board', 'pod_switcher_label')}
        >
          <button
            type="button"
            className="pod-focus-4box-btn"
            data-testid="pod-focus-4box"
            title={t('board', 'pod_focus_4box')}
            onClick={() => setPodFocusedSeat(null)}
          >
            <Icon name="grid" size={12} />
            <span>{t('board', 'pod_focus_4box')}</span>
          </button>
          <span
            className="pod-focused-seat-pill"
            data-testid="pod-focused-indicator"
            style={{ '--seat': seatColorVar(seatIndexOf(allPlayers, focusedPlayer.playerId)) } as React.CSSProperties}
          >
            <span className="pod-seat-dot" aria-hidden="true" />
            <span>{t('board', 'pod_viewing_seat', { name: focusedPlayer.name })}</span>
          </span>
          <div className="pod-quick-switch-list">
            {otherPlayers.map((p) => {
              const out = isPlayerOut(p)
              const isTurn = !out && p.playerId === activePlayerId
              const isPrio = !out && p.playerId === priorityPlayerId
              const isTargetable = targetIdSet.has(p.playerId)
              const cls = [
                'pod-quick-switch-btn',
                p.controlled ? 'is-me' : '',
                isTurn ? 'is-active-turn' : '',
                isPrio ? 'has-priority' : '',
                isTargetable ? 'is-targetable' : '',
                out ? 'is-defeated' : '',
              ].filter(Boolean).join(' ')
              const title = isTargetable
                ? `${p.name}${t('board', 'opp_target_suffix')}`
                : t('board', 'opp_view', { name: p.name })
              return (
                <button
                  key={p.playerId}
                  type="button"
                  className={cls}
                  data-testid={`pod-quick-switch-${p.playerId}`}
                  data-player-id={p.playerId}
                  data-player-anchor={p.playerId}
                  title={title}
                  style={{ '--seat': seatColorVar(seatIndexOf(allPlayers, p.playerId)) } as React.CSSProperties}
                  onClick={() => {
                    if (isTargetable && onTargetClick) {
                      onTargetClick(p.playerId)
                    } else {
                      setPodFocusedSeat(p.playerId)
                    }
                  }}
                >
                  <span className="pod-seat-dot" aria-hidden="true" />
                  <span className="pod-quick-switch-name">{p.name}</span>
                  <span className="pod-quick-switch-life">
                    {out ? <Icon name="skull" size={11} /> : p.life}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* ── Top row ── */}
      <div className={`pod-row pod-row--top${rowIsOut([topLeft, topRight, ...extraTopOutSeats]) ? ' pod-row--out' : ''}${effectiveFocusedId && !rowHasFocus([topLeft, topRight, ...extraTopOutSeats]) ? ' pod-row--hidden' : ''}`}>
        {renderPodCell(topLeft, 'tl', 'top')}
        {topLeft && topRight && !effectiveFocusedId && <BoardColDivider />}
        {renderPodCell(topRight, 'tr', 'top')}
        {extraTopOutSeats.map((extra) => renderPodCell(extra, 'tr', 'top', { cellKey: `tr-extra-${extra.playerId}` }))}
      </div>

      {/* ── Horizontal board divider ── */}
      <BoardDivider labels={isBottomFull && !effectiveFocusedId} />

      {/* ── Bottom row ── */}
      <div className={`pod-row pod-row--bottom${rowIsOut([botLeft, botRight]) ? ' pod-row--out' : ''}${effectiveFocusedId && !rowHasFocus([botLeft, botRight]) ? ' pod-row--hidden' : ''}`}>
        {renderPodCell(botLeft, 'bl', 'bottom', { mirrored: true, isMeSlot: true })}
        {botRight && !effectiveFocusedId && <BoardColDivider />}
        {/* Bottom-right: always an opponent (mirrored to face the center) */}
        {renderPodCell(botRight, 'br', 'bottom', { mirrored: true })}
      </div>
    </BoardShell>
  )
}
