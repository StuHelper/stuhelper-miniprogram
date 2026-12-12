import type { OwnSchedule } from '@stuhelper/sdk/academic'
import type { NotificationItem } from '@stuhelper/sdk/notifications'
import type { Messages } from '../i18n/index'
import { formatShortDateTime } from './date-time'

export interface NormalizedDirectoryEntry {
  id: string
  kind: 'course' | 'teacher'
  name: string
  code: string
  departmentName: string
  category: string
  credits: number | null
  reviewCount: number
  /** Server-provided ratio percentage (0..100) only; never fabricated from qualitative labels. */
  recommendPercent: number | null
  /** Localized qualitative recommendation label when provided by the server. */
  recommendationLabel: string
  avatarUrl: string
}

export interface NormalizedNextLesson {
  course_id: string
  course_name: string
  start_time: string
  period_label: string
  location: string
  teacher: string
  tone: string
}

export interface NormalizedNextClassDay {
  state: 'available' | 'empty' | 'unavailable'
  date: string
  items: NormalizedNextLesson[]
}

export interface NormalizedLesson {
  key: string
  courseId: string
  courseName: string
  weekday: number
  dayLabel: string
  startTime: string
  sectionLabel: string
  location: string
  teacher: string
  toneClass: string
}

export interface NormalizedNotification {
  id: string
  title: string
  createdAt: string
  isRead: boolean
  targetKind: string
  targetId: string
  contextId: string
  titleKey: string
  params: Record<string, string>
  count: number
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const asString = (v: unknown): string => (typeof v === 'string' ? v : '')
const asNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function extractRealPercent(dimensions: unknown): number | null {
  if (Array.isArray(dimensions) && dimensions.length > 0 && isRecord(dimensions[0])) {
    const ratio = asNumber(dimensions[0].ratio)
    if (ratio !== null && ratio >= 0 && ratio <= 1) return Math.round(ratio * 100)
  }
  return null
}

export function formatRecommendationLabel(recommendation: string, t?: Messages): string {
  if (!t || !recommendation) return ''
  switch (recommendation) {
    case 'strongly_recommended': return t.academic.recStronglyRecommended
    case 'recommended': return t.academic.recRecommended
    case 'average': return t.academic.recAverage
    case 'not_recommended': return t.academic.recNotRecommended
    case 'strongly_not_recommended': return t.academic.recStronglyNotRecommended
    default: return ''
  }
}

/**
 * Normalizes a catalog DirectoryItem matching the authoritative OpenAPI schema
 * (`{ object, departments[], categories[], review_count, recommendation, dimensions[] }`)
 * while never fabricating synthetic percentages from qualitative recommendation enums.
 */
export function normalizeDirectoryItem(
  raw: unknown,
  fallbackKind: 'course' | 'teacher',
  t?: Messages,
): NormalizedDirectoryEntry {
  const item = isRecord(raw) ? raw : {}
  const obj = isRecord(item.object) ? item.object : item
  const departments = Array.isArray(item.departments)
    ? item.departments.filter(isRecord).map((d) => asString(d.name)).filter(Boolean)
    : []
  const categories = Array.isArray(item.categories)
    ? item.categories.filter(isRecord).map((c) => asString(c.name)).filter(Boolean)
    : []
  const kindRaw = asString(obj.kind)
  const kind: 'course' | 'teacher' = kindRaw === 'teacher' || kindRaw === 'course' ? kindRaw : fallbackKind
  const explicitPercent = asNumber(item.recommend_percent) ?? asNumber(obj.recommend_percent)
  const recommendPercent = explicitPercent ?? extractRealPercent(item.dimensions)
  const recommendationLabel = formatRecommendationLabel(asString(item.recommendation), t)
  const credits = asNumber(obj.credits) ?? asNumber(item.credits)

  return {
    id: asString(obj.id),
    kind,
    name: asString(obj.name) || asString(obj.id),
    code: asString(obj.code),
    departmentName: departments.join(' / ') || asString(item.department_name) || asString(obj.department_name),
    category: categories[0] || asString(item.category) || asString(obj.category),
    credits,
    reviewCount: asNumber(item.review_count) ?? 0,
    recommendPercent,
    recommendationLabel,
    avatarUrl: asString(item.avatar_url),
  }
}

function formatClock(isoOrClock: string, timeZone?: string): string {
  if (!isoOrClock) return ''
  if (/^\d{2}:\d{2}/.test(isoOrClock)) return isoOrClock.slice(0, 5)
  const parsed = Date.parse(isoOrClock)
  if (!Number.isFinite(parsed)) return isoOrClock
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(parsed))
  } catch {
    return new Date(parsed).toISOString().slice(11, 16)
  }
}

/**
 * Normalizes `GET /api/v1/catalog/me/next-class-day` (`NextClassDay` schema:
 * `{ state, date, time_zone, items: NextLesson[] }`).
 */
export function normalizeNextClassDay(raw: unknown, t: Messages): NormalizedNextClassDay {
  if (!isRecord(raw)) return { state: 'empty', date: '', items: [] }
  const stateRaw = asString(raw.state)
  const state: 'available' | 'empty' | 'unavailable' =
    stateRaw === 'available' || stateRaw === 'unavailable' ? stateRaw : 'empty'
  const date = asString(raw.date) || asString(raw.date_label)
  const timeZone = asString(raw.time_zone) || undefined
  const rawItems = Array.isArray(raw.items) ? raw.items : []
  const items: NormalizedNextLesson[] = rawItems.filter(isRecord).map((entry, idx) => {
    const startPeriod = asNumber(entry.start_period)
    const endPeriod = asNumber(entry.end_period)
    const periodLabel = startPeriod && endPeriod
      ? t.schedule.sectionRange.replace('{start}', String(startPeriod)).replace('{end}', String(endPeriod))
      : startPeriod
        ? t.schedule.sectionSingle.replace('{section}', String(startPeriod))
        : asString(entry.period_label)
    const teacherNames = Array.isArray(entry.teachers)
      ? entry.teachers.filter(isRecord).map((tr) => asString(tr.name)).filter(Boolean)
      : []
    const teacher = teacherNames.join(', ') || asString(entry.teacher)
    const startsAt = asString(entry.starts_at) || asString(entry.start_time)
    return {
      course_id: asString(entry.course_id),
      course_name: asString(entry.course_name),
      start_time: formatClock(startsAt, timeZone),
      period_label: periodLabel,
      location: asString(entry.location),
      teacher,
      tone: idx % 2 === 1 ? 'orange' : '',
    }
  })
  return { state, date, items }
}

const scheduleTones = ['', 'tone-orange', 'tone-purple', 'tone-green', 'tone-pink']

/**
 * Normalizes `GET /api/v1/catalog/me/schedule` (`OwnSchedule` schema:
 * `{ enrollment, course_name, meetings: [{ id, time_text, location, schedule_time }], timetable }`).
 */
export function normalizeOwnSchedule(entries: readonly OwnSchedule[], t: Messages): NormalizedLesson[] {
  const days = ['', t.schedule.mon, t.schedule.tue, t.schedule.wed, t.schedule.thu, t.schedule.fri, t.schedule.sat, t.schedule.sun]
  const flat: NormalizedLesson[] = []

  entries.forEach((rawEntry, idx) => {
    const entry = rawEntry as unknown as Record<string, unknown>
    const enrollment = isRecord(entry.enrollment) ? entry.enrollment : {}
    const courseId = asString(enrollment.course_id) || asString(entry.course_id) || asString(enrollment.id) || asString(entry.id)
    const courseName = asString(entry.course_name) || asString(enrollment.course_name) || courseId
    const toneClass = scheduleTones[idx % scheduleTones.length] ?? ''

    const timetable = isRecord(entry.timetable) ? entry.timetable : null
    const periodStarts = new Map<number, string>()
    if (timetable && Array.isArray(timetable.periods)) {
      for (const p of timetable.periods) {
        if (isRecord(p) && typeof p.number === 'number' && typeof p.start === 'string') {
          periodStarts.set(p.number, p.start)
        }
      }
    }

    const teacherNames = Array.isArray(entry.teacher_names)
      ? entry.teacher_names.filter((n): n is string => typeof n === 'string')
      : []
    const teacher = teacherNames.join(', ')

    const meetings = Array.isArray(entry.meetings) ? entry.meetings : []
    meetings.filter(isRecord).forEach((m, mIdx) => {
      const st = isRecord(m.schedule_time) ? m.schedule_time : null
      const weekday = asNumber(st?.weekday) ?? asNumber(m.weekday) ?? 0
      const startPeriod = asNumber(st?.start_period) ?? asNumber(m.start_section)
      const endPeriod = asNumber(st?.end_period) ?? asNumber(m.end_section)
      const timeText = asString(m.time_text)
      const startTime =
        (startPeriod ? periodStarts.get(startPeriod) : undefined)
        || asString(m.start_time)
        || (startPeriod ? t.schedule.sectionSingle.replace('{section}', String(startPeriod)) : timeText)
      const sectionLabel = startPeriod && endPeriod
        ? t.schedule.sectionRange.replace('{start}', String(startPeriod)).replace('{end}', String(endPeriod))
        : timeText
      flat.push({
        key: `${courseId || idx}-${asString(m.id) || mIdx}-${weekday}`,
        courseId,
        courseName,
        weekday,
        dayLabel: days[weekday] || (weekday > 0 ? t.schedule.dayFallback.replace('{day}', String(weekday)) : ''),
        startTime,
        sectionLabel,
        location: asString(m.location),
        teacher,
        toneClass,
      })
    })
  })

  flat.sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime))
  return flat
}

function interpolateParams(template: string, params?: Record<string, unknown>): string {
  if (!params) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    const val = params[key]
    return val !== undefined && val !== null ? String(val) : match
  })
}

export function normalizeNotificationTitleKey(rawKey: string): string {
  return rawKey.replace(/^notifications\./, '').replace(/\./g, '_')
}

export function notificationTitle(item: Pick<NormalizedNotification, 'titleKey' | 'params' | 'count'>, t: Messages) {
  const catalog = t.notificationTitles as Record<string, string>
  const normalizedKey = normalizeNotificationTitleKey(item.titleKey)
  const template = catalog[normalizedKey] ?? catalog[item.titleKey] ?? t.messages.systemTitle
  let title = interpolateParams(template, item.params)
  const contentName = isRecord(item.params) ? asString(item.params.content_name) : ''
  const contentState = isRecord(item.params) ? asString(item.params.content_name_state) : ''
  if (contentState === 'available' && contentName) {
    title = `${title} · ${contentName}`
  }
  if (typeof item.count === 'number' && item.count > 1) title += ` × ${item.count}`
  return title
}

export function normalizeNotification(item: NotificationItem, t: Messages): NormalizedNotification {
  const fields = { titleKey: item.title_key, params: item.title_params, count: item.count }
  return {
    id: item.id,
    ...fields,
    title: notificationTitle(fields, t),
    createdAt: formatShortDateTime(asString(item.updated_at) || item.created_at),
    isRead: Boolean(item.read_at),
    targetKind: item.target_status === 'accessible' ? asString(item.target?.kind) : '',
    targetId: item.target_status === 'accessible' ? asString(item.target?.id) : '',
    contextId: item.target_status === 'accessible' ? asString(item.title_params.context_id) : '',
  }
}
