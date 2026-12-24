<h1 align="center">Orca-增强版-多agent协作</h1>

<p align="center"><strong>Orca Enhanced - Multi-Agent Collaboration</strong></p>

<p align="center">
  <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases/latest"><img src="https://img.shields.io/github/v/release/xjin1070/orca-enhanced-multi-agent?label=%E4%B8%8B%E8%BD%BD%20Release&color=08C" alt="下载 Release" /></a>
  <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/stargazers"><img src="https://img.shields.io/github/stars/xjin1070/orca-enhanced-multi-agent?label=%E2%98%85&color=08C" alt="GitHub stars" /></a>
  <img src="https://img.shields.io/badge/license-MIT-08C" alt="License: MIT" />
</p>

<p align="center"><strong>中文下载</strong> · <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases/latest">下载最新 Release</a> · <a href="https://github.com/xjin1070/orca-enhanced-multi-agent/tree/poc/bot-group-enhanced">浏览增强版源码</a></p>

> 基于 StablyAI Orca 的社区增强分支。当前下载由本仓库的 Release 提供，不是官方 Orca 安装包；源码与许可证归属见文末。

## 下载 / Download

**下载入口：<a href="https://github.com/xjin1070/orca-enhanced-multi-agent/releases/latest">Orca-增强版-多agent协作 Releases</a>**

当前 Release 为 **源码发布**。在 Release 页面展开 **Assets**，下载 `Source code (zip)` 或 `Source code (tar.gz)`。本仓库暂未上传预编译安装器。

## 增强内容

- **Agent 协作面板**：独立 Bot／协作组分区，可折叠预览；长输出收起，成品文件卡片与易读文件大小。
- **运行模式**：自由讨论、主 Agent 统筹、成员自主认领、并行评比、严格省流；模式决定底部发送动作。
- **严格省流**：选定单一执行 Agent、定向发送、精简约束；属于提示词策略，不是硬性预算或后端沙箱。
- **Agent 卡片**：实时状态、任务分配、折叠／精简／详细、点击卡片自适应切换、总控一键设置全部。
- **快捷模型面板**：可搜索模型，支持显示提供商上报的思考档位并调整。
- **会话控制**：停止当前 Agent 回合、手动重置上下文；两者职责独立。
- **新手教程**：11 步交互引导，Bots 标题栏「＋ → 新手引导」可随时重放。
- **Agy 原生工作风格**：通过 ACP 会话元数据追加简短工作风格，仅对通过本分支新开的会话生效。

## 当前边界

协作模式和严格省流目前是**前端工作流原型**，任务分配与状态来自界面发送动作及成员会话活动，不是持久化后端任务调度器；没有原子认领锁、成果验收或独立工作区隔离。模型与思考档位能力由各 Agent 提供商实际暴露的选项决定。

## 分支与更新

- 开发及默认分支：[poc/bot-group-enhanced](https://github.com/xjin1070/orca-enhanced-multi-agent)
- 已包含完整上游源码与增强提交；保留 MIT 许可证和原作者署名。
- 上游源码：[StablyAI Orca](https://github.com/stablyai/orca)。
- 本仓库不包含任何第三方增强插件代码或个人运行配置。

## 许可

沿用上游 [MIT License](LICENSE)。Orca 及原项目素材版权归原作者所有；增强分支的修改以同样许可提供。
