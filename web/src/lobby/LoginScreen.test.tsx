// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoginScreen from './LoginScreen'
import { doConnect } from '../state/gateway'
import { setState } from '../state/state'
import { saveConn, loadConn } from '../state/persistence'

vi.mock('../state/gateway', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../state/gateway')>()),
  doConnect: vi.fn(() => Promise.resolve()),
}))

function portInputs(container: HTMLElement) {
  const [proxy, server] = Array.from(container.querySelectorAll<HTMLInputElement>('.network-field-port input'))
  return { proxy, server }
}

function submit(container: HTMLElement) {
  fireEvent.submit(container.querySelector('form')!)
}

describe('LoginScreen ports', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setState({ phase: 'idle', error: null } as never)
  })

  afterEach(() => {
    cleanup()
  })

  it('LBY-1: an empty server port is not replaced by 17171: it warns and does not connect', () => {
    const { container } = render(<LoginScreen />)
    const { server } = portInputs(container)
    fireEvent.change(server, { target: { value: '' } })
    expect(server.value).toBe('')
    submit(container)
    expect(doConnect).not.toHaveBeenCalled()
    expect(container.querySelector('.error-box')?.textContent).toMatch(/65535/)
  })

  it('LBY-1: the proxy port can be cleared and retyped (does not snap back to 8787)', () => {
    const { container } = render(<LoginScreen />)
    const { proxy } = portInputs(container)
    fireEvent.change(proxy, { target: { value: '' } })
    expect(proxy.value).toBe('')
    fireEvent.change(proxy, { target: { value: '9000' } })
    expect(proxy.value).toBe('9000')
  })

  it('LBY-1: rejects ports outside 1-65535 without connecting', () => {
    const { container } = render(<LoginScreen />)
    const { proxy, server } = portInputs(container)
    fireEvent.change(server, { target: { value: '70000' } })
    submit(container)
    expect(doConnect).not.toHaveBeenCalled()

    fireEvent.change(server, { target: { value: '17172' } })
    fireEvent.change(proxy, { target: { value: '0' } })
    submit(container)
    expect(doConnect).not.toHaveBeenCalled()
    expect(container.querySelector('.error-box')?.textContent).toMatch(/65535/)
  })

  it('LBY-1: valid ports connect with those ports', () => {
    const { container } = render(<LoginScreen />)
    const { proxy, server } = portInputs(container)
    fireEvent.change(proxy, { target: { value: '8790' } })
    fireEvent.change(server, { target: { value: '17172' } })
    submit(container)
    expect(doConnect).toHaveBeenCalledWith(expect.any(String), 8790, expect.any(String), 17172, expect.any(String), expect.any(String), expect.anything(), expect.anything())
  })
})

describe('LoginScreen contributors', () => {
  afterEach(() => {
    cleanup()
  })

  it('LBY-16: lists every contributor in a box beside the card, without taking clicks', () => {
    const { getByTestId } = render(<LoginScreen />)
    const box = getByTestId('login-contributors')
    expect(box.querySelector('h2')?.textContent).toBeTruthy()
    const names = Array.from(box.querySelectorAll('li')).map((li) => li.textContent)
    expect(names).toEqual(['NovaGlow', 'DarioBarrabinoDev'])
  })
})

describe('LoginScreen saved connection', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
  })

  it('LBY-17: connects without a password field and scrubs legacy stored passwords', () => {
    vi.stubEnv('DEV', false)
    saveConn({ wsHost: 'localhost', proxyPort: 8787, serverHost: 'localhost', port: 17171, username: 'alice', password: 'secret' })
    const { container, queryByTestId, getByTestId, unmount } = render(<LoginScreen />)
    expect(queryByTestId('login-password')).toBeNull()
    expect(getByTestId('login-no-password-hint')).not.toBeNull()
    expect(loadConn()?.password).toBe('')
    fireEvent.submit(container.querySelector('form')!)
    expect(doConnect).toHaveBeenCalledWith('localhost', 8787, 'localhost', 17171, 'alice', '', expect.anything(), expect.anything())
    unmount()
  })
})

describe('LoginScreen flag picker', () => {
  afterEach(() => {
    cleanup()
  })

  it('CTL-3: the country picker opens with a search box and a typed country becomes the flag', () => {
    const { container, getByTestId } = render(<LoginScreen />)
    fireEvent.click(getByTestId('login-flag'))
    const search = screen.getByRole('combobox', { name: 'Buscar...' })
    expect(document.activeElement).toBe(search)
    fireEvent.change(search, { target: { value: 'japon' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(getByTestId('login-flag').textContent).toContain('Japón')
    expect(container.querySelector('.country-flag-icon')?.getAttribute('alt')).toBe('JP')
  })

  it('hides official/XDHS public presets and defaults to private server with optional custom toggle', () => {
    const { container, getByTestId, queryByText } = render(<LoginScreen />)
    expect(queryByText(/xmage\.today/i)).toBeNull()
    expect(queryByText(/XDHS/i)).toBeNull()
    const details = container.querySelector('details.login-network-box') as HTMLDetailsElement
    expect(details.open).toBe(false)
    fireEvent.click(getByTestId('login-custom-toggle'))
    expect(container.querySelector('.network-field-host input')).toBeTruthy()
  })

  it('uses Tailscale desktop endpoint config and overrides stale localhost connections', () => {
    saveConn({ wsHost: 'localhost', proxyPort: 8787, serverHost: 'localhost', port: 17171, username: 'alice', password: '' })
    window.__COMMANDERLAB_DESKTOP__ = {
      webUrl: 'http://100.88.183.66:5173',
      proxyUrl: 'http://100.88.183.66:8787',
      serverHost: '100.88.183.66',
      serverPort: 17171,
    }
    try {
      const { container, getByTestId, queryByTestId } = render(<LoginScreen />)
      expect(getByTestId('login-no-password-hint')).not.toBeNull()
      expect(queryByTestId('login-password')).toBeNull()
      fireEvent.submit(container.querySelector('form')!)
      expect(doConnect).toHaveBeenCalledWith('100.88.183.66', 8787, '100.88.183.66', 17171, expect.any(String), '', expect.anything(), expect.anything())
    } finally {
      delete window.__COMMANDERLAB_DESKTOP__
      saveConn(null)
    }
  })

  it('shows a compact version badge on the login screen for both web and desktop runtimes', () => {
    const { getByTestId, rerender } = render(<LoginScreen />)
    expect(getByTestId('version-badge').textContent).toMatch(/^v\d+\.\d+\.\d+$/)

    window.__COMMANDERLAB_DESKTOP__ = { desktopVersion: '0.5.0' }
    try {
      rerender(<LoginScreen />)
      act(() => {
        window.dispatchEvent(new Event('commanderlab:desktop-config'))
      })
      const desktopBadge = getByTestId('version-badge')
      expect(desktopBadge.textContent).toBe('v0.5.0')
      expect(desktopBadge.getAttribute('data-runtime')).toBe('desktop')
    } finally {
      delete window.__COMMANDERLAB_DESKTOP__
    }
  })
})
