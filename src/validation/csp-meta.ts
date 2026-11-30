/**
 * `<meta http-equiv="Content-Security-Policy">` in a creative. Network
 * containers and validators inject their own scripts into the page (Mintegral's
 * tester adds gameReady/gameEnd/install, TikTok's SDK is an external src), and a
 * page-level CSP blocks them, so every network signal goes undetected (PLA-1071).
 */
const CSP_META_RE =
  /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?content-security-policy(?:-report-only)?["']?[^>]*>/gi

// Only the head: the same text inside the inlined game bundle is a string, not a policy.
function headEnd(html: string): number {
  const end = html.search(/<\/head\s*>/i)
  return end === -1 ? html.length : end
}

export function hasCspMeta(html: string): boolean {
  CSP_META_RE.lastIndex = 0
  return CSP_META_RE.test(html.slice(0, headEnd(html)))
}

export function stripCspMeta(html: string): string {
  const end = headEnd(html)
  return html.slice(0, end).replace(CSP_META_RE, '') + html.slice(end)
}
