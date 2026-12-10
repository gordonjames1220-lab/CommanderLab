import * as cmds from '../net/commands'
import { clearFeedback } from './actions'
import { getState, setState } from './state'
import { isRollbackVoteBlocking } from './rollbackVote'
import {
  clampLoopIterations,
  detectUnexpectedStackEvent,
  evaluateLoopSafety,
  findOpponentPriorityName,
  hasLoopStateProgressed,
  INITIAL_ACTION_LOOP_STATE,
  loopStateFingerprint,
  MAX_LOOP_HISTORY,
  MAX_RECORDED_LOOP_STEPS,
  observeCycleStack,
  OPPONENT_HOLD_PRIORITY_TIMEOUT_MS,
  validateLoopSequence,
  type ActionLoopState,
  type ActionLoopStopReason,
  type LoopSafetyContext,
  type LoopStep,
} from '../game/actionLoop'
import type { FeedbackOption, FeedbackPrompt } from '../game/feedback'

let runToken = 0
let loopTimer: ReturnType<typeof setTimeout> | null = null
let opponentHoldTimer: ReturnType<typeof setTimeout> | null = null
let opponentHoldName: string | null = null

const PROMPT_EVENT_METHODS = new Set([
  'GAME_ASK',
  'GAME_TARGET',
  'GAME_GET_AMOUNT',
  'GAME_GET_MULTI_AMOUNT',
  'GAME_CHOOSE_ABILITY',
  'GAME_CHOOSE_CHOICE',
  'GAME_CHOOSE_CARDS',
  'GAME_SELECT_CARDS',
  'GAME_SELECT_TARGETS',
  'GAME_CHOOSE_PILE',
  'GAME_CHOOSE_MODE',
  'GAME_CHOOSE_ONE',
  'GAME_SELECT_PLAYER',
  'GAME_TARGET_PLAYER',
  'GAME_CHOOSE_CARDS_ORDER',
  'GAME_PLAY_MANA',
  'GAME_PLAY_XMANA',
  'USER_REQUEST_DIALOG',
])

function clearScheduledTick(): void {
  if (loopTimer !== null) {
    clearTimeout(loopTimer)
    loopTimer = null
  }
}

function clearOpponentHoldTimer(): void {
  if (opponentHoldTimer !== null) {
    clearTimeout(opponentHoldTimer)
    opponentHoldTimer = null
  }
  opponentHoldName = null
}

function syncOpponentHoldTimer(token: number, oppName: string | null): void {
  if (!oppName) {
    clearOpponentHoldTimer()
    return
  }
  if (opponentHoldName === oppName && opponentHoldTimer !== null) return
  clearOpponentHoldTimer()
  opponentHoldName = oppName
  opponentHoldTimer = setTimeout(() => {
    opponentHoldTimer = null
    opponentHoldName = null
    if (token !== runToken || getState().actionLoop.status !== 'running') return
    stopActionLoop('opponent_priority', oppName)
  }, OPPONENT_HOLD_PRIORITY_TIMEOUT_MS)
}

function patchActionLoop(partial: Partial<ActionLoopState>): void {
  const prev = getState().actionLoop
  setState({ actionLoop: { ...prev, ...partial } })
}

function buildSafetyContext(s = getState()): LoopSafetyContext {
  return {
    gameId: s.gameId,
    game: s.game,
    feedback: s.feedback,
    playableIds: s.playableIds,
    userRequest: s.userRequest,
    rollbackVoteBlocking: isRollbackVoteBlocking(s.rollbackVote),
    gameEnd: s.gameEnd,
    waitingFor: s.waitingFor,
  }
}

function stopActionLoop(reason: ActionLoopStopReason, detail: string | null = null): void {
  runToken++
  clearScheduledTick()
  clearOpponentHoldTimer()
  const status = reason === 'cancelled' ? 'cancelled' : 'stopped'
  patchActionLoop({
    status,
    stopReason: reason === 'cancelled' ? null : reason,
    stopDetail: reason === 'cancelled' ? null : detail,
    awaitingServer: false,
    iterationBaseline: null,
  })
}

function scheduleLoopTick(token: number): void {
  clearScheduledTick()
  loopTimer = setTimeout(() => {
    loopTimer = null
    void dispatchNextLoopStep(token)
  }, 0)
}

async function dispatchOptionValue(
  option: FeedbackOption,
  mode: FeedbackPrompt['mode'],
  gameId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (mode === 'boolean') return cmds.sendPlayerBoolean(option.value === 'true', gameId)
  if (mode === 'string') return cmds.sendPlayerString(option.value, gameId)
  return cmds.sendPlayerUUID(option.value || option.id, gameId)
}

async function dispatchNextLoopStep(token: number): Promise<void> {
  if (token !== runToken) return
  const s = getState()
  const loop = s.actionLoop
  if (loop.status !== 'running' || loop.awaitingServer) return

  if (loop.stepIndex === 0 && loop.iterationBaseline !== null) {
    if (!hasLoopStateProgressed(loop.iterationBaseline, loopStateFingerprint(s.game))) {
      patchActionLoop({ completedIterations: Math.max(0, loop.completedIterations - 1) })
      stopActionLoop('no_progress', null)
      return
    }
    patchActionLoop({ iterationBaseline: null })
  }

  if (loop.completedIterations >= loop.targetIterations) {
    runToken++
    clearScheduledTick()
    clearOpponentHoldTimer()
    patchActionLoop({ status: 'completed', awaitingServer: false, stopReason: null, stopDetail: null, iterationBaseline: null })
    return
  }

  const safety = evaluateLoopSafety(loop, buildSafetyContext(s))

  if (safety.kind === 'wait') {
    syncOpponentHoldTimer(token, findOpponentPriorityName(s.game, s.waitingFor))
    return
  }
  clearOpponentHoldTimer()
  if (safety.kind === 'stop') {
    stopActionLoop(safety.reason, safety.detail)
    return
  }

  const me = s.game?.players?.find((p) => p.controlled)
  const observed = observeCycleStack(loop, s.game, me)
  if (observed) {
    patchActionLoop(observed)
  }

  const gameId = s.gameId!
  const prevCompleted = loop.completedIterations
  const nextIdx = loop.stepIndex + 1
  const finishedIter = nextIdx >= loop.runSteps.length
  const nextCompleted = finishedIter ? prevCompleted + 1 : prevCompleted
  const wrappedIdx = finishedIter ? 0 : nextIdx
  const baseline = loop.stepIndex === 0 ? loopStateFingerprint(s.game) : loop.iterationBaseline

  patchActionLoop({
    awaitingServer: true,
    stepIndex: wrappedIdx,
    completedIterations: nextCompleted,
    iterationBaseline: baseline,
  })

  const { action } = safety
  const answeredFeedback = s.feedback
  let result: { ok: boolean; error?: string } = { ok: true }
  try {
    if (action.kind === 'uuid') {
      result = await cmds.sendPlayerUUID(action.uuid, gameId)
    } else if (action.kind === 'pass' || action.kind === 'finish_prompt') {
      result = await cmds.sendPlayerBoolean(false, gameId)
    } else if (action.kind === 'target') {
      const targets = action.options?.length ? action.options : [action.option]
      for (const opt of targets) {
        if (token !== runToken || getState().actionLoop.status !== 'running') return
        result = await cmds.sendPlayerUUID(opt.value || opt.id, gameId)
        if (!result.ok) break
      }
    } else {
      const opts = action.options?.length ? action.options : [action.option]
      for (const opt of opts) {
        if (token !== runToken || getState().actionLoop.status !== 'running') return
        result = await dispatchOptionValue(opt, action.mode, gameId)
        if (!result.ok) break
      }
    }
  } catch (err) {
    if (token !== runToken) return
    patchActionLoop({ completedIterations: prevCompleted })
    stopActionLoop('error', err instanceof Error ? err.message : null)
    return
  }

  if (token !== runToken) return
  const after = getState().actionLoop
  if (after.status !== 'running') return

  if (!result.ok) {
    patchActionLoop({ completedIterations: prevCompleted })
    stopActionLoop('error', result.error ?? null)
    return
  }

  if (
    (action.kind === 'option' || action.kind === 'target' || action.kind === 'finish_prompt') &&
    answeredFeedback &&
    getState().feedback === answeredFeedback
  ) {
    clearFeedback()
  }
}

export function setLoopPanelOpen(open: boolean): void {
  patchActionLoop({ panelOpen: open })
}

export function dismissLoopStopNotice(): void {
  const loop = getState().actionLoop
  if (loop.status === 'stopped' || loop.status === 'completed' || loop.status === 'cancelled') {
    patchActionLoop({ status: 'idle', stopReason: null, stopDetail: null })
  }
}

export function toggleLoopRecording(): void {
  const s = getState()
  const loop = s.actionLoop
  if (loop.status === 'running') return
  const nextRecording = !loop.recording
  patchActionLoop({
    recording: nextRecording,
    ...(nextRecording
      ? {
          recordedSteps: [],
          recentGameId: s.gameId,
          recentTurn: s.game?.turn ?? null,
          status: 'idle',
          stopReason: null,
          stopDetail: null,
        }
      : null),
  })
}

export function setRecordedLoopSteps(steps: LoopStep[]): void {
  if (getState().actionLoop.status === 'running') return
  patchActionLoop({
    recordedSteps: steps.slice(0, MAX_RECORDED_LOOP_STEPS),
    recording: false,
    status: 'idle',
    stopReason: null,
    stopDetail: null,
    iterationBaseline: null,
  })
}

export function clearRecordedLoop(): void {
  if (getState().actionLoop.status === 'running') return
  patchActionLoop({
    recording: false,
    recordedSteps: [],
    status: 'idle',
    stopReason: null,
    stopDetail: null,
  })
}

export function recordLoopAction(step: LoopStep): void {
  const s = getState()
  const loop = s.actionLoop
  if (loop.status === 'running') return

  const curGameId = s.gameId
  const curTurn = s.game?.turn ?? null
  const resetContext = curGameId !== loop.recentGameId || curTurn !== loop.recentTurn
  const baseRecent = resetContext ? [] : loop.recentActions
  const baseRecorded = resetContext && !loop.recording ? [] : loop.recordedSteps

  patchActionLoop({
    recentGameId: curGameId,
    recentTurn: curTurn,
    recentActions: [...baseRecent, step].slice(-MAX_LOOP_HISTORY),
    ...(loop.recording
      ? { recordedSteps: [...baseRecorded, step].slice(0, MAX_RECORDED_LOOP_STEPS) }
      : resetContext
        ? { recordedSteps: [] }
        : null),
  })
}

export function startActionLoop(steps: readonly LoopStep[], iterations: number): void {
  const s = getState()
  const me = s.game?.players?.find((p) => p.controlled)
  if (!s.gameId || !s.game || !me) return

  runToken++
  const token = runToken
  clearScheduledTick()
  clearOpponentHoldTimer()

  const preExistingStackIds = Object.keys(s.game.stack ?? {})
  const clamped = clampLoopIterations(iterations)
  const validation = validateLoopSequence(steps, buildSafetyContext(s))
  if (!validation.ok) {
    patchActionLoop({
      recording: false,
      status: 'stopped',
      runSteps: [...steps],
      targetIterations: clamped,
      completedIterations: 0,
      stepIndex: 0,
      startTurn: s.game.turn,
      startStep: s.game.step ?? null,
      stopReason: validation.reason,
      stopDetail: validation.detail,
      awaitingServer: false,
      iterationBaseline: null,
      preExistingStackIds,
      expectedStackSignatures: [],
      maxCycleStackCount: 0,
      cycleLearned: false,
      panelOpen: false,
    })
    return
  }

  if (s.passUntilAffected) {
    setState({ passUntilAffected: false })
  }

  patchActionLoop({
    recording: false,
    recordedSteps: [...steps],
    status: 'running',
    runSteps: [...steps],
    targetIterations: clamped,
    completedIterations: 0,
    stepIndex: 0,
    startTurn: s.game.turn,
    startStep: s.game.step ?? null,
    stopReason: null,
    stopDetail: null,
    awaitingServer: false,
    iterationBaseline: null,
    preExistingStackIds,
    expectedStackSignatures: [],
    maxCycleStackCount: 0,
    cycleLearned: false,
    panelOpen: false,
  })

  scheduleLoopTick(token)
}

export function cancelActionLoop(): void {
  const loop = getState().actionLoop
  if (loop.status === 'running') {
    stopActionLoop('cancelled')
  }
}

export function resetActionLoop(): void {
  runToken++
  clearScheduledTick()
  clearOpponentHoldTimer()
  setState({ actionLoop: INITIAL_ACTION_LOOP_STATE })
}

export function onLoopServerEvent(
  eventType: 'event' | 'error' | 'disconnected',
  method?: string,
  detail?: string,
): void {
  const s = getState()
  const loop = s.actionLoop

  if (eventType === 'disconnected') {
    if (loop.status === 'running') stopActionLoop('game_over')
    else if (loop.recentActions.length > 0 || loop.recordedSteps.length > 0) resetActionLoop()
    return
  }

  if (eventType === 'error') {
    if (loop.status === 'running') stopActionLoop('error', detail ?? s.error ?? null)
    return
  }

  if (method === 'GAME_INIT' || method === 'START_GAME') {
    resetActionLoop()
    return
  }

  if (method === 'GAME_OVER' || method === 'END_GAME_INFO') {
    if (loop.status === 'running') stopActionLoop('game_over')
    return
  }

  if (method === 'GAME_ERROR') {
    if (loop.status === 'running') stopActionLoop('error', detail ?? s.error ?? null)
    return
  }

  if (loop.status !== 'running') return

  const ctx = buildSafetyContext(s)
  const me = ctx.game?.players?.find((p) => p.controlled)

  if (!ctx.gameId || !ctx.game || !me || ctx.gameEnd != null) {
    stopActionLoop('game_over')
    return
  }
  if (ctx.rollbackVoteBlocking || ctx.userRequest != null) {
    stopActionLoop('prompt', ctx.userRequest?.title ?? null)
    return
  }
  if (loop.startTurn != null && (ctx.game.turn !== loop.startTurn || ctx.game.step !== loop.startStep)) {
    stopActionLoop('turn_or_step_changed', ctx.game.step ?? null)
    return
  }

  const unexpectedStack = detectUnexpectedStackEvent(loop, ctx.game, me)
  if (unexpectedStack !== null) {
    stopActionLoop('unexpected_stack', unexpectedStack)
    return
  }

  const promptOpened = s.feedback != null || (method != null && PROMPT_EVENT_METHODS.has(method))
  const isLocalSelect = method === 'GAME_SELECT' && me.hasPriority === true
  const opp = findOpponentPriorityName(ctx.game, ctx.waitingFor)

  if (opp && !promptOpened && !isLocalSelect) {
    syncOpponentHoldTimer(runToken, opp)
    return
  }
  clearOpponentHoldTimer()

  if (loop.awaitingServer && !isLocalSelect && !promptOpened) {
    const observed = observeCycleStack(loop, ctx.game, me)
    if (observed) patchActionLoop(observed)
    return
  }

  let currentLoop = loop
  if (isLocalSelect && currentLoop.stepIndex === 0 && currentLoop.completedIterations >= 1) {
    const preSet = new Set(currentLoop.preExistingStackIds)
    const lastStep = currentLoop.runSteps[currentLoop.runSteps.length - 1]
    if (lastStep?.kind === 'pass') {
      const leftover = Object.entries(ctx.game.stack ?? {}).find(([id]) => !preSet.has(id))
      if (leftover) {
        stopActionLoop('unexpected_stack', leftover[1]?.displayName || leftover[1]?.name || leftover[0])
        return
      }
    }
    if (currentLoop.iterationBaseline !== null && !hasLoopStateProgressed(currentLoop.iterationBaseline, loopStateFingerprint(ctx.game))) {
      patchActionLoop({ completedIterations: Math.max(0, currentLoop.completedIterations - 1) })
      stopActionLoop('no_progress', null)
      return
    }
    patchActionLoop({ cycleLearned: true, iterationBaseline: null })
    currentLoop = getState().actionLoop
  } else if (!currentLoop.cycleLearned) {
    const observed = observeCycleStack(currentLoop, ctx.game, me)
    if (observed) {
      patchActionLoop(observed)
      currentLoop = getState().actionLoop
    }
  }

  if (currentLoop.completedIterations >= currentLoop.targetIterations) {
    if (ctx.feedback != null || promptOpened) {
      stopActionLoop('prompt', ctx.feedback?.message || ctx.feedback?.title || null)
      return
    }
    if (isLocalSelect) {
      runToken++
      clearScheduledTick()
      clearOpponentHoldTimer()
      patchActionLoop({ status: 'completed', awaitingServer: false, stopReason: null, stopDetail: null, iterationBaseline: null })
      return
    }
    return
  }

  const safety = evaluateLoopSafety(currentLoop, ctx)
  if (safety.kind === 'stop') {
    stopActionLoop(safety.reason, safety.detail)
    return
  }

  if (isLocalSelect || promptOpened || !currentLoop.awaitingServer) {
    if (currentLoop.awaitingServer) {
      patchActionLoop({ awaitingServer: false })
    }
    if (safety.kind === 'dispatch') {
      scheduleLoopTick(runToken)
    }
  }
}
