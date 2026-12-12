import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { createMiniProgramHost, sampleReview, type MiniPageInstance } from './mini-host'

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist')
const app: { pages: string[]; subpackages: {root: string; pages: string[]}[] } =
  JSON.parse(fs.readFileSync(path.join(dist, 'app.json'), 'utf8'))
const routes = [...app.pages, ...app.subpackages.flatMap(p => p.pages.map(page => p.root + '/' + page))]
const settle = () => new Promise<void>(done => setImmediate(done))
const stamp = '2026-12-01T10:00:00Z'
const profile = { id: 'person', nickname: 'Person', revision: 1 }
const capabilities = ['catalog.directory', 'reviews.read', 'notifications.inbox', 'verification.read',
  'catalog.enrollments', 'resources.read', 'community.posts.read', 'favorites.manage']

function call(page: MiniPageInstance, method: string, payload?: unknown) {
  const fn = page[method] as ((arg?: unknown) => unknown) | undefined
  return fn?.call(page, payload)
}

async function setup(wx: Record<string, unknown> = {}) {
  const navigateTo = vi.fn()
  const switchTab = vi.fn()
  const showToast = vi.fn()
  const abort = vi.fn()
  const showModal = vi.fn(async () => ({ confirm: true }))
  const host = createMiniProgramHost(dist, {
    navigateTo, switchTab, showToast, showModal, ...wx,
    getStorageSync() { return '' }, setNavigationBarTitle() {}, removeStorageSync() {},
  }, { asyncOnlySubpackage: true, isolatedNoBrowserGlobals: true })
  const store = (host.load('services/storage.js') as typeof import('../src/services/storage')).createMemoryStorage()
  store.set('stuhelper.bearer_token', 'test')
  const late: Array<() => void> = []
  const rt = (host.load('services/runtime.js') as typeof import('../src/services/runtime')).bootstrapRuntime({
    storage: store, schoolId: 'a', batchWindowMs: 0,
    request(opts) {
      const url = new URL(opts.url)
      const send = (data: unknown, statusCode = 200) => opts.success({ statusCode, data: JSON.stringify(data),
        header: { 'content-type': statusCode === 200 ? 'application/json' : 'application/problem+json' } })
      if (url.pathname.endsWith('/auth/session')) return send({ authenticated: true, profile, expires_at: '2030-01-01T00:00:00Z' })
      if (url.pathname.endsWith('/system/capabilities')) return send({ api_version: 1, capabilities })
      if (url.pathname.endsWith('/auth/logout-all')) {
        late.push(() => send({ signed_out: true, upstream_ended: false }))
        return { abort }
      }
      late.push(() => send({ type: 'about:blank', title: 'Missing', status: 404, code: 'not_found', request_id: 'test' }, 404))
      return { abort }
    },
  })
  await Promise.all([rt.session.reload(), rt.ensureCapabilities()])
  return { host, rt, late, navigateTo, switchTab, showToast, showModal, abort }
}

it.each(routes)('isolates hide, resume, locale loading, scope changes and unload for %s', async route => {
  const { host, late, rt } = await setup()
  const page = host.mountPage(route + '.js')
  const html = fs.readFileSync(path.join(dist, route + '.wxml'), 'utf8')
  for (const [, handler] of html.matchAll(/(?:bind|catch):?\w+="(\w+)"/g)) {
    expect(typeof page[handler!], handler).toBe('function')
  }
  const i18n = host.load('i18n/index.js') as typeof import('../src/i18n/index')
  void call(page, 'onLoad', { id: 'sample', cancelled: '1' })
  void call(page, 'onShow')
  void call(page, 'onReady')
  await settle()
  for (const locale of i18n.supportedLocales) {
    i18n.setLocale(locale)
    await i18n.loadLocale(locale)
    await settle()
    expect(page.data.rtl).toBe(locale === 'ar-EG')
    expect(page.data.t).toEqual(i18n.getMessages(locale))
  }
  await call(page, 'onHide')
  void call(page, 'onShow')
  await settle()
  await rt.setSchoolId('b')
  await settle()
  await call(page, 'onHide')
  await call(page, 'onUnload')
  const patches = vi.spyOn(page, 'setData')
  await rt.clearAccountCaches()
  i18n.setLocale('fr-FR')
  await i18n.loadLocale('fr-FR')
  for (const respond of late) respond()
  await settle()
  expect(patches).not.toHaveBeenCalled()
})

it('erases hidden drafts, private results and search history on a school or account change', async () => {
  const { host, rt } = await setup()
  const privateFields = {
    'pages/me': 'nickname', 'pages/home': 'nextClassDate', 'pages/messages': 'latestSysText',
    'pages/schedule': 'selectedTermId', 'pages/directory': 'query',
    'packages/community/compose': 'body', 'packages/community/post': 'commentDraft',
    'packages/community/boya-submit': 'checkInQr', 'packages/community/search': 'query',
    'packages/academic/review-compose': 'title', 'packages/account/profile-edit': 'bio',
  }
  for (const [route, field] of Object.entries(privateFields)) {
    const page = host.mountPage(route + '/index.js')
    void call(page, 'onLoad', { id: 'sample' })
    void call(page, 'onShow')
    await settle()
    page.setData({ [field]: 'private' })
    rt.storage.set('stuhelper.search_history', '["private"]')
    await call(page, 'onHide')
    await rt.setSchoolId(route)
    expect(page.data[field], route).not.toBe('private')
    expect(rt.storage.get('stuhelper.search_history')).toBeNull()
    await call(page, 'onUnload')
  }
})

it('opens reviews and replies and deletes a notification once using the authoritative unread count', async () => {
  const { host, rt, navigateTo } = await setup()
  const page = host.mountPage('packages/account/notifications/index.js')
  const items = ['review', 'comment', 'comment'].map((kind, i) => ({
    id: 'n' + i, type: 'interaction', source_module: 'reviews', title_key: 'notifications.interaction.reply',
    title_params: { context_id: i === 2 ? '../bad' : 'root' },
    target: { kind, id: 'r1' }, target_status: 'accessible', count: 1, created_at: stamp, read_at: stamp,
  }))
  vi.spyOn(rt.notifications, 'list').mockResolvedValue({ items, next: '' } as Awaited<ReturnType<typeof rt.notifications.list>>)
  const remove = vi.spyOn(rt.notifications, 'remove').mockResolvedValue({ count: 6,
    by_box: { interaction: 6, review: 0, verification: 0, system: 0 },
    by_type: { interaction: 6, security: 0, account: 0, business: 0 } })
  await call(page, 'onShow')
  const tap = (id: string, name = 'onMarkRead') => call(page, name, { currentTarget: { dataset: { id } } })
  await tap('n0')
  await tap('n1')
  await tap('n2')
  expect(navigateTo.mock.calls.map(([arg]) => arg.url)).toEqual([
    '/packages/academic/review/index?id=r1', '/packages/academic/review/index?id=root',
  ])
  await Promise.all([tap('n0', 'onRemove'), tap('n0', 'onRemove')])
  expect(remove).toHaveBeenCalledTimes(1)
  expect(page.data.items).toMatchObject([{ id: 'n1' }, { id: 'n2' }])
  expect(rt.getUnreadNotifications()).toBe(6)
  const list = host.mountPage('packages/academic/my-reviews/index.js')
  call(list, 'onOpenTarget', { currentTarget: { dataset: { kind: 'reply', root: 'review-2', id: 'course' } } })
  expect(navigateTo).toHaveBeenLastCalledWith({ url: '/packages/academic/review/index?id=review-2' })
})

it('rejects stale consent and preference responses and blocks duplicate profile writes', async () => {
  const { host, rt, switchTab } = await setup()
  const consent = host.mountPage('pages/auth/consent/index.js')
  const prefs = host.mountPage('packages/account/notify-settings/index.js')
  const edit = host.mountPage('packages/account/profile-edit/index.js')
  let resolveConsent!: () => void
  let resolvePrefs!: () => void
  vi.spyOn(rt.session.api, 'consentStatus').mockImplementation(() => new Promise(resolve => {
    resolveConsent = () => resolve({ required: false } as Awaited<ReturnType<typeof rt.session.api.consentStatus>>)
  }))
  vi.spyOn(rt.notifications, 'preferences').mockImplementation(() => new Promise(resolve => {
    resolvePrefs = () => resolve({ reply_enabled: false, like_enabled: false })
  }))
  const write = vi.spyOn(rt.session.api, 'saveProfile').mockResolvedValue(profile)
  void call(consent, 'onShow')
  void call(prefs, 'onShow')
  await settle()
  await rt.setSchoolId('other')
  resolveConsent()
  resolvePrefs()
  await settle()
  expect(switchTab).not.toHaveBeenCalled()
  expect(prefs.data.replyEnabled).toBe(true)
  const save = () => call(edit, 'saveProfile', { nickname: 'Changed', bio: '' })
  await Promise.all([save(), save()])
  expect(write).toHaveBeenCalledTimes(1)
})

it('keeps directory pagination per instance and rejects late rows on unload', async () => {
  const { host, rt } = await setup()
  const reads = vi.spyOn(rt.academic, 'directory').mockImplementation(async ({ after, q }) => ({
    items: [{ id: String(q) + (after ? '2' : '1'), kind: 'course', name: 'Example' }],
    next: 'cursor',
  }))
  const page = host.mountPage('pages/directory/index.js')
  const second = host.mountPage('pages/directory/index.js')
  page.setData({ query: 'first' })
  second.setData({ query: 'other' })
  void call(page, 'onShow')
  await settle()
  await call(page, 'onReachBottom')
  await call(page, 'onHide')
  void call(second, 'onShow')
  await settle()
  void call(page, 'onShow')
  await settle()
  expect(page.data.courses).toMatchObject([{ id: 'first1' }, { id: 'first2' }])
  expect(second.data.courses).toMatchObject([{ id: 'other1' }])
  await call(page, 'onReachBottom')
  expect(reads).toHaveBeenCalledTimes(3)
  await rt.queryClient.invalidateQueries()
  const reload = call(second, 'load')
  await call(second, 'onUnload')
  const patch = vi.spyOn(second, 'setData')
  await reload
  expect(patch).not.toHaveBeenCalled()
})

it('renders five course bands including a zero ratio and rejects a stale favorite result', async () => {
  const { host, rt } = await setup()
  const page = host.mountPage('packages/academic/course/index.js')
  vi.spyOn(rt.academic, 'object').mockResolvedValue({ id: 'course', kind: 'course', name: 'Calculus' })
  vi.spyOn(rt.academic, 'reviews').mockResolvedValue({ items: [sampleReview('r')], next: '' })
  vi.spyOn(rt.academic, 'recordRecentCourse').mockResolvedValue({})
  vi.spyOn(rt.batchers.courseReviewSummaries, 'fetch').mockResolvedValue({
    target_id: 'course', kind: 'course', recommendation: 'average', review_count: 25,
    dimensions: Array.from({ length: 5 }, (_, n) => ({ level: n + 1, ratio: n / 4, samples: 25, courses: 1 })),
  })
  vi.spyOn(rt.resources, 'list').mockResolvedValue({ items: [], total: 0, next_cursor: '' })
  vi.spyOn(rt.favorites, 'lookup').mockResolvedValue(new Map())
  void call(page, 'onLoad', { id: 'course' })
  void call(page, 'onShow')
  await settle()
  expect(page.data.dimBars).toMatchObject([0,25,50,75,100].map(pct => ({ pct })))
  expect((page.data.reviews as { published_at: string }[])[0]?.published_at).toMatch(/^12-0[12] /)
  let finish!: () => void
  const write = vi.spyOn(rt.favorites, 'add').mockImplementation(() => new Promise(resolve => {
    finish = () => resolve({ id: 'stale' } as Awaited<ReturnType<typeof rt.favorites.add>>)
  }))
  const save = call(page, 'onToggleFavorite')
  void call(page, 'onToggleFavorite')
  expect(write).toHaveBeenCalledTimes(1)
  await rt.setSchoolId('changed')
  finish()
  await save
  expect(page.data.favorite).toBeNull()
})

it('drops deferred native QR callbacks when a school changes', async () => {
  let complete!: (result: {result: string}) => void
  const {host, rt} = await setup({ scanCode: (opts: { success: typeof complete }) => { complete = opts.success } })
  const page = host.mountPage('packages/community/boya-submit/index.js')
  void call(page, 'onLoad', { id: 'course' })
  void call(page, 'onShow')
  call(page, 'onScanQr', { currentTarget: { dataset: { slot: 'check_in' } } })
  await rt.setSchoolId('next')
  complete({ result: 'private' })
  expect(page.data.checkInQr).toBe('')
})

it('loads a review thread and pages visible replies with the same root', async () => {
  const { host, rt } = await setup()
  const root = vi.spyOn(rt.academic, 'review').mockResolvedValue(sampleReview('r1'))
  const replies = vi.spyOn(rt.academic, 'reviews').mockImplementation(async ({ after, root_id }) => {
    expect(root_id).toBe('r1')
    return { items: [sampleReview(after ? 'b' : 'a', { root_id: 'r1', parent_id: 'r1', kind: 'reply', body: 'Reply' })], next: after ? '' : 'more' }
  })
  const page = host.mountPage('packages/academic/review/index.js')
  void call(page, 'onLoad', { id: 'r1' })
  await call(page, 'onShow')
  await call(page, 'onReachBottom')
  expect(root).toHaveBeenCalledTimes(1)
  expect(replies).toHaveBeenCalledTimes(2)
  expect(page.data.items).toMatchObject([{ id: 'r1' }, { id: 'a' }, { id: 'b' }])
})

it('follows notification badge changes and removes theme and query observers when the tab bar detaches', async () => {
  const onThemeChange = vi.fn()
  const offThemeChange = vi.fn()
  const { host, rt } = await setup({ onThemeChange, offThemeChange })
  const tab = host.mountPage('custom-tab-bar/index.js')
  const unread = {
    count: 6, by_box: { interaction: 6, review: 0, verification: 0, system: 0 },
    by_type: { interaction: 6, security: 0, account: 0, business: 0 },
  }
  vi.spyOn(rt.notifications, 'summary').mockResolvedValue(unread)
  call(tab, 'attached')
  await settle()
  expect(tab.data.msgBadge).toBe(6)
  const style = fs.readFileSync(path.join(dist, 'custom-tab-bar/index.wxss'), 'utf8')
  expect(style).toContain('.rtl .dock-badge')
  await rt.setSchoolId('changed')
  expect(tab.data.msgBadge).toBe(0)
  call(tab, 'detached')
  expect(offThemeChange).toHaveBeenCalledWith(onThemeChange.mock.calls[0]?.[0])
  const changes = vi.spyOn(tab, 'setData')
  await rt.getUnreadSummary()
  expect(changes).not.toHaveBeenCalled()
})

it('keeps the active school and account settings on cache clear and ignores an old unbind confirmation', async () => {
  let confirm!: () => void
  const { host, rt } = await setup({
    showModal: () => new Promise(resolve => { confirm = () => resolve({ confirm: true }) }),
  })
  const settings = host.mountPage('packages/account/settings/index.js')
  void call(settings, 'onShow')
  expect(settings.data.cacheSize).not.toBe('0 KB')
  await call(settings, 'onClearCache')
  expect(rt.getSchoolId()).toBe('a')
  expect(rt.tokens.getToken()).toBe('test')
  const unbind = vi.spyOn(rt.session.api, 'unbindWechatMiniProgram')
  const dialog = call(settings, 'onUnbindWechat')
  await call(settings, 'onUnload')
  confirm()
  await dialog
  expect(unbind).not.toHaveBeenCalled()
})

it('does not change a replacement login when revoking all previous sessions finishes late', async () => {
  const { host, rt, late } = await setup()
  const auth = host.load('services/auth.js') as typeof import('../src/services/auth')
  const signOut = auth.signOutMiniProgram(rt, true)
  await settle()
  expect(late.length).toBe(1)
  rt.beginAuthTransition()
  rt.tokens.setToken('next-account')
  late[0]!()
  await signOut
  expect(rt.tokens.getToken()).toBe('next-account')
})

it('stops consent after a scope change and never routes home on an unavailable session reload', async () => {
  const { host, rt, switchTab } = await setup()
  const page = host.mountPage('pages/auth/consent/index.js')
  const doc = { required: true, version: 'v1', digest: 'a'.repeat(64), url: '/terms' }
  const status = { required: true, documents: {
    terms: { ...doc, document_id: 'terms' as const },
    privacy: { ...doc, document_id: 'privacy' as const, url: '/privacy' },
  } }
  vi.spyOn(rt.session.api, 'consentStatus').mockResolvedValue(status)
  const accept = vi.spyOn(rt.session.api, 'acceptDocument').mockImplementation(async () => {
    await rt.setSchoolId('changed')
    return { ...status, required: false }
  })
  void call(page, 'onShow')
  await settle()
  await call(page, 'onAccept')
  expect(accept).not.toHaveBeenCalled()
  call(page, 'onToggleTerms')
  call(page, 'onTogglePrivacy')
  await call(page, 'onAccept')
  expect(accept).toHaveBeenCalledTimes(1)
  expect(switchTab).not.toHaveBeenCalled()
  vi.mocked(rt.session.api.consentStatus).mockResolvedValue({ ...status, required: false })
  vi.spyOn(rt.session.api, 'getSession').mockRejectedValue(new Error('offline'))
  await call(page, 'loadStatus')
  expect(rt.session.state.unavailable).toBe(true)
  expect(page.data.error).toBeTruthy()
  expect(switchTab).not.toHaveBeenCalled()
})

it('handles RFC 9457 errors in the compiled WeChat transport without Node or browser globals', async () => {
  const { rt, late } = await setup()
  const pending = rt.notifications.list()
  await settle()
  expect(late).toHaveLength(1)
  late[0]!()
  await expect(pending).rejects.toMatchObject({ status: 404, code: 'not_found' })
  const bundle = fs.readFileSync(path.join(dist, 'vendor/sdk/runtime.js'), 'utf8')
  expect(bundle).not.toMatch(/process\.env|\bBigInt\(|\b\d+n\b/)
})

it('preserves a personal list while hidden and rechecks access before showing it again', async () => {
  const { rt, host } = await setup()
  const page = host.mountPage('packages/academic/my-reviews/index.js')
  vi.spyOn(rt.academic, 'myEntries').mockResolvedValue({ items: [sampleReview('one')], next: 'next' })
  await call(page, 'onShow')
  await call(page, 'onHide')
  expect(page.data.items).toHaveLength(1)
  vi.spyOn(rt, 'hasCapability').mockReturnValue(false)
  await call(page, 'onShow')
  expect(page.data.items).toHaveLength(0)
  expect(page.data.next).toBe('')
  expect(page.data.error).toBeTruthy()
})

it('cancels a WeChat request on a school switch in a host without AbortController or AbortSignal', async () => {
  const { rt, late, abort } = await setup()
  const scope = rt.getScopeSignal()
  const cancelled = vi.fn()
  scope.addEventListener('abort', cancelled, { once: true })
  const reading = rt.fetchScoped(['person', 'a', 'notifications', 'list'], signal => rt.notifications.list(undefined, '', signal))
  const result = expect(reading).rejects.toBeDefined()
  await settle()
  expect(late).toHaveLength(1)
  await rt.setSchoolId('b')
  expect(scope.aborted).toBe(true)
  expect(abort).toHaveBeenCalledTimes(1)
  expect(cancelled).toHaveBeenCalledTimes(1)
  expect(rt.getScopeSignal().aborted).toBe(false)
  late[0]!()
  await result
})
