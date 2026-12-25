# Orca 协作版双级隔离工具

用于官方发布新版后的协作分支同步，默认不修改已安装的官方 Orca、本机协作版 profile、快捷方式或正在运行的窗口。

## 1. 轻量隔离（现在可用）

脚本：`Invoke-LightIsolatedRelease.ps1`。它在独立 Git worktree 中获取上游 tag、合并协作分支、安装依赖、构建 CLI/桌面、运行核心回归测试，并写入独立 manifest。

```powershell
powershell -ExecutionPolicy Bypass -File .\config\fork-isolation\Invoke-LightIsolatedRelease.ps1 `
  -UpstreamTag v1.4.323
```

可选参数：`-PlanOnly` 只打印计划；`-SkipInstall`、`-SkipBuild`、`-SkipTests` 用于分段；`-RemoveAfter` 完成后移除临时 worktree。

输出位于 `D:\Users\xjin1\orca\isolation\artifacts\<tag>-<时间>\manifest.json`，工作树位于 `D:\Users\xjin1\orca\isolation\worktrees`。脚本不会运行安装器、改快捷方式、停止进程或上传 GitHub。编译仍会使用宿主 CPU、内存、磁盘。

已在本机用 `v1.4.322` 实际演练 worktree 创建、manifest 写入与清理，主工作树和运行中的 Orca 未受影响。

## 2. 完整隔离（Windows Sandbox）

准备文件：`New-OrcaSandbox.ps1`、`Enable-WindowsSandbox.ps1`、`windows-sandbox\sandbox-entry.ps1`。

当前本机状态：Windows 11 专业工作站版，虚拟化平台已存在；但 `WindowsSandbox.exe` 尚未安装，当前会话无管理员权限，因此完整隔离配置已生成但**尚未实际启动验证**。

### 一次性启用（需要管理员同意并重启）

在管理员 PowerShell 中运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\config\fork-isolation\Enable-WindowsSandbox.ps1
```

然后重启 Windows。该脚本只请求启用 `Containers-DisposableClientVM` 可选功能，不自动重启。

### 生成/启动沙盒任务

```powershell
powershell -ExecutionPolicy Bypass -File .\config\fork-isolation\New-OrcaSandbox.ps1 `
  -UpstreamTag v1.4.323 -InstallerPath D:\path\to\Orca-Enhanced-Setup-v1.4.323.exe -Launch
```

`-InstallerPath` 可选；提供时会把候选安装器复制到隔离共享输入目录，沙盒内静默安装并用一次性 profile 启动窗口做 GUI 冒烟测试。生成的 `.wsb` 禁用剪贴板、音频、视频、打印机重定向与 vGPU，只映射 `D:\Users\xjin1\orca\isolation\sandbox-share`。

沙盒启动后自动：
1. 在一次性 Windows Sandbox 内下载 Node 24 与 MinGit。
2. 安装 pnpm，克隆协作分支。
3. 调用轻量隔离脚本完成上游 tag 合并、依赖安装、构建和测试。
4. 若有候选安装器，在沙盒内静默安装、启动「Orca 协作版」并检查窗口响应。
5. 将 manifest、日志、结果写入共享 `output` 目录；关闭沙盒即丢弃虚拟机状态。

## 边界

- 轻量隔离保护程序、profile、快捷方式和窗口，但共享宿主 CPU/内存/磁盘。
- 完整隔离依赖 Windows Sandbox 功能与重启；当前未在本机执行 GUI 验证。
- 两种脚本都不自动上传 GitHub 或部署到宿主；发布/本机部署仍是单独显式步骤。
- 不复制私人 profile、凭据或真实群聊数据进沙盒。

## Windows Sandbox 故障排查

- `0x80073b08`（文件类型无效）在部分 Windows 11 版本上由 `<MemoryInMB>` 字段触发；生成器已移除该字段，使用系统默认内存。
- 容器内默认桌面账号是 `WDAGUtilityAccount`；映射目录和 LogonCommand 必须使用 `C:\Users\WDAGUtilityAccount\Desktop\share`，不要改成宿主用户名。
- 若 Sandbox 曾报错并留下旧的“Windows 沙盒”窗口，先关闭所有沙盒窗口或重启 Windows，再重新运行生成器；残留的受保护 UI 进程可能让后续实例停在后台而不执行登录命令。
