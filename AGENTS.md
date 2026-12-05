# 工程约定

<!-- updated: 2026-12-05 -->

- 本仓库为 StuHelper 原生微信小程序端（TypeScript + WXML/WXSS），通过 `@stuhelper/sdk` 与 `stuhelper-web` 共享协议与业务客户端。
- 严禁在仓库中写入真实微信 AppSecret、生产 Token 或真实账号数据；公开 `project.config.json` 使用占位 `appid`，本地真机配置通过 `pnpm run sync:local-config` 生成已忽略的 `project.private.config.json`。
- 小程序端严格遵守 `CLIENT-01`~`CLIENT-05`：使用 Bearer 会话令牌与企业主体 `<web-view>` 显式绑定 Casdoor SSO，绝不凭手机号/邮箱/openid 猜测关联账号，不在 URL 或 `postMessage` 中传令牌，并关闭 iOS 虚拟支付入口。
- 主包严格控制在 2 MB 以内，次级业务域与非中文语言词典按分包组织；新增文案必须补齐八种语言并支持阿拉伯语 RTL。
- 使用 `make check` 运行全部检查（多语言完整性、TypeScript、ESLint、单测、构建、分包体积与工作流检查）。
