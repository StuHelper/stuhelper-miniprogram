import { reviewByline, showClosedProfile } from '../../../services/closed-profile'
import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage, hasActiveGuardChallenge } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

interface TeacherPageState {
  reqSeq: number
  controller?: AbortController
  suspendedByGuard: boolean
  favoriteBusy: boolean
}

const teacherPageStates = new WeakMap<object, TeacherPageState>()

function teacherStateOf(page: object): TeacherPageState {
  let state = teacherPageStates.get(page)
  if (!state) {
    state = { reqSeq: 0, suspendedByGuard: false, favoriteBusy: false }
    teacherPageStates.set(page, state)
  }
  return state
}

Page({
  showClosedProfile,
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
    const id = safeDecodeURIComponent(query.id)
    this.setData({ teacherId: id })
  },

  onShow() {
    const loc = pageLocaleData()
    const st = teacherStateOf(this)
    this.setData(loc)
    wx.setNavigationBarTitle({ title: loc.t.academic.teacherDetail })
    if (st.suspendedByGuard && st.controller) {
      st.suspendedByGuard = false
      return
    }
    if (this.data.teacherId) void this.loadTeacher()
  },

  onHide() {
    const st = teacherStateOf(this)
    if (hasActiveGuardChallenge()) {
      st.suspendedByGuard = true
      return
    }
    st.suspendedByGuard = false
    st.controller?.abort()
    st.controller = undefined
  },

  onUnload() {
    const st = teacherStateOf(this)
    st.suspendedByGuard = false
    st.controller?.abort()
    st.controller = undefined
  },

  onReload() {
    if (this.data.teacherId) void this.loadTeacher()
  },

  async loadTeacher() {
    const id = this.data.teacherId
    const rt = getRuntime()
    const st = teacherStateOf(this)
    st.controller?.abort()
    const controller = new AbortController()
    st.controller = controller
    const reqId = ++st.reqSeq
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      const capStatus = await rt.ensureCapabilities()
      if (reqId !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return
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
      if (reqId !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ teacher, reviews: reviewPage.items.map(row => ({ ...row, ...reviewByline(row) })) })
      if (rt.session.state.state === 'member' && favoritesEnabled) {
        const favMap = await rt.favorites.lookup('teacher', [id], controller.signal).catch(() => new Map<string, Favorite>())
        if (reqId === st.reqSeq && rt.getScopeEpoch() === startEpoch) {
          this.setData({ favorite: favMap.get(id) ?? null })
        }
      }
    } catch (error) {
      if (reqId !== st.reqSeq || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ teacher: null, reviews: [], error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (st.controller === controller) st.controller = undefined
      if (reqId === st.reqSeq) {
        this.setData({ loading: false })
      }
    }
  },

  async onToggleFavorite() {
    const st = teacherStateOf(this)
    if (st.favoriteBusy) return
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    st.favoriteBusy = true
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
    } finally {
      st.favoriteBusy = false
    }
  },
})
