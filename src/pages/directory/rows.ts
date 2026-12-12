import { fileExtension, formatBytes, localCategoryName, type ResourceItem } from '@stuhelper/sdk/resources'
import type { Messages } from '../../i18n/index'
import { normalizeDirectoryItem } from '../../services/mappers'
import { extClassOf } from '../../services/resource-view'

export interface CourseViewItem {
  id: string
  name: string
  category: string
  metaLine: string
  recommendPercent: number | null
  recommendationLabel: string
  highScore: boolean
}

export interface TeacherViewItem {
  id: string
  name: string
  department: string
  avatarChar: string
  avatarStyle: string
  recommendPercent: number | null
  recommendationLabel: string
  reviewCount: number
  highScore: boolean
}

export interface ResourceRow {
  id: string
  title: string
  ext: string
  extClass: string
  meta: string
  tags: string[]
}

const teacherGradients = [
  'linear-gradient(135deg, #2d5bff 0%, #5b8cff 100%)',
  'linear-gradient(135deg, #4f46e5 0%, #818cf8 100%)',
  'linear-gradient(135deg, #0d9488 0%, #2dd4bf 100%)',
  'linear-gradient(135deg, #ea580c 0%, #fb923c 100%)',
  'linear-gradient(135deg, #db2777 0%, #f472b6 100%)',
  'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)',
]

function hashIndex(text: string, mod: number): number {
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  }
  return hash % mod
}

export function mapCourse(raw: unknown, t: Messages): CourseViewItem | null {
  const item = normalizeDirectoryItem(raw, 'course', t)
  if (!item.id) return null
  const credits = item.credits !== null ? `${item.credits} ${t.common.creditsUnit}` : ''
  const parts = [
    item.code,
    credits,
    item.departmentName,
    `${item.reviewCount} ${t.directory.reviewsCount}`,
  ].filter(Boolean)
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    metaLine: parts.join(' · '),
    recommendPercent: item.recommendPercent,
    recommendationLabel: item.recommendationLabel,
    highScore: item.recommendPercent !== null && item.recommendPercent >= 90,
  }
}

export function mapTeacher(raw: unknown, t: Messages): TeacherViewItem | null {
  const item = normalizeDirectoryItem(raw, 'teacher', t)
  if (!item.id) return null
  const trimmed = item.name.trim()
  return {
    id: item.id,
    name: trimmed || item.id,
    department: item.departmentName || t.common.campusTeacher,
    avatarChar: trimmed.slice(0, 1).toUpperCase() || t.common.teacherShort,
    avatarStyle: teacherGradients[hashIndex(item.id || trimmed, teacherGradients.length)] ?? 'linear-gradient(135deg, #2d5bff 0%, #5b8cff 100%)',
    recommendPercent: item.recommendPercent,
    recommendationLabel: item.recommendationLabel,
    reviewCount: item.reviewCount,
    highScore: item.recommendPercent !== null && item.recommendPercent >= 90,
  }
}

export function mapResource(item: ResourceItem, locale: string, t: Messages): ResourceRow {
  const cur = item.current
  const ext = fileExtension(cur?.file?.filename)
  const cat = localCategoryName(cur?.category?.names, locale)
  const size = formatBytes(cur?.file?.size)
  const dl = typeof item.download_count === 'number' ? `${item.download_count} ${t.resources.downloads}` : ''
  const courseName = typeof cur?.metadata?.associations?.course_name === 'string'
    ? cur.metadata.associations.course_name
    : ''
  return {
    id: item.id,
    title: cur?.metadata.title || item.id,
    ext,
    extClass: extClassOf(ext),
    meta: [cat, size, dl, courseName].filter(Boolean).join(' · '),
    tags: Array.isArray(cur?.metadata.tags) ? cur.metadata.tags.slice(0, 3) : [],
  }
}
