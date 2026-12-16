// ── Re-exports ──────────────────────────────────────────────────────
export type { ConnectionInfo } from './persistence'
export { loadConn, saveActiveGame, clearActiveGame, clearActiveDraft, clearActiveConstruct, isSameAccount } from './persistence'
export type { LogEntry, CombatState, AppState } from './state'
export { getState, setState } from './state'
export { useStore, usePhase, useLobby, useGame, useSettings, isBlockingModal, isMulliganDecision } from './selectors'
export { attachGateway, detachGateway, disconnectAndReset, doConnect, reset } from './gateway'
export { handleMessage } from './eventHandler'
export type { RollbackVote, RollbackVoter } from './rollbackVote'
export { hideRollbackVote, dismissRollbackVote, isRollbackVoteBlocking } from './rollbackVote'
export { dismissTurnRecap, clearError, setStoreError, clearFeedback, setSwitchedHandKey, setHandHidden, toggleHandHidden, setHandPopupOpen, toggleHandPopupOpen, setPodFocusedSeat, togglePodFocusedSeat, setSeatFocus, setSpotlight, setMyDeck, clearGameEnd, returnToLobby, concedeGame, concedeMatch, setSetting, cycleSeatPhaseStop, lockSeatPhaseStop, applyGameplayPreset, activatePassUntilAffected, cancelPassUntilAffected, markLocalPriorityAction, maybeAutoPass, setWatchingTable, openStagingTable, hideStaging, leaveStagingTable, removeStagingTable, startStagedMatch, appendLocalChatMessage, openRollbackDialog, closeRollbackDialog, requestRollback, voteRollback, requestUndo, armRollbackPending, disarmRollbackPending, isRollbackPending, recordDungeonRoom, sniffDungeonEntry, sniffSpeedLevel, sniffRoomDoor, sniffElimination, dismissElimination, enterTableChat, exitTableChat, enterTournamentChat, exitTournamentChat } from './actions'
export { cancelActionLoop, clearRecordedLoop, dismissLoopStopNotice, recordLoopAction, resetActionLoop, setLoopPanelOpen, setRecordedLoopSteps, startActionLoop, toggleLoopRecording } from './loopRunner'

// gancho de depuración para E2E (estado del store en vivo): solo builds dev
import { getState as _getState, setState as _setState, listeners as _listeners } from './state'
import { setSetting as _setSetting } from './actions'
import { handleMessage as _handleMessage } from './eventHandler'
if (import.meta.env.DEV) {
  ;(globalThis as unknown as { __mageStore?: unknown }).__mageStore = {
    getState: _getState,
    setState: _setState,
    setSetting: _setSetting,
    handleMessage: _handleMessage,
    subscribe: (fn: () => void) => {
      _listeners.add(fn)
      return () => _listeners.delete(fn)
    },
  }
}
