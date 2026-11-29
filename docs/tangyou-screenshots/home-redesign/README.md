# 首页改版截图索引

验收日期：2026年11月28日（上海时区）。项目：`D:\demo1\by-wave-calendar`（本机项目目录），页面 `/app/home`（首页），资源版本 `bb200992f5648031`（最终构建标识）。

## 覆盖与结果

- 必选矩阵：手机 24 组、电脑 12 组，共 36 组；每组保留页首、滚动到底部两张原始截图，共 72 张。
- 补充矩阵：375 像素宽的 100%、130%、140%，以及 360 像素宽的 115%、124%，均为浅色；5 组、10 张。
- 合计 41 组、82 张。所有图片均来自用户本机 Chrome（谷歌浏览器）的真实页面，没有重新绘制、裁切或改写截图内容。
- 必选与补充矩阵的页面横向溢出检查均为 0 项问题；可见可点击元素的宽高均至少 44 像素。130%、140% 的日期条内部滚动属于预期行为，页面本身不横向滚动。
- 对所有页首、页尾图片逐张检查了布局切换、文字换行、日期状态和内容可达性。手机滚动到底部时，完整日历入口与悬浮加号上边缘保留约 16 像素间隔（全部实测记录的最小值为 15.52 像素，来自布局取整），最后一项不被底栏或加号挡住。
- 800 像素宽、100% 字号的部分页面在一个视口内显示完整，页首与页尾图片相同是实际页面高度所致。

## 数据来源与恢复

图片中的安排来自真实 `/api/events`（事件读取接口），没有前端占位安排。本次通过完整日历创建了一条明确标注“验收后清理”的临时安排，用于下一项、跳转和长标题检查；截图完成后已通过完整日历删除。原有验收日程仍在，清理后首页显示本周 1 项、今天 1 项、明天 0 项，下一项显示“近期没有安排”。

阅读字号已恢复为原来的 100%，外观已恢复为“跟随系统”，翠绿主题与舒适间距保持原设置；临时视口设置已重置。

## 证据文件与检查方法

- [LAYOUT-MEASUREMENTS.json（必选矩阵几何记录）](LAYOUT-MEASUREMENTS.json)：72 个截图位置对应的视口、文档宽度、日期按钮尺寸、底栏、悬浮按钮、最后一项、完整日历链接及资源版本。
- [SUPPLEMENT-MEASUREMENTS.json（补充矩阵几何记录）](SUPPLEMENT-MEASUREMENTS.json)：10 个补充截图位置以及独立的问题清单。
- [IMAGE-MANIFEST.json（图片清单）](IMAGE-MANIFEST.json)：82 张图片的实际宽高、字节数和 SHA-256（文件校验值）。
- [主验收报告](../../tangyou-home-redesign/ACCEPTANCE.md)：命令、功能对照、已知边界及测试断言调整。

页面横向溢出判定使用文档和主体的实际滚动宽度与可视宽度比较，允许 1 像素舍入误差。小于 125% 的手机日期条同时检查其滚动宽度不超过内部可视宽度；125% 及以上允许仅在日期条内部滚动。触控尺寸检查只计当前可见的交互元素，不将隐藏的另一端布局算入。底部检查同时核对最后一项与其后的“完整日历”入口。

360 像素视口在本机原生纵向滚动条占宽后，文档可视宽度为 345 像素。100%、115%、124% 下日期条为 311 像素，七个日期按钮各约 44.42–44.44 像素，均不提前横向滚动。

文件名按已经设置并实测的页面视口宽度命名，原始图片的实际像素宽高单独写在图片清单中；例如 1024 × 1000 像素视口的一张原图为 1009 × 985 像素。没有将原图缩放成文件名中的宽度，也没有把图片像素尺寸冒充页面视口尺寸。

浏览器截图返回的实际图片格式为 JPEG（图片编码格式），文件使用 `.jpg`（图片扩展名）保存原始字节；并非重新压缩生成。右侧粉色圆形翻译悬浮图标来自用户浏览器扩展，不属于项目页面，截图中原样保留。

## 必选矩阵

| 设备布局 | 视口宽度 | 阅读字号 | 外观 | 页首截图 | 页尾截图 | 检查 |
| --- | ---: | ---: | --- | --- | --- | --- |
| 手机 | 360 | 140% | 深色 | [页首](mobile-360-140-dark-top.jpg) | [页尾](mobile-360-140-dark-bottom.jpg) | 通过 |
| 手机 | 390 | 140% | 深色 | [页首](mobile-390-140-dark-top.jpg) | [页尾](mobile-390-140-dark-bottom.jpg) | 通过 |
| 手机 | 430 | 140% | 深色 | [页首](mobile-430-140-dark-top.jpg) | [页尾](mobile-430-140-dark-bottom.jpg) | 通过 |
| 手机 | 800 | 140% | 深色 | [页首](mobile-800-140-dark-top.jpg) | [页尾](mobile-800-140-dark-bottom.jpg) | 通过 |
| 手机 | 360 | 130% | 深色 | [页首](mobile-360-130-dark-top.jpg) | [页尾](mobile-360-130-dark-bottom.jpg) | 通过 |
| 手机 | 390 | 130% | 深色 | [页首](mobile-390-130-dark-top.jpg) | [页尾](mobile-390-130-dark-bottom.jpg) | 通过 |
| 手机 | 430 | 130% | 深色 | [页首](mobile-430-130-dark-top.jpg) | [页尾](mobile-430-130-dark-bottom.jpg) | 通过 |
| 手机 | 800 | 130% | 深色 | [页首](mobile-800-130-dark-top.jpg) | [页尾](mobile-800-130-dark-bottom.jpg) | 通过 |
| 电脑 | 1024 | 130% | 深色 | [页首](desktop-1024-130-dark-top.jpg) | [页尾](desktop-1024-130-dark-bottom.jpg) | 通过 |
| 电脑 | 1280 | 130% | 深色 | [页首](desktop-1280-130-dark-top.jpg) | [页尾](desktop-1280-130-dark-bottom.jpg) | 通过 |
| 电脑 | 1440 | 130% | 深色 | [页首](desktop-1440-130-dark-top.jpg) | [页尾](desktop-1440-130-dark-bottom.jpg) | 通过 |
| 电脑 | 1024 | 100% | 深色 | [页首](desktop-1024-100-dark-top.jpg) | [页尾](desktop-1024-100-dark-bottom.jpg) | 通过 |
| 电脑 | 1280 | 100% | 深色 | [页首](desktop-1280-100-dark-top.jpg) | [页尾](desktop-1280-100-dark-bottom.jpg) | 通过 |
| 电脑 | 1440 | 100% | 深色 | [页首](desktop-1440-100-dark-top.jpg) | [页尾](desktop-1440-100-dark-bottom.jpg) | 通过 |
| 手机 | 360 | 100% | 深色 | [页首](mobile-360-100-dark-top.jpg) | [页尾](mobile-360-100-dark-bottom.jpg) | 通过 |
| 手机 | 390 | 100% | 深色 | [页首](mobile-390-100-dark-top.jpg) | [页尾](mobile-390-100-dark-bottom.jpg) | 通过 |
| 手机 | 430 | 100% | 深色 | [页首](mobile-430-100-dark-top.jpg) | [页尾](mobile-430-100-dark-bottom.jpg) | 通过 |
| 手机 | 800 | 100% | 深色 | [页首](mobile-800-100-dark-top.jpg) | [页尾](mobile-800-100-dark-bottom.jpg) | 通过 |
| 手机 | 800 | 100% | 浅色 | [页首](mobile-800-100-light-top.jpg) | [页尾](mobile-800-100-light-bottom.jpg) | 通过 |
| 手机 | 360 | 100% | 浅色 | [页首](mobile-360-100-light-top.jpg) | [页尾](mobile-360-100-light-bottom.jpg) | 通过 |
| 手机 | 390 | 100% | 浅色 | [页首](mobile-390-100-light-top.jpg) | [页尾](mobile-390-100-light-bottom.jpg) | 通过 |
| 手机 | 430 | 100% | 浅色 | [页首](mobile-430-100-light-top.jpg) | [页尾](mobile-430-100-light-bottom.jpg) | 通过 |
| 电脑 | 1024 | 100% | 浅色 | [页首](desktop-1024-100-light-top.jpg) | [页尾](desktop-1024-100-light-bottom.jpg) | 通过 |
| 电脑 | 1280 | 100% | 浅色 | [页首](desktop-1280-100-light-top.jpg) | [页尾](desktop-1280-100-light-bottom.jpg) | 通过 |
| 电脑 | 1440 | 100% | 浅色 | [页首](desktop-1440-100-light-top.jpg) | [页尾](desktop-1440-100-light-bottom.jpg) | 通过 |
| 电脑 | 1440 | 130% | 浅色 | [页首](desktop-1440-130-light-top.jpg) | [页尾](desktop-1440-130-light-bottom.jpg) | 通过 |
| 电脑 | 1280 | 130% | 浅色 | [页首](desktop-1280-130-light-top.jpg) | [页尾](desktop-1280-130-light-bottom.jpg) | 通过 |
| 电脑 | 1024 | 130% | 浅色 | [页首](desktop-1024-130-light-top.jpg) | [页尾](desktop-1024-130-light-bottom.jpg) | 通过 |
| 手机 | 360 | 130% | 浅色 | [页首](mobile-360-130-light-top.jpg) | [页尾](mobile-360-130-light-bottom.jpg) | 通过 |
| 手机 | 390 | 130% | 浅色 | [页首](mobile-390-130-light-top.jpg) | [页尾](mobile-390-130-light-bottom.jpg) | 通过 |
| 手机 | 430 | 130% | 浅色 | [页首](mobile-430-130-light-top.jpg) | [页尾](mobile-430-130-light-bottom.jpg) | 通过 |
| 手机 | 800 | 130% | 浅色 | [页首](mobile-800-130-light-top.jpg) | [页尾](mobile-800-130-light-bottom.jpg) | 通过 |
| 手机 | 360 | 140% | 浅色 | [页首](mobile-360-140-light-top.jpg) | [页尾](mobile-360-140-light-bottom.jpg) | 通过 |
| 手机 | 390 | 140% | 浅色 | [页首](mobile-390-140-light-top.jpg) | [页尾](mobile-390-140-light-bottom.jpg) | 通过 |
| 手机 | 430 | 140% | 浅色 | [页首](mobile-430-140-light-top.jpg) | [页尾](mobile-430-140-light-bottom.jpg) | 通过 |
| 手机 | 800 | 140% | 浅色 | [页首](mobile-800-140-light-top.jpg) | [页尾](mobile-800-140-light-bottom.jpg) | 通过 |

## 补充矩阵

| 设备布局 | 视口宽度 | 阅读字号 | 外观 | 页首截图 | 页尾截图 | 检查 |
| --- | ---: | ---: | --- | --- | --- | --- |
| 手机 | 375 | 140% | 浅色 | [页首](extra-mobile-375-140-light-top.jpg) | [页尾](extra-mobile-375-140-light-bottom.jpg) | 通过 |
| 手机 | 375 | 130% | 浅色 | [页首](extra-mobile-375-130-light-top.jpg) | [页尾](extra-mobile-375-130-light-bottom.jpg) | 通过 |
| 手机 | 375 | 100% | 浅色 | [页首](extra-mobile-375-100-light-top.jpg) | [页尾](extra-mobile-375-100-light-bottom.jpg) | 通过 |
| 手机 | 360 | 115% | 浅色 | [页首](extra-mobile-360-115-light-top.jpg) | [页尾](extra-mobile-360-115-light-bottom.jpg) | 通过 |
| 手机 | 360 | 124% | 浅色 | [页首](extra-mobile-360-124-light-top.jpg) | [页尾](extra-mobile-360-124-light-bottom.jpg) | 通过 |

## 验收边界

本次为真实桌面浏览器中的尺寸与字号模拟，不等同于实体手机的安全区、系统锁屏、触摸输入和真实输入法全流程验收。相关恢复、组合输入、保存失败、权限及超时保护均有自动化回归；物理设备行为没有被计为已经实测。

设计演示的本机文件链接被当前浏览器访问策略阻止，未改用其他入口绕过；已完整阅读演示源码，并以其布局、中文文案和交互规则实施。本索引中的截图均为实际首页，不能用来宣称已经在浏览器中交互打开设计演示。
