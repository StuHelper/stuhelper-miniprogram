export interface NavMetrics {
  navTop: number
  navHeight: number
  navBottom: number
  navRightPad: number
}

let cached: NavMetrics | null = null

export function defaultNavMetrics(): NavMetrics {
  return { navTop: 48, navHeight: 32, navBottom: 88, navRightPad: 100 }
}

export function getNavMetrics(): NavMetrics {
  if (cached) return cached
  try {
    const win = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const menu = typeof wx.getMenuButtonBoundingClientRect === 'function'
      ? wx.getMenuButtonBoundingClientRect()
      : null
    const width = win.windowWidth || 375
    const statusBar = win.statusBarHeight || 0
    const validMenu = menu && menu.top >= 20 && menu.height >= 24 && menu.left > 0
    if (validMenu) {
      const navTop = Math.round(menu.top)
      const navHeight = Math.round(menu.height)
      const navRightPad = Math.max(96, Math.round(width - menu.left + 8))
      cached = {
        navTop,
        navHeight,
        navBottom: navTop + navHeight + 8,
        navRightPad,
      }
      return cached
    }
    if (statusBar >= 20) {
      const navTop = Math.round(statusBar + 4)
      return { navTop, navHeight: 32, navBottom: navTop + 40, navRightPad: 100 }
    }
    return defaultNavMetrics()
  } catch {
    return defaultNavMetrics()
  }
}
