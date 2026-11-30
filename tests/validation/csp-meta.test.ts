import { describe, expect, it } from 'vitest'
import { hasCspMeta, stripCspMeta } from '../../src/validation/csp-meta'
import { validateArtifact } from '../../src/validation/validate-artifact'

const CODEGEN_HEAD =
  '<!doctype html><html lang="en"><head>' +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline' 'unsafe-eval' blob:;img-src data: blob:;connect-src data: blob:;base-uri 'none';form-action 'none'">` +
  '<meta charset="utf-8"><title>t</title></head><body><script>go()</script></body></html>'

describe('stripCspMeta', () => {
  it('removes the codegen CSP meta and keeps the rest of the head', () => {
    const out = stripCspMeta(CODEGEN_HEAD)
    expect(out).toBe(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body><script>go()</script></body></html>',
    )
    expect(hasCspMeta(out)).toBe(false)
  })

  it('matches any case, quoting and attribute order', () => {
    const html =
      `<head><META content="default-src 'none'" HTTP-EQUIV=content-security-policy>` +
      `<meta http-equiv='Content-Security-Policy-Report-Only' content="x"></head>`
    expect(hasCspMeta(html)).toBe(true)
    expect(stripCspMeta(html)).toBe('<head></head>')
  })

  it('removes every CSP meta in the head, including a multi-line one', () => {
    const html =
      '<head><meta http-equiv="Content-Security-Policy"\n  content="default-src \'none\'">' +
      '<meta http-equiv="Content-Security-Policy" content="x"><title>t</title></head><body></body>'
    expect(hasCspMeta(html)).toBe(true)
    expect(hasCspMeta(html)).toBe(true)
    expect(stripCspMeta(html)).toBe('<head><title>t</title></head><body></body>')
  })

  it('does not touch the same markup inside the game bundle', () => {
    const html =
      '<head><title>t</title></head><body><script>var m=\'<meta http-equiv="Content-Security-Policy" content="\'+p+\'">\'</script></body>'
    expect(hasCspMeta(html)).toBe(false)
    expect(stripCspMeta(html)).toBe(html)
  })

  it('leaves other meta tags and the word in code alone', () => {
    const html =
      '<head><meta name="viewport" content="width=device-width"><meta http-equiv="X-UA-Compatible" content="IE=edge"></head>' +
      '<script>var h="Content-Security-Policy"</script>'
    expect(hasCspMeta(html)).toBe(false)
    expect(stripCspMeta(html)).toBe(html)
  })
})

describe('validateArtifact csp-meta row', () => {
  const files = [{ kind: 'zip' as const, sizeBytes: 1000, maxSizeBytes: 5 * 1024 * 1024 }]

  it('fails a Mintegral artifact that still carries a CSP meta', () => {
    const row = validateArtifact({ networkId: 'mintegral', html: CODEGEN_HEAD, files }).find(
      (c) => c.id === 'csp-meta',
    )
    expect(row?.status).toBe('failed')
  })

  it('adds no row when the artifact is clean or the network is not Mintegral', () => {
    const clean = validateArtifact({ networkId: 'mintegral', html: stripCspMeta(CODEGEN_HEAD), files })
    expect(clean.some((c) => c.id === 'csp-meta')).toBe(false)
    const other = validateArtifact({ networkId: 'applovin', html: CODEGEN_HEAD, files })
    expect(other.some((c) => c.id === 'csp-meta')).toBe(false)
  })
})
