# 第二阶段工作区、备份与安全整理记录

记录时间：2026-11-27T20:50:18.036637+08:00（上海时区）。

## 一、代码和提交范围

实际电脑为 DESKTOP-MK0M4SP（指定电脑），正式项目为 D:\demo1\by-wave-calendar（唯一正式开发工作树）。当前分支为 dev（开发分支），当前提交仍为29c4f74，静态资源版本为4f7fb6b886c61d02。暂存区为空，没有提交、推送或正式标签。

本轮逐项核对原34个移动相关变更，并与原备份清单比对；修改前重新保护40个文件。原保护压缩包已再次执行完整性验证，文件散列仍为77d949a728f2648e65060b4897694c41e8faa3a3fa7ebdd512768487a2a375e0。

当前有效变化只属于移动页面、账户缓存及离线安全、测试根因修复、类型门禁、相关回归和交付文档。路径及高置信凭据扫描没有发现数据库、环境配置、私钥、访问令牌、压缩备份、依赖、构建产物或临时测试输出混入提交清单。测试中的数据库连接均为本机占位工装，不是真实账户凭据。文档截图仅包含演示界面；电脑截图没有改称为手机截图。

已根据连接的 GitHub（代码托管平台）认证资料核验账户 beyondchenlin（代码托管账户）。原本未设置本地作者；现仅在此仓库配置该账户登录名及其无回复提交地址，未使用上游作者，未更改全局配置，未读取或写入访问密钥。

## 二、可恢复备份

| 归档 | 位置 | 校验 |
|---|---|---|
| 修改前保护 | D:\demo1\bywave-backups\phase2-before-20261127-194554.zip | 原始校验值一致，归档完整性通过 |
| 清理前全部有效变更 | D:\demo1\bywave-backups\phase2-before-cleanup-20261127-205017.zip | 85文件，逐项散列与归档完整性通过 |
| 旧测试夹恢复包 | D:\demo1\bywave-backups\phase2-test-fixtures-20261127-205017.zip | 11文件，逐项散列通过 |
| 最终测试证据包 | D:\demo1\bywave-backups\phase2-evidence-20261127-205017.zip | 61文件，逐项散列通过 |
| 当前候选完整变更 | D:\demo1\bywave-backups\phase2-candidate-20261127-205017.zip | 最终状态及逐文件散列见同名清单 |

每个新归档均有同名 JSON（结构化清单）文件，记录每项路径、字节数、SHA-256（安全散列校验值）及归档整体校验值。清单 verified（校验完成标志）为 true（已完成）后才算备份完成。候选归档配合源码基线29c4f74恢复本轮有效变更；没有把数据库或密钥打入源码交付包。

## 三、实际清理与保留

- 已备份并删除7个修复前失败测试留下的临时地理数据夹；删除前再次比对文件内容和修改时间，未处理当前活跃测试目录。
- 因文件系统拒绝而保留的目录：0个。
- 已删除4个本轮截图传输中间文件；先确认解码内容与正式截图一致，且正式截图已进入已验证源码备份。
- 最终测试快照由隔离运行器按所属标记清理；最终状态记录另附于项目外收尾记录。
- 原备份、历史验证日志、编译服务所需资源、依赖、数据、环境配置及历史资料全部保留。

具体删除目录：C:\Users\ai\AppData\Local\Temp\bywave-fetch-packdir-amvqdc; C:\Users\ai\AppData\Local\Temp\bywave-fetch-release-jyqfTE; C:\Users\ai\AppData\Local\Temp\bywave-geopack-fixture-3ZX303; C:\Users\ai\AppData\Local\Temp\bywave-geopack-fixture-ffOS4W; C:\Users\ai\AppData\Local\Temp\bywave-geopack-fixture-sdbeh4; C:\Users\ai\AppData\Local\Temp\bywave-geopack-fixture-uAp2w9; C:\Users\ai\AppData\Local\Temp\bywave-geopack-fixture-yys7hA。

## 四、项目目录与分支

本项目工作树只有1个。dev（开发分支）用于定制；main（基线分支）与本地 origin/main（远端主分支引用）均为29c4f74，不是第二个定制开发分支。本轮没有抓取最新上游，不能把本地引用一致描述成已核对最新上游。

D:\demo1\fullcalendar-sugar-calendar 是独立的 FullCalendar（网页日历组件）历史对照样稿，拥有自己的版本库和提交d0865d3，说明明确只用于比较手机体验、使用演示数据且不连后端。它不属于本项目第二工作树，保留为历史资料；其他相邻项目保持原状。

## 五、仍须完成

实体手机15项操作与截图尚未取得，见[手机清单](PHONE-ACCEPTANCE.md)。在真实手机通过后再次核对工作区和测试候选，补齐设备证据并更新备份，安全提交、执行真实提交范围检查、推送并核对远端，然后才创建正式里程碑标签。当前不宣称正式交付完成。
