# 糖友日历手机版

| 版本 | 单文件 | 在线安装 | 二维码 |
| --- | --- | --- | --- |
| 正式版 | [无示例日程](./糖友日历-.html) | [安装正式版](https://tangyou.dongfengqi.top/lite/install.html) | [正式版二维码](./糖友日历-安装二维码.png) |
| 演示版 | [带示例日程](./糖友日历-示例版.html) | [安装演示版](https://tangyou.dongfengqi.top/demo/install.html) | [演示版二维码](./糖友日历-演示版安装二维码.png) |

下载 HTML 文件后用浏览器打开，在底部提示中点「打开安装页」。错过提示可从「我的」→「添加到主屏幕」重新打开。聊天软件如果只提供预览，可以用系统浏览器打开安装页。

安卓用户在安装页点「添加」，按手机提示确认。「正在安装」表示手机已收到请求。若桌面一直没有图标，先在应用列表里查找，也可以在在线日历中点 Chrome 右上角 ⋮ →「添加到主屏幕」→「创建快捷方式」（如有）。iPhone 用户在 Safari 点「分享」→「添加到主屏幕」。首次从桌面图标打开时请联网，等「我的」显示「已可离线使用」。

两版分开保存，单文件中的记录也不会自动带入安装版。请从桌面图标打开后再开始记录，定期在「我的」导出备份。清除站点数据或更换设备可能导致记录丢失。含个人记录的备份和 HTML 请勿公开转发。

## 维护

这两份 HTML 是静态站的输入文件。请保持原有存储键、安装路径和应用 ID。项目根目录下使用 Node 22.12 或更新版本运行以下命令。

```sh
node --test scripts/tangyou-mobile/build.test.mjs
node scripts/tangyou-mobile/build.mjs
```

如需运行浏览器回归测试，将 `PLAYWRIGHT_MODULE` 设为本地 Playwright ESM 入口的文件 URL，可用 `CHROME_BIN` 指定 Chrome 可执行文件。测试使用独立的临时浏览器环境和回环地址。

生成目录为 `.local/mobile-site/`。只发布其中的 `lite/` 和 `demo/` 静态资源，不要发布工作目录、用户备份或签名材料。手机静态站使用 [Nginx 模板](../deploy/tangyou/nginx-mobile-only.conf) 和 [路由配置](../deploy/tangyou/mobile/)，部署时替换域名占位符并先检查 Nginx 配置。旧版应用及数据库无需启动。
