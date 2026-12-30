# 幸福是一只小狗～

![桌面萌宠预览](docs/images/readme-hero.png)

![秋日桌面预览](docs/images/readme-autumn.png)

一个基于 Electron 的桌面萌宠。小狗会悬浮在桌面上，根据鼠标、键盘、时间和软件状态播放不同动画，也可以拖动、缩放和设置开机自启动。检测到音乐播放时，会将两段音乐动画各循环播放。希望小狗可以一直陪在你身边～

## 下载线条小狗

| 系统 | 安装包 |
| --- | --- |
| Windows 10 / 11（64 位） | [下载 v2.2.1 安装程序（EXE，98 MB）](https://github.com/remake1026/desktop-pets/releases/download/v2.2.1/Line-Puppy-Studio-2.2.1-Windows-x64-Setup.exe) |
| macOS 12 及以上（Apple 芯片 / Intel） | [下载 v2.2.0 通用安装包（PKG，207 MB）](https://github.com/remake1026/desktop-pets/releases/download/v2.2.0/Line-Puppy-Studio-2.2.0-macOS-universal.pkg) |

发布说明和 SHA-256 校验文件见 [Windows v2.2.1](https://github.com/remake1026/desktop-pets/releases/tag/v2.2.1) 和 [macOS v2.2.0](https://github.com/remake1026/desktop-pets/releases/tag/v2.2.0)。Windows v2.2.2 源码已准备，安装包发布到 Release 后再更新下载入口。

## 互动展示

### 鼠标互动

鼠标移到卡片上即可预览动画。「安静陪伴」会一直循环播放。点击卡片或右下角的齿轮，可以更换 GIF、修改名称。回到主页点击「保存修改」即可同步到桌面。

![线条小狗控制台的鼠标互动页面，展示安静陪伴、鼠标悬停、点击、拖拽和滚动互动](docs/images/console-mouse.png)

### 添加定时

在「定时互动」中点击「添加定时」，填写卡片名称，选择播放时段、重复日期和 GIF。每个定时可设置最多 6 个时段。与已开启的定时重叠时，控制台会提示冲突。

![添加定时窗口，示例为每天 08:00 至 08:30，可添加时段和选择动画](docs/images/console-schedule.png)

## 功能

- 鼠标互动支持悬停、点击、拖拽和滚动。键盘互动支持打字、发送、保存、撤销和删除。
- 自定义定时支持跨天播放。结束时间早于开始时间时，动画会播放到次日。
- 音乐陪伴会在检测到支持的播放器播放音乐时交替播放两段动画。
- 在「通用设置」中调整大小、透明度、始终置顶和登录启动。
- 关闭控制台后，小狗继续在桌面陪伴你。通过 Windows 系统托盘或 Mac 菜单栏重新打开控制台、隐藏小狗或退出。

## 安装教程

安装前请通过托盘或菜单栏退出正在运行的旧版或 Demo。安装包已包含运行环境，无需单独安装 Node.js。

### Windows 10 / 11（64 位）

1. 双击下载的 EXE。点击「浏览」可选择磁盘和安装目录，直接点击「安装」则使用默认位置。
2. 在完成页选择「创建桌面快捷方式」「开机自启」和「立即打开线条小狗控制台」。首次安装默认勾选桌面快捷方式和立即打开。
3. 点击「完成」。勾选开机自启后，登录 Windows 时小狗会在后台运行。也可以从开始菜单打开小狗（v2.2.2 起快捷方式为「线条小狗」）。

### macOS 12 及以上

1. 双击下载的 PKG，按系统提示安装。
2. 在「应用程序」中打开 **Line Puppy Studio**。
3. 使用全局键盘互动时，在「系统设置 → 隐私与安全性」中允许「辅助功能」和「输入监控」。授权后可能需要重新启动应用。

当前安装包尚未配置发行签名，Mac 版尚未公证。系统可能提示无法验证开发者或阻止运行。

## 从源码运行

在项目根目录执行以下命令。请先安装 Node.js 22 或更新版本和 npm。

```bash
cd 源码
npm ci
```

- macOS 安装 Xcode 命令行工具后，运行 `npm run build:mac-input-listener`。
- Windows 使用 .NET Framework 编译辅助程序，运行 `npm run build:scroll-listener`。

编译完成后运行 `npm start`。需要隔离测试配置时运行 `npm run demo`。首次运行前请按系统编译辅助程序，修改对应的原生源码后重新编译。

## 触发任务完成动画

Windows 安装版示例，请将路径替换为自己的安装目录。

```powershell
& "D:\Line Puppy Studio\Line Puppy Studio.exe" --task-complete
```

源码运行：

```bash
cd 源码
npm run task-complete
```

macOS 安装版：

```bash
"/Applications/Line Puppy Studio.app/Contents/MacOS/Line Puppy Studio" --task-complete
```

## 常见问题

### 桌宠没有出现

- 查看系统托盘或后台是否已经运行了一个实例
- 从托盘退出后重新启动
- 从源码运行时，在 `源码` 目录执行 `npm start` 查看错误信息

### 怎么关闭桌宠

点击 Windows 系统托盘或 Mac 菜单栏的小狗图标，选择「退出」。

## 源码结构与平台区分

Windows 和 macOS 共用 Electron 主程序、控制台界面及动画素材，原生输入和音乐监听组件按平台独立维护。现有 Windows 更新不会改变已发布的 Mac 安装包。

| 模块 | 文件位置 |
| --- | --- |
| 两端共用 | 源码/main.js、console.html、console.css、console.js、pet.js、settings.js、assets/ |
| Windows | 源码/native/TypingKeycaps.cs、ScrollListener.cs、MusicListener.cs、AudioSessions.cs |
| macOS | 源码/native/TypingKeycaps.swift、MacInputListener.swift、MacMusicListener.swift |
| 安装打包 | Windows：源码/installer-resources/studio.nsh；macOS：源码/installer-resources/build-mac.sh |

平台专属构建和发布约定见 [平台开发与发布](docs/platforms.md)。

## 开发说明

在 `源码` 目录运行 `npm test`。在 macOS 上还可运行 `npm run test:desktop` 和 `npm run test:keycaps`。

| 构建平台 | 命令 | 产物 |
| --- | --- | --- |
| Windows x64 | `npm run dist:win` | `dist/Line-Puppy-Studio-2.2.2-Windows-x64-Setup.exe` |
| macOS | `npm run dist:mac` | `dist/Line-Puppy-Studio-<版本>-macOS-universal.pkg` |

[Demo 使用指南](DEMO.md) · [客户端构建说明](CLIENT.md) · [界面发布说明](界面发布/使用说明.md)

## 关于素材与版权

这个项目是出于对「线条小狗」的喜爱，以及学习和交流桌面应用开发的目的制作的。

项目中使用的相关图片和 GIF 动画来自网络流传的表情包，目前尚未获得原作者或相关权利人的授权，素材版权归各自权利人所有。本项目并非官方作品，也与原作者不存在合作或授权关系。

欢迎交流代码和实现思路，但仓库公开并不代表其中的表情包素材可以自由使用。请勿将这些素材用于商业用途；如需在其他项目中使用或传播，请先确认并取得相关授权。

如果您是相关素材的权利人，觉得这里的使用不合适，请通过 [Issues](https://github.com/remake1026/desktop-pets/issues) 联系我，我会及时处理、删除或替换相关素材。

感谢原作者带来这么可爱的作品，也希望大家一起尊重创作、支持正版。
