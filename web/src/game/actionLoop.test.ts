import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clampLoopIterations,
  detectRepeatedLoop,
  evaluateLoopSafety,
  hasLoopStateProgressed,
  INITIAL_ACTION_LOOP_STATE,
  loopStateFingerprint,
  MAX_LOOP_ITERATIONS,
  validateLoopSequence,
  type LoopStep,
} from './actionLoop'
import {
  cancelActionLoop,
  handleMessage,
  maybeAutoPass,
  recordLoopAction,
  resetActionLoop,
  setSetting,
  setState,
  startActionLoop,
  toggleLoopRecording,
  getState,
} from '../state/store'
import * as cmds from '../net/commands'
import { resetGameEventOrder } from '../state/gameUtils'
import { describeLoopTargetName, loopPromptSignature } from './actionLoop'
import { makeCard, makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'

const DRUID_ID = 'd0010000-0000-0000-0000-000000000001'
const VIZIER_ID = 'v0010000-0000-0000-0000-000000000002'
const ME_ID = 'me-1'
const OPP_ID = 'opp-1'
const GAME_ID = 'game-loop-1'

let msgSeq = 1

function druidGame(over: {
  mePriority?: boolean
  oppPriority?: boolean
  stackCount?: number
  step?: string
  turn?: number
  playable?: string[]
  greenMana?: number
  gameCycle?: number
} = {}) {
  const druid = makePermanent({ id: DRUID_ID, controllerId: ME_ID, name: 'Devoted Druid' })
  const vizier = makePermanent({ id: VIZIER_ID, controllerId: ME_ID, name: 'Vizier of Remedies' })
  const stack: Record<string, ReturnType<typeof makePermanent>> = {}
  for (let i = 0; i < (over.stackCount ?? 0); i++) {
    stack[`stk-${i}`] = makePermanent({ id: `stk-${i}`, controllerId: ME_ID, name: 'Ability of Devoted Druid' })
  }
  const playable = over.playable ?? []
  return makeGameView({
    myPlayerId: ME_ID,
    turn: over.turn ?? 3,
    phase: over.step ?? 'PRECOMBAT_MAIN',
    step: over.step ?? 'PRECOMBAT_MAIN',
    activePlayerId: ME_ID,
    activePlayerName: 'Alice',
    priorityPlayerName: over.oppPriority ? 'Bob' : 'Alice',
    gameCycle: over.gameCycle ?? 1,
    stack,
    canPlayObjects: playable.length > 0 ? { objects: Object.fromEntries(playable.map((id) => [id, {}])) } : undefined,
    players: [
      makePlayer({
        playerId: ME_ID,
        name: 'Alice',
        controlled: true,
        isActive: true,
        hasPriority: over.mePriority ?? true,
        manaPool: { white: 0, blue: 0, black: 0, red: 0, green: over.greenMana ?? 0, colorless: 0 },
        battlefield: { [DRUID_ID]: druid, [VIZIER_ID]: vizier },
      }),
      makePlayer({
        playerId: OPP_ID,
        name: 'Bob',
        controlled: false,
        isActive: false,
        hasPriority: over.oppPriority ?? false,
        battlefield: {},
      }),
    ],
  })
}

async function flushTimers(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await vi.runOnlyPendingTimersAsync()
    await Promise.resolve()
  }
}

describe('actionLoop pure detection and safety', () => {
  it('detects a repeating multi-step combo cycle while ignoring trivial double pass', () => {
    const tapDruid: LoopStep = { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }
    const untapDruid: LoopStep = { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }
    const resolve: LoopStep = { kind: 'pass', requiresStack: true, label: 'Pass' }

    expect(detectRepeatedLoop([resolve, resolve])).toBeNull()
    expect(detectRepeatedLoop([tapDruid, untapDruid, resolve])).toBeNull()

    const repeated = detectRepeatedLoop([
      resolve,
      tapDruid,
      untapDruid,
      resolve,
      tapDruid,
      untapDruid,
      resolve,
    ])
    expect(repeated).toEqual([tapDruid, untapDruid, resolve])
  })

  it('stops on opponent priority or unexpected choice/decision prompt', () => {
    const step: LoopStep = { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }
    const baseLoop = {
      ...INITIAL_ACTION_LOOP_STATE,
      status: 'running' as const,
      runSteps: [step],
      targetIterations: 166,
      startTurn: 3,
      startStep: 'PRECOMBAT_MAIN',
    }

    const oppTurn = evaluateLoopSafety(baseLoop, {
      gameId: GAME_ID,
      game: druidGame({ mePriority: false, oppPriority: true }),
      feedback: null,
      playableIds: [DRUID_ID],
      userRequest: null,
      rollbackVoteBlocking: false,
      gameEnd: null,
      waitingFor: null,
    })
    expect(oppTurn).toEqual({ kind: 'stop', reason: 'opponent_priority', detail: 'Bob' })

    const askPrompt = evaluateLoopSafety(baseLoop, {
      gameId: GAME_ID,
      game: druidGame(),
      feedback: {
        method: 'GAME_ASK',
        gameId: GAME_ID,
        title: 'Triggered ability',
        message: 'Gain 1 life?',
        mode: 'boolean',
        options: [],
        min: 1,
        max: 1,
      },
      playableIds: [],
      userRequest: null,
      rollbackVoteBlocking: false,
      gameEnd: null,
      waitingFor: null,
    })
    expect(askPrompt).toEqual({ kind: 'stop', reason: 'prompt', detail: 'Gain 1 life?' })
  })

  it('clamps repeat counts between 1 and 10,000,000', () => {
    expect(MAX_LOOP_ITERATIONS).toBe(10_000_000)
    expect(clampLoopIterations(0)).toBe(1)
    expect(clampLoopIterations(-42)).toBe(1)
    expect(clampLoopIterations(Number.NaN)).toBe(1)
    expect(clampLoopIterations(166.9)).toBe(166)
    expect(clampLoopIterations(10_000)).toBe(10_000)
    expect(clampLoopIterations(10_000_000)).toBe(10_000_000)
    expect(clampLoopIterations(10_000_001)).toBe(10_000_000)
    expect(clampLoopIterations(99_999_999)).toBe(10_000_000)
  })

  it('validates repeatable sequences and rejects pass-only, empty, or invalid steps', () => {
    const druid: LoopStep = { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }
    const pass: LoopStep = { kind: 'pass', requiresStack: true, label: 'Pass' }

    expect(validateLoopSequence([])).toEqual({ ok: false, reason: 'non_loopable', detail: 'empty' })
    expect(validateLoopSequence([pass])).toEqual({ ok: false, reason: 'non_loopable', detail: 'pass_only' })
    expect(validateLoopSequence([pass, pass])).toEqual({ ok: false, reason: 'non_loopable', detail: 'pass_only' })
    expect(validateLoopSequence([{ kind: 'uuid', uuid: '   ', label: 'Bad' }])).toEqual({
      ok: false,
      reason: 'non_loopable',
      detail: 'invalid_step',
    })
    expect(
      validateLoopSequence([druid, pass], {
        game: druidGame({ mePriority: true, playable: [DRUID_ID] }),
        playableIds: [DRUID_ID],
      }),
    ).toEqual({ ok: true })
    expect(
      validateLoopSequence([druid], {
        game: druidGame({ mePriority: true, playable: [] }),
        playableIds: [],
      }),
    ).toEqual({ ok: false, reason: 'unavailable', detail: 'Devoted Druid' })
  })

  it('detects observable state progress across mana, counters, life, zones, and tap changes while ignoring cycle counters', () => {
    const base = loopStateFingerprint(druidGame({ greenMana: 0, gameCycle: 1 }))
    const cycleOnly = loopStateFingerprint(druidGame({ greenMana: 0, gameCycle: 99 }))
    const manaGained = loopStateFingerprint(druidGame({ greenMana: 1, gameCycle: 2 }))

    const tappedGame = druidGame({ greenMana: 0 })
    tappedGame.players![0].battlefield[DRUID_ID] = { ...tappedGame.players![0].battlefield[DRUID_ID], tapped: true }
    const tappedFp = loopStateFingerprint(tappedGame)

    const lifeLostGame = druidGame({ greenMana: 0 })
    lifeLostGame.players![1].life = 19
    const lifeFp = loopStateFingerprint(lifeLostGame)

    expect(hasLoopStateProgressed(base, cycleOnly)).toBe(false)
    expect(hasLoopStateProgressed(base, manaGained)).toBe(true)
    expect(hasLoopStateProgressed(base, tappedFp)).toBe(true)
    expect(hasLoopStateProgressed(base, lifeFp)).toBe(true)
  })
})

describe('loopRunner integration with Devoted Druid combo', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    msgSeq = 1
    resetGameEventOrder()
    resetActionLoop()
    setState({
      phase: 'game',
      gameId: GAME_ID,
      game: druidGame({ mePriority: true, playable: [DRUID_ID] }),
      playableIds: [DRUID_ID],
      feedback: null,
      userRequest: null,
      rollbackVote: null,
      gameEnd: null,
      waitingFor: null,
      error: null,
    })
  })

  afterEach(() => {
    cancelActionLoop()
    resetActionLoop()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('repeats a Devoted Druid + Vizier of Remedies loop 166 times in lockstep and completes cleanly', async () => {
    const loopSteps: LoopStep[] = [
      { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' },
      { kind: 'option', method: 'GAME_CHOOSE_ABILITY', optionId: 'ab-mana', optionLabel: '{T}: Add {G}.', label: '{T}: Add {G}.' },
      { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' },
      { kind: 'pass', requiresStack: true, label: 'Pass' },
    ]

    let phaseStep = 0
    let greenMana = 0
    vi.spyOn(cmds, 'sendPlayerUUID').mockImplementation(async () => {
      setTimeout(() => {
        if (phaseStep === 0) {
          phaseStep = 1
          handleMessage({
            type: 'event',
            method: 'GAME_CHOOSE_ABILITY',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: {
              message: 'Choose ability',
              choices: {
                'ab-mana': '{T}: Add {G}.',
                'ab-untap': 'Put a -1/-1 counter on Devoted Druid: Untap Devoted Druid.',
              },
            },
          })
        } else if (phaseStep === 1) {
          phaseStep = 2
          greenMana++
          handleMessage({
            type: 'event',
            method: 'GAME_SELECT',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: {
              gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID], greenMana }),
              options: {},
            },
          })
        } else {
          phaseStep = 3
          handleMessage({
            type: 'event',
            method: 'GAME_SELECT',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: {
              gameView: druidGame({ mePriority: true, stackCount: 1, playable: [], greenMana }),
              options: {},
            },
          })
        }
      }, 0)
      return { type: 'result', action: 'sendPlayerUUID', ok: true }
    })

    vi.spyOn(cmds, 'sendPlayerBoolean').mockImplementation(async () => {
      setTimeout(() => {
        phaseStep = 0
        handleMessage({
          type: 'event',
          method: 'GAME_SELECT',
          objectId: GAME_ID,
          messageId: ++msgSeq,
          data: {
            gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID], greenMana }),
            options: {},
          },
        })
      }, 0)
      return { type: 'result', action: 'sendPlayerBoolean', ok: true }
    })

    startActionLoop(loopSteps, 166)
    expect(getState().actionLoop.status).toBe('running')
    expect(getState().actionLoop.targetIterations).toBe(166)

    for (let tick = 0; tick < 166 * 4 + 10; tick++) {
      if (getState().actionLoop.status !== 'running') break
      await flushTimers(2)
    }

    const finalLoop = getState().actionLoop
    expect(finalLoop.status).toBe('completed')
    expect(finalLoop.completedIterations).toBe(166)
    expect(cmds.sendPlayerBoolean).toHaveBeenCalledTimes(166)
    expect(cmds.sendPlayerUUID).toHaveBeenCalledTimes(166 * 3)
  })

  it('automatically stops if an opponent receives priority mid-loop', async () => {
    const loopSteps: LoopStep[] = [
      { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' },
      { kind: 'pass', requiresStack: true, label: 'Pass' },
    ]

    let sends = 0
    vi.spyOn(cmds, 'sendPlayerUUID').mockImplementation(async () => {
      sends++
      setTimeout(() => {
        handleMessage({
          type: 'event',
          method: 'GAME_SELECT',
          objectId: GAME_ID,
          messageId: ++msgSeq,
          data: {
            gameView: druidGame({ mePriority: true, stackCount: 1, playable: [] }),
            options: {},
          },
        })
      }, 0)
      return { type: 'result', action: 'sendPlayerUUID', ok: true }
    })
    vi.spyOn(cmds, 'sendPlayerBoolean').mockImplementation(async () => {
      setTimeout(() => {
        if (sends >= 2) {
          handleMessage({
            type: 'event',
            method: 'GAME_UPDATE',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: { gameView: druidGame({ mePriority: false, oppPriority: true, stackCount: 1, greenMana: sends }) },
          })
        } else {
          handleMessage({
            type: 'event',
            method: 'GAME_SELECT',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: {
              gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID], greenMana: sends }),
              options: {},
            },
          })
        }
      }, 0)
      return { type: 'result', action: 'sendPlayerBoolean', ok: true }
    })

    startActionLoop(loopSteps, 166)
    for (let i = 0; i < 20; i++) {
      if (getState().actionLoop.status !== 'running') break
      await flushTimers(2)
    }

    const after = getState().actionLoop
    expect(after.status).toBe('stopped')
    expect(after.stopReason).toBe('opponent_priority')
    expect(after.stopDetail).toBe('Bob')
    expect(after.completedIterations).toBeLessThan(166)
  })

  it('automatically stops if a choice or decision prompt appears mid-loop', async () => {
    const loopSteps: LoopStep[] = [
      { kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' },
      { kind: 'pass', requiresStack: true, label: 'Pass' },
    ]

    vi.spyOn(cmds, 'sendPlayerUUID').mockImplementation(async () => {
      setTimeout(() => {
        handleMessage({
          type: 'event',
          method: 'GAME_ASK',
          objectId: GAME_ID,
          messageId: ++msgSeq,
          data: { message: 'Pay {1} for Rhystic Study?' },
        })
      }, 0)
      return { type: 'result', action: 'sendPlayerUUID', ok: true }
    })

    startActionLoop(loopSteps, 50)
    await flushTimers(5)

    const after = getState().actionLoop
    expect(after.status).toBe('stopped')
    expect(after.stopReason).toBe('prompt')
    expect(getState().feedback?.message).toContain('Rhystic Study')
  })

  it('supports recording actions manually and cancelling a running loop', async () => {
    vi.spyOn(cmds, 'sendPlayerUUID').mockResolvedValue({ type: 'result', action: 'sendPlayerUUID', ok: true })

    recordLoopAction({ kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' })
    expect(getState().actionLoop.recentActions).toHaveLength(1)

    startActionLoop([{ kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }], 25_000_000)
    expect(getState().actionLoop.targetIterations).toBe(10_000_000)
    await flushTimers(2)
    expect(getState().actionLoop.status).toBe('running')

    cancelActionLoop()
    expect(getState().actionLoop.status).toBe('cancelled')
    expect(getState().actionLoop.awaitingServer).toBe(false)
  })

  it('rejects non-loopable sequences and never auto-passes priority on halt', async () => {
    setSetting('smartStops', true)
    const uuidSpy = vi.spyOn(cmds, 'sendPlayerUUID').mockResolvedValue({ type: 'result', action: 'sendPlayerUUID', ok: true })
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    startActionLoop([{ kind: 'pass', requiresStack: false, label: 'Pass' }], 50)
    await flushTimers(3)

    expect(getState().actionLoop.status).toBe('stopped')
    expect(getState().actionLoop.stopReason).toBe('non_loopable')
    expect(uuidSpy).not.toHaveBeenCalled()
    expect(passSpy).not.toHaveBeenCalled()

    // Receiving a fresh priority window after halt must not auto-pass while stop notice is active.
    const nextPriority = druidGame({ mePriority: true, playable: [DRUID_ID] })
    setState({ game: nextPriority, priorityRequest: nextPriority })
    maybeAutoPass(nextPriority)
    expect(passSpy).not.toHaveBeenCalled()
  })

  it('stops immediately with no_progress when an iteration makes no observable state change and does not auto-pass', async () => {
    setSetting('smartStops', true)
    let cycle = 1
    const uuidSpy = vi.spyOn(cmds, 'sendPlayerUUID').mockImplementation(async () => {
      setTimeout(() => {
        handleMessage({
          type: 'event',
          method: 'GAME_SELECT',
          objectId: GAME_ID,
          messageId: ++msgSeq,
          data: {
            // Even when gameCycle bumps, mana/counters/life/zones/tapped state are identical -> stalled loop.
            gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID], greenMana: 0, gameCycle: ++cycle }),
            options: {},
          },
        })
      }, 0)
      return { type: 'result', action: 'sendPlayerUUID', ok: true }
    })
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    startActionLoop([{ kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }], 100)
    await flushTimers(6)

    const after = getState().actionLoop
    expect(after.status).toBe('stopped')
    expect(after.stopReason).toBe('no_progress')
    expect(after.completedIterations).toBe(0)
    expect(uuidSpy).toHaveBeenCalledTimes(1)

    maybeAutoPass(getState().game!)
    expect(passSpy).not.toHaveBeenCalled()
  })

  it('stops on rejected server action and never auto-passes priority', async () => {
    setSetting('smartStops', true)
    vi.spyOn(cmds, 'sendPlayerUUID').mockResolvedValue({
      type: 'result',
      action: 'sendPlayerUUID',
      ok: false,
      error: 'Illegal activation',
    })
    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockResolvedValue({ type: 'result', action: 'sendPlayerBoolean', ok: true })

    startActionLoop([{ kind: 'uuid', uuid: DRUID_ID, label: 'Devoted Druid' }], 10)
    await flushTimers(4)

    const after = getState().actionLoop
    expect(after.status).toBe('stopped')
    expect(after.stopReason).toBe('error')
    expect(after.stopDetail).toBe('Illegal activation')
    expect(after.completedIterations).toBe(0)

    const liveGame = getState().game!
    setState({ priorityRequest: liveGame })
    maybeAutoPass(liveGame)
    expect(passSpy).not.toHaveBeenCalled()
  })

  it('replays repeatable target and choice loops (Walking Ballista + Heliod) for 29 iterations and stops cleanly on completion, unexpected prompts, invalid targets, or opponent priority', async () => {
    const BALLISTA_ID = 'ballista-1'
    const OPP_ID = 'opp-1'
    const ME_ID = 'me-1'
    const G_COMBO = 'game-ballista-heliod'

    let myLife = 40
    let oppLife = 40
    let ballistaCounters = 2
    let phaseStage: 'idle' | 'ability' | 'dmg_target' | 'dmg_stack' | 'heliod_target' | 'heliod_stack' = 'idle'
    let oppInterceptAt: number | null = null
    let unexpectedPromptAt: number | null = null
    let illegalTargetAt: number | null = null
    let damageDispatched = 0
    let msgSeq = 100

    const comboGame = (mePriority: boolean, oppPriority: boolean, stackCount: number, playable: string[] = []) =>
      makeGameView({
        myPlayerId: ME_ID,
        turn: 7,
        phase: 'PRECOMBAT_MAIN',
        step: 'PRECOMBAT_MAIN',
        activePlayerId: ME_ID,
        activePlayerName: 'Alice',
        priorityPlayerName: oppPriority ? 'Bob' : 'Alice',
        canPlayObjects: playable.length > 0
          ? { objects: Object.fromEntries(playable.map((id) => [id, { other: [{ id: 'ab-ping', value: 'Ping' }] }])) }
          : undefined,
        stack: stackCount > 0
          ? { [`stk-${stackCount}`]: makeCard({ id: `stk-${stackCount}`, name: 'Ability', isAbility: true }) }
          : {},
        players: [
          makePlayer({
            playerId: ME_ID,
            name: 'Alice',
            life: myLife,
            controlled: true,
            isActive: true,
            hasPriority: mePriority,
            battlefield: {
              [BALLISTA_ID]: makePermanent({
                id: BALLISTA_ID,
                controllerId: ME_ID,
                name: 'Walking Ballista',
                counters: [{ name: '+1/+1', count: ballistaCounters }],
              }),
            },
          }),
          makePlayer({
            playerId: OPP_ID,
            name: 'Bob',
            life: oppLife,
            controlled: false,
            hasPriority: oppPriority,
          }),
        ],
      })

    const emitSelect = (view: ReturnType<typeof comboGame>, playable: string[]) => {
      setTimeout(() => {
        handleMessage({
          type: 'event',
          method: 'GAME_SELECT',
          objectId: G_COMBO,
          messageId: ++msgSeq,
          data: {
            gameView: view,
            options: Object.fromEntries(playable.map((id) => [id, true])),
          },
        })
      }, 0)
    }

    const emitPrompt = (method: string, message: string, options: Record<string, string>) => {
      setTimeout(() => {
        handleMessage({
          type: 'event',
          method,
          objectId: G_COMBO,
          messageId: ++msgSeq,
          data: {
            gameId: G_COMBO,
            message,
            ...(method === 'GAME_CHOOSE_ABILITY'
              ? { choices: options }
              : { targets: Object.keys(options), options: { possibleTargets: Object.keys(options) } }),
          },
        })
      }, 0)
    }

    vi.spyOn(cmds, 'sendPlayerUUID').mockImplementation(async (uuid) => {
      if (uuid === BALLISTA_ID && phaseStage === 'idle') {
        phaseStage = 'ability'
        emitPrompt('GAME_CHOOSE_ABILITY', 'Choose ability of Walking Ballista', {
          'ab-ping': 'Remove a +1/+1 counter from Walking Ballista: Deal 1 damage to any target.',
          'ab-pump': '{4}: Put a +1/+1 counter on Walking Ballista.',
        })
      } else if (uuid === 'ab-ping' && phaseStage === 'ability') {
        phaseStage = 'dmg_target'
        const targets: Record<string, string> = illegalTargetAt !== null && damageDispatched + 1 >= illegalTargetAt
          ? { [ME_ID]: 'Alice' } // Bob gained hexproof / illegal
          : { [OPP_ID]: 'Bob', [ME_ID]: 'Alice' }
        emitPrompt('GAME_TARGET', 'Select damage target', targets)
      } else if (uuid === OPP_ID && phaseStage === 'dmg_target') {
        damageDispatched++
        if (unexpectedPromptAt !== null && damageDispatched === unexpectedPromptAt) {
          emitPrompt('GAME_TARGET', 'Select card to discard', { [ME_ID]: 'Alice' })
          return { type: 'result', action: 'sendPlayerUUID', ok: true }
        }
        ballistaCounters--
        phaseStage = 'dmg_stack'
        emitSelect(comboGame(true, false, 1), [])
      } else if (uuid === BALLISTA_ID && phaseStage === 'heliod_target') {
        phaseStage = 'heliod_stack'
        emitSelect(comboGame(true, false, 1), [])
      }
      return { type: 'result', action: 'sendPlayerUUID', ok: true }
    })

    vi.spyOn(cmds, 'sendPlayerBoolean').mockImplementation(async () => {
      if (phaseStage === 'dmg_stack') {
        oppLife--
        myLife++
        phaseStage = 'heliod_target'
        emitPrompt('GAME_TARGET', 'Put a +1/+1 counter on target creature', {
          [BALLISTA_ID]: 'Walking Ballista',
        })
      } else if (phaseStage === 'heliod_stack') {
        ballistaCounters++
        phaseStage = 'idle'
        if (oppInterceptAt !== null && damageDispatched >= oppInterceptAt) {
          emitSelect(comboGame(false, true, 0, []), [])
        } else {
          emitSelect(comboGame(true, false, 0, [BALLISTA_ID]), [BALLISTA_ID])
        }
      }
      return { type: 'result', action: 'sendPlayerBoolean', ok: true }
    })

    const initial = comboGame(true, false, 0)
    setState({
      phase: 'game',
      gameId: G_COMBO,
      game: initial,
      playableIds: [BALLISTA_ID],
      feedback: null,
      userRequest: null,
      gameEnd: null,
    })

    // Verify helper target naming & prompt signature
    expect(describeLoopTargetName(initial, null, OPP_ID)).toBe('Bob')
    expect(
      loopPromptSignature({ message: 'Select damage target', title: 'Choose target' }),
    ).toBe('select damage target')

    const comboSteps: LoopStep[] = [
      { kind: 'uuid', uuid: BALLISTA_ID, label: 'Walking Ballista' },
      {
        kind: 'option',
        method: 'GAME_CHOOSE_ABILITY',
        optionId: 'ab-ping',
        optionLabel: 'Remove a +1/+1 counter from Walking Ballista: Deal 1 damage to any target.',
        promptKey: 'choose ability of walking ballista',
        label: 'Remove counter: 1 dmg',
      },
      {
        kind: 'target',
        method: 'GAME_TARGET',
        targetId: OPP_ID,
        targetLabel: 'Bob',
        promptKey: 'select damage target',
        label: 'Bob',
      },
      { kind: 'pass', requiresStack: true, label: 'Pass' },
      {
        kind: 'target',
        method: 'GAME_TARGET',
        targetId: BALLISTA_ID,
        targetLabel: 'Walking Ballista',
        promptKey: 'put a +1/+1 counter on target creature',
        label: 'Walking Ballista',
      },
      { kind: 'pass', requiresStack: true, label: 'Pass' },
    ]

    // Record cycle check
    toggleLoopRecording()
    for (const st of comboSteps) recordLoopAction(st)
    toggleLoopRecording()
    expect(getState().actionLoop.recordedSteps).toHaveLength(6)

    // 1. Run 29 iterations cleanly -> deals 29 damage (40 -> 11) and completes
    startActionLoop(comboSteps, 29)
    await flushTimers(29 * 14 + 20)
    expect(getState().actionLoop).toMatchObject({ status: 'completed', stopReason: null, stopDetail: null, completedIterations: 29 })
    expect(oppLife).toBe(11)
    expect(myLife).toBe(69)
    expect(ballistaCounters).toBe(2)

    // 2. Stops on opponent priority mid-loop
    oppLife = 40
    myLife = 40
    damageDispatched = 0
    phaseStage = 'idle'
    oppInterceptAt = 3
    setState({ game: comboGame(true, false, 0, [BALLISTA_ID]), playableIds: [BALLISTA_ID], feedback: null })
    startActionLoop(comboSteps, 29)
    await flushTimers(60)
    expect(getState().actionLoop.status).toBe('stopped')
    expect(getState().actionLoop.stopReason).toBe('opponent_priority')
    expect(getState().actionLoop.completedIterations).toBe(3)

    // 3. Stops on unexpected prompt mismatch
    oppInterceptAt = null
    unexpectedPromptAt = 2
    damageDispatched = 0
    phaseStage = 'idle'
    setState({ game: comboGame(true, false, 0, [BALLISTA_ID]), playableIds: [BALLISTA_ID], feedback: null })
    startActionLoop(comboSteps, 29)
    await flushTimers(50)
    expect(getState().actionLoop.status).toBe('stopped')
    expect(getState().actionLoop.stopReason).toBe('prompt')

    // 4. Stops when recorded target becomes illegal / missing from target options
    unexpectedPromptAt = null
    illegalTargetAt = 2
    damageDispatched = 0
    phaseStage = 'idle'
    setState({ game: comboGame(true, false, 0, [BALLISTA_ID]), playableIds: [BALLISTA_ID], feedback: null })
    startActionLoop(comboSteps, 29)
    await flushTimers(50)
    expect(getState().actionLoop.status).toBe('stopped')
    expect(getState().actionLoop.stopReason).toBe('unavailable')

    // Verify no auto-pass runs on stopped/completed states even with smartStops & passUntilAffected
    const noAutoPassSpy = vi.spyOn(cmds, 'sendPlayerBoolean')
    noAutoPassSpy.mockClear()
    setSetting('smartStops', true)
    setState({ passUntilAffected: true, priorityRequest: getState().game })
    maybeAutoPass(getState().game!)
    expect(noAutoPassSpy).not.toHaveBeenCalled()
  })

  it('replays multi-target selections and reordered string choices across cycles, cancelling or stopping on completion/prompts without auto-passing priority', async () => {
    const ACT_ID = 'perm-source-1'
    const T1_ID = 'perm-target-1'
    const T2_ID = 'perm-target-2'
    const ME_ID = 'me-1'
    const OPP_ID = 'opp-1'
    const G_MULTI = 'game-multi-choice'
    let msgId = 500
    let counters = 0
    let stage: 'idle' | 'choice' | 'multi_target' | 'stack' = 'idle'

    const multiGame = (mePriority: boolean, stackCount: number, hasT2 = true) =>
      makeGameView({
        myPlayerId: ME_ID,
        turn: 5,
        phase: 'PRECOMBAT_MAIN',
        step: 'PRECOMBAT_MAIN',
        activePlayerId: ME_ID,
        activePlayerName: 'Alice',
        priorityPlayerName: 'Alice',
        canPlayObjects: stackCount === 0
          ? { objects: { [ACT_ID]: { other: [{ id: 'ab-1', value: 'Activate' }] } } }
          : undefined,
        stack: stackCount > 0 ? { s1: makeCard({ id: 's1', name: 'Ability', isAbility: true }) } : {},
        players: [
          makePlayer({
            playerId: ME_ID,
            name: 'Alice',
            life: 40,
            controlled: true,
            isActive: true,
            hasPriority: mePriority,
            battlefield: {
              [ACT_ID]: makePermanent({
                id: ACT_ID,
                controllerId: ME_ID,
                name: 'Archon Combo Engine',
                counters: [{ name: '+1/+1', count: counters }],
              }),
              [T1_ID]: makePermanent({ id: T1_ID, controllerId: ME_ID, name: 'Target One' }),
              ...(hasT2 ? { [T2_ID]: makePermanent({ id: T2_ID, controllerId: ME_ID, name: 'Target Two' }) } : null),
            },
          }),
          makePlayer({ playerId: OPP_ID, name: 'Bob', life: 40, controlled: false, hasPriority: false }),
        ],
      })

    const sentTargets: string[] = []
    const sentChoices: string[] = []
    let dropTargetAt = 999
    let iterationsSeen = 0
    let stallAtPromptAfterFinal = false

    const uuidSpy = vi.spyOn(cmds, 'sendPlayerUUID').mockImplementation(async (id) => {
      if (id === ACT_ID && stage === 'idle') {
        stage = 'choice'
        const shuffledChoices = iterationsSeen % 2 === 0 ? ['White', 'Green'] : ['Green', 'White']
        setTimeout(() => {
          handleMessage({
            type: 'event',
            method: 'GAME_CHOOSE_CHOICE',
            objectId: G_MULTI,
            messageId: ++msgId,
            data: {
              gameId: G_MULTI,
              choice: { message: 'Choose a color', choices: shuffledChoices },
            },
          })
        }, 0)
      } else if (stage === 'multi_target') {
        sentTargets.push(id ?? '')
        if (sentTargets.length % 2 === 0) {
          stage = 'stack'
          setTimeout(() => {
            handleMessage({
              type: 'event',
              method: 'GAME_SELECT',
              objectId: G_MULTI,
              messageId: ++msgId,
              data: { gameView: multiGame(true, 1, iterationsSeen + 1 < dropTargetAt), options: {} },
            })
          }, 0)
        }
      }
      return { type: 'result', action: 'sendPlayerUUID', ok: true }
    })

    vi.spyOn(cmds, 'sendPlayerString').mockImplementation(async (val) => {
      sentChoices.push(val ?? '')
      if (stage === 'choice') {
        stage = 'multi_target'
        const hasT2 = iterationsSeen + 1 < dropTargetAt
        const targets = hasT2 ? [T1_ID, T2_ID] : [T1_ID]
        setTimeout(() => {
          handleMessage({
            type: 'event',
            method: 'GAME_TARGET',
            objectId: G_MULTI,
            messageId: ++msgId,
            data: {
              gameId: G_MULTI,
              message: 'Choose two target creatures',
              min: 2,
              max: 2,
              targets,
              options: { possibleTargets: targets },
            },
          })
        }, 0)
      }
      return { type: 'result', action: 'sendPlayerString', ok: true }
    })

    const passSpy = vi.spyOn(cmds, 'sendPlayerBoolean').mockImplementation(async () => {
      if (stage === 'stack') {
        counters++
        iterationsSeen++
        stage = 'idle'
        setTimeout(() => {
          if (stallAtPromptAfterFinal && iterationsSeen === 2) {
            handleMessage({
              type: 'event',
              method: 'GAME_ASK',
              objectId: G_MULTI,
              messageId: ++msgId,
              data: { gameId: G_MULTI, question: 'Pay {1}?', message: 'Pay {1}?' },
            })
          } else {
            handleMessage({
              type: 'event',
              method: 'GAME_SELECT',
              objectId: G_MULTI,
              messageId: ++msgId,
              data: { gameView: multiGame(true, 0, iterationsSeen + 1 <= dropTargetAt), options: {} },
            })
          }
        }, 0)
      }
      return { type: 'result', action: 'sendPlayerBoolean', ok: true }
    })

    const init = multiGame(true, 0)
    setState({ phase: 'game', gameId: G_MULTI, game: init, playableIds: [ACT_ID], feedback: null, userRequest: null, gameEnd: null })

    const steps: LoopStep[] = [
      { kind: 'uuid', uuid: ACT_ID, label: 'Archon Combo Engine' },
      {
        kind: 'option',
        method: 'GAME_CHOOSE_CHOICE',
        optionId: '1',
        optionValue: 'Green',
        optionLabel: 'Green',
        promptKey: 'choose a color',
        label: 'Green',
      },
      {
        kind: 'target',
        method: 'GAME_TARGET',
        targetId: T1_ID,
        targetIds: [T1_ID, T2_ID],
        targetLabel: 'Target One, Target Two',
        promptKey: 'choose two target creatures',
        label: 'Target One, Target Two',
      },
      { kind: 'pass', requiresStack: true, label: 'Pass' },
    ]

    // 1. Runs 3 iterations reusing shuffled string choice + both multi-targets -> completes cleanly & never auto-passes
    startActionLoop(steps, 3)
    await flushTimers(50)
    expect(getState().actionLoop).toMatchObject({ status: 'completed', completedIterations: 3, stopReason: null })
    expect(sentChoices).toEqual(['Green', 'Green', 'Green'])
    expect(sentTargets).toEqual([T1_ID, T2_ID, T1_ID, T2_ID, T1_ID, T2_ID])

    passSpy.mockClear()
    setSetting('smartStops', true)
    setState({ priorityRequest: getState().game })
    maybeAutoPass(getState().game!)
    expect(passSpy).not.toHaveBeenCalled()

    // 2. If second target becomes illegal mid-loop -> stops cleanly with 'unavailable' and zero auto-pass
    sentChoices.length = 0
    sentTargets.length = 0
    iterationsSeen = 0
    dropTargetAt = 2
    stage = 'idle'
    setState({ game: multiGame(true, 0), playableIds: [ACT_ID], feedback: null })
    startActionLoop(steps, 5)
    await flushTimers(40)
    expect(getState().actionLoop).toMatchObject({ status: 'stopped', stopReason: 'unavailable' })
    passSpy.mockClear()
    maybeAutoPass(getState().game!)
    expect(passSpy).not.toHaveBeenCalled()

    // 3. Player cancels active loop -> status 'cancelled' and no auto-pass
    dropTargetAt = 999
    iterationsSeen = 0
    stage = 'idle'
    uuidSpy.mockClear()
    passSpy.mockClear()
    setState({ game: multiGame(true, 0), playableIds: [ACT_ID], feedback: null })
    startActionLoop(steps, 10)
    cancelActionLoop()
    await flushTimers(10)
    expect(getState().actionLoop.status).toBe('cancelled')
    expect(uuidSpy).not.toHaveBeenCalled()
    maybeAutoPass(getState().game!)
    expect(passSpy).not.toHaveBeenCalled()

    // 4. Unexpected prompt arriving at target iteration count stops with 'prompt' instead of 'completed'
    stallAtPromptAfterFinal = true
    iterationsSeen = 0
    stage = 'idle'
    setState({ game: multiGame(true, 0), playableIds: [ACT_ID], feedback: null })
    startActionLoop(steps, 2)
    await flushTimers(40)
    expect(getState().actionLoop).toMatchObject({ status: 'stopped', stopReason: 'prompt' })
    expect(getState().feedback?.method).toBe('GAME_ASK')
    passSpy.mockClear()
    maybeAutoPass(getState().game!)
    expect(passSpy).not.toHaveBeenCalled()
  })
})
