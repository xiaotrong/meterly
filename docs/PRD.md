# 雨晴 Token（RainyToken）RN 重写 · PRD 需求分析与产品定义

> 阶段 0 产出（2026-12-24）。原项目：<https://github.com/CATMIAOZHI/Rainytoken>（MIT，Kotlin + Jetpack Compose，仅 Android）。
> 本文档以原仓库 **HEAD `4707efd`（v1.6.6）源码实测审计**为准（只读阅读原仓库源码，未改动）。
> 目标：用 React Native（Expo）重写为 iOS + Android 双端，保留功能、重做 UI，「美观、丝滑、安全」，端到端交付用法见 `TECH_DESIGN.md` §9。
> 关联：`DESIGN.md`（PD 设计）、`TECH_DESIGN.md`（技术方案）、`DESIGN_REVIEW.md`（评审记录）。

---

## 0. 审计方法与范围说明

- 通读原仓库 `app/src/main/java/com/rainy/token/**` 全部 Kotlin（约 20,562 行）、`AndroidManifest.xml`、三套语言资源（`values/` 英文默认 499+36 条、`values-b+zh+Hans/` 简中 497+36、`values-b+zh+Hant/` 繁中 497+36）、`docs/archive/` 两份计划、README、`taste.md`、构建配置（AGP 9.0 / Kotlin 2.3.10 / minSdk 31 / targetSdk 35 / versionName 1.6.6）。
- 结论口径：**以源码为准**。README 与源码不一致处在下文标注（如热力图「最近 365 天」曾被自然年取代、现源码两者并存，见 §2.5）。
- 原作者与许可：MIT License © 2026 Rainy。新项目须保留 MIT 全文与原作者署名（见 `TECH_DESIGN.md` §10）。

---

## 1. 产品定位与用户

| 项 | 定义 |
|---|---|
| 产品 | 雨晴 Token（RainyToken）— AI 余额与用量配额一站式查询 |
| 一句话 | DeepSeek 余额、OpenCode Go / CommandCode Go 配额窗口、Codex / Claude 订阅限额、Ollama Cloud 用量与逐笔请求明细，集中在一个原生 App 里 |
| 目标用户 | 同时使用多个 AI 编程服务、关心「5 小时窗口还剩多少 / 本周还剩多少 / 本月花了多少」的开发者 |
| 核心价值 | 不打开各家网页、不用记重置时间；离线也能看上次缓存；凭据只存本机 |
| 平台 | v1：iOS + Android（Expo RN）；桌面小组件 v2（见 §4.3） |
| 语言 | 简体中文、繁体中文、English（含跟随系统） |

非目标用户场景（明确不做）：团队多人共享、服务端同步、多设备云备份、代发推理请求做代理（仅保留原项目的「一键激活用量」短请求，见 §2.7）。

---

## 2. 原项目完整审计（源码对照）

### 2.1 服务接入总览（6 个服务，非 handoff 的 5 个）

服务枚举 `domain/service/ServiceType.kt`（顺序即仪表盘默认顺序）：

| # | 服务（storageKey） | Fet​chMethod（`ServiceConfigProvider`） | 凭据形态 | 主数据 | 一键激活 |
|---|---|---|---|---|---|
| 1 | OpenCode Go（`opencode_go`） | REST_API | `SessionCredential.apiKey`（`oc_sk_…`） | 5h/周/月窗口 % + 重置时间；逐笔 request-logs 明细 | ✅ |
| 2 | CommandCode（`commandcode_go`） | REST_API | `SessionCredential.token`=API Key（余额）+ `cookies[]`（明细） | 月度 Credits 余额、计划总量、5h/周窗口（限流时才返回） | ❌（无） |
| 3 | DeepSeek（`deepseek`） | REST_API | `ApiKeyCredential.key` | 人民币余额（total/granted/topped_up） | ❌ |
| 4 | Codex / ChatGPT（`codex`） | REST_API（OAuth） | `CodexCredential`（access/refresh/accountId/expiresAt） | primary/secondary 窗口剩余 %、Spark 独立组、plan、credits | ✅ |
| 5 | Claude Code（`claude`） | REST_API（OAuth 粘贴） | `ClaudeCredential`（access/refresh/subscriptionType/accountId/expiresAt） | five_hour、seven_day、Fable/Opus/Sonnet 模型周窗口 | ❌（源码明示不做，会真实扣额度；commit `6bb3daf` 曾移除） |
| 6 | Ollama（`ollama`） | WEBVIEW_SCRAPER | `SessionCredential.ollamaCookie`（完整 Cookie 串）+ 可选 `apiKey`（仅激活用） | Session/Weekly %、plan、模型级请求次数（HTML 抓取） | ✅（需另填 API Key） |

要点（易被 handoff 漏掉）：
- **Claude 是第 6 个服务**，且其凭据只能从 Claude Code 的 `~/.claude/.credentials.json` 粘贴 `claudeAiOauth`，App 内无 Claude OAuth 登录页。
- **CommandCode 余额与明细是两套认证**：余额走 Bearer API Key（`alpha/billing/*`），明细走 Cookie（`internal/usage`）。凭据编辑页需同时收集 API Key 与可选 Session Cookie。
- Ollama 无公开 Usage API，靠 Cookie 请求 `ollama.com/settings` HTML 正则解析（见 §3 接口清单）。

### 2.2 页面与导航（`ui/RainyTokenNavHost.kt`）

Compact（手机，单栈，220ms 滑动 + 90ms 淡入淡出，200ms 防连点返回围栏）：

| 路由 | 页面 | 内容 |
|---|---|---|
| `dashboard`（起点） | 仪表盘 | 卡片列表、随机技巧、拖动排序入口、加小组件、刷新 |
| `service/{type}` | 服务详情 | 按服务分发的主余额卡 + 窗口卡 + 错误卡 + 凭据状态 + 操作区（刷新/配置/重新登录/一键激活+模型选择） |
| `usage_detail` / `ccgo_usage_detail` | 用量图表（OCGO/CCGO 共用组件，`isCcgo` 开关） | 3 图表 + 粒度/时区/模型筛选 |
| `usage_overview` / `ccgo_usage_overview` | 总统计 | 总览卡、按模型、按天分页 |
| `usage_data` / `ccgo_usage_data` | 详细数据 | 请求明细分页、点行看详情弹窗 |
| `heatmap` | Token 活动 | 仅 OCGO scope；日/周/累计三视图、年份选择、个人资料卡 |
| `settings` | 设置 | 凭据状态列表+显隐开关、语言、后台同步开关、技巧入口、调试日志入口、关于 |
| `tips` | 使用技巧 | 13 条技巧全量列表（`AppTips`） |
| `debug_log` | 调试日志 | 内存 ring buffer 200 条 |
| `credential_edit/{type}` | 凭据编辑 | 按服务分发 6 种表单 + 帮助弹窗 + 测试并保存 + 删除 |
| `webview_login/{type}` | WebView 登录 | 通用容器（实际仅 Ollama 等旧路径；通用 Cookie 抓取已被源码标注「半成品，保留手动粘贴 fallback」） |
| `codex_oauth` | Codex OAuth | 默认 HEADLESS（复制链接→外部浏览器→粘贴回调 URL）；另有 WebView 拦截模式代码 |

Expanded（≥840dp 平板）：左 35% 仪表盘常驻、右 65% 详情窗格原子切换（`DetailPane`），嵌套局部 NavHost。RN v1 不做平板双窗格，≥600dp 双列卡片、≥700dp 图表并排保留（见 P2）。

### 2.3 仪表盘（`DashboardScreen` / `DashboardViewModel` / `ServiceBalanceCards` / `UsageStatsCard` / `CommandCodeUsageStatsCard`）

- 启动：先读本地缓存立即渲染 → 再并行刷新所有未隐藏且已配置服务；单服务失败不影响其他，错误以 `UiText`（资源 ID + 参数）映射本地化文案，`CredentialChanged`（请求期间凭据被换）不弹错误、直接丢弃旧结果。
- 卡片：服务图标 + 主数字（DeepSeek 为 ¥ 金额；OCGO/CCGO 以窗口%或剩余$为锚；Codex/Claude/Ollama 以主窗口%为锚）+ 窗口行（进度条 + 重置倒计时「X 天 Y 小时」）+ 状态 Chip（未配置/已配置/已过期/需重登/已隐藏）+「更新于 X」或错误行。
- OCGO / CCGO 卡内嵌用量统计卡：总 Token、请求数、记录数、最后同步时间、同步按钮（转圈）、OCGO 额外有「全量刷新」下拉菜单；同步中/失败/无数据文案齐全；CCGO 超 12h 未同步显示「数据可能已过期」。
- 排序：长按拖动自由排序（`detectDragGesturesAfterLongPress` + 自动滚窗），顺序持久化（SharedPreferences `dashboard_order`，逗号分隔 storageKey）；首次启动展示一次性拖动提示横幅。
- 显隐：设置页眼睛开关隐藏服务（`ServiceVisibilityStore`，仅影响展示与小组件轮播，不删凭据/缓存）；全部隐藏时显示空态卡直达设置。
- 随机技巧：每次进仪表盘随机一条短提示（13 条之一）；设置页看全部。
- 下拉全局刷新（`PullToRefreshBox`）+ 顶栏刷新按钮（刷新中禁用）；刷新完成触发用量增量同步、OCGO 成功后通知小组件。
- 宽容器 ≥600dp：卡片双列；`BoxWithConstraints` 按容器（非窗口）宽度判断。
- Android 专属：顶栏「＋」一键添加桌面小组件（二次确认 + 权限检测 + `INSTALL_SHORTCUT`）；页脚版本号。

### 2.4 服务详情与窗口口径（`ServiceDetailScreen` / 各 Repository）

统一模型 `ServiceBalance{service, amount, unit, isAvailable, monthlySpent, totalQuota, nextResetAt, extras: Map<String,String>}`——窗口明细全靠 `extras` 字符串键（如 `rolling.pct`、`fiveHour.resetInSec`、`window_0.remainingPct`）。**RN 必须改掉这种 stringly-typed 传递**（`TECH_DESIGN.md` §4 定义结构化 `QuotaWindow[]`），但数值口径保持一致：

| 服务 | 窗口 | 口径（源码） |
|---|---|---|
| OCGO | rolling(5h) / weekly / monthly | `percent`=已用%（0..100 钳制），缺失跳过；`resetsAt` 秒/毫秒/ISO 三态解析；`status=rate-limited` 时即使 % 未满也显示达限；主数字=`rollingUsage` % |
| CCGO | fiveHour / weekly / monthly | 仅当 `windowLimits.limited=="true"` 才有 5h/周（used/cap → %）；月度：`monthlyTotal(planCatalog) − monthlyCredits` = 已用，计划表 Go$10/GOAT$70/Pro$80/Max$150/Ultra$300（2026-08 新价），未知计划降级为「—」；月重置=`subscriptions.currentPeriodEnd`（ISO 按 UTC 解析） |
| Codex | primary/secondary + additional_rate_limits | `used_percent` → 剩余% = 100−used（取整钳制）；时长标签按秒推导（≥10079 分钟=weekly、≥1439 分钟=X d、≥60 分=X h）；`limit_name` 含 spark 的归 Spark 组；主窗口选择：普通组 5h > 普通组首个 > 任意首个（防 Spark 抢主位）；另有 `plan_type`、`credits.balance` |
| Claude | five_hour / seven_day / 模型周窗 | `utilization` %；模型窗 seven_day_fable/opus/sonnet + `limits[kind=weekly_scoped]` 按 display_name 去重补入；`resets_at` 三态解析 |
| Ollama | session / weekly | HTML：aria-label 或可见文本「X% used」；重置取页面第 1/2 个 `data-time`；模型次数 `data-model`+`data-requests` 以「Weekly usage」文本位置分 session/weekly 两组 |
| DeepSeek | — | `balance_infos` 优先 CNY 项，其次首个非空 `total_balance`；extras 带 granted/topped_up 拆分 |

倒计时格式化（`FormatUtils`）：`X 天 Y 小时` / `X 小时 Y 分` / `Y 分`，≤0 显示「—」（小组件版为空串）。金额：整数无小数、否则两位小数（`Locale.US`）。

### 2.5 用量图表（`UsageChartScreen`/`UsageDetailScreen`/`UsageChartViewModel`、`ChartBucket.kt`）

- 数据：仅 OCGO（scope=`opencode-logs:sha256(apiKey)`）与 CCGO（scope=`commandcode`）有逐笔记录与图表；其他服务无明细图表。
- 粒度 11 档（`ChartGranularity`）：最近5h(时)、最近12h(10分)、最近24h(时)、今天(时)、昨天(时)、最近7天(日)、最近30天(日)、本月(日)、自定义日(时)、自定义月(日)、自定义范围(日)。
- 聚合（`ChartAggregator`）：10 分钟/小时/日三桶，UTC 或 UTC+8 对齐桶边界；桶内按模型再分 `ModelBucket{cost, requests, input, cacheHit, output, pricedRequests}`；空桶补零（`fillGaps`），5h 档只保留最后 5 桶。
- 自动降级（仅首次加载、手动选粒度后关）：无数据时 5H→12H→7D→(OCGO)30D/(CCGO)本月。
- 三图：①消费图（按模型堆叠柱，cost=null 的请求不计费且触发「部分请求无价格」提示；全部无价时总价显示「—」而非 $0；USD 显示≥4 位小数防 sub-cent 归零）；②请求次数折线；③Token 堆叠柱（input/cacheHit/output 三色）。点总计数字弹「按模型/按分量」明细弹窗。
- 筛选：模型多选（空集=全部；取消到空集即回全部）；UTC+0/UTC+8 切换持久化（`ChartSettingsStore`）；自定义日/月/范围选择器（范围结束早于开始不提交）。
- Token 总量口径：图表用 `cacheHit+input+output`（不含 reasoning/cacheWrite）；热力图用 `input+cacheRead+reasoning+output`（见 §2.6）——**两处口径不同，RN 须分别实现并标注**。

### 2.6 总统计与请求明细（`UsageOverviewScreen`、`UsageDataScreen` 及各自 VM）

- 总统计：时间筛选 8 档（全部/近5h/近24h/今天/昨天/近7天/近30天/本月）+ 自定义范围；总览六项（输入含缓存、输出、推理、总量、总价、请求数/记录数）+ 按模型列表（按 totalTokens 降序）+ 按天列表（每页 5 天，页码切换）+ 缓存读/写拆分卡（read、write 5m/1h/未标注 TTL 分开存）。OCGO 总量用 `UsageRecord.totalTokens`（含 cacheRead）；CCGO 用 input+cacheRead+output。
- 明细：页大小 20；时间筛选同上 + 自定义日/月/范围；模型多选；`ORDER BY timeCreated DESC, id DESC` 确定性分页。OCGO 行显示结果状态、耗时、首 Token 时间、Token 分量、单笔成本；点行弹详情（全字段）。CCGO 行是表格式五列（时间/模型/输入含缓存/输出/成本）。OCGO 分页有「会话快照」机制：同一查询内冻结时间窗，scope 总数变化则回第 1 页（追加日志下 OFFSET 失效保护）。
- 时区：OCGO 明细提供 UTC+0/+8 切换（与图表共用偏好）；CCGO 固定 UTC+0 并显示注记。

### 2.7 一键激活用量（`triggerUsage` ×3，原 `ClaudeRepository` 已删此入口）

- 适用：Codex、OCGO、Ollama（详情页底部，模型下拉 + 刷新模型按钮）。
- 模型列表：公开接口 `models.dev/api.json`（provider key 分别 `openai`/`opencode-go`/`ollama-cloud`），无认证；结果与当前选中模型按服务持久化（SharedPreferences），联网失败回退本地缓存列表。
- 发送：OCGO/Ollama 走各自 chat completions（`hello`，max_tokens 50）；Codex 走 `chatgpt.com/backend-api/codex/responses` SSE 流（解析 `response.output_text.done`/`response.completed`）。
- 结果：结构化 `TriggerSummary{model, reply, input/output/totalTokens, responseId, parseFailed}` 弹窗展示（可复制），成功后 2 秒自动刷新余额；失败弹窗带 HTTP 状态与响应体（≤截断）。这是**真实消耗额度**的操作，UI 必须二次确认语义（见 PRD §6）。

### 2.8 Token 活动热力图（`HeatmapScreen`/`HeatmapCanvas`/`HeatmapViewModel`）

- 仅统计 OCGO scope（以当前 API Key 指纹分 scope）。
- 范围：默认「最近 365 天」（`RECENT_YEAR=-1` sentinel，含今天共 365 天）置顶，下方自然年列表（最早有数据年份～今年；今年=1月1日～今天，往年=整年）。跨天常驻时「最近」窗口锚点过期自动重算。
- 三视图：每日（GitHub 式 7 行 × ~53 周列格子）、每周（同网格，周日对齐，列高=该周排名映射 2~7 格，0 量周 1 格浅色）、累计（逐日累加）。
- 颜色：6 级粉色，**分位数法**（非零值的 P25/P50/P75/P95/Max，nearest-rank；非零<2 或全等时统一 Level 3）。三视图各自窗口独立计算阈值。
- 交互：点击格子/周浮层（「X月X日 使用了 X token」，中文亿/万读法、英文 B/M/K）；横向拖动按速度仲裁——慢拖/长按=查看模式（高亮格+底部读数条），快拖≥约150dp/s=滚动模式；切视图 150ms 淡入淡出；打开/切换自动横滚到最右；图例固定不滚。
- 统计卡（随所选范围）：累计 Token、单日峰值、当前连续天数（跳过尾部 0 天）、最长连续天数、总请求数（走 `computeTotalRequests`=ΣrequestCount）。另有「洞察卡」：总请求数、峰值小时段（`heatmap_insights_peak_hours`）。
- 个人资料卡：昵称/邮箱/头像（系统相册选图→复制到私有目录，tmp+rename 原子替换，路径不变用版本号刷新），SharedPreferences 持久化。**这是与核心功能无关的装饰功能，RN v1 列 P2/可砍（见 §5）。**

### 2.9 凭据与安全（`CredentialRepository`、`SecureStorage`、`SecureStorage` 加密、文件备份规则）

- 存储：Android Keystore AES-256-GCM 主密钥（别名 `rainy_token_master_key`，IV 12B、Tag 128b），密文 Base64(iv‖ct‖tag) 存 DataStore `secure_storage`，key=`credential_<storageKey>`，值=凭据 JSON（`Credential` sealed：ApiKey/Session/Codex/Claude 四形态，含全部字段见 `Credential.kt`）。
- 并发安全（原项目最精巧的部分，RN 必须等价实现，见 `TECH_DESIGN.md` §5.4）：
  - `mutationMutex` 串行化所有凭据变更；进程内 revision + SHA-256 认证指纹（不含 lastVerifiedAt，字段长度前缀编码防拼接碰撞）。
  - 刷新走「快照—暂存—提交」：请求期间写入只暂存（`RefreshWriteSession`），结束后指纹仍匹配才一次性提交凭据+余额；被取消时（Codex refresh_token 单次轮换！）在不可取消区只提交凭据不提交余额，防丢新 token。
  - 凭据「账户身份指纹」与「认证指纹」分离：Codex token 轮换不使缓存失效，不同账户才清余额缓存；测试保存失败可回滚旧凭据+旧缓存（`restoreIfCurrent`，仅当期间无人改动）。
  - OCGO 用量 scope=`opencode-logs:`+sha256(trimmed apiKey)，换 Key 即换 scope，旧 scope 数据保留但不混入新视图。
- 状态机（`CredentialStatus`）：`lastVerifiedAt==0` 或距今 >7 天 → WARNING（需重新校验）；刚保存未校验也是 WARNING 不是 OK；EXPIRED 仅由校验失败路径置位（UI chip）。
- 测试并保存：填凭据→真实调一次对应接口→成功才落盘并清该服务余额缓存；失败保持旧凭据不变。
- 系统面：`allowBackup=false` + backup/data-extraction 规则默认不含凭据/用量（密文换机不可解密）；网络安全配置 `cleartextTrafficPermitted=false`、仅系统 CA；权限仅 INTERNET + INSTALL_SHORTCUT。
- 脱敏现状（评审要点）：`DebugLog` 为内存 200 条，内容含部分响应体前 200~500 字（Codex 刷新错误、trigger 响应）、模型名、accountId 等——**原项目日志存在凭据邻近信息泄漏面**；RN 须收紧（`TECH_DESIGN.md` §7.3）。OCGO request-logs 客户端已刻意去掉 HttpLoggingInterceptor、禁缓存、禁重定向（cursor 不进日志）——此做法须保留。

### 2.10 本地数据与同步（Room/DataStore/WorkManager）

- Room `usage_database` v3：表 `usage_records`，复合主键 `(workspaceId, id)`，索引 `(workspaceId,timeCreated,id)`、`(workspaceId,model,timeCreated)`；字段 27 列含 cost（REAL，USD；旧整数单位 /1e8 迁移）、requestCount、userType/Id/Name、durationMs、ttftMs、outcome、statusCode、errorCode、country/city、reasoningEffort、requestedModel、cacheWriteTokensUnspecified 等（全量见 `TECH_DESIGN.md` §5.2）。v1→v2→v3 迁移 + 旧 DataStore JSON 一次性迁移（解码失败不清除旧数据）。
- 余额缓存：DataStore `balance_cache_v3`（Map<服务, CachedBalance{fetchedAt}>，非加密；断网展示 stale 并标时间）。
- 同步（`SyncUsageUseCase`/`SyncCommandCodeUsageUseCase`/`UsageSyncCoordinator`）：
  - OCGO：30 天保留窗，首次/全量拉满 30 天，增量从 checkpoint−1h 重叠拉（checkpoint=已完成快照的 server `until`，非本地最大行时间）；逐页校验记录落在请求窗内、cursor 不重复、until 不变；同 scope 单飞。
  - CCGO：服务端仅留约 24h 滚动明细。三种模式：`refreshWindow`（手动，拉满窗口补洞，上限 50 页）、`incrementalSync`（自动，整页命中已存在即停，省请求不保证补洞）、`fullSync`（上限 500 页）。满页判定用服务端原始条数 `rawCount`，解析丢弃显著（≥10 或 ≥半数）才算失败；触顶/游标卡住/整页解析失败均为显式失败而非假成功。
  - 协调器：进程级单飞锁（多 VM 实例共享 busy 状态，所有入口刷新按钮同步转圈）；`lastSyncAt` 持久化；>12h 视为过期提示；前台自动同步最小间隔 8h；无缓存时启动自动全量同步（仅 CCGO 卡/OCGO 卡路径）。
  - 后台：WorkManager 周期 8h（仅网络可用、开关可关）只跑 CCGO 增量；凭据失效/解析错不重试，网络/5xx/429 交退避重试。
- 凭据热切换：`openCodeUsageScopeChanges` 流驱动图表/统计/明细/热力图四页在 Key 变化时整体重置（防旧账户数据串扰）。

### 2.11 Codex OAuth PKCE（`CodexOAuthHelper` / `CodexOAuthViewModel` / `CodexOAuthScreen`）

- 参数：client_id `app_EMoamEEZ73f0CkXaXp7hrann`，redirect `http://localhost:1455/auth/callback`，scope `openid profile email offline_access`，附 `id_token_add_organizations=true`、`codex_cli_simplified_flow=true`、`originator=opencode`。
- PKCE：96 字节随机 verifier（base64url 无填充），S256 challenge；state 32 字节随机防 CSRF。
- 两种模式：HEADLESS（默认最终上线形态：生成授权 URL→复制/外部浏览器打开→粘贴回调 URL→校验 prefix/state/code→换 token）；WEBVIEW（内嵌 WebView 拦截 localhost 回调，代码保留但默认不走——Google/OpenAI 对 WebView UA 有拦截史）。token 交换为 form-urlencoded POST；account_id 从 id/access token JWT(payload 三级回退，不验签，只读)。
- 兜底导入：粘贴 `auth.json` 的 tokens 对象（旧路径仍保留，refresh 轮换失效提示「重新导出 auth.json」）。

### 2.12 设置、技巧、调试日志、多语言、主题（原实现要点）

- 设置页：凭据行（图标+状态 Chip+显隐眼）、语言卡（跟随系统/简中/繁中/English）、后台同步开关（默认开）、技巧卡、调试日志卡、关于卡。
- 技巧：13 条（标题+短句+详情三段文案，`tip_N_title/hint/detail`），仪表盘随机短句、设置页全量。
- 调试日志：内存环形 200 条（INFO/WARN/ERROR + tag + message），可清空，不落盘。
- 多语言：三套资源各 533 条；Android 13+ 与系统应用语言（`android.app.LocaleManager`）双向同步、私有偏好仅作旧系统兜底并一次性迁移清除；非中英系统语言回退英文；小组件文本按应用语言动态设置防混搭；资源缺失时 UI 以 `UiText` 资源 ID 映射、解析错误 detail 不透传 UI（防语言泄漏）。
- 主题：固定雨晴粉不使用系统动态色——Light：背景樱粉渐变 `#FFF0F5→#FFD1DC`、白卡、草莓粉 `#FF85A2`/`#FF6B8E`、暖黑 `#3D2C35`、暖灰 `#7A6B72`；Dark：暖深 `#1F1419` 背景、`#2A1F25` 卡、亮粉 `#FFB3C6`。字体为系统默认字族的 Material 字阶（主数字 40sp Bold 等）。
- 无障碍现状：热力图格有 contentDescription、年份选择有 semantics；其余整体依赖系统字体缩放。RN 需系统化补齐（§6）。

### 2.13 原项目测试资产（移植时须对照复刻）

单元测试 19 个文件：各 Repository 解析（Claude/Codex/CCGO 计划映射/CCGO 用量/Credential 指纹与状态/Ollama HTML/OCGO 窗口/OCGO request-logs/RefreshWriteSession）、`UsageStorageTest`（Room 往返+旧缓存迁移）、`OpenCodeRequestLogSyncTest`（窗口/checkpoint/分页冻结）、`FormatUtilsTest`、`DashboardItemVisibleTest`、`FormatCodexPrimaryLabelTest`、`HeatmapAllViews/Insights/StatsTest`、`ServiceDetailViewModelTest`。断言口径（钳制、null≠0、cursor 编码、scope 隔离、轮换不丢 token 等）是 RN TDD 的种子用例清单（见 `TECH_DESIGN.md` §8.1）。

---

## 3. 接口清单摘要（完整版见 `TECH_DESIGN.md` §6）

| 服务 | 方法/端点 | 认证 |
|---|---|---|
| DeepSeek | GET `api.deepseek.com/user/balance` | Bearer API Key |
| OCGO 窗口 | GET `opencode.ai/inference/go/v1/usage` | Bearer Key（401→无效；403→需订阅；429+Retry-After 秒/HTTP-date） |
| OCGO 明细 | GET `opencode.ai/console/api/request-logs?since&until&category=inference&limit=100&cursor` | Bearer Key；权限与配额分离（403 细分缺usage:read / 非 owner-admin；400/503 分开文案） |
| OCGO 激活 | POST `opencode.ai/zen/go/v1/chat/completions` | Bearer Key |
| CCGO 余额 | GET `api.commandcode.ai/alpha/billing/credits` + `/subscriptions` | Bearer Key |
| CCGO 明细 | GET `api.commandcode.ai/internal/usage?limit=100&cursor` | Cookie 头 + Origin/Referer `commandcode.ai` |
| Codex 用量 | GET `chatgpt.com/backend-api/wham/usage` | Bearer access + `OpenAI-Beta: codex-1` 等头指纹；60min 缓冲刷新，401 二次刷新重试一次 |
| Codex 激活 | POST `chatgpt.com/backend-api/codex/responses`（SSE） | 同上 + 可选 `ChatGPT-Account-Id` |
| Codex token | POST `auth.openai.com/oauth/token`（form） | refresh 轮换；错误文案区分「已被使用/已失效」 |
| Claude 用量 | GET `api.anthropic.com/api/oauth/usage` | Bearer + claude-cli UA + anthropic-beta 列表；5min 缓冲刷新 |
| Claude token | POST `api.anthropic.com/v1/oauth/token`（JSON） | client_id 公开常量 |
| Ollama 用量 | GET `ollama.com/settings`（HTML） | Cookie（至少 `__Secure-session`） |
| Ollama 激活 | POST `ollama.com/v1/chat/completions` | Bearer API Key（独立可选填） |
| 模型目录 | GET `models.dev/api.json` | 无认证；三 provider key |

---

## 4. v1 范围（RN 重写）

### 4.1 P0（v1 必须，缺一不验收）

| # | 功能 | 验收要点（可测） |
|---|---|---|
| P0-1 | 双端工程骨架：Expo SDK 58、深浅色主题（跟随系统+手动三态）、简中/繁中/English 三语可切换并持久化 | iOS 模拟器+Android 模拟器各冷启进入仪表盘；切换语言全站文案同步、重启保持 |
| P0-2 | 凭据安全存储：6 服务凭据仅经 SecureStore（Keychain/Keystore），分条拆分存储（§TECH 5.3），删除即清缓存；无凭据可优雅打开 App | 断网冷启不崩；删除凭据后卡片变未配置且旧余额不可见；`git` 与日志中无密钥（§6 安全门禁） |
| P0-3 | DeepSeek 余额 | 填 Key→测试并保存→卡片显示 CNY 总额（优先 CNY 项）+赠送/充值拆分详情；401 显示「凭据无效」 |
| P0-4 | OCGO 窗口 + CCGO 余额/窗口 | 三窗% + 重置倒计时正确（与手工核对服务端一致，容差 ≤1 分钟/≤0.5%）；CCGO 计划总量映射正确；403/429 文案区分 |
| P0-5 | Codex 用量 + Claude 用量 | OAuth token 自动刷新（提前缓冲）；Codex 窗口分组（普通/Spark）与主窗口选择规则正确；Claude 模型周窗去重正确 |
| P0-6 | Ollama 用量 | Cookie 填入→测试并保存→Session/Weekly % 与模型次数正确；Cookie 过期明确提示重新复制 |
| P0-7 | 凭据编辑全流程（6 表单） | 每服务：保存 / 测试并保存（失败不覆盖旧凭据）/ 删除 / 帮助弹窗 / 掩码预览；Codex 含 auth.json 粘贴导入 |
| P0-8 | Codex OAuth PKCE 登录 | 系统浏览器打开授权页→deep link 或粘贴回调 URL 双路径完成；state 不符拒绝；成功后凭据落盘可用（§6.4） |
| P0-9 | 仪表盘：缓存先行渲染、并行刷新互不阻塞、下拉刷新、长按拖动排序持久化、显隐开关、随机技巧、未配置/过期状态 | 无网时见缓存+更新时间；拖动后重启顺序不变；隐藏后重启仍隐藏 |
| P0-10 | OCGO/CCGO 用量同步与本地列表 | 首次全量、增量重叠、单飞互斥、失败显式上报（不假成功）；SQLite scope 隔离（换 Key 不串数据） |
| P0-11 | 用量图表（成本/请求/Token 三图 + 粒度/模型/时区筛选 + 自定义范围 + 空数据降级） | 固定种子数据下三桶聚合与原口径逐项相等（单测）；无价成本显示「—」非 $0 |
| P0-12 | 请求明细列表（筛选/分页/点开详情）+ 总统计页（总览/按模型/按天） | 分页确定性（同毫秒按 id 倒序）；筛选后总数与 SQL 一致；详情字段齐全不含原始响应体 |
| P0-13 | Token 活动热力图（日/周/累计、最近365+自然年、点击读数、统计卡） | 分位数分级、周柱高、累计曲线与种子数据手算一致；六月横滚到最新 |
| P0-14 | 一键激活用量（Codex/OCGO/Ollama，二次确认） | 模型列表来自 models.dev 并缓存；确认后发短请求，弹窗展示 reply/用量/可复制；失败不写坏凭据 |
| P0-15 | 设置页（凭据状态、语言、主题、显隐、关于+作者署名、调试日志入口） | 每项生效且重启保持（后台同步开关 v1 仅 iOS/Android 前台近似，见 §4.3） |
| P0-16 | 错误与空态体系：无凭据/网络失败/限流（Retry-After）/服务端5xx/解析失败/过期/空数据/范围无数据 | 每类在仪表盘与详情页各走一遍截图验收（`TECH_DESIGN.md` §8.3 清单） |

### 4.2 P1（v1 争取，阻塞可降级发布但须在评审记录标明）

- 热力图完整手势仲裁（长按/慢拖查看 vs 快拖滚动）与动画；若工期紧先交付点按+横滚，P1 内补拖动仲裁。
- 图表触摸十字线/长按读数（原 Compose 图表有 tooltip）；骨架屏全覆盖与转场编排最终版。
- 调试日志页（脱敏后 200 条环形，与原行为对齐；含导出/清空）。
- 平板/折叠屏适配：≥600dp 双列、≥840dp 考虑双窗格（iPad/Android 平板）。
- 深色模式下全部图表/热力图配色复核与对比度终检。
- 应用图标、启动页、双端包标识与签名链路（本地构建）走通并留档（`TECH_DESIGN.md` §9）。

### 4.3 明确不做（Non-goals）

| 不做项 | 原因 / 去向 |
|---|---|
| **桌面小组件（v1 砍）** | RN 无原生小组件支持：Android 需 AppWidget+RemoteViews、iOS 需 WidgetKit+App Group+Timeline，凭据短期 token 还需共享存储设计。v2 方案专门设计（`TECH_DESIGN.md` §9.5）：Android 原生模块读 SQLite 缓存（不读 SecureStore 明文刷新，沿用原项目「读缓存渲染+后台刷新失败静默」），iOS WidgetKit 读 App Group 共享的脱敏快照。原项目小组件（MIUI 曝光刷新、服务轮播、DeepSeek 行、20s 冷却）作为 v2 行为规格保留。 |
| 云同步/账号体系/多设备备份 | 产品定位为纯本地；凭据与用量不出本机 |
| 通用 WebView 登录抓 Cookie（原半成品） | OAuth 类服务走系统浏览器+PKCE/粘贴导入；Ollama/CCGO-Cookie 走手动粘贴完整 Cookie 串（与原现行实际路径一致） |
| Claude 一键激活 | 会真实消耗订阅额度，原项目已主动移除 |
| 手动填余额（ManualMode） | 原 `saveManualBalance` 无对应服务形态，dead path，不移植 |
| 热力图个人资料卡（头像/昵称/邮箱） | 与核心无关，P2 再议（见 §5） |
| 推送通知、应用内购、统计 SDK | 无后端需求；禁止接入数据采集 SDK（隐私定位） |
| 旧 DataStore/Room 数据迁移 | RN 是新 App 包名/容器，与原 Android 数据互不相通；不承诺跨端迁移导入（安装包不同） |

### 4.4 P2

热力图个人资料卡、桌面小组件（v2）、iPad 双窗格极致优化、图表导出图片、卡片长按菜单（复制余额文本）、DeepSeek 多币种切换展示、App 内版本更新提示。

---

## 5. 信息架构（v1）

底部导航（手机）：仪表盘 / 用量（图表+总览+明细入口聚合页）/ 活动（热力图）/ 设置。服务详情、凭据编辑、OAuth、技巧、调试日志为二级栈页。平板 ≥840dp：左导航+右内容双窗格（对齐原 Expanded 语义，P1）。

> 说明：原项目为单栈仪表盘入口；RN 改底部导航是「不照抄原 UI」范围内的 IA 优化，但仪表盘仍是默认首页、服务卡行为不变（见 `DESIGN.md` §2 方向选择）。

---

## 6. 「美观 · 丝滑 · 安全」可验证标准

### 6.1 美观（视觉）

- 品牌：雨晴粉系（主色 `#FF6B8E` 强化对比、辅助 `#FFB3C6`、樱粉底），暖白/梅子深双色板；禁止通用紫渐变、emoji 充当图标、廉价大阴影卡。
- 层级：主数字大而稳（tabular numbers）、卡片 hairline 描边 + 极弱阴影、毛玻璃仅用于顶栏/弹层；图表色与品牌同系而非彩虹色。
- 双端质感：iOS 走大标题/分组列表/系统模糊与触感；iOS 与 Android 布局骨架一致但导航/菜单/开关回落各平台原生形态（`DESIGN.md` §3.6）。
- 验收：7+1 关键屏亮/暗共 16 张 mockup 经浏览器实渲逐张检查无文字溢出/重叠/低对比（`DESIGN_REVIEW.md` §3）。

### 6.2 丝滑（性能与动效，硬指标）

| 指标 | 标准 | 测法 |
|---|---|---|
| 冷启首帧 | 模拟器冷启 ≤2.5s 见仪表盘骨架；有缓存 ≤1.5s 见真实卡片 | 计时录屏（阶段1/3） |
| 滚动帧率 | 仪表盘/明细列表滚动保持 60fps，无掉帧白屏 | 模拟器滚动录屏+Perfetto/Instruments 抽查 |
| 下拉刷新反馈 | 手势开始 1 帧内列表跟随；刷新中顶栏统一旋转指示、按钮禁用防重入；完成有触感+「已更新 HH:mm」 | 手测清单 |
| 骨架屏 | 首次加载、切服务、换 Key、切筛选均走骨架/占位而非整页闪烁或旧数据串扰 | 录屏对照 |
| 页面转场 | iOS 原生 push 语义（右滑返回）；Android 同栈滑动；时长 220~300ms，缓动统一曲线（`DESIGN.md` §4） | 手测 |
| 图表动画 | 入场生长 ≤450ms，重绘（切粒度）交叉淡化 ≤200ms，不阻塞滚动 | 手测 |
| 长按拖动排序 | 长按 250ms 起拖，振/haptic 一次确认，拖动中实时占位让位，松手 spring 落位并持久化 | 手测+重启验证 |
| 列表虚拟化 | 用量记录 ≥数千条时只渲染可见行（FlatList/FlashList 窗口），分页仍用服务端式页码（本地 SQL 分页） | 种子 5000 条压测（阶段2） |

### 6.3 安全（硬门禁，发布阻断项）

1. 凭据只存 SecureStore/Keychain/Keystore；**大凭据拆分多条**（Codex/Claude 含双 token、Ollama Cookie 可超 2KB——iOS 历史上 >~2048B 会被拒，Expo 文档明示「大载荷可能被平台拒绝」），方案见 `TECH_DESIGN.md` §5.3。
2. 密钥、Cookie、Authorization、OAuth code/verifier、cursor、完整响应体**禁止进日志/剪贴板历史之外的任何出口**；调试日志写入前统一脱敏（`redact()`），且默认不记请求头与响应体原文（原项目的 500 字响应记录必须收紧）。
3. 仓库与构建物：`.gitignore` 排除 keystore/.env/证书；CI/本地签名密码只走环境变量，空值即失败不给 fallback（沿用原项目安全修复后的规则）；设计稿/文档/截图中出现密钥立即作废重制。
4. 网络：全 HTTPS；不跟随到非白名单域的重定向（request-logs 尤其）；localhost OAuth 回调只在应用内截获不联网回连。
5. 无凭据也能打开并浏览空态/设置；凭据失效不崩溃、不清空旧缓存误导（保留 stale 并明确标「上次成功更新于…」）。
6. 导出/分享/截图：不提供含密钥的导出；一键激活弹窗的「复制」只复制 reply 文本区，不含请求头/token。（系统截图本身无法拦截，但 App 内不呈现完整密钥——输入框默认掩码，粘贴后立即掩码。）
7. Android：`allowBackup=false` 等价物（manifest `android:allowBackup=false` + dataExtractionRules 排除）；iOS：Keychain `first_unlock_this_device_only` 类等价 + 不进 iCloud 备份。
8. OAuth：PKCE S256 + 随机 state 且回调时校验；verifier 只短暂存内存/SecureStore 待会话，交换后立即清除。

### 6.4 无障碍与多语言

- 动态字体：支持系统大字体（至少 200% 下关键数字不截断、按钮不重叠）；可点击区域 ≥44pt/iOS、≥48dp/Android（原项目热力图格子约 10dp——RN 用「可视小格 + 触摸热区放大」补偿，见 `DESIGN.md` §5）。
- 对比度：正文 ≥4.5:1、辅助 ≥3:1（大字）；状态不只靠颜色（配图标/文字）；图表序列配图例文字。
- 读屏：热力图/图表提供等价数据描述（当日 token 读数条+`accessibilityLabel`）；图标按钮必备 label；装饰图标 `accessibilityElementsHidden`。
- 语言：跟随系统/简中/繁中/English 四态；非中英系统回退 English；数字/日期/相对时间按 locale 格式化（中文亿/万、英文 K/M/B 沿用原口径并本地化）；RTL 布局不破版（检查为 P2）。

---

## 7. 边界与空态矩阵（每个 P0 页须覆盖）

| 场景 | 仪表盘 | 详情/图表/明细 | 凭据页 |
|---|---|---|---|
| 无凭据 | 卡片「未配置」+去填写 CTA；用量卡「点击同步」导向填写 | 空态图+「先填写 XX 凭据」按钮 | 表单空态+获取方式帮助 |
| 网络失败（飞行模式） | 保留缓存+「更新于…」+顶部细条提示网络异常，可下拉重试 | 展示本地数据+「数据截至…」注记；同步按钮失败 toast | 测试保存失败明确「网络异常，未保存」不留半成品 |
| 401/凭据过期 | Chip 变「需重新配置」，旧值降饱和保留 | 错误卡+「重新配置」直达 | 预填掩码+「重新验证」 |
| 403（OCGO 无订阅/明细无权限） | 文案区分「需订阅」/「缺 usage:read / 需 owner-admin」三态 | 明细 403 细分同上；503「日志服务暂时不可用」 | — |
| 429 限流 | 显示 Retry-After 秒数倒数、禁用自动重试 | 同左 | 测试保存提示稍后 |
| 5xx/解析失败 | 保留旧值+错误行；解析错不透传响应原文 | 空图+「解析失败」可重试 | 不落盘 |
| 数据为空（有凭据无记录） | 用量卡「已同步，暂无记录」 | 「暂无数据」+建议放宽筛选/全量刷新 | — |
| 日期范围无数据/模型筛选为空 | — | 保持筛选条件可见、「无结果」而非整页白 | — |
| 凭据被换（同步中） | 旧结果丢弃（CredentialChanged 静默） | scope 切换整体重置防串扰 | — |
| 同步进行中 | 顶栏与卡片按钮统一转圈防重入 | 同左（单飞） | 测试保存中禁用输入 |

---

## 8. 成功标准与阶段门

阶段 0（本文件）：审计完整、范围/验收可测、设计方向选定、mockup 实渲通过、技术方案版本矩阵实测、评审无阻断项。
阶段 1（骨架）：SDK58 工程跑通双端模拟器，TDD 解析层先落（§TECH 8.1 用种子清单），Tamgiui spike 结论（§TECH 2.3）决定 fallback。
阶段 2（功能）：P0 全量 + 双端截图走查（§TECH 8.3 清单逐项）。
阶段 3（打包交付）：iOS 本地签名模拟器/真机、Android release APK 签名链路、`JAVA_HOME` 与专用模拟器流程留档（`TECH_DESIGN.md` §9）。

需要维护者决定的事项见 `DESIGN_REVIEW.md` §6（尽量收敛到 ≤3 项）。


---

## 附注（2026-12-25，阶段 3 交付）

- P0-8 实现口径收敛：Codex OAuth 当前**仅粘贴回调路径**已在 UI 明示（`oauth_paste_only_note`）；系统浏览器打开授权页仍保留（用户在浏览器完成登录后复制回调地址粘贴）。deep-link 入站接收未启用，待 OpenAI 对 app scheme redirect_uri 的放行联调后另行实现，该限制已在 UI 中明示。
