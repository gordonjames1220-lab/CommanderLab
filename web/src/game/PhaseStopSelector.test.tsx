import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PhaseStopSelector from './PhaseStopSelector'
import { reset } from '../state/store'
import { t, setLanguage } from '../i18n'

vi.mock('../net/commands', () => ({
  updatePreferences: vi.fn().mockResolvedValue({ ok: true }),
}))

describe('PhaseStopSelector', () => {
  afterEach(cleanup)
  beforeEach(() => {
    reset()
    vi.clearAllMocks()
    setLanguage('es')
  })

  it('renders rows for your turn and opponent turn', () => {
    setLanguage('en')
    const { container } = render(<PhaseStopSelector />)
    expect(container.textContent).toContain(t('game', 'phase_you'))
    expect(container.textContent).toContain(t('game', 'phase_opp'))
  })

  it('renders all 7 phase abbreviations', () => {
    const { container } = render(<PhaseStopSelector />)
    const btns = container.querySelectorAll('.phase-stop-btn')
    const labels = Array.from(btns).map((b) => b.textContent)
    for (const abbr of ['UP', 'DR', 'M1', 'BC', 'EC', 'M2', 'ET']) {
      expect(labels.filter((l) => l === abbr).length).toBe(2)
    }
  })

  it('has 14 phase stop buttons total', () => {
    const { container } = render(<PhaseStopSelector />)
    const allBtns = container.querySelectorAll('.phase-stop-btn')
    expect(allBtns.length).toBe(14)
  })

  it('default state enables M1 and M2 on your turn and ET on opponent turn', () => {
    const { container, getByTestId } = render(<PhaseStopSelector />)
    const btns = container.querySelectorAll('.phase-stop-btn')
    const activeCount = Array.from(btns).filter((b) => b.classList.contains('active')).length
    expect(activeCount).toBe(3)
    expect(getByTestId('session-stop-your-main1').classList.contains('active')).toBe(true)
    expect(getByTestId('session-stop-your-main2').classList.contains('active')).toBe(true)
    expect(getByTestId('session-stop-your-upkeep').classList.contains('active')).toBe(false)
    expect(getByTestId('session-stop-opp-endStep').classList.contains('active')).toBe(true)
    expect(getByTestId('session-stop-opp-main1').classList.contains('active')).toBe(false)
  })
})
