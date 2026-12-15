import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import JSZip from 'jszip'
import { packageForNetworks } from '../../src/packager/packager'
import { join } from 'path'
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  rmSync,
  readFileSync,
  readdirSync,
} from 'fs'

const FIXTURES = join(__dirname, '../fixtures')
const MOCK_BUILD = join(FIXTURES, 'mock-build')
const PACK_OUTPUT = join(FIXTURES, 'pack-output')

beforeAll(() => {
  mkdirSync(MOCK_BUILD, { recursive: true })
  mkdirSync(join(MOCK_BUILD, 'assets'), { recursive: true })
  // Create a minimal Cocos-like build output
  writeFileSync(
    join(MOCK_BUILD, 'index.html'),
    '<!DOCTYPE html><html><head><title>Game</title></head><body><script src="main.js"></script></body></html>',
  )
  writeFileSync(join(MOCK_BUILD, 'main.js'), 'console.log("game");')
  writeFileSync(join(MOCK_BUILD, 'assets', 'sprite.png'), Buffer.alloc(200))
})

afterAll(() => {
  if (existsSync(MOCK_BUILD))
    rmSync(MOCK_BUILD, { recursive: true, force: true })
  if (existsSync(PACK_OUTPUT))
    rmSync(PACK_OUTPUT, { recursive: true, force: true })
})

const defaultConfig = {
  storeUrlIos: 'https://apps.apple.com/app/123',
  storeUrlAndroid: 'https://play.google.com/store/apps/details?id=com.test',
  orientation: 'portrait' as const,
}

describe('splash default (loader path)', () => {
  it('default config emits no splash markup', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: join(PACK_OUTPUT, 'splash-default'),
      networks: ['applovin'],
      config: defaultConfig,
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    expect(html).not.toContain('id="s"')
    expect(html).not.toContain('window.__plbx_splash_hide=function(')
  })

  it('showSplash: true emits the splash markup', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: join(PACK_OUTPUT, 'splash-on'),
      networks: ['applovin'],
      config: { ...defaultConfig, showSplash: true },
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    expect(html).toContain('id="s"')
    expect(html).toContain('window.__plbx_splash_hide=function(')
  })
})

describe('custom splash logo size', () => {
  const logoConfig = {
    ...defaultConfig,
    showSplash: true,
    customSplashLogo: join(FIXTURES, 'fake-texture.png'),
  }

  it('carries config.splashLogoScale into the packaged HTML', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: join(PACK_OUTPUT, 'scale'),
      networks: ['applovin'],
      config: { ...logoConfig, splashLogoScale: 64 },
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    expect(html).toContain('width:64vmin')
    expect(html).not.toContain('width:26vmin')
  })

  it('defaults to 26vmin when the config omits a scale', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: join(PACK_OUTPUT, 'scale-default'),
      networks: ['applovin'],
      config: logoConfig,
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    expect(html).toContain('width:26vmin')
  })

  it('applies the same scale to every emitted encoding', async () => {
    // Two generateFullHtml call sites build the base64 output and its base122
    // sibling. Threading the scale into only one would silently ship two
    // differently-sized splashes from a single package run.
    const outDir = join(PACK_OUTPUT, 'scale-encodings')
    await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: outDir,
      networks: ['applovin'],
      config: {
        ...logoConfig,
        splashLogoScale: 71,
        assetEncodings: ['base64', 'base122'],
      },
    })
    const htmlFiles = readdirSync(join(outDir, 'applovin')).filter((f) =>
      f.endsWith('.html'),
    )
    expect(htmlFiles.length).toBeGreaterThan(1) // both encodings emitted
    for (const f of htmlFiles) {
      const html = readFileSync(join(outDir, 'applovin', f), 'utf-8')
      expect(html, `${f} splash scale`).toContain('width:71vmin')
    }
  })
})

describe('packageForNetworks', () => {
  it('should package for a single HTML network', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
    })
    expect(result.results).toHaveLength(1)
    expect(result.results[0].networkId).toBe('applovin')
    expect(result.results[0].format).toBe('html')
    expect(result.results[0].outputSize).toBeGreaterThan(0)
    expect(existsSync(result.results[0].outputPath)).toBe(true)
  })

  it('should package for a ZIP network', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['google'],
      config: defaultConfig,
    })
    // google ships three archives: both-orientations + one per fixed orientation
    expect(result.results.map((r) => r.networkId).sort()).toEqual([
      'google',
      'google-landscape',
      'google-portrait',
    ])
    for (const r of result.results) {
      expect(r.format).toBe('zip')
      expect(r.outputPath).toContain('.zip')
      expect(existsSync(r.outputPath)).toBe(true)
      expect(r.outputSize).toBeGreaterThan(0)
    }
    const byId = Object.fromEntries(
      result.results.map((r) => [r.networkId, r.outputPath]),
    )
    expect(byId['google-portrait']).toContain('_portrait.zip')
    expect(byId['google-landscape']).toContain('_landscape.zip')
    expect(byId['google']).not.toContain('_portrait')
  })

  // Tencent 优量汇 rejects the upload without a root config.json, and the
  // forbidden-string scan (document.write / crossorigin / mraid.js) must pass
  // on a REAL packaged build, not just on the adapter's own snippets.
  it('gdt ships root index.html + config.json with play_direction', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['gdt'],
      config: { ...defaultConfig, orientation: 'landscape' },
    })
    expect(result.results).toHaveLength(1)
    expect(result.results[0].networkId).toBe('gdt')
    const zip = await JSZip.loadAsync(readFileSync(result.results[0].outputPath))
    expect(Object.keys(zip.files).sort()).toEqual(['config.json', 'index.html'])
    const cfg = JSON.parse(await zip.file('config.json')!.async('string'))
    expect(cfg.config).toEqual({ play_direction: 2 })
    const html = await zip.file('index.html')!.async('string')
    expect(html).toContain('playAble.onClick()')
    expect(html).toContain('/unjs/unsdk.js"></script>')
  })

  it('google orientation archives differ from the primary by the head meta only', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['google'],
      config: defaultConfig,
    })
    const htmlOf = async (zipPath: string) => {
      const zip = await JSZip.loadAsync(readFileSync(zipPath))
      return zip.file('index.html')!.async('string')
    }
    const byId = Object.fromEntries(
      result.results.map((r) => [r.networkId, r.outputPath]),
    )
    const [primary, portrait, landscape] = await Promise.all(
      ['google', 'google-portrait', 'google-landscape'].map((id) =>
        htmlOf(byId[id]),
      ),
    )
    expect(primary).toContain(
      '<meta name="ad.orientation" content="portrait,landscape">',
    )
    expect(portrait).toContain(
      '<meta name="ad.orientation" content="portrait">',
    )
    expect(portrait).toContain(
      '<meta name="ad.size" content="width=320,height=480">',
    )
    expect(landscape).toContain(
      '<meta name="ad.orientation" content="landscape">',
    )
    expect(landscape).toContain(
      '<meta name="ad.size" content="width=480,height=320">',
    )
    const strip = (h: string) =>
      h.replace(/<meta name="ad\.(size|orientation)"[^>]*>/g, '')
    expect(strip(portrait)).toBe(strip(primary))
    expect(strip(landscape)).toBe(strip(primary))
  })

  it('google (loader path): payload + JSZip + loader ship as one game.js, index.html keeps the boot', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: join(PACK_OUTPUT, 'google-game-js'),
      networks: ['google'],
      config: { ...defaultConfig, showSplash: true },
    })
    const zip = await JSZip.loadAsync(readFileSync(result.results[0].outputPath))
    expect(Object.keys(zip.files).sort()).toEqual(['game.js', 'index.html'])
    const html = await zip.file('index.html')!.async('string')
    const js = await zip.file('game.js')!.async('string')
    expect(js).toContain('window.__plbx_zip = "')
    expect(js).toContain('JSZip')
    expect(html).not.toContain('__plbx_zip')
    expect(html).toContain('window.__plbx_splash_hide=function(')
    expect(html).toContain('<script type="module" src="game.js"')
    // nothing of the game left inline: the module tag closes the body
    expect(html).toMatch(/<script type="module" src="game\.js"[^>]*><\/script>\s*<\/body>/)
  })

  it('google with the legacy systemjs loader stays one inline document', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: join(PACK_OUTPUT, 'google-legacy'),
      networks: ['google'],
      config: { ...defaultConfig, legacyLoaderNetworks: ['google'] },
    })
    const zip = await JSZip.loadAsync(readFileSync(result.results[0].outputPath))
    expect(Object.keys(zip.files)).toEqual(['index.html'])
    expect(await zip.file('index.html')!.async('string')).toContain('window.__zip = "')
  })

  it('should package for multiple networks', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin', 'google', 'facebook'],
      config: defaultConfig,
    })
    // facebook has dualFormat=true → 2 results (html + zip);
    // google emits 3 archives (both-orientations + portrait + landscape)
    expect(result.results).toHaveLength(6)
    expect(result.totalTime).toBeGreaterThan(0)
  })

  it('should produce dual format outputs for dualFormat networks', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['facebook'],
      config: defaultConfig,
    })
    expect(result.results).toHaveLength(2)
    const formats = result.results.map((r) => r.format)
    expect(formats).toContain('html')
    expect(formats).toContain('zip')
  })

  it('should produce dual format outputs for liftoff (html + self-contained zip)', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['liftoff'],
      config: defaultConfig,
    })
    expect(result.results).toHaveLength(2)
    const htmlResult = result.results.find((r) => r.format === 'html')
    const zipResult = result.results.find((r) => r.format === 'zip')
    expect(htmlResult).toBeDefined()
    expect(zipResult).toBeDefined()
    expect(htmlResult!.outputSize).toBeGreaterThan(0)
    expect(zipResult!.outputSize).toBeGreaterThan(0)
    // ZIP should contain self-contained HTML (smaller than raw HTML due to compression)
    expect(zipResult!.outputPath).toContain('.zip')
    // HTML output should contain inlined assets
    const html = readFileSync(htmlResult!.outputPath, 'utf-8')
    expect(html).toContain('window.__plbx_zip')
    expect(html).toContain('mraid.js')
  })

  it('should embed runtime loader in HTML output', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
    })
    const htmlPath = result.results[0].outputPath
    const html = readFileSync(htmlPath, 'utf-8')
    expect(html).toContain('window.__plbx_zip')
    expect(html).toContain('window.__plbx_res')
    expect(html).toContain('JSZip')
    expect(html).toContain('plbx_boot')
  })

  it('should validate size limits', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
    })
    // Our mock build is tiny, should be within limit
    expect(result.results[0].withinLimit).toBe(true)
  })

  it('should call onProgress callback', async () => {
    const onProgress = vi.fn()
    await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
      onProgress,
    })
    expect(onProgress).toHaveBeenCalledWith('applovin', 'starting')
    expect(onProgress).toHaveBeenCalledWith('applovin', 'done')
  })

  it('should handle unknown network gracefully', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['nonexistent'],
      config: defaultConfig,
    })
    expect(result.results[0].withinLimit).toBe(false)
    expect(result.results[0].outputSize).toBe(0)
  })

  it('should throw when build HTML is missing', async () => {
    await expect(
      packageForNetworks({
        buildDir: '/nonexistent/path',
        outputDir: PACK_OUTPUT,
        networks: ['applovin'],
        config: defaultConfig,
      }),
    ).rejects.toThrow('Build HTML not found')
  })
})

describe('validator-forbidden string enforcement', () => {
  it('should succeed for mintegral when HTML is clean', async () => {
    const onProgress = vi.fn()
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mintegral'],
      config: defaultConfig,
      onProgress,
    })
    expect(result.results).toHaveLength(1)
    expect(result.results[0].outputPath).not.toBe('')
    expect(result.results[0].outputSize).toBeGreaterThan(0)
    expect(onProgress).toHaveBeenCalledWith('mintegral', 'done')
  })

  it('mintegral inner HTML + zip filename use only letters/numbers/underscores (no dashes)', async () => {
    // Mintegral 2026 moderation: "Html file name are supported with letters,
    // Numbers, and underscores only." The auto-name path derives the playable
    // name from assetTitle / projectName / the build folder; a hyphenated source
    // like "candivore-carousel-of-seasons" must NOT leak dashes into the entry
    // name (htmlMatchesZipName → inner HTML == zip basename, so sanitize both).
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mintegral'],
      config: defaultConfig,
      templateVariables: { assetTitle: 'candivore-carousel-of-seasons' },
    })
    const out = result.results[0]
    expect((out as { error?: string }).error).toBeFalsy()
    const zip = await JSZip.loadAsync(readFileSync(out.outputPath))
    const htmlEntries = Object.keys(zip.files).filter((f) =>
      f.endsWith('.html'),
    )
    expect(htmlEntries).toHaveLength(1)
    const innerBase = htmlEntries[0]
      .replace(/\.html$/, '')
      .split('/')
      .pop()!
    expect(innerBase).toMatch(/^[A-Za-z0-9_]+$/)
    // htmlMatchesZipName: the outer .zip basename must equal the inner HTML base.
    // Split on both separators — outputPath is an OS path (backslashes on
    // Windows), unlike the zip's own always-POSIX entry names above.
    const zipBase = out.outputPath
      .split(/[\\/]/)
      .pop()!
      .replace(/\.zip$/, '')
    expect(zipBase).toBe(innerBase)
  })

  it('should fail mintegral build when injected content contains preview-util.js', async () => {
    const onProgress = vi.fn()
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mintegral'],
      config: {
        ...defaultConfig,
        // User-supplied inject that would otherwise land in the final HTML
        // and trip the PlayTurbo validator.
        customInjectBody: '/* pulled from preview-util.js docs */',
      },
      onProgress,
    })
    expect(result.results[0].outputPath).toBe('')
    expect(result.results[0].outputSize).toBe(0)
    const errorCall = onProgress.mock.calls.find(
      ([, phase]) => phase === 'error',
    )
    expect(errorCall).toBeDefined()
    expect(errorCall![2]).toContain('preview-util')
    expect(errorCall![2]).toContain('Mintegral')
  })

  it('should NOT fail applovin build when content contains preview-util.js', async () => {
    // Other networks have no forbidden list, so this string is fine for them.
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: {
        ...defaultConfig,
        customInjectBody: '/* preview-util.js ref */',
      },
    })
    expect(result.results[0].outputPath).not.toBe('')
    expect(result.results[0].outputSize).toBeGreaterThan(0)
  })
})

describe('startup version banner', () => {
  it('injects the assistant name + version banner into the HTML output', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
      packagerVersion: '0.2.3',
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    expect(html).toContain('@playbox-ai/playable-kit')
    expect(html).toContain('v0.2.3')
    expect(html).toContain('https://github.com/playbox-org/playable-kit')
  })

  it('injects the iOS iframe touch guard into the HTML output', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    expect(html).toContain("document.addEventListener('touchmove'")
  })
})

describe('store URL <head> comment (validator parity with super-html)', () => {
  it('mirrors a PackageConfig store URL as a plaintext <head> comment', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['unity'],
      config: defaultConfig,
    })
    const html = readFileSync(result.results[0].outputPath, 'utf-8')
    const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? ''
    expect(head).toContain(
      '<!-- https://play.google.com/store/apps/details?id=com.test -->',
    )
  })

  it('extracts a store URL from the build source (set_google_play_url) into a <head> comment', async () => {
    const extractBuild = join(FIXTURES, 'extract-build')
    mkdirSync(extractBuild, { recursive: true })
    writeFileSync(
      join(extractBuild, 'index.html'),
      '<!DOCTYPE html><html><head><title>Game</title></head><body><script src="main.js"></script></body></html>',
    )
    writeFileSync(
      join(extractBuild, 'main.js'),
      'plbx.set_google_play_url("https://play.google.com/store/apps/details?id=com.extracted.game");',
    )
    try {
      const result = await packageForNetworks({
        buildDir: extractBuild,
        outputDir: PACK_OUTPUT,
        networks: ['unity'],
        // No store URL in config — must come from the extracted code literal.
        config: { orientation: 'portrait' as const },
      })
      const html = readFileSync(result.results[0].outputPath, 'utf-8')
      const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? ''
      expect(head).toContain(
        '<!-- https://play.google.com/store/apps/details?id=com.extracted.game -->',
      )
      expect(result.results[0].warnings ?? []).toHaveLength(0)
    } finally {
      rmSync(extractBuild, { recursive: true, force: true })
    }
  })

  it('mirrors a Galaxy Store page as the Android link without a missing-store warning', async () => {
    const galaxyBuild = join(FIXTURES, 'galaxy-build')
    mkdirSync(galaxyBuild, { recursive: true })
    writeFileSync(
      join(galaxyBuild, 'index.html'),
      '<!DOCTYPE html><html><head><title>Game</title></head><body><script src="main.js"></script></body></html>',
    )
    writeFileSync(
      join(galaxyBuild, 'main.js'),
      'plbx.set_google_play_url("https://galaxystore.samsung.com/detail/com.galaxy.game");',
    )
    try {
      const result = await packageForNetworks({
        buildDir: galaxyBuild,
        outputDir: PACK_OUTPUT,
        networks: ['unity'],
        config: { orientation: 'portrait' as const },
      })
      const html = readFileSync(result.results[0].outputPath, 'utf-8')
      const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] ?? ''
      expect(head).toContain(
        '<!-- https://galaxystore.samsung.com/detail/com.galaxy.game -->',
      )
      expect(result.results[0].warnings ?? []).toHaveLength(0)
    } finally {
      rmSync(galaxyBuild, { recursive: true, force: true })
    }
  })
})

describe('Google Play URL warning (requiresStoreUrl networks)', () => {
  it('warns (does not fail) when Unity build has no Android store URL', async () => {
    const onProgress = vi.fn()
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD, // main.js has no store URL
      outputDir: PACK_OUTPUT,
      networks: ['unity'],
      config: { orientation: 'portrait' as const }, // no store URLs
      onProgress,
    })
    // Build still succeeds (non-fatal)
    expect(result.results[0].outputPath).not.toBe('')
    expect(result.results[0].outputSize).toBeGreaterThan(0)
    // Warning is surfaced on the result and via onProgress
    const warnings = result.results[0].warnings ?? []
    expect(warnings.some((w) => w.includes('Android store URL'))).toBe(true)
    expect(onProgress).toHaveBeenCalledWith('unity', 'done')
    const warnCall = onProgress.mock.calls.find(
      ([, phase, msg]) =>
        phase === 'processing' && /Google Play/.test(msg ?? ''),
    )
    expect(warnCall).toBeDefined()
  })

  it('does NOT warn for Unity when a Google Play URL is present', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['unity'],
      config: defaultConfig, // has play.google URL
    })
    expect(result.results[0].warnings ?? []).toHaveLength(0)
  })

  it('does NOT warn for non-requiresStoreUrl networks (applovin) without a store URL', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: { orientation: 'portrait' as const },
    })
    // applovin is not requiresStoreUrl → no Android store URL warning.
    // (Axon advisory warnings may still appear and are asserted separately.)
    const storeWarnings = (result.results[0].warnings ?? []).filter((w) =>
      w.includes('Android store URL'),
    )
    expect(storeWarnings).toHaveLength(0)
  })
})

describe('AppLovin Axon event-spec warnings', () => {
  it('stays silent when the build uses no Axon events at all (optional integration)', async () => {
    // MOCK_BUILD's main.js has no trackEvent() calls — Axon is optional, so a
    // game that never integrates it must not get an advisory on every package.
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['applovin'],
      config: defaultConfig,
    })
    const axonWarnings = (result.results[0].warnings ?? []).filter((w) =>
      w.includes('Axon'),
    )
    expect(axonWarnings).toHaveLength(0)
    expect(result.results[0].outputSize).toBeGreaterThan(0)
  })

  it('does NOT warn about Axon for non-AppLovin networks', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['unity'],
      config: defaultConfig,
    })
    const axonWarnings = (result.results[0].warnings ?? []).filter((w) =>
      w.includes('Axon'),
    )
    expect(axonWarnings).toHaveLength(0)
  })
})

describe('Regional store-URL warnings', () => {
  const regional = (r: any) =>
    (r.warnings ?? []).filter((w: string) => /regional/i.test(w))

  it('warns (any network) when a store URL carries a regional parameter', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['google'],
      config: {
        storeUrlAndroid:
          'https://play.google.com/store/apps/details?id=com.test&gl=US',
        orientation: 'portrait' as const,
      },
    })
    expect(regional(result.results[0]).length).toBeGreaterThan(0)
  })

  it('does NOT warn for a region-clean store URL', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['google'],
      config: {
        storeUrlAndroid:
          'https://play.google.com/store/apps/details?id=com.test',
        orientation: 'portrait' as const,
      },
    })
    expect(regional(result.results[0])).toHaveLength(0)
  })
})

describe('Mintegral inner HTML filename (matches outer ZIP name)', () => {
  const innerNames = async (outputPath: string): Promise<string[]> => {
    const zip = await JSZip.loadAsync(readFileSync(outputPath))
    return Object.keys(zip.files).filter((p) => !zip.files[p].dir)
  }

  it('names the inner HTML after the outer .zip basename when template is explicit (Mintegral 2026 rule)', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mintegral'],
      config: defaultConfig,
      outputTemplate: '{networkId}/RISE_play036_01.{ext}',
    })
    const r = result.results.find((x) => x.networkId === 'mintegral')!
    expect(r.outputPath).toContain('RISE_play036_01.zip')
    const names = await innerNames(r.outputPath)
    expect(names).toContain('RISE_play036_01.html')
    expect(names).not.toContain('index.html')
  })

  it('auto-names zip + inner HTML after the playable (build dir) with the DEFAULT template — works out of the box', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mintegral'],
      config: defaultConfig,
      // no outputTemplate → default {networkId}/index.{ext}; must NOT stay index
    })
    const r = result.results.find((x) => x.networkId === 'mintegral')!
    // MOCK_BUILD's folder name ("mock-build") is the derived playable name. The
    // dash is sanitized to an underscore — Mintegral moderation allows only
    // letters/numbers/underscores in the HTML/zip filename.
    expect(r.outputPath).toContain('mock_build.zip')
    expect(r.outputPath).not.toContain('mock-build.zip')
    expect(r.outputPath).not.toContain('index.zip')
    const names = await innerNames(r.outputPath)
    expect(names).toContain('mock_build.html')
    expect(names).not.toContain('index.html')
  })

  it('lets templateVariables.assetTitle override the derived playable name (default template)', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mintegral'],
      config: defaultConfig,
      templateVariables: { assetTitle: 'RISE_play036_01' },
    })
    const r = result.results.find((x) => x.networkId === 'mintegral')!
    expect(r.outputPath).toContain('RISE_play036_01.zip')
    const names = await innerNames(r.outputPath)
    expect(names).toContain('RISE_play036_01.html')
    expect(names).not.toContain('index.html')
  })

  it('does NOT rename inner HTML for other singleFileZip networks (scope = Mintegral only)', async () => {
    const result = await packageForNetworks({
      buildDir: MOCK_BUILD,
      outputDir: PACK_OUTPUT,
      networks: ['mytarget'],
      config: defaultConfig,
      outputTemplate: '{networkId}/RISE_play036_01.{ext}',
    })
    const r = result.results.find((x) => x.networkId === 'mytarget')!
    const names = await innerNames(r.outputPath)
    expect(names).toContain('index.html')
    expect(names).not.toContain('RISE_play036_01.html')
  })
})
