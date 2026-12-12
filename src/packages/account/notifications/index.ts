import { feature } from '@stuhelper/sdk/capabilities'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { normalizeNotification, type NormalizedNotification } from '../../../services/mappers'
import { personalList } from '../../../services/personal-list'
import { getRuntime } from '../../../services/runtime'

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

  onMarkRead(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    if (id && this.data.items.some(item => item.id === id && !item.isRead)) return this.markRead(id)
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
