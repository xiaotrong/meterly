# 雨晴 Token RN 重写 · 需求/设计评审记录（阶段 0）

> 评审对象：`PRD.md`、`DESIGN.md` + `design/`（16 张实渲 PNG + HTML 源 + 图标）、`TECH_DESIGN.md`。
> 评审日期：2026-12-24。评审方式：按清单逐项对照原仓库源码（HEAD `4707efd`）、npm/Expo 实测版本、Chrome 159 无头实渲截图目检。
> 结论先行：**无阻断项，可以进入阶段 1（骨架+TDD 解析层）。** 3 项需维护者决定（§6），均为产品默认取舍，不阻塞开工。

## 1. 逐项评审清单

### 1.1 需求完整对照（PRD §2 vs 源码）

| 检查项 | 结论 | 证据 |
|---|---|---|
| 服务数：6（DeepSeek/OCGO/CCGO/Codex/Claude/Ollama） | ✅ 已纠正 handoff 的 5 服务口径 | `ServiceType.kt` 枚举逐个核对；Claude 凭据形态与「不做一键激活」单列 |
| 页面/路由全覆盖 | ✅ 13 条路由 + Expanded 双窗格已登记，v1 取舍已标 P 级 | `RainyTokenNavHost.kt` |
| 窗口口径（OCGO/CCGO/Codex/Claude/Ollama/DeepSeek） | ✅ 每窗的字段、钳制、重置解析、分组规则落实到行 | 各 Repository `parse*` 函数 |
| 图表口径（11 粒度、10min/时/日桶、UTC+8、补零、自动降级、cost 覆盖语义） | ✅ | `ChartBucket.kt` + `UsageChartViewModel` |
| 热力图口径（日/周/累、最近365+自然年、分位、周柱高、统计、拖动仲裁、个人资料卡） | ✅ 个人资料卡明确降 P2 | `HeatmapViewModel`、`docs/archive/heatmap-plan.md` |
| 明细/总统计（分页 20/5、筛选、Go 快照分页、时区） | ✅ | `UsageDataViewModel`、`UsageDao.getGoRecordPageSnapshot` |
| 同步三模式与失败语义、checkpoint、单飞、WorkManager | ✅ | `Sync*UseCase`、`UsageSyncCoordinator`、`UsageSyncWorker` |
| 凭据快照-暂存-提交、指纹双轨、回滚、scope 隔离 | ✅ 已作为 §TECH 5.4 等价移植规格 | `CredentialRepository`、`RefreshWriteSession` |
| 一键激活（三服务）与模型目录、Claude 明确不做 | ✅ | `triggerUsage` ×3、`ClaudeRepository` 注释、commit `6bb3daf` |
| 小技巧 13 条、调试日志 200 条、多语言三套 533 条、显隐、拖动排序持久化 | ✅ 逐项登记 P 级 | `AppTips`、`DebugLog`、三套 `strings*.xml` 实测计数 |
| 未移植的 dead path（ManualMode 手动余额、通用 WebView 抓 Cookie） | ✅ 已在 Non-goals 写明原因 | `ServiceDetailViewModel.saveManualBalance`、`CredentialEditScreen` 注释 |

### 1.2 安全评审

| 项 | 结论 |
|---|---|
| 凭据只进 SecureStore，超限拆条+分组指针 | ✅ 方案成立；待阶段 1 用 Ollama 长 Cookie 真值（用户自备测试凭据）验证切片路径 |
| 日志脱敏 | ✅ 已识别原项目「响应体进日志 200~500 字」为泄漏面并收紧为默认不记头/体；OCGO request-logs 的禁 logging/禁缓存做法保留 |
| OAuth PKCE（S256+state+双路径+10 分钟会话） | ✅；**残留风险**：app scheme redirect 是否被 OpenAI 放行未知 → 阶段 1 首日联调门（TECH §6.3），不阻塞阶段 0 结论 |
| 备份/导出 | ✅ `allowBackup=false` 等价物、iCloud 不备份、一键激活复制范围受限已写进 PRD §6.3 硬门禁 |
| 仓库卫生 | ✅ 本阶段产物已扫：无真实密钥（仅掩码样例 `oc_sk_••••…3f2a` 与文档中的字段名）；`.gitignore` 已覆盖 `.env/*.jks/*.p12` 等 |

### 1.3 无障碍、多语言、双端适配

| 项 | 结论 |
|---|---|
| 对比度 | ⚠️ 手算达标（见 design/README），未做仪器测量——阶段 2 用 Accessibility Scanner/Instruments 复核后才算闭环；不阻断阶段 0 |
| 动态字体 200% | ⚠️ 设计规范已定（卡片自然高、主数字回落档位），mockup 未含大字体版——阶段 2 首轮走查必补一张 200% 截图 |
| 热区 | ✅ 已承认原热力格 ~10dp 不达标，RN 采用吸附热区不改变可视密度 |
| 读屏语义 | ✅ 热力格 label、图表汇总 label、开关 selected 已写入规范，待实现验证 |
| 三语迁移 | ✅ en 多 2 条 key 的差集已登记为迁移销账项；日期/大数格式规则已移植规格化 |
| 双端差异 | ✅ iOS 大标题+系统模糊/触感、Android ripple+返回预测手势的差异点已在 DESIGN §3.6/§4 分工；mockup 为 iOS 画幅（390×844），Android 形态由同一 token 系统派生，阶段 2 需补 Android 截图对照 |

### 1.4 性能与可测试性

| 项 | 结论 |
|---|---|
| 性能硬指标（冷启/帧率/骨架/转场/拖动） | ✅ PRD §6.2 给出可测数值与测法，非口号 |
| 纯逻辑 TDD 种子 | ✅ 原 19 个测试文件断言清单已对齐（解析/聚合/指纹/同步窗口），阶段 1 先落 |
| 存储集成测试替身 | ⚠️ expo-sqlite 在 node 测试中的替身策略未定死（内存实现 vs 原生模块 mock）——阶段 1 首周决定，不阻断 |
| 图表性能 | ✅ ≥5 万行 SQL 下推聚合的触发条件已写死（TECH §7） |

### 1.5 技术选型复核

| 项 | 结论 |
|---|---|
| Expo SDK 58.1.5（latest）而非 59-next | ✅ 实测矩阵（bundledNativeModules.json 逐项抄录）；59 升级触发条件写死 |
| 「不存在」的版本纠错 | ✅ Skia 无 3.x（2.14.0）；victory-native 拼写与 peer 冲突（≥2.15.5）均实测，支撑「Skia 自绘」结论 |
| Tamagui 3.3.3 | ⚠️ 仅 peer 复核通过，**兼容性未经编译实测**（阶段 0 不写 App 代码，无法实测）→ 已设计 2 天 spike + Paper fallback + token 隔离层，风险可控、不阻断开工 |
| 导航/状态/存储选型 | ✅ expo-router + TanStack Query + Zustand + expo-sqlite 均为 SDK58 兼容线内常识选型，无冷门依赖 |

## 2. 视觉质量评审（对 16 张实渲图逐张目检）

结论：**通过（有保留）**。晨雾瓷白方向成立，亮/暗两套同系，数字锚点清晰，无紫渐变/emoji 图标/廉价阴影。

首轮实渲发现并已修复（证据在 design/README §实渲走查结论）：
1. 按钮内图标 SVG 无尺寸约束溢出 → 已修复；
2. 设置图标形似太阳 → 改滑杆语义图标；
3. 热力图列溢出卡片 → 列数收至可视宽；
4. CommandCode 金额重复 `$` → 已去除。

保留意见（如实登记，不粉饰）：
- D-01：仪表盘第 4 张卡与设置页底部在 844 高度内被页签遮挡。属纵向列表可滚动的自然表现，信息层级无损失；阶段 1 若改底部导航高度需复核。
- D-02：服务 logo 以字母方块代位（D/OC/CC/Cx…）。意在不搬运不可考来源的位图；阶段 1 接入原仓库 MIT PNG 资产时需逐个核对授权与裁切。
- D-03：原源码三处口径不一致，RN 的取舍已在 PRD/TECH 标注：① 总览页「输入」含 cacheRead 而图表 Token 图分开显示；② 热力图 VM 的 useUtc8 参数在加载路径未透传（实际恒 UTC）；③ 堆叠图绘制序与图例序相反。RN 保持行为等价并在 UI 注明口径（热力图注记已在 mockup）。

## 3. 发现的问题清单与处置

| # | 级别 | 问题 | 处置 |
|---|---|---|---|
| R1 | 高（已知风险） | Tamagui 在 Expo58/RN0.88 未经编译实测 | 阶段 1 spike（2 天上限）+ Paper fallback 与 token 隔离，见 TECH §2.3 |
| R2 | 高（已知风险） | Codex OAuth app-scheme redirect 是否被放行未知 | 阶段 1 首日真账号联调 A/B 双路径，UI 双路径常驻，见 TECH §6.3 |
| R3 | 中 | 原调试日志含响应体片段（凭据邻近泄漏面） | RN 收紧脱敏作为发布门禁（PRD §6.3.2），不照抄原行为 |
| R4 | 中 | SecureStore 大 Cookie 单条超限 | 分片+分组指针方案已定（TECH §5.1），阶段 1 用长样例验 |
| R5 | 中 | 对比度/大字体未经仪器与 200% 版式验证 | 阶段 2 走查必补（§1.3），已登记为非阻断待办 |
| R6 | 低 | 设计稿为 iOS 画幅，Android 原生形态未出图 | 同一 token 派生 + 阶段 2 补 Android 截图对照 |
| R7 | 低 | en 资源比 Hans/Hant 多 2 条 key | 迁移时逐条销账（TECH §8.1） |

无「假通过」项：R5/R6 的未闭环点都明确留给了阶段 2 的可执行清单，而不是在阶段 0 宣称完成。

## 4. 文档一致性交叉检查

- PRD 功能编号（P0-1…P0-16）↔ TECH 架构模块 ↔ DESIGN 屏幕一一对应；
- 版本矩阵只出现实测值（58.1.5/59.0.7-next、RN 0.88.2/0.89.1、Reanimated 4.7.1/4.8.1、Skia 2.14.0），handoff 的错误值（Skia 3.14.0）已在 TECH §2.2 点名纠正；
- 环境事实（Xcode 27.2、JBR Java 21、专用模拟器/AVD、仅有开发证书、无真机、EAS 未登录）均来自本机实测命令输出，未引用未核实描述；qkit-2 模拟器的禁用约束已写入阶段计划。

## 5. 结论

**可以进入实现阶段（阶段 1）。** 开工第一周的顺序建议写进阶段 1 入口：① Expo58 骨架双端跑通 + Tamagui spike；② Codex OAuth 双路径联调；③ 纯逻辑 TDD（解析/聚合/格式化/指纹）先于页面；④ SecureStore 长凭据切片验证。R1/R2 任一恶化时按已写好的 fallback 执行，不重新开会定方向。

## 6. 需要维护者决定的事（共 3 项，均为默认取舍，不决定也能开工）

| # | 事项 | 我的默认（已写入文档） | 备选 |
|---|---|---|---|
| D1 | 正式发布版本号与包标识 | 阶段 0 不改版本语义；RN 新包从 `1.0.0` 起算与否由维护者定（原 `taste.md`：版本号归所有者控制） | 沿用原 1.6.6 之后递增 |
| D2 | 桌面小组件是否提前到 v1 小版 | v1 不做，v2 按 TECH §9.5 契约做 | 若维护者想先交付小组件吸引眼球，需接受工期外加原生模块+其双端测试成本 |
| D3 | 后台自动同步默认开/关 | 默认关（尤其 iOS 的 BGTask 不可控） | 默认开，与原项目保持一致 |

（另：内置银行级问题如「是否需要生物解锁开关」不在本阶段 0 拍板，阶段 1 骨架后以真机体验再定，见 TECH §5.1。）
