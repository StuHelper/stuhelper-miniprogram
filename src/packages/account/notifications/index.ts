import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { normalizeNotification, notificationTitle, type NormalizedNotification } from '../../../services/mappers'
import { personalList } from '../../../services/personal-list'
import { getRuntime } from '../../../services/runtime'

function destination(item: NormalizedNotification) {
  const rt = getRuntime()
  const id = encodeURIComponent(item.targetId)
  if (!id) return
  const context = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(item.contextId) ? encodeURIComponent(item.contextId) : ''
  switch (item.targetKind) {
    case 'review':
    case 'comment': {
      const review = item.targetKind === 'review' ? id : context
      if (rt.hasCapability(feature.reviews) && review) return '/packages/academic/review/index?id=' + review
      break
    }
    case 'resource':
      if (rt.hasCapability(feature.resources)) return `/packages/resources/detail/index?id=${id}`
      break
    case 'verification_operation':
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
      if (!context) return
      const page = item.targetKind === 'community_comment' ? 'post' : 'boya'
      return `/packages/community/${page}/index?id=${context}`
    }
  }
}

Page({
  ...personalList<NormalizedNotification>({
    capability: feature.notifications,
    title: t => t.account.notifications,
    localize: (item, t) => ({ ...item, title: notificationTitle(item, t) }),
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
    if (!item.isRead && !await this.updateInbox('read', item.id)) return
    if (!this.listVisible()) return
    const url = destination(item)
    if (url) wx.navigateTo({ url })
    else wx.showToast({ title: this.data.t.account.targetUnavailable, icon: 'none' })
  },

  onMarkAllRead() {
    return this.updateInbox('all')
  },

  onRemove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string
    if (this.data.items.some(row => row.id === id)) return this.updateInbox('remove', id)
  },

  async updateInbox(action: 'read' | 'all' | 'remove', id?: string) {
    const signal = this.listSignal()
    if (!signal || this.data.loading || this.data.saving) return false
    const rt = getRuntime()
    this.setData({ saving: true })
    try {
      if (action === 'remove' && id) {
        const modal = await wx.showModal({ title: this.data.t.account.deleteNotification, content: this.data.t.account.deleteConfirm })
        if (!modal.confirm || signal.aborted || !this.listVisible()) return false
        await rt.removeNotification(id)
      } else if (id) await rt.markNotificationRead(id)
      else await rt.markAllNotificationsRead()
      if (signal.aborted) return false
      const items = action === 'remove' ? this.data.items.filter(row => row.id !== id)
        : this.data.items.map(row => !id || row.id === id ? { ...row, isRead: true } : row)
      this.setData({ items })
      if (!id && this.listVisible()) wx.showToast({ title: this.data.t.messages.markedAllRead, icon: 'none' })
      return true
    } catch (error) {
      if (!signal.aborted && this.listVisible()) wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
      return false
    } finally {
      if (!signal.aborted) this.setData({ saving: false })
    }
  },
})
