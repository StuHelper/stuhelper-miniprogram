import { createDomainBatchers } from '@stuhelper/sdk/batch'
import { RequestController } from './abort'
import { createCatalogDomain } from '@stuhelper/sdk/domains/catalog'
import type { SdkClient } from '@stuhelper/sdk/domains/client'
import { createProfilesDomain } from '@stuhelper/sdk/domains/profiles'
import { createReviewsDomain } from '@stuhelper/sdk/domains/reviews'
import { ApiError } from '@stuhelper/sdk/errors'
import type { Transport } from '@stuhelper/sdk/transport'
import type { RuntimeBatchers } from './runtime'

export function combineSignals(signals: Array<AbortSignal | undefined>): { signal: AbortSignal; cleanup: () => void } {
  const active = signals.filter((s): s is AbortSignal => Boolean(s))
  const controller = new RequestController()
  const onAbort = () => controller.abort()
  if (active.some(s => s.aborted)) controller.abort()
  else for (const s of active) s.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    cleanup: () => {
      for (const s of active) s.removeEventListener('abort', onAbort)
    },
  }
}

export function buildBatchers(
  sdk: SdkClient,
  epoch: number,
  getEpoch: () => number,
  scopeSignal: AbortSignal,
  windowMs?: number,
): RuntimeBatchers {
  const opts = windowMs !== undefined ? { windowMs } : undefined
  const scopedTransport: Transport = Object.assign(
    async (req: Parameters<Transport>[0]) => {
      if (epoch !== getEpoch() || scopeSignal.aborted || req.signal?.aborted) {
        throw new ApiError('cancelled')
      }
      const { signal: combined, cleanup } = combineSignals(req.signal ? [scopeSignal, req.signal] : [scopeSignal])
      try {
        const res = await sdk.transport({ ...req, signal: combined })
        if (epoch !== getEpoch() || scopeSignal.aborted) {
          throw new ApiError('cancelled')
        }
        return res
      } finally {
        cleanup()
      }
    },
    sdk.transport.getScopeKey ? { getScopeKey: sdk.transport.getScopeKey } : {},
  )
  const scopedOptions = { ...sdk.http.apiClientOptions(), transport: scopedTransport }
  return createDomainBatchers({
    catalog: createCatalogDomain(scopedOptions),
    reviews: createReviewsDomain(scopedOptions),
    profiles: createProfilesDomain(scopedOptions),
  }, opts)
}
