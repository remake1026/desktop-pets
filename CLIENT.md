# 线条小狗桌面客户端

从 GitHub Releases 下载：[Windows v2.2.1](https://github.com/remake1026/desktop-pets/releases/tag/v2.2.1) 或 [macOS v2.2.0](https://github.com/remake1026/desktop-pets/releases/tag/v2.2.0)。Windows v2.2.2 安装包待发布。安装前请先从菜单栏或系统托盘退出旧版本和 Demo。安装后的应用包含小狗悬浮窗、系统托盘 / 菜单栏和独立设置窗口。

## 使用

- 在 Windows 10 / 11 x64 上运行已发布版本的 `Line-Puppy-Studio-<版本>-Windows-x64-Setup.exe`。点击「安装」使用默认目录，或点击「浏览」选择可写入的磁盘和目录。安装完成后可分别选择创建桌面快捷方式、开机自启和立即打开。首次安装默认勾选第一项和第三项。开机自启时只显示桌宠。
- 在 macOS 12 及以上双击 `Line-Puppy-Studio-2.2.0-macOS-universal.pkg`，按提示安装后，从「应用程序」打开 Line Puppy Studio。Apple 芯片和 Intel Mac 使用同一个安装包。
- Windows v2.2.2 起托盘左键直接打开控制台，右键打开菜单；macOS 从菜单栏选择“打开小狗控制台”。
- 控制台按鼠标、键盘、定时、软件、通用设置分组。更改后点击“保存修改”，桌宠同步更新。退出客户端后设置会保留。
- 关闭控制台后桌宠继续运行；隐藏小狗后可从托盘重新显示；完全退出请使用托盘的“退出”。

## 配置能力

安静陪伴始终开启。其他互动可单独开关，支持选择和导入 GIF。每个定时可设置最多六个时间段与每周重复日期，结束早于开始时跨天，按开始当天的重复日期计算。与已开启的时段重叠时会提示冲突。通用设置包含大小、透明度、置顶及登录启动。

本地配置为 Electron userData 下的 `settings.json`，可在通用设置中打开目录。读取损坏文件时暂用默认设置，原文件不会自动删除；下一次保存前会生成备份。

## 当前平台范围

- macOS 全局输入需要系统“辅助功能”和“输入监控”权限。首次授权后可能需要退出再打开。
- macOS 14.2 及以上通过 CoreAudio 检测播放器输出。较早的 macOS 版本仅响应 Apple Music 和 Spotify 的播放状态通知。Windows 沿用上游音乐检测程序。
- 尚未配置 Apple Developer 签名、公证及 Windows 代码签名，安装时可能出现系统验证提示。构建成功不代表已通过目标机器的安装验收。
- macOS arm64 构建在当前 Mac 验证；Intel Mac 与 Windows 需要在对应系统验收。

## 开发和构建

```sh
cd 源码
npm ci
# 在 macOS 从源码运行前编译输入和音乐监听程序
npm run build:mac-input-listener
npm start
npm test
npm run test:desktop
npm run dist:mac
# 在 Windows 执行，自动编译输入监听程序：
npm run dist:win
```

构建输出在工作区 `dist/`。Windows 打包时会编译输入和音乐监听程序，Mac 会构建通用 PKG。开发时按平台准备依赖，具体命令见 [README.md](README.md)。

素材及源码来源见 [UPSTREAM.md](UPSTREAM.md) 和 [README.md](README.md)。本地 Demo 入口和功能说明见 [DEMO.md](DEMO.md)。
