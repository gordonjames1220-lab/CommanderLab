import type { PhaseStops } from '../net/commands'
import type { GameView, PlayerView } from '../net/types'
import type { TranslationSchema } from '../i18n/types'
import { STEP_RANK } from '../state/gameUtils'
import { DEFAULT_PHASE_STOPS, PHASES, clonePhaseStops } from './phaseStops'
import { CANCEL_SKIP_ACTION, SKIPS, type SkipDef } from './skips'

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

export interface NextSeatStopHit {
  playerId: string
  playerName: string
  controlled: boolean
  stepKey: SeatStepKey
  short: string
  nameKey: keyof TranslationSchema['game']
  state: Exclude<SeatStopState, 'off'>
  turnsAhead: number
}

export interface SkipResolution {
  actionToSend: string | 'PASS_ONE'
  interceptedBy: NextSeatStopHit | null
  nativeTarget: { playerName: string; stepShort: string } | null
}

function seatMapForPlayer(
  player: PlayerView,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops,
): SeatStopMap {
  return seatStops[player.playerId] ?? defaultSeatStopMap(player.controlled === true, fallbackPhaseStops)
}

/**
 * True when a stop is either a one-shot `'once'` mark or a persistent `'locked'` stop
 * added beyond `fallbackPhaseStops` (`DEFAULT_PHASE_STOPS`). Used so mass-pass actions
 * (`F4`/`F5`/`F7`/`F9`/`F11`) honor explicit per-seat overrides while still skipping routine defaults.
 */
export function isCustomSeatStopOverride(
  player: Pick<PlayerView, 'controlled'>,
  stepKey: SeatStepKey,
  state: SeatStopState | undefined,
  fallbackPhaseStops: PhaseStops = DEFAULT_PHASE_STOPS,
): boolean {
  if (state === 'once') return true
  if (state === 'locked') {
    const defMap = defaultSeatStopMap(player.controlled === true, fallbackPhaseStops)
    return defMap[stepKey] !== 'locked'
  }
  return false
}

/**
 * Walks clockwise in true XMage turn order starting strictly after `(activePlayerId, step)`
 * and returns the next armed (`'once'` or `'locked'`) per-seat stop, skipping eliminated seats.
 */
export function findNextArmedSeatStop(
  game: GameView | null | undefined,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops = DEFAULT_PHASE_STOPS,
  predicate?: (hit: NextSeatStopHit) => boolean,
): NextSeatStopHit | null {
  if (!game?.players?.length) return null
  const alive = clockwiseTurnOrder(game.players).filter((p) => !isPlayerOut(p))
  if (alive.length === 0) return null

  const activeId = resolveActivePlayerId(game)
  const rawIdx = activeId ? alive.findIndex((p) => p.playerId === activeId) : 0
  const activeIdx = rawIdx >= 0 ? rawIdx : 0
  const currentRank = game.step ? STEP_RANK[game.step] : undefined

  for (let turnsAhead = 0; turnsAhead <= alive.length; turnsAhead++) {
    const player = alive[(activeIdx + turnsAhead) % alive.length]
    const map = seatMapForPlayer(player, seatStops, fallbackPhaseStops)
    for (const def of SEAT_STEPS) {
      const rankMax = STEP_WIRE_RANK_RANGE[def.key].max
      if (turnsAhead === 0 && currentRank !== undefined && rankMax <= currentRank) continue
      if (turnsAhead === alive.length && currentRank !== undefined && rankMax > currentRank) continue
      const state = map[def.key]
      if (!isSeatStopArmed(state)) continue
      const hit: NextSeatStopHit = {
        playerId: player.playerId,
        playerName: player.name,
        controlled: player.controlled === true,
        stepKey: def.key,
        short: def.short,
        nameKey: def.nameKey,
        state: state as Exclude<SeatStopState, 'off'>,
        turnsAhead,
      }
      if (!predicate || predicate(hit)) return hit
    }
  }
  return null
}

interface SkipBoundary {
  turnsAhead: number
  rank: number
  playerName: string
  stepShort: string
}

function skipBoundaryForKey(
  skipKey: SkipDef['key'],
  game: GameView,
): SkipBoundary | null {
  const alive = clockwiseTurnOrder(game.players ?? []).filter((p) => !isPlayerOut(p))
  if (alive.length === 0) return null
  const activeId = resolveActivePlayerId(game)
  const rawIdx = activeId ? alive.findIndex((p) => p.playerId === activeId) : 0
  const activeIdx = rawIdx >= 0 ? rawIdx : 0
  const currentRank = game.step ? STEP_RANK[game.step] : 0

  if (skipKey === 'stack') {
    return {
      turnsAhead: 0,
      rank: currentRank,
      playerName: alive[activeIdx].name,
      stepShort: seatStepKeyForWireStep(game.step)
        ? (SEAT_STEPS.find((s) => s.key === seatStepKeyForWireStep(game.step))?.short ?? '')
        : '',
    }
  }

  if (skipKey === 'endStep') {
    const turnsAhead = currentRank < STEP_RANK.END_TURN ? 0 : 1
    const target = alive[(activeIdx + turnsAhead) % alive.length]
    return { turnsAhead, rank: STEP_RANK.END_TURN, playerName: target.name, stepShort: 'ET' }
  }

  if (skipKey === 'nextMain') {
    if (currentRank < STEP_RANK.PRECOMBAT_MAIN) {
      return { turnsAhead: 0, rank: STEP_RANK.PRECOMBAT_MAIN, playerName: alive[activeIdx].name, stepShort: 'M1' }
    }
    if (currentRank < STEP_RANK.POSTCOMBAT_MAIN) {
      return { turnsAhead: 0, rank: STEP_RANK.POSTCOMBAT_MAIN, playerName: alive[activeIdx].name, stepShort: 'M2' }
    }
    const next = alive[(activeIdx + 1) % alive.length]
    return { turnsAhead: 1, rank: STEP_RANK.PRECOMBAT_MAIN, playerName: next.name, stepShort: 'M1' }
  }

  if (skipKey === 'turn') {
    const next = alive[(activeIdx + 1) % alive.length]
    return { turnsAhead: 1, rank: STEP_RANK.UPKEEP, playerName: next.name, stepShort: 'UP' }
  }

  let myOffset = -1
  for (let o = 1; o <= alive.length; o++) {
    if (alive[(activeIdx + o) % alive.length].controlled) {
      myOffset = o
      break
    }
  }
  if (myOffset < 0) return null

  if (skipKey === 'myTurn') {
    const me = alive[(activeIdx + myOffset) % alive.length]
    return { turnsAhead: myOffset, rank: STEP_RANK.UPKEEP, playerName: me.name, stepShort: 'UP' }
  }

  // beforeMine (F11): End Step of the seat immediately preceding my next turn
  if (myOffset === 1 && currentRank < STEP_RANK.END_TURN) {
    return { turnsAhead: 0, rank: STEP_RANK.END_TURN, playerName: alive[activeIdx].name, stepShort: 'ET' }
  }
  const beforeOffset = myOffset > 1 ? myOffset - 1 : alive.length
  const beforePlayer = alive[(activeIdx + beforeOffset) % alive.length]
  return { turnsAhead: beforeOffset, rank: STEP_RANK.END_TURN, playerName: beforePlayer.name, stepShort: 'ET' }
}

/**
 * Resolves a requested server mass-pass action against per-seat stops so explicit `'once'`
 * or custom `'locked'` stops strictly earlier than the skip destination are honored instead
 * of being bypassed synchronously on the server.
 */
export function resolveSkipForSeatStops(
  action: string,
  game: GameView | null | undefined,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops = DEFAULT_PHASE_STOPS,
): SkipResolution {
  if (!game?.players?.length || action === CANCEL_SKIP_ACTION) {
    return { actionToSend: action, interceptedBy: null, nativeTarget: null }
  }
  const skip = SKIPS.find((s) => s.action === action)
  if (!skip) return { actionToSend: action, interceptedBy: null, nativeTarget: null }

  const boundary = skipBoundaryForKey(skip.key, game)
  if (!boundary) return { actionToSend: action, interceptedBy: null, nativeTarget: null }
  const nativeTarget = { playerName: boundary.playerName, stepShort: boundary.stepShort }

  if (skip.key === 'stack') {
    return { actionToSend: action, interceptedBy: null, nativeTarget }
  }

  const currentRank = game.step ? (STEP_RANK[game.step] ?? 0) : 0
  const override = findNextArmedSeatStop(game, seatStops, fallbackPhaseStops, (hit) => {
    const isOverride = isCustomSeatStopOverride(
      { controlled: hit.controlled },
      hit.stepKey,
      hit.state,
      fallbackPhaseStops,
    )
    if (!isOverride) return false
    const hitRank = STEP_WIRE_RANK_RANGE[hit.stepKey].max
    return hit.turnsAhead < boundary.turnsAhead
      || (hit.turnsAhead === boundary.turnsAhead && hitRank < boundary.rank)
  })

  if (!override) {
    return { actionToSend: action, interceptedBy: null, nativeTarget }
  }

  if (override.turnsAhead === 0) {
    if (override.stepKey === 'endStep') {
      return { actionToSend: 'PASS_PRIORITY_UNTIL_TURN_END_STEP', interceptedBy: override, nativeTarget }
    }
    if (override.stepKey === 'main2' && currentRank < STEP_RANK.POSTCOMBAT_MAIN) {
      return { actionToSend: 'PASS_PRIORITY_UNTIL_NEXT_MAIN_PHASE', interceptedBy: override, nativeTarget }
    }
    return { actionToSend: 'PASS_ONE', interceptedBy: override, nativeTarget }
  }

  // Override is on an upcoming player's turn: step into the next turn so XMage doesn't race past it.
  if (skip.key === 'nextMain' && override.turnsAhead === 1 && override.stepKey === 'main1') {
    return { actionToSend: action, interceptedBy: override, nativeTarget }
  }
  return { actionToSend: 'PASS_PRIORITY_UNTIL_NEXT_TURN', interceptedBy: override, nativeTarget }
}

/**
 * Determines whether an active server mass-pass should be cancelled or downgraded on `GAME_UPDATE`
 * so explicit per-seat override stops (`'once'` or custom `'locked'`) are honored.
 * Returns the replacement action (`CANCEL_SKIP_ACTION` or `'PASS_PRIORITY_UNTIL_NEXT_TURN'`), or `null`.
 */
export function resolveActiveSkipOnUpdate(
  game: GameView | null | undefined,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops = DEFAULT_PHASE_STOPS,
  activeSkipKey?: SkipDef['key'] | null,
): string | null {
  if (!game?.players?.length || !activeSkipKey) return null
  const activeId = resolveActivePlayerId(game)
  const activePlayer = activeId ? game.players.find((p) => p.playerId === activeId) : undefined
  const seatStep = seatStepKeyForWireStep(game.step)
  if (activePlayer && seatStep) {
    const map = seatMapForPlayer(activePlayer, seatStops, fallbackPhaseStops)
    if (isCustomSeatStopOverride(activePlayer, seatStep, map[seatStep], fallbackPhaseStops)) {
      return CANCEL_SKIP_ACTION
    }
  }

  const stepRank = game.step ? STEP_RANK[game.step] : undefined
  if (stepRank !== undefined && stepRank > STEP_RANK.DRAW && activeSkipKey !== 'turn' && activeSkipKey !== 'endStep') {
    const nextPlayer = nextAlivePlayerInOrder(game.players, activeId)
    if (nextPlayer) {
      const nextMap = seatMapForPlayer(nextPlayer, seatStops, fallbackPhaseStops)
      if (
        isCustomSeatStopOverride(nextPlayer, 'upkeep', nextMap.upkeep, fallbackPhaseStops)
        || isCustomSeatStopOverride(nextPlayer, 'draw', nextMap.draw, fallbackPhaseStops)
      ) {
        return 'PASS_PRIORITY_UNTIL_NEXT_TURN'
      }
    }
  }
  return null
}

export interface PassTargetSummary {
  nextStop: NextSeatStopHit | null
  interceptedBy: NextSeatStopHit | null
  targetLabel: string | null
  tooltip: string
}

export function formatSeatStopLabel(hit: Pick<NextSeatStopHit, 'playerName' | 'short' | 'state'>): string {
  return `${hit.playerName} ${hit.short} (${hit.state})`
}

export function describePassTarget(
  game: GameView | null | undefined,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops = DEFAULT_PHASE_STOPS,
  activeSkip: SkipDef | null = null,
): PassTargetSummary {
  const nextStop = findNextArmedSeatStop(game, seatStops, fallbackPhaseStops)
  if (activeSkip) {
    const res = resolveSkipForSeatStops(activeSkip.action, game, seatStops, fallbackPhaseStops)
    if (res.interceptedBy) {
      const label = formatSeatStopLabel(res.interceptedBy)
      return {
        nextStop,
        interceptedBy: res.interceptedBy,
        targetLabel: `Stops at ${label}`,
        tooltip: `Active skip (${activeSkip.shortcut}) will stop at ${label}`,
      }
    }
    const native = res.nativeTarget
      ? `${res.nativeTarget.playerName}${res.nativeTarget.stepShort ? ` ${res.nativeTarget.stepShort}` : ''}`
      : null
    return {
      nextStop,
      interceptedBy: null,
      targetLabel: native ? `To ${native}` : null,
      tooltip: native ? `Active skip (${activeSkip.shortcut}) passing to ${native}` : `Active skip (${activeSkip.shortcut})`,
    }
  }

  if (!nextStop) {
    return {
      nextStop: null,
      interceptedBy: null,
      targetLabel: 'No stops armed',
      tooltip: 'Pass priority (Space) — no upcoming phase stops armed',
    }
  }
  const label = formatSeatStopLabel(nextStop)
  return {
    nextStop,
    interceptedBy: null,
    targetLabel: `Next: ${label}`,
    tooltip: `Pass priority (Space) — next stop: ${label}`,
  }
}

export function describeSkipTarget(
  skip: SkipDef,
  game: GameView | null | undefined,
  seatStops: SeatPhaseStopsByPlayer,
  fallbackPhaseStops: PhaseStops = DEFAULT_PHASE_STOPS,
): { resolution: SkipResolution; targetText: string | null; tooltip: string } {
  const resolution = resolveSkipForSeatStops(skip.action, game, seatStops, fallbackPhaseStops)
  if (resolution.interceptedBy) {
    const label = formatSeatStopLabel(resolution.interceptedBy)
    return {
      resolution,
      targetText: `Stops: ${label}`,
      tooltip: `${skip.shortcut} — stops early at armed stop ${label}`,
    }
  }
  if (skip.key === 'stack') {
    return {
      resolution,
      targetText: 'Stack empty',
      tooltip: `${skip.shortcut} — pass until current stack resolves`,
    }
  }
  const native = resolution.nativeTarget
    ? `${resolution.nativeTarget.playerName}${resolution.nativeTarget.stepShort ? ` ${resolution.nativeTarget.stepShort}` : ''}`
    : null
  return {
    resolution,
    targetText: native ? `To ${native}` : null,
    tooltip: native ? `${skip.shortcut} — pass until ${native}` : `${skip.shortcut}`,
  }
}
