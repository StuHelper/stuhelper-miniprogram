# 工程约定

更新日期：2026-12-09。

遵循 [StuHelper 根仓工程约定](https://github.com/StuHelper/stuhelper/blob/develop/AGENTS.md) 与 [原生多端设计](https://github.com/StuHelper/stuhelper/blob/develop/docs/design/native-clients.md)。本仓库维护 StuHelper 微信小程序客户端（TypeScript + WXML/WXSS），面向手机端高频查课、课表与校园社交交互。

## 职责与技术约束

- 全部后端接口通过锁定版本的 `@stuhelper/sdk`（`transport/wechat`）调用，复用错误解析、幂等写锁、`403 challenge_required` 挂起重放与 `429` 冷却倒计时恢复。
- 遵循 `CLIENT-01`~`CLIENT-05`：使用 Bearer 会话令牌与企业主体 `<web-view>` 显式绑定 Casdoor SSO，禁止按手机号、邮箱或 openid 自动猜测合并账号，不在 URL 或 `postMessage` 中传递令牌，并关闭 iOS 虚拟支付入口。
- 功能入口按服务端 `/api/v1/system/capabilities` 开关渲染；模块未启用时隐藏入口或提示暂未开放，禁止在正式包里放入本地模拟假数据。
- 主包体积不超过 2 MB，次级功能页与非中文语言包按分包加载；新增文案补齐八种语言并适配阿拉伯语 RTL，`.wxml` 与 `.ts` 禁止直接写未走词典的中文文本。
- 公开 `project.config.json` 只放占位 `appid`，不提交真实 AppSecret 或生产 Token；本地真机配置通过 `pnpm run sync:local-config` 写入已忽略的 `project.private.config.json`。

## 本地验证

- 执行 `make setup && make check` 验证文档规则、八语言完整性与硬编码文本检查、TypeScript、ESLint、单测、编译构建及主包体积上限。
