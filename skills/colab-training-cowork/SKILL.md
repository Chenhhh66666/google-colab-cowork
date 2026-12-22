---
name: colab-training-cowork
description: Use when the user asks Orca to run model training, inference, rendering, or Python scripts on Google Colab using the Google Colab Cowork plugin, check enabled Colab accounts and CU balances, or enforce auto-shutdown and post-run billing verification.
---

# Colab 算力调度与训练闭环（Google Colab Cowork）

本 Skill 配套 **Google Colab Cowork** 插件使用，自动读取插件导出的非敏感运行配置（`runtime-config.json`），严格遵守用户在侧边栏面板中设置的**单账号启停开关**、**Google Drive 模型库**与**本地多产出目录**。

> [!WARNING]
> **Colab 临时磁盘红线（使用前必读）**
> Google Colab 实例的本地磁盘（包括 `/content`）是**临时存储**——实例超时、断开或停机后数据会**全部清空**，不可找回！
> **严禁**将模型权重、LoRA、Checkpoint 或最终产出只留在 Colab 机器内。

## 三段式持久化分工（核心工作流）

1. **Google Drive 模型库（长期存放模型与大依赖）**：
   - 基础大模型、LoRA、VAE、Text Encoder、Checkpoint 统一存放在已绑定的 Drive 模型库目录。
   - Colab 运行时通过 `--mount-drive` 挂载到 `/content/drive`，训练脚本通过环境变量 `COLAB_DRIVE_MODEL_DIR` 读取模型，并在产出新 Checkpoint / LoRA 时**立刻写回 Drive 模型库**。
2. **本地产出物目录（保存最终成果与日志）**：
   - 训练日志、成片、图片、音频、评估报告等最终产物，必须在**停机之前**通过 `--download` 回传到插件配置的本地产出目录（重要产物建议同时备份一份到 Drive）。
   - 回传后，侧边栏「最近产出与任务」会自动扫描并支持直接预览播放。
3. **Colab 仅作纯算力执行器（跑完必关机核账）**：
   - 执行前先查已启用账号的 CU 余额与活跃实例，优先挑余额充足且空闲的启用账号；**绝不擅自调用已停用账号**。
   - 按性价比选型：CPU 剪辑/预处理优先 `CPU + --high-mem`；常规推理/微调优先 `T4` 或 `L4`；仅显存刚需 >24 GB 或用户明确指定时才用 `A100 / G4 / H100` 并提前说明高费率。
   - 保持默认 `auto_stop`（不传 `--keep`），即使脚本报错也要在 `finally` 中释放实例，跑完后立即核对并汇报：**使用账号、本次消耗 CU、最新剩余余额、本地/Drive 产物路径**。

## 优先调用插件内置 MCP 工具（`colab-cowork`）

在 Orca **设置 → MCP 服务器 → From plugins** 启用 `colab-cowork` 后，直接调用：

1. `cowork_doctor` — 检查 Python、`google-colab-cli`、`keyring`、已启用账号、Drive 模型库和本地目录是否就绪。
2. `cowork_colab_usage` — 查询所有**已启用** Colab 账号的实时 CU 余额、消耗速率与活跃实例。
3. `cowork_colab_run` — 一站式执行训练/推理闭环：
   - 传 `script`、`gpu`（如 `T4`/`L4`/`A100`）或 `high_mem: true`、`mount_drive: true`、`upload`、`download`（回传到本地产出目录）；
   - 先用 `dry_run: true` 可预览执行计划且不花 CU；
   - 默认自动停机并在结束后返回 `balanceBefore`、`balanceAfter`、`cuConsumed` 与 `downloadedFiles`。
4. `cowork_colab_stop` — 手动停止指定会话或 `--all` 全部实例，杜绝后台空转烧额度。

## CLI 兜底调用（`tools/cowork.py`）

若当前对话未启用 MCP，可直接调用插件内的通用 CLI（始终带 `-B` 防止在插件目录写入字节码）：

```bash
python -B "<plugin-dir>/tools/cowork.py" doctor
python -B "<plugin-dir>/tools/cowork.py" status
python -B "<plugin-dir>/tools/cowork.py" run-job train.py --gpu T4 --mount-drive --download /content/result.mp4
python -B "<plugin-dir>/tools/cowork.py" stop --account demo-acc1 --all
```

## 标准执行步骤（给 Agent 的操作清单）

1. 先调 `cowork_colab_usage` 确认已启用账号余额与空闲情况；若全停用或未登录，提示用户在侧边栏打开开关或完成授权。
2. 确认脚本把模型读写指向 `os.environ["COLAB_DRIVE_MODEL_DIR"]`，把最终产物输出到明确路径（如 `/content/outputs/...`）。
3. 调用 `cowork_colab_run`（带 `mount_drive: true` 和 `download: [...]`，不传 `keep: true`）。
4. 确认本地回传文件存在且大小正常、实例已停机（`autoStopped: true`），向用户汇报产物路径与 CU 账单。
5. 绝不读取、打印或复制任何 OAuth 令牌（所有令牌均保存在系统凭据管理器中）。
