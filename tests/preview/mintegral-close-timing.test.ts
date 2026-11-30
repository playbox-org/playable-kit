// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generatePreviewUtil } from '../../src/preview/sdk-mocks'

// PLA-1071: the validator must keep the playable running after any store tap,
// so the Mintegral mock never calls the creative's gameClose. The check only
// needs the creative to expose it, which is what PlayTurbo §7 asks for.
describe('Mintegral preview mock: gameClose', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete (window as unknown as Record<string, unknown>).gameClose
  })

  const boot = () => {
    vi.useFakeTimers()
    const events: string[] = []
    vi.spyOn(window, 'postMessage').mockImplementation((message: unknown) => {
      const m = message as { type?: string; event?: string }
      if (m?.type === 'plbx:preview' && m.event) events.push(m.event)
    })
    new Function(generatePreviewUtil({ networkId: 'mintegral', mraid: false, maxSize: 5 * 1024 * 1024 }))()
    return events
  }

  it('reports an exposed gameClose without ever calling it', () => {
    const w = window as unknown as Record<string, unknown>
    let closed = 0
    w.gameClose = () => {
      closed++
    }
    const events = boot()
    ;(w.gameReady as () => void)()
    vi.advanceTimersByTime(1000)
    ;(w.gameEnd as () => void)()
    ;(w.install as () => void)()
    ;(w.install as () => void)()
    vi.advanceTimersByTime(5000)
    expect(closed).toBe(0)
    expect(events.filter((e) => e === 'game_close')).toHaveLength(1)
    expect(events.filter((e) => e === 'cta')).toHaveLength(2)
  })

  it('does not report gameClose when the creative never exposes it', () => {
    const w = window as unknown as Record<string, unknown>
    const events = boot()
    ;(w.gameReady as () => void)()
    ;(w.gameEnd as () => void)()
    ;(w.install as () => void)()
    vi.advanceTimersByTime(5000)
    expect(events).not.toContain('game_close')
  })
})
