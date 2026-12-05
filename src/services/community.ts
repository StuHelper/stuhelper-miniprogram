export interface WallComment {
  id: string
  author: string
  avatarChar: string
  avatarTone: string
  time: string
  text: string
  likes: number
}

export interface WallLinkCard {
  kind: 'course' | 'resource'
  id: string
  title: string
  sub: string
}

export interface WallPost {
  id: string
  channel: string
  channelLabel: string
  title: string
  excerpt: string
  body: string
  coverStyle: string
  coverRatio: 'tall' | 'square' | 'wide'
  coverTag: string
  coverBadge: string
  coverHighlight: string
  author: string
  avatarChar: string
  avatarTone: string
  anonymous?: boolean
  time: string
  tags: string[]
  likes: number
  liked: boolean
  collected: boolean
  comments: WallComment[]
  link?: WallLinkCard
}

export interface ChatMessage {
  id: string
  sender: string
  avatarChar: string
  avatarTone: string
  role?: string
  mine?: boolean
  time: string
  text: string
  card?: WallLinkCard
}

export interface ChatGroup {
  id: string
  name: string
  category: string
  avatarChar: string
  avatarTone: string
  members: number
  online: number
  notice: string
  unread: number
  lastTime: string
  lastText: string
  messages: ChatMessage[]
}

export const WALL_CHANNELS = [
  { id: 'all', label: '推荐' },
  { id: 'course', label: '选课避雷' },
  { id: 'resource', label: '求资料' },
  { id: 'campus', label: '校园日常' },
  { id: 'market', label: '二手闲置' },
  { id: 'team', label: '组队拼车' },
] as const

export class CommunityStore {
  private posts: WallPost[]
  private groups: ChatGroup[]
  private seq = 100

  constructor() {
    this.posts = [
      {
        id: 'post-1',
        channel: 'course',
        channelLabel: '选课避雷',
        title: '数据结构期末速通笔记 + 红黑树手写模板，亲测 95+',
        excerpt: '整理了近 5 年真题高频考点和实验踩坑清单',
        body: '给下学期选张明远老师班的同学留个路标：\n\n1. 平时 OJ 实验占比高，红黑树和 Dijkstra 最容易超时，注意邻接表开静态数组。\n2. 期末证明题固定占 25%，重点复习平摊分析和主定理。\n3. 课件和近五年真题整理版我已经传到 StuHelper 资料库了，直接点下面卡片就能看。',
        coverStyle: 'linear-gradient(145deg, #2d5bff 0%, #5856d6 60%, #7a4de8 100%)',
        coverRatio: 'tall',
        coverTag: '满绩攻略',
        coverBadge: '数据结构 · 94%推荐',
        coverHighlight: '近 5 年期末真题 + 红黑树手写模板全梳理',
        author: '林知夏',
        avatarChar: '林',
        avatarTone: 'tile-blue',
        time: '12 分钟前',
        tags: ['数据结构', '期末复习', '选课指南'],
        likes: 186,
        liked: false,
        collected: false,
        link: {
          kind: 'course',
          id: 'course-ds',
          title: '数据结构与算法分析',
          sub: 'B3I062140 · 94% 推荐 · 128 条评价',
        },
        comments: [
          { id: 'c-1', author: '陈一凡', avatarChar: '陈', avatarTone: 'tile-purple', time: '8 分钟前', text: '太及时了！正好下周考，红黑树删除情况一直背混', likes: 14 },
          { id: 'c-2', author: '苏晚晴', avatarChar: '苏', avatarTone: 'tile-pink', time: '3 分钟前', text: '资料库里那份真题解析超清晰，已收藏', likes: 7 },
        ],
      },
      {
        id: 'post-2',
        channel: 'campus',
        channelLabel: '校园日常',
        title: '沙河图书馆四楼落地窗今天夕阳绝美！附自习插座地图',
        excerpt: '靠西侧 30 个座位全带双 USB-C 快充口',
        body: '下午五点半的沙河图书馆四楼西侧简直像油画一样。顺便帮大家测了一圈：C 区靠窗 1-24 号全换了新排插，空调暖气很足，就是下午两点以后基本满座，建议午饭后直接过来占座。',
        coverStyle: 'linear-gradient(150deg, #ff9500 0%, #ff5e3a 58%, #ff2d55 100%)',
        coverRatio: 'square',
        coverTag: '沙河夕阳',
        coverBadge: '图书馆 4F 西区',
        coverHighlight: '夕阳机位 + 实测插座与空调攻略',
        author: '落日飞行员',
        avatarChar: '落',
        avatarTone: 'tile-orange',
        time: '38 分钟前',
        tags: ['沙河校区', '自习攻略', '随手拍'],
        likes: 243,
        liked: true,
        collected: true,
        comments: [
          { id: 'c-3', author: '周子昂', avatarChar: '周', avatarTone: 'tile-cyan', time: '20 分钟前', text: '我就在你斜后方哈哈，今天晚霞真的绝', likes: 9 },
        ],
      },
      {
        id: 'post-3',
        channel: 'resource',
        channelLabel: '求资料',
        title: '求操作系统 MOS Lab4-6 调试笔记，愿用计网抓包模板换！',
        excerpt: '缺页异常处理和进程调度这块卡了两晚上了',
        body: 'Lab4 的 IPC 和 fork 写时复制一直触发 TLB 重填异常，有没有学长学姐留着当年的调试清单或者 QEMU GDB 脚本？我这边有整理好的计算机网络 Wireshark 实验全套模板可以互换。',
        coverStyle: 'linear-gradient(145deg, #0d9467 0%, #34c759 100%)',
        coverRatio: 'wide',
        coverTag: '资料互助',
        coverBadge: 'OS · MOS Lab',
        coverHighlight: 'QEMU + GDB 调试脚本互助贴',
        author: '匿名同学',
        avatarChar: '匿',
        avatarTone: 'tile-green',
        anonymous: true,
        time: '1 小时前',
        tags: ['操作系统', '求资料', 'Lab4'],
        likes: 64,
        liked: false,
        collected: false,
        link: {
          kind: 'resource',
          id: 'res-os-lab',
          title: '操作系统 MOS 实验避坑与 GDB 调试指南.pdf',
          sub: '实验指导 · 3.4 MB · 412 次下载',
        },
        comments: [
          { id: 'c-4', author: '张学长', avatarChar: '张', avatarTone: 'tile-indigo', time: '42 分钟前', text: '资料库刚有人传了 MOS 调试指南，点卡片就能直接预览', likes: 22 },
        ],
      },
      {
        id: 'post-4',
        channel: 'market',
        channelLabel: '二手闲置',
        title: '出 99 新 iPad Air M2 + 二代笔，学院路自提送类纸膜',
        excerpt: '考研结束闲置，电池健康 98%，无磕碰可现场验机',
        body: '去年双十一购入 128G 星光色，全程贴膜戴壳只在图书馆看 PDF 和记工数笔记用，无任何维修记录。学院路主楼/新主楼都可以当面验机，打包带走送磁吸保护壳和两张未拆类纸膜。',
        coverStyle: 'linear-gradient(155deg, #af52de 0%, #5856d6 100%)',
        coverRatio: 'tall',
        coverTag: '校园自提',
        coverBadge: '学院路 · 可验机',
        coverHighlight: 'iPad Air M2 128G + Pencil 打包出',
        author: '小熊软糖',
        avatarChar: '熊',
        avatarTone: 'tile-purple',
        time: '2 小时前',
        tags: ['二手闲置', '学院路', '数码'],
        likes: 92,
        liked: false,
        collected: false,
        comments: [],
      },
      {
        id: 'post-5',
        channel: 'team',
        channelLabel: '组队拼车',
        title: '人工智能导论大作业缺 1 名后端/前端队友，冲优秀展示！',
        excerpt: '选题已定：校园知识库 RAG 问答助手，已有 2 名算法同学',
        body: '目前队伍里两位同学负责微调和检索评估，想再找 1 位熟悉 TypeScript/Vue 或 Go 的同学一起把演示界面和接口搭起来。每周三晚新主楼 G412 课后碰一次头，分工明确不摆烂。',
        coverStyle: 'linear-gradient(145deg, #32ade6 0%, #2d5bff 100%)',
        coverRatio: 'square',
        coverTag: '大作业组队',
        coverBadge: 'AI 导论 · 缺 1 人',
        coverHighlight: '校园 RAG 问答项目招募前后端队友',
        author: '陆景行',
        avatarChar: '陆',
        avatarTone: 'tile-cyan',
        time: '3 小时前',
        tags: ['人工智能导论', '大作业', '组队'],
        likes: 51,
        liked: false,
        collected: false,
        link: {
          kind: 'course',
          id: 'course-ai',
          title: '人工智能导论与实践',
          sub: 'B3I064050 · 90% 推荐 · 63 条评价',
        },
        comments: [],
      },
      {
        id: 'post-6',
        channel: 'course',
        channelLabel: '选课避雷',
        title: '工科数学分析（上）选李婉清老师体验：作业多但真能学会',
        excerpt: '每次习题课都会把中值定理构造思路拆开讲透',
        body: '之前担心给分严格一直犹豫，上完半学期真香。老师板书逻辑极顺，虽然每周作业比别的班多几道证明题，但期中考试几乎全是原思路变形，平均分全年级前二。',
        coverStyle: 'linear-gradient(145deg, #ff2d55 0%, #ff6a00 100%)',
        coverRatio: 'wide',
        coverTag: '选课实测',
        coverBadge: '工科数分 · 真香',
        coverHighlight: '习题课含金量高 · 期中均分全级前二',
        author: '数学救星',
        avatarChar: '数',
        avatarTone: 'tile-pink',
        time: '5 小时前',
        tags: ['工科数学分析', '李婉清', '高分'],
        likes: 139,
        liked: false,
        collected: false,
        link: {
          kind: 'course',
          id: 'course-calc',
          title: '工科数学分析（上）',
          sub: 'B1A091010 · 83% 推荐 · 214 条评价',
        },
        comments: [],
      },
    ]

    this.groups = [
      {
        id: 'grp-ds',
        name: '数据结构与算法分析 2026秋答疑群',
        category: '课程群',
        avatarChar: '数',
        avatarTone: 'tile-blue',
        members: 248,
        online: 41,
        notice: '本周五 23:59 截止 Lab5 图论实验，常见 TLE 优化清单已上传至 StuHelper 资料库。',
        unread: 3,
        lastTime: '刚刚',
        lastText: '助教：红黑树测试样例已更新到第 12 组',
        messages: [
          {
            id: 'm-1',
            sender: '张助教',
            avatarChar: '助',
            avatarTone: 'tile-indigo',
            role: '课程助教',
            time: '19:40',
            text: '大家晚上好，Lab5 最短路测试样例已补充 2 组大数据边界，注意不要用 O(V²) 邻接矩阵。',
          },
          {
            id: 'm-2',
            sender: '陈一凡',
            avatarChar: '陈',
            avatarTone: 'tile-cyan',
            time: '19:45',
            text: '收到！顺便问下期末复习提纲放资料库了吗？',
          },
          {
            id: 'm-3',
            sender: '张助教',
            avatarChar: '助',
            avatarTone: 'tile-indigo',
            role: '课程助教',
            time: '19:48',
            text: '已经上传啦，点下面卡片可以直接在小程序里预览 PDF：',
            card: {
              kind: 'resource',
              id: 'res-ds-exam',
              title: '数据结构近五年期末真题与考点精讲.pdf',
              sub: '历年真题 · 4.8 MB · 682 次下载',
            },
          },
        ],
      },
      {
        id: 'grp-cs24',
        name: '计算机学院 2024 级选课互助群',
        category: '学院群',
        avatarChar: '计',
        avatarTone: 'tile-purple',
        members: 512,
        online: 86,
        notice: '选课前先看 StuHelper 评课与历年给分分布，禁止发布广告和代抢信息。',
        unread: 2,
        lastTime: '18:22',
        lastText: '苏晚晴：操作系统下学期推荐哪个实验班？',
        messages: [
          {
            id: 'm-4',
            sender: '苏晚晴',
            avatarChar: '苏',
            avatarTone: 'tile-pink',
            time: '18:22',
            text: '下学期专业核心选操作系统，大家更推荐哪个班呀？',
          },
          {
            id: 'm-5',
            sender: '陆景行',
            avatarChar: '陆',
            avatarTone: 'tile-green',
            time: '18:25',
            text: '直接看这门课的评课页，上面把 MOS 实验节奏和给分都写得很细：',
            card: {
              kind: 'course',
              id: 'course-os',
              title: '操作系统原理与实验',
              sub: 'B3I063020 · 91% 推荐 · 96 条评价',
            },
          },
        ],
      },
      {
        id: 'grp-res',
        name: '全校学习资料共创与搬运组',
        category: '资料群',
        avatarChar: '资',
        avatarTone: 'tile-orange',
        members: 389,
        online: 29,
        notice: '欢迎上传脱敏讲义、实验手册与复习思维导图，审核通过自动同步全站资料库。',
        unread: 0,
        lastTime: '昨天',
        lastText: '林知夏：已补全工科数分上册 1-6 章习题解答',
        messages: [
          {
            id: 'm-6',
            sender: '资料小助手',
            avatarChar: '小',
            avatarTone: 'tile-orange',
            role: '管理员',
            time: '昨天 21:10',
            text: '本周新增 14 份高质量期末复习资料，感谢各位同学共享！',
          },
        ],
      },
      {
        id: 'grp-market',
        name: '校园二手闲置与拼车互助',
        category: '生活群',
        avatarChar: '闲',
        avatarTone: 'tile-green',
        members: 624,
        online: 53,
        notice: '仅限已通过学生认证同学发言，校内当面验货更安心。',
        unread: 0,
        lastTime: '周四',
        lastText: '小熊软糖：周五早 7:30 沙河去首都机场拼车还差 1 人',
        messages: [
          {
            id: 'm-7',
            sender: '小熊软糖',
            avatarChar: '熊',
            avatarTone: 'tile-purple',
            time: '周四 22:05',
            text: '周五早 7:30 沙河西门去首都机场 T3，目前已有 3 人，还差 1 位同学均摊油费～',
          },
        ],
      },
    ]
  }

  listPosts(channel = 'all', q = ''): WallPost[] {
    const keyword = q.trim().toLowerCase()
    return this.posts.filter((p) => {
      if (channel !== 'all' && p.channel !== channel) return false
      if (!keyword) return true
      return p.title.toLowerCase().includes(keyword)
        || p.body.toLowerCase().includes(keyword)
        || p.tags.some((t) => t.toLowerCase().includes(keyword))
    })
  }

  getPost(id: string): WallPost | undefined {
    return this.posts.find((p) => p.id === id)
  }

  toggleLike(id: string): WallPost | undefined {
    const post = this.getPost(id)
    if (!post) return undefined
    post.liked = !post.liked
    post.likes += post.liked ? 1 : -1
    return post
  }

  toggleCollect(id: string): WallPost | undefined {
    const post = this.getPost(id)
    if (!post) return undefined
    post.collected = !post.collected
    return post
  }

  addComment(postId: string, text: string, author = '林知夏'): WallComment | undefined {
    const post = this.getPost(postId)
    if (!post || !text.trim()) return undefined
    const comment: WallComment = {
      id: `c-${++this.seq}`,
      author,
      avatarChar: author.slice(0, 1) || '我',
      avatarTone: 'tile-blue',
      time: '刚刚',
      text: text.trim(),
      likes: 0,
    }
    post.comments.unshift(comment)
    return comment
  }

  createPost(input: {
    channel: string
    title: string
    body: string
    tags: string[]
    anonymous: boolean
    author: string
    link?: WallLinkCard
  }): WallPost {
    const ch = WALL_CHANNELS.find((c) => c.id === input.channel) ?? WALL_CHANNELS[1]
    const styles: Record<string, string> = {
      course: 'linear-gradient(145deg, #2d5bff 0%, #5856d6 100%)',
      resource: 'linear-gradient(145deg, #0d9467 0%, #34c759 100%)',
      campus: 'linear-gradient(145deg, #ff9500 0%, #ff2d55 100%)',
      market: 'linear-gradient(145deg, #af52de 0%, #5856d6 100%)',
      team: 'linear-gradient(145deg, #32ade6 0%, #2d5bff 100%)',
    }
    const post: WallPost = {
      id: `post-${++this.seq}`,
      channel: ch.id,
      channelLabel: ch.label,
      title: input.title.trim(),
      excerpt: input.body.trim().slice(0, 40),
      body: input.body.trim(),
      coverStyle: styles[ch.id] ?? 'linear-gradient(145deg, #2d5bff 0%, #5856d6 100%)',
      coverRatio: 'square',
      coverTag: ch.label,
      coverBadge: input.tags[0] ? `#${input.tags[0]}` : '刚刚发布',
      coverHighlight: input.title.trim().slice(0, 26),
      author: input.anonymous ? '匿名同学' : input.author,
      avatarChar: input.anonymous ? '匿' : (input.author.slice(0, 1) || '我'),
      avatarTone: input.anonymous ? 'tile-green' : 'tile-blue',
      anonymous: input.anonymous,
      time: '刚刚',
      tags: input.tags.length > 0 ? input.tags : [ch.label],
      likes: 1,
      liked: true,
      collected: false,
      comments: [],
      link: input.link,
    }
    this.posts.unshift(post)
    return post
  }

  listGroups(): ChatGroup[] {
    return this.groups
  }

  getGroup(id: string): ChatGroup | undefined {
    return this.groups.find((g) => g.id === id)
  }

  totalChatUnread(): number {
    return this.groups.reduce((sum, g) => sum + g.unread, 0)
  }

  markGroupRead(id: string): void {
    const group = this.getGroup(id)
    if (group) group.unread = 0
  }

  sendMessage(groupId: string, text: string, sender = '林知夏', card?: WallLinkCard): ChatMessage | undefined {
    const group = this.getGroup(groupId)
    if (!group || (!text.trim() && !card)) return undefined
    const msg: ChatMessage = {
      id: `m-${++this.seq}`,
      sender,
      avatarChar: sender.slice(0, 1) || '我',
      avatarTone: 'tile-blue',
      mine: true,
      time: '刚刚',
      text: text.trim(),
      card,
    }
    group.messages.push(msg)
    group.lastTime = '刚刚'
    group.lastText = card ? `我：[分享] ${card.title}` : `我：${msg.text}`
    group.unread = 0
    return msg
  }
}
