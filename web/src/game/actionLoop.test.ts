import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clampLoopIterations,
  detectRepeatedLoop,
  evaluateLoopSafety,
  INITIAL_ACTION_LOOP_STATE,
  MAX_LOOP_ITERATIONS,
  type LoopStep,
} from './actionLoop'
import {
  cancelActionLoop,
  handleMessage,
  recordLoopAction,
  resetActionLoop,
  setState,
  startActionLoop,
  getState,
} from '../state/store'
import * as cmds from '../net/commands'
import { resetGameEventOrder } from '../state/gameUtils'
import { makeGameView, makePermanent, makePlayer } from '../__fixtures__/gameViews'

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
    stack,
    canPlayObjects: playable.length > 0 ? { objects: Object.fromEntries(playable.map((id) => [id, {}])) } : undefined,
    players: [
      makePlayer({
        playerId: ME_ID,
        name: 'Alice',
        controlled: true,
        isActive: true,
        hasPriority: over.mePriority ?? true,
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
          handleMessage({
            type: 'event',
            method: 'GAME_SELECT',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: {
              gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID] }),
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
              gameView: druidGame({ mePriority: true, stackCount: 1, playable: [] }),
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
            gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID] }),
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
            data: { gameView: druidGame({ mePriority: false, oppPriority: true, stackCount: 1 }) },
          })
        } else {
          handleMessage({
            type: 'event',
            method: 'GAME_SELECT',
            objectId: GAME_ID,
            messageId: ++msgSeq,
            data: {
              gameView: druidGame({ mePriority: true, stackCount: 0, playable: [DRUID_ID] }),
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
})
