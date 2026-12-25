# 雨晴 Token（RainyToken）RN 重写 · 技术方案

> 阶段 0 产出（2026-12-24 实测）。版本事实均来自当日 npm registry 与 Expo 58.1.5 包内 `bundledNativeModules.json` 实测，不凭记忆硬 pin。

## 1. 选型结论（先说结论）

1. **Expo SDK 58（58.1.5，latest）**，不用 SDK 59-next（理由 §2.1）。
2. 动画 Reanimated 4.7.1 + Gesture Handler ~3.3.0 + Worklets 0.13.3（SDK58 bundled 一套）；2D 图表/热力 **Skia 2.14.0 自绘**（victory-native 45 要求 skia ≥2.15.5，与 SDK58 冲突，见 §2.4）。
3. UI：**Tamagui 3.3.3 限时 spike + Paper 5.15.5 fallback**（§2.3），业务组件只依赖自维护 token 层，切换成本封顶 2 天。
4. 凭据：`expo-secure-store ~58.0.4`分条存储 + 内存会话；用量：`expo-sqlite ~58.0.20` 镜像 Room v3；偏好：AsyncStorage（非敏感）；服务端状态：TanStack Query；UI 状态：Zustand（持久化偏好）。
5. OAuth：`expo-auth-session ~58.0.21` + `expo-web-browser ~58.1.0` + deep link，并保留原「粘贴回调 URL」兜底（SDK58 浏览器方案在真机上总有一条路走不通，见 §6.3）。
6. 导航：`expo-router ~58.1.2`（含 RN Navigation 栈）；日期选择用生态 `@react-native-community/datetimepicker`（SDK bundled 版本以 `npx expo install` 为准）。
7. **所有依赖一律 `npx expo install <pkg>` 解析 SDK 兼容版本**，禁止在 `package.json` 手写猜测版本；CI 用 `expo install --check` 守门。

## 2. 版本矩阵与取舍

### 2.1 SDK 58 vs SDK 59-next

| | SDK 58（选） | SDK 59 next（不选，v2 再评） |
|---|---|---|
| Expo | 58.1.5（`latest`，2026-12-24 实测） | 59.0.7（`next`） |
| RN / React | 0.88.2 / 19.3.0 | 0.89.1 / 19.3.0 |
| Reanimated / Worklets | 4.7.1 / 0.13.3 | 4.8.1 / 0.14.1 |
| Gesture Handler | ~3.3.0 | ~3.5.1 |
| Skia | 2.14.0 | 2.14.0（不变） |
| SecureStore / SQLite / AuthSession | ~58.0.4 / ~58.0.20 / ~58.0.21 | ~59.0.1 / ~59.0.3 / ~59.0.2 |

取舍理由：RN 0.88→0.89 是小版本但 Reanimated 4.8 强制 Worklets 0.14.x、Gesture 3.5 亦在变，预发布线意味着任一子依赖都可能在其上再变；本项目交付目标是「能装上双端跑通全功能」，稳定性优先。SDK59 的新增能力（工具链/新模块）对本项目无必需项。**升级触发条件**：SDK59 转 `latest` 且 Tamagui/Skia peer 兼容矩阵更新后，在阶段 3 之后单独开升级 PR，不与功能开发混做。

### 2.2 handoff 版本纠错（实测）

- `@shopify/react-native-skia` **没有 3.x**，最新 2.14.0（handoff 的 3.14.0 不存在）。
- `victory-native@45.0.0` peer 要 `react-native-skia >=2.15.5 <3`——与 Expo58 的 2.14.0 **不兼容**（除非等 Skia 2.15 或升 SDK 后重评）。故 v1 图表自绘（见 §7）。
- 拼写：是 `victory-native` 不是 `victor(n)-native`，后者在 registry 404。
- Tamagui 3.3.3 peer：`react >=19`（满足）、`react-native-safe-area-context *`；需在 SDK58/RN0.88（New Arch 默认）下实测 compiler+Babel 插件（§2.3）。

### 2.3 Tamagui 风险评估与 fallback（阶段 1 第 1 周 spike，timebox 2 天）

Spike 验收（五项全过才留 Tamagui）：
1. `npx tamagui` 配置在 Expo58 模板下可编译，light/dark 主题切换无红屏；
2. 与 Reanimated 4.7/Gesture 3.3/Skia 2.14 同页共存（仪表盘 mockup 复刻其一卡片+一张 Skia 图）；
3. BottomSheet/长按拖动排序用 Tamagui 或现成组件可实现且不掉帧；
4. Metro bundle 增量与冷启达 §PRD 6.2；
5. 原生原生组件（switch、date picker）外观可经 token 调整到晨雾瓷白不违和。
任一不过 → **fallback：react-native-paper 5.15.5**（peer: react * / RN * / safe-area *，与 RN0.88 宽容性好），保留自维护 token→Paper theme 映射层。隔离做法：`src/ui/tokens.ts` 定义语义 token，组件层不直接写 Tamagui 专属 props 于业务代码（仅 `theme/` 与基础组件内），fallback 只换基础组件实现。

备选若不用 Tamagui/Paper：手写 StyleSheet+token（最可控、但工作量在基础组件）。作为 spike 两者皆败时的第三顺位。

### 2.4 其它库取舍

| 用途 | 选 | 弃/缓 | 理由 |
|---|---|---|---|
| 动效 | reanimated+gesture-handler | Moti（停更） | 官方线 SDK bundled |
| 图表 | Skia 自绘（§7） | victory-native（peer 冲突）、react-native-chart-kit 等老库 | 见上 |
| 列表虚拟化 | FlatList 窗口化起步，数据量实测后评 FlashList | 全量渲染 | 本地分页 20 条/页先行，仪表盘卡片 <20 项 |
| 状态 | TanStack Query（余额/同步缓存失效）+ Zustand（偏好/主题/语言/排序/显隐） | Redux 全家桶 | Query 管服务端竞态，Zustand 小而直 |
| i18n | i18next + react-i18next + expo-localization（~58.0.5） | 自研资源切换 | 与三语资源逐条迁移（§8 迁移流程） |
| 日期 | Intl/Date-fns 轻量格式化 + 原生 picker | dayjs 全量 | 时区桶逻辑自己实现且单测（原口径 UTC/UTC+8） |
| 安全存储 | expo-secure-store |MMKV 加密、AsyncStorage 存密钥 | SecureStore 是唯一双端硬件-backed 路线 |
| 小组件 | v2 原生模块 | — | §9.5 |
| 推送/分析 | 无 | 任何统计 SDK | 隐私定位 |

## 3. 架构总览

```
┌─ app/ (expo-router 路由薄壳) ────────────────────────────┐
│  index(仪表盘) · usage · activity · settings ·            │
│  service/[type] · credential/[type] · codex-oauth ·       │
│  tips · debug-log · (tabs)                                │
├─ src/features/        dashboard · service-detail ·        │
│                       usage(charts/overview/data) ·        │
│                       heatmap · settings · onboarding      │
├─ src/domain/          model · errors · formatters ·        │
│                       aggregation(桶/分位/窗口纯逻辑)       │
├─ src/data/                                               │
│   repositories/  deepseek · opencodeGo · opencodeLogs ·   │
│                  commandCode(billing+usage) · codex ·     │
│                  claude · ollama · modelsDev ·            │
│                  credential · balanceCache                │
│   local/         secureStore · sqlite(schema/dao) ·       │
│                  prefs(AsyncStorage) · debugLog(redact)   │
│   remote/        http.ts(fetch 封装/错误分级/重试)          │
├─ src/ui/            tokens · theme · components(基础件)    │
└─ 原生工程 (prebuild/CNG) ios/ android/ (手写小组件 v2 再加) │
```

数据流（对齐原 MVVM+UseCase，但去掉 Hilt）：
`Screen → hooks(Zustand/UI 状态) → TanStack Query(useBalances/useUsageSync) → RefreshBalanceUseCase(快照-暂存-提交) → Repository(fetch+parse) → SecureStore/SQLite/BalanceCache`。
纯逻辑（解析、聚合、分桶、分位、格式化、脱敏、窗口选择）全部放 `src/domain/` 且无 RN 依赖，可在 node 直接单测（阶段 1 TDD 起点，移植原 19 个测试文件断言）。

## 4. 领域模型（替代原 stringly-typed extras）

```ts
type ServiceId = 'deepseek'|'opencode_go'|'commandcode'|'codex'|'claude'|'ollama';
interface QuotaWindow { key:string; labelKey:string; usedPct:number|null; remainingPct?:number; resetAtMs:number|null; status?:'ok'|'rate-limited'; group?:'codex'|'spark'; rawLabel?:string }
interface ServiceBalanceView {
  service:ServiceId; primaryLabel:string;
  amount:number; unit:'¥'|'$'|'%'|string; amountKind:'money'|'usedPct'|'remainingMoney';
  isAvailable:boolean; windows:QuotaWindow[]; monthlySpent?:number|null; totalQuota?:number|null;
  nextResetAtMs?:number|null; extras:Record<string,string>; // 仅保留未结构化的服务原始字段（如 plan 名待 i18n 映射）
  fetchedAtMs:number;
}
type Credential =
 | {kind:'apiKey'; service:ServiceId; key:string; lastVerifiedAt:number}
 | {kind:'session'; service:ServiceId; apiKey?:string; token?:string; cookies?:CookieEntry[]; ollamaCookie?:string; expiresAt?:number|null; lastVerifiedAt:number}
 | {kind:'codex'; accessToken:string; refreshToken:string; accountId:string; expiresAt:number; lastVerifiedAt:number}
 | {kind:'claude'; accessToken:string; refreshToken:string; subscriptionType?:string|null; accountId:string; expiresAt:number; lastVerifiedAt:number};
```

原 `ServiceBalance.extras` 字符串键协议逐项映射进 `windows[]` + 明确字段，渲染层禁止再拼字符串键。解析器输出结构并保留 `rawLabel` 供 Codex「5h/weekly」标签本地化推导（沿用 `durationLabel` 规则，见 §6）。

## 5. 本地存储

### 5.1 SecureStore 拆条策略（关键）

实测文档：SecureStore 每条值「大载荷可能被底层平台拒绝；iOS 部分版本约 >2048B 拒收；Expo 不强制上限，须处理原生错误」。原凭据 JSON（尤其 Ollama 完整 Cookie、Codex 双 token、Session cookies 数组）可能超限。策略：
- 每个凭据字段独立 key：`cred.<service>.apiKey`、`cred.<service>.accessToken`、`cred.<service>.refreshToken`、…、`cred.<service>.meta`（lastVerifiedAt 等小 JSON）；读取时组装，任一条写入失败→整体回滚（先写新组 id `cred.<service>.g<n>.*`，最后写指针 `cred.<service>.current=g<n>` 原子切换，失败删新组）。
- 单字段仍超限时（Ollama Cookie 极长）：按 1000B 切片 `…cookie.0/.1/…` + 元数据条数，拼装读取；写入前预检总长，UI 提示「Cookie 过长」而吞原生报错。
- `requireAuthentication`：开启生物识别解锁凭据（iOS FaceID/TouchID、Android BiometricPrompt）——注意 Expo Go 缺 `NSFaceIDUsageDescription` 时不可用，开发构建（dev-client/prebuild）需在 app.config 补该权限文案。是否把「打开 App 需解锁」做成设置开关：P1，先不默认强制（会伤留存），但凭据读取在后台刷新时不弹生物（用 `WHEN_UNLOCKED`/`ANDROID_KEYSTORE` 既有语义）。
- 指纹/版本：内存里维护 `revisions` + SHA-256 指纹（沿用原 `CredentialRepository` 算法：字段名=长度:值; 编码），SecureStore 只存顺序号的 meta，不存明文指纹到日志。

### 5.2 SQLite schema（镜像 Room v3，`expo-sqlite`）

```sql
CREATE TABLE usage_records(
 id TEXT NOT NULL, workspaceId TEXT NOT NULL,
 timeCreated INTEGER NOT NULL, timeUpdated INTEGER NOT NULL,
 model TEXT NOT NULL, provider TEXT NOT NULL,
 inputTokens INTEGER NOT NULL, outputTokens INTEGER NOT NULL,
 reasoningTokens INTEGER NOT NULL, cacheReadTokens INTEGER NOT NULL,
 cacheWrite5mTokens INTEGER NOT NULL DEFAULT 0, cacheWrite1hTokens INTEGER NOT NULL DEFAULT 0,
 cost REAL, keyId TEXT NOT NULL, sessionId TEXT NOT NULL, enrichmentPlan TEXT NOT NULL DEFAULT '',
 requestCount INTEGER NOT NULL DEFAULT 1,
 userType TEXT, userId TEXT, userName TEXT,
 durationMs INTEGER, timeToFirstTokenMs INTEGER, outcome TEXT, statusCode INTEGER, errorCode TEXT,
 country TEXT, city TEXT, reasoningEffort TEXT, requestedModel TEXT, cacheWriteTokensUnspecified INTEGER,
 PRIMARY KEY(workspaceId,id));
CREATE INDEX idx_ws_time_id ON usage_records(workspaceId,timeCreated,id);
CREATE INDEX idx_ws_model_time ON usage_records(workspaceId,model,timeCreated);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT); -- schemaVersion, sync checkpoints, lastSyncAt:<scope>, opencodeLogsUntil:<scope>
```

- DAO 等价原 `UsageDao`：按 scope/窗/模型分页（`ORDER BY timeCreated DESC,id DESC LIMIT/OFFSET`）、计数、distinct 模型、max(timeCreated)、批量 `INSERT OR IGNORE` 并返回真实插入数（expo-sqlite 事务内统计）。
- 版本：meta `schemaVersion=1`（RN 首版），后续迁移写 `migrations[]` 函数链，禁止 destructive migration。
- 快照分页：OCGO 沿用原「GoRecordPageSnapshot」事务（同一事务读 scopeCount/filteredCount/page/rows/models，scopeCount 变则回第 1 页）——用 `withTransactionAsync` 实现。

### 5.3 偏好与缓存（非敏感，AsyncStorage）

余额缓存（`Map<ServiceId,{balance,fetchedAt}>`，结构化对象替代原字符串 extras）、仪表盘顺序（storageKey 数组）、服务显隐、主题三态、语言、UTC+8 开关、后台同步开关（Android 前台/WorkManager vu、iOS BGTask 评估见 §9.4）、已选模型+模型列表缓存（按服务）、技巧随机种子（每次启动随机即可不存）、OAuth 待会话（verifier/state 短存 SecureStore 会话 key，过期 10 分钟）。

### 5.4 刷新快照-暂存-提交（移植原 `RefreshWriteSession` 语义）

```
snapshot(service) -> {credential 深拷贝, revision, fingerprint}
run repository (所有 credential.save/balanceCache.put 改为 stage(pending))
  -> commit: 重读当前凭据; 指纹未变或同 lineage 的轮换合并(仅 codex/claude accountId 一致时) -> 一次性写 SecureStore+BalanceCache
  -> 指纹已变 -> 丢弃结果并返回 CredentialChanged(UI 静默)
取消时: 若已暂存轮换后 token -> 非取消区仅提交 credential 不提交余额(防 refresh_token 单次轮换丢失)
```
实现上 JS 单线程使临界区天然可控，但网络回调交错仍需此协议；用一个 `CredentialSession` 对象显式传递（不用 AsyncLocalStorage 类比物怪招）。

### 5.5 同步引擎（移植三模式，参数不变）

- OCGO request-logs：scope=sha256(trimmedKey)；窗口=近30天；首次/f​ull 拉满，增量 since=checkpoint−1h 重叠；逐页断言记录在窗内、cursor 不重复、server until 冻结；checkpoint 只在整窗成功后推进；同 scope 单飞（模块级 `inFlightScopes:Set`）。
- CCGO：`refreshWindow`(手动补洞,50 页上限)、`incrementalSync`(自动,整页命中即停)、`fullSync`(500 页)；满页判定用 rawCount；丢弃显著阈值（≥10 或 ≥半数）不变。注意 CCGO 明细需 Cookie，凭据编辑须同时保 Key+Cookie。
- 协调器：模块单例 `syncBusy` 状态（Zustand）供所有刷新钮联动；`lastSyncAt` 存 meta；>12h stale 标示；前台自动同步最小间隔 8h；冷启无缓存自动全量（仅在有凭据且 scope 首见时）。
- 重试：仅 Network 与 5xx 指数退避 2 次（1s/2s），429 按 Retry-After 不自动重试、401/403/Parse 不重试（对齐 `RetryHelper`）。

## 6. 服务 API 落地清单（从原 Kotlin 逐端点整理）

通用：`fetch` 封装统一超时（15s，Ollama HTML/模型目录 20s）、错误分级 `RepositoryError` 联合类型（`InvalidCredential|CredentialChanged|SubscriptionRequired|UsageForbidden{reason}|UsageBadRequest|UsageUnavailable|RateLimited{retryAfterSec}|Network|ServerError{code}|ParseError{reason}`），UI 文案只映射 reason 不透传 detail。禁止打印 query（含 cursor）与响应体。

| 服务/Repo | 端点与解析要点 | 坑（源码实证） |
|---|---|---|
| DeepSeek `DeepSeekRepository` | GET `/user/balance` Bearer；选 CNY 优先 | 字段是 `total_balance` 字符串不是 `amount`；数额字符串转数 |
| OCGO `OpenCodeGoRepository` | GET `/inference/go/v1/usage` Bearer；`usage.{rolling,weekly,monthly}.{percent,resetsAt,status}` | 旧 `/zen/go/v1/usage` 路由不用；percent 缺失跳窗不猜；resetsAt 秒/毫秒（≥1e10 判毫秒）/ISO；401/403(需订阅)/429 分开 |
| OCGO 明细 `OpenCodeUsageRepository+OpenCodeRequestLogs` | GET `/console/api/request-logs?since&until&category=inference&limit=100&cursor` Bearer；响应 `{items[],nextCursor,until}`，allowlist 映射 20 字段 | 无 HttpLogging、无缓存、无重定向；403 嗅探 body 分权限/角色；cost 双精度 USD，缺失=null 不得变 0；timestamps 只接受数字 epoch；cursor 不透明原样回传一次编码 |
| CCGO 余额 `CommandCodeGoRepository` | GET `/alpha/billing/credits`→`credits.{monthly,purchased,free}Credits` + `windowLimits`；GET `/alpha/billing/subscriptions`→`data.{planId,currentPeriodEnd}` | 5h/周窗仅 `limited=="true"`(字符串!) 时存在；计划价表硬编码 10/70/80/150/300，未知计划不硬算%；credits 失败整单失败、subscription 失败可降级 |
| CCGO 明细 `CommandCodeUsageRepository` | GET `/internal/usage?limit=100(&cursor)` Cookie+Origin/Referer；新格式 `meta.totalCost/model`，旧 `creditsTotal` 兼容；server nextCursor 优先，缺失时按末条 `{createdAt,id}` base64url 自编码 | JSON null 的 content 是字符串 \"null\" 必须单独拦截（源码真实坑）；tokensIn 含缓存命中需拆 input/cache（新格式无拆分则 input=tokensIn）；服务端只留 ~24h |
| Codex `CodexRepository` | GET `chatgpt.com/backend-api/wham/usage` Bearer+`OpenAI-Beta:codex-1`+`OAI-Language:en`+UA `codex-reset-tracker/0.1`+`originator`；解析 `rate_limit/additional_rate_limits[].rate_limit.{used_percent,limit_window_seconds,reset_at(秒)}`→剩余%；POST `/oauth/token` form 刷新（60min 缓冲，401 后刷新重试一次） | Spark 分组看 `limit_name` 含 spark；主窗选择规则不可乱序；refresh 可能轮换也可能不回新 refresh_token |
| Codex 激活 | POST `chatgpt.com/backend-api/codex/responses` body `{model,input:[{role:user,content:[{type:input_text,text:hello}]}],stream:true,store:false}`+可选 `ChatGPT-Account-Id`(JWT 三级提取) | SSE 只认 `response.output_text.done` 与 `response.completed.usage.{input,output}_tokens`；401 刷新重试一次 |
| Claude `ClaudeRepository` | GET `api.anthropic.com/api/oauth/usage` Bearer+UA `claude-cli/2.1.63 (external, cli)`+`anthropic-beta` 五项字符串；POST `/v1/oauth/token` JSON `{grant_type:refresh_token,client_id:9d1c250a-…,refresh_token}`（5min 缓冲，401 二次刷新） | client_id 是公开常量非密钥；`limits[kind=weekly_scoped]` 补模型窗需去重；expiresIn 响应减缓冲存 |
| Ollama `OllamaRepository` | GET `ollama.com/settings` Cookie+桌面 UA；正则抽 plan/session%/weekly%/data-time×2/data-model+data-requests（以 \"Weekly usage\" 位置分两组） | aria-label 优先、可见文本兜底；401/403=Cookie 失效；HTML 无数据≠空配额，报 NO_WINDOWS |
| 模型目录（三处） | GET `models.dev/api.json` 无认证；provider `openai`/`opencode-go`/`ollama-cloud` 的 `models` keys 排序 | 列表可被上游下架，选中模型不在表中时 UI 回退首个并提示 |
| 激活（OCGO/Ollama） | POST 各自 `chat/completions` `{model,messages:[hello],max_tokens:50}` Bearer | 解析 `choices[0].message.content`+`usage.{prompt,completion,total}_tokens`；失败弹窗带 HTTP 码，响应体截断且脱敏 |

### 6.3 Codex OAuth PKCE 在 RN 的实现

```
1) crypto.getRandomValues 生成 verifier(96B)/state(32B) base64url；SecureStore 写短会话(10min TTL)
2) authUrl = https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_EMoamEEZ73f0CkXaXp7hrann
   &redirect_uri=http://localhost:1455/auth/callback&scope=openid profile email offline_access
   &code_challenge&code_challenge_method=S256&state + id_token_add_organizations/codex_cli_simplified_flow/originator
3) 主路径 A: WebBrowser.openAuthSessionAsync(authUrl, 'rainytoken://codex-oauth/callback') —— 注意 redirect_uri 必须与授权时一致，
   若 OpenAI 只认 localhost:1455 回调（原实现），则 A 需把 redirect 换成 app scheme 并在联调时先验证服务端接受；不接受则走 B。
4) 路径 B(必备兜底): 原样 localhost:1455 —— 浏览器将打开失败页，用户复制地址栏完整 URL 粘贴回 App
   -> parseCallback(): 前缀校验 + error 参数透传文案 + state 常时比较 + code 非空
5) POST https://auth.openai.com/oauth/token form {grant_type:authorization_code,code,redirect_uri(与授权时逐字相同),client_id,code_verifier}
6) extractAccountId(id/access JWT payload 三级回退，不验签) -> 组 CodexCredential -> 走 §5.4 提交 -> 清会话
```
风险：OpenAI 对 redirect_uri 的放行名单在真机/不同 scheme 下可能拒绝——联调第一天（阶段1）就用真账号验证 A/B 哪条通，UI 两路径都常驻不做二选一隐藏。auth.json 粘贴导入作为第三兜底长期保留。

### 6.4 WebView 登录的取舍

原 `WebViewLoginScreen` 通用抓 Cookie 路径已被源码自我标注为半成品（Google OAuth 拒 WebView UA）。RN v1 **不建通用 WebView 登录页**：Ollama 与 CCGO-Cookie 均走「打开官网设置页（系统浏览器）→ 指引复制 Cookie → 粘贴」；Codex 走 OAuth。阶段 2 如发现某服务必须 WebView 内登录，再以 `react-native-webview` 单服务加页，不提前造抽象。

## 7. 图表与热力图（Skia 自绘）

- 组件：`UsageBarChart`(堆叠，成本按模型/Token 三段共用)、`UsageLineChart`(请求数)、`Heatmap`(Skia 矩形阵列+手势读数)。自绘的理由：victory-native peer 与 Skia 2.14 冲突（§2.2）；表单只有三图+一热图，定制度高（队列：tooltip、UTC 分桶标签、周柱高、缺口补零），自绘可控且可单测到「数据→几何」纯函数层。
- 数据管线与原口径逐项等价（`domain/aggregation.ts`，种子单测对原测试断言）：
  - 桶：10min/hour/day，时区偏移 0/+8 对齐；补零填桶；5h 档截最后 5 桶；
  - 模型筛选语义：空集=全部（沿用原「取消到全空回全部」的怪癖，UI 文案须把当前态写明「全部模型」）；
  - 成本覆盖：`pricedRequests<totalRequests` 显示部分无价提示；全无价总计「—」；
  - Token 堆叠序：cache/input/output（原绘制序 output→input→cache 仅为叠放，图例序为 input/cache/output，RN 统一为从底 cache→input→output 并保持图例一致——注意这与原图视觉叠序不同，属可接受优化，评审已记录）。
- 热力：分位阈值（nearest-rank P25/50/75/95，边界规则同原：非零<2 或全等→Level3）；周视图柱高排名映射 2..7；累计逐日累加；UTC 分桶（原热力恒 UTC，useUtc8 参数在 VM 里存在但 loadInternal 未透传——RN 保持 UTC 并在 UI 注明，见 `DESIGN_REVIEW.md` D-03）；横滚自动定位最右（initialScrollIndex/FlatList 或 Skia+Gesture 平移，选 Gesture+transform 避免列表嵌套）。
- 性能：聚合在 JS 线程对 ≤30 天逐笔（万级）做，>5 万行时在 SQLite 用 GROUP BY 下推（先行 SQL 聚合日桶，模型维度回 JS）；图表 Path 用 `useMemo` 缓存几何，动画走 Reanimated shared value 驱动 SkiaUniform 不触发 React 重渲染。
- 触摸读数：Skia Canvas + GestureHandler 长按/拖动定位最近桶（吸附），读数气泡为独立 RN View（文本排版不进 Skia）。

## 8. i18n、主题、测试策略

### 8.1 i18n 迁移

原三套 XML 共 533 条 key（en 499+36、Hans 497+36、Hant 497+36——注意 en 多 2 条，疑为 widget/近似键，迁移时做 key 差集清单逐条销账）。流程：脚本导出 XML→`src/i18n/{en,zh-Hans,zh-Hant}.json`→人工校对占位符（`%s/%d`→`{{}}`）→代码只用 `t('key')`，禁止硬编码文案进组件（lint 规则）。日期/数字一律 `Intl.*` 按当前 locale；中文大数「亿/万」、英文 K/M/B 的格式化器移植原 `formatTokenChinese` 规则到纯函数并单测。语言偏好：system/zh-Hans/zh-Hant/en 四态，`expo-localization` 取系统语言（zh-Hant 需按 script 判定，非仅 region），切换即时生效不需重启（优于原 recreate）。

### 8.2 主题

`useColorScheme` + 用户三态（system/light/dark）→ Zustand 持久化→Tamagui/Paper theme 或自维护 `ThemeContext` 分发语义 token。状态栏样式、系统导航栏色随随之切换（Android edge-to-edge + `expo-navigation-bar` 类模块以 SDK 推荐为准）。图表/热力颜色从同一 token 源派生，禁止组件内硬编码色值（lint）。

### 8.3 测试策略（TDD 节奏：先写失败用例再移植实现）

| 层 | 工具 | 必测范围（纯逻辑先行） |
|---|---|---|
| 单元（node，CI 必跑） | Vitest | 六服务解析器（窗口钳制/null≠0/Spark 分组/主窗选择/计划映射/HTML 抽取/403 分型/Retry-After 两制式）、request-logs allowlist 与窗校验、cursor 编解码与「null 字符串」陷阱、ChartAggregator 三桶+UTC8 对齐+补零、热力分位/周柱高/连续天数/统计、TimeFilter 范围计算、格式化（金额/USD sub-cent/倒计时/大数中英）、凭据指纹&状态机&轮换 lineage、同步窗口函数（30天 floor/checkpoint 重叠/空窗推进）、脱敏函数（密钥形态全覆盖） |
| 存储集成 | Vitest + expo-sqlite 测试替身/内存库 | schema 建表、IGNORE 插入计数、分页快照（scopeCount 变化回页）、scope 隔离、迁移链 |
| 组件 | RN Testing Library（阶段2） | 仪表盘卡片三态、表单校验与掩码、筛选 sheet、OAuth 三路径状态、空态矩阵文案键存在性 |
| 类型/lint | `tsc --noEmit` + ESLint(expo)+i18n 硬编码规则 | strict 开；禁止 `any` 穿越数据层 |
| 模拟器走查（阶段2/3） | 手测清单+截图存档 `docs/qa/`（不进 git 大图？小图可进，含密钥图禁止） | §8.4 清单逐项截图：亮/暗 × iOS/Android × 六服务卡、图表三态、热力三视图、OAuth、空态矩阵 |

原 19 个 Kotlin 测试文件的断言是种子清单：能 1:1 移植的（解析/聚合/格式化/指纹）逐条搬；依赖 Android 框架的（Room/WebView）改写为等价集成用例并在 PRD 注明替换关系。

### 8.4 模拟器验证与截图清单（阶段 2 起执行）

环境约束（2026-12-24 实测）：macOS 27.3.1 arm64、Xcode 27.2、iPhone 16（已启动）与 **iPhone 16 qkit-2（他方占用，禁用）**、可用 iOS 26.4 的 iPhone 17/iPhone 16 Pro 新开专用模拟器；Android SDK 在 `~/Library/Android/sdk` 齐全，现有 AVD（OpusClip_*、qkit_pr3_accept_tmp）属他方，**新建专用 AVD `rainytoken_apiXX`**；`adb devices` 当时无真机；系统 PATH 无 Java，构建用 Android Studio JBR：`JAVA_HOME=/Applications/Android Studio.app/Contents/jbr/Contents/Home`（实测 openjdk 21.0.10）。
清单：冷启（有/无缓存/无凭据）、六卡逐个刷新成功与失败态、下拉刷新、拖动排序重启保持、语言三切换、主题三切换、图表粒度×时区×模型三组筛选、明细分页与详情、热力日/周/累×最近/年份、OAuth 粘贴路径（模拟器浏览器）、一键激活二次确认、飞行模式、429/过期文案、200% 字体。

## 9. 构建与打包方案（不依赖云）

### 9.1 工程与版本控制
Expo CNG：`app.config.ts` 为准，手写 `ios/android` 忽略（prebuild 生成），小组件等原生手写文件用 config plugin 或 `patches/` 管理。版本：`app.json` 的 `expo.version` 与构建号沿用原 1.6.6 之后的递增语义（见原 `taste.md` 精神）。

### 9.2 iOS 本地构建
- 证书：本机以 `security find-identity` 可见的 Apple Development 证书做开发签名（具体证书只存本机，不入仓）。
- 路线：`npx expo prebuild` → Xcode 工作区用开发团队自动签名打开专用模拟器 iPhone 17（iOS 26.4）`Run`；Simulator 构建产物 `.app` 可装模拟器验证；真机 `.ipa` 需设备配对（当时无物理 iPhone 连接）→ 阶段 3 在有设备时再走，证书/描述文件不进 git。
- EAS CLI 未装且未登录 Expo：不依赖 EAS 云构建，`eas.json` 可预置但本地构建为准（避免账号阻塞）。

### 9.3 Android 本地构建
- `JAVA_HOME` 指 JBR（上）；专用 AVD 新建（arm64 系统镜像，API 以 SDK58 模板的 compileSdk 为准，跑通后锁定）。
- Debug APK：Gradle wrapper（prebuild 生成）`assembleDebug` 直接 `adb install`。
- Release：新建独立 keystore（不复用原项目 release.jks，所有者另行保管），密码只走环境变量（空即失败，沿用原修复规则）；keystore 本体与密码不入 git（`.gitignore` + 本地 `~/.android/` 或密码管理器路径写入 QA 文档的本地副本，不进仓库）。

### 9.5 桌面小组件 v2 方案（v1 不做，先定契约）
- 数据契约：App 在每次余额成功后写一份**脱敏快照**到小组件可见存储：Android 私有文件（余额缓存 JSON 同原 `BalanceCache` 位置约定）、iOS App Group 共享容器（仅窗口 %/重置/更新时间，无凭据）。小组件只读快照渲染，刷新按钮唤起 App 内 `RefreshBalanceUseCase` 的后台入口（Android `WorkManager`、iOS `BGAppRefreshTask`）后回写快照。
- Android：原生 `AppWidgetProvider`+模块（`expo-widget` 类自研模块或社区库需评估维护），行为规格对齐原：四服务轮播（OCGO/CCGO/Codex 清单 + Claude/Ollama 行形态差异）、DeepSeek 行随显隐、左上角进 App、其余切换、↻ 刷新、MIUI 曝光触发与 20s 冷却作为机型增强项评估。
- iOS：WidgetKit `TimelineProvider`，ActivityKit 不需要；小号只放主窗口% +最紧迫重置，中号 三窗。
- 凭据轮换风险：小组件刷新若触发 token 刷新，必须与 App 内会话互斥（§5.4 协议跨进程版：文件锁/revision 文件），v2 设计阶段先定此点再写代码。

### 9.4 后台同步可行性（v1 取舍）
Android：WorkManager 等价可用 expo-background-task（SDK58 ~58.0.16）+task-manager 注册 8h 周期，任务体只做 CCGO 增量（对齐原 Worker 失败分型：凭据/解析错不重试）。iOS：`expo-background-task` 的 iOS 实现依赖 BGTaskScheduler，最小间隔系统决定不保证，定位为「有则同步」兜底；主力是前台进入与手动刷新（原设计即如此定位）。后台开关默认关（与原默认开不同）：因 iOS 频繁后台唤醒的审核/耗电解释成本，v1 在设置写明「Android 每 8 小时、iOS 系统择机」后由维护者定默认（`DESIGN_REVIEW.md` 待决定 D3）。

## 10. 许可证与资产
- 原项目 MIT（© 2026 Rainy）。新仓根目录保留 `LICENSE` 全文并在关于页/源码注记署名原作者；使用的原 PNG logo（服务图标）逐文件标注来源与 MIT；第三方 RN 库按各自 LICENSE（Tamagui MIT、Paper MIT、Skia BSD/MIT 组件等，发布前逐项核对）。
- 参考 UI 仓库（React-Native-UI-Templates/kinetikui/SwipeUI/expo-glass-ui-login-form）仅作设计思路参考，**不整段搬代码**；如阶段 1 引入其片段须单独核许可证并署名（默认不引入）。

## 11. 风险登记（概率×影响与缓解）

| 风险 | 级别 | 缓解（已写进方案的） |
|---|---|---|
| Tamagui × Expo58/RN0.88 编译或运行时 blocker | 高 | §2.3 两天 spike + Paper fallback + token 隔离层 |
| Codex redirect_uri 在 app scheme 下被拒 | 高 | §6.3 双路径常驻，阶段 1 首日真账号联调验证 |
| SecureStore 单条超限丢凭据 | 高 | §5.1 分组指针+切片+组装读 |
| OCGO/CCGO 接口字段再变（原已变过两轮） | 中 | 解析器 allowlist+宽容跳过+`rawCount` 判定+原始（脱敏）结构单测夹具 |
| Ollama HTML 改版 | 中 | 正则双路（aria/可见文本）+NO_WINDOWS 明确失败可修 |
| 逐笔同步大数据卡顿 | 中 | SQLite 分页/聚合下推、万级种子压测再决定是否换 FlashList |
| iOS 无真机无法终验签名/生物识别 | 中 | 模拟器先行，有设备补验（阶段 3 清单单列） |
| SDK59 诱惑导致中途升级失控 | 低 | §2.1 升级触发条件写死，升级单开 PR |
| 原「stringly extras」口径移植走样 | 中 | §4 结构化映射表+种子逐项断言 |


---

## 附注（2026-12-25，阶段 3 交付）

- §6.3 的路径 A（app-scheme deep link）**未启用**：当前 redirect_uri 保持 `http://localhost:1455/auth/callback`，移动端浏览器不会自动跳回 App，实际可用路径为 B（粘贴回调 URL），UI 已明示该限制。若联调证实 OpenAI 放行 app scheme，再补入站 Linking 监听与状态恢复。
- Tamagui spike 结论落地：原生端 barrel import 无法解析 `@tamagui/popper -> react-dom`，已降级自维护 token 组件层（见 README）。
