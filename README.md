# Meterly

**CommandCode 余额与额度查询（Android / iOS 客户端）**，同时支持 DeepSeek、OpenCode Go、Codex / ChatGPT、Claude Code、Ollama —— 六个服务的余额、5 小时 / 周 / 月配额窗口、用量图表与请求明细，一屏看清。凭据只存本机，无账号系统、无云同步、无 analytics。

Meterly 是原项目 [CATMIAOZHI/Rainytoken](https://github.com/CATMIAOZHI/Rainytoken)（Kotlin / Jetpack Compose，MIT）的 React Native（Expo）双端重写。

> 搜索关键词：CommandCode 余额 / CommandCode 额度 / CommandCode usage / CommandCode quota / Codex 额度 / Claude Code 配额 / DeepSeek 余额 / AI 用量看板。

![用量页：Token 活动热力图与统计](docs/screenshots/readme/01-usage-activity.png)
![用量页：成本、请求与 Token 图表](docs/screenshots/readme/02-usage-charts.png)
![用量图表：点击柱子查看每段明细](docs/screenshots/readme/03-usage-tooltip.png)

> 截图为开发构建的演示数据（见下方「Demo 模式」），界面与交互路径与正式构建一致。

## 功能

- **六服务余额与配额窗口**：DeepSeek 人民币余额；OpenCode Go / CommandCode 的 5 小时 · 周 · 月窗口；Codex 普通 / Spark 分组配额；Claude Code 5 小时 / 周 / 模型窗口；Ollama Session / Weekly。
- **仪表盘**：只刷新已配置的服务，余额缓存离线可见；卡片长按拖动排序、服务显隐、单服务可直接落到对应详情。
- **用量图表**：成本 / 请求数 / Token 三图，11 种时间粒度、UTC+0 / UTC+8、模型多选（公共 `ModelPicker` 面板，草稿勾选、应用后生效）、自定义日期范围；点按或长按拖动扫读每段 tooltip 明细。
- **Token 活动**：每日热力图 / 每周柱状 / 累计面积折线三视图，最近 365 天或自然年，统计卡与读数随视图变化；活动区块位于用量页顶部，整页上下滚动。
- **请求明细**：总览（按模型 / 按天）与逐笔请求明细分页、详情；服务端窗口之外已同步的记录保留在本机 SQLite。
- **凭据管理**：测试并保存（失败自动回滚）、删除并清缓存；Codex 支持 OAuth PKCE（系统浏览器授权 + 粘贴回调 URL，`auth.json` 粘贴导入兜底）；Codex / OpenCode Go / Ollama 支持一键激活用量。
- **本地优先**：SecureStore 存凭据、SQLite 存用量、偏好本地保存；后台同步默认关闭（Android 每 8 小时、iOS 系统择机，由用户在设置里开启）。
- 简体中文 / 繁體中文 / English，浅色 / 深色 / 跟随系统。

## 快速开始

环境要求：Node 22、npm。Android 构建需要 JDK 与 Android SDK；iOS 构建需要在 macOS + Xcode 下进行（需要 CocoaPods，Expo 会处理其余原生目录生成）。依赖版本由 Expo SDK 58 解析，勿手改 `package.json` 里的 Expo 相关版本。

```bash
npm ci                  # 或 npm install
npx expo start          # 开发服务器
```

原生构建（本地生成 `ios/`、`android/`，这两个目录不入仓）：

```bash
# Android（先设置好 JAVA_HOME 指向你的 JDK、ANDROID_HOME 指向 Android SDK）
npx expo prebuild --platform android
cd android && ./gradlew assembleDebug

# iOS（在 macOS + Xcode 下）
npx expo prebuild --platform ios
xcodebuild -workspace ios/Token.xcworkspace -scheme Token \
  -destination 'platform=iOS Simulator,id=<你的模拟器UDID>' \
  CODE_SIGNING_ALLOWED=NO build
```

Android Release 构建使用独立的签名配置：`plugins/withReleaseSigning.js` 会读取 `RAINY_KEYSTORE_PROPERTIES` 指向的 `keystore.properties`（需含 `storeFile`、`storePassword`、`keyAlias`、`keyPassword` 四项），缺失即失败。签名文件与密码文件永不入仓，详见 [`.env.example`](.env.example)。

## Demo 模式

没有真实凭据时可以用演示数据浏览全部界面：

```bash
EXPO_PUBLIC_RAINY_DEMO=1 npx expo start
```

仅开发构建生效：`src/domain/demo.ts` 的 `isDemoMode()` 同时要求环境变量为 `1` 且 `__DEV__ === true`，Release 构建下演示数据不会启用。演示数据为确定性本地夹具，不含任何真实密钥或账户信息。可用 `EXPO_PUBLIC_RAINY_DEMO_PROFILE=commandcode` 生成「只配置 CommandCode」单服务状态，`EXPO_PUBLIC_SCREENSHOT_ROUTE=/usage` 可在 dev 启动后自动跳转到指定路由（同样仅开发用）。

## 测试与检查

```bash
npm test                          # jest 纯逻辑测试（当前 174 例：六服务解析/聚合/热力/格式化/脱敏/PKCE 等）
npx tsc --noEmit                  # 类型检查
npm run lint                      # ESLint（expo 配置）
npx expo-doctor
npx expo export --platform android
npx expo export --platform ios
```

## 目录结构

```
src/
  app/            expo-router 路由：(tabs) 三页签（仪表盘 / 用量 / 设置）+ 二级栈页面
                  （服务详情、凭据、用量明细、总览、OAuth、技巧、调试日志、Onboarding）
                  旧 /activity 深链自动重定向到用量页的活动区块
  domain/         纯逻辑：类型/错误、六服务解析器、聚合分桶、热力图、格式化、脱敏、
                  PKCE、凭据指纹、演示夹具，以及 tooltipLayout（tooltip 宽度钳制）、
                  chartGrowth（图表生长动画的数据签名守卫）、modelSelection（多选模型草稿逻辑）
  data/           repositories（HTTP + 解析）、refresh（快照-暂存-提交 / 同步）、
                  local（SecureStore / SQLite / 偏好）、hooks/store
  ui/             晨雾瓷白主题 tokens、基础组件、Skia 图表/热力图、服务图标，
                  以及公共 ModelPicker（全部模型多选面板）与 ActivitySection（用量页活动区块）
  i18n/           三语资源（原项目 strings 全量移植）+ 翻译/区域解析
  __tests__/      jest 测试（与原项目测试断言对照移植）
docs/             PRD / 设计 / 技术方案等背景文档，screenshots/readme 为本页演示截图
assets/           应用图标与启动页
plugins/          Expo config plugins（剥离多余权限、Release 签名注入）
```

## 安全

- API Key / Cookie / OAuth Token 只存 `expo-secure-store`（iOS Keychain / Android Keystore），分条切片存储以避开平台单条长度限制；不进 AsyncStorage、SQLite、日志与代码，`EXPO_PUBLIC_*` 变量只用于非敏感的开发开关。
- 调试日志为内存环形缓冲（200 条）、写入前统一脱敏，默认不记录请求头与响应体。
- Android `allowBackup=false`；iOS 凭据不进备份。凭据页启用防截屏保护。无 analytics、无广告 SDK。
- 签名密码只走本机文件与环境变量，缺失即失败；keystore / 证书不入仓（见 `.gitignore`）。

发现安全问题请看 [`SECURITY.md`](SECURITY.md)，不要在公开 Issue 里贴任何凭据。

## 文档

- [`docs/PRD.md`](docs/PRD.md) · [`docs/DESIGN.md`](docs/DESIGN.md) · [`docs/TECH_DESIGN.md`](docs/TECH_DESIGN.md)：重写当时的产品定义、设计与技术方案（背景阅读，个别阶段性表述以当前代码为准）。
- [`CHANGELOG.md`](CHANGELOG.md)：版本变更摘要。

## 参与贡献

见 [`CONTRIBUTING.md`](CONTRIBUTING.md)；参与本项目请遵守 [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)。提交 Issue / PR 前请先跑一遍上面的测试与检查。

## 许可与致谢

- **参考与致敬**：本项目是参考 [Rainy Token](https://github.com/CATMIAOZHI/Rainytoken)（[CATMIAOZHI](https://github.com/CATMIAOZHI) 原项目，Kotlin / Jetpack Compose，MIT）重新设计并重写而来的 React Native（Expo）版本。没有原项目就没有 Meterly：六个服务的接口口径、配额窗口语义、请求明细字段与多语言文案都以它为参照，向原作者和贡献者致意。本项目不是 GitHub 上的 fork，也不沿用原仓库的代码与图标。
- 本仓库：MIT License，Copyright (c) 2026 Meterly contributors。包名 / bundle id 保留 `com.rainytoken.app` 与深链 scheme `rainytoken://`，以保持与既有安装的升级链。
- 原项目 Rainy Token © Rainy，MIT License。本仓库保留原始 `LICENSE` 全文与原作者署名（见 [`LICENSE`](LICENSE)）。
- UI 组件层为自维护 token 组件（未采用会引入额外运行时依赖的第三方 UI 库），图表由 Skia 自绘，动效使用 Reanimated。
