# stuhelper-miniprogram

更新日期：2026-12-09。

StuHelper 原生微信小程序客户端（TypeScript + WXML/WXSS），面向手机端高频查课、课表和轻社交场景，通过 `@stuhelper/sdk` 与服务端接口契约保持一致。

## 设计要点

- **共享 SDK 接入**：通过 `@stuhelper/sdk/transport/wechat` 封装 `wx.request` 与 Bearer 会话令牌，复用 `openapi-fetch` 客户端、RFC 9457 错误解析、幂等写入防重、批量 `lookup` 合并、`403 challenge_required` 验证码挂起重放与 `429` 退避恢复。
- **企业主体账号绑定**：先由 `wx.login()` 换取微信端登录身份，未绑定账号时通过自有业务域名 `<web-view>` 完成 Casdoor OIDC 显式确认，用一次性短期 `exchange_code` 换取 Bearer 会话并校验 `consent_required` 条款状态；不按手机号、邮箱或 openid 自动合并账号，在 iOS 端隐藏虚拟支付入口。
- **按服务端能力开放入口**：页面入口按 `/api/v1/system/capabilities` 控制显隐，后端未开启的模块直接隐藏或提示未开放，正式包不包含本地模拟数据。
- **分包与八语言词典**：主包体积控制在 2 MB 以内，次级业务页面与非中文词典按分包加载；支持八种语言与阿拉伯语 RTL，构建检查拦截 `.wxml` 与 `.ts` 中的未翻译硬编码文本。

## 常用命令

```bash
make setup                 # 安装依赖
pnpm run sync:local-config # 从本机私有配置生成已忽略的 project.private.config.json
make build                 # 编译 src/ 到 dist/（供微信开发者工具打开）
make check                 # 运行文档、八语言、类型、ESLint、单测、构建与主包体积检查
```
