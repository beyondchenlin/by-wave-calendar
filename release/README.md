# 糖友日历 v11 手机版

| 版本 | 单文件 | 在线安装 | 二维码 |
| --- | --- | --- | --- |
| 正式版 | [无示例日程](./糖友日历v11-正式版.html) | [安装正式版](https://tangyou.dongfengqi.top/lite/) | [正式版二维码](./糖友日历-安装二维码.png) |
| 演示版 | [带示例日程](./糖友日历v11-演示版.html) | [安装演示版](https://tangyou.dongfengqi.top/demo/) | [演示版二维码](./糖友日历-演示版安装二维码.png) |

底部有「首页」「日历」「资料袋」「我的」。资料袋包含化验单、资质尺和准备表。

首次安装请联网打开对应的网页版，在「我的」找到「添加到手机桌面」，按卡片提示操作。iPhone 或 iPad 用户可在 Safari 轻点「分享」→「添加到主屏幕」。首次从桌面打开后，请等「我的」显示绿色的「已可离线使用」再断网。

两版分别保存日程和资料袋。单文件中的记录也不会自动带入网页版。更换文件、浏览器或设备前，请在「我的」导出完整备份。清除站点数据可能导致记录丢失。含个人记录的备份和 HTML 请勿公开转发。

## 维护

这两份 HTML 是静态站的输入文件。保留原有存储键、安装路径和应用 ID。项目根目录下使用 Node 22.12 或更新版本运行以下命令。

```sh
# 仅在修改 install.js 后，将同一份脚本写入两份单文件
node scripts/tangyou-mobile/build.mjs --sync-installer
node --test scripts/tangyou-mobile/build.test.mjs
node scripts/tangyou-mobile/build.mjs
```

如需运行浏览器回归测试，将 `PLAYWRIGHT_MODULE` 设为本地 Playwright ESM 入口的文件 URL，可用 `CHROME_BIN` 指定 Chromium 或 Chrome 路径。测试使用临时浏览器环境和回环地址。

发布前如修改页面、清单、图标或缓存策略，请递增 [worker.js](../scripts/tangyou-mobile/worker.js) 中的缓存修订号。保留 `__SCOPE__` 占位符，确保两版只清理各自的旧缓存。构建时会为演示版补齐绿色离线状态，并生成与 v11 发布包一致的 CRLF 换行。

只发布 `.local/mobile-site/` 中本次生成的 `lite/` 和 `demo/` 各 6 个文件。不要发布工作目录、个人备份或签名材料。静态站使用 [Nginx 模板](../deploy/tangyou/nginx-mobile-only.conf) 和 [路由配置](../deploy/tangyou/mobile/)，部署时替换域名占位符并先检查配置。无需启动旧版服务或数据库。
