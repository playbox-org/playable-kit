/**
 * Split the game out of a packaged document into a sibling `game.js`, and put
 * it back.
 *
 * Why (Google): one inline 5 MB script means a black frame until the whole
 * document is downloaded and parsed — the splash markup sits in the same file
 * as the payload. With the payload in `game.js`, `index.html` is a few KB, the
 * splash paints at once, and Google's h5validator stops flagging "No lazy
 * loading detected": it credits only `type="module"`, `import()` or
 * `loading="lazy"`, hence a module tag rather than a plain `src`.
 *
 * The classic-script fallback in `onerror`: a module is always fetched in CORS
 * mode, and Google renders the creative in a `sandbox="allow-scripts"` iframe,
 * whose origin is `null` — so if the serving host ever answers without
 * `Access-Control-Allow-Origin` the module is refused and the game never
 * starts. A classic `<script src>` is fetched no-cors and runs anyway. The
 * element's `error` event fires only on a failed fetch, never on a script that
 * threw, so the game cannot run twice. Works because every game script the
 * packager emits is self-scoped (IIFE / explicit `window.` writes) and so runs
 * the same as a module or as a classic script.
 */

export const GAME_SCRIPT_FILE = 'game.js'

const GAME_TAG =
  `<script type="module" src="${GAME_SCRIPT_FILE}" onerror="` +
  `var s=document.createElement('script');s.src='${GAME_SCRIPT_FILE}';document.body.appendChild(s)` +
  `"></script>`

/**
 * Move the last inline `<script>` of `<body>` into `game.js`. The packager
 * guarantees that script is the whole game: the single-file path appends the
 * bundle last (`HtmlBuilder.toClassicBundle`), the self-contained loader path
 * emits payload + JSZip + loader as one script before `</body>`
 * (`generateFullHtml({ singleGameScript: true })`).
 *
 * Located from the end by plain string search, not a DOM parse: re-serialising
 * a 5 MB document could rewrite markup around it. The script's own text cannot
 * contain `</script>` (it would have ended the element), so the previous
 * `</script>` bounds where its opening tag may start.
 */
export function extractGameScript(html: string): { html: string; js: string } {
  const bodyEnd = html.lastIndexOf('</body>')
  const close = html.lastIndexOf('</script>', bodyEnd === -1 ? undefined : bodyEnd)
  const prevClose = close === -1 ? -1 : html.lastIndexOf('</script>', close - 1)
  const open = html.indexOf('<script', prevClose === -1 ? 0 : prevClose + 9)
  const openEnd = open === -1 ? -1 : html.indexOf('>', open)
  if (close === -1 || open === -1 || openEnd === -1 || openEnd > close) {
    throw new Error(`no inline game script found to move into ${GAME_SCRIPT_FILE}`)
  }
  if (/\ssrc\s*=/i.test(html.slice(open, openEnd))) {
    throw new Error(
      `last <script> in <body> has a src — expected the inline game script to move into ${GAME_SCRIPT_FILE}`,
    )
  }
  return {
    html: html.slice(0, open) + GAME_TAG + html.slice(close + '</script>'.length),
    js: html.slice(openEnd + 1, close),
  }
}

/**
 * The inverse: one self-contained document again, for consumers that render or
 * validate the inner HTML alone (preview renditions, `validateArtifact`) — a
 * bare `index.html` would load nothing there. No-op when `html` carries no
 * `game.js` tag.
 */
export function inlineGameScript(html: string, js: string): string {
  const at = html.indexOf(GAME_TAG)
  if (at === -1) return html
  return html.slice(0, at) + '<script>' + js + '</script>' + html.slice(at + GAME_TAG.length)
}
