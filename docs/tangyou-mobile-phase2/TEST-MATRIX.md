# 第二阶段最终测试矩阵

记录时间：2026-11-27T20:49:03.391171+08:00（上海时区）。候选静态资源版本：4f7fb6b886c61d02；开发分支为 dev（开发分支），源码比较基线为29c4f74。

**自动化发布门禁已通过；实体手机仍未验收，因此当前为候选版本，未正式提交、推送或创建里程碑标签。**

## 一、最终命令与结果

| 检查 | 实际命令入口 | 退出状态 | 最终结果 |
|---|---|---:|---|
| 构建 | npm run build（构建命令） | 0 | 静态资源与服务端编译完成，资源版本4f7fb6b886c61d02 |
| 源码类型 | npm run typecheck:src（源码类型检查） | 0 | 通过 |
| 全部测试类型 | npm run typecheck:test（测试类型检查） | 0 | 通过，历史排除的6文件已重新纳入 |
| 类型欠账约束 | npm run typecheck:test:backlog（零欠账门禁） | 0 | 通过，欠账清单为0，跨平台执行 |
| 全量单元 | npm test（单元测试，最终总门禁内执行） | 0 | 116文件，1839通过，0失败，0跳过 |
| 全量集成 | npm run test:int（集成测试，最终总门禁内执行） | 0 | 108文件；105执行通过、3原有性能文件未启用；1017通过，0失败，6跳过 |
| 八种语言 | npm run i18n:check（语言完整性检查） | 0 | 8种语言均2774/2774，完整性100% |
| 生产依赖审计 | npm run audit:prod -- --json（生产依赖安全审计） | 0 | 0项已知漏洞，生产依赖316项 |
| 原生综合门禁 | npm run check（项目原有综合检查） | 0 | 提交追踪、三层类型、全量单元、全量集成及语言检查通过 |


原生综合门禁实际开始于2026-11-27T20:36:09.751201+08:00，结束于2026-11-27T20:47:21.575669+08:00。构建和生产依赖审计不属于原生综合命令内部，已另外实际执行。生产审计检查的是依赖库已知漏洞，不能代替本轮权限和缓存代码审查。

命令由本机已安装的 Node.js（服务端运行时）执行 npm（包管理工具）脚本：可执行程序为 C:\Program Files\nodejs\node.exe，入口为 C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js。完整命令、起止时间、原始日志路径、退出状态、日志校验值以及逐文件测试计数见[结构化完整结果](TEST-RESULTS.json)。

最终单元报告：D:\demo1\bywave-mobile-staging\phase2-gates\snapshots\vitest-unit-d0d7f461-a14a-4622-b21e-008236e094b5.json。
最终集成报告：D:\demo1\bywave-mobile-staging\phase2-gates\snapshots\vitest-integration-02a885c8-2272-4eb7-86fe-42889010ef60.json。
最终总门禁日志：D:\demo1\bywave-mobile-staging\phase2-gates\native-check.log。

## 二、原有未启用性能用例

这些用例在本轮前就由 BWC_BENCH（性能测试选择开关）控制；本轮未新增跳过、删除断言或把失败改为跳过。6项没有执行，不能计作通过。

| 文件 | 原始用例名称 | 状态说明 |
|---|---|---|
| test/integration/bundle_bench.int.test.ts | calendar bundle bench debug: dump browser log + resources for landing and calendar | 原有选择启用的性能用例 |
| test/integration/bundle_bench.int.test.ts | calendar bundle bench interactions: views, event click, drag, loader failure state | 原有选择启用的性能用例 |
| test/integration/bundle_bench.int.test.ts | calendar bundle bench measures pages before/after the calendar bundle split | 原有选择启用的性能用例 |
| test/integration/load_speed_bench.int.test.ts | load speed bench reports baselines | 原有选择启用的性能用例 |
| test/integration/sync_bench.int.test.ts | sync bench — CalDAV reports CalDAV baselines | 原有选择启用的性能用例 |
| test/integration/sync_bench.int.test.ts | sync bench — API 同步序列 reports API sync baselines | 原有选择启用的性能用例 |

## 三、候选一致性与证据完整性

单元与集成测试分别通过隔离运行器从真实项目复制源码快照，均在同一台指定电脑执行。二者除文档外的文件散列完全一致，最终再次逐文件与实际项目比对通过。后续变动仅为验收文档和截图。

- 单元非文档核对文件：1183。
- 集成非文档核对文件：1183。
- 一致的 SHA-256（安全散列校验值）：8b05e9cc7452e6656f93e297a457ba8531ddb979b6ab74a15f83b3d48bed182c。
- 当前依赖锁定文件没有修改。
- 完整原始日志、结构化报告和快照清单保留于项目外验收目录，未把临时测试输出提交到源码路径。

原生提交信息检查的范围为 origin/main..HEAD（远端主分支至当前提交），当前范围内有0个提交。退出0不代表已检查尚未提交的修改信息；真实提交后必须对实际提交范围再次执行该检查。

## 四、根因修复与专项

| 范围 | 已实施处理 | 复测证据 |
|---|---|---|
| 5个原失败单元文件 | 标准文件网址转换、清单比较路径规范化、地理数据库句柄释放和异常清理 | 路径与生命周期专项5文件51通过；最终全量再次通过 |
| 6个原失败集成文件 | 真实语言上下文、保留中文断言、关闭地理库句柄、直接启动真实子进程 | 联同账户绑定，7文件74通过；最终全量再次通过 |
| 类型欠账 | 跨平台门禁；修复6文件30项历史错误；排除清单清零 | 类型检查退出0，门禁正反向回归10项 |
| 账户与离线队列 | 每账户专库、发送与迟到响应校验、原子镜像和队列保存 | 离线4文件68通过，服务器账户绑定11项 |
| 安全与浮层组合 | 缓存隐私、会话守卫、首页恢复、共享顶层焦点 | 最终4文件76通过：14、24、15、23项 |
| 隔离运行器 | 拒绝改根目录及伪成功参数，验证目录所有权并解除依赖联接后清理 | 冒烟25项；危险参数负向执行退出1；完整最终门禁实际使用 |

上述专项已经包含在最终全量结果中的用例不再重复累计为额外通过数。初次完整候选的1824项单元通过属于较早记录；最终浮层增加回归后以本文件的1839项为准。

## 五、人工与设备验收状态

两轮代码审查已完成，问题、严重度、修复与复测分别见[第一轮报告](REVIEW-1.md)和[第二轮报告](REVIEW-2.md)。实际本地浏览器的增改删、焦点、尺寸、字号、主题及语言结果见[浏览器验收记录](BROWSER-ACCEPTANCE.md)。

实体手机型号、手机系统、浏览器、触摸、软键盘、锁屏恢复和截图仍未取得，见[实体手机清单](PHONE-ACCEPTANCE.md)。因此不创建正式发布标签，不把本地服务访问写成线上部署成功。
