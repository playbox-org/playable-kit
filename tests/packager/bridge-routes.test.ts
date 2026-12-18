import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { getAdapter } from '../../src/packager/network-adapters'
import { HtmlBuilder } from '../../src/packager/html-builder'
import { NETWORKS } from '../../src/networks'
import type { PackageConfig } from '../../src/types'

/**
 * Where each network's bridge sends the game's plbx_html calls.
 *
 * A game is written once against plbx_html and packed for every network; the
 * bridge alone turns download()/game_end() into that network's own call. The
 * platform validator relies on this table: once a played build shows the game
 * reached plbx_html.download, every other build of the same game counts its CTA
 * as wired by the bridge (PLA-1478). So a change here is a change to what the
 * validator may assume — update this table on purpose, never to make it pass.
 * A network added to NETWORKS without a row fails until someone decides it.
 */
type Route = {
  download: string
  game_end: string
  /** A game that calls window.open(link) itself, bypassing download(). */
  open: string
  /** A game that calls window.install() itself; TypeError where nothing defines it. */
  install: string
  hideDownload: boolean
}

const MRAID: Route = { download: 'mraid.open', game_end: '-', open: 'mraid.open', install: 'mraid.open', hideDownload: false }
const PLAIN: Route = { download: 'window.open', game_end: '-', open: 'window.open', install: 'TypeError', hideDownload: false }
const FB: Route = { download: 'FbPlayableAd.onCTAClick', game_end: '-', open: 'FbPlayableAd.onCTAClick', install: 'FbPlayableAd.onCTAClick', hideDownload: false }
const TT: Route = { download: 'playableSDK.openAppStore', game_end: '-', open: 'playableSDK.openAppStore', install: 'playableSDK.openAppStore', hideDownload: false }

const ROUTES: Record<string, Route> = {
  preview: PLAIN,
  plbx: PLAIN,
  applovin: MRAID,
  unity: MRAID,
  ironsource: MRAID,
  adcolony: MRAID,
  digitalturbine: MRAID,
  appreciate: MRAID,
  appier: MRAID,
  revx: MRAID,
  chartboost: MRAID,
  liftoff: MRAID,
  mytarget: MRAID,
  adikteev: MRAID,
  bigabid: MRAID,
  inmobi: MRAID,
  // Its own bridge: download goes through the macro beacons, a direct call does not.
  molocoV2: { ...MRAID, open: 'window.open', install: 'TypeError' },
  facebook: FB,
  moloco: FB,
  snapchat: { download: 'ScPlayableAd.onCTAClick', game_end: '-', open: 'ScPlayableAd.onCTAClick', install: 'ScPlayableAd.onCTAClick', hideDownload: false },
  google: { download: 'ExitApi.exit', game_end: '-', open: 'ExitApi.exit', install: 'ExitApi.exit', hideDownload: true },
  tiktok: TT,
  pangle: TT,
  vungle: { download: 'postMessage:download', game_end: 'postMessage:complete', open: 'postMessage:download', install: 'postMessage:download', hideDownload: false },
  mintegral: { download: 'window.install', game_end: 'window.gameEnd', open: 'window.install', install: 'window.install', hideDownload: false },
  luna: { download: 'Luna.InstallFullGame', game_end: 'Luna.GameEnded', open: 'Luna.InstallFullGame', install: 'Luna.InstallFullGame', hideDownload: false },
  gdt: { download: 'GDT.onClick', game_end: '-', open: 'GDT.onClick', install: 'GDT.onClick', hideDownload: false },
  // No bridge of their own: download is a plain window.open.
  tapjoy: PLAIN,
  smadex: PLAIN,
  rubeex: PLAIN,
  nefta: PLAIN,
  bigo: PLAIN,
  kwai: PLAIN,
  newsbreak: PLAIN,
  yandex: PLAIN,
}

const config: PackageConfig = {
  storeUrlIos: 'https://apps.apple.com/app/id1',
  storeUrlAndroid: 'https://play.google.com/store/apps/details?id=com.test',
  orientation: 'portrait',
}

/**
 * Packs an empty page for the network and runs its scripts in a sandbox whose SDK globals record every call.
 * window.install exists only where a bridge assigns it or, on Mintegral, where the container provides it.
 */
function routesOf(id: string, containerInstall = id === 'mintegral', packed: PackageConfig = config): Route {
  const calls: string[] = []
  const rec = (name: string) => () => {
    calls.push(name)
    return null
  }
  const win: Record<string, unknown> = {
    navigator: { userAgent: 'test' },
    location: { href: '' },
    console: { log() {}, info() {}, warn() {}, error() {} },
    addEventListener() {},
    removeEventListener() {},
    document: { querySelectorAll: () => [], addEventListener() {}, visibilityState: 'visible' },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    innerWidth: 320,
    innerHeight: 480,
    open: rec('window.open'),
    ...(containerInstall ? { install: rec('window.install') } : {}),
    gameEnd: rec('window.gameEnd'),
    mraid: { open: rec('mraid.open'), getState: () => 'default', addEventListener() {}, removeEventListener() {}, isViewable: () => true },
    FbPlayableAd: { onCTAClick: rec('FbPlayableAd.onCTAClick') },
    ScPlayableAd: { onCTAClick: rec('ScPlayableAd.onCTAClick') },
    ExitApi: { exit: rec('ExitApi.exit') },
    playableSDK: { openAppStore: rec('playableSDK.openAppStore') },
    Luna: { Unity: { Playable: { InstallFullGame: rec('Luna.InstallFullGame') }, LifeCycle: { GameEnded: rec('Luna.GameEnded') } } },
    GDTUnSdk: function () {
      return { playAble: { onClick: rec('GDT.onClick') } }
    },
    parent: { postMessage: (message: unknown) => calls.push(`postMessage:${String(message)}`) },
  }
  win.window = win
  const builder = new HtmlBuilder('<!DOCTYPE html><html><head></head><body></body></html>')
  getAdapter(id).transform(builder, packed)
  // Our own builder output, not untrusted HTML: inline scripts are exactly <script>…</script>.
  const scripts = builder
    .toHtml()
    .split('<script>')
    .slice(1)
    .map((part) => part.split('</script>')[0])
  for (const code of scripts) {
    try {
      vm.runInNewContext(code, win)
    } catch {
      /* scripts that need a real DOM are not under test here */
    }
  }
  const bridge = win.plbx_html as Record<string, (...args: unknown[]) => unknown>
  const w = win as Record<string, (...args: unknown[]) => unknown>
  const after = (act: () => void): string => {
    calls.length = 0
    try {
      act()
    } catch (error) {
      if (!(error instanceof TypeError)) throw error
      calls.push('TypeError')
    }
    return calls.join('+') || '-'
  }
  return {
    download: after(() => bridge.download()),
    game_end: after(() => bridge.game_end()),
    open: after(() => w.open('https://example.com')),
    install: after(() => w.install()),
    hideDownload: !!bridge.is_hide_download(),
  }
}

describe('each bridge routes plbx_html to its network', () => {
  it('every network has a decided route', () => {
    expect(Object.keys(NETWORKS).filter((id) => !(id in ROUTES))).toEqual([])
  })

  for (const id of Object.keys(ROUTES)) {
    it(id, () => {
      expect(routesOf(id)).toEqual(ROUTES[id])
    })
  }

  // A build packed without store links: networks that open the build's own link do nothing,
  // MRAID still calls mraid.open() with no URL, SDK networks resolve the store themselves.
  it.each([
    ['applovin', 'mraid.open'],
    ['tapjoy', '-'],
    ['mintegral', 'window.install'],
    ['facebook', 'FbPlayableAd.onCTAClick'],
    ['google', 'ExitApi.exit'],
    ['tiktok', 'playableSDK.openAppStore'],
    ['vungle', 'postMessage:download'],
  ])('%s download() without a store link: %s', (id, route) => {
    const noLinks = { ...config, storeUrlIos: '', storeUrlAndroid: '' }
    expect(routesOf(id, id === 'mintegral', noLinks).download).toBe(route)
  })

  it('mintegral without the container install() still opens the link', () => {
    expect(routesOf('mintegral', false)).toEqual({
      ...ROUTES.mintegral,
      download: 'window.open',
      open: 'window.open',
      install: 'TypeError',
    })
  })
})
