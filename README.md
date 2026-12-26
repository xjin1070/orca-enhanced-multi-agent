<h1 align="center">Orca-增强版-多agent协作</h1>

<p align="center"><strong>Orca Enhanced - Multi-Agent Collaboration · v1.4.324-pre.1</strong></p>

<p align="center">
  <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases"><img src="https://img.shields.io/github/v/release/xjin1070/orca-enhanced-multi-agent?include_prereleases&label=%E4%B8%8B%E8%BD%BD%20Release&color=08C" alt="下载 Release" /></a>
  <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/tree/poc/bot-group-enhanced"><img src="https://img.shields.io/badge/source-poc%2Fbot--group--enhanced-08C" alt="增强版源码" /></a>
  <img src="https://img.shields.io/badge/license-MIT-08C" alt="License: MIT" />
</p>

> 基于 StablyAI Orca `v1.4.323` 的社区增强分支。当前源码版本为 `v1.4.324-pre.1`，已完成上游同步合并及本机 Windows x64 构建、部署验证。GitHub Release 的新安装包／便携包尚未上传；Releases 页面目前可下载的预发布资产对应此前的 `v1.4.323-pre.1`。本仓库构建不是官方 Orca 安装包；源码与许可证归属见文末。

## 下载 / Download

**入口：<a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases">Orca-增强版-多agent协作 Releases</a>**

当前 GitHub Releases 可下载的历史预发布资产：

- `Orca-Enhanced-v1.4.323-pre.1-win-x64-portable.zip`
- `Orca-Enhanced-Setup-v1.4.323-pre.1.exe`

`v1.4.324-pre.1` 已推送源码与标签，新的安装包／便携包尚未发布。

- 协作版与官方 Orca 可以并存：原版显示 `Orca`，协作版显示 `Orca 协作版`，使用独立 profile、窗口标题与 AppUserModelId。
- Windows 安装器由便携包封装，未做商业代码签名；首次运行可能显示 SmartScreen 提示。

## v1.4.324-pre.1 增强内容

- **提示词书架**：输入框底栏提供个人提示词库与当前群共享模板，支持新建、编辑、搜索、标签、置顶、删除、草稿快照保护和光标插入。
- **群聊协作模式**：自由讨论、主 Agent 统筹、成员自主认领、并行评比、严格省流；工作流栏与输入区、正文列宽保持一致。
- **群任务池**：SQLite 持久化、版本冲突校验、后端长轮询、Bot 自助创建／认领／回写命令；可拖动、固定、缩放并合并到右侧协作区，支持主题化下拉框与二次确认删除。
- **自动进度与主 Agent 派工**：统筹父任务按子任务权重自动汇总，子任务生命周期强制 0／≥95／100；提供主 Agent 创建子任务命令与提示词。人工纠偏通过重新发布需求，不再手动拖父任务进度。
- **真实运行状态**：Agent 卡片绿点、运行图标与实时计数绑定真实会话状态；主 Agent 最终回复和完成后高亮会同时提示任务池与输入区。
- **验收追加询问与定位**：待验收任务可向负责人追加询问，负责人在群内讨论、自主决策并上报主 Agent；主 Agent 可继续派发新任务。进度自动回传群聊，验收卡片显示摘要并可一键定位到负责人提交的具体回复。
- **群级暂停**：支持全局暂停 Bot，或仅在当前群聊暂停某个 Agent；头像与协作卡片同步显示「暂停中／本群暂停」。
- **主 Agent 最终汇总**：所有成员结束后在输入框上方持续显示主 Agent 最终输出，使用原生 Markdown 渲染、可收起、可定位原文并短暂高亮来源回合。
- **运行中任务导航**：只定位仍在运行的 Agent 任务，上下箭头在运行中回合间切换，已结束任务不作为目标。
- **群文件池**：汇集当前群 Agent 最终回复中明确交付的输出文件，支持去重、按来源排序、预览、复制路径、引用到输入框，以及在资源管理器中定位。
- **文件右键菜单**：Agent 回复下的输出文件卡片和群文件池文件行共享原生右键菜单，支持预览、资源管理器、复制路径／文件名、引用与定位来源回复。
- **可调正文宽度**：群聊正文列两侧提供可拖动把手，仅调整正文列宽度并持久化，不影响右侧协作栏；支持键盘微调和双击恢复默认。
- **群事项隔离**：群聊事项面板只显示当前群成员会话及其交接事项，不再提供跨群范围。
- **模型与会话控制**：可搜索模型面板、提供商上报的思考档位、上下文用量、停止回合与重置上下文；本地 Qwen 的可调思考档位取决于其 provider 实际声明的能力。
- **稳定身份**：协作版通过 `--orca-collab-identity` 使用独立窗口标题、托盘提示与 AppUserModelId。

## 当前边界

- 协作模式和严格省流仍包含前端提示词约定；群任务、模板、公告、公开协作卡与任务进度已持久化后端并按群隔离，但不是完整 OS 级群沙箱。
- 主 Agent 子任务写入、子任务进度上报仍依赖 Agent 调用对应 CLI；父任务自动汇总不依赖手动拖动。
- 群文件池只收录 Agent 最终回复中明确交付、可解析的输出文件，不扫描任意临时文件。
- 模型、思考档位、上下文用量由各 Agent 提供商实际上报的数据决定。
- 本轮已在 Windows x64 完成桌面端、渲染器与原生 CLI 的构建和本机部署验证；未上传新的 GitHub 安装器资产，macOS／Linux 打包未在本轮验证。

## 分支与来源

- 开发及默认分支：[poc/bot-group-enhanced](https://github.com/xjin1070/orca-enhanced-multi-agent)。
- 当前版本基于上游 `v1.4.323`，保留完整上游源码、MIT 许可证和原作者署名。
- 上游源码：[StablyAI Orca](https://github.com/stablyai/orca)。
- 本仓库不包含任何第三方增强插件代码或个人运行配置。

## 许可

沿用上游 [MIT License](LICENSE)。Orca 及原项目素材版权归原作者所有；增强分支的修改以同样许可提供。
