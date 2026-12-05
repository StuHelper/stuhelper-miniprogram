import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

Page({
  data: {
    ...pageLocaleData(),
    teacherId: '',
    teacher: null as CatalogObject | null,
    reviews: [] as ReviewView[],
    favorite: null as Favorite | null,
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    const id = query.id ? decodeURIComponent(query.id) : ''
    this.setData({ teacherId: id })
  },

  onShow() {
    const loc = pageLocaleData()
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.academic.teacherDetail })
    if (this.data.teacherId) void this.loadTeacher()
  },

  onReload() {
    if (this.data.teacherId) void this.loadTeacher()
  },

  async loadTeacher() {
    const id = this.data.teacherId
    const rt = getRuntime()
    this.setData({ loading: true, error: '' })
    try {
      const [teacher, reviewPage] = await Promise.all([
        rt.academic.object(id),
        rt.academic.reviews({ kind: 'teacher', target_id: id, limit: 20 }),
      ])
      this.setData({ teacher, reviews: reviewPage.items })
      if (rt.session.state.state === 'member') {
        const favMap = await rt.favorites.lookup('teacher', [id]).catch(() => new Map<string, Favorite>())
        this.setData({ favorite: favMap.get(id) ?? null })
      }
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  async onToggleFavorite() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    try {
      const current = this.data.favorite
      if (current) {
        await rt.favorites.remove(current.id, { revision: current.revision }, createIdempotencyKey())
        this.setData({ favorite: null })
      } else {
        const added = await rt.favorites.add({ kind: 'teacher', target_id: this.data.teacherId }, createIdempotencyKey())
        this.setData({ favorite: added })
      }
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },
})
