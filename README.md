# stuhelper-miniprogram

StuHelper 原生微信小程序客户端（TypeScript + WXML/WXSS），复用 `@stuhelper/sdk` 与服务端协作。

## 架构特点

- **平台无关 SDK 复用**：通过 `@stuhelper/sdk/transport/wechat` 封装 `wx.request` 与 Bearer 会话令牌，共享错误码归一化、幂等写入防重（`Mutation`）、评课正文 v1 解码与会话状态机。
- **企业主体安全登录**：`wx.login()` 换取平台身份 → 未绑定时经自有业务域名 `<web-view>` 完成 Casdoor OIDC 显式确认 → 一次性短时 `exchange_code` 换取 Bearer 会话 → 接入 `consent_required` 法律条款门禁。
- **分包与八语言**：主包仅含 TabBar 页面、认证门禁与默认中文词典；学术详情/评课、收藏/通知/认证、其余七种语言分包按需加载，支持阿拉伯语 RTL。

## 常用命令

```bash
make setup                # 安装依赖
pnpm run sync:local-config # 从本机私有配置写入 gitignored 的 project.private.config.json
make build                # 编译 src/ 到 dist/（可直接供微信开发者工具打开）
make check                # 运行八语言、类型、规范、单测、构建与主包体积校验
```
