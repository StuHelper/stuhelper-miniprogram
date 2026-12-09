import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'

let teacherReqSeq = 0
let teacherController: AbortController | undefined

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

  onHide() {
    teacherController?.abort()
    teacherController = undefined
  },

  onUnload() {
    teacherController?.abort()
    teacherController = undefined
  },

  onReload() {
    if (this.data.teacherId) void this.loadTeacher()
  },

  async loadTeacher() {
    const id = this.data.teacherId
    const rt = getRuntime()
    teacherController?.abort()
    const controller = new AbortController()
    teacherController = controller
    const reqId = ++teacherReqSeq
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      const capStatus = await rt.ensureCapabilities()
      if (reqId !== teacherReqSeq || rt.getScopeEpoch() !== startEpoch) return
      const loc = pageLocaleData()
      if (capStatus === 'error') {
        this.setData({ teacher: null, reviews: [], error: loc.t.app.unavailable })
        return
      }
      const scope = rt.scope()
      const reviewsEnabled = rt.hasCapability(feature.reviews)
      const favoritesEnabled = rt.hasCapability(feature.favorites)
      const [teacher, reviewPage] = await Promise.all([
        rt.fetchScoped(
          queryKeys.catalog.object(scope, id),
          (signal) => rt.academic.object(id, signal),
          staleTimes.detail,
          controller.signal,
        ),
        reviewsEnabled
          ? rt.fetchScoped(
              queryKeys.reviews.list(scope, { kind: 'mentor', target_id: id, limit: 20 }),
              (signal) => rt.academic.reviews({ kind: 'mentor', target_id: id, limit: 20 }, signal),
              staleTimes.feed,
              controller.signal,
            )
          : Promise.resolve({ items: [] as ReviewView[], next: '' }),
      ])
      if (reqId !== teacherReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ teacher, reviews: reviewPage.items })
      if (rt.session.state.state === 'member' && favoritesEnabled) {
        const favMap = await rt.favorites.lookup('teacher', [id], controller.signal).catch(() => new Map<string, Favorite>())
        if (reqId === teacherReqSeq && rt.getScopeEpoch() === startEpoch) {
          this.setData({ favorite: favMap.get(id) ?? null })
        }
      }
    } catch (error) {
      if (reqId !== teacherReqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ teacher: null, reviews: [], error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (reqId === teacherReqSeq) {
        this.setData({ loading: false })
      }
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
      await rt.queryClient.invalidateQueries({ queryKey: queryKeys.favorites.all(rt.scope()) })
    } catch (error) {
      wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
    }
  },
})
