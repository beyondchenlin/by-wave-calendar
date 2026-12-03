# 糖友日历运维手册

在阿里云轻量应用服务器控制台打开糖友日历所在香港实例的 Workbench（远程终端）。宝塔「网站」管理独立入口 `tangyou.dongfengqi.top`。流程以当前实例的部署记录为准。

| 日常操作 | 命令或位置 |
| --- | --- |
| 查看应用、版本和健康 | `sudo tangyouctl status` |
| 打开、关闭、重启 | `sudo tangyouctl start`、`sudo tangyouctl stop`、`sudo tangyouctl restart` |
| 查看日志 | `sudo tangyouctl logs` |
| 查看内存、磁盘、连接数 | `sudo tangyouctl resources` |
| 创建个人账号 | `sudo tangyouctl account user <邮箱>`，密码由终端静默读取 |
| 立即做备份 | `sudo tangyouctl backup`，每日自动运行 |
| 验证并恢复备份 | `sudo tangyouctl restore <备份文件>`，导入独立数据库后进行核查 |
| 升级 | `sudo tangyouctl deploy <包文件>`，同目录提供 `.sig` 和 `.sha256` |
| 回切 | `sudo tangyouctl rollback <已安装版本>`，命令校验迁移链；跨迁移按 [回滚手册](ROLLBACK.md) 恢复到新库 |

## 日常确认

访客打开域名应直接看到示例首页。登录后同一地址进入个人日历。状态命令应显示应用服务 active（运行中），健康显示 `ok` 和当前版本，PostgreSQL 显示 ready（可接收连接）。错误先查糖友专属日志。Web 错误也核查宝塔 Nginx 站点以及证书有效期。宝塔可以管理站点和证书展示，应用启停由 systemd 管理。

糖友试运行使用后台的「账号名注册（无需邮箱）」模式。新用户从「我的」或登录页进入注册，使用 3 至 32 个字符的账号名及密码。账号只拥有自己的默认日历。访客示例独立生成。管理员在后台「站点设置」中也可关闭注册。

手机安装入口在「我的 → 添加到主屏幕」。安卓 Chrome 会调起安装窗口或显示菜单操作步骤。iPhone 可在 Safari 的分享菜单选择「添加到主屏幕」。已安装的应用从主屏幕图标打开。桌面 Chrome 可用页面安装提示或地址栏的安装入口。[Apple 操作说明](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/ios) · [Chrome 操作说明](https://support.google.com/chrome/answer/9658361?hl=zh-Hans&co=GENIE.Platform%3DAndroid)

初始管理员在网页输入 `admin`，密码由服务器生成。交接文件为 `/etc/tangyou-calendar/initial-admin`，仅 root 可读。请在私密终端领取，首次登录后在「设置 → 安全」修改密码并保存恢复码。

注册完成后会显示一次性恢复码，有效期一年。「忘记密码」可凭账号名和恢复码设置新密码，旧会话随即失效。登录后可在「设置 → 安全」用当前密码生成新的恢复码。邀请邮件等邮件功能需另行配置并验证 SMTP。

## 备份和异机保存

备份内容包含独立 PostgreSQL 数据库与本应用可写状态，包本身仅 root 可读。每日轮转近七天，部署前快照单独保留到版本验收和回退窗口结束。应用配置和签名密钥通过受控渠道另存。恢复前确认版本、摘要、可用空间，先导入独立恢复库做验证。

异机保存优先使用运营方已有的独立主机或受控介质。每天将新备份加密后复制过去，校验副本摘要，保存近七份。解密密钥单独保管，访问权限只给备份和恢复负责人。每月至少从该副本解密一份，导入独立库核对账号、日程和版本。签名发布包以及恢复所需的配置密钥也应保有异机副本。

当前已启用本机备份。异机位置和接收负责人等运营方确认后配置。实际存放和传输地域由运营合规流程确认。如需新增付费存储，先确认费用和权限。实例到期前优先确认续期或迁移及异机副本。
