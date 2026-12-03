# 香港部署执行方案

## 准备

1. 核对 `origin/dev`、签名公钥指纹、镜像架构、服务器身份、可用磁盘和内存、既有服务、证书和域名解析。复查计划端口 `32149`。检查并保留宝塔配置基线。
2. 复用本机 Windows 依赖运行 `npm.cmd run build`、`npm.cmd run check`（包含类型、单元、集成和翻译）和 `npm.cmd run audit:prod`（生产依赖审计）。本机 Linux 容器构建并验证 Node.js 22 / PostgreSQL 16 真实启动，运行场景验收。
3. 制作 `tangyou-<版本>.tar.gz`、分离 Ed25519（签名算法）签名、SHA-256 文件及源版本记录。公钥通过已授权终端单独核对指纹并安装为根所有。签名、摘要与发布身份验证完成后解包，安装到新版本目录。

## 服务器顺序

1. 只创建糖友专属账号、应用路径、配置、数据库和日志，安装经过核对的 Node.js 22 运行时与 PostgreSQL 16 数据库。PostgreSQL 用已有 Docker 引擎，容器无网络及端口发布。Nginx 和其他服务维持原进程与配置。
2. 初次运行仅对 `127.0.0.1` 开放。以运行账号执行生产迁移和后台就绪检查。由运维生成专用随机管理员密码，凭据保存在根可读的移交文件，由实际持有人在已授权终端获取及修改。
3. `tangyou-calendar.service`（应用服务）通过 systemd（系统服务管理器）启停及开机启动。数据库容器、应用服务和备份定时器分别验证。现有 Nginx 入口使用单独的宝塔站点配置。
4. 在阿里云解析给 `tangyou` 新增独立 A 记录指向目标实例的公网地址。用权威 DNS 验证。HTTP（普通网页协议）暂只处理证书验证，其他请求不可读应用。使用现有 Certbot（证书工具）的 webroot 模式申请单域证书，校验 Nginx 配置后平滑重载。
5. HTTPS 站点上线并完成预置管理员交接后，在后台「站点设置」将注册模式设为「账号名注册（无需邮箱）」，访客即可自行注册。公众日历发布继续关闭，访客浏览首页内置的虚构示例。公网健康入口、登录及手机页面走 TLS。服务端以宝塔 Nginx 的回环代理为唯一被信任链路。禁用这个站点的请求路径日志，避免记录带令牌的网址。验证 Certbot 自动续期和仅对糖友证书触发的重载。
6. 执行服务器及浏览器验收，包括会话、账户隔离、负载、备份恢复、资源及其他站点。实例存续、合规和邮件送达的状态写进交付，运营负责人完成前，试运行仅使用虚构数据。

## 签名安装命令

从已验 Linux 构建目录使用 `node scripts/tangyou-release.mjs package <Linux构建目录> <发布目录> <签名私钥目录>`。先通过独立路径比较公钥完整 SHA-256，再在服务器使用根所有、模式为 `0600` 的 `/etc/tangyou-calendar/signing-public.pem`。

```bash
sha256sum -c tangyou-1.9.3-tangyou.1.tar.gz.sha256
openssl pkeyutl -verify -pubin -inkey signing-public.pem -rawin \
  -in tangyou-1.9.3-tangyou.1.tar.gz -sigfile tangyou-1.9.3-tangyou.1.tar.gz.sig
```

首装从已验证的包解出 `deploy/tangyou` 安装脚本，运行 `sudo bash deploy/tangyou/bootstrap.sh tangyou.dongfengqi.top 32149`，再执行 `sudo tangyouctl deploy <签名包绝对路径>`。上传的公钥、签名和包摘要都留有来源记录。源码或运行时产物变化时重新生成签名包。

运行 `sudo tangyouctl proxy-http` 启用证书验证站点，完成权威解析核对后用 Certbot webroot 验证 `/var/www/tangyou-calendar-acme`。证书可用并且回环应用已就绪时，运行 `sudo tangyouctl proxy-tls`。证书续期重载前执行 `nginx -t`，只针对该证书配置部署钩子。
