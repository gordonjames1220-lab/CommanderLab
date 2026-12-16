import * as cmds from '../../net/commands'
import type { GameEndInfo, GameView, TableView } from '../../net/types'
import { parseFeedback } from '../../game/feedback'
import { manaPaymentActions } from '../../game/manaPayment'
import { serverAutoAnswerActions } from '../../game/autoAnswers'
import { pushServerPreferences } from '../serverPreferences'
import { getState, setState, addLog } from '../state'
import { sniffDungeonEntry, sniffSpeedLevel, sniffRoomDoor, enterTableChat, exitTableChat, exitTournamentChat, armRollbackPending, disarmRollbackPending, sniffElimination, sniffOutReason } from '../actions'
import { ingestRollbackServerMessage } from '../rollbackVote'
import { t as tStatic } from '../../i18n'
import { saveActiveGame, clearActiveGame, loadActiveGame } from '../persistence'
import {
  consolidatePlayables, combatFromSelect,
  isCombatStep, combatChosenFrom, emptyCombat, everyoneElseLeft,
} from '../gameUtils'
import { soundManager } from '../../audio/soundManager'
import { notifyFeedbackOpened } from '../../audio/promptSound'
import { gameLogStore, toSavedEntries } from '../../system/gameLogs'
import { matchHistoryStore } from '../../system/matchHistory'
import { clearFlights } from '../../board/flightManager'
import type { Snapshot, EmbeddedGame } from './context'
import { waitingForName } from '../../game/waitingState'
import { sniffShuffle } from '../../board/shuffleFx'
import {
  advanceSeatPhaseStops,
  computeDynamicPhaseStops,
  ensureSeatPhaseStops,
  initSeatPhaseStops,
  resolveActivePlayerId,
  resolveActiveSkipOnUpdate,
  samePhaseStops,
} from '../../game/seatPhaseStops'
import { CANCEL_SKIP_ACTION, activeSkipOf } from '../../game/skips'
import { passUntilAffectedStopReason } from '../../game/passUntilAffected'
import { isRollbackVoting } from '../rollbackVote'
import { cancelPassUntilAffected } from '../actions'

interface GameMeta {
  gameId: string
  deckName: string | null
  commander: string | null
  format: string | null
}

let gameMeta: GameMeta | null = null
let lastSeenGame: GameView | null = null

function rememberGameStart(gameId: string, game: GameView): void {
  const me = game.players?.find((p) => p.controlled)
  if (!me) return
  const tables = getState().lobby?.tables ?? []
  const table = tables.find((t) => t.games?.includes(gameId)) ?? tables.find((t) => t.seats?.some((seat) => seat.playerName === me.name))
  const deck = getState().myDeck
  const commander = deck?.commanders?.[0]?.cardName ?? null
  gameMeta = { gameId, deckName: deck?.name ?? null, commander, format: table?.deckType || null }
}

function recordMatch(winnerName: string | undefined, gameId: string | null): void {
  try {
    const game = getState().game ?? lastSeenGame
    const me = game?.players?.find((p) => p.controlled)
    if (!game || !me || !winnerName) return
    const meta = gameMeta && (!gameId || gameMeta.gameId === gameId) ? gameMeta : null
    void matchHistoryStore
      .add({
        endedAt: Date.now(),
        gameId: gameId ?? meta?.gameId ?? null,
        deckName: meta?.deckName ?? null,
        commander: meta?.commander ?? null,
        format: meta?.format ?? null,
        opponents: (game.players ?? []).filter((p) => !p.controlled).map((p) => p.name),
        result: winnerName === me.name ? 'win' : 'loss',
        turns: game.turn ?? null,
        life: me.life ?? null,
      })
      .catch(() => {})
  } catch {}
}

export function handleJoinedTable(data: unknown, s: Snapshot): void {
  const d = data as { roomId?: string; tableId?: string; currentTableId?: string; parentTableId?: string; tableName?: string; flag?: boolean } | null
  const tableId = d?.currentTableId ?? d?.tableId ?? null
  const name = d?.tableName ?? tableId ?? ''
  addLog('mesa', `${tStatic('lobby','join_human_btn')} "${name}"`)
  if (tableId && (s.phase === 'lobby' || s.phase === 'staging')) {
    setState({ phase: 'staging', stagingTableId: tableId, stagingIsTournament: d?.flag === true, error: null })
    void enterTableChat(tableId)
  }
}

function savedRoleOf(gameId: string): 'player' | 'watcher' {
  const saved = loadActiveGame()
  return saved?.gameId === gameId && saved.role === 'watcher' ? 'watcher' : 'player'
}

export function handleStartGame(data: unknown, s: Snapshot): void {
  soundManager.play('game_start', 'ui')
  const d = data as { gameId?: string; tableName?: string } | null
  const isNewGame = !!d?.gameId && d.gameId !== s.gameId
  if (d?.gameId) saveActiveGame(d.gameId)
  exitTableChat()
  // Nueva partida: el feed no debe arrastrar los eventos de la anterior (el log
  // global es compartido; solo se limpia el canal de partida). En el reenganche
  // a la MISMA partida (rejoin tras caída/recarga) se conserva el feed.
  if (!d?.gameId || d.gameId !== s.gameId) {
    setState({ log: getState().log.filter((e) => (e.channel ?? 'system') !== 'game') })
  }
  const switchingGame = (d?.gameId ?? null) !== s.gameId
  setState({ phase: 'game', watchingTable: null, stagingTableId: null, stagingIsTournament: false, gameId: d?.gameId ?? null, gameChatId: null, gameEnd: null, sideboardScreen: null, pendingSideboardScreen: null, rollbackPendingFor: null, rollbackPendingAt: null, rollbackVote: null, elimination: null, ...(switchingGame ? { feedback: null, playableIds: [], playableWindow: null, combat: null, seatPhaseStops: {}, passUntilAffected: false, localPriorityHeldByAction: false } : null) })
  addLog('partida', `${tStatic('lobby','start_match_btn')}${d?.tableName ? ` (${d.tableName})` : ''}`)
  if (isNewGame) {
    pushServerPreferences()
    void cmds.joinGame(d!.gameId!)
    void cmds.getGameChatId(d!.gameId!).then((cid) => {
      setState({ gameChatId: cid ?? null })
      if (cid) void cmds.joinChat(cid)
    })
  }
}

export function handleGameUpdate(method: string, objectId: string | null, data: unknown, embeddedGame: EmbeddedGame | null, s: Snapshot): void {
  if (method === 'GAME_INIT') clearFlights()
  if (objectId) saveActiveGame(objectId, undefined, savedRoleOf(objectId))
  const informMessage = method === 'GAME_UPDATE_AND_INFORM' ? (data as { message?: string } | null)?.message : undefined
  if (informMessage) {
    const waitingFor = waitingForName(String(informMessage))
    if (waitingFor) {
      setState({ waitingFor })
    } else {
      addLog('partida', informMessage, objectId ?? undefined)
    }
    sniffDungeonEntry(informMessage, objectId ?? s.gameId)
    sniffSpeedLevel(informMessage, objectId ?? s.gameId)
    sniffRoomDoor(informMessage, objectId ?? s.gameId)
    sniffElimination(informMessage, objectId ?? s.gameId)
    sniffOutReason(informMessage, objectId ?? s.gameId)
    sniffRollbackAnnounce(informMessage, objectId ?? s.gameId)
    sniffShuffle(informMessage, objectId ?? s.gameId)
  }
  if (embeddedGame) {
    if (embeddedGame.players?.some((p) => p.controlled)) lastSeenGame = embeddedGame
    const fresh = getState()
    const viewApplied = fresh.game !== s.game
    const { ids, window: playableWindow } = consolidatePlayables(
      embeddedGame, method, fresh.feedback, fresh.playableIds, fresh.playableWindow,
    )
    const patch: Partial<typeof s> = { playableIds: ids, playableWindow }
    const hasControlled = (embeddedGame.players ?? []).some((p) => p.controlled)
    if (method === 'GAME_INIT') {
      if (objectId) rememberGameStart(objectId, embeddedGame)
      patch.gameEnd = null
      patch.elimination = null
      patch.feedback = null
      patch.waitingFor = null
      patch.passUntilAffected = false
      patch.localPriorityHeldByAction = false
      const seatStops = initSeatPhaseStops(embeddedGame.players, fresh.settings.phaseStops)
      patch.seatPhaseStops = seatStops
      if (objectId && !fresh.gameChatId) {
        void cmds.getGameChatId(objectId).then((cid) => {
          setState({ gameChatId: cid ?? null })
          if (cid) void cmds.joinChat(cid)
        })
      }
      if (objectId && hasControlled) {
        for (const action of manaPaymentActions(fresh.settings.manaPayment)) {
          void cmds.sendManaPaymentMode(action, objectId)
        }
        // respuestas Sí/No recordadas: las aplica el HumanPlayer de XMage
        for (const { action, data } of serverAutoAnswerActions(fresh.settings.autoAnswers ?? [])) {
          void cmds.sendPlayerAction(action, objectId, data)
        }
        pushServerPreferences(fresh.settings, embeddedGame, seatStops)
      }
    } else if (viewApplied) {
      const baseSeatStops = !fresh.settings.smartStops
        ? ensureSeatPhaseStops(fresh.seatPhaseStops, embeddedGame.players, fresh.settings.phaseStops)
        : fresh.seatPhaseStops
      const nextSeatStops = Object.keys(baseSeatStops).length > 0
        ? advanceSeatPhaseStops(baseSeatStops, s.game, embeddedGame)
        : baseSeatStops
      if (nextSeatStops !== fresh.seatPhaseStops) {
        patch.seatPhaseStops = nextSeatStops
      }
      if (objectId && hasControlled && !fresh.settings.smartStops) {
        const activeChanged = resolveActivePlayerId(s.game) !== resolveActivePlayerId(embeddedGame)
        const prevStops = computeDynamicPhaseStops(s.game, fresh.seatPhaseStops, fresh.settings.phaseStops)
        const nextStops = computeDynamicPhaseStops(embeddedGame, nextSeatStops, fresh.settings.phaseStops)
        if (!s.game || activeChanged || !samePhaseStops(prevStops, nextStops)) {
          pushServerPreferences(fresh.settings, embeddedGame, nextSeatStops)
        }
      }
      if (objectId && hasControlled) {
        const me = embeddedGame.players?.find((p) => p.controlled)
        if (!me?.hasPriority && fresh.localPriorityHeldByAction) {
          patch.localPriorityHeldByAction = false
        }
        const activeSkip = activeSkipOf(me)
        if (activeSkip) {
          const combatPreview = method === 'GAME_SELECT' ? combatFromSelect(data, embeddedGame) : null
          const mustCancelForAffected = fresh.passUntilAffected && passUntilAffectedStopReason({
            game: embeddedGame,
            feedback: fresh.feedback,
            userRequest: fresh.userRequest,
            combat: combatPreview,
            rollbackVoting: isRollbackVoting(fresh.rollbackVote, objectId ?? fresh.gameId),
            seatPhaseStops: nextSeatStops,
            localPriorityHeldByAction: false,
          }) !== null
          if (mustCancelForAffected) {
            void Promise.resolve(cmds.sendPlayerAction(CANCEL_SKIP_ACTION, objectId)).catch(() => {})
          } else {
            const stepOrTurnChanged = !s.game
              || s.game.step !== embeddedGame.step
              || resolveActivePlayerId(s.game) !== resolveActivePlayerId(embeddedGame)
            if (stepOrTurnChanged) {
              const replacement = resolveActiveSkipOnUpdate(
                embeddedGame,
                nextSeatStops,
                fresh.settings.phaseStops,
                activeSkip.key,
              )
              if (replacement && replacement !== activeSkip.action) {
                void Promise.resolve(cmds.sendPlayerAction(replacement, objectId)).catch(() => {})
              }
            }
          }
        }
      }
    }
    if (method === 'GAME_SELECT') {
      patch.priorityRequest = fresh.game
      const selectFeedback = parseFeedback(method, objectId ?? s.gameId, data)
      if (selectFeedback) notifyFeedbackOpened(selectFeedback)
      patch.feedback = selectFeedback ?? null
      if (selectFeedback && fresh.passUntilAffected) {
        cancelPassUntilAffected(objectId ?? fresh.gameId)
      }
    } else if ((method === 'GAME_UPDATE' || method === 'GAME_UPDATE_AND_INFORM') && fresh.feedback?.method === 'GAME_PLAY_MANA') {
      if (Object.keys(embeddedGame.stack ?? {}).length > 0) {
        patch.feedback = null
      }
    }
    const combat = method === 'GAME_SELECT' ? combatFromSelect(data, embeddedGame) : null
    patch.combat = combat
    if (!combat && embeddedGame && isCombatStep(embeddedGame)) {
      const mode: 'attack' | 'block' = embeddedGame.step === 'DECLARE_BLOCKERS' ? 'block' : 'attack'
      patch.combat = { ...(s.combat ?? emptyCombat()), mode, chosen: combatChosenFrom(embeddedGame, mode) }
    }
    setState(patch)
  }
}

/**
 * The table a WATCHGAME callback names, looked up in the lobby list. `currentTableId` is the
 * table being watched; `parentTableId` covers a tournament sub-table, whose own id the lobby
 * list does not carry.
 */
function watchedTableFrom(data: unknown): TableView | null {
  const d = data as { currentTableId?: string; parentTableId?: string } | null
  const tables = getState().lobby?.tables ?? []
  for (const id of [d?.currentTableId, d?.parentTableId]) {
    if (!id) continue
    const found = tables.find((tb) => tb.tableId === id)
    if (found) return found
  }
  return null
}

export function handleWatchGame(objectId: string | null, data?: unknown): void {
  const s = getState()
  const prevGameId = s.gameId
  if (objectId) {
    saveActiveGame(objectId, undefined, 'watcher')
    // Watching again the game we already watch is refused by the server
    // (`GameController.watch` → false) and reaches the player as a bare
    // «Command failed» over a waiting room that never opens. WATCHGAME can arrive
    // twice for one watch: `watchUntilSpectating` retries the watchTable, and the
    // proxy replays a callback that lagged behind an update flood.
    const alreadyWatching = objectId === prevGameId
      && (s.phase === 'game' || s.phase === 'spectating_pending')
    if (!alreadyWatching) void cmds.watchGame(objectId)
    // Follow de Bo3/torneo: la vista en pantalla es de la partida ANTERIOR. Si se
    // conserva, el guard anti-stale (`isOlderThanCurrentGame` compara turno/paso
    // con el `gameId` ya actualizado) descarta el GAME_INIT de la nueva partida y
    // el espectador se queda en el staging «Preparando inicio…» para siempre.
    const switchingGame = objectId !== prevGameId
    setState({
      phase: 'spectating_pending',
      gameId: objectId,
      // The waiting room this phase shows IS the table: without it the screen has no
      // seats, no format and no name, and used to draw an invented duel (LBY-33).
      // GAME_INIT/START_GAME clear it when the board takes over.
      watchingTable: watchedTableFrom(data) ?? s.watchingTable,
      // El id de torneo resuelto (SHOW_TOURNAMENT) ya no hace falta: evita que al
      // volver del juego espectado el lobby reabra el cuadro solo.
      spectateTournament: null,
      elimination: null,
      ...(switchingGame ? { game: null, gameEnd: null, gameChatId: null } : null),
    })
    if (switchingGame || !s.gameChatId) {
      void cmds.getGameChatId(objectId).then((cid) => {
        setState({ gameChatId: cid ?? null })
        if (cid) void cmds.joinChat(cid)
      })
    }
  }
  // Nuevo espectado: el feed no debe arrastrar los eventos de la partida anterior
  // (mismo motivo que en handleStartGame: el log global es compartido). Al
  // re-enganchar la MISMA partida (p. ej. auto-rejoin del gateway) se conserva.
  if (!objectId || objectId !== prevGameId) {
    setState({ log: getState().log.filter((e) => (e.channel ?? 'system') !== 'game') })
  }
  addLog('partida', `Espectador: mirando la partida ${objectId?.slice(0, 8) ?? ''}…`)
}

export function handleGameInform(data: unknown, objectId: string | null): void {
  const d = data as { message?: string } | string | null
  const msg = typeof d === 'string' ? d : d?.message
  if (msg) {
    sniffDungeonEntry(msg, objectId ?? getState().gameId)
    sniffSpeedLevel(msg, objectId ?? getState().gameId)
    sniffRoomDoor(msg, objectId ?? getState().gameId)
    sniffElimination(msg, objectId ?? getState().gameId)
    sniffOutReason(msg, objectId ?? getState().gameId)
    sniffRollbackAnnounce(msg, objectId ?? getState().gameId)
    addLog('partida', msg, objectId ?? undefined)
  }
}

/** Anuncio del servidor al ejecutar un rollback (GameImpl.rollbackTurnsExecution):
 * "Player request: Rolling back to start of turn N". Ojo: a los jugadores solo
 * les llega por el chat de la partida (GameController reenvía el evento INFO a
 * chatManager.broadcast, no como callback), así que es señal secundaria: la
 * principal es armar el flag con la acción propia (ver armRollbackPending). */
const ROLLBACK_ANNOUNCE_RE = /rolling back to start of turn/i

/** Negativas del servidor a un rollback pedido/aceptado: desarman el flag para
 * no dejarlo colgado (el ok del proxy solo confirma el envío). */
const ROLLBACK_DENY_RE = /rollback request denied|not possible to rollback|only request a rollback|not available for rollback/i

export function sniffRollbackAnnounce(message: string, gameId: string | null | undefined): void {
  if (!gameId) return
  if (ROLLBACK_ANNOUNCE_RE.test(message)) {
    armRollbackPending(gameId)
  } else if (ROLLBACK_DENY_RE.test(message)) {
    const s = getState()
    if (s.rollbackPendingFor === gameId) disarmRollbackPending()
  }
  ingestRollbackServerMessage(message, gameId)
}

export function handleGameOver(data: unknown, objectId: string | null): void {
  // Como en END_GAME_INFO: el fin de la partida abandonada no toca la nueva.
  if (objectId && objectId !== getState().gameId) return
  const d = data as { gameId?: string; winnerName?: string; message?: string } | string | null
  const msg = typeof d === 'string' ? d : (d?.message ?? 'Fin de la partida')
  clearActiveGame()
  addLog('partida', msg, objectId ?? undefined)
  autosaveGameLog(objectId ?? getState().gameId, msg)

  const fresh = getState()
  const me = fresh.game?.players?.find((p) => p.controlled)
  const won = (typeof d === 'object' && !!d?.winnerName && d.winnerName === me?.name) || false
  recordMatch(typeof d === 'object' ? d?.winnerName : undefined, objectId ?? gameIdOf(d))
  soundManager.play(won ? 'victory' : 'defeat', 'game')
  setState({ feedback: null, playableIds: [], playableWindow: null, combat: null, passUntilAffected: false, localPriorityHeldByAction: false })
  if (!me || !fresh.gameEnd) {
    const syntheticEnd: GameEndInfo = {
      gameInfo: msg,
      matchInfo: msg,
      won: false,
      matchView: {
        endTime: new Date().toISOString(),
        result: msg,
      },
    }
    setState({ gameEnd: syntheticEnd })
  }
}

function gameIdOf(d: { gameId?: string } | string | null): string | null {
  return typeof d === 'object' && d?.gameId ? d.gameId : null
}

export function handleEndGameInfo(data: unknown, objectId?: string | null): void {
  // Salida temprana a otra mesa (Commander): el fin de la partida abandonada
  // llega tarde y no debe tumbar la partida nueva en curso.
  if (objectId && objectId !== getState().gameId) return
  const end = (data ?? {}) as GameEndInfo
  const matchOver = end.matchView?.endTime != null || /won the match/i.test(end.matchInfo ?? '')
    || everyoneElseLeft(end.players)
  addLog('partida', matchOver ? (end.matchInfo ?? 'Fin del match') : (end.matchInfo ?? 'Fin de la partida'))
  if (matchOver) {
    const fresh = getState()
    if (fresh.gameChatId) {
      void Promise.resolve(cmds.leaveChat(fresh.gameChatId)).catch(() => {})
    }
    exitTableChat()
    exitTournamentChat()
    autosaveGameLog(fresh.gameId, end.matchInfo ?? end.gameInfo ?? 'Fin del match')
    clearActiveGame()
    setState({
      game: null,
      gameId: null,
      gameChatId: null,
      watchingTable: null,
      stagingTableId: null,
      stagingIsTournament: false,
      playableIds: [],
      playableWindow: null,
      combat: null,
      feedback: null,
      turnRecap: null,
      enteredThisTurn: {},
      phase: 'lobby',
      gameEnd: end,
      rollbackPendingFor: null,
      rollbackPendingAt: null,
      rollbackVote: null,
      resumingGameId: null,
      elimination: null,
    })
  } else {
    setState({ gameEnd: end, rollbackVote: null, feedback: null, playableIds: [], playableWindow: null, combat: null })
  }
}

export function handleGameError(data: unknown, objectId: string | null): void {
  const d = data as { message?: string } | string | null
  const text = typeof d === 'string' ? d : (d?.message ?? JSON.stringify(d))
  if (text) {
    const fresh = getState()
    if (!fresh.game && (!objectId || objectId === fresh.gameId || objectId === fresh.resumingGameId)) {
      clearActiveGame()
      setState({ error: text, resumingGameId: null })
    } else {
      setState({ error: text })
    }
    addLog('error', text, objectId ?? undefined)
  }
}

export function handleRedrawGui(): void {
  addLog('partida', 'Redibujar GUI')
}

function autosaveGameLog(gameId: string | null, title: string): void {
  try {
    const s = getState()
    if (!s.settings.gameLogAutoSave) return
    const entries = toSavedEntries(
      s.log.filter((e) => !gameId || !e.gameId || e.gameId === gameId),
    )
    if (entries.length === 0) return
    void gameLogStore.save({ gameId, title, entries }).catch(() => {})
  } catch {}
}
