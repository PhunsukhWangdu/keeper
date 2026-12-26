[![Keeper · 看见改动之外的代码。本地代码审查。](docs/cover-zh.png)](https://phunsukhwangdu.github.io/keeper/?lang=zh)

Keeper 帮你在本地用 AI 审查代码变更。它找出改动范围之外的关联代码，再对照修改前后的 Git 版本逐条核实审查意见里引用的代码。

[**互动演示**](https://phunsukhwangdu.github.io/keeper/?lang=zh#demo)　·　[安装与试跑](#安装与试跑)　·　[21 秒视频](https://phunsukhwangdu.github.io/keeper/keeper-zh.mp4)　·　[English video](https://phunsukhwangdu.github.io/keeper/keeper-en.mp4)　·　[**English**](README.md)

https://github.com/user-attachments/assets/3203e307-ad92-4000-92ce-dd84b7c33851

## 同一个任务，两种答案

任务只有一项依赖，而且已经完成。队列显示**已就绪**，面板却显示**未就绪**。这次只改了面板，为什么两边对不上？

Keeper 从 `dashboard.py` 第 5 行被删掉的调用，追到了 `scheduling.py` 第 1 行的函数定义。把它们放在一起，差别就清楚了。

| 代码位置 | 它判断的是什么？ | 结果 |
| --- | --- | --- |
| 队列 · 未改动 | 所有依赖都完成了吗？ | 是 |
| 面板 · 改法 A | 依赖列表为空吗？ | 否 |
| 面板 · 改法 B | 所有依赖都完成了吗？ | 是 |

[把改法 A 换成 B](https://phunsukhwangdu.github.io/keeper/?lang=zh#demo)，再把空位调成零。任务依然就绪，只是暂时不能派发。

视频和演示回放的是[合成项目](fixtures/k01.py)在 6 组输入、3 个 Git 版本上的实测结果。Keeper 找出关联代码并核对引用，审查者判断行为是否正确。[下载原版离线演示](https://github.com/PhunsukhWangdu/keeper/raw/refs/heads/main/docs/demo.html)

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
| 正式交付前检查草稿 | [用 `preflight RUN < draft.json`](OPERATIONS.md#交付前检查草稿) 核对每条发现自己的引文，保留一次正式回传的机会 |
| 过几天才发现漏报 | 用 `feedback` 关联原审查，哪怕当时零发现。用 `replay` 重新检查固定材料 |

引用全对，仍可能少了决定结果的一步。用 `preflight RUN --format prompt < draft.json` 让审查者在原快照上补查，最终只提交一次。这是可选流程，可能增加一次模型调用。[实战与盲测结果](docs/p13.md)

[复制给 Codex 的完整指令](OPERATIONS.md#当前-codex-对话提示词)包含回答回传、原文核对和报告生成。提示和回传涉及代码，工作区快照、引用与反馈可能保存在仓库外的 `~/.keeper`。按项目授权决定哪些内容可交给模型。

用 `rsi diagnose RUN` 查看每个发现用了哪些初始材料，哪些证据靠补查取得。[如何读懂复盘结果](REFERENCE.md#p50--复盘引用)

**复查时把原来的依据改丢了吗？** 补上取整规则，却删掉调用它的入口，仍然证明不了派车数量。交稿前可[对照两份普通回答](OPERATIONS.md#对照草稿和终稿)。Keeper 按原快照核对增删，审查者判断换掉的证据能否证明同一件事。[试验结果](docs/p16.md) · [只给原会话发变化摘要](docs/p17.md)

**哪一行决定了结果？** 7 人坐 6 座车，为什么只派了一辆？从返回值往回找，可能要查另一个文件里的取整规则。交稿前用 [`preflight RUN --backtrack < draft.json`](OPERATIONS.md#从结果往回查) 找线索，再逐行核实。[两组盲测](docs/p15.md)没能证明稳定改善，按需试用。

**别人只看这一条的引文，能推出同样的结果吗？** [让独立复核者只看这条说法和引文](OPERATIONS.md#只让复核者看一条发现)，把疑问交还原审查者查证。每条会多一次复核，按需使用。[实测和限制](docs/p14.md)

## 让一次漏报帮助下一个项目

试用 `--lesson lifecycle:interrupt:trace`，从改动入口多查一层，对比写入前后分别中断，下次读取有什么不同。用 `rsi learn` 在原项目核对一次漏报，只把查法带到新项目。[首轮盲测](docs/p7.md)多保留了一条严重发现，也多了一条误报，默认不启用。[复盘操作](OPERATIONS.md#让一次漏报帮助另一个项目)

柜台确认三张地图，重启后打印队列却排了四张。用 [P8 的双进程样例](docs/p8.md)复现，再用 [RSI 复盘](OPERATIONS.md#判断是否需要多查)核对问题出在哪一步。三份历史审查中，`edits` 和实验性的 `flow` 都把能看到的历史引用从 26 处提高到 48 处，后者多查了一轮也没多找到历史引用。默认保持不变。

**老问题还在，交付算完成了吗？** 试用 `--lesson scope:contrast`，把两种输入代入新旧代码，核对承诺是否兑现，再追究什么时候引入。用 `node dist/cli.js revisit RUN --repo "$project"` 在原快照上请另一位审查者核实疑问。[实际结果](docs/p9.md) · [操作步骤](OPERATIONS.md#核对交付承诺)

**说出了后果，为什么没报错？** 确认漏报后，可以[从原观察复盘](OPERATIONS.md#从原观察复盘)。同一个目标答了两次，报告分开显示每条原话和它引用的证据。共享同一项目库的客户端请一起升级。[P10 试验记录](docs/p10.md)

## 当前边界

在审查命令中加 `--goal '恢复任务后不能重复收费'`，可重复指定多个目标。即使零发现，报告也会逐项说明看到了什么、什么仍没核实。

**让 Keeper 找行号。** 默认仍要求行号。用 `--citation quote` 时，审查者选定修改前或修改后、文件和整行原文。相同代码出现多次时，用相邻整行区分。Keeper 在固定版本中定位。无法唯一确定、原文不符或主动给错行号，引用都不会通过。

**引用全对，结论也可能错。** 试用 `--citation id`，审查者只选编号，Keeper 还原路径、版本、行号和整行原文。每条发现先列为待确认。可请另一个会话[独立核实因果](OPERATIONS.md#用编号引用和独立复核)。[四个新项目的盲测](docs/p11.md)中，两种方式各有 2 个问题得到充分支持，编号组还漏掉了一项严重问题的关键依据。默认不变。

**证据能追到用户看到的结果吗？** 看到订单漏存了一个选择，还不能断言会多印一张。试用 [`--lesson scope:chain`](OPERATIONS.md#把一条发现追到用户结果)，从原要求追到同一笔订单的打印队列。独立复核发现断点后，可以在原快照上接着查。[四个新项目](docs/p12.md)中，原引文足以支撑的问题从 0 个增至 2 个，两份报告都还有未核实项。仅手动试用。

[跨项目盲测](docs/p6.md) · [上轮结果](docs/p5.md) · [在自己的项目上做对照](OPERATIONS.md#把定位交给-keeper)

- **0.17.0 可用于本地只读审查。** Python、JavaScript、TypeScript 默认支持一跳关联检索。动态调用、别名和截断部分仍需补查。零发现不代表验收通过，Keeper 不自动拦截提交。
- **中途停止的试验也能留下教训。** [审查 Keeper 自己](SELF-REVIEW.md)时，我们发现一个已知会漏查的方案，换一批题后又能获批。0.4.1 在终验和批准前都会重查已测的严重案例。日常审查默认沿用原规则。曾用旧版选过方法，请先看[升级说明](OPERATIONS.md#从早期-p4-试验提交升级)。

[命令参考与验证记录](REFERENCE.md) · [操作手册](OPERATIONS.md) · [架构设计](Keeper.md) · [独立验收提示词](ACCEPTANCE.md) · [反馈脱敏案例](https://github.com/PhunsukhWangdu/keeper/issues/new/choose)
