import { useRef } from 'react'
import * as cmds from '../net/commands'
import { clearFeedback, getState, markLocalPriorityAction, recordLoopAction } from '../state/store'
import { perfMark } from '../system/perfProbe'
import type { FeedbackPrompt } from './feedback'
import { LOOPABLE_TARGET_METHODS, describeLoopTargetName, loopPromptSignature } from './actionLoop'

export function useTargetPick(gameId: string | null, onError: (error?: string) => void) {
  const answeredRef = useRef<FeedbackPrompt | null>(null)

  return async (id: string) => {
    if (!gameId) return
    const stateBefore = getState()
    const answered = stateBefore.feedback
    // PRM-17: a target prompt takes one answer; the next pick waits for the prompt the server sends next.
    if (answered && answeredRef.current === answered) return
    answeredRef.current = answered
    perfMark('click', 'target', undefined, { id })
    const result = await cmds.sendPlayerUUID(id, gameId)
    if (!result.ok) {
      if (answeredRef.current === answered) answeredRef.current = null
      onError(result.error)
      return
    }
    const latest = getState()
    if (latest.game?.players?.find((p) => p.controlled)?.hasPriority) {
      markLocalPriorityAction(true)
    }
    if (answered && LOOPABLE_TARGET_METHODS.has(answered.method) && answered.max <= 1) {
      const targetName = describeLoopTargetName(latest.game, answered, id)
      recordLoopAction({
        kind: 'target',
        method: answered.method,
        targetId: id,
        targetLabel: targetName,
        promptKey: loopPromptSignature(answered),
        label: targetName,
      })
    }
    // PRM-9: the accepted pick clears the prompt it answered. A hand pick (a discard) has no
    // other clearing event until the next priority pass, so the dialog stayed open meanwhile.
    if (getState().feedback === answered) clearFeedback()
  }
}
