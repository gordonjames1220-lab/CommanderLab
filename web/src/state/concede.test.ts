import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameView, makePlayer } from '../__fixtures__/gameViews'
import { getState, setState } from './state'
import { concedeGame, concedeMatch, returnToLobby, reset, clearGameEnd, sniffElimination } from './store'
import { handleEndGameInfo, handleGameOver } from './events/game'
import { handleSideboard } from './events/sideboard'
import * as cmds from '../net/commands'

vi.mock('../net/commands', () => ({
  setGateway: vi.fn(),
  getGateway: vi.fn(),
  quitMatch: vi.fn().mockResolvedValue({ ok: true }),
  stopWatching: vi.fn().mockResolvedValue({ ok: true }),
  leaveChat: vi.fn().mockResolvedValue({ ok: true }),
  removeTable: vi.fn().mockResolvedValue({ ok: true }),
  leaveTable: vi.fn().mockResolvedValue({ ok: true }),
  sendPlayerAction: vi.fn().mockResolvedValue({ ok: true }),
  submitDeck: vi.fn().mockResolvedValue({ ok: true }),
  getGameChatId: vi.fn().mockResolvedValue(null),
}))

vi.mock('../cards/cardImages', () => ({
  awaitCardMeta: vi.fn().mockResolvedValue({ name: 'Test Card' }),
}))

describe('concedeGame', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    reset()
    setState({
      phase: 'game',
      gameId: 'game-1',
      game: makeGameView({
        players: [makePlayer({ playerId: 'p1', name: 'Me', controlled: true, isHuman: true })],
      }),
    })
  })

  it('envía PlayerAction.CONCEDE manteniendo la fase de juego para SIDEBOARD / siguiente partida', async () => {
    await concedeGame('game-1')

    expect(cmds.sendPlayerAction).toHaveBeenCalledWith('CONCEDE', 'game-1')
    // No aborta el match: espera a que el servidor envíe END_GAME_INFO
    expect(getState().phase).toBe('game')
    expect(getState().gameId).toBe('game-1')
  })

  it('concedeMatch envía CONCEDE, quitMatch y vuelve al lobby', async () => {
    await concedeMatch('game-1')

    expect(cmds.sendPlayerAction).toHaveBeenCalledWith('CONCEDE', 'game-1')
    expect(cmds.quitMatch).toHaveBeenCalledWith('game-1')
    expect(getState().phase).toBe('lobby')
    expect(getState().gameId).toBeNull()
  })

  it('returnToLobby sin jugador (espectador) no envía CONCEDE', () => {
    setState({
      phase: 'game',
      gameId: 'game-1',
      game: makeGameView({
        players: [makePlayer({ playerId: 'p1', name: 'Opp', controlled: false, isHuman: false })],
      }),
    })
    returnToLobby()
    expect(cmds.sendPlayerAction).not.toHaveBeenCalled()
  })

  it('no tapa el diálogo de fin de partida (match continúa) si el SIDEBOARD de la siguiente partida llega antes de que el jugador lo cierre', async () => {
    // Bo3: al conceder la partida 1, el servidor manda END_GAME_INFO (match no
    // terminado) y, casi acto seguido, SIDEBOARD para la partida 2 — sin esperar
    // a que el jugador reconozca el resultado.
    handleEndGameInfo({ matchInfo: 'You have lost the game', gameInfo: 'You have lost the game', won: false })
    expect(getState().gameEnd).not.toBeNull()
    expect(getState().phase).toBe('game')

    handleSideboard({ deck: { name: 'Mi mazo', cards: {}, sideboard: {} }, currentTableId: 'table-1' }, getState())
    await vi.waitFor(() => expect(getState().pendingSideboardScreen).not.toBeNull())

    // El diálogo de fin de partida sigue visible; el sideboard queda retenido.
    expect(getState().gameEnd).not.toBeNull()
    expect(getState().sideboardScreen).toBeNull()

    // Al cerrar el diálogo, se promueve el sideboard retenido.
    clearGameEnd()
    expect(getState().gameEnd).toBeNull()
    expect(getState().sideboardScreen).not.toBeNull()
    expect(getState().pendingSideboardScreen).toBeNull()
  })

  it('muestra el SIDEBOARD directamente si no hay un fin de partida sin cerrar', async () => {
    handleSideboard({ deck: { name: 'Mi mazo', cards: {}, sideboard: {} }, currentTableId: 'table-1' }, getState())
    await vi.waitFor(() => expect(getState().sideboardScreen).not.toBeNull())
    expect(getState().pendingSideboardScreen).toBeNull()
  })

  it('ignora el END_GAME_INFO de la partida abandonada cuando ya estoy en otra (salí pronto del Commander)', () => {
    setState({
      phase: 'game',
      gameId: 'game-new',
      game: makeGameView({
        players: [makePlayer({ playerId: 'p1', name: 'Me', controlled: true, isHuman: true })],
      }),
    })
    handleEndGameInfo(
      { matchInfo: 'Opp won the match!', gameInfo: 'Opp has won the game', won: false, matchView: { endTime: '2026-10-13T00:00:00Z' } },
      'game-old',
    )
    expect(getState().phase).toBe('game')
    expect(getState().gameId).toBe('game-new')
    expect(getState().gameEnd).toBeNull()
  })

  it('ignora el GAME_OVER de la partida abandonada cuando ya estoy en otra', () => {
    setState({
      phase: 'game',
      gameId: 'game-new',
      game: makeGameView({
        players: [makePlayer({ playerId: 'p1', name: 'Me', controlled: true, isHuman: true })],
      }),
    })
    handleGameOver('Old game is over', 'game-old')
    expect(getState().gameEnd).toBeNull()
  })
})

describe('sniffElimination', () => {
  beforeEach(() => {
    reset()
    setState({
      phase: 'game',
      gameId: 'game-1',
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Me', controlled: true, isHuman: true }),
          makePlayer({ playerId: 'p2', name: 'Opp', controlled: false, isHuman: true }),
        ],
      }),
    })
  })

  it('marca eliminado cuando el jugador controlado pierde la partida', () => {
    sniffElimination('Me has lost the game', 'game-1')
    expect(getState().elimination).toEqual({ gameId: 'game-1', dismissed: false })
  })

  it('marca eliminado con las formas "lost the game due to…" y "You…"', () => {
    sniffElimination('Me lost the game due to having 0 or less life', 'game-1')
    expect(getState().elimination).toEqual({ gameId: 'game-1', dismissed: false })
    setState({ elimination: null })
    sniffElimination('You have lost the game', 'game-1')
    expect(getState().elimination).toEqual({ gameId: 'game-1', dismissed: false })
  })

  it('ignora la derrota de otro jugador', () => {
    sniffElimination('Opp has lost the game', 'game-1')
    expect(getState().elimination).toBeNull()
  })

  it('ignora mensajes de otra partida', () => {
    sniffElimination('Me has lost the game', 'game-old')
    expect(getState().elimination).toBeNull()
  })

  it('ignora texto que no es una derrota', () => {
    sniffElimination('Me attacks Opp with Grizzly Bears', 'game-1')
    expect(getState().elimination).toBeNull()
  })
})

describe('abandoned AI-only table cleanup on concedeMatch / returnToLobby', () => {
  const aiOnlyTable = {
    tableId: 't-ai',
    tableName: 'Solo AI',
    controllerName: 'Me',
    gameType: 'Commander Free For All',
    deckType: 'Commander',
    additionalInfoShort: '',
    additionalInfoFull: '',
    createTime: 0,
    tableState: 'DUELING',
    skillLevel: 'CASUAL',
    tableStateText: '',
    seatsInfo: '',
    isTournament: false,
    seats: [
      { playerName: 'Me', playerType: 'HUMAN' },
      { playerName: 'Bot 1', playerType: 'COMPUTER_MAD' },
    ],
    games: ['game-1'],
    quitRatio: '',
    minimumRating: '',
    limited: false,
    rated: false,
    passworded: false,
    spectatorsAllowed: true,
  } as any

  beforeEach(() => {
    vi.clearAllMocks()
    reset()
  })

  it('concedeMatch removes owned AI-only table after CONCEDE and quitMatch', async () => {
    setState({
      phase: 'game',
      conn: { wsHost: 'localhost', proxyPort: 8787, serverHost: 'localhost', port: 17171, username: 'Me', password: '' },
      gameId: 'game-1',
      lobby: { type: 'lobby', tables: [aiOnlyTable], users: [], chatMessages: [] } as never,
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Me', controlled: true, isHuman: true }),
          makePlayer({ playerId: 'p2', name: 'Bot 1', controlled: false, isHuman: false }),
        ],
      }),
    })

    await concedeMatch('game-1')

    expect(cmds.sendPlayerAction).toHaveBeenCalledWith('CONCEDE', 'game-1')
    expect(cmds.quitMatch).toHaveBeenCalledWith('game-1')
    expect(cmds.removeTable).toHaveBeenCalledWith('t-ai')
    expect(getState().phase).toBe('lobby')
  })

  it('concedeMatch does not remove table when another active human remains', async () => {
    const multiHumanTable = {
      ...aiOnlyTable,
      tableId: 't-multi',
      seats: [
        { playerName: 'Me', playerType: 'HUMAN' },
        { playerName: 'Alice', playerType: 'HUMAN' },
        { playerName: 'Bot 1', playerType: 'COMPUTER_MAD' },
      ],
    }
    setState({
      phase: 'game',
      conn: { wsHost: 'localhost', proxyPort: 8787, serverHost: 'localhost', port: 17171, username: 'Me', password: '' },
      gameId: 'game-1',
      lobby: { type: 'lobby', tables: [multiHumanTable], users: [], chatMessages: [] } as never,
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Me', controlled: true, isHuman: true }),
          makePlayer({ playerId: 'p2', name: 'Alice', controlled: false, isHuman: true, hasLeft: false }),
          makePlayer({ playerId: 'p3', name: 'Bot 1', controlled: false, isHuman: false }),
        ],
      }),
    })

    await concedeMatch('game-1')

    expect(cmds.sendPlayerAction).toHaveBeenCalledWith('CONCEDE', 'game-1')
    expect(cmds.quitMatch).toHaveBeenCalledWith('game-1')
    expect(cmds.removeTable).not.toHaveBeenCalled()
  })

  it('returnToLobby removes owned AI-only watched table on stopWatching', async () => {
    const watchedAiTable = {
      ...aiOnlyTable,
      tableId: 't-watch',
      seats: [
        { playerName: 'Bot 1', playerType: 'COMPUTER_MAD' },
        { playerName: 'Bot 2', playerType: 'COMPUTER_MAD' },
      ],
    }
    setState({
      phase: 'game',
      conn: { wsHost: 'localhost', proxyPort: 8787, serverHost: 'localhost', port: 17171, username: 'Me', password: '' },
      gameId: 'game-1',
      watchingTable: watchedAiTable,
      lobby: { type: 'lobby', tables: [watchedAiTable], users: [], chatMessages: [] } as never,
      game: makeGameView({
        players: [
          makePlayer({ playerId: 'p1', name: 'Bot 1', controlled: false, isHuman: false }),
          makePlayer({ playerId: 'p2', name: 'Bot 2', controlled: false, isHuman: false }),
        ],
      }),
    })

    returnToLobby()
    await vi.waitFor(() => expect(cmds.removeTable).toHaveBeenCalledWith('t-watch'))
    expect(cmds.stopWatching).toHaveBeenCalledWith('game-1')
  })
})
