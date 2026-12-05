import type { PhaseStops } from '../net/commands'
import type { GameView, PlayerView } from '../net/types'
import type { TranslationSchema } from '../i18n/types'
import { STEP_RANK } from '../state/gameUtils'
import { DEFAULT_PHASE_STOPS, PHASES, clonePhaseStops } from './phaseStops'

export type SeatStopState = 'off' | 'once' | 'locked'

export type SeatStepKey =
  | 'upkeep'
  | 'draw'
  | 'main1'
  | 'beginCombat'
  | 'attackers'
  | 'blockers'
  | 'combatDamage'
  | 'main2'
  | 'endStep'

export type SeatStopMap = Record<SeatStepKey, SeatStopState>
export type SeatPhaseStopsByPlayer = Record<string, SeatStopMap>

export interface SeatStepDef {
  key: SeatStepKey
  short: string
  nameKey: keyof TranslationSchema['game']
  wireSteps: readonly string[]
  serverStopKey?: keyof PhaseStops['yourTurn']
}

export const SEAT_STEPS: readonly SeatStepDef[] = [
  { key: 'upkeep',       short: 'UP', nameKey: 'step_upkeep',        wireSteps: ['UPKEEP'],                              serverStopKey: 'upkeep' },
  { key: 'draw',         short: 'DR', nameKey: 'step_draw',          wireSteps: ['DRAW'],                                serverStopKey: 'draw' },
  { key: 'main1',        short: 'M1', nameKey: 'step_main1',         wireSteps: ['PRECOMBAT_MAIN'],                      serverStopKey: 'main1' },
  { key: 'beginCombat',  short: 'BC', nameKey: 'step_begin_combat',  wireSteps: ['BEGIN_COMBAT'],                        serverStopKey: 'beginCombat' },
  { key: 'attackers',    short: 'AT', nameKey: 'step_attackers',     wireSteps: ['DECLARE_ATTACKERS'] },
  { key: 'blockers',     short: 'BL', nameKey: 'step_blockers',      wireSteps: ['DECLARE_BLOCKERS'] },
  { key: 'combatDamage', short: 'CD', nameKey: 'step_combat_damage', wireSteps: ['FIRST_COMBAT_DAMAGE', 'COMBAT_DAMAGE'] },
  { key: 'main2',        short: 'M2', nameKey: 'step_main2',         wireSteps: ['POSTCOMBAT_MAIN'],                     serverStopKey: 'main2' },
  { key: 'endStep',      short: 'ET', nameKey: 'step_end_step',      wireSteps: ['END_TURN'],                            serverStopKey: 'endStep' },
]

const STEP_WIRE_RANK_RANGE: Record<SeatStepKey, { min: number; max: number }> = {
  upkeep:       { min: STEP_RANK.UPKEEP,              max: STEP_RANK.UPKEEP },
  draw:         { min: STEP_RANK.DRAW,                max: STEP_RANK.DRAW },
  main1:        { min: STEP_RANK.PRECOMBAT_MAIN,      max: STEP_RANK.PRECOMBAT_MAIN },
  beginCombat:  { min: STEP_RANK.BEGIN_COMBAT,        max: STEP_RANK.BEGIN_COMBAT },
  attackers:    { min: STEP_RANK.DECLARE_ATTACKERS,   max: STEP_RANK.DECLARE_ATTACKERS },
  blockers:     { min: STEP_RANK.DECLARE_BLOCKERS,    max: STEP_RANK.DECLARE_BLOCKERS },
  combatDamage: { min: STEP_RANK.FIRST_COMBAT_DAMAGE, max: STEP_RANK.COMBAT_DAMAGE },
  main2:        { min: STEP_RANK.POSTCOMBAT_MAIN,     max: STEP_RANK.POSTCOMBAT_MAIN },
  endStep:      { min: STEP_RANK.END_TURN,            max: STEP_RANK.END_TURN },
}

export function isSeatStopArmed(state: SeatStopState | undefined): boolean {
  return state === 'once' || state === 'locked'
}

export function cycleSeatStopState(current: SeatStopState): SeatStopState {
  if (current === 'off') return 'once'
  if (current === 'once') return 'locked'
  return 'off'
}

export function emptySeatStopMap(): SeatStopMap {
  return {
    upkeep: 'off',
    draw: 'off',
    main1: 'off',
    beginCombat: 'off',
    attackers: 'off',
    blockers: 'off',
    combatDamage: 'off',
    main2: 'off',
    endStep: 'off',
  }
}

export function defaultSeatStopMap(
  controlled: boolean,
  baseStops: PhaseStops = DEFAULT_PHASE_STOPS,
): SeatStopMap {
  const row = controlled ? baseStops.yourTurn : baseStops.opponentTurn
  const map = emptySeatStopMap()
  for (const def of SEAT_STEPS) {
    if (def.serverStopKey) {
      map[def.key] = row?.[def.serverStopKey] ? 'locked' : 'off'
    }
  }
  return map
}

export function seatStepKeyForWireStep(wireStep: string | null | undefined): SeatStepKey | null {
  if (!wireStep) return null
  for (const def of SEAT_STEPS) {
    if (def.wireSteps.includes(wireStep)) return def.key
  }
  return null
}

export function initSeatPhaseStops(
  players: readonly PlayerView[] | null | undefined,
  baseStops: PhaseStops = DEFAULT_PHASE_STOPS,
): SeatPhaseStopsByPlayer {
  const out: SeatPhaseStopsByPlayer = {}
  for (const player of players ?? []) {
    if (!player?.playerId) continue
    out[player.playerId] = defaultSeatStopMap(player.controlled === true, baseStops)
  }
  return out
}

export function ensureSeatPhaseStops(
  current: SeatPhaseStopsByPlayer,
  players: readonly PlayerView[] | null | undefined,
  baseStops: PhaseStops = DEFAULT_PHASE_STOPS,
): SeatPhaseStopsByPlayer {
  let next: SeatPhaseStopsByPlayer | null = null
  for (const player of players ?? []) {
    if (!player?.playerId) continue
    if (!current[player.playerId]) {
      if (!next) next = { ...current }
      next[player.playerId] = defaultSeatStopMap(player.controlled === true, baseStops)
    }
  }
  return next ?? current
}

export function toggleSeatStopInMap(
  current: SeatPhaseStopsByPlayer,
  player: Pick<PlayerView, 'playerId'> & { controlled?: boolean },
  stepKey: SeatStepKey,
  baseStops: PhaseStops = DEFAULT_PHASE_STOPS,
  forceLock = false,
): SeatPhaseStopsByPlayer {
  const existing = current[player.playerId] ?? defaultSeatStopMap(player.controlled === true, baseStops)
  const prevState = existing[stepKey] ?? 'off'
  const nextState: SeatStopState = forceLock ? 'locked' : cycleSeatStopState(prevState)
  if (nextState === prevState && current[player.playerId]) return current
  return {
    ...current,
    [player.playerId]: {
      ...existing,
      [stepKey]: nextState,
    },
  }
}

export function applySettingsToSeatPhaseStops(
  current: SeatPhaseStopsByPlayer,
  players: readonly PlayerView[] | null | undefined,
  settingsStops: PhaseStops,
): SeatPhaseStopsByPlayer {
  const next: SeatPhaseStopsByPlayer = { ...current }
  for (const player of players ?? []) {
    if (!player?.playerId) continue
    const row = player.controlled ? settingsStops.yourTurn : settingsStops.opponentTurn
    const prev = next[player.playerId] ?? defaultSeatStopMap(player.controlled === true, settingsStops)
    const updated: SeatStopMap = { ...prev }
    for (const def of SEAT_STEPS) {
      if (!def.serverStopKey) continue
      const on = Boolean(row?.[def.serverStopKey])
      updated[def.key] = on ? (prev[def.key] === 'once' ? 'once' : 'locked') : 'off'
    }
    next[player.playerId] = updated
  }
  return next
}

function clearOnceSteps(
  map: SeatStopMap,
  predicate: (stepKey: SeatStepKey) => boolean,
): SeatStopMap {
  let next: SeatStopMap | null = null
  for (const def of SEAT_STEPS) {
    if (map[def.key] === 'once' && predicate(def.key)) {
      if (!next) next = { ...map }
      next[def.key] = 'off'
    }
  }
  return next ?? map
}

export function resolveActivePlayerId(game: GameView | null | undefined): string | null {
  if (!game) return null
  if (game.activePlayerId) return game.activePlayerId
  return game.players?.find((p) => p.isActive)?.playerId ?? null
}

/**
 * Auto-clears one-shot (`'once'`) stops once that step passes on that player's turn.
 * Steps belonging to future turns of a player (e.g. setting UP='once' during M2) are preserved.
 */
export function advanceSeatPhaseStops(
  current: SeatPhaseStopsByPlayer,
  prevGame: GameView | null | undefined,
  nextGame: GameView | null | undefined,
): SeatPhaseStopsByPlayer {
  if (!prevGame || !nextGame) return current
  const prevActiveId = resolveActivePlayerId(prevGame)
  const nextActiveId = resolveActivePlayerId(nextGame)
  if (!prevActiveId || !nextActiveId) return current

  const prevTurn = prevGame.turn ?? 0
  const nextTurn = nextGame.turn ?? 0
  if (nextTurn < prevTurn) return current

  const prevRank = prevGame.step ? STEP_RANK[prevGame.step] : undefined
  const nextRank = nextGame.step ? STEP_RANK[nextGame.step] : undefined
  const nextSeatStep = seatStepKeyForWireStep(nextGame.step)

  let updated: SeatPhaseStopsByPlayer | null = null
  const setRow = (pid: string, row: SeatStopMap) => {
    if (!updated) updated = { ...current }
    updated[pid] = row
  }

  const sameTurn = prevActiveId === nextActiveId && prevTurn === nextTurn
  if (sameTurn) {
    if (prevRank === undefined || nextRank === undefined || nextRank <= prevRank) return current
    const prevRow = current[prevActiveId]
    if (!prevRow) return current
    const nextRow = clearOnceSteps(prevRow, (key) => {
      if (key === nextSeatStep) return false
      const { max } = STEP_WIRE_RANK_RANGE[key]
      return max >= prevRank && max < nextRank
    })
    if (nextRow !== prevRow) setRow(prevActiveId, nextRow)
    return updated ?? current
  }

  // Turn advanced (next player or extra turn): clear steps completed at/after the previous step on the ending turn.
  if (prevRank !== undefined && current[prevActiveId]) {
    const endedRow = clearOnceSteps(current[prevActiveId], (key) => {
      if (prevActiveId === nextActiveId && key === nextSeatStep) return false
      return STEP_WIRE_RANK_RANGE[key].max >= prevRank
    })
    if (endedRow !== current[prevActiveId]) setRow(prevActiveId, endedRow)
  }

  // If the new turn opened past earlier steps (e.g. direct jump past UP/DR), clear those already-passed steps on the new active player.
  if (nextRank !== undefined && current[nextActiveId]) {
    const baseRow = (updated ?? current)[nextActiveId]
    const startedRow = clearOnceSteps(baseRow, (key) => {
      if (key === nextSeatStep) return false
      return STEP_WIRE_RANK_RANGE[key].max < nextRank
    })
    if (startedRow !== baseRow) setRow(nextActiveId, startedRow)
  }

  return updated ?? current
}

function isPlayerOut(player: PlayerView | undefined | null): boolean {
  return !!player && player.hasLeft === true
}

/** XMage lists players in map/added order while turns advance in reverse (CircularList.add inserts at head). */
function clockwiseTurnOrder(players: readonly PlayerView[]): PlayerView[] {
  return [...players].reverse()
}

function nextAlivePlayerInOrder(
  players: readonly PlayerView[],
  activeId: string | null,
): PlayerView | undefined {
  const alive = clockwiseTurnOrder(players).filter((p) => !isPlayerOut(p))
  if (alive.length === 0) return undefined
  if (!activeId) return alive[0]
  const idx = alive.findIndex((p) => p.playerId === activeId)
  if (idx < 0) return alive[0]
  return alive[(idx + 1) % alive.length]
}

function nextAliveOpponentInOrder(
  players: readonly PlayerView[],
  activeId: string | null,
): PlayerView | undefined {
  const alive = clockwiseTurnOrder(players).filter((p) => !isPlayerOut(p))
  if (alive.length === 0) return undefined
  const idx = activeId ? alive.findIndex((p) => p.playerId === activeId) : -1
  const start = idx >= 0 ? idx + 1 : 0
  for (let offset = 0; offset < alive.length; offset++) {
    const candidate = alive[(start + offset) % alive.length]
    if (!candidate.controlled) return candidate
  }
  return undefined
}

export function seatMapToServerTurnStops(
  map: SeatStopMap | undefined,
  fallback: Record<string, boolean>,
): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const p of PHASES) {
    const def = SEAT_STEPS.find((s) => s.serverStopKey === p.key)
    out[p.key] = def && map ? isSeatStopArmed(map[def.key]) : Boolean(fallback?.[p.key])
  }
  return out
}

/**
 * Translates per-seat stop maps into XMage's global `UserSkipPrioritySteps` (`yourTurn` / `opponentTurn`)
 * for the current active player, and once the current turn passes Draw, pre-arms the next alive
 * player's `upkeep` and `draw` flags so Upkeep stops never race across turn boundaries.
 */
export function computeDynamicPhaseStops(
  game: GameView | null | undefined,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops,
): PhaseStops {
  if (!game?.players?.length || Object.keys(seatStops).length === 0) return clonePhaseStops(fallbackPhaseStops)

  const activeId = resolveActivePlayerId(game)
  const activePlayer = activeId ? game.players.find((p) => p.playerId === activeId) : undefined
  const myPlayer = game.players.find((p) => p.controlled)

  const myMap = myPlayer ? seatStops[myPlayer.playerId] : undefined
  const yourTurn = myMap
    ? seatMapToServerTurnStops(myMap, fallbackPhaseStops.yourTurn)
    : activePlayer?.controlled && seatStops[activePlayer.playerId]
      ? seatMapToServerTurnStops(seatStops[activePlayer.playerId], fallbackPhaseStops.yourTurn)
      : { ...fallbackPhaseStops.yourTurn }

  const activeOpp = activePlayer && !activePlayer.controlled && !isPlayerOut(activePlayer)
    ? activePlayer
    : nextAliveOpponentInOrder(game.players, activeId)
  const oppMap = activeOpp ? seatStops[activeOpp.playerId] : undefined
  const opponentTurn = oppMap
    ? seatMapToServerTurnStops(oppMap, fallbackPhaseStops.opponentTurn)
    : { ...fallbackPhaseStops.opponentTurn }

  const stepRank = game.step ? STEP_RANK[game.step] : undefined
  const passedDraw = stepRank !== undefined && stepRank > STEP_RANK.DRAW
  if (passedDraw) {
    const nextPlayer = nextAlivePlayerInOrder(game.players, activeId)
    const nextMap = nextPlayer ? seatStops[nextPlayer.playerId] : undefined
    if (nextPlayer && nextMap) {
      const targetRow = nextPlayer.controlled ? yourTurn : opponentTurn
      targetRow.upkeep = isSeatStopArmed(nextMap.upkeep)
      targetRow.draw = isSeatStopArmed(nextMap.draw)
    }
  }

  return { yourTurn, opponentTurn }
}

export function samePhaseStops(a: PhaseStops, b: PhaseStops): boolean {
  for (const p of PHASES) {
    if (Boolean(a.yourTurn?.[p.key]) !== Boolean(b.yourTurn?.[p.key])) return false
    if (Boolean(a.opponentTurn?.[p.key]) !== Boolean(b.opponentTurn?.[p.key])) return false
  }
  return true
}
