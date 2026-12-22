---
name: drive-model-library
description: Use when the user asks Orca to organize, upload, list, initialize, or mount models, LoRAs, checkpoints, VAEs, or large weights in the Google Drive model library configured in Google Colab Cowork.
---

# Google Drive 模型库存储与同步（Google Colab Cowork）

本 Skill 配套 **Google Colab Cowork** 插件使用，负责管理用户在插件设置中绑定的 Google Drive 模型库文件夹（`driveFolderId` / `driveFolderName` / `driveSubfolders`），实现「Drive 长期存模型 + Colab 按需挂载读取 + 本地存最终成果」的三段式协作。

> [!WARNING]
> **为什么模型必须存 Google Drive 而不是 Colab 本地磁盘？**
> Google Colab 的 `/content` 是临时磁盘，实例断开或释放即清空；重复从公网下载数十 GB 权重既慢又烧算力时长。将基础模型、LoRA、VAE、Checkpoint 归档到 Drive 模型库后，任何已启用的 Colab 账号都可在运行时直接挂载复用。

## 推荐目录结构

插件默认维护以下模型子目录（可在设置 `driveSubfolders` 中自定义）：

- `diffusion_models/` — 主扩散模型 / DiT / UNet 权重
- `text_encoders/` — CLIP / T5 / Qwen 等文本编码器
- `loras/` — 训练好的 LoRA 与风格微调权重
- `vae/` — VAE 解码器权重
- `checkpoints/` — 完整 Checkpoint 或训练断点存档

## 优先调用插件内置 MCP 工具（`colab-cowork`）

1. `cowork_drive_list` — 查看配置的 Drive 模型库文件列表与分目录占用（可传 `subfolder`，如 `loras`）。
2. `cowork_drive_init` — 在绑定的 Drive 文件夹内一键创建缺失的标准子目录。
3. `cowork_drive_upload` — 将本地模型 / LoRA / 配置文件上传到模型库或指定子目录：
   - 大于 550 KB 的权重文件自动走用户配置的 `gdrive` CLI；
   - 小于等于 550 KB 的配置/索引文件可走 `orca drive upload`；
   - 若未配置 `gdrive` 且文件过大，会给出清晰配置指引或改用 Colab 挂载直写方案。

## CLI 兜底调用（`tools/cowork.py`）

```bash
python -B "<plugin-dir>/tools/cowork.py" drive-init
python -B "<plugin-dir>/tools/cowork.py" drive-list --subfolder loras
python -B "<plugin-dir>/tools/cowork.py" drive-upload ./my_lora.safetensors --subfolder loras
python -B "<plugin-dir>/tools/cowork.py" drive-snippet
```

## 在 Colab 中挂载与同步模型库

1. 使用 `cowork_colab_run` 时开启 `mount_drive: true`，运行时会将 Google Drive 挂载至 `/content/drive`，并注入环境变量 `COLAB_DRIVE_MODEL_DIR=/content/drive/MyDrive/<模型库名称>`。
2. 训练脚本中读取基础模型与回存新 LoRA / Checkpoint 示例：

```python
import os, shutil
from pathlib import Path

MODEL_ROOT = Path(os.environ.get("COLAB_DRIVE_MODEL_DIR", "/content/drive/MyDrive/AIGC_Models"))
base_model = MODEL_ROOT / "checkpoints" / "base_model.safetensors"
# 训练产出新 LoRA 后立即回存到 Drive，防止 Colab 停机丢失
target = MODEL_ROOT / "loras" / "trained_lora_v1.safetensors"
target.parent.mkdir(parents=True, exist_ok=True)
shutil.copy2("/content/output/trained_lora_v1.safetensors", target)
```

## 空间与限流守卫

1. **避免触碰 Google Drive API 限流**：不要在循环中高频调用 `drive-list` 或 `quota`；侧边栏插件内置配额 10 分钟 / 文件列表 5 分钟节流与 429/403 自动冷却。
2. **上传前检查剩余配额**：上传大型 Checkpoint 前先核对账号总存储剩余空间与回收站占用，及时清理废弃中间权重。
3. **共享说明**：若多 Colab 账号共用同一个模型库，可将主账号的 Drive 模型库文件夹共享给其他 Colab 账号（添加到「我的云端硬盘」快捷方式或对应共享路径），在插件设置 `shareNote` 中备注共享对象即可。
