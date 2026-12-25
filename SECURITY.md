# 安全政策

## 报告漏洞

请私下报告，不要在公开 Issue 里描述漏洞细节，更不要贴出任何 API Key、Cookie、OAuth Token 或签名材料。

- 首选：使用 GitHub 仓库的 **Security → Private vulnerability reporting**（GitHub Security Advisories）私下提交报告。
- 若该渠道不可用，请通过仓库主页公布的维护者联系方式私下联系，并只附最小复现信息（_app 版本、平台、必要的脱敏日志_）。

维护者会确认收到后给出修复与发布时间；修复发布前请勿公开细节。

## 本项目的安全模型（摘要）

Meterly 是本机优先应用：没有服务器账号，凭据不出设备。

- API Key / Cookie / OAuth Token 只存 `expo-secure-store`（iOS Keychain / Android Keystore），分条切片存储；不进 AsyncStorage、SQLite、日志与代码。
- 调试日志内存环形 200 条、写入前统一脱敏，默认不记录请求头与响应体。
- Android `allowBackup=false`，iOS 凭据不进备份；凭据页启用防截屏保护。
- 无 analytics、无广告 SDK；网络请求仅发往各服务官方接口与模型目录（models.dev）。
- 签名材料（keystore、`keystore.properties`、密码）只存在于本机，不入仓。

## 凭据泄露了怎么办

代码仓库不含任何真实凭据（公开前已全仓扫描）。若你自己的 API Key / Cookie 曾在其他地方泄露，请立即在对应服务后台轮换，不要指望本应用替你撤销——本应用没有服务端，无法远程使凭据失效。
