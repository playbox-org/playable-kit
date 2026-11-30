/**
 * `<meta http-equiv="Content-Security-Policy">` in a creative. Network
 * containers and validators inject their own scripts into the page (Mintegral's
 * tester adds gameReady/gameEnd/install, TikTok's SDK is an external src), and a
 * page-level CSP blocks them, so every network signal goes undetected (PLA-1071).
 */
const CSP_META_RE =
  /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?content-security-policy(?:-report-only)?["']?[^>]*>/gi

export function hasCspMeta(html: string): boolean {
  CSP_META_RE.lastIndex = 0
  return CSP_META_RE.test(html)
}

export function stripCspMeta(html: string): string {
  return html.replace(CSP_META_RE, '')
}
