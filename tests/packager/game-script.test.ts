import { describe, expect, it } from 'vitest'
import { extractGameScript, inlineGameScript } from '../../src/packager/game-script'

const doc = (game: string) =>
  '<html><head><script src="https://x/exitapi.js"></script></head><body>' +
  '<div id="s"></div><script>window.bridge=1</script>\n' +
  `<script>${game}</script>\n</body></html>`

describe('extractGameScript', () => {
  it('takes the last inline body script even when its text contains "<script>"', () => {
    const game = 'var t="<script>";window.game=1'
    const { html, js } = extractGameScript(doc(game))
    expect(js).toBe(game)
    expect(html).toContain('<script>window.bridge=1</script>')
    expect(html).toMatch(/<script type="module" src="game\.js"[^>]*><\/script>\n<\/body>/)
    expect(inlineGameScript(html, js)).toBe(doc(game))
  })

  it('refuses a last script with a src instead of moving the wrong one', () => {
    const html = doc('window.game=1').replace('</body>', '<script src="sdk.js"></script></body>')
    expect(() => extractGameScript(html)).toThrow(/has a src/)
  })

  it('inlineGameScript leaves a document without the game.js tag alone', () => {
    expect(inlineGameScript(doc('x'), 'y')).toBe(doc('x'))
  })
})
