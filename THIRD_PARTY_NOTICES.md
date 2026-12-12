# 第三方组件声明

<!-- updated: 2026-12-12 -->

小程序打包以下组件，为缺少取消请求接口的微信运行环境提供支持。版本见 [依赖锁文件](pnpm-lock.yaml)。

| 组件 | 用途 | 许可证 |
| --- | --- | --- |
| [abort-controller](https://github.com/mysticatea/abort-controller) | 取消 SDK、查询缓存及页面请求 | MIT |
| [event-target-shim](https://github.com/mysticatea/event-target-shim) | 分发取消事件并管理监听器 | MIT |

## MIT License

封装上述组件的发行包同时适用以下许可声明。

```text
Copyright (c) 2017 Toru Nagashima
Copyright (c) 2015 Toru Nagashima

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
