<h1 align="center">Orca-增强版-多agent协作</h1>

<p align="center"><strong>Orca Enhanced - Multi-Agent Collaboration · v1.4.322</strong></p>

<p align="center">
  <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases/latest"><img src="https://img.shields.io/github/v/release/xjin1070/orca-enhanced-multi-agent?label=%E4%B8%8B%E8%BD%BD%20Release&color=08C" alt="下载 Release" /></a>
  <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/tree/poc/bot-group-enhanced"><img src="https://img.shields.io/badge/source-poc%2Fbot--group--enhanced-08C" alt="增强版源码" /></a>
  <img src="https://img.shields.io/badge/license-MIT-08C" alt="License: MIT" />
</p>

> 基于 StablyAI Orca `v1.4.322` 的社区增强分支。下载由本仓库 Release 提供，不是官方 Orca 安装包；源码与许可证归属见文末。

## 下载 / Download

**入口：<a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases/latest">Orca-增强版-多agent协作 Releases</a>**

- `Orca-Enhanced-v1.4.322-win-x64-portable.zip`：干净便携版，解压后运行 `Start-Orca-Enhanced.cmd`。启动器提供私有 profile 和独立的「Orca 协作版」身份。
- `Orca-Enhanced-Setup-v1.4.322.exe`：原生 NSIS 安装器，按用户安装到 `%LOCALAPPDATA%\Programs\Orca-Enhanced`，无需管理员权限。未签名，Windows 可能提示未知发布者。
- 每个资产附带 `.sha256` 校验文件。
- 协作版与官方 Orca 可以并存：原版显示 `Orca`，协作版显示 `Orca 协作版`，使用独立 profile、窗口标题与 AppUserModelId。

## 增强内容

- **Agent 协作面板**：独立 Bot／协作组分区，右侧实时状态、折叠／精简／详细视图，可随时展开新手引导。
- **运行模式**：自由讨论、主 Agent 统筹、成员自主认领、并行评比、严格省流；输入框上方状态胶囊和发送动作对齐输入区边缘。
- **快捷模型面板**：可搜索模型、提供商上报的思考档位与原生滑块；每张 Agent 卡片可停止当前回合、重置上下文。
- **上下文图标**：Agent 卡片显示用量环形图标和数据库图标；高占用时变色提醒。
- **群任务池**：SQLite 持久化、加权进度、原子 revision 冲突校验、后端长轮询与 Bot 自助任务命令。可在群聊窗口内拖动，拖到右侧区域合并，也可拖回任意位置；支持固定、边框缩放和内部滚动。
- **群公告**：版本化、右侧置顶、附件落盘路径、首次投递与显式确认。
- **公开协作卡**：独立于私有 SOUL.md，保存公开职责、技能与可选公开目录；按群首次投递，也可用 `orca bot cards` 读取。
- **输出文件卡片**：纯渲染端将正文相对文件名匹配到本轮工具记录中的真实本地绝对路径，过滤 URL／路由与无对应路径的名称。
- **稳定身份**：协作版通过 `--orca-collab-identity` 使用独立窗口标题、托盘提示与 AppUserModelId。

## 当前边界

- 协作模式和严格省流仍包含前端提示词约定；群任务、公告与公开协作卡已持久化后端并按群隔离，但不是完整 OS 级群沙箱。
- 任务池领取与状态更新需 Agent 显式调用对应命令；不会自动为每个任务启动执行回合。
- 输出文件卡片是路径匹配，不是实时文件系统校验；仅出现目录而无完整文件路径时保守隐藏。
- 模型、思考档位、上下文用量由各 Agent 提供商实际上报的数据决定。
- 本轮 Windows x64 构建已验证；macOS 打包未在本轮验证。

## 分支与来源

- 开发及默认分支：[poc/bot-group-enhanced](https://github.com/xjin1070/orca-enhanced-multi-agent)。
- 当前版本合并自上游 `v1.4.322`，保留完整上游源码、MIT 许可证和原作者署名。
- 上游源码：[StablyAI Orca](https://github.com/stablyai/orca)。
- 本仓库不包含任何第三方增强插件代码或个人运行配置。

## 许可

沿用上游 [MIT License](LICENSE)。Orca 及原项目素材版权归原作者所有；增强分支的修改以同样许可提供。
