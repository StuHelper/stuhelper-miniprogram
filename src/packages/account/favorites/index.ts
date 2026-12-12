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
    read: (rt, after, signal) => rt.fetchScoped(
      queryKeys.favorites.items(rt.scope(), { after }),
      request => rt.favorites.items({ after: after || undefined }, request),
      staleTimes.feed, signal,
    ),
  }),

  onOpen: openPersonalTarget,

  async onRemove(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string | undefined
    const revision = Number(e.currentTarget.dataset.rev)
    if (!id || this.data.saving || this.data.loading) return
    this.setData({ saving: true })
    const rt = getRuntime()
    const startEpoch = rt.getScopeEpoch()
    try {
      await rt.favorites.remove(id, { revision }, createIdempotencyKey())
      if (rt.getScopeEpoch() !== startEpoch) return
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.favorites.all(rt.scope()) })
      if (rt.getScopeEpoch() !== startEpoch) return
      this.setData({ items: this.data.items.filter((item) => item.id !== id) })
    } catch (error) {
      if (rt.getScopeEpoch() !== startEpoch) return
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    } finally {
      if (rt.getScopeEpoch() === startEpoch) this.setData({ saving: false })
    }
  },
})
