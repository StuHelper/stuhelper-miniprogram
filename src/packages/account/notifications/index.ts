import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { normalizeNotification, type NormalizedNotification } from '../../../services/mappers'
import { personalList } from '../../../services/personal-list'
import { getRuntime } from '../../../services/runtime'

function destination(item: NormalizedNotification) {
  const rt = getRuntime()
  const id = encodeURIComponent(item.targetId)
  if (!id) return
  switch (item.targetKind) {
    case 'resource':
      if (rt.hasCapability(feature.resources)) return `/packages/resources/detail/index?id=${id}`
      break
    case 'verification_application':
    case 'verification_credential':
    case 'verification_removal_request':
      if (rt.hasCapability('verification.read')) return '/packages/account/verification/index'
      break
    case 'community_post':
    case 'community_comment':
    case 'boya_material': {
      if (!rt.hasCapability('community.posts.read')) return
      if (item.targetKind === 'community_post') return `/packages/community/post/index?id=${id}`
      if (!item.contextId) return
      const page = item.targetKind === 'community_comment' ? 'post' : 'boya'
      return `/packages/community/${page}/index?id=${encodeURIComponent(item.contextId)}`
    }
  }
}

Page({
  ...personalList<NormalizedNotification>({
    capability: feature.notifications,
    title: t => t.account.notifications,
    async read(rt, cursor, signal) {
      const page = await rt.fetchScoped(
        queryKeys.notifications.list(rt.scope(), cursor ? { cursor } : undefined),
        request => rt.notifications.list(undefined, cursor, request),
        staleTimes.realtime, signal,
      )
      const { t } = pageLocaleData()
      return { items: page.items.map(item => normalizeNotification(item, t)), next: page.next }
    },
  }),

  async onMarkRead(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    const item = this.data.items.find(row => row.id === id)
    if (!item || this.data.loading || this.data.saving) return
    const scope = getRuntime().getScopeSignal()
    if (!item.isRead) await this.markRead(item.id)
    if (scope.aborted) return
    const current = this.data.items.find(row => row.id === id)
    const url = current && destination(current)
    if (url) wx.navigateTo({ url })
  },

  onMarkAllRead() {
    return this.markRead()
  },

  async markRead(id?: string) {
    if (this.data.loading || this.data.saving) return
    const rt = getRuntime()
    const scope = rt.getScopeSignal()
    this.setData({ saving: true })
    try {
      if (id) await rt.markNotificationRead(id)
      else await rt.markAllNotificationsRead()
      if (scope.aborted) return
      this.setData({ items: this.data.items.map(item => !id || item.id === id ? { ...item, isRead: true } : item) })
      if (!id) wx.showToast({ title: this.data.t.messages.markedAllRead, icon: 'none' })
    } catch (error) {
      if (!scope.aborted) wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      if (!scope.aborted) this.setData({ saving: false })
    }
  },
})
