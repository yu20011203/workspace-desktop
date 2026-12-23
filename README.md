# Workspace

Workspace 是用于管理客户资料、外贸报价、形式发票和回款的本地桌面应用。业务数据保存在本机，基础业务功能无需登录。

## 下载并打开

访问 [最新版本下载页](https://github.com/yu20011203/workspace-desktop/releases/latest)，在 Assets 中选择对应安装包。

| 系统 | 文件 | 打开方式 |
| --- | --- | --- |
| Windows x64 | `Workspace-1.0.0-Windows-x64.zip` | 完整解压后，双击 `Workspace.exe`。 |
| macOS 13 或更高版本 | `Workspace-1.0.0-macOS-Universal.zip` | 在 Mac 上解压，把 `Workspace.app` 拖进「应用程序」。支持 Apple 芯片和 Intel。 |

下载的桌面应用自带运行时。首次打开 macOS 版本时，系统可能因缺少 Apple Developer ID 签名和公证而提示无法验证开发者。[Apple 官方说明](https://support.apple.com/zh-cn/102445)

详见 [使用说明](./使用说明.md)。AI 功能通过本机安装并登录的 Codex CLI 使用。

## 启动和构建

使用 Node.js 24 及以上、npm 和本机 Electron 运行环境。首次安装和打包可能需要下载 Electron。依赖版本已锁定。开发使用 Vite 编译本地资源，应用始终由 Electron 从本地文件启动，不需要 HTTP 服务。生产包内含运行时。

```powershell
npm ci
npm run dev
```

- `npm start` 打开已构建的桌面程序。
- `npm run check` 运行 TypeScript 严格检查。
- `npm run build` 编译主进程、预加载脚本、渲染页面和 PDF 资源。
- `npm test` 使用临时数据库，验证按分计算、版本去重、期次约束、路径边界、AI 上下文和损坏备份。
- `npm run e2e` 在构建后运行。使用 Playwright 的 Electron 接口启动桌面窗口。两套流程在独立临时目录生成样本，测试时自动处理原生确认框。截图写入 .dev。测试用的模型返回内容使用固定样本，不发送客户资料。
- `npm run test:codex` 是可选的真实接口检查。它将通过已登录的 Codex 发送一条固定的文件生成请求，可能使用模型额度。该脚本不加载个人工作台。
- `npm run pack` 以当前系统和处理器架构生成便携目录。脚本优先复用经 Electron 校验值验证的 Windows 下载缓存。macOS 在相应 Mac 上执行相同命令生成 .app。当前交付仅在 Windows x64 上运行过，未做 Apple 签名、公证或 macOS 实机验证。

## 代码结构

| 模块 | 职责 |
| --- | --- |
| src/main/main.ts、preload.ts | 单窗口、原生对话框、窗口来源校验、受限 IPC、系统打开和变更监听 |
| src/main/store.ts | node:sqlite、外键、事务、客户和对话归属、当前版本及历史快照 |
| src/main/files.ts、backup.ts | 真实文件、相对路径校验、链接拒绝、重名保护、校验与恢复回滚 |
| src/main/codex.ts | 本机 CLI 检测、App Server 连接、权限核验、请求构造、流式响应和停止 |
| src/shared | 共享类型、Zod 边界校验、金额和应收进度计算 |
| src/renderer | React、Tailwind、shadcn/ui 组件、三栏布局、业务表单、预览器、AI 对话和生成文件 |
| tests、scripts | 核心回归、桌面测试、真实协议自测、构建和打包 |

SQLite 以 WAL 模式运行。客户、报价、收款期次和对话分别采用稳定 ID。每笔报价指向唯一当前版本，保存交易修订时保留旧版本。实际回款独立关联成交和期次。金额字段为整数分，分期数据中的金额也使用整数分。备份通过 VACUUM INTO 获取一致数据库副本，另存附件、偏好目录和 SHA-256 文件清单。恢复前校验并生成安全快照。覆盖中断后，启动恢复逻辑使用标记回退。机器专属位置与 Codex 程序路径在 Electron 用户配置目录 location.json 中保存。

## Codex 集成

主进程通过本机 `codex app-server --listen stdio://` 接入 Codex。每段对话有独立工作目录。应用将用户选定的材料交给 Codex 处理，可在对话中预览和保存生成文件。应用请求使用会话工作目录、可写沙箱和关闭工具网络访问的设置。

## 许可证

Workspace 源码采用 [MIT 许可证](./LICENSE)。第三方组件按各自的许可证分发。
