# Muse Glimmer IQ2_XXS 本机实验端点

本实验 profile 使用社区 GGUF `NANI-Nithin/Muse-Glimmer-30B-GGUF` 的固定 revision，不改变 Bonsai 或 Strata 的权重与运行时。部署脚本只下载一份纯文本 GGUF 和官方 llama.cpp Windows CUDA 12.4 runtime；不会下载 `mmproj`、DFlash、Qwen、BF16 或其他 Muse 量化。

| 项目 | 固定值 |
| --- | --- |
| profile | `local:muse-glimmer-iq2-xxs` |
| API model | `muse-glimmer-30b-iq2-xxs` |
| endpoint | `http://127.0.0.1:8082/v1` |
| weight | `Muse-Glimmer-30B-IQ2_XXS.gguf` |
| weight bytes | `7,955,169,408`（约 7.41 GiB） |
| weight SHA-256 | `2e45e0543b9fb9a724763966e4ed3198f74d7071f68ce2473285f381e9c99739` |
| context / slots | 8192 / 1 |
| runtime | upstream llama.cpp `b11635`, Windows CUDA 12.4 |

在远程 `D:\LumaFlow` 中执行：

```powershell
Set-Location D:\LumaFlow
.\scripts\setup-muse.ps1
.\scripts\start-muse.ps1
```

日常切换要经过单模型租约：

```powershell
.\scripts\select-local-model.ps1 -Profile muse
.\scripts\select-local-model.ps1 -Profile configured
```

`setup-muse.ps1` 会把 Muse profile 合并到本机 `.local-data\local-models.json`，保留已有 Bonsai、Strata 与其他条目。网站进程还需把 `local:muse-glimmer-iq2-xxs` 放入 `LLM_VISIBLE_PROFILES`，才能在模型菜单显示；它不会自动成为默认模型。

llama.cpp 的 Muse 支持包括 `muse-glimmer` 架构与 ATEM 工具调用解析；本项目仍把该端点标为实验状态。完成权重校验和 `/health`、`/v1/models` 只能证明服务已加载，真实中文回答、工具回执、峰值 RAM/VRAM 与 Work 任务完成率必须在目标电脑上分别验收。IQ2_XXS 的量化质量不等同于官方 BF16/Q4 指标。

来源：

- [固定 GGUF 文件树与 LFS 元数据](https://huggingface.co/api/models/NANI-Nithin/Muse-Glimmer-30B-GGUF/tree/41bbbd5e5a815ad2274f9a123b80777eb462c8d2?recursive=true)
- [量化作者 README](https://huggingface.co/NANI-Nithin/Muse-Glimmer-30B-GGUF)
- [Meta llama.cpp 部署说明（ATEM/tool calling）](https://github.com/meta-models/meta-oss-cookbook/blob/main/inference-server/llama-cpp.md)
- [llama.cpp b11635 CUDA 12.4 Windows release](https://github.com/ggml-org/llama.cpp/releases/tag/b11635)
