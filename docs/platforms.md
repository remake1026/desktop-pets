# Windows / macOS 平台开发与发布

两端共享核心 Electron 源码、界面及素材；平台的原生监听与安装流程独立。

| 平台 | 发布版本 | 原生组件 | 构建 |
| --- | --- | --- | --- |
| Windows 10 / 11 x64 | v2.2.1（v2.2.2 待发布） | native/TypingKeycaps.cs、ScrollListener.cs、MusicListener.cs、AudioSessions.cs | npm run dist:win |
| macOS 12+ | v2.2.0 | native/TypingKeycaps.swift、MacInputListener.swift、MacMusicListener.swift | npm run dist:mac |

## Windows 独立发布

1. 退出桌宠，在 源码 目录运行 npm ci（依赖已就绪时无需重装）、npm test、npm run dist:win。
2. 创建平台专属 Release 标签 v2.2.2-win，上传 dist/Line-Puppy-Studio-2.2.2-Windows-x64-Setup.exe 及 SHA256SUMS 文件。
3. 确认下载地址、文件大小及 SHA-256，再更新 README 下载入口。Windows 客户端会按照平台和架构过滤安装包。

## macOS 独立发布

在 Mac 构建通用 PKG 时使用 npm run dist:mac。未来的 Mac 独立发布标签使用 v<版本>-mac，保留旧版 Mac 下载入口直到新包在目标平台验收。

## 在线 UI 发布

ui-live 是独立的样式发布分支，不属于 Windows 或 macOS 安装包发布。界面发布不需要更新客户端安装包。
