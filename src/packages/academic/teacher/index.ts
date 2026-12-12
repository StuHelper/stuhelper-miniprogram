import { toggleFavorite } from '../../../services/favorite'
import { registerPage, beginRead } from '../../../services/page'
import { reviewByline, showClosedProfile } from '../../../services/closed-profile'
import type { CatalogObject, ReviewView } from '@stuhelper/sdk/academic'
import { feature } from '@stuhelper/sdk/capabilities'
import type { Favorite } from '@stuhelper/sdk/favorites'
import { queryKeys, staleTimes } from '@stuhelper/sdk/query-keys'
import { pageLocaleData } from '../../../i18n/index'
import { formatGuardErrorMessage } from '../../../services/guard'
import { getRuntime } from '../../../services/runtime'
import { safeDecodeURIComponent } from '../../../services/storage'

registerPage({
  showClosedProfile,
  data: {
    ...pageLocaleData(),
    teacherId: '',
    teacher: null as CatalogObject | null,
    reviews: [] as ReviewView[],
    favoritesEnabled: false,
    savingFavorite: false,
    favorite: null as Favorite | null,
    loading: false,
    error: '',
  },

  onLoad(query: Record<string, string | undefined>) {
    const id = safeDecodeURIComponent(query.id)
    this.setData({ teacherId: id })
  },

  onShow() {
    if (this.data.teacherId) void this.loadTeacher()
  },

  onReload() {
    if (this.data.teacherId) void this.loadTeacher()
  },

  async loadTeacher() {
    const id = this.data.teacherId
    const rt = getRuntime()
    const signal = beginRead(this)
    const startEpoch = rt.getScopeEpoch()

    this.setData({ loading: true, error: '' })
    try {
      if (rt.session.state.state === 'loading' && rt.tokens.getToken()) await rt.session.reload()
      if (signal.aborted) return
      const capStatus = await rt.ensureCapabilities()
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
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
          signal,
        ),
        reviewsEnabled
          ? rt.fetchScoped(
              queryKeys.reviews.list(scope, { kind: 'mentor', target_id: id, limit: 20 }),
              (signal) => rt.academic.reviews({ kind: 'mentor', target_id: id, limit: 20 }, signal),
              staleTimes.feed,
              signal,
            )
          : Promise.resolve({ items: [] as ReviewView[], next: '' }),
      ])
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ favoritesEnabled, teacher, reviews: reviewPage.items.map(row => ({ ...row, ...reviewByline(row) })) })
      if (rt.session.state.state === 'member' && favoritesEnabled) {
        const favMap = await rt.favorites.lookup('teacher', [id], signal).catch(() => new Map<string, Favorite>())
        if (!signal.aborted && rt.getScopeEpoch() === startEpoch) {
          this.setData({ favorite: favMap.get(id) ?? null })
        }
      }
    } catch (error) {
      if (signal.aborted || rt.getScopeEpoch() !== startEpoch) return
      this.setData({ teacher: null, reviews: [], error: formatGuardErrorMessage(error, rt.rateLimit) })
    } finally {
      if (!signal.aborted) {
        this.setData({ loading: false })
      }
    }
  },

  onToggleFavorite() {
    return toggleFavorite(this, 'teacher', this.data.teacherId)
  },
}, { title: t => t.academic.teacherDetail, preserve: ['teacherId'] })
