import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PhaseBar from './PhaseBar'
import { setHandHidden } from '../state/store'
import { setLanguage } from '../i18n'

afterEach(() => {
  cleanup()
  setHandHidden(false)
})

describe('PhaseBar wipe', () => {
  it('marks the active segment with phase-wipe when the step changes and clears it on animationend', () => {
    const { rerender, getByTestId } = render(<PhaseBar step="PRECOMBAT_MAIN" />)
    const m1 = getByTestId('phase-bar-step-PRECOMBAT_MAIN')
    expect(m1.classList.contains('phase-wipe')).toBe(false)

    rerender(<PhaseBar step="BEGIN_COMBAT" />)
    const bc = getByTestId('phase-bar-step-BEGIN_COMBAT')
    expect(bc.classList.contains('active')).toBe(true)
    expect(bc.classList.contains('phase-wipe')).toBe(true)

    fireEvent.animationEnd(bc)
    expect(bc.classList.contains('phase-wipe')).toBe(false)
  })

  it('does not re-arm the wipe when re-rendered with the same step', () => {
    const { rerender, getByTestId } = render(<PhaseBar step="PRECOMBAT_MAIN" />)
    rerender(<PhaseBar step="BEGIN_COMBAT" />)
    const bc = getByTestId('phase-bar-step-BEGIN_COMBAT')
    fireEvent.animationEnd(bc)

    rerender(<PhaseBar step="BEGIN_COMBAT" />)
    expect(bc.classList.contains('phase-wipe')).toBe(false)
  })

  it('renders hand visibility and fullscreen toggles directly inside the main phase bar', () => {
    setLanguage('en')
    const requestFullscreen = vi.fn().mockResolvedValue(undefined)
    document.documentElement.requestFullscreen = requestFullscreen

    const { container, getByTestId, queryByTestId, rerender } = render(
      <PhaseBar step="PRECOMBAT_MAIN" showHandToggle />,
    )
    const bar = container.querySelector('.phase-bar')!
    const handBtn = getByTestId('hand-visibility-toggle')
    const fullBtn = getByTestId('fullscreen-toggle')
    expect(bar.contains(handBtn)).toBe(true)
    expect(bar.contains(fullBtn)).toBe(true)
    expect(handBtn.getAttribute('aria-pressed')).toBe('false')
    expect(handBtn.getAttribute('aria-label')).toBe('Hide hand')

    fireEvent.click(handBtn)
    expect(handBtn.getAttribute('aria-pressed')).toBe('true')
    expect(handBtn.getAttribute('aria-label')).toBe('Show hand')

    fireEvent.click(fullBtn)
    expect(requestFullscreen).toHaveBeenCalledTimes(1)

    rerender(<PhaseBar step="PRECOMBAT_MAIN" showHandToggle={false} />)
    expect(queryByTestId('hand-visibility-toggle')).toBeNull()
    expect(getByTestId('fullscreen-toggle')).not.toBeNull()
    setLanguage('es')
  })
})
