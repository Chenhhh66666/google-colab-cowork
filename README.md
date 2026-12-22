# Google Colab Cowork（Orca 插件）

Google Colab Cowork 是面向创作者与 AI 开发者的 **Orca 原生侧边栏工作台 + Agent 协作套件**，把 **Google Colab 多账号算力调度**、**Google Drive 模型库存储** 与 **本地多目录产出预览** 打通成一套「装完就会用」的闭环工作流。

> [!WARNING]
> **使用前必读：Google Colab 本地磁盘是临时的！**
> Colab 实例的本地磁盘（例如 `/content`）会在超时、断开或停机后**彻底清空且不可找回**。**绝不要**把模型权重、LoRA、Checkpoint 或重要产出只留在 Colab 机器里！

## 核心理念：三段式持久化分工

| 角色 | 放什么 | 最佳实践 |
|---|---|---|
| **1. Google Drive 模型库** | 基础大模型、LoRA、VAE、Text Encoder、Checkpoint 等大文件 | 统一归档在绑定的 Drive 文件夹（如 `AIGC_Models`）；Colab 运行时挂载读取，训练出新权重**立即回存 Drive** |
| **2. Google Colab（纯算力执行器）** | 训练脚本、推理任务、批量渲染 | 只借算力不存资产；按性价比选型（CPU High-RAM / T4 / L4 / A100），任务结束并确认产物已回传后**立刻关机释放并核对 CU 余额** |
| **3. 本地多产出目录** | 成片、图片、音频、训练日志、交付文档 | 停机前及时下载回传到插件配置的本地目录（重要成果可在 Drive 同步留底）；回传后侧边栏**自动聚合预览/播放** |

## 核心功能一览

- **Colab 多账号算力管理**：
  - 主卡片展示所有**已启用账号**的合计 CU 余额、预计剩余时长与正在运行的会话。
  - **单账号独立启停开关**：每个账号右侧均有开关（持久化到插件设置）；停用后保留配置但**完全跳过余额与会话拉取**，不浪费请求，重新开启后即时恢复。
  - **面板内快捷添加账号与授权**：在账号列表下方点击「+ 添加新账号」即可填写别名、标签、邮箱备注，支持一键启用插件内置 `tools/colabx.py` 并直接唤起交互式 OAuth 授权终端，支持安全移除与重复别名校验。
- **Google Drive 模型库与存储配额**：
  - 展示账号总存储已用 / 总配额、模型库合计大小、分目录占用与文件列表，内置节流（配额 10 分钟 / 列表 5 分钟）与 429/403 限流自动冷却。
  - 支持在面板中**一键初始化标准模型子目录**（`diffusion_models`、`text_encoders`、`loras`、`vae`、`checkpoints`）。
- **本地工作区多目录 & 可配置展示条数**：
  - 支持**配置多个本地产出物文件夹**（Windows / macOS / Linux 支持系统原生多选目录弹窗，也支持手动输入路径与自定义标签），每个目录可独立开关启用/停用或移除，跨目录统一扫描聚合。
  - **100% 向后兼容旧版单目录配置**（`localRoot` 自动兼容读取，无缝升级）。
  - **最近产出与任务条数可配置**：支持在面板与设置中调节展示条数（预设 `24 / 50 / 100 / 200` 或自定义 `5–200`）；内置**按分类保底扫描池**，避免某类文件（如批量生成数百张图片）把视频、音频、记录、文档挤出筛选窗口。
  - 图像、GIF、视频与音频支持缩略图与面板内点击放大预览/播放，也可一键调用系统默认应用打开。
- **内置 Agent 协作能力（MCP + 配套 Skills + 通用 CLI）**：
  - 随插件自动贡献 **`colab-cowork` MCP 服务器**（Orca 设置 → MCP 服务器 → `From plugins` 直接启用），让 Orca 里的 Agent 自动获得查额度、选卡训练、挂载 Drive 模型库、下载产物、强制停机核账、管理 Drive 模型库的能力。
  - 内置 2 个标准配套 Agent Skills（`skills/colab-training-cowork/SKILL.md` 与 `skills/drive-model-library/SKILL.md`），在面板「快速上手与训练指南」或命令面板可**一键安装**到 `~/.agents/skills/`。
  - 面板内自带「快速上手与 Colab 训练指南」（首次零配置时自动展开，配置好后默认折叠），内置本机环境自动检测与可复制的一句话示范指令。

---

## 安装

要求 Orca `>= 1.4.276`，支持 Windows / macOS / Linux。

### 1. 安装前置工具（仅首次使用 Colab 功能需要）

```bash
pip install google-colab-cli keyring
```

> 说明：`google-colab-cli` 是 Google 官方 Colab CLI；`keyring` 用于将多账号 OAuth 令牌安全保存在系统凭据管理器（Windows 凭据管理器 / macOS Keychain / Linux Secret Service），绝不以明文存入代码或配置文件。

### 2. 安装插件到 Orca

```bash
# 方式一：从 GitHub 仓库安装
orca plugin install Chenhhh66666/google-colab-cowork

# 方式二：下载源码后，在插件目录外从本地文件夹安装
orca plugin install /path/to/google-colab-cowork
# 首次安装需要审批权限，按 CLI 提示附带指纹重试：
orca plugin install /path/to/google-colab-cowork --approve <fingerprint>
```

开发模式加载：

```bash
orca plugin dev load /path/to/google-colab-cowork --approve <fingerprint>
orca plugin open local.google-colab-cowork --panel google-colab-cowork
```

插件仅申请最小权限 `settings:own`（读写自身设置），以 `trusted-worker` 模式在本机运行。

---

## 首次配置流程（3 分钟上手）

安装并打开右侧边栏 **Colab Cowork** 面板后，零配置状态下会自动展开「快速上手与 Colab 训练指南」：

1. **添加并登录 Colab 账号**：
   - 点击 Colab 卡片内的「添加首个 Colab 账号」（或展开「账号管理 → + 添加新账号」）。
   - 填写账号别名（如 `demo-acc1`）、可选标签与邮箱备注；默认勾选「自动启用插件内置 `tools/colabx.py`」。
   - 点击「保存并启动授权」，在弹出的终端中打开 OAuth 链接并粘贴授权码，完成后点面板「刷新」即可看到实时 CU 余额。
   - 重复添加第 2、第 3 个账号；每个账号右侧开关可随时停用或重新启用。
2. **绑定 Google Drive 模型库**：
   - 在 Google Drive 中新建一个模型库文件夹（例如 `AIGC_Models`），复制浏览器地址栏 `folders/` 后面的文件夹 ID。
   - 打开 **Orca 设置 → 插件 → Google Colab Cowork**，填入 `driveFolderId`（以及可选的 `driveFolderName`、`shareNote`）。
   - 如需显示账号总存储配额及上传超过 550 KB 的大模型文件，可额外配置 `gdrive` 可执行文件路径（`gdrivePath`）并在终端完成 `gdrive` 登录。
   - 回到面板展开「模型库与配额明细」，点击「初始化标准子目录」即可自动建好 `diffusion_models / text_encoders / loras / vae / checkpoints`。
3. **配置本地多产出目录与展示条数**：
   - 展开「本地工作区（多目录管理）」，点击「选择文件夹（可多选）」添加你的产出文件夹（例如 `~/AIGC-Outputs`、`~/MediaExports`），或点「手动输入路径」添加。
   - 展开「最近产出与任务」，按需切换显示条数上限（`24 / 50 / 100 / 200` 或自定义 `5–200`）。
4. **开启 MCP 与配套 Skills，让 Orca 直接替你干活**：
   - 在 **Orca 设置 → MCP 服务器 → From plugins** 启用 `colab-cowork`。
   - 在面板「快速上手与训练指南」点击「一键安装配套 Skills」（或在命令面板运行 `Google Colab Cowork: 安装配套 Agent Skills`）。

---

## 让 Orca 用 Colab 训练 & Drive 存模型（实战示例）

配置完成后，直接用自然语言对 Orca 对话即可：

### 示例 1：Colab 训练闭环（挂载模型库 → 训练 → 回存模型 → 下载产物 → 自动关机核账）

> 「先查我已启用的 Colab 账号余额，挑最划算且空闲的账号开一台 T4 并挂载 Drive 模型库跑 `train.py`；新权重存回 Drive 模型库的 `loras` 目录，最终成片和日志下载到我配置的本地产出目录，完成后立刻停机并汇报本次消耗与剩余 CU。」

底层自动执行的等效命令（也可在终端直接调用，加 `--dry-run` 可预演计划不花 CU）：

```bash
python -B tools/cowork.py run-job train.py \
  --gpu T4 \
  --mount-drive \
  --download /content/outputs/preview.mp4 \
  --download /content/outputs/train.log
```

在你的训练脚本 `train.py` 中直接读取环境变量 `COLAB_DRIVE_MODEL_DIR` 即可访问已挂载的 Drive 模型库：

```python
import os, shutil
from pathlib import Path

MODEL_ROOT = Path(os.environ.get("COLAB_DRIVE_MODEL_DIR", "/content/drive/MyDrive/AIGC_Models"))
base_ckpt = MODEL_ROOT / "checkpoints" / "base_model.safetensors"

# 训练产出新 LoRA 后立刻写入 Drive，避免实例停机清空
out_lora = MODEL_ROOT / "loras" / "my_style_v1.safetensors"
out_lora.parent.mkdir(parents=True, exist_ok=True)
shutil.copy2("/content/work/my_style_v1.safetensors", out_lora)
```

### 示例 2：把本地模型/LoRA 存进 Google Drive 模型库

> 「把我本地的 `my_style_v1.safetensors` 上传到 Google Drive 模型库的 `loras` 子目录，并汇报当前模型库占用和账号剩余空间。」

等效 CLI 命令：

```bash
python -B tools/cowork.py drive-init
python -B tools/cowork.py drive-upload ./my_style_v1.safetensors --subfolder loras
python -B tools/cowork.py drive-list --subfolder loras
```

### 示例 3：环境自检与紧急停机

```bash
python -B tools/cowork.py doctor
python -B tools/cowork.py status
python -B tools/cowork.py stop --account demo-acc1 --all
```

---

## 设置项参考

全部设置均在 **Orca 设置 → 插件 → Google Colab Cowork** 中按人填写，源码中不含任何个人信息：

| 设置项 | 类型 | 说明 | 默认值 |
|---|---|---|---|
| `colabxPath` | string | `colabx.py` 完整路径（面板添加账号时可一键启用内置 `tools/colabx.py`） | 空 |
| `colabAccounts` | string | 兼容旧版：逗号分隔账号别名（如 `demo-acc1,demo-acc2`） | 空 |
| `colabAccountsConfig` | string | 结构化账号列表 JSON（含 `alias / label / email / enabled / driver`，面板自动维护） | 空 |
| `pythonCommand` | string | 运行 `colabx.py` 与 `cowork.py` 的 Python 命令 | `python` |
| `gdrivePath` | string | 可选，`gdrive` 可执行文件路径（用于总存储配额与大体积模型上传） | 空 |
| `orcaCommand` | string | Orca CLI 命令（Windows 默认自动查找安装路径） | `orca` |
| `driveFolderId` | string | Google Drive 模型库文件夹 ID | 空 |
| `driveFolderName` | string | 模型库显示名称（同时用于 Colab 挂载路径拼接） | `模型库` |
| `driveSubfolders` | string | 逗号分隔的标准模型子目录名 | `diffusion_models,text_encoders,loras,vae,checkpoints` |
| `localRoot` | string | 兼容旧版：单个本地工作区路径（当 `localRoots` 留空时自动沿用） | 空 |
| `localRoots` | string | 多目录产出物配置（JSON 数组或换行/分号分隔路径，面板自动维护） | 空 |
| `localProjects` | string | 可选，逗号分隔限定扫描的子项目文件夹名 | 空 |
| `recentLimit` | integer | 「最近产出与任务」展示条数上限（`5–200`） | `24` |
| `shareNote` | string | 可选，显示在 Drive 卡片明细中的共享备注 | 空 |

---

## 隐私、缓存与安全

- **零个人信息**：仓库源码、默认配置、测试与文档均不含任何真实邮箱、本机用户名、个人目录或令牌。
- **凭据不落盘到插件**：OAuth 令牌仅保存在系统凭据管理器；缓存与非敏感运行配置镜像写入用户缓存目录，**绝不写入插件目录**（确保 Orca 内容校验稳定通过）：
  - Windows：`%LOCALAPPDATA%\google-colab-cowork\`（`cache.json`、`runtime-config.json`）
  - macOS：`~/Library/Caches/google-colab-cowork/`
  - Linux：`$XDG_CACHE_HOME/google-colab-cowork/` 或 `~/.cache/google-colab-cowork/`
- **预览安全边界**：面板媒体预览仅允许读取已启用本地目录内的图像/音视频文件，拒绝符号链接逃逸，单文件上限 200 MiB，分块读取且不上传。

## 常见问题排查

1. **提示找不到 `colab` 或 `keyring`**：执行 `pip install google-colab-cli keyring`，再在插件设置确认 `pythonCommand` 指向安装了依赖的 Python 解释器。
2. **新增账号显示「待登录」**：点击该账号旁的「授权」按钮（或在终端运行 `python -B tools/colabx.py login <别名>`）完成浏览器 OAuth，然后点击面板「刷新」。
3. **上传大模型提示超过 550 KB 限制**：`orca drive upload` 仅适用于小文件；大体积 `.safetensors` / `.ckpt` 请在设置配置 `gdrivePath`（并完成 `gdrive` 登录），或使用 `cowork_colab_run` 开启 `mount_drive: true` 直接写入挂载后的 Drive 模型库。
4. **Drive 显示限流（429 / 403）**：插件会自动保留上次成功值并进入冷却期（配额 15 分钟 / 列表 10 分钟），等待冷却结束后自动恢复，无需反复点击刷新。
5. **想清空缓存**：删除用户缓存目录下的 `google-colab-cowork/cache.json` 即可。

## 开发与验证

插件无构建步骤，修改代码后可在源码目录运行：

```bash
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

## 目录结构

```text
orca-plugin.json                        插件清单（面板、命令、MCP 服务器、设置项）
src/worker.ts                           worker：设置读写、多账号开关与授权、多目录、Drive、自检与 Skills 安装
src/config.ts                           设置解析、多账号与多目录向后兼容转换
src/local.ts                            多目录本地扫描与分类保底池聚合
src/dialog.ts                           跨平台系统原生目录选择器（Windows/macOS/Linux）
src/preview.ts                          多目录本地媒体分块预览与系统默认应用打开
src/cache.ts                            快照缓存（字段白名单）
src/snapshot-service.ts                 缓存优先 + 后台刷新服务
src/presentation.ts                     余额/时长/分类聚合计算
src/machines.ts                         Colab 硬件规格表
src/protocol.ts                         共享类型与 panel↔worker 协议
src/panel.html / panel.js / panel.css   侧边栏 HTML 面板
tools/colabx.py                         多账号 Colab CLI 包装脚本
tools/cowork.py                         Colab 训练闭环与 Drive 模型库通用 CLI
tools/mcp-server.mjs                    零依赖 stdio MCP 服务器（colab-cowork）
skills/colab-training-cowork/SKILL.md   配套 Skill：Colab 算力调度与训练闭环
skills/drive-model-library/SKILL.md     配套 Skill：Google Drive 模型库存储与同步
```
