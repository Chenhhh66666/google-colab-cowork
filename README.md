<div align="center">

# ☁️ Google Colab Cowork

### 🚀 Orca 原生侧边栏算力工作台 × Agent 训练与模型库协作套件

**把 Google Colab 多账号算力调度、Google Drive 模型库存储与本地多目录产出预览，整合成一套「装完即会用、跑完自动停机核账」的开源闭环工作流。**

<p>
  <img src="https://img.shields.io/badge/Version-v1.4.2-4f7cff?style=flat-square&logo=github" alt="Version v1.4.2" />
  <img src="https://img.shields.io/badge/Orca-%E2%89%A5%201.4.276-6366f1?style=flat-square" alt="Orca >= 1.4.276" />
  <img src="https://img.shields.io/badge/MCP-Built--in%20(7%20Tools)-10b981?style=flat-square" alt="MCP Built-in" />
  <img src="https://img.shields.io/badge/Agent%20Skills-%C3%972%20Bundled-f59e0b?style=flat-square" alt="Agent Skills x2" />
  <img src="https://img.shields.io/badge/Platform-Win%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square" alt="Cross Platform" />
  <img src="https://img.shields.io/badge/Privacy-Zero%20Hardcoding-22c55e?style=flat-square" alt="Zero Hardcoding" />
</p>

<p>
  <a href="#-核心亮点">✨ 核心亮点</a> ·
  <a href="#-核心避坑与三段式持久化架构">🚨 临时盘避坑</a> ·
  <a href="#-核心功能与界面一览">🖼️ 界面一览</a> ·
  <a href="#-3-分钟快速上手">⚡ 快速安装</a> ·
  <a href="#-内置-mcp-工具与配套-agent-skills">🤖 MCP &amp; Skills</a> ·
  <a href="#-装完直接复制给-orca-的示范指令">💬 一句话指令</a> ·
  <a href="#-设置项参考与常见排错-faq">❓ FAQ</a>
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <strong>🌙 暗色主题 · 紧凑总览态</strong><br/>
      <img src="docs/images/overview-dark.png" alt="Google Colab Cowork 暗色主题总览" width="360" />
    </td>
    <td align="center" width="50%">
      <strong>☀️ 浅色主题 · 清爽高对比</strong><br/>
      <img src="docs/images/overview-light.png" alt="Google Colab Cowork 浅色主题总览" width="360" />
    </td>
  </tr>
</table>

</div>

---

## ✨ 核心亮点

- 🎛️ **活跃会话独立常驻 & 账号管理紧凑分离**：Colab 卡片中「活跃会话」独立常驻直出（GPU/VRAM/状态/运行脚本一目了然），下方独立为紧凑「账号管理」折叠区；每账号独立开关，**停用即跳过拉取**，并支持面板内新增与一键 OAuth 授权。
- 🧠 **展开/折叠状态双保险持久化**：侧边栏各区块的展开/收起状态同步持久化到本地缓存（`localStorage` + 用户缓存目录 `ui-state.json`），切换到 Orca 其他面板再切回 100% 保持原有展开态。
- ☁️ **Google Drive 模型库治理**：实时查看账号总存储配额、模型库分目录占用与文件清单；支持**一键初始化标准模型子目录**（`diffusion_models / text_encoders / loras / vae / checkpoints`）；内置节流与 429/403 限流自动冷却。
- 📂 **本地多目录产出聚合 & 媒体内嵌预览**：跨平台系统**原生多选目录弹窗** + 手动输入双通道，每目录独立开关，100% 兼容旧版单目录配置；支持缩略图、图像/GIF 放大查看与音视频直接播放。
- 🎬 **展示条数自由调 + 五大分类保底防挤出**：支持 `24 / 50 / 100 / 200` 档位与 `5–200` 自定义上限；内置按类型保底扫描池，批量生成数百张图片时也不会把视频、音频、记录、文档挤出列表。
- 🤖 **真正「装完就会用」的 Agent 闭环**：随插件自带 **`colab-cowork` MCP 服务器（7 个工具）**、**2 个配套 Agent Skills**、通用编排 CLI（`tools/cowork.py`）以及零配置自动展开的新手引导与本机环境自检。

---

## 🚨 核心避坑与三段式持久化架构

> [!CAUTION]
> **使用前必读：Google Colab 本地磁盘是临时的！**
> Google Colab 实例的本地磁盘（包括 `/content`）会在**断连、空闲超时或停机释放后彻底清空且不可找回**。
> **绝不要**把基础大模型、LoRA、Checkpoint 或最终成果只留在 Colab 实例里！

本插件与配套 Skills 围绕 **「三段式持久化分工」** 设计，彻底杜绝丢权重与 GPU 空转烧额度：

```mermaid
flowchart LR
    Drive["☁️ Google Drive 模型库<br/>长期存放大模型 / LoRA / VAE / Checkpoint"]
    Colab["⚡ Google Colab 纯算力执行器<br/>选启用账号 · 按性价比选卡<br/>挂载 Drive 跑任务 · 跑完立刻停机核账"]
    Local["💾 本地多产出目录<br/>停机前回传成片 / 图像 / 音频 / 日志<br/>侧边栏自动聚合缩略预览"]

    Drive -->|"1. 运行时挂载只读/拉取<br/>COLAB_DRIVE_MODEL_DIR"| Colab
    Colab -->|"2. 新训练权重 / LoRA<br/>立即写回 Drive 持久化"| Drive
    Colab -->|"3. 停机前自动回传最终产物<br/>随后强制释放实例并核对 CU"| Local
```

| 阶段 | 负责角色 | 存放内容 | 最佳实践守卫 |
| :--- | :--- | :--- | :--- |
| **1️⃣ 模型持久化** | ☁️ **Google Drive 模型库** | 基础大模型、LoRA、VAE、Text Encoder、Checkpoint | 统一归档在绑定的 Drive 文件夹，训练新权重**立刻回存 Drive** |
| **2️⃣ 算力执行** | ⚡ **Google Colab（临时盘）** | 仅运行训练/推理/渲染脚本，**不存长期资产** | 按性价比选 `CPU High-RAM / T4 / L4 / A100`，结束或异常均 **`finally` 强制停机并核账** |
| **3️⃣ 成果交付** | 💾 **本地多产出目录** | 最终成片、渲染图、配音音频、训练日志、报告 | 停机前自动 `--download` 到本地目录（重要成果同步在 Drive 留底），面板直接预览 |

---

## 🖼️ 核心功能与界面一览

<table>
  <tr>
    <td valign="top" width="50%">
      <h3>🎛️ 1. 多账号管理 · 独立开关 &amp; 一键授权</h3>
      <ul>
        <li>🔄 <strong>逐账号独立开关</strong>：停用后保留配置但不发起任何余额/会话查询，开启即刻恢复。</li>
        <li>➕ <strong>面板内添加新账号</strong>：填别名、标签与邮箱备注，零配置可一键启用内置 <code>tools/colabx.py</code>。</li>
        <li>🔑 <strong>一键唤起 OAuth 终端</strong>：点击「保存并启动授权」自动弹出交互终端，并附可复制命令与安全移除。</li>
      </ul>
      <p align="center">
        <img src="docs/images/accounts-toggle-add.png" alt="多账号独立开关与添加新账号表单" width="340" />
      </p>
    </td>
    <td valign="top" width="50%">
      <h3>📂 2. 本地工作区 · 原生多选多目录管理</h3>
      <ul>
        <li>🗂️ <strong>系统原生多选目录</strong>：Windows（Win32 <code>IFileOpenDialog</code>）/ macOS / Linux 原生多选弹窗，同时支持手动输入路径与自定义标签。</li>
        <li>✅ <strong>单目录独立开关与容错</strong>：某个盘离线不影响其余目录，支持平铺产出目录扫描。</li>
        <li>♻️ <strong>100% 向后兼容</strong>：旧版单路径 <code>localRoot</code> 自动无缝承接。</li>
      </ul>
      <p align="center">
        <img src="docs/images/multiroots-picker.png" alt="本地多目录原生选择器与独立开关" width="340" />
      </p>
    </td>
  </tr>
  <tr>
    <td valign="top" width="50%">
      <h3>🎬 3. 最近产出与任务 · 条数自由调 &amp; 分类保底</h3>
      <ul>
        <li>🔢 <strong>显示条数可配置</strong>：面板与设置均可直接切换 <code>24 / 50 / 100 / 200</code> 或自定义 <code>5–200</code>。</li>
        <li>🛡️ <strong>五大分类保底扫描池</strong>：视频 / 图像 / 音频 / 记录 / 文档各自保底，单类大量新图不会挤出视频与音频。</li>
        <li>🏷️ <strong>来源标注 &amp; 面板内播放</strong>：多目录产出自动标注来源标签，点击媒体直接放大查看或播放。</li>
      </ul>
      <p align="center">
        <img src="docs/images/recent-limit-sources.png" alt="最近产出条数切换、分类保底与多来源标签" width="340" />
      </p>
    </td>
    <td valign="top" width="50%">
      <h3>🧭 4. 零配置新手引导 · 环境自检 &amp; Skills</h3>
      <ul>
        <li>👋 <strong>首次自动展开，配好自动折叠</strong>：无配置时优雅呈现新手引导与临时盘警告，配置完成后保持清爽紧凑。</li>
        <li>🩺 <strong>一键环境自检</strong>：实时检测 Python、<code>google-colab-cli</code>、<code>keyring</code>、账号、Drive 与目录就绪度。</li>
        <li>✨ <strong>一键安装配套 Skills</strong>：点击即同步 2 个标准 Agent Skills，并附 3 条可直接复制的示范指令。</li>
      </ul>
      <p align="center">
        <img src="docs/images/onboarding-guide.png" alt="零配置新手引导、临时盘警告与一键安装配套 Skills" width="340" />
      </p>
    </td>
  </tr>
</table>

---

## ⚡ 3 分钟快速上手

> 要求：**Orca `>= 1.4.276`**，支持 Windows / macOS / Linux。

### 第 1 步：安装前置 Python 依赖（使用 Colab 功能必需）

```bash
pip install google-colab-cli keyring
```

> 🔐 `google-colab-cli` 为 Google 官方 Colab CLI；`keyring` 将多账号 OAuth 令牌安全保存在系统凭据管理器（Windows Credential Manager / macOS Keychain / Linux Secret Service），绝不落盘明文。

### 第 2 步：安装插件到 Orca

```bash
# 推荐：从 GitHub 公开仓库直接安装
orca plugin install Chenhhh66666/google-colab-cowork

# 首次安装需按终端提示附带指纹审批最小权限（settings:own）：
orca plugin install Chenhhh66666/google-colab-cowork --approve <fingerprint>
```

### 第 3 步：打开右侧边栏完成 3 项绑定

1. **添加并登录 Colab 账号**：展开「账号管理与会话明细 → `+ 添加新账号`」，填别名（如 `demo-acc1`），勾选自动启用内置 `tools/colabx.py`，点击 **「保存并启动授权」** 完成浏览器 OAuth 后点「刷新」。
2. **绑定 Google Drive 模型库**：在 Google Drive 新建文件夹（如 `AIGC_Models`），复制浏览器地址栏 `folders/` 后的 ID，填入 **Orca 设置 → 插件 → Google Colab Cowork → `driveFolderId`**；回到面板展开「模型库与配额明细」点击 **「初始化标准子目录」**。
3. **选择本地产出文件夹**：展开「本地工作区（多目录管理）」，点 **「选择文件夹（可多选）」** 添加你的产出目录（如 `~/AIGC-Outputs`、`~/MediaExports`）。

### 第 4 步：开启内置 MCP & 一键安装配套 Skills

- 打开 **Orca 设置 → MCP 服务器 → `From plugins`**，开启 **`colab-cowork`**。
- 在右侧面板展开底部 **「快速上手与 Colab 训练指南」**，点击 **「✨ 一键安装配套 Skills」**（或命令面板执行 `Google Colab Cowork: 安装配套 Agent Skills`）。

---

## 🤖 内置 MCP 工具与配套 Agent Skills

本插件会在用户缓存目录自动同步一份非敏感的 `runtime-config.json`（与面板开关和目录实时联动），使内置 MCP 与 CLI 自动遵守你在侧边栏设置的**单账号开关、Drive 模型库和多产出目录**。

### 🛠️ 内置 `colab-cowork` MCP 工具清单（7 个）

| 工具名 | 功能说明 | 安全与成本守卫 |
| :--- | :--- | :--- |
| `🩺 cowork_doctor` | 检查 Python、`colab`、`keyring`、启用账号、Drive 模型库、`gdrive` 与本地目录 | 只读环境诊断 |
| `📊 cowork_colab_usage` | 查询所有**已启用** Colab 账号的实时 CU 余额、消耗速率与活跃实例 | 自动跳过已停用账号 |
| `🚀 cowork_colab_run` | 在已启用账号上跑训练/推理脚本（支持 `gpu/tpu/high_mem/mount_drive/upload/download/dry_run`） | **强制 `finally` 自动停机 + 前后 CU 核账** |
| `🛑 cowork_colab_stop` | 停止指定会话或 `--all` 全部实例，返回最新剩余 CU | 杜绝后台空转烧算力 |
| `📁 cowork_drive_list` | 列出配置的 Google Drive 模型库根目录或指定子目录文件 | 遵守 Drive 限流规范 |
| `🗂️ cowork_drive_init` | 在模型库内一键创建缺失的标准子目录（`loras / checkpoints / vae ...`） | 幂等跳过已有目录 |
| `⬆️ cowork_drive_upload` | 上传本地模型 / LoRA / Checkpoint 到模型库指定子目录 | 大文件走 `gdrive`，小文件走 `orca drive` |

### 📚 内置配套 Agent Skills（×2）

| Skill 名称 | 源码路径 | 职责范围 |
| :--- | :--- | :--- |
| 🎯 `colab-training-cowork` | `skills/colab-training-cowork/SKILL.md` | Colab 算力调度与训练闭环：临时盘警告、三段式分工、按性价比选卡、强制先回传再停机核账 |
| ☁️ `drive-model-library` | `skills/drive-model-library/SKILL.md` | Google Drive 模型库治理：目录分类归档、Colab 挂载与回存模板、大文件上传与限流保护 |

> 💡 **关于安装机制**：点击面板内「一键安装配套 Skills」即可将两套标准 `SKILL.md` 同步至 `~/.agents/skills/`，供 Orca / Claude / Codex / Antigravity 等 Agent 直接调用。

---

## 💬 装完直接复制给 Orca 的示范指令

### 🏋️ 场景 1：一键 Colab 训练闭环（选卡 → 挂模型库 → 写回权重 → 回传本地 → 停机核账）

```text
先查我已启用的 Colab 账号余额，挑最划算且空闲的账号开一台 T4 并挂载 Drive 模型库跑 train.py；
新权重写回 Drive 模型库的 loras 目录，最终成片和日志下载到本地产出目录，完成后立刻停机并汇报本次消耗与剩余 CU。
```

### 📦 场景 2：模型 / LoRA 归档入库

```text
把我本地的 style_lora.safetensors 上传到 Google Drive 模型库的 loras 子目录，并查看模型库各目录占用与账号剩余空间。
```

### 🩺 场景 3：环境巡检与性价比机型推荐

```text
运行 Colab Cowork 环境自检，汇报已启用 Colab 账号的剩余 CU、活跃实例、Drive 模型库和本地多目录状态，并推荐本次最划算的机型。
```

<details>
<summary>💻 查看等效 CLI 命令与 Colab 训练脚本挂载模板（点击展开）</summary>

#### 通用编排 CLI（`tools/cowork.py`，带 `-B` 防止在插件目录写入字节码）

```bash
# 环境自检 / 查看已启用账号与目录
python -B tools/cowork.py doctor
python -B tools/cowork.py status

# 预演训练计划（不启动实例、不消耗 CU）
python -B tools/cowork.py run-job train.py --gpu T4 --mount-drive --download /content/outputs/preview.mp4 --dry-run

# 实际运行并强制自动停机核账
python -B tools/cowork.py run-job train.py \
  --gpu T4 \
  --mount-drive \
  --download /content/outputs/preview.mp4 \
  --download /content/outputs/train.log

# Drive 模型库初始化与大文件上传
python -B tools/cowork.py drive-init
python -B tools/cowork.py drive-upload ./my_lora.safetensors --subfolder loras

# 紧急释放所有运行中实例
python -B tools/cowork.py stop --account demo-acc1 --all
```

#### 训练脚本中读取与回存 Drive 模型库模板

```python
import os, shutil
from pathlib import Path

MODEL_ROOT = Path(os.environ.get("COLAB_DRIVE_MODEL_DIR", "/content/drive/MyDrive/AIGC_Models"))
base_ckpt = MODEL_ROOT / "checkpoints" / "base_model.safetensors"

# ✅ 训练产出新 LoRA 后立刻写入 Drive，避免 Colab 停机清空临时盘
out_lora = MODEL_ROOT / "loras" / "my_style_v1.safetensors"
out_lora.parent.mkdir(parents=True, exist_ok=True)
shutil.copy2("/content/work/my_style_v1.safetensors", out_lora)
```

</details>

---

## 🔒 安全与隐私保障

- 🧹 **严格零硬编码**：源码、默认配置、文档、测试与配图均采用通用占位数据，不含任何真实邮箱、本机路径、用户名、Folder ID 或令牌。
- 🔑 **凭据只存系统凭据库**：OAuth 令牌由 `keyring` 保存在操作系统凭据管理器中，插件代码从不读取或落盘令牌明文。
- 🛡️ **不写插件安装目录**：快照缓存（`cache.json`）与非敏感运行镜像（`runtime-config.json`）统一保存在系统用户缓存目录（Windows `%LOCALAPPDATA%\google-colab-cowork\`、macOS `~/Library/Caches/google-colab-cowork/`、Linux `~/.cache/google-colab-cowork/`），确保 Orca 内容校验始终通过。
- 🖼️ **媒体预览边界保护**：面板媒体预览仅允许读取已启用本地目录内的图像/音视频文件，拒绝符号链接逃逸，单文件上限 200 MiB，本地分块读取且不上传。

---

## ⚙️ 设置项参考与常见排错 FAQ

<details>
<summary>⚙️ 点击展开：完整插件设置项一览（14 项，在 Orca 设置 → 插件 → Google Colab Cowork 中配置）</summary>

| 设置项 | 类型 | 说明 | 默认值 |
| :--- | :--- | :--- | :--- |
| `colabxPath` | `string` | `colabx.py` 完整路径（面板添加账号时可一键启用内置 `tools/colabx.py`） | 空 |
| `colabAccounts` | `string` | 兼容旧版：逗号分隔账号别名（如 `demo-acc1,demo-acc2`） | 空 |
| `colabAccountsConfig` | `string` | 结构化账号列表 JSON（含 `alias / label / email / enabled / driver`，面板自动维护） | 空 |
| `pythonCommand` | `string` | 运行 `colabx.py` 与 `cowork.py` 所用的 Python 命令 | `python` |
| `gdrivePath` | `string` | 可选，`gdrive` 可执行文件路径（用于账号总配额与 >550 KB 大模型上传） | 空 |
| `orcaCommand` | `string` | Orca CLI 命令（Windows 默认自动查找安装路径） | `orca` |
| `driveFolderId` | `string` | Google Drive 模型库文件夹 ID（地址栏 `folders/` 后字符） | 空 |
| `driveFolderName` | `string` | 模型库显示名称（同时用于 Colab 挂载路径拼接） | `模型库` |
| `driveSubfolders` | `string` | 逗号分隔的标准模型子目录名 | `diffusion_models,text_encoders,loras,vae,checkpoints` |
| `localRoot` | `string` | 兼容旧版：单本地工作区路径（`localRoots` 留空时自动沿用） | 空 |
| `localRoots` | `string` | 多目录产出物配置（JSON 数组或换行/分号分隔路径，面板自动维护） | 空 |
| `localProjects` | `string` | 可选，逗号分隔限定扫描的子项目文件夹名 | 空 |
| `recentLimit` | `integer` | 「最近产出与任务」展示条数上限（`5–200`） | `24` |
| `shareNote` | `string` | 可选，显示在 Drive 卡片明细中的一行共享备注 | 空 |

</details>

<details>
<summary>❓ 点击展开：常见问题与排错 FAQ</summary>

1. **提示找不到 `colab` 或 `keyring`**
   执行 `pip install google-colab-cli keyring`，并在插件设置确认 `pythonCommand` 指向安装了依赖的 Python 解释器。
2. **新增账号显示「待登录」**
   点击该账号旁的「🔑 授权」按钮（或在终端运行 `python -B tools/colabx.py login <别名>`）完成浏览器 OAuth，再点击面板右上角「刷新」。
3. **上传大模型提示超过 550 KB 限制**
   `orca drive upload` 仅适合小文件；大体积 `.safetensors` / `.ckpt` 请配置 `gdrivePath` 并完成 `gdrive` 登录，或通过 `cowork_colab_run` 开启 `mount_drive: true` 直接写入挂载后的 Drive 模型库。
4. **Drive 显示限流（429 / 403）**
   插件内置节流（配额 10 分钟 / 文件列表 5 分钟）与限流冷却（配额 15 分钟 / 列表 10 分钟），期间自动保留上次成功数据，等待冷却结束后恢复即可。
5. **想清空本地展示缓存**
   删除用户缓存目录下的 `google-colab-cowork/cache.json` 后重新打开面板即可。

</details>

<details>
<summary>📁 点击展开：仓库目录结构与本地开发验证命令</summary>

```text
orca-plugin.json                        插件清单（面板、命令、MCP 服务器、设置项）
src/worker.ts                           Worker：设置读写、多账号开关与授权、多目录、Drive、自检与 Skills 安装
src/config.ts                           设置解析、多账号与多目录向后兼容转换
src/local.ts                            多目录本地扫描与五大分类保底池聚合
src/dialog.ts                           跨平台系统原生多选目录弹窗（Win/macOS/Linux）
src/preview.ts                          多目录本地媒体分块预览与默认应用打开
src/cache.ts                            快照缓存（字段白名单）
src/snapshot-service.ts                 缓存优先 + 后台刷新服务
src/presentation.ts                     余额/时长/分类聚合计算
src/panel.html / panel.js / panel.css   侧边栏 HTML 面板
tools/colabx.py                         多账号 Colab CLI 包装脚本
tools/cowork.py                         Colab 训练闭环与 Drive 模型库通用编排 CLI
tools/mcp-server.mjs                    零依赖 stdio MCP 服务器（colab-cowork）
skills/colab-training-cowork/SKILL.md   配套 Skill：Colab 算力调度与训练闭环
skills/drive-model-library/SKILL.md     配套 Skill：Google Drive 模型库存储与同步
docs/images/                            脱敏面板演示截图（暗色/浅色/全状态）
```

插件无构建步骤，修改后可直接验证：

```bash
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
```

</details>
