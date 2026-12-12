import { AbortController as Controller, AbortSignal as Signal } from 'abort-controller'

// WeChat hosts may not expose the DOM constructors. Keep one pair for pages and the SDK.
export const RequestController = globalThis.AbortController ?? Controller
export const RequestSignal = globalThis.AbortSignal ?? Signal
