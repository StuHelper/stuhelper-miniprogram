import { registerPage } from '../../../services/page'
import { pageLocaleData } from '../../../i18n/index'
import { getPendingChallenge, resolvePendingChallenge } from '../../../services/guard'
import { safeDecodeURIComponent } from '../../../services/storage'

const settledPages = new WeakSet<object>()
const shownPages = new WeakSet<object>()

registerPage({
  data: {
    ...pageLocaleData(),
    challengeId: '',
    captchaAppId: '',
    captchaUrl: '',
    level: '',
    settled: false,
  },

  onLoad(query: Record<string, string | undefined>) {
    settledPages.delete(this)
    shownPages.delete(this)
    const id = safeDecodeURIComponent(query.id)
    const session = id ? getPendingChallenge(id) : undefined
    const loc = pageLocaleData()
    wx.setNavigationBarTitle({ title: loc.t.guard.challengeTitle })
    if (!session) {
      settledPages.add(this)
      this.setData({ ...loc, challengeId: id, captchaAppId: '', captchaUrl: '', settled: true })
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
      if (pages.length > 1) {
        wx.navigateBack()
      }
      return
    }
    this.setData(
      {
        ...loc,
        challengeId: id,
        captchaAppId: session.challenge.captcha_app_id,
        captchaUrl: session.captchaUrl,
        level: session.challenge.level,
        settled: false,
      },
      () => {
        if (!settledPages.has(this) && !session.captchaUrl && session.challenge.captcha_app_id) {
          this.showCaptchaPlugin()
        }
      },
    )
  },

  onReady() {
    if (!settledPages.has(this) && !this.data.settled && !this.data.captchaUrl && this.data.captchaAppId) {
      this.showCaptchaPlugin()
    }
  },

  showCaptchaPlugin() {
    if (settledPages.has(this) || shownPages.has(this) || this.data.settled) return
    const plugin = this.selectComponent?.('#captcha') as { show?: () => void } | null | undefined
    if (typeof plugin?.show === 'function') {
      shownPages.add(this)
      plugin.show()
    }
  },

  onCaptchaReady() {
    if (!settledPages.has(this) && !this.data.settled && !this.data.captchaUrl && this.data.captchaAppId) {
      this.showCaptchaPlugin()
    }
  },

  /**
   * Native Tencent Captcha WeChat Mini Program plugin callback (`<t-captcha bindverify="onCaptchaVerify" />`).
   * Official plugin success payload carries `{ ret: 0, ticket }` (no `randstr`) and is verified server-side
   * via Tencent Cloud `DescribeCaptchaMiniResult` (`client_type: "wechat_miniprogram"`).
   */
  onCaptchaVerify(e: { detail?: { ret?: number; ticket?: string; randstr?: string } }) {
    if (settledPages.has(this) || this.data.settled) return
    const detail = e?.detail
    if (detail && detail.ret === 0 && typeof detail.ticket === 'string' && detail.ticket.length > 0) {
      const randstr = typeof detail.randstr === 'string' && detail.randstr.length > 0 ? detail.randstr : undefined
      this.completeWithProof(detail.ticket, randstr, 'wechat_miniprogram', true)
    }
    // Non-zero ret indicates a retryable attempt inside the Tencent plugin UI; wait for retry, bindclose, or binderror.
  },

  /**
   * Official Tencent Captcha plugin fires `bindclose` automatically right after a successful `bindverify`
   * (`detail.ret === 0`). Once settled (or when `ret === 0`), never cancel or call `wx.navigateBack()` a second time.
   */
  onCaptchaClose(e?: { detail?: { ret?: number } }) {
    if (settledPages.has(this) || this.data.settled || e?.detail?.ret === 0) return
    this.onCancel()
  },

  onCaptchaError() {
    if (settledPages.has(this) || this.data.settled) return
    this.onCancel()
  },

  /**
   * WeChat `<web-view bindmessage>` fires when the hosted captcha page posts `{ ticket, randstr }`
   * and triggers `wx.miniProgram.navigateBack()`. Do not call `navigateBack` a second time here.
   */
  onWebMessage(e: WechatMiniprogram.WebviewMessage) {
    if (settledPages.has(this) || this.data.settled) return
    const messages = e.detail?.data
    if (!Array.isArray(messages) || messages.length === 0) return
    const last = messages[messages.length - 1] as Record<string, unknown> | undefined
    if (!last || typeof last !== 'object') return
    if (typeof last.ticket === 'string' && last.ticket.length > 0 && typeof last.randstr === 'string' && last.randstr.length > 0) {
      this.completeWithProof(last.ticket, last.randstr, 'web', false)
    } else if (last.cancelled === true && this.data.challengeId) {
      settledPages.add(this)
      this.setData({ settled: true })
      resolvePendingChallenge(this.data.challengeId, null)
    }
  },

  completeWithProof(
    ticket: string,
    randstr: string | undefined,
    clientType: 'web' | 'wechat_miniprogram',
    shouldNavigateBack: boolean,
  ) {
    if (settledPages.has(this) || this.data.settled || !this.data.challengeId) return
    settledPages.add(this)
    this.setData({ settled: true })
    resolvePendingChallenge(
      this.data.challengeId,
      randstr ? { ticket, randstr, clientType } : { ticket, clientType },
    )
    if (shouldNavigateBack) {
      wx.navigateBack()
    }
  },

  onCancel() {
    if (settledPages.has(this) || this.data.settled) return
    settledPages.add(this)
    this.setData({ settled: true })
    if (this.data.challengeId) {
      resolvePendingChallenge(this.data.challengeId, null)
    }
    wx.navigateBack()
  },

  onUnload() {
    shownPages.delete(this)
    if (!settledPages.has(this) && !this.data.settled && this.data.challengeId) {
      settledPages.add(this)
      resolvePendingChallenge(this.data.challengeId, null)
    }
  },
}, { title: t => t.guard.challengeTitle, scoped: false })
