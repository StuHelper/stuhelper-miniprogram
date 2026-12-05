import { pageLocaleData } from '../i18n/index'
import { getRuntime } from '../services/runtime'

function svgUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function makeIcon(path: string, color: string, width: string): string {
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`,
  )
}

const icons = {
  compass: {
    normal: makeIcon('<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>', '#5f5f64', '1.8'),
    active: makeIcon('<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>', '#1f47e0', '2.2'),
  },
  book: {
    normal: makeIcon('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', '#5f5f64', '1.8'),
    active: makeIcon('<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', '#1f47e0', '2.2'),
  },
  wall: {
    normal: makeIcon('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>', '#5f5f64', '1.8'),
    active: makeIcon('<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>', '#1f47e0', '2.2'),
  },
  chat: {
    normal: makeIcon('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>', '#5f5f64', '1.8'),
    active: makeIcon('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>', '#1f47e0', '2.2'),
  },
  user: {
    normal: makeIcon('<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>', '#5f5f64', '1.8'),
    active: makeIcon('<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>', '#1f47e0', '2.2'),
  },
}

Component({
  data: {
    selected: 0,
    items: [
      { pagePath: '/pages/home/index', text: '首页', icon: icons.compass.normal, activeIcon: icons.compass.active, badge: 0 },
      { pagePath: '/pages/directory/index', text: '学业', icon: icons.book.normal, activeIcon: icons.book.active, badge: 0 },
      { pagePath: '/pages/wall/index', text: '校园墙', icon: icons.wall.normal, activeIcon: icons.wall.active, badge: 0 },
      { pagePath: '/pages/messages/index', text: '消息', icon: icons.chat.normal, activeIcon: icons.chat.active, badge: 0 },
      { pagePath: '/pages/me/index', text: '我的', icon: icons.user.normal, activeIcon: icons.user.active, badge: 0 },
    ],
  },

  lifetimes: {
    attached() {
      this.syncLocale()
    },
  },

  methods: {
    syncLocale(selected?: number) {
      const { t } = pageLocaleData()
      const tabs = t.tabs as Record<string, string>
      let msgBadge = 0
      try {
        msgBadge = getRuntime().community.totalChatUnread()
      } catch {
        // Fallback to zero if runtime is not yet initialized.
      }
      const patch: Record<string, unknown> = {
        items: [
          { pagePath: '/pages/home/index', text: tabs.home ?? '首页', icon: icons.compass.normal, activeIcon: icons.compass.active, badge: 0 },
          { pagePath: '/pages/directory/index', text: tabs.directory ?? '学业', icon: icons.book.normal, activeIcon: icons.book.active, badge: 0 },
          { pagePath: '/pages/wall/index', text: tabs.wall ?? '校园墙', icon: icons.wall.normal, activeIcon: icons.wall.active, badge: 0 },
          { pagePath: '/pages/messages/index', text: tabs.messages ?? '消息', icon: icons.chat.normal, activeIcon: icons.chat.active, badge: msgBadge },
          { pagePath: '/pages/me/index', text: tabs.me ?? '我的', icon: icons.user.normal, activeIcon: icons.user.active, badge: 0 },
        ],
      }
      if (typeof selected === 'number') patch.selected = selected
      this.setData(patch)
    },

    onSwitch(e: WechatMiniprogram.TouchEvent) {
      const url = e.currentTarget.dataset.path as string | undefined
      if (!url) return
      wx.switchTab({ url })
    },
  },
})
