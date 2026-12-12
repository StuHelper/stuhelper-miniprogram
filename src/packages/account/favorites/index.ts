import { formatShortDateTime } from '../../../services/date-time'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { formatGuardErrorMessage } from '../../../services/guard'
import { openPersonalTarget, personalList } from '../../../services/personal-list'
import { getRuntime } from '../../../services/runtime'

Page({
  ...personalList<Favorite>({
    capability: feature.favorites,
    title: t => t.account.favorites,
    async read(rt, after, signal) {
      const page = await rt.fetchScoped(
        queryKeys.favorites.items(rt.scope(), { after }),
        request => rt.favorites.items({ after: after || undefined }, request),
        staleTimes.feed, signal,
      )
      return {
        next: page.next,
        items: page.items.map(row => ({ ...row, created_at: formatShortDateTime(row.created_at) })),
      }
    },
  }),

  onOpen: openPersonalTarget,

  async onRemove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    const revision = Number(e.currentTarget.dataset.rev)
    if (!id || this.data.saving || this.data.loading) return
    this.setData({ saving: true })
    const rt = getRuntime()
    const signal = this.listSignal()
    if (!signal) return
    try {
      await rt.favorites.remove(id, { revision }, createIdempotencyKey())
      if (signal.aborted) return
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.favorites.all(rt.scope()) })
      if (signal.aborted) return
      this.setData({ items: this.data.items.filter((item) => item.id !== id) })
    } catch (error) {
      if (signal.aborted) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      if (!signal.aborted) this.setData({ saving: false })
    }
  },
})
