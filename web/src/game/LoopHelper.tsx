import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  cancelActionLoop,
  clearRecordedLoop,
  dismissLoopStopNotice,
  setLoopPanelOpen,
  setRecordedLoopSteps,
  startActionLoop,
  toggleLoopRecording,
  useStore,
} from '../state/store'
import {
  clampLoopIterations,
  detectRepeatedLoop,
  LOOP_PRESET_COUNTS,
  MAX_LOOP_ITERATIONS,
  validateLoopSequence,
  type ActionLoopStopReason,
} from './actionLoop'
import { useTranslation } from '../i18n'
import CloseButton from '../ui/CloseButton'
import Icon from '../ui/Icon'
import { useEscape } from '../ui/useEscape'
import './LoopHelper.css'

type TFunction = ReturnType<typeof useTranslation>['t']

function stopNoticeText(
  t: TFunction,
  status: 'stopped' | 'completed',
  done: number,
  total: number,
  reason: ActionLoopStopReason | null,
  detail: string | null,
): string {
  const counts = { done: String(done), total: String(total) }
  if (status === 'completed') return t('game', 'loop_completed', counts)
  switch (reason) {
    case 'opponent_priority':
      return t('game', 'loop_stop_opponent', { ...counts, player: detail || t('game', 'opponent') })
    case 'unexpected_stack':
      return t('game', 'loop_stop_stack', { ...counts, event: detail || t('game', 'stack') })
    case 'prompt':
      return t('game', 'loop_stop_prompt', counts)
    case 'unavailable':
      return t('game', 'loop_stop_unavailable', counts)
    case 'no_progress':
      return t('game', 'loop_stop_no_progress', counts)
    case 'non_loopable':
      return t('game', 'loop_stop_non_loopable', counts)
    case 'turn_or_step_changed':
      return t('game', 'loop_stop_phase', counts)
    case 'error':
      return t('game', 'loop_stop_error', counts)
    default:
      return t('game', 'loop_stop_generic', counts)
  }
}

export interface LoopHelperProps {
  turnAnchor?: HTMLElement | null
}

export default function LoopHelper({ turnAnchor = null }: LoopHelperProps) {
  const { t } = useTranslation()
  const loop = useStore((s) => s.actionLoop)
  const game = useStore((s) => s.game)
  const gameId = useStore((s) => s.gameId)
  const gameEnd = useStore((s) => s.gameEnd)
  const [countText, setCountText] = useState(() => String(loop.targetIterations || 10))

  const detected = useMemo(() => detectRepeatedLoop(loop.recentActions), [loop.recentActions])
  const activeSteps = useMemo(
    () => (loop.recordedSteps.length > 0 ? loop.recordedSteps : (detected ?? [])),
    [loop.recordedSteps, detected],
  )
  const fromRecording = loop.recordedSteps.length > 0
  const parsedCount = clampLoopIterations(Number(countText))
  const me = game?.players?.find((p) => p.controlled)
  const seqValidation = useMemo(
    () => (activeSteps.length > 0 ? validateLoopSequence(activeSteps) : null),
    [activeSteps],
  )
  const canStart =
    !!gameId && !!me && gameEnd == null && !loop.recording && activeSteps.length > 0 && (seqValidation?.ok ?? false)

  useEscape(() => {
    if (loop.status === 'running') cancelActionLoop()
    else if (loop.recording) toggleLoopRecording()
    else setLoopPanelOpen(false)
  }, loop.status === 'running' || loop.panelOpen || loop.recording)

  useEffect(() => {
    if (loop.targetIterations > 0 && loop.status === 'running') {
      setCountText(String(loop.targetIterations))
    }
  }, [loop.targetIterations, loop.status])

  const recentCounts = useMemo(() => {
    const len = loop.recentActions.length
    if (len === 0) return []
    return [2, 3, 4, 5].filter((n) => n <= len && loop.recentActions.slice(-n).some((s) => s.kind !== 'pass'))
  }, [loop.recentActions])

  const recordingChip = loop.recording && loop.status !== 'running' ? (
    <button
      type="button"
      className={`loop-record-btn is-recording loop-recording-turn-chip${turnAnchor ? '' : ' is-standalone'}`}
      data-testid="loop-record-toggle"
      aria-pressed={true}
      title={t('game', 'loop_record_stop')}
      onClick={() => toggleLoopRecording()}
    >
      <Icon name="square" size={11} />
      <span>{t('game', 'loop_record_stop')}</span>
    </button>
  ) : null

  return (
    <>
      {recordingChip && (turnAnchor ? createPortal(recordingChip, turnAnchor) : recordingChip)}

      {loop.status === 'running' && (
        <div className="loop-helper-banner is-running" data-testid="loop-running-banner" role="status">
          <Icon name="refresh" size={14} />
          <span className="loop-helper-banner-text">
            {t('game', 'loop_running', {
              done: String(loop.completedIterations),
              total: String(loop.targetIterations),
            })}
          </span>
          <button
            type="button"
            className="loop-cancel-btn"
            data-testid="loop-cancel-btn"
            onClick={() => cancelActionLoop()}
          >
            <Icon name="x" size={12} />
            <span>{t('common', 'cancel')}</span>
          </button>
        </div>
      )}

      {(loop.status === 'stopped' || loop.status === 'completed') && (
        <div
          className={`loop-helper-banner ${loop.status === 'completed' ? 'is-completed' : 'is-stopped'}`}
          data-testid="loop-stop-notice"
          data-status={loop.status}
          data-stop-reason={loop.stopReason ?? undefined}
          role="status"
        >
          <span className="loop-helper-banner-text">
            {stopNoticeText(
              t,
              loop.status,
              loop.completedIterations,
              loop.targetIterations,
              loop.stopReason,
              loop.stopDetail,
            )}
          </span>
          <button
            type="button"
            className="loop-notice-dismiss"
            data-testid="loop-notice-dismiss"
            aria-label={t('common', 'close')}
            onClick={() => dismissLoopStopNotice()}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      )}

      {loop.panelOpen && !loop.recording && loop.status !== 'running' && (
        <div className="loop-helper-panel chrome-surface" data-testid="loop-helper-panel" role="dialog" aria-label={t('game', 'loop_title')}>
          <div className="loop-panel-head">
            <span className="loop-panel-title">
              <Icon name="refresh" size={14} />
              <span>{t('game', 'loop_title')}</span>
            </span>
            <CloseButton data-testid="loop-panel-close" onClick={() => setLoopPanelOpen(false)} />
          </div>

          <div className="loop-panel-controls">
            <button
              type="button"
              className={`loop-record-btn${loop.recording ? ' is-recording' : ''}`}
              data-testid="loop-record-toggle"
              aria-pressed={loop.recording}
              onClick={() => toggleLoopRecording()}
            >
              <Icon name={loop.recording ? 'square' : 'circle'} size={12} />
              <span>{t('game', loop.recording ? 'loop_record_stop' : 'loop_record_start')}</span>
            </button>
            {loop.recordedSteps.length > 0 && (
              <button
                type="button"
                className="loop-chip-btn"
                data-testid="loop-clear-btn"
                onClick={() => clearRecordedLoop()}
              >
                {t('game', 'loop_clear')}
              </button>
            )}
          </div>

          {activeSteps.length > 0 ? (
            <div className="loop-seq-box">
              <span className="loop-seq-source" data-testid="loop-seq-source">
                {t('game', fromRecording ? 'loop_recorded_badge' : 'loop_detected_badge')}
              </span>
              <div className="loop-seq-steps" data-testid="loop-seq-steps">
                {activeSteps.map((step, i) => (
                  <span key={`${step.kind}-${i}`} className="loop-seq-steps">
                    {i > 0 && <span className="loop-seq-arrow" aria-hidden="true">→</span>}
                    <span className="loop-seq-step" title={step.label}>{step.label}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="loop-seq-box">
              <p className="loop-empty-hint">{t('game', 'loop_empty_hint')}</p>
              {recentCounts.length > 0 && (
                <div className="loop-panel-controls">
                  {recentCounts.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="loop-chip-btn"
                      data-testid={`loop-pick-recent-${n}`}
                      onClick={() => setRecordedLoopSteps(loop.recentActions.slice(-n))}
                    >
                      {t('game', 'loop_pick_last', { n: String(n) })}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="loop-panel-controls">
            {LOOP_PRESET_COUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`loop-chip-btn${parsedCount === preset ? ' is-active' : ''}`}
                data-testid={`loop-preset-${preset}`}
                onClick={() => setCountText(String(preset))}
              >
                {preset.toLocaleString('en-US')}×
              </button>
            ))}
          </div>

          <div className="loop-run-row">
            <label className="loop-count-label">
              <span>{t('game', 'loop_count_label')}</span>
              <input
                type="number"
                className="loop-count-input"
                data-testid="loop-count-input"
                min={1}
                max={MAX_LOOP_ITERATIONS}
                value={countText}
                onChange={(e) => setCountText(e.target.value)}
                onBlur={() => setCountText(String(clampLoopIterations(Number(countText))))}
              />
            </label>
            <button
              type="button"
              className="loop-start-btn"
              data-testid="loop-start-btn"
              disabled={!canStart}
              onClick={() => startActionLoop(activeSteps, parsedCount)}
            >
              <Icon name="play" size={12} />
              <span>{t('game', 'loop_run_btn', { count: parsedCount.toLocaleString('en-US') })}</span>
            </button>
          </div>

          <p className="loop-safety-hint">{t('game', 'loop_safety_hint')}</p>
          {seqValidation && !seqValidation.ok && (
            <p className="loop-safety-hint" data-testid="loop-invalid-hint" role="alert">
              {t('game', 'loop_non_loopable_hint')}
            </p>
          )}
        </div>
      )}
    </>
  )
}
