import { getAdapter } from '../packager/network-adapters'
import { validateLauncher } from '../packager/launcher-builder'
import { getNetwork, FORBIDDEN_STRING_HINTS } from '../networks'
import { zipRootFilesVerdict } from './zip-root-files'
import type { ArtifactFileKind, CheckResult } from '../types'
import { extractAxonUsage, validateAxonEvents } from './axon-events'
import { extractLunaUsage, validateLunaEvents } from './luna-events'
import {
  parseHostileMp3Marker,
  parseRiskyAudioMarker,
} from './audio-format-check'
import { scanLoaderHealth } from './loader-health'
import { findTextDataUris } from './data-uri-encoding'
import { hasCspMeta } from './csp-meta'
import { detectRegionalParams, extractStoreUrls } from './store-url-extractor'

/**
 * Call to action attached to every iOS/WebKit audio-risk warning.
 *
 * These two checks are heuristics over a format WebKit decodes differently from
 * Chrome, and neither the packager nor this validator can run WebAudio — a warn
 * here is "unknown on iOS", not "probably fine". Without an explicit next step
 * the row reads as cosmetic and ships unverified, so state the two ways out.
 *
 * Kept FIRST in `details`: the file list that follows is long and gets truncated
 * by narrow report panels, which would hide a trailing CTA.
 */
export const IOS_AUDIO_RISK_CTA =
  'MUST be validated on a real iOS device in Safari, or fixed (re-encode the files below).'

/** Substring identifying a usable Google Play Store URL (mirrors the packager). */
const GOOGLE_PLAY_MARKER = 'play.google.com/store/apps/details'

export interface ArtifactFileCheckInput {
  kind: ArtifactFileKind
  sizeBytes: number
  /** Size ceiling for this file kind; null/undefined = no limit enforced. */
  maxSizeBytes?: number | null
}

export interface ValidateArtifactInput {
  networkId: string
  /** Primary artifact HTML content (for zip networks: the inner HTML). */
  html?: string | null
  /** launcher.html content — launcher-payload networks only. */
  launcherHtml?: string | null
  files: ArtifactFileCheckInput[]
  /**
   * Source dist directory, when available (packaging time). Enables
   * source-scan checks (Axon/Luna event literals, store-URL regional params) that
   * cannot run against the packed artifact alone; revalidation over S3
   * artifacts omits it and those checks are skipped.
   */
  buildDir?: string
  /**
   * Archive entry paths of a zip artifact. Enables the `zip-root-files` check
   * for networks that declare `NetworkConfig.zipRootFiles`; omitted → skipped
   * (an html artifact, or a caller that only has the inner HTML).
   */
  zipEntries?: string[]
}

function formatBytes(n: number): string {
  return `${(n / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * Forbidden string literals actually present in the built HTML — the same
 * naive substring scan network upload validators run (see
 * BaseAdapter.getForbiddenStrings; e.g. Moloco rejects a creative on any
 * `mraid.js` hit, even inside a comment or a conditional). Returns [] for
 * unknown networks.
 */
export function findForbiddenLiterals(
  networkId: string,
  html: string,
): string[] {
  if (!getNetwork(networkId)) return []
  const adapter = getAdapter(networkId)
  return [
    ...adapter.getForbiddenStrings().filter((s) => html.includes(s)),
    // Shape rules report under their label, so a caller (and the hint lookup)
    // cannot tell the two kinds apart — which is the point.
    ...adapter
      .getForbiddenPatterns()
      .filter((p) => p.re.test(html))
      .map((p) => p.label),
  ]
}

/**
 * Static validation of one packaged network artifact → flat CheckResult[]
 * (spec §3 "validation" module). Composes the per-network static checks the
 * Cocos extension runs in its Validate window: size limits per file kind,
 * forbidden/required strings, loader health, launcher checks, audio markers,
 * store-URL presence, Axon/Luna events.
 */
export function validateArtifact(input: ValidateArtifactInput): CheckResult[] {
  const network = getNetwork(input.networkId)
  if (!network) {
    return [
      {
        id: 'network-known',
        label: 'Network is registered',
        status: 'failed',
        details: `Unknown network id: ${input.networkId}`,
      },
    ]
  }

  const checks: CheckResult[] = []
  const html = input.html ?? null

  for (const file of input.files) {
    const limit = file.maxSizeBytes ?? null
    const over = limit !== null && file.sizeBytes > limit
    checks.push({
      id: `size-${file.kind}`,
      label: `${file.kind} size within limit`,
      status: over ? 'failed' : 'passed',
      details:
        limit === null
          ? `${formatBytes(file.sizeBytes)} (no limit)`
          : `${formatBytes(file.sizeBytes)} of ${formatBytes(limit)}`,
    })
  }

  if (input.zipEntries) {
    const verdict = zipRootFilesVerdict(input.networkId, input.zipEntries)
    if (verdict) {
      checks.push({
        id: 'zip-root-files',
        label: `Archive root has ${verdict.required.join(' + ')}`,
        status: verdict.missing.length ? 'failed' : 'passed',
        details: verdict.details,
      })
    }
  }

  if (html !== null) {
    const adapter = getAdapter(input.networkId)

    const forbidden = findForbiddenLiterals(input.networkId, html)
    checks.push({
      id: 'forbidden-strings',
      label: 'No forbidden strings',
      status: forbidden.length ? 'failed' : 'passed',
      details: forbidden.length
        ? [
            `Found: ${forbidden.join(', ')}`,
            // Same remediation text the packager attaches when it aborts, so a
            // revalidation over an already-uploaded artifact is as actionable
            // as a failed build.
            ...forbidden
              .map((needle) => FORBIDDEN_STRING_HINTS[needle])
              .filter((hint): hint is string => Boolean(hint)),
          ].join(' ')
        : null,
    })

    const missing = adapter
      .getRequiredStrings()
      .filter((s) => !html.includes(s))
    checks.push({
      id: 'required-strings',
      label: 'Required strings present',
      status: missing.length ? 'failed' : 'passed',
      details: missing.length ? `Missing: ${missing.join(', ')}` : null,
    })

    for (const loaderCheck of scanLoaderHealth(html, {
      mraid: network.mraid,
    })) {
      checks.push({
        id: `loader-${loaderCheck.id}`,
        label: `Loader health: ${loaderCheck.id.replace(/_/g, ' ')}`,
        status: loaderCheck.pass ? 'passed' : 'failed',
        details: loaderCheck.pass ? null : loaderCheck.detail,
      })
    }

    const riskyAudio = parseRiskyAudioMarker(html)
    if (riskyAudio.length) {
      checks.push({
        id: 'risky-audio',
        label: 'No iOS-risky audio (ogg/opus/webm)',
        status: 'warning',
        details: `${IOS_AUDIO_RISK_CTA} Safari/iOS may fail to decode: ${riskyAudio.join(', ')}`,
      })
    }

    const hostileMp3 = parseHostileMp3Marker(html)
    if (hostileMp3.length) {
      checks.push({
        id: 'hostile-mp3',
        label: 'No WebKit-hostile MP3 (ultra-short VBR/Xing)',
        status: 'warning',
        details: `${IOS_AUDIO_RISK_CTA} Heuristic flagged: ${hostileMp3.join(', ')}`,
      })
    }

    // Row only on a hit, like the audio markers: AppLovin rejects any
    // non-base64 inlined asset; other networks are not known to, so warn.
    const textUris = findTextDataUris(html)
    if (textUris.length) {
      checks.push({
        id: 'data-uri-encoding',
        label: 'Inlined assets are base64-encoded',
        status: input.networkId === 'applovin' ? 'failed' : 'warning',
        details: `Not base64 (AppLovin rejects these; playable-kit re-encodes SVG on repackage): ${textUris.join(' | ')}`,
      })
    }

    // Row only on a hit: the Mintegral tester cannot see gameReady/install
    // through a page CSP; the packager strips it, so a hit is an old export.
    if (input.networkId === 'mintegral' && hasCspMeta(html)) {
      checks.push({
        id: 'csp-meta',
        label: 'No Content-Security-Policy meta',
        status: 'failed',
        details:
          'The page CSP blocks the scripts Mintegral injects, so gameReady, gameEnd and install go undetected. Repackage with playable-kit 0.5.4+.',
      })
    }

    if (network.requiresStoreUrl) {
      const hasStoreUrl = html.includes(GOOGLE_PLAY_MARKER)
      checks.push({
        id: 'store-url',
        label: 'Google Play store URL present',
        status: hasStoreUrl ? 'passed' : 'warning',
        details: hasStoreUrl
          ? null
          : 'The network validator greps for a play.google.com/store/apps/details URL',
      })
    }
  }

  if (network.format === 'launcher-payload' && input.launcherHtml) {
    for (const launcherCheck of validateLauncher(input.launcherHtml)) {
      checks.push({
        id: `launcher-${launcherCheck.id}`,
        label: launcherCheck.label,
        status: launcherCheck.ok ? 'passed' : 'failed',
        details: launcherCheck.ok ? null : (launcherCheck.detail ?? null),
      })
    }
  }

  if (input.buildDir) {
    if (input.networkId === 'applovin') {
      const usage = extractAxonUsage(input.buildDir)
      for (const axonCheck of validateAxonEvents(usage)) {
        checks.push({
          id: `axon-${axonCheck.id}`,
          label: axonCheck.label,
          status: axonCheck.ok
            ? 'passed'
            : axonCheck.level === 'error'
              ? 'failed'
              : 'warning',
          details: axonCheck.ok ? null : (axonCheck.detail ?? null),
        })
      }
    }

    // Luna custom events — same dispatch as Axon. Static usage only, so the
    // 32/256 caps are not among these rows (they need real fire counts; the
    // preview panel computes them). 'info' rows are always ok:true and land as
    // 'passed', which is what they are: a reported fact, not a verdict.
    if (input.networkId === 'luna') {
      const usage = extractLunaUsage(input.buildDir)
      for (const lunaCheck of validateLunaEvents(usage)) {
        checks.push({
          id: `luna-${lunaCheck.id}`,
          label: lunaCheck.label,
          status: lunaCheck.ok
            ? 'passed'
            : lunaCheck.level === 'error'
              ? 'failed'
              : 'warning',
          details: lunaCheck.ok ? null : (lunaCheck.detail ?? null),
        })
      }
    }

    const regional = extractStoreUrls(input.buildDir).flatMap((url) =>
      detectRegionalParams(url),
    )
    if (regional.length) {
      checks.push({
        id: 'store-url-regional',
        label: 'No regional store-URL params',
        status: 'warning',
        details: `Remove regional params so the creative serves globally: ${[...new Set(regional)].join(', ')}`,
      })
    }
  }

  return checks
}

/** Aggregate CheckResult[] → the artifact's checksStatus. */
export function summarizeChecks(
  checks: CheckResult[],
): 'passed' | 'warning' | 'failed' {
  if (checks.some((c) => c.status === 'failed')) return 'failed'
  if (checks.some((c) => c.status === 'warning')) return 'warning'
  return 'passed'
}
