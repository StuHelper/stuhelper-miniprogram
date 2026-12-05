import { encodeReviewResponse } from '@stuhelper/sdk/text-encoding'
import type { Transport, TransportRequest, TransportResponse } from '@stuhelper/sdk/transport'

interface DemoReview {
  id: string
  kind: string
  target_id: string
  title: string
  body: string
  created_at: string
  ratings: Record<string, number>
  upvotes: number
  author_label: string
}

const demoNonce = 'AAECAwQFBgcICQoLDA0ODw'

const demoCourses = [
  {
    id: 'course-ds',
    kind: 'course',
    name: '数据结构与算法分析',
    code: 'B3I062140',
    credits: 4,
    department_name: '计算机学院',
    category: '专业核心',
    review_count: 128,
    recommend_percent: 94,
    recommendation_level: 5,
    heat: 98,
    dimensions: { recommendation: 4.8, quality: 4.7, difficulty: 3.8, workload: 4.1, grading: 4.4 },
  },
  {
    id: 'course-os',
    kind: 'course',
    name: '操作系统原理与实验',
    code: 'B3I063020',
    credits: 4,
    department_name: '计算机学院',
    category: '专业核心',
    review_count: 96,
    recommend_percent: 91,
    recommendation_level: 5,
    heat: 92,
    dimensions: { recommendation: 4.6, quality: 4.7, difficulty: 4.3, workload: 4.5, grading: 4.2 },
  },
  {
    id: 'course-calc',
    kind: 'course',
    name: '工科数学分析（上）',
    code: 'B1A091010',
    credits: 6,
    department_name: '数学科学学院',
    category: '通识必修',
    review_count: 214,
    recommend_percent: 83,
    recommendation_level: 4,
    heat: 89,
    dimensions: { recommendation: 4.2, quality: 4.4, difficulty: 4.2, workload: 4.0, grading: 3.9 },
  },
  {
    id: 'course-net',
    kind: 'course',
    name: '计算机网络',
    code: 'B3I063110',
    credits: 3,
    department_name: '计算机学院',
    category: '专业必修',
    review_count: 74,
    recommend_percent: 88,
    recommendation_level: 4,
    heat: 81,
    dimensions: { recommendation: 4.4, quality: 4.3, difficulty: 3.2, workload: 3.4, grading: 4.5 },
  },
  {
    id: 'course-ai',
    kind: 'course',
    name: '人工智能导论与实践',
    code: 'B3I064050',
    credits: 3,
    department_name: '人工智能研究院',
    category: '专业选修',
    review_count: 63,
    recommend_percent: 90,
    recommendation_level: 5,
    heat: 77,
    dimensions: { recommendation: 4.5, quality: 4.5, difficulty: 3.4, workload: 3.6, grading: 4.6 },
  },
  {
    id: 'course-prob',
    kind: 'course',
    name: '概率论与数理统计',
    code: 'B1A092040',
    credits: 3,
    department_name: '数学科学学院',
    category: '通识必修',
    review_count: 142,
    recommend_percent: 86,
    recommendation_level: 4,
    heat: 74,
    dimensions: { recommendation: 4.3, quality: 4.3, difficulty: 3.5, workload: 3.3, grading: 4.2 },
  },
  {
    id: 'course-se',
    kind: 'course',
    name: '软件工程基础与团队实践',
    code: 'B3I213010',
    credits: 4,
    department_name: '软件学院',
    category: '专业核心',
    review_count: 89,
    recommend_percent: 93,
    recommendation_level: 5,
    heat: 84,
    dimensions: { recommendation: 4.7, quality: 4.6, difficulty: 3.7, workload: 4.4, grading: 4.5 },
  },
]

const demoTeachers = [
  {
    id: 'teacher-zhang',
    kind: 'teacher',
    name: '张明远',
    department_name: '计算机学院',
    review_count: 86,
    recommend_percent: 96,
    recommendation_level: 5,
    heat: 95,
  },
  {
    id: 'teacher-li',
    kind: 'teacher',
    name: '李婉清',
    department_name: '数学科学学院',
    review_count: 112,
    recommend_percent: 91,
    recommendation_level: 5,
    heat: 88,
  },
  {
    id: 'teacher-zhou',
    kind: 'teacher',
    name: '周景行',
    department_name: '软件学院',
    review_count: 73,
    recommend_percent: 94,
    recommendation_level: 5,
    heat: 85,
  },
  {
    id: 'teacher-chen',
    kind: 'teacher',
    name: '陈志远',
    department_name: '人工智能研究院',
    review_count: 54,
    recommend_percent: 87,
    recommendation_level: 4,
    heat: 79,
  },
  {
    id: 'teacher-lin',
    kind: 'teacher',
    name: '林舒瑶',
    department_name: '电子信息工程学院',
    review_count: 61,
    recommend_percent: 89,
    recommendation_level: 4,
    heat: 76,
  },
  {
    id: 'teacher-zhao',
    kind: 'teacher',
    name: '赵承宇',
    department_name: '经济管理学院',
    review_count: 48,
    recommend_percent: 92,
    recommendation_level: 5,
    heat: 72,
  },
]

function json(status: number, data: unknown): TransportResponse {
  return {
    status,
    headers: { 'content-type': 'application/json' },
    text: JSON.stringify(data),
  }
}

function parseUrl(raw: string): { path: string; params: Record<string, string> } {
  const [pathPart, queryPart = ''] = raw.split('?')
  const params: Record<string, string> = {}
  if (queryPart) {
    for (const pair of queryPart.split('&')) {
      const [k, v = ''] = pair.split('=')
      if (k) params[decodeURIComponent(k)] = decodeURIComponent(v)
    }
  }
  return { path: pathPart ?? raw, params }
}

/**
 * In-memory demo transport modeled after stuhelper-web's demo server so the
 * Mini Program renders complete, interactive campus data in WeChat DevTools
 * without touching production services.
 */
export function createDemoTransport(): Transport {
  let signedIn = true
  let consentRequired = false
  let nextReviewSeq = 100
  let nextFavSeq = 10

  const reviews: DemoReview[] = [
    {
      id: 'rev-1',
      kind: 'course',
      target_id: 'course-ds',
      title: '板书清晰、实验扎实，值得投入时间',
      body: '每周 OJ 作业和期中项目配合得很紧，手写红黑树和图论实验对后续面试和操作系统帮助极大。老师答疑非常耐心，考前会梳理核心题型，给分公正。',
      created_at: '2026-11-18',
      ratings: { recommendation: 5, quality: 5, difficulty: 4, workload: 4, grading: 5 },
      upvotes: 42,
      author_label: '2024 级已修同学',
    },
    {
      id: 'rev-2',
      kind: 'course',
      target_id: 'course-ds',
      title: '实验截止时间别拖到最后一晚',
      body: '整体体验很好，助教给的测试样例覆盖面广。建议提前看课件里的复杂度推导，期末证明题占比大约 25%。',
      created_at: '2026-10-29',
      ratings: { recommendation: 5, quality: 4, difficulty: 4, workload: 4, grading: 4 },
      upvotes: 19,
      author_label: '匿名同学',
    },
    {
      id: 'rev-3',
      kind: 'course',
      target_id: 'course-os',
      title: 'MOS 实验硬核但收获拉满',
      body: '从内存管理、进程调度到文件系统一路写下来，对计算机底层理解直接上一个台阶。上机前一定要把指导书里的宏定义看熟。',
      created_at: '2026-11-26',
      ratings: { recommendation: 5, quality: 5, difficulty: 5, workload: 5, grading: 4 },
      upvotes: 37,
      author_label: '2023 级已修同学',
    },
    {
      id: 'rev-4',
      kind: 'teacher',
      target_id: 'teacher-zhang',
      title: '讲课节奏稳，代码现场推导很清晰',
      body: '课堂互动多但不尴尬，每次课后都会把板书照片和补充阅读传到课程平台，非常推荐选他的班。',
      created_at: '2026-11-12',
      ratings: { recommendation: 5, quality: 5, difficulty: 3, workload: 4, grading: 5 },
      upvotes: 28,
      author_label: '已修同学',
    },
  ]

  const favorites = [
    { id: 'fav-1', kind: 'course', target_id: 'course-ds', target_name: '数据结构与算法分析', revision: 1, created_at: '2026-11-20' },
    { id: 'fav-2', kind: 'course', target_id: 'course-os', target_name: '操作系统原理与实验', revision: 1, created_at: '2026-11-22' },
    { id: 'fav-3', kind: 'teacher', target_id: 'teacher-zhang', target_name: '张明远', revision: 1, created_at: '2026-11-25' },
  ]

  const notifications = [
    { id: 'n-1', box: 'interaction', title_key: '你的《数据结构与算法分析》评价收到 5 个新赞同', read: false, created_at: '今天 14:20' },
    { id: 'n-2', box: 'verification', title_key: '2026 秋季学期学生资格核验已通过', read: false, created_at: '昨天 19:05' },
    { id: 'n-3', box: 'system', title_key: '欢迎体验 StuHelper 微信小程序演示模式', read: true, created_at: '2026-12-01' },
  ]

  const scheduleByTerm: Record<string, unknown[]> = {
    '2026-autumn': [
      {
        id: 'sch-1',
        course_id: 'course-ds',
        course_name: '数据结构与算法分析',
        teacher_names: ['张明远'],
        meetings: [
          { weekday: 1, start_section: 1, end_section: 2, start_time: '08:00', end_time: '09:35', location: '新主楼 F308' },
          { weekday: 3, start_section: 3, end_section: 4, start_time: '09:50', end_time: '11:25', location: '新主楼 F308' },
        ],
      },
      {
        id: 'sch-2',
        course_id: 'course-os',
        course_name: '操作系统原理与实验',
        teacher_names: ['张明远'],
        meetings: [
          { weekday: 2, start_section: 6, end_section: 7, start_time: '14:00', end_time: '15:35', location: '主楼 M202' },
          { weekday: 4, start_section: 6, end_section: 7, start_time: '14:00', end_time: '15:35', location: '主楼 M202' },
        ],
      },
      {
        id: 'sch-3',
        course_id: 'course-net',
        course_name: '计算机网络',
        teacher_names: ['陈志远'],
        meetings: [
          { weekday: 1, start_section: 6, end_section: 7, start_time: '14:00', end_time: '15:35', location: '沙河实验楼 3-204' },
          { weekday: 5, start_section: 3, end_section: 4, start_time: '09:50', end_time: '11:25', location: '沙河实验楼 3-204' },
        ],
      },
      {
        id: 'sch-4',
        course_id: 'course-ai',
        course_name: '人工智能导论与实践',
        teacher_names: ['陈志远'],
        meetings: [
          { weekday: 3, start_section: 8, end_section: 9, start_time: '15:50', end_time: '17:25', location: '新主楼 G412' },
        ],
      },
    ],
    '2026-spring': [
      {
        id: 'sch-5',
        course_id: 'course-calc',
        course_name: '工科数学分析（上）',
        teacher_names: ['李婉清'],
        meetings: [
          { weekday: 1, start_section: 3, end_section: 4, start_time: '09:50', end_time: '11:25', location: '主楼 M101' },
          { weekday: 4, start_section: 1, end_section: 2, start_time: '08:00', end_time: '09:35', location: '主楼 M101' },
        ],
      },
    ],
  }

  const resourceCategories = [
    { id: 'exam', order: 1, names: { 'zh-CN': '历年真题', en: 'Past Exams' } },
    { id: 'slides', order: 2, names: { 'zh-CN': '课件讲义', en: 'Slides' } },
    { id: 'notes', order: 3, names: { 'zh-CN': '复习笔记', en: 'Study Notes' } },
    { id: 'lab', order: 4, names: { 'zh-CN': '实验指导', en: 'Lab Guides' } },
  ]

  const resourcesList = [
    {
      id: 'res-ds-exam',
      revision: 2,
      state: 'published',
      download_count: 682,
      current: {
        id: 'ver-1',
        number: 2,
        created_at: '2026-11-28T10:00:00Z',
        category: { id: 'exam', names: { 'zh-CN': '历年真题', en: 'Past Exams' } },
        metadata: {
          title: '数据结构近五年期末真题与考点精讲（含详细解析）',
          description: '涵盖 2021–2025 秋季学期期末原题、树与图论大题步骤评分细则、红黑树旋转与平摊分析高频证明汇总。',
          tags: ['2025真题', '含解析', '红黑树'],
          access: 'public',
          associations: { school_id: 'buaa', course_id: 'course-ds', course_name: '数据结构与算法分析' },
        },
        file: { filename: '数据结构近五年期末真题与考点精讲.pdf', content_type: 'application/pdf', size: 5_033_164 },
      },
    },
    {
      id: 'res-os-lab',
      revision: 1,
      state: 'published',
      download_count: 412,
      current: {
        id: 'ver-2',
        number: 1,
        created_at: '2026-11-25T16:30:00Z',
        category: { id: 'lab', names: { 'zh-CN': '实验指导', en: 'Lab Guides' } },
        metadata: {
          title: '操作系统 MOS Lab0–Lab6 避坑清单与 GDB 调试脚本',
          description: '梳理页表映射、TLB 重填异常、fork 写时复制与文件系统缓存块常见 Bug，附带一键 QEMU 断点配置。',
          tags: ['MOS实验', 'GDB脚本', '高分经验'],
          access: 'public',
          associations: { school_id: 'buaa', course_id: 'course-os', course_name: '操作系统原理与实验' },
        },
        file: { filename: 'MOS实验避坑与GDB调试指南.pdf', content_type: 'application/pdf', size: 3_565_158 },
      },
    },
    {
      id: 'res-calc-notes',
      revision: 3,
      state: 'published',
      download_count: 934,
      current: {
        id: 'ver-3',
        number: 3,
        created_at: '2026-11-20T09:15:00Z',
        category: { id: 'notes', names: { 'zh-CN': '复习笔记', en: 'Study Notes' } },
        metadata: {
          title: '工科数学分析（上）中值定理与泰勒展开思维导图',
          description: '全书 1–6 章核心定理构造套路总结，适合期中期末考前两天速过。',
          tags: ['思维导图', '中值定理', '速通'],
          access: 'public',
          associations: { school_id: 'buaa', course_id: 'course-calc', course_name: '工科数学分析（上）' },
        },
        file: { filename: '工科数分上册核心定理手写笔记.pdf', content_type: 'application/pdf', size: 8_283_750 },
      },
    },
    {
      id: 'res-net-slides',
      revision: 1,
      state: 'published',
      download_count: 318,
      current: {
        id: 'ver-4',
        number: 1,
        created_at: '2026-11-14T14:00:00Z',
        category: { id: 'slides', names: { 'zh-CN': '课件讲义', en: 'Slides' } },
        metadata: {
          title: '计算机网络 Wireshark 抓包实验全套报文与讲义合集',
          description: '包含 TCP 三次握手/拥塞控制、DNS、TLS 1.3 与 HTTP/2 抓包示例及课后思考题要点。',
          tags: ['Wireshark', 'TCP/IP', '课件'],
          access: 'public',
          associations: { school_id: 'buaa', course_id: 'course-net', course_name: '计算机网络' },
        },
        file: { filename: '计网Wireshark抓包实验与课件合集.zip', content_type: 'application/zip', size: 12_942_080 },
      },
    },
    {
      id: 'res-ai-slides',
      revision: 1,
      state: 'published',
      download_count: 256,
      current: {
        id: 'ver-5',
        number: 1,
        created_at: '2026-11-08T11:20:00Z',
        category: { id: 'slides', names: { 'zh-CN': '课件讲义', en: 'Slides' } },
        metadata: {
          title: '人工智能导论 Transformer 与 RAG 实践讲义 PPTX',
          description: '课堂补充讲义，包含注意力机制手算示例与本地小模型评测实验模板。',
          tags: ['Transformer', 'RAG', 'PPT'],
          access: 'public',
          associations: { school_id: 'buaa', course_id: 'course-ai', course_name: '人工智能导论与实践' },
        },
        file: { filename: '人工智能导论_Transformer与RAG讲义.pptx', content_type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 6_606_028 },
      },
    },
  ]

  return async (req: TransportRequest): Promise<TransportResponse> => {
    const { path, params } = parseUrl(req.url)
    const method = req.method.toUpperCase()
    const body = typeof req.body === 'string' && req.body ? JSON.parse(req.body) as Record<string, unknown> : {}

    if (path === '/api/v1/system/capabilities') {
      return json(200, {
        api_version: 1,
        capabilities: [
          'catalog.read',
          'reviews.read',
          'reviews.write',
          'resources.read',
          'resources.write',
          'favorites.manage',
          'notifications.inbox',
          'profiles.public',
        ],
      })
    }

    if (path === '/api/v1/auth/wechat/miniprogram/login' && method === 'POST') {
      signedIn = true
      return json(200, {
        status: 'authenticated',
        access_token: 'demo_bearer_token_stuhelper_miniprogram_001',
        expires_at: '2027-01-05T00:00:00Z',
        consent_required: consentRequired,
      })
    }

    if (path === '/api/v1/auth/wechat/miniprogram/binding' && method === 'DELETE') {
      signedIn = false
      return json(200, { unbound: true })
    }

    if ((path === '/api/v1/auth/logout' || path === '/api/v1/auth/logout-all') && method === 'POST') {
      signedIn = false
      return json(200, { signed_out: true, upstream_ended: true })
    }

    if (path === '/api/v1/auth/session') {
      if (!signedIn) return json(401, { code: 'authentication_required' })
      if (consentRequired) {
        return json(200, { authenticated: true, consent_required: true, expires_at: '2027-01-05T00:00:00Z' })
      }
      return json(200, {
        authenticated: true,
        expires_at: '2027-01-05T00:00:00Z',
        profile: { id: 'demo-user-1', nickname: '林知夏', bio: '计算机学院 · 2024级', revision: 3 },
      })
    }

    if (path === '/api/v1/auth/consent') {
      if (method === 'POST') {
        consentRequired = false
      }
      return json(200, {
        required: consentRequired,
        documents: {
          terms: { document_id: 'terms', version: '2026.12', digest: 'a'.repeat(64), url: 'https://stuhelper.example.edu.cn/legal/terms', required: consentRequired },
          privacy: { document_id: 'privacy', version: '2026.12', digest: 'b'.repeat(64), url: 'https://stuhelper.example.edu.cn/legal/privacy', required: consentRequired },
        },
      })
    }

    if (path === '/api/v1/catalog/directory') {
      const source = params.kind === 'teacher' ? demoTeachers : demoCourses
      const q = (params.q ?? '').trim().toLowerCase()
      let items = q
        ? source.filter((item) => item.name.toLowerCase().includes(q) || ('code' in item && String(item.code).toLowerCase().includes(q)) || item.department_name.toLowerCase().includes(q))
        : [...source]
      if (params.sort === 'recommend') items = items.sort((a, b) => b.recommend_percent - a.recommend_percent)
      else if (params.sort === 'reviews') items = items.sort((a, b) => b.review_count - a.review_count)
      else if (params.sort === 'name') items = items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
      else items = items.sort((a, b) => b.heat - a.heat)
      return json(200, { items, next: '' })
    }

    if (path.startsWith('/api/v1/catalog/objects/')) {
      const id = decodeURIComponent(path.slice('/api/v1/catalog/objects/'.length).split('/')[0] ?? '')
      const found = [...demoCourses, ...demoTeachers].find((item) => item.id === id)
      return found ? json(200, found) : json(404, { code: 'not_found' })
    }

    if (path === '/api/v1/catalog/me/next-class-day') {
      return json(200, {
        state: 'available',
        date_label: '明天 · 周一',
        items: [
          { course_id: 'course-ds', course_name: '数据结构与算法分析', start_time: '08:00', period_label: '第 1–2 节', location: '新主楼 F308', teacher: '张明远', tone: 'blue' },
          { course_id: 'course-net', course_name: '计算机网络', start_time: '14:00', period_label: '第 6–7 节', location: '沙河实验楼 3-204', teacher: '陈志远', tone: 'orange' },
        ],
      })
    }

    if (path === '/api/v1/catalog/me/recent-courses') {
      return json(200, { items: demoCourses.slice(0, 3) })
    }

    if (path.startsWith('/api/v1/catalog/me/recent-courses/')) {
      return json(200, { recorded: true })
    }

    if (path === '/api/v1/catalog/me/enrollments') {
      return json(200, [
        { id: 'enr-1', course_id: 'course-ds', course_name: '数据结构与算法分析', term_id: '2026-autumn', term_name: '2026 秋季学期' },
        { id: 'enr-2', course_id: 'course-calc', course_name: '工科数学分析（上）', term_id: '2026-spring', term_name: '2026 春季学期' },
      ])
    }

    if (path === '/api/v1/catalog/me/schedule') {
      return json(200, { items: scheduleByTerm[params.term_id || '2026-autumn'] ?? [], next: '' })
    }

    if (path === '/api/v1/reviews/me/overview') {
      return json(200, { review_count: 2, draft_count: 1, pending_count: 2 })
    }

    if (path === '/api/v1/reviews' && method === 'GET') {
      const targetId = params.target_id
      const list = targetId ? reviews.filter((r) => r.target_id === targetId) : reviews
      const encoded = req.headers['X-Review-Text-Encoding'] === 'v1'
        ? encodeReviewResponse({ items: list, next: '' }, demoNonce)
        : { items: list, next: '' }
      return json(200, encoded)
    }

    if (path === '/api/v1/reviews' && method === 'POST') {
      const id = `rev-${++nextReviewSeq}`
      reviews.unshift({
        id,
        kind: String(body.kind || 'course'),
        target_id: String(body.target_id || 'course-ds'),
        title: String(body.title || ''),
        body: String(body.body || ''),
        created_at: '刚刚',
        ratings: (body.ratings as Record<string, number>) ?? { recommendation: 5, quality: 5, difficulty: 3, workload: 3, grading: 5 },
        upvotes: 1,
        author_label: '林知夏',
      })
      return json(200, { id, revision: 1, state: 'published' })
    }

    if (path === '/api/v1/reviews/me/entries') {
      const encoded = req.headers['X-Review-Text-Encoding'] === 'v1'
        ? encodeReviewResponse({ items: reviews.slice(0, 2), next: '' }, demoNonce)
        : { items: reviews.slice(0, 2), next: '' }
      return json(200, encoded)
    }

    if (path.startsWith('/api/v1/reviews/') && path.endsWith('/actions') && method === 'POST') {
      const id = path.split('/')[4]
      const target = reviews.find((r) => r.id === id)
      if (target) target.upvotes += 1
      return json(200, { id, upvotes: target?.upvotes ?? 1 })
    }

    if (path === '/api/v1/favorites/items' && method === 'GET') {
      const kind = params.kind
      const targetIds = params.target_ids ? params.target_ids.split(',') : null
      let items = kind ? favorites.filter((f) => f.kind === kind) : [...favorites]
      if (targetIds) items = items.filter((f) => targetIds.includes(f.target_id))
      return json(200, { items, next: '' })
    }

    if (path === '/api/v1/resources/categories') {
      return json(200, { items: resourceCategories, next_cursor: '' })
    }

    if (path === '/api/v1/resources/me/summary') {
      return json(200, { total: 2, published: 2 })
    }

    if (path === '/api/v1/resources/me') {
      return json(200, { items: resourcesList.slice(0, 2), total: 2, next_cursor: '' })
    }

    if (path === '/api/v1/resources/directories') {
      return json(200, { items: [], next_cursor: '' })
    }

    if (path.startsWith('/api/v1/resources/items/')) {
      const id = decodeURIComponent(path.slice('/api/v1/resources/items/'.length).split('/')[0] ?? '')
      const found = resourcesList.find((r) => r.id === id)
      return found ? json(200, found) : json(404, { code: 'not_found' })
    }

    if (path === '/api/v1/resources') {
      const cat = params.category_id || ''
      const cid = params.course_id || ''
      const q = (params.query ?? params.q ?? '').trim().toLowerCase()
      const items = resourcesList.filter((r) => {
        if (cat && r.current.category.id !== cat) return false
        if (cid && r.current.metadata.associations.course_id !== cid) return false
        if (q) {
          const hay = `${r.current.metadata.title} ${r.current.metadata.description} ${r.current.file.filename} ${r.current.metadata.tags.join(' ')}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      return json(200, { items, total: items.length, next_cursor: '' })
    }

    if (path === '/api/v1/favorites/items' && method === 'POST') {
      const targetId = String(body.target_id || '')
      const targetObj = [...demoCourses, ...demoTeachers].find((c) => c.id === targetId)
      const targetRes = resourcesList.find((r) => r.id === targetId)
      const created = {
        id: `fav-${++nextFavSeq}`,
        kind: String(body.kind || 'course'),
        target_id: targetId,
        target_name: targetObj?.name ?? targetRes?.current.metadata.title ?? targetId,
        revision: 1,
        created_at: '刚刚',
      }
      favorites.unshift(created)
      return json(200, created)
    }

    if (path.startsWith('/api/v1/favorites/items/') && path.endsWith('/remove') && method === 'POST') {
      const id = path.split('/')[4]
      const idx = favorites.findIndex((f) => f.id === id)
      if (idx >= 0) favorites.splice(idx, 1)
      return json(200, { removed: true })
    }

    if (path === '/api/v1/notifications/unread-count') {
      return json(200, { total: notifications.filter((n) => !n.read).length })
    }

    if (path === '/api/v1/notifications') {
      return json(200, { items: notifications, next_cursor: '' })
    }

    if (path === '/api/v1/notifications/read-all' && method === 'POST') {
      for (const n of notifications) n.read = true
      return json(200, { total: 0 })
    }

    if (path.startsWith('/api/v1/notifications/') && path.endsWith('/read') && method === 'POST') {
      const id = path.split('/')[4]
      const target = notifications.find((n) => n.id === id)
      if (target) target.read = true
      return json(200, { total: notifications.filter((n) => !n.read).length })
    }

    if (path === '/api/v1/verification/me/summary') {
      return json(200, {
        campus_eligibility: true,
        teacher_verified: false,
        identity_verified: true,
        identity_masked: { document_type: 'cn_resident_id_card', name: '**夏', document_number: '1****************8' },
        evaluated_at: '2026-12-01T08:00:00Z',
        revision: 2,
      })
    }

    if (path === '/api/v1/verification/me/credentials') {
      return json(200, [
        {
          id: 'cred-1',
          school_id: 'buaa',
          method: 'school_sso',
          stage: 'bachelor',
          kind: 'student',
          state: 'active',
          student_display: '计算机学院 · 本科在读',
          revision: 1,
          verified_at: '2026-09-05T10:00:00Z',
        },
      ])
    }

    if (path.startsWith('/api/v1/legal/documents/')) {
      const slug = decodeURIComponent(path.slice('/api/v1/legal/documents/'.length))
      const titles: Record<string, string> = {
        terms: 'StuHelper 用户服务协议',
        privacy: 'StuHelper 隐私政策',
        'review-faq': '评课常见问题与规范',
      }
      return json(200, {
        slug,
        version: '2026.12',
        effective_at: '2026-12-01',
        title: titles[slug] ?? slug,
        body: '本页面当前展示演示模式文本。接入正式后端后，将实时读取服务端发布的最新生效版本及原文摘要。\n\n1. 所有业务权限与可见性均由 StuHelper 服务端实时校验。\n2. 微信小程序使用无 Cookie Bearer 会话令牌，首次需明确绑定 Casdoor SSO 账号。',
      })
    }

    return json(404, { code: 'not_found' })
  }
}
