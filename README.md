# Keeper

**让 AI 看到这次提交没改、却决定行为的代码。**

Keeper brings unchanged code into AI review and checks each citation against the original Git snapshots.

[**在线体验**](https://phunsukhwangdu.github.io/keeper/#demo) · [English](README.en.md) · [在本地试跑](#安装与试跑) · [Codex 提示词](OPERATIONS.md#当前-codex-对话提示词) · [Keeper 自审实录](SELF-REVIEW.md)

一次重构删掉了面板对公共函数的调用。队列还在用原规则，面板自己写了一份。等依赖全部完成，**队列说就绪，面板却说还得等**。只看这次改动，很容易漏掉两个入口的分歧。

[![从 dashboard.py 第 5 行被删除的 is_ready 调用，追到未改动的 scheduling.py 第 1 行。点击体验](docs/trace.svg)](https://phunsukhwangdu.github.io/keeper/#demo)

Keeper 从修改前的调用追到未修改的定义，把两处代码交给你正在用的 AI。审查者用同一个输入对照两处行为，Keeper 再核对引用的快照、路径、行号和原文，保存报告供日后回放。

在[互动演示](https://phunsukhwangdu.github.io/keeper/#demo)里选「依赖已完成 · 无空位」，再切换改法 A 和 B。空位会影响能否派发，任务本身的就绪状态应该一样。[离线下载](https://github.com/PhunsukhWangdu/keeper/raw/refs/heads/main/docs/demo.html) · [合成项目与独立行为判据](fixtures/k01.py)

## 安装与试跑

准备 Node.js 24、npm 和 Git 2.35+。合成样例另需 Python 3.9+。以下命令在 Bash 中运行。

```bash
git clone https://github.com/PhunsukhWangdu/keeper.git
cd keeper
npm ci
npm run build

sample="$(mktemp -d)/repo"
python3 fixtures/k01.py --repo "$sample"
node dist/cli.js review --repo "$sample" --base main --head variant-0 --contract README.md
```

先看 `related`。应该能从 `dashboard.py:5` 找到 `scheduling.py:1`。把 `variant-0` 换成 `variant-1` 再比较。命令展示取证结果，页面上的 6 组输入 × 3 个版本来自样例运行。模型仍需判断规则是否一致。

## 用在自己的项目

在 Keeper 目录执行，替换目标路径。普通审查只读 Git 项目，无需额外模型 API。先预览范围和缺口，确认哪些材料可以交给当前对话。

```bash
project=/path/to/your/repository
node dist/cli.js review --repo "$project" --worktree --mode daily
node dist/cli.js review --repo "$project" --worktree --mode daily --format prompt
```

| 你想检查什么 | 怎么用 |
| --- | --- |
| 提交前只看已暂存内容 | 把 `--worktree` 换成 `--staged`。看 `changes[].modes` 就能发现脚本丢了执行权限 |
| 工作区新增文件 | 先看 `local.omitted`，只对允许纳入的文件逐个加 `--include 相对路径` |
| 一个任务分了好几次提交 | 开工前用 `plan --intent` 记下目标，完工用 `review --task` 对照整个任务 |
| 过几天才发现漏报 | 用 `feedback` 关联原审查，哪怕当时零发现。用 `replay` 重新检查固定材料 |

[复制给 Codex 的完整指令](OPERATIONS.md#当前-codex-对话提示词)包含回答回传、原文核对和报告生成。提示和回传涉及代码，工作区快照、引用与反馈可能保存在仓库外的 `~/.keeper`。按项目授权决定哪些内容可交给模型。

## 当前边界

- **0.4.1 可用于本地只读审查。** Python、JavaScript、TypeScript 支持一跳关联检索。动态调用、别名和截断部分仍需补查。零发现不代表验收通过，Keeper 不自动拦截提交。
- **中途停止的试验也能留下教训。** [审查 Keeper 自己](SELF-REVIEW.md)时，我们发现一个已知会漏查的方案，换一批题后又能获批。0.4.1 在终验和批准前都会重查已测的严重案例。日常审查默认沿用原规则。曾用旧版选过方法，请先看[升级说明](OPERATIONS.md#从早期-p4-试验提交升级)。

[命令参考与验证记录](REFERENCE.md) · [操作手册](OPERATIONS.md) · [架构设计](Keeper.md) · [独立验收提示词](ACCEPTANCE.md) · [反馈脱敏案例](https://github.com/PhunsukhWangdu/keeper/issues/new/choose)
