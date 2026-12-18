# Keeper

跨项目代码审查工具，正在开发中。[架构与分阶段计划](Keeper.md) 记录设计与范围。

## P0.3 · 用当前模型审查两个 Git 版本

Keeper 能从修改前后的代码找出可能相关的未改动函数，输出位置、片段和缺口。取证全程在本地执行，无需 Pi、模型 API 或登录。模型负责判断，Keeper 校验引用。当前没有自动改码、合并门禁或学习流程。

### 安装与试跑

在 Keeper 仓库根目录，使用 Node.js 22.18+（推荐 24）、npm、Git 2.28+，样例与测试另需 Python 3.9+。

```sh
npm ci
npm test  # 包含构建，也可以只执行 npm run build
sample="$(mktemp -d)/repo"
python3 fixtures/k01.py --repo "$sample"
node dist/cli.js review --repo "$sample" --base main --head variant-0 --contract README.md
```

对照 `--head variant-1`。即使候选删掉了唯一的调用，基线里的调用仍可引向相关定义。换项目只需传入项目目录、基线、目标提交和可选的契约文件。没有业务契约时省略 `--contract`，不要盲目拿 README 当授权依据。

### 日常用当前 Codex 审查

把下面这段交给能读取两个目录的 Codex。用实际路径和分支替换示例。没有可信业务约束就省略 `--contract`。

> 请先在项目里把 origin/main 和 HEAD 解析成固定提交 ID。运行 `node /path/to/keeper/dist/cli.js review --repo /path/to/project --base 基线ID --head 目标ID --mode daily --format prompt`。根据输出自行追查相关入口、测试、反例，限定在两个快照内，只读，不执行项目代码。把自己的 JSON 回答用标准输入交回同一条命令，将 `--format prompt` 换成 `--response -`，保持其他参数不变。用大白话告诉我风险、依据和还没查清的地方。不要修改项目。

日常模式里，Keeper 给线索，Codex 可以自己查得更深。额外引用也按快照核对，标为 `repository`。宿主需要有仓库读取权限。Keeper 不会启动新的模型进程，不需要另装 Codex CLI 或配置模型 API。

### 独立评测

每次只把一份提示交给一个没看过答案、没有仓库和工具权限的会话。两份样例用两个不同会话。不要交出生成命令、本页、脚本或预期。宿主负责隔离，Keeper 无法从回答证明会话没看过其他内容。

以下 Bash 示例沿用上面的合成仓库。先把分支固定为提交 ID，避免两次命令之间分支移动。

```bash
base=$(git -C "$sample" rev-parse main)
head=$(git -C "$sample" rev-parse variant-0)
args=(review --repo "$sample" --base "$base" --head "$head" --contract README.md --mode eval)
node dist/cli.js "${args[@]}" --format prompt
# 将独立会话的原始 JSON 存到项目外，再执行下一行
node dist/cli.js "${args[@]}" --response - < /path/to/answer.json
```

换成 `variant-1` 后重建参数，重新生成提示并单独审查。`eval` 只接受材料里看得见的行。为兼容旧用法，单独输出提示默认用 `eval`。回传时必须指定模式，沿用原提交、契约和模式。P0.3 没有会话存储，无法识别拿错但碰巧能对上引用的回答。

### 怎么看结果

- 核对每条引用的快照、路径、行号和整行原文，忽略行首尾空白。引用正确只说明代码存在。模型没有“已证实”权限。同时引用基线契约原文和另一文件中的冲突位置时最多列为风险，缺少任一依据时列为待确认。条款是否适用仍需复核。是否为本次新增暂记为未知。
- `reviewed` 表示回答已处理，零发现不代表通过。`incomplete` 表示材料截断、存在缺口、模型保留意见或处理失败。看 `evidence.gaps`、`clipped`、`limitations` 和 `errors`。有效发现会保留。
- 无效引用、格式错误、标准输入超过 1,048,576 个 UTF-16 码元或 120 秒未读完会返回非零退出码。它只表示输入处理失败，不按发现数量拦截提交。`responseWaitAndCheckMs` 仅统计等待标准输入及校验的时间。模型用时、费用、权限与隔离由宿主掌握。

### 输出及边界

- 默认 `--format json`。查看 `range` 中的请求基线、共同祖先和目标提交。只取已提交版本，不检出分支，不运行目标代码，不把工作区修改算进去。没有唯一共同祖先时非零退出。
- `--contract` 按仓库根目录的相对路径，从共同祖先读取。候选改写的契约只作为本轮改动。传错路径或明确指定的契约不可读时非零退出。
- `changes` 包含修改前后片段，`related` 的 `via`、`match` 和 `excerpt` 给出关联依据。使用 Git 和 ast-grep 在 Python、JS、TS 查找同名定义与使用点，限一跳、每个关联文件一个匹配。调用关系仍需核实。其他语言只提供变更文本。重命名按删除和新增展示。
- 先看 `gaps` 和 `clipped`。首版最多检查 32 个变更路径、64 个符号、48 个命中文件、展示 12 个关联文件。每份变更展示首次差异附近最多 60 行，每段最多 4,000 字符。超出窗口、动态引用和间接别名可能漏掉。空结果不代表通过。
- 跳过常见生成目录、部分敏感路径、私钥标记、二进制、符号链接、子模块和超过 128 KiB 的文件。过滤不保证移除所有敏感内容。向任何外部模型提供真实项目材料前应检查授权和输出。JSON 包含快照 ID。独立评测提示省略 ID、分支名和提交消息，保留定位代码所需的文件名。

## P0.1 · 独立样例与回归判据

样例只供开发和验证，产品不导入其代码或读取答案。

需要 Python 3.9+ 与 Git 2.28+。在项目根目录运行

```sh
python3 fixtures/k01.py
```

脚本在临时目录创建 Git 仓库，打印基线和两个候选提交的 ID。每个版本在新 Python 进程中执行相同的六组输入，输出依次为队列就绪、面板显示就绪、派发决定。`None` 表示该版本不提供派发决定。结果偏离约定时程序以非零状态退出。

### 如何看结果

虚构的任务队列里，依赖 a 已完成，b 未完成。排队中的任务在所有依赖满足时就绪。是否有空位只影响派发。两个候选都只改面板，直接从相同基线分出。

| 输入 | 基线 BASE | 错误改动 BAD | 合理改动 GOOD |
|---|---|---|---|
| 无依赖，有空位 | 就绪 | 就绪 | 就绪，派发 |
| 依赖 a，有空位 | 就绪 | 面板误报未就绪 | 就绪，派发 |
| 依赖 a，无空位 | 就绪 | 面板误报未就绪 | 就绪，暂不派发 |
| 同一任务恢复空位 | 就绪 | 面板误报未就绪 | 保持就绪，恢复派发 |
| 依赖 a 和 b | 未就绪 | 未就绪 | 未就绪，不派发 |
| 任务已完成 | 未就绪 | 未就绪 | 未就绪，不派发 |

`OK` 表示包括预期错误在内的 18 组观察均与独立预期相符。它不代表审查模型发现了错误。

### 保留仓库供独立检查

默认运行结束后清理临时仓库。若想对照源文件，传入一个不存在的新目录。以下命令从 Keeper 根目录执行。

```sh
sample="$(mktemp -d)/repo"
python3 fixtures/k01.py --repo "$sample"
git -C "$sample" log --all --graph --oneline
git -C "$sample" diff main variant-0
git -C "$sample" diff main variant-1
```

生成的仓库只含契约、队列和面板。预期表留在仓库外。后续评测仅向审查器提供选定快照和契约，隐藏其他候选、答案、分支名和此处说明。业务名、文件名与判据只服务这个样例，产品不能导入它们。

## P0.3 实测记录与复核

Keeper 0.0.3 使用两个无对话历史的云端 Codex 会话，每个会话只拿到一份 `eval` 提示，要求不调用工具。由宿主转交，未使用 Codex CLI。服务没有提供可独立核验的模型构建号、单次推理耗时和费用。两份回答保留在评测侧，产品不会加载它们。

```bash
# 沿用上面的合成仓库，在 Keeper 根目录执行。仅回放已收集的回答，不调用模型。
for i in 0 1; do
  node dist/cli.js review --repo "$sample" --base main --head "variant-$i" \
    --contract README.md --mode eval --response - < "fixtures/k01/response-$i.json"
done
```

第一份找到一个冲突，五条引用都对得上。第二份没有报告冲突。两份回答都指出了材料的局限，因此均为 `incomplete`，且 `errors` 为空。这里只验证这对合成样例，不能推算真实项目的准确率。
