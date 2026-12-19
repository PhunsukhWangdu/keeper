# 当 Keeper 审查自己

## 0.4.1 修复复验

**同一个方案，换一批题，还能绕过上次的严重漏查吗？** 在复现实验中，两种先后顺序都被拦住了。

- 先在 A 轮测出严重漏查，立即停止。B 轮换题后仍要重查 A 的失败案例，终验不合格。
- 先让 B 轮取得资格，再让 A 轮暴露同一问题。此时批准 B，Keeper 会拒绝这次选用。A 未开封的题仍保留。

关键是分清两个时间点。材料一经预留就需要隔离，实际测过以后才有结果可供回归。[使用记录](src/ledger.ts)从项目已有的事件还原这两条时间线。[评分器](src/scoring.ts)和[验收要求](ACCEPTANCE.md)沿用修复前版本。

| 原报告 | 现在怎样工作 | 复验场景 |
| --- | --- | --- |
| F1 | 终验和批准都重查同一检查已测的严重正例 | 中断、反向审批和未开封的对照见上文 |
| F2 | 提示和报告列出 Git 文件模式变化 | 脚本正文没变，仍显示 `100755 → 100644` |
| F3 | 固定材料换模型时允许相同的检查子集 | 两个模拟适配器都关闭 `coupling` 可登记，摘要不同被拒 |
| F4 | 任务和 `audit` 在范围包含根提交时计入第一次修改 | 设置 `log.showRoot=false` 仍看到同一路径改了两次 |
| F5 | 旧来源、旁路、模型对照缺少指纹时，从原请求重建。按输入和已知事故组隔离 | 换编号或改用同组变体，已用题仍不能充当未见题。真正独立的材料可用 |
| F6 | 反馈按行核验，损坏单列。等待回答期间不显示后来才有的反馈 | 损坏一行，原文、回答和其他反馈可查。只有坏反馈不能启动试验 |
| F7 | `show` 直接查固定快照，和取证共用读取及排除规则 | 47 个未改调用文件，读取一个本地改动从 101 次 Git 调用降至 3 次 |
| F8 | 抽样只核验回答。反馈按运行编号建索引，投票时再核验双方 | 200 份回答、50,001 条合成反馈，抽样中位耗时从 1,172 ms 降至 134 ms |
| F9 | 工作区 `daily` 提示说明未纳入的文件数量，名称留在本地清单 | 一个未跟踪文件显示为 1 个，`eval` 不附带遗漏清单或数量 |

F7 是同一场景两次进程计数，仍需解析和核对本地快照。F8 在本机预热后各运行三次，反馈集中在同一条记录。只有一条反馈时，两版中位数均为 141 ms。不同规模和分布需要另测。

### 修完以后，再用 Keeper 查一遍

用稳定版和候选版分别针对同一段 Git 历史生成 `daily` 材料，沿用起点的 `Keeper.md`。开发会话追查并回传，两份结果用于核对工具行为。独立复核另行构造反例。

1. [首轮候选](https://github.com/PhunsukhWangdu/keeper/compare/ec02ca2...db2b53c)的每份报告有 4 项风险、1 项待确认。最严重的是两个变体已标明同组，旧客户端拿其中一个做模型对照，另一个仍能凭验证收益获批。现在按已知分组追查关联用途，具体得失仍逐题计算。另修复了早期提示回放、版本归属、符号链接模式和 Git 路径匹配环境。
2. [程序复验](https://github.com/PhunsukhWangdu/keeper/compare/ec02ca2...43fccab)覆盖 16 个变更路径。两次请求各取回 30 份修改前后的文件，逐字节对上 Git。两份报告都保留 30 条取证缺口，状态为 `incomplete`。契约和长文件有截断，关联检索有上限。
3. 这一轮还发现一处测试盲点。旧模型对照样本已被登记为验证题，单凭这一点就无法封存。在临时副本里故意忽略没有分组的旧模型对照，原样例仍通过。[单独构造仅做过旧对照的输入](https://github.com/PhunsukhWangdu/keeper/commit/f6a84051c079a5ef9bd8a28c7e0e762976044c41)后，故障副本失败，正常程序通过。

在含完整历史的仓库根目录，可以用以下命令复验。所有命令都使用临时归档和临时项目库。

```bash
(
  set -e
  work="$(mktemp -d)"
  export KEEPER_HOME="$work/data"
  for rev in 4095d5d f6a8405; do
    mkdir "$work/$rev"
    git archive "$rev" | tar -x -C "$work/$rev"
    (cd "$work/$rev" && npm ci && npm run build)
  done
  (cd "$work/f6a8405" && npm test && npm run fixture:rsi -- "$work/4095d5d/dist/cli.js")
  node "$work/f6a8405/dist/cli.js" review --base ec02ca2 --head 43fccab \
    --mode daily --contract Keeper.md --format prompt \
    --intent '复查 F1 至 F9 的根因、状态转换、跨版本回放、材料独立性、并发和边界。保留原审查标准。'
)
```

干净归档的 39 项测试、K01 的 18 组观察、任务、派生案例及跨版本 RSI 演练通过。偏好和适配器对照使用模拟回答。本次未重测容器、生产规模、跨平台或真实模型准确率。近似变体仍需宿主标组。旧选择不会自动撤销，旧材料缺失时请按[手册](OPERATIONS.md#从早期-p4-试验提交升级)恢复。

---

## 0.4.0 原始审查

**一次失败的试验，到底应该留下什么？**

我们用 Keeper 0.4.0 审查了从 [50ebc8f 到 f148903 的 23 次提交](https://github.com/PhunsukhWangdu/keeper/compare/50ebc8f...f148903)。在合成项目里，一个方法已被证明会漏掉重要检查。只要操作者在发现退化后停下来，下一轮它却能重新取得选用资格。

> 以下记录针对 0.4.0，当时建议暂停新的 RSI 方法选用。0.4.1 的处理见上文。

## F1 · 为什么失败后停止反而有风险

例子里的 `identity` 检查提醒模型核对身份字段。原方法能认出 `rack_key`。候选把触发条件改为只找 `serial`，能多查出 `batch_serial`，却漏掉 `rack_key`。

1. A 轮在验证组把 `rack_key` 标成严重正例。运行 `trial`，原方法 1 次命中，候选 0 次，已经记下 1 项严重漏查。
2. B 轮用同一候选，换成 `batch_serial` 做验证，另用 `serial_key` 做封存题。完成旁路对照，模拟偏好选择候选。
3. 只改变 A 轮停在哪一步。下表为隔离项目中的真实命令结果。两组人类偏好和批准均为模拟。

| A 轮停在哪里 | B 轮历史回归 | B 能否选用 | 再查 `rack_key` |
| --- | --- | --- | --- |
| 验证失败就停 | 0 行 | 模拟批准后成功 | 默认要求检查，选用后跳过 |
| 继续走完终验 | 2 行，包含上述严重漏查 | 拒绝 | 默认仍要求检查 |

对照组另有一道已开封的严重题。独立复核把那道题换成新旧都命中的普通题，只留下 `rack_key` 这一个差异，结论相同。又把顺序倒过来，先让 B 获得资格，随后 A 暴露退化并停止，B 仍然可以获批。

[旧架构约定](https://github.com/PhunsukhWangdu/keeper/blob/50ebc8f/Keeper.md#L248)要求持续复查原本能抓到的严重事故。[试验阶段](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/experiments.ts#L193-L199)已经实际测过开发和验证题，[回归收集](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/experiments.ts#L170-L181)却只挑走完终验的轮次。[终验和批准](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/experiments.ts#L210-L223)共用这个判断，所以核对两次也会漏掉。

建议按实际用过的材料确定回归范围。试验后保留已测的开发和验证严重正例，封存题等到真正开封后才参与。用两种执行顺序验收，确保待选方法在批准时也要面对新的严重反例。这个例子测量的是能否触发检查，无法推断模型最终会查出几个问题。

## Standards

独立架构复核提出两项风险及两条非阻断观察。按原复核顺序列出，编号对应 Keeper 原始报告。

| 编号 | 复核发现 | 证据和影响 |
| --- | --- | --- |
| F1 | 同一条严重回归规则在两个阶段都漏掉中断的试验 | 见上文。阶段结束与材料已经用过是两个独立事实 |
| F5 | 早期试验库升级后，旧材料可当作未见题 | [旧日志](https://github.com/PhunsukhWangdu/keeper/blob/4095d5d/src/experiments.ts#L83)缺少[新分组逻辑](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/experiments.ts#L35-L54)读取的材料指纹。用早期 CLI 做过模型对照，即使从未选版，升级后也能重新封存相同输入。另行复核了来源和旁路。全程使用新版则三类都会被拒绝 |
| F8 | 抽样读取了用不到的反馈 | [逐条装载审查](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/preferences.ts#L21-L22)会反复查反馈。合成库查询计划为 `SCAN feedback`，实际大库耗时未测 |
| F6 | 坏反馈扩大了读取失败范围 | 在临时库只损坏一条反馈。[统一读取](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/store.ts#L53-L62)导致 `show`、`report`、`observations` 一起失败，`runs` 仍列出已答。应保留校验，同时让未损坏的证据可查 |

## Spec

独立需求复核沿用基线的[审查场景](https://github.com/PhunsukhWangdu/keeper/blob/50ebc8f/Keeper.md#L43-L48)、[模型对照](https://github.com/PhunsukhWangdu/keeper/blob/50ebc8f/Keeper.md#L286)及[验收条件](https://github.com/PhunsukhWangdu/keeper/blob/50ebc8f/Keeper.md#L341)。

| 编号 | 复核发现 | 怎样重现 |
| --- | --- | --- |
| F1 | 验证时确认的严重漏查仍可能晋升 | 上述反例。偏好与人工批准都不能弥补这项遗漏 |
| F2 | 脚本丢失执行位，审查提示没有说明 | 在合成仓库对可执行脚本运行 `git add --chmod=-x start.py`。Git 显示 `100755 → 100644`，Keeper [识别到修改](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/evidence.ts#L45-L59)，但材料只有两份相同正文，缺口为空。重新检出后直接运行失败，解释器运行仍正常。暂用 `git diff --cached --summary` 补查 |
| F4 | Git 显示偏好改变任务历史 | 首次提交前开始任务，连改同一文件两次。`log.showRoot=false` 让[历史采集](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/tasks.ts#L14-L24)失去第一笔路径，任务和 `audit` 都漏掉重复修改。净差异仍在 |
| F3 | 固定方法换模型时，登记条件过严 | 两次 `eval` 输入摘要相同，适配器名不同，两边均关闭 `coupling`，仍被[试验输入条件](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/experiments.ts#L100-L115)拒绝。两边全开可以登记。此处使用模拟回答 |

## 补充实测

- **F7**　一个定义有 47 个未改的调用文件。连续两次[查看单个固定文件](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/cli.ts#L135-L140)，每次都启动 101 个 Git 进程，其中 96 个 `cat-file`。待测的是不同规模下的耗时和内存影响。
- **F9**　只新增未跟踪的 `b.py`。JSON 和报告会列出它，[工作区提示](https://github.com/PhunsukhWangdu/keeper/blob/f148903/src/review.ts#L10-L17)只说已纳入列表为空。建议让审查者知道还有多少文件未纳入。保持现有按需授权的范围。

## 如何复查

在有完整 Git 历史的 Keeper 仓库中执行。使用临时归档固定工具版本，项目记录放在临时目录。命令生成材料，完整审查还需审查者追查原文、构造反例并回传。

```bash
work="$(mktemp -d)"
mkdir "$work/tool"
git archive f148903 | tar -x -C "$work/tool"
(cd "$work/tool" && npm ci && npm run build)
cli="$work/tool/dist/cli.js"
export KEEPER_HOME="$work/data"
node "$cli" init --head f148903
node "$cli" audit --base 50ebc8f --head f148903 --focus '架构边界与长期审查可靠性，跨轮数据与审查范围'
node "$cli" review --base 50ebc8f --head f148903 --mode daily --format prompt \
  --contract Keeper.md --intent 'P0.4 至 P4 全项目架构复核，追查误报漏报、事实来源、生命周期中断、任务边界与可扩展性'
```

本轮读了 17 个生产模块、测试、文档和相关历史。原始报告为 `incomplete`，涵盖 32 个变更路径，列出 36 条取证缺口，包括截断和检索上限。6 项风险、3 项待确认，共 57 处引用原文核对成功，其中 24 处来自初始材料，33 处来自继续追查的固定快照。引用核验只能证明出处。独立审核员逐行核对了 57 处引用，并在合成项目复查 F1 至 F9。F7 和 F8 只验证了操作次数和查询计划。

归档构建的 31 项自动测试通过，K01 的 18 组行为观察与预期一致。另跑了跨提交、案例派生和 RSI 样例。本轮未重跑容器隔离、真实模型盲测、生产规模及跨平台测试。

**双向复核小结**　Standards 有 2 项风险和 2 条观察，最大风险是回归记录遗漏已测材料。Spec 有 4 项发现，最大影响是严重漏查仍能获批。两组独立指向 F1。
