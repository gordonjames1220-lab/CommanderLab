import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as cmds from '../net/commands'
import {
  activatePassUntilAffected,
  cancelPassUntilAffected,
  getState,
  handleMessage,
  markLocalPriorityAction,
  maybeAutoPass,
  reset,
  setSetting,
  setState,
} from '../state/store'
import { makeCard, makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'
import { initSeatPhaseStops, toggleSeatStopInMap } from './seatPhaseStops'
import { CANCEL_SKIP_ACTION } from './skips'

function oppTurnGame(overrides: Record<string, unknown> = {}) {
  const me = makePlayer({
    playerId: 'p1',
    name: 'Alice',
    controlled: true,
    isActive: false,
    hasPriority: true,
    ...(overrides.meFlags as Record<string, unknown> | undefined),
  })
  const opp = makePlayer({
    playerId: 'p2',
    name: 'Bob',
    isActive: true,
    hasPriority: false,
  })
  return makeGameView({
    myPlayerId: 'p1',
    turn: 4,
    phase: 'PRECOMBAT_MAIN',
    step: 'PRECOMBAT_MAIN',
    activePlayerId: 'p2',
    activePlayerName: 'Bob',
    players: [me, opp],
    ...(overrides.gameFields as Record<string, unknown> | undefined),
  })
}

function selectWindow(game: ReturnType<typeof makeGameView>) {
  setState({ game, priorityRequest: game })
  maybeAutoPass(game)
}

describe('Pass Until Affected', () => {
  beforeEach(() => {
    reset()
    vi.restoreAllMocks()
    setState({ gameId: 'g-affected', phase: 'game' })
    setSetting('smartStops', false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    reset()
  })

  it('auto-passes empty/unremarkable opponent windows even with instants in hand or smartStops off', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    const game = oppTurnGame({
      gameFields: {
        canPlayObjects: {
          objects: {
            'instant-1': { basicCastAbilities: [{ id: 'cast-1', value: 'Cast Counterspell' }] },
          },
        },
      },
    })
    setState({ game, priorityRequest: game })

    activatePassUntilAffected('g-affected')
    expect(getState().passUntilAffected).toBe(true)
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(passSpy).toHaveBeenCalledWith(false, 'g-affected')

    const nextEmpty = oppTurnGame({ gameFields: { step: 'BEGIN_COMBAT', phase: 'COMBAT' } })
    selectWindow(nextEmpty)
    expect(passSpy).toHaveBeenCalledTimes(2)
    expect(getState().passUntilAffected).toBe(true)
  })

  it('stops and returns priority on any spell (including non-targeted boardwipes) or non-mana stack ability', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    setState({ passUntilAffected: true })

    // Non-targeted boardwipe (Wrath of God)
    const boardwipe = oppTurnGame({
      gameFields: {
        stack: {
          'wrath-1': makeCard({ id: 'wrath-1', name: 'Wrath of God', isAbility: false }),
        },
      },
    })
    selectWindow(boardwipe)
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Re-arm and test non-mana ability on the stack
    setState({ passUntilAffected: true })
    const trigger = oppTurnGame({
      gameFields: {
        stack: {
          'trig-1': makeCard({ id: 'trig-1', name: 'Triggered Ability: Destroy target artifact', isAbility: true }),
        },
      },
    })
    selectWindow(trigger)
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Hypothetical pure mana ability does not falsely trigger a stop
    setState({ passUntilAffected: true })
    const manaOnly = oppTurnGame({
      gameFields: {
        stack: {
          'mana-1': makeCard({ id: 'mana-1', name: '{T}: Add {G}', isAbility: true }),
        },
      },
    })
    selectWindow(manaOnly)
    expect(passSpy).toHaveBeenCalledWith(false, 'g-affected')
    expect(getState().passUntilAffected).toBe(true)
  })

  it('stops when combat declares attackers against local player/planeswalkers or blockers are needed, ignoring attacks at other opponents', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    const pw = makePermanent({ id: 'pw-1', controllerId: 'p1', name: 'Jace, the Mind Sculptor', cardTypes: ['PLANESWALKER'] })
    const opp3 = makePlayer({ playerId: 'p3', name: 'Carol' })
    const makePodView = (combatGroups: unknown[], step = 'DECLARE_ATTACKERS') => {
      const me = makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: false, hasPriority: true, battlefield: { 'pw-1': pw } })
      const opp2 = makePlayer({ playerId: 'p2', name: 'Bob', isActive: true, hasPriority: false })
      return makeGameView({
        myPlayerId: 'p1',
        turn: 5,
        phase: 'COMBAT',
        step,
        activePlayerId: 'p2',
        players: [me, opp2, opp3],
        combat: combatGroups as never,
      })
    }

    // Bob attacking Carol in 3-player Commander: keeps passing
    setState({ passUntilAffected: true })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['p3'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(true)

    // Bob attacking my planeswalker: stops and disarms
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['pw-1'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)

    // Re-arm -> Bob attacking local player directly: stops
    setState({ passUntilAffected: true })
    selectWindow(makePodView([{ attackers: ['atk-1'], defenders: ['p1'], blockers: [] }]))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)

    // Re-arm -> Declare blockers prompt: stops
    setState({
      passUntilAffected: true,
      combat: { mode: 'block', selectable: ['blk-1'], special: false, chosen: [] },
    })
    selectWindow(makePodView([], 'DECLARE_BLOCKERS'))
    expect(passSpy).toHaveBeenCalledTimes(1)
    expect(getState().passUntilAffected).toBe(false)
  })

  it('stops on choice/target/modal prompts, local turn, and armed once/locked seat phase stops', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    // Choice prompt waiting
    setState({
      passUntilAffected: true,
      feedback: {
        method: 'GAME_ASK',
        gameId: 'g-affected',
        title: 'Question',
        message: 'Pay {1}?',
        mode: 'boolean',
        options: [],
        min: 1,
        max: 1,
      },
    })
    selectWindow(oppTurnGame())
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Armed once seat stop on opponent's UPKEEP
    const baseOpp = oppTurnGame()
    let seats = initSeatPhaseStops(baseOpp.players)
    seats = toggleSeatStopInMap(seats, baseOpp.players![1], 'upkeep') // Bob UP (once)
    setState({ feedback: null, seatPhaseStops: seats, passUntilAffected: true })
    selectWindow(oppTurnGame({ gameFields: { step: 'UPKEEP', phase: 'UPKEEP' } }))
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Local player's turn reached
    setState({ seatPhaseStops: {}, passUntilAffected: true })
    const myTurn = makeGameView({
      myPlayerId: 'p1',
      turn: 6,
      phase: 'PRECOMBAT_MAIN',
      step: 'PRECOMBAT_MAIN',
      activePlayerId: 'p1',
      players: [
        makePlayer({ playerId: 'p1', name: 'Alice', controlled: true, isActive: true, hasPriority: true }),
        makePlayer({ playerId: 'p2', name: 'Bob', isActive: false, hasPriority: false }),
      ],
    })
    selectWindow(myTurn)
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)
  })

  it('overrides F11 auto-pass when stack spells/triggers occur and cancels F11 on server', () => {
    const actionSpy = vi.spyOn(cmds, 'sendPlayerAction').mockResolvedValue({ type: 'result', action: 'sendPlayerAction', ok: true })
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    vi.spyOn(cmds, 'updatePreferences').mockResolvedValue({ type: 'result', action: 'updatePreferences', ok: true })

    // F11 was active on server when Pass Until Affected engages
    const withF11 = oppTurnGame({ meFlags: { passedUntilEndStepBeforeMyTurn: true } })
    setState({ game: withF11, priorityRequest: withF11 })
    activatePassUntilAffected('g-affected')
    expect(actionSpy).toHaveBeenCalledWith(CANCEL_SKIP_ACTION, 'g-affected')

    // Even if server still carries passedUntilEndStepBeforeMyTurn=true when a spell hits stack, override F11
    actionSpy.mockClear()
    passSpy.mockClear()
    setState({ passUntilAffected: true })
    const stackWithF11 = oppTurnGame({
      meFlags: { passedUntilEndStepBeforeMyTurn: true },
      gameFields: {
        stack: {
          'wipe-1': makeCard({ id: 'wipe-1', name: 'Farewell', isAbility: false }),
        },
      },
    })
    handleMessage({
      type: 'event',
      method: 'GAME_SELECT',
      objectId: 'g-affected',
      messageId: 42,
      data: { gameView: stackWithF11, options: {} },
    })
    maybeAutoPass(getState().game!)

    expect(actionSpy).toHaveBeenCalledWith(CANCEL_SKIP_ACTION, 'g-affected')
    expect(passSpy).not.toHaveBeenCalled()
    expect(getState().passUntilAffected).toBe(false)

    // Cancel helper clears active state
    setState({ passUntilAffected: true })
    cancelPassUntilAffected('g-affected')
    expect(getState().passUntilAffected).toBe(false)
  })

  it('never auto-passes when the local player has taken an action and holds priority or a choice prompt is open', () => {
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })
    setSetting('smartStops', true)
    setState({ passUntilAffected: true })

    markLocalPriorityAction(true)
    const afterAct = oppTurnGame()
    selectWindow(afterAct)
    expect(passSpy).not.toHaveBeenCalled()

    // Even with Pass Until Affected off & smartStops on, held local action is never auto-passed
    setState({ passUntilAffected: false })
    selectWindow(oppTurnGame())
    expect(passSpy).not.toHaveBeenCalled()

    // Choice prompt waiting blocks smartStops too
    markLocalPriorityAction(false)
    setState({
      userRequest: { title: 'Choose mode', message: 'Pick one' } as never,
    })
    selectWindow(oppTurnGame())
    expect(passSpy).not.toHaveBeenCalled()
  })
})
