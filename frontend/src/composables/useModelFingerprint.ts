/**
 * Model fingerprint probe for a single account.
 *
 * Ports the detection approach of ModelTrace (https://github.com/xqy2006/ModelTrace, MIT
 * license) into Sub2API: send 3 independent "first-instinct random integer" challenges
 * through the account's existing test-connection channel, then score the pooled digit
 * distribution against ModelTrace's pre-built GPT/Claude fingerprint bank, entirely in the
 * browser. No backend changes; no data leaves the browser except the existing test request.
 *
 * This never changes routing or account state. Low/mismatched confidence is expected and
 * correct for accounts outside the GPT/Claude bank (Gemini, Grok, Antigravity, custom
 * models, etc.) -- the underlying algorithm is an open-set rejector, not a forced guess.
 */
import { buildApiUrl } from '@/api/client'
import { ADMIN_UI_REQUEST_HEADER } from '@/api/adminUIRequest'

// ModelTrace's challenge generator + fingerprint scorer (~120 KB combined) are loaded via
// dynamic import() inside runModelFingerprintProbe() below, rather than imported statically
// here. That keeps this vendored code out of the AccountsView bundle for every normal page
// load -- it only downloads the moment an admin actually opens the fingerprint probe.

export interface FingerprintChallenge {
  id: string
  expected_count: number
  prompt: string
}

export interface FingerprintProbeOutput {
  text: string
  expected_count: number
}

export interface FingerprintModelResult {
  model: string
  display_name: string
  probability: number
  in_library_probability: number
  conditional_probability: number
  profile_similarity: number
  score: number
  family: string
  family_name: string
}

export interface FingerprintFamilyProbability {
  family: string
  display_name: string
  probability: number
}

export interface FingerprintAnalysis {
  prediction: string
  prediction_name: string
  probability: number
  in_library_probability: number
  decision: 'accept' | 'reject'
  accepted_model: string | null
  accepted_model_name: string
  reject_reason: string | null
  reject_reason_zh: string | null
  unknown_probability: number
  known_total_probability: number
  runner_up_candidate: string | null
  runner_up_probability: number
  used_outputs: number
  results: FingerprintModelResult[]
  family_prediction: string
  family_prediction_name: string
  family_probability: number
  family_probabilities: FingerprintFamilyProbability[]
  method: string
}

export type FingerprintStage = 'probing' | 'analyzing' | 'done'

export interface FingerprintProgress {
  stage: FingerprintStage
  current: number
  total: number
}

// Platform -> ModelTrace family id, used to flag a mismatch between the account's
// configured platform and the behaviorally-detected family. Platforms with no family
// in the bank (gemini, grok, antigravity, ...) simply never match -- the UI shows the
// raw result without a mismatch claim for those.
const PLATFORM_FAMILY: Record<string, string> = {
  openai: 'gpt',
  claude: 'claude'
}

export function expectedFamilyForPlatform(platform: string | undefined | null): string | null {
  if (!platform) return null
  return PLATFORM_FAMILY[platform] ?? null
}

let bankPromise: Promise<any> | null = null

function loadBank(): Promise<any> {
  if (!bankPromise) {
    const url = `${import.meta.env.BASE_URL}modeltrace/unified_bank.json`
    bankPromise = fetch(url, { cache: 'force-cache' })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`指纹库加载失败（HTTP ${response.status}）`)
        }
        return response.json()
      })
      .catch((error) => {
        // Allow a retry on the next call instead of caching a permanent failure.
        bankPromise = null
        throw error
      })
  }
  return bankPromise
}

async function probeOnce(
  accountId: number,
  modelId: string,
  prompt: string,
  signal: AbortSignal
): Promise<string> {
  const url = buildApiUrl(`/admin/accounts/${accountId}/test`)
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${localStorage.getItem('auth_token')}`,
      'Content-Type': 'application/json',
      [ADMIN_UI_REQUEST_HEADER]: '1'
    },
    body: JSON.stringify({ model_id: modelId, prompt }),
    signal
  })

  if (!response.ok) {
    throw new Error(`HTTP error! status: ${response.status}`)
  }

  const reader = response.body?.getReader()
  if (!reader) {
    throw new Error('Empty response body')
  }

  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let testSucceeded = false
  let errorMessage = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const jsonStr = line.slice(6).trim()
      if (!jsonStr) continue
      let event: { type?: string; text?: string; success?: boolean; error?: string }
      try {
        event = JSON.parse(jsonStr)
      } catch {
        continue
      }
      switch (event.type) {
        case 'content':
          if (event.text) content += event.text
          break
        case 'test_complete':
          testSucceeded = Boolean(event.success)
          if (!testSucceeded) errorMessage = event.error || 'Account test failed'
          break
        case 'error':
          errorMessage = event.error || 'Unknown error'
          break
      }
    }
  }

  if (!content && errorMessage) {
    throw new Error(errorMessage)
  }
  return content
}

export interface FingerprintProbeResult {
  analysis: FingerprintAnalysis
  challenges: FingerprintChallenge[]
  outputs: FingerprintProbeOutput[]
}

/**
 * Runs the full probe: generate 3 challenges, send each through the account's existing
 * test-connection SSE endpoint, then score the pooled result against the local bank.
 * Probes run sequentially (one at a time) to stay within a single-concurrency account slot
 * and to keep per-challenge errors isolated.
 */
export async function runModelFingerprintProbe(
  accountId: number,
  modelId: string,
  signal: AbortSignal,
  onProgress?: (progress: FingerprintProgress) => void
): Promise<FingerprintProbeResult> {
  const [{ generateChallenges }, { analyzeGlobalOutputs }] = await Promise.all([
    // @ts-expect-error -- vendored upstream JS module, see LICENSE-ModelTrace (MIT)
    import('@/vendor/modeltrace/challenge-browser.js'),
    // @ts-expect-error -- vendored upstream JS module, see LICENSE-ModelTrace (MIT)
    import('@/vendor/modeltrace/fingerprint-core.js')
  ])
  const challenges: FingerprintChallenge[] = generateChallenges(3)
  const outputs: FingerprintProbeOutput[] = []

  for (let i = 0; i < challenges.length; i += 1) {
    onProgress?.({ stage: 'probing', current: i + 1, total: challenges.length })
    const text = await probeOnce(accountId, modelId, challenges[i].prompt, signal)
    outputs.push({ text, expected_count: challenges[i].expected_count })
  }

  onProgress?.({ stage: 'analyzing', current: challenges.length, total: challenges.length })
  const bank = await loadBank()
  const analysis = analyzeGlobalOutputs(outputs, bank) as FingerprintAnalysis
  onProgress?.({ stage: 'done', current: challenges.length, total: challenges.length })

  return { analysis, challenges, outputs }
}
