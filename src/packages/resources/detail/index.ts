import type { Favorite } from '@stuhelper/sdk/favorites'
import { createIdempotencyKey } from '@stuhelper/sdk/mutation'
import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import { pageLocaleData } from '../../../i18n/index'
import { getRuntime } from '../../../services/runtime'

function extClassOf(ext: string): string {
  const low = ext.toLowerCase()
  if (low === 'pdf') return 'file-pdf'
  if (low === 'ppt' || low === 'pptx') return 'file-pptx'
  if (low === 'zip' || low === 'rar' || low === '7z') return 'file-zip'
  if (low === 'doc' || low === 'docx') return 'file-docx'
  return 'file-other'
}

Page({
  data: {
    ...pageLocaleData(),
    resourceId: '',
    item: null as ResourceItem | null,
    title: '',
    description: '',
    filename: '',
    fileSize: '',
    ext: 'FILE',
    extClass: 'file-other',
    categoryName: '',
    downloads: 0,
    tags: [] as string[],
    courseId: '',
    courseName: '',
    favorite: null as Favorite | null,
    loading: false,
    downloading: false,
    error: '',
  },

  onLoad(query: Record<string, string>) {
    const resourceId = decodeURIComponent(query.id || '')
    this.setData({ resourceId })
    if (resourceId) void this.load()
  },

  onShow() {
    this.setData(pageLocaleData())
  },

  async load() {
    const rt = getRuntime()
    this.setData({ loading: true, error: '' })
    try {
      const item = await rt.resources.item(this.data.resourceId)
      const cur = item.current
      const filename = cur?.file?.filename || item.id
      const ext = fileExtension(filename)
      const assoc = cur?.metadata.associations
      this.setData({
        item,
        title: cur?.metadata.title || item.id,
        description: cur?.metadata.description || '',
        filename,
        fileSize: formatBytes(cur?.file?.size),
        ext,
        extClass: extClassOf(ext),
        categoryName: localCategoryName(cur?.category?.names, this.data.locale),
        downloads: item.download_count ?? 0,
        tags: Array.isArray(cur?.metadata.tags) ? cur.metadata.tags : [],
        courseId: typeof assoc?.course_id === 'string' ? assoc.course_id : '',
        courseName: typeof assoc?.course_name === 'string' ? assoc.course_name : '',
      })
      if (rt.session.state.state === 'member') {
        const favMap = await rt.favorites.lookup('resource', [item.id]).catch(() => new Map<string, Favorite>())
        this.setData({ favorite: favMap.get(item.id) ?? null })
      }
    } catch {
      this.setData({ error: this.data.t.app.unavailable })
    } finally {
      this.setData({ loading: false })
    }
  },

  onPreviewOrDownload() {
    const rt = getRuntime()
    if (rt.isDemo) {
      wx.showModal({
        title: '演示模式文档预览',
        content: `文件：${this.data.filename}（${this.data.fileSize}）\n\n接入真实 StuHelper 后端后，点击此处将携带 Bearer 令牌调用 wx.downloadFile + wx.openDocument 直接在微信内打开阅读与转发保存。`,
        showCancel: false,
      })
      return
    }
    const token = rt.tokens.getToken()
    const url = `${rt.baseUrl}${rt.resources.downloadPath(this.data.resourceId)}`
    this.setData({ downloading: true })
    wx.downloadFile({
      url,
      header: token ? { Authorization: `Bearer ${token}` } : {},
      success: (res) => {
        if (res.statusCode === 200) {
          wx.openDocument({
            filePath: res.tempFilePath,
            showMenu: true,
            fail: () => wx.showToast({ title: '已下载，该格式暂不支持直接打开', icon: 'none' }),
          })
        } else {
          wx.showToast({ title: '下载失败或无权访问', icon: 'none' })
        }
      },
      fail: () => wx.showToast({ title: '网络下载失败', icon: 'none' }),
      complete: () => this.setData({ downloading: false }),
    })
  },

  async onToggleFavorite() {
    const rt = getRuntime()
    if (rt.session.state.state !== 'member') {
      wx.navigateTo({ url: '/pages/auth/login/index' })
      return
    }
    try {
      if (this.data.favorite) {
        await rt.favorites.remove(this.data.favorite.id, { revision: this.data.favorite.revision }, createIdempotencyKey())
        this.setData({ favorite: null })
      } else {
        const created = await rt.favorites.add({ kind: 'resource', target_id: this.data.resourceId }, createIdempotencyKey())
        this.setData({ favorite: created })
      }
    } catch {
      wx.showToast({ title: this.data.t.app.unavailable, icon: 'none' })
    }
  },

  onOpenCourse() {
    if (!this.data.courseId) return
    wx.navigateTo({ url: `/packages/academic/course/index?id=${encodeURIComponent(this.data.courseId)}` })
  },
})
