# 二级跳转对照表（点哪里 → 到哪里，1.0.5 走查）

原则：点击某个地方，就跳到它自己该有的页面——标签写什么就去什么页，参数带对服务，不乱跳、不串服务、缺参有兜底。
下表按「来源控件 → 落点」逐项核对（源码 `router.push/navigate/Redirect` 全量清单 + 模拟器实拍走查，截图为本地走查材料）。

## 1. 仪表盘（(tabs)/index.tsx）

| 控件 | 落点 | 参数/兜底 |
|---|---|---|
| 整张服务卡（Pressable testID `card-<svc>`） | `/service/[type]` 服务详情 | `svc` 为卡片自身服务（SERVICE_IDS 枚举），不串 |
| 卡片底部「今日 Token … 查看详情 ›」 | 用量页该服务 | `router.navigate({pathname:'/usage', params:{type:svc}})`；该行仅 opencode_go/commandcode 渲染（今日统计仅此两服务） |
| 未配置卡上的「配置 +」pill | `/credential/[type]` | `svc` 同上；嵌套 Pressable，内层优先，不触发整卡跳转 |
| 右上角齿轮 | 设置页签 | `router.push('/(tabs)/settings')` |
| 全部隐藏空态按钮 | 设置页签 | 同上 |
| 随机技巧行（灯泡 + 技巧文案） | `/tips` 技巧页 | 1.0.5 新增可点（此前为纯文本死区） |

## 2. 用量页（(tabs)/usage.tsx，含顶部活动区块）

| 控件 | 落点 | 参数/兜底 |
|---|---|---|
| 服务分段（OpenCode Go / CommandCode） | 本页切换 scope | 与活动区块共用同一 `svc`，两区块不串 |
| 活动区块·年 pill | 本页年份弹层 | 仅本区块数据源（全部记录）不变 |
| 活动区块·无记录卡按钮 | 未配置→`/credential/<svc>`；已配置无记录→本页同步 | `svc` 为当前用量服务 |
| 图表头整行（标题或数值） | 本图按模型/分项明细弹层 | 1.0.5 起标题也可点（此前仅数值可点）；cost/requests 按模型、tokens 按输入/缓存/输出 |
| 「概览」按钮 | `/usage/overview?type=<svc>` | 详情页以 `type` 为准，缺参/非法回退唯一已配置服务 |
| 「请求明细/原始数据」按钮 | `/usage/data?type=<svc>` | 同上；文案随服务（opencode_go=请求行、commandcode=原始数据）与落点一致 |
| 空态（未配置）按钮 | `/credential/<svc>` | — |
| 空态（CC 缺 Cookie）按钮 | `/credential/commandcode` | — |
| 空态（已同步无数据）按钮 | 本页全量同步 | 不跳转 |
| 图表柱/热力格点选 | 本页 tooltip/读数条 | 不跳转、不重播生长动画（1.0.5 签名守卫） |

## 3. 服务详情（service/[type].tsx）

| 控件 | 落点 | 参数/兜底 |
|---|---|---|
| 顶部标题返回 | 回上一页（栈） | ScreenHeader 默认 back |
| 迷你 Token 图右上「查看详情 ›」 | 用量页该服务 | `navigate /usage?type=svc`（仅 opencode_go/commandcode 渲染迷你图） |
| 迷你图底部「请求 · 总览 ›」 | `/usage/overview?type=<svc>` | 1.0.5 修正：标签写「总览」即去总览页（此前误去用量页） |
| 未配置空态按钮 | `/credential/<svc>` | 非法 `type` 回退 deepseek（整页兜底） |
| 「OAuth 登录」按钮 | `/codex-oauth` | 仅 codex 渲染 |
| 「配置凭据」按钮 | `/credential/<svc>` | — |
| 模型选择行/按钮 | 本页弹层/触发确认 | 不跳转 |

## 4. 设置（(tabs)/settings.tsx）

| 控件 | 落点 | 参数/兜底 |
|---|---|---|
| 服务行（图标+名+状态） | `/credential/<svc>` | 眼睛切换钮为同行兄弟控件，只切显隐不跳转 |
| 「新手引导」行 | `/onboarding` | — |
| 「使用技巧」行 | `/tips` | — |
| 「调试日志」行 | `/debug-log` | — |
| 语言/外观行 | 本页弹层 | 不跳转；「关于」为纯文本卡（不冒充链接） |

## 5. 二级栈页面

| 来源 | 控件 | 落点 |
|---|---|---|
| onboarding | 「去配置」 | `/credential/deepseek`（顺序第一的服务）并标记已看引导 |
| onboarding | 「进入仪表盘」 | `replace /(tabs)` |
| credential/[type] | OAuth 登录（仅 codex） | `/codex-oauth`；登录入口/复制链接走系统浏览器（`Linking`），非应用内页 |
| credential/[type] | 保存成功 | `router.back()` 回来源页（设置/仪表盘/服务详情均可达） |
| usage/overview | 空态按钮 | `/credential/<svc>` |
| usage/data | 空态按钮（未配置时） | `/credential/<svc>`；记录行 → 本页详情弹层 |
| 仪表盘冷启无凭据 | 自动 | `Redirect /onboarding` |

## 6. 页签与旧链接（1.0.5 三页签）

| 入口 | 落点 |
|---|---|
| 底部页签 | 仅 3 个：仪表盘 `/`、用量 `/usage`、设置 `/settings`（活动页签已移除） |
| 旧链接 `/activity` | `src/app/activity.tsx` Redirect → `/usage?section=activity`（用量页自动滚到活动区块）；带 `?type=opencode_go\|commandcode` 时保留服务，非法值丢弃 |
| 用量页锚 elsewhere | 任意入口可带 `?section=activity` 定位活动区块（`onLayout` 锚点 + `scrollTo`） |

## 7. 参数兜底汇总

- `service/[type]`、`credential/[type]`：`type` 不在 SERVICE_IDS → deepseek（页面不白屏、标题为 DeepSeek）。
- `usage/overview|data` 的 `type` 与用量页经 `useUsageScopeService`：显式合法 `type` 优先，其次唯一已配置的用量服务，其余默认 opencode_go；无 scope 显示对应服务配置引导（绝不显示另一服务数据）。
- 深链缺参（`rainytoken://usage`）与应用内跳转走同一状态机。
