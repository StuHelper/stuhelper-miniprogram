# stuhelper-miniprogram

更新日期：2026-12-09。

StuHelper 原生微信小程序客户端（TypeScript + WXML/WXSS），定位于移动端高频轻交互与校园社交入口，通过 `@stuhelper/sdk` 与服务端及全端契约保持一致。

## 架构特点

- **平台无关 SDK 复用**：通过 `@stuhelper/sdk/transport/wechat` 封装 `wx.request` 与 Bearer 会话令牌，共享 `openapi-fetch` 强类型客户端、RFC 9457 错误归一化、幂等写入防重、微批 `lookup`、`403 challenge_required` 验证码挂起重放与 `429` 退避恢复。
- **企业主体安全登录**：`wx.login()` 换取平台身份 → 未绑定时经自有业务域名 `<web-view>` 完成 Casdoor OIDC 显式确认 → 一次性短时 `exchange_code` 换取 Bearer 会话 → 接入 `consent_required` 法律条款门禁；绝不凭手机号/邮箱/openid 猜测关联账号，关闭 iOS 虚拟支付入口。
- **能力门禁与零生产假数据**：页面入口严格遵循服务端 `/api/v1/system/capabilities` 开关，未启用模块隐藏或提示未开通，严禁在生产包使用本地 Mock 假数据充数。
- **分包与八语言零裸文本**：主包严格控制在 2 MB 以内，次级业务域与非中文语言词典按分包加载；支持八种语言与阿拉伯语 RTL，`.wxml` 与 `.ts` 均执行硬编码裸文本零容忍检查。

## 常用命令

```bash
make setup                 # 安装依赖
pnpm run sync:local-config # 从本机私有配置写入已忽略的 project.private.config.json
make build                 # 编译 src/ 到 dist/（可直接供微信开发者工具打开）
make check                 # 运行八语言与裸文本、类型、规范、单测、构建与主包体积校验
```
