// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generatePreviewUtil } from '../../src/preview/sdk-mocks'

// PLA-1071: the container closes the ad when the player leaves for the store,
// not when the game reports its end. Closing right after gameEnd froze end
// cards that pause on gameClose, so the store tap could never be checked.
describe('Mintegral preview mock: gameClose timing', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('calls the creative gameClose after the store tap, once, and not after gameEnd', () => {
    vi.useFakeTimers()
    const w = window as unknown as Record<string, unknown>
    let closed = 0
    w.gameClose = () => {
      closed++
    }
    new Function(generatePreviewUtil({ networkId: 'mintegral', mraid: false, maxSize: 5 * 1024 * 1024 }))()

    ;(w.gameReady as () => void)()
    ;(w.gameEnd as () => void)()
    vi.advanceTimersByTime(5000)
    expect(closed).toBe(0)

    ;(w.install as () => void)()
    ;(w.install as () => void)()
    vi.advanceTimersByTime(5000)
    expect(closed).toBe(1)
  })
})
