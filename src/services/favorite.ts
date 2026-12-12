import type { Favorite, FavoriteKind } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { queryKeys } from '@stuhelper/sdk/query-keys'
import { formatGuardErrorMessage } from './guard'
import { isVisible, pageAction } from './page'
import { getRuntime } from './runtime'

interface FavoritePage {
  data: { favorite: Favorite | null; favoritesEnabled: boolean; savingFavorite: boolean; loading: boolean }
  setData(patch: { favorite?: Favorite | null; savingFavorite?: boolean }): void
}

export async function toggleFavorite(page: FavoritePage, kind: FavoriteKind, id: string) {
  const { favorite, favoritesEnabled, savingFavorite, loading } = page.data
  if (!favoritesEnabled || !id || loading || savingFavorite) return
  const rt = getRuntime()
  if (rt.session.state.state !== 'member') {
    wx.navigateTo({ url: '/pages/auth/login/index' })
    return
  }
  const current = pageAction(page)
  const scope = rt.scope()
  const signal = rt.getScopeSignal()
  page.setData({ savingFavorite: true })
  try {
    const key = createIdempotencyKey()
    if (favorite) await rt.favorites.remove(favorite.id, { revision: favorite.revision }, key)
    const result = favorite ? null : await rt.favorites.add({ kind, target_id: id }, key)
    if (!signal.aborted) await rt.queryClient.invalidateQueries({ queryKey: queryKeys.favorites.all(scope) })
    if (current()) page.setData({ favorite: result })
  } catch (error) {
    if (current() && isVisible(page)) wx.showToast({ title: formatGuardErrorMessage(error, rt.rateLimit), icon: 'none' })
  } finally {
    if (current()) page.setData({ savingFavorite: false })
  }
}
