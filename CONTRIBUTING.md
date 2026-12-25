# 贡献指南

感谢参与 Meterly。提交代码、Issue 或文档前请先读完本页。

## 开发环境

- Node 22、npm；Android 构建需 JDK 与 Android SDK，iOS 构建需 macOS + Xcode。
- 依赖版本由 Expo SDK 58 解析，新增依赖请用 `npx expo install <pkg>`，不要手改版本猜测。

```bash
npm ci
npx expo start
```

没有真实凭据时可以用演示数据浏览界面（详见 README「Demo 模式」）：

```bash
EXPO_PUBLIC_RAINY_DEMO=1 npx expo start
```

## 提交前检查

以下命令必须全部通过（CI 会跑同样的检查）：

```bash
npm test
npx tsc --noEmit
npm run lint
npx expo-doctor
```

## 约定

- **不要提交任何真实凭据**：API Key、Cookie、OAuth Token、签名文件、`.env` 一律不进仓。
  `EXPO_PUBLIC_*` 变量会被打进 JS bundle，只能放非敏感的开发开关。
- 提交信息使用约定式前缀，如 `feat(...)`、`fix(...)`、`docs(...)`、`test(...)`、`chore(...)`。
- 纯逻辑改动请补对应 jest 测试（`src/__tests__/`）；改动解析器时尽量对照原项目口径并写明依据。
- 不要修改版本号、包名 / bundle id、深链 scheme（`com.rainytoken.app` / `rainytoken://`），它们关系到既有安装的升级链，变更需单独讨论。
- 一个 PR 只做一件事；文档与功能改动分开提更易评审。

## 流程

1. Fork 后从默认分支切出短分支。
2. 改动 + 测试，跑通上面的检查。
3. 开 PR 时填写模板：改动摘要、验证方式、截图（如涉及 UI）。
4. 评审合并后，变更摘要会进入 [`CHANGELOG.md`](CHANGELOG.md)。

行为准则见 [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)，安全问题请走 [`SECURITY.md`](SECURITY.md) 的私下渠道，不要开公开 Issue。
