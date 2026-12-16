import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { handleMessage } from '../eventHandler'
import * as cmds from '../../net/commands'
import { getState, setState } from '../state'
import { clearActiveGame, loadActiveGame } from '../persistence'
import { cycleSeatPhaseStop, reset as resetStore } from '../store'
import { emptyCombat } from '../gameUtils'
import { makeGameView, makePlayer } from '../../__fixtures__/gameViews'
import { startCardFlight, getActiveFlights, clearFlights } from '../../board/flightManager'
import type { CardView, TableView } from '../../net/types'

vi.mock('../../net/commands', () => ({
  joinGame: vi.fn().mockResolvedValue(null),
  getGameChatId: vi.fn().mockResolvedValue(null),
  joinChat: vi.fn().mockResolvedValue(null),
  leaveChat: vi.fn().mockResolvedValue(null),
  stopWatching: vi.fn().mockResolvedValue(null),
  quitMatch: vi.fn().mockResolvedValue(null),
  leaveTable: vi.fn().mockResolvedValue(null),
  removeTable: vi.fn().mockResolvedValue(null),
  startMatch: vi.fn().mockResolvedValue(null),
  sendPlayerAction: vi.fn().mockResolvedValue(null),
  sendPlayerBoolean: vi.fn().mockResolvedValue(null),
  sendPlayerUUID: vi.fn().mockResolvedValue(null),
  sendManaPaymentMode: vi.fn().mockResolvedValue(null),
  updatePreferences: vi.fn().mockResolvedValue(null),
  watchGame: vi.fn().mockResolvedValue(null),
  getRoomChatId: vi.fn().mockResolvedValue(null),
}))

const CARD: CardView = {
  id: 'bolt-1',
  name: 'Lightning Bolt',
  manaValue: 1,
  expansionSetCode: 'LEA',
  cardNumber: '161',
}

const fromRect = {
  left: 100,
  top: 500,
  right: 200,
  bottom: 640,
  width: 100,
  height: 140,
  x: 100,
  y: 500,
  toJSON: () => {},
} as DOMRect

const toRect = {
  left: 400,
  top: 200,
  right: 500,
  bottom: 340,
  width: 100,
  height: 140,
  x: 400,
  y: 200,
  toJSON: () => {},
} as DOMRect

function readableGameView() {
  return makeGameView({
    players: [
      makePlayer({ playerId: 'me', name: 'Me', controlled: true, isHuman: true, isActive: true, hasPriority: true }),
      makePlayer({ playerId: 'opp', name: 'Opp' }),
    ],
    myPlayerId: 'me',
    activePlayerId: 'me',
    activePlayerName: 'Me',
    priorityPlayerName: 'Me',
  })
}

describe('handleGameUpdate — GAME_INIT', () => {
let prevEffects = false
  beforeEach(() => {
    prevEffects = getState().settings.effects
    setState({ settings: { ...getState().settings, effects: true } })
    vi.useFakeTimers()
    clearFlights()
    setState({ phase: 'game', gameId: 'g-init', game: null })
  })

  afterEach(() => {
    setState({ settings: { ...getState().settings, effects: prevEffects } })
    clearFlights()
    vi.useRealTimers()
  })

  it('limpia los vuelos activos al recibir GAME_INIT (resume tras recarga o reconexión)', () => {
    const flightId = startCardFlight(CARD, fromRect, toRect, 10_000)
    expect(flightId).not.toBeNull()
    expect(getActiveFlights()).toHaveLength(1)

    handleMessage({
      type: 'event',
      method: 'GAME_INIT',
      messageId: 1,
      objectId: 'g-init',
      data: { gameView: readableGameView() },
    } as never)

    expect(getActiveFlights()).toHaveLength(0)
    expect(getState().game).not.toBeNull()
  })

  it('no toca los vuelos en un GAME_UPDATE normal', () => {
    const flightId = startCardFlight(CARD, fromRect, toRect, 10_000)
    expect(flightId).not.toBeNull()

    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 2,
      objectId: 'g-init',
      data: { gameView: readableGameView() },
    } as never)

    expect(getActiveFlights()).toHaveLength(1)
  })
})

describe('handleGameUpdate — persisted role', () => {
  beforeEach(() => {
    clearActiveGame()
    clearFlights()
    setState({ phase: 'lobby', gameId: null, game: null })
  })

  it('keeps the watcher role saved by WATCHGAME when GAME_UPDATE arrives', () => {
    handleMessage({ type: 'event', method: 'WATCHGAME', messageId: 1, objectId: 'g-watch', data: {} } as never)
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 2,
      objectId: 'g-watch',
      data: { gameView: readableGameView() },
    } as never)
    expect(loadActiveGame()).toMatchObject({ gameId: 'g-watch', role: 'watcher' })
  })

  it('saves the player role for a game the player is in', () => {
    setState({ phase: 'game', gameId: 'g-play' })
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 3,
      objectId: 'g-play',
      data: { gameView: readableGameView() },
    } as never)
    expect(loadActiveGame()).toMatchObject({ gameId: 'g-play', role: 'player' })
  })
})

describe('game end and new game clear the pending prompt', () => {
  const TARGET_PROMPT = {
    message: 'Choose a target',
    targets: ['card-1'],
    cardsView1: { 'card-1': { id: 'card-1', name: 'Forest' } },
  }

  function leavePendingPrompt(gameId: string) {
    setState({ phase: 'game', gameId, game: readableGameView(), playableIds: ['card-1'], playableWindow: null, combat: emptyCombat() })
    handleMessage({ type: 'event', method: 'GAME_TARGET', messageId: 1, objectId: gameId, data: TARGET_PROMPT } as never)
    expect(getState().feedback?.method).toBe('GAME_TARGET')
  }

  beforeEach(() => {
    clearActiveGame()
    setState({ gameEnd: null, rollbackVote: null, feedback: null, playableIds: [], playableWindow: null, combat: null })
  })

  it('GAME_OVER clears a pending target prompt, playables and combat', () => {
    leavePendingPrompt('g-end')
    handleMessage({ type: 'event', method: 'GAME_OVER', messageId: 2, objectId: 'g-end', data: { message: 'Game over', winnerName: 'Opp' } } as never)
    expect(getState().feedback).toBeNull()
    expect(getState().playableIds).toEqual([])
    expect(getState().playableWindow).toBeNull()
    expect(getState().combat).toBeNull()
  })

  it('END_GAME_INFO of a game that does not end the match clears the pending prompt', () => {
    leavePendingPrompt('g-end')
    handleMessage({
      type: 'event',
      method: 'END_GAME_INFO',
      messageId: 2,
      objectId: 'g-end',
      data: { gameInfo: 'Opp won game 1', matchInfo: 'Game 1 of 3 finished' },
    } as never)
    expect(getState().gameEnd).not.toBeNull()
    expect(getState().feedback).toBeNull()
    expect(getState().playableIds).toEqual([])
    expect(getState().playableWindow).toBeNull()
    expect(getState().combat).toBeNull()
  })

  it('GME-1: END_GAME_INFO ends the match when every other player has already left', () => {
    const me = makePlayer({ playerId: 'p-me', name: 'Me', controlled: true })
    const rival = makePlayer({ playerId: 'p-rival', name: 'Rival', hasLeft: true })
    setState({
      phase: 'game',
      gameId: 'g-alone',
      game: makeGameView({ players: [me, rival], myPlayerId: 'p-me' }),
    })

    handleMessage({
      type: 'event',
      method: 'END_GAME_INFO',
      messageId: 2,
      objectId: 'g-alone',
      data: {
        won: true,
        gameInfo: 'You won the game on turn 5.',
        matchInfo: 'You need one more win to win the match.',
        players: [me, rival],
      },
    } as never)

    expect(getState().phase).toBe('lobby')
    expect(getState().gameId).toBeNull()
    expect(getState().game).toBeNull()
    expect(getState().gameEnd).not.toBeNull()
  })

  it('START_GAME for another game clears the previous game prompt', () => {
    leavePendingPrompt('g-old')
    handleMessage({ type: 'event', method: 'START_GAME', messageId: 2, data: { gameId: 'g-new', tableName: 'T' } } as never)
    expect(getState().gameId).toBe('g-new')
    expect(getState().feedback).toBeNull()
    expect(getState().playableIds).toEqual([])
    expect(getState().combat).toBeNull()
  })
})

describe('WATCHGAME keeps the watched table (LBY-33)', () => {
  const COMMANDER_TABLE: TableView = {
    tableId: 'table-commander',
    tableName: 'Epic Commander Pod',
    controllerName: 'Bob',
    gameType: 'Commander Free For All',
    deckType: 'Constructed - Commander',
    additionalInfoShort: '',
    additionalInfoFull: '',
    createTime: 0,
    tableState: 'DUELING',
    skillLevel: 'CASUAL',
    tableStateText: 'Dueling',
    seatsInfo: '4/4',
    isTournament: false,
    seats: [0, 1, 2, 3].map((i) => ({ playerName: `P${i}`, seatIndex: i, playerType: 'HUMAN' as const })),
    games: ['g-watch'],
    quitRatio: '0%',
    minimumRating: '0',
    limited: false,
    rated: false,
    passworded: false,
    spectatorsAllowed: true,
  }

  beforeEach(() => {
    clearActiveGame()
    vi.mocked(cmds.watchGame).mockClear()
    setState({
      phase: 'lobby',
      gameId: null,
      game: null,
      watchingTable: null,
      lobby: { type: 'lobby', tables: [COMMANDER_TABLE] } as never,
    })
  })

  afterEach(() => {
    setState({ phase: 'lobby', gameId: null, watchingTable: null, lobby: null })
  })

  const watchGameEvent = (data: unknown) => ({
    type: 'event', method: 'WATCHGAME', messageId: 1, objectId: 'g-watch', data,
  })

  it('LBY-33: resolves the table from the callback payload', () => {
    handleMessage(watchGameEvent({ currentTableId: 'table-commander', parentTableId: null }) as never)

    expect(getState().phase).toBe('spectating_pending')
    expect(getState().watchingTable?.tableId).toBe('table-commander')
    expect(getState().watchingTable?.seats).toHaveLength(4)
  })

  it('LBY-33: falls back to the parent table of a tournament sub-table', () => {
    handleMessage(watchGameEvent({ currentTableId: 'sub-table-unknown', parentTableId: 'table-commander' }) as never)

    expect(getState().watchingTable?.tableId).toBe('table-commander')
  })

  it('LBY-33: keeps the table the lobby already set when the payload names none', () => {
    setState({ phase: 'spectating_pending', watchingTable: COMMANDER_TABLE })

    handleMessage(watchGameEvent({}) as never)

    expect(getState().watchingTable?.tableId).toBe('table-commander')
  })

  it('LBY-33: does not watch again the game it already watches', () => {
    handleMessage(watchGameEvent({ currentTableId: 'table-commander' }) as never)
    expect(cmds.watchGame).toHaveBeenCalledTimes(1)

    handleMessage(watchGameEvent({ currentTableId: 'table-commander' }) as never)
    expect(cmds.watchGame).toHaveBeenCalledTimes(1)
  })
})

describe('game log filtering and default mana mode sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setState({ phase: 'game', gameId: 'g-log', game: null, log: [], waitingFor: null, gameChatId: null })
  })

  it('updates waitingFor from Waiting for informs without flooding state.log while logging GAME CHATMESSAGE actions', () => {
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE_AND_INFORM',
      messageId: 1,
      objectId: 'g-log',
      data: { message: "Upkeep - Waiting for <font color='#20B2AA'>Bob</font>" },
    } as never)
    expect(getState().waitingFor).toBe('Bob')
    expect(getState().log.filter((e) => (e.channel ?? 'game') === 'game')).toHaveLength(0)

    handleMessage({
      type: 'event',
      method: 'CHATMESSAGE',
      messageId: 2,
      objectId: 'g-log',
      data: {
        chatId: 'chat-g',
        username: '',
        messageType: 'GAME',
        message: "<font color='#20B2AA'>Alice</font> - Ability triggers: <font color='#87CEFA'>Rhystic Study</font> - Draw unless {1}.",
      },
    } as never)
    const gameLogs = getState().log.filter((e) => (e.channel ?? 'game') === 'game')
    expect(gameLogs).toHaveLength(1)
    expect(gameLogs[0].text).toContain('Rhystic Study')
  })

  it('MNA-4: sends audited mana payment modes on GAME_INIT (auto on, restricted off, first ability off)', () => {
    handleMessage({
      type: 'event',
      method: 'GAME_INIT',
      messageId: 1,
      objectId: 'g-log',
      data: { gameView: readableGameView() },
    } as never)
    expect(cmds.sendManaPaymentMode).toHaveBeenCalledWith('MANA_AUTO_PAYMENT_ON', 'g-log')
    expect(cmds.sendManaPaymentMode).toHaveBeenCalledWith('MANA_AUTO_PAYMENT_RESTRICTED_OFF', 'g-log')
    expect(cmds.sendManaPaymentMode).toHaveBeenCalledWith('USE_FIRST_MANA_ABILITY_OFF', 'g-log')
  })

  it('pushes fast tabletop default phase stops on START_GAME and GAME_INIT', () => {
    vi.mocked(cmds.updatePreferences).mockClear()
    const expectedPhases = {
      yourTurn: {
        upkeep: false,
        draw: false,
        main1: true,
        beginCombat: false,
        endCombat: false,
        main2: true,
        endStep: false,
      },
      opponentTurn: {
        upkeep: false,
        draw: false,
        main1: false,
        beginCombat: false,
        endCombat: false,
        main2: false,
        endStep: true,
      },
    }

    handleMessage({
      type: 'event',
      method: 'START_GAME',
      messageId: 1,
      objectId: 'g-stops-start',
      data: { gameId: 'g-stops-start', tableName: 'Pod' },
    } as never)
    expect(cmds.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({ phases: expectedPhases }))

    vi.mocked(cmds.updatePreferences).mockClear()
    handleMessage({
      type: 'event',
      method: 'GAME_INIT',
      messageId: 2,
      objectId: 'g-stops-start',
      data: { gameView: readableGameView() },
    } as never)
    expect(cmds.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({ phases: expectedPhases }))
  })

  it('dynamically syncs look-ahead Upkeep stops across clockwise active players and auto-clears one-shot stops', () => {
    resetStore()
    setState({ phase: 'game', gameId: 'g-dyn', game: null })
    // Server list [p-me, p-a, p-b] -> true clockwise XMage turn order: p-b -> p-a -> p-me
    const podPlayers = (activeId: string) => [
      makePlayer({ playerId: 'p-me', name: 'Me', controlled: true, isHuman: true, isActive: activeId === 'p-me' }),
      makePlayer({ playerId: 'p-a', name: 'OppA', isActive: activeId === 'p-a' }),
      makePlayer({ playerId: 'p-b', name: 'OppB', isActive: activeId === 'p-b' }),
    ]

    handleMessage({
      type: 'event',
      method: 'GAME_INIT',
      messageId: 1,
      objectId: 'g-dyn',
      data: { gameView: makeGameView({ turn: 1, activePlayerId: 'p-b', step: 'PRECOMBAT_MAIN', players: podPlayers('p-b') }) },
    } as never)

    expect(getState().seatPhaseStops['p-me'].main1).toBe('locked')
    expect(getState().seatPhaseStops['p-me'].main2).toBe('locked')
    expect(getState().seatPhaseStops['p-a'].endStep).toBe('locked')
    expect(getState().seatPhaseStops['p-b'].endStep).toBe('locked')

    // Click OppA UP -> 'once' while OppB is past Draw (PRECOMBAT_MAIN): immediately pre-arms opponentTurn.upkeep for clockwise next OppA
    vi.mocked(cmds.updatePreferences).mockClear()
    cycleSeatPhaseStop('p-a', 'upkeep')
    expect(getState().seatPhaseStops['p-a'].upkeep).toBe('once')
    expect(cmds.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({
      phases: expect.objectContaining({
        opponentTurn: expect.objectContaining({ upkeep: true, endStep: true }),
      }),
    }))

    // Turn reaches OppA's UPKEEP: 'once' stays armed while in UPKEEP and active-player change syncs updatePreferences
    vi.mocked(cmds.updatePreferences).mockClear()
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 2,
      objectId: 'g-dyn',
      data: { gameView: makeGameView({ turn: 2, activePlayerId: 'p-a', step: 'UPKEEP', players: podPlayers('p-a') }) },
    } as never)
    expect(getState().seatPhaseStops['p-a'].upkeep).toBe('once')
    expect(cmds.updatePreferences).toHaveBeenCalledTimes(1)

    // OppA UPKEEP -> DRAW: auto-clears OppA's 'once' UPKEEP and pushes updated preferences
    vi.mocked(cmds.updatePreferences).mockClear()
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 3,
      objectId: 'g-dyn',
      data: { gameView: makeGameView({ turn: 2, activePlayerId: 'p-a', step: 'DRAW', players: podPlayers('p-a') }) },
    } as never)
    expect(getState().seatPhaseStops['p-a'].upkeep).toBe('off')
    expect(cmds.updatePreferences).toHaveBeenCalledWith(expect.objectContaining({
      phases: expect.objectContaining({
        opponentTurn: expect.objectContaining({ upkeep: false, endStep: true }),
      }),
    }))
  })

  it('cancels or downgrades active mass-pass on GAME_UPDATE to honor armed per-seat once stops', () => {
    resetStore()
    setState({ phase: 'game', gameId: 'g-skip-sync', game: null })
    const players = (activeId: string, passedAllTurns = true) => [
      makePlayer({ playerId: 'p-me', name: 'Me', controlled: true, isHuman: true, isActive: activeId === 'p-me', passedAllTurns }),
      makePlayer({ playerId: 'p-a', name: 'OppA', isActive: activeId === 'p-a' }),
      makePlayer({ playerId: 'p-b', name: 'OppB', isActive: activeId === 'p-b' }),
    ]

    handleMessage({
      type: 'event',
      method: 'GAME_INIT',
      messageId: 1,
      objectId: 'g-skip-sync',
      data: { gameView: makeGameView({ turn: 1, activePlayerId: 'p-b', step: 'DRAW', players: players('p-b') }) },
    } as never)

    // Arm OppA (clockwise next after OppB) UP='once'
    cycleSeatPhaseStop('p-a', 'upkeep')
    vi.mocked(cmds.sendPlayerAction).mockClear()

    // OppB passes Draw -> PRECOMBAT_MAIN while F9 (passedAllTurns) is active: downgrades to PASS_PRIORITY_UNTIL_NEXT_TURN
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 2,
      objectId: 'g-skip-sync',
      data: { gameView: makeGameView({ turn: 1, activePlayerId: 'p-b', step: 'PRECOMBAT_MAIN', players: players('p-b') }) },
    } as never)
    expect(cmds.sendPlayerAction).toHaveBeenCalledWith('PASS_PRIORITY_UNTIL_NEXT_TURN', 'g-skip-sync')

    // Entering OppA UPKEEP while a skip flag is still set cancels the skip immediately
    vi.mocked(cmds.sendPlayerAction).mockClear()
    handleMessage({
      type: 'event',
      method: 'GAME_UPDATE',
      messageId: 3,
      objectId: 'g-skip-sync',
      data: { gameView: makeGameView({ turn: 2, activePlayerId: 'p-a', step: 'UPKEEP', players: players('p-a') }) },
    } as never)
    expect(cmds.sendPlayerAction).toHaveBeenCalledWith('PASS_PRIORITY_CANCEL_ALL_ACTIONS', 'g-skip-sync')
  })

  it('clears resumingGameId and stored active game on GAME_ERROR before any GameView arrives', () => {
    resetStore()
    setState({ phase: 'lobby', gameId: 'g-missing', game: null, resumingGameId: 'g-missing' })

    handleMessage({
      type: 'event',
      method: 'GAME_ERROR',
      objectId: 'g-missing',
      data: { message: 'Game not found' },
    } as never)

    expect(getState().resumingGameId).toBeNull()
    expect(getState().error).toBe('Game not found')
  })

  it('leaves gameChatId and clears stale staging/watching table state on END_GAME_INFO when the match is over', () => {
    resetStore()
    vi.mocked(cmds.leaveChat).mockClear()
    setState({
      phase: 'game',
      gameId: 'g-over',
      gameChatId: 'chat-g-over',
      stagingTableId: 't-over',
      stagingIsTournament: true,
      watchingTable: { tableId: 't-over', tableState: 'DUELING' } as never,
      game: makeGameView({ players: [makePlayer({ playerId: 'me', name: 'Me', controlled: true, isHuman: true })] }),
    })

    handleMessage({
      type: 'event',
      method: 'END_GAME_INFO',
      objectId: 'g-over',
      data: {
        matchInfo: 'Match over',
        gameInfo: 'You won',
        won: true,
        matchView: { endTime: '2026-12-15T00:00:00Z' },
      },
    } as never)

    expect(cmds.leaveChat).toHaveBeenCalledWith('chat-g-over')
    expect(getState().gameChatId).toBeNull()
    expect(getState().watchingTable).toBeNull()
    expect(getState().stagingTableId).toBeNull()
    expect(getState().stagingIsTournament).toBe(false)
  })
})
