# 工程约定

更新日期：2026-12-09。

遵循 [StuHelper 根仓工程约定](https://github.com/StuHelper/stuhelper/blob/develop/AGENTS.md) 与 [原生多端设计](https://github.com/StuHelper/stuhelper/blob/develop/docs/design/native-clients.md)。本仓库维护 StuHelper 微信小程序端（TypeScript + WXML/WXSS），定位于移动端高频轻交互与校园社交入口。

## 专属边界与约束

- 协议与业务客户端统一通过锁定版本的 `@stuhelper/sdk`（`transport/wechat`）接入，共享错误归一化、幂等写锁、`403 challenge_required` 挂起重放与 `429` 倒计时恢复。
- 严格遵守 `CLIENT-01`~`CLIENT-05`：使用 Bearer 会话令牌与企业主体 `<web-view>` 显式绑定 Casdoor SSO，绝不凭手机号/邮箱/openid 猜测关联账号，不在 URL 或 `postMessage` 中传输令牌，并关闭 iOS 虚拟支付入口。
- 页面入口严格依据服务端 `capabilities` 开关渲染；后端模块未启用时隐藏或提示未开通，严禁在生产包用本地 Mock 假数据充数。
- 主包严格控制在 2 MB 以内，次级业务域与非中文语言包按分包加载；新增文案补齐八种语言并支持阿拉伯语 RTL，`.wxml` 与 `.ts` 严禁硬编码裸中文。
- 公开 `project.config.json` 仅保留占位 `appid`，严禁写入真实 AppSecret 或生产 Token；本地真机配置经 `pnpm run sync:local-config` 写入已忽略的 `project.private.config.json`。

## 本地验证

- 执行 `make setup && make check` 验证八语言完整性、裸文本检查、TypeScript、ESLint、单测、编译构建与主包体积限制。
