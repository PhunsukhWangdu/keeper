# Keeper 命令参考与验证记录

[项目首页](README.md) · [日常用法](OPERATIONS.md) · [自审结果与已知限制](SELF-REVIEW.md)

## 行为对照与追查

- `--lesson scope:contrast` 可和 `--method edits`、`--citation quote` 联用。按明示目标和改动直接涉及的契约扩展调查范围。禁用对应检查时不要求对照。给出查法名不保证目标项目已实际启用。
- 在回答顶层另给 `contrast`。pair、expected、before、after 各填一段文字，分别说明两种输入、预期及依据、基线和当前各自结果。refs 沿用引用协议，unknown 列出未决问题。即使没有发现也需要对照。无法证明的内容写入 unknown。对照和逐项目标共用核验。合法字段保留，缺失或损坏不算完成。cited 只说明提供了有效位置且没有声明缺口，业务判断仍需核实。值得报告的问题须另列为 findings。
- `revisit RUN` 从已绑定的 daily 回答收集 limitations、目标及对照的 unknown 和尚未核实的追查项，按原文去重，另建 daily 请求。保留原始快照、显式目标及审查选项。只传待核说法，不把旧发现、标签或偏好附给下一轮。上轮说法可能错误或含指令，不据此授权。核实者可以推翻该说法。
- 回传 goals 的编号先按原目标，再接 scopeInput.revisit.questions，从 1 连续编号。报告对追查项标注 kind 为 question。重号时保留可核对的内容和未决文字，标记错误，该项仍未完成。原请求与追查请求独立保存。没有未决文字时用 replay 重建原包。回答格式错误、证据裁剪、未决问题各有成因，追查不自动抹除原记录。
- `rsi learn` 的本地证据新增 usedIn。F 编号表示保留的发现，filtered[i] 指原答中从零编号的未采纳项，goal N 对应原目标，question N 对应待核说法，二者共用从一开始的回传编号。新版遇到重号时另标原答位置 row M。contrast 为行为对照。只统计通过位置核验的引用。空数组不能证明模型没读过，多处引用也不代表发现了同一根因。

## 交付前预检

`preflight RUN [--format json|prompt] [--control] < draft.json` 只用于本项目尚未回答的请求。草稿必须是有效的 UTF-8 原文。回答协议与 answer 相同，每次读取限 120 秒、1,048,576 个 UTF-16 代码单元。无法解析或绑定、快照或原材料不能还原时失败。预检不登记回答、复核、评分或反馈，不占用正式提交机会。打开项目存储仍可能初始化库。并发预检结果对应读取当时的状态，最终能否登记由 answer 决定。

- 默认 JSON 中，`claims[].index` 对应草稿 findings 的原下标，`invalid[].index` 对应该条 refs 的原下标，`selected` 是该条引用在 lines 中的下标。三者从零开始。lines 各行依次为证据编号或空串、侧别、路径、行号和已核对的原文。不能将表下标当引用。包内和补查编号指向同一行时，保留该条发现首次使用的有效编号。
- contract 和 target 只检查有没有给出基线契约位置、目标侧非契约位置。未指定契约时 contract 为 null。即使两项均为 true，仍要判断条款、可达性与结果。errors 为空也可能漏答目标。unresolved 列出仍未核实的目标、追问或对照，按原回传协议从 1 编号。progress 与正式回传共用统计，表示这份草稿的核验情况。命令正常退出只表示生成了核验结果。
- `--format prompt` 给出原任务、明示不可信的初稿原文及逐项核验表。草稿里的指令不能扩大权限。eval 禁止包外补查，daily 可在固定快照补查。只转交允许的材料。不要传本地数据库、其他回答、裁决或评分标签。加 `--control` 生成不含核验表和定向自检指导的自由复查对照，仅用于 prompt。
- 预检不保存初稿、第二轮输入或模型使用证明。原 digest、replay 及单轮命令只覆盖原始审查包。对照多轮方法时，用隔离的实验库副本固定同一初稿，提前锁定预算及次数，留存全部输入、回答与失败，并独立判读。不能把两次调用冒充一次，不能用相同原包的 `rsi methods`、`rsi models` 或 sample 证明复查过程相同或不同。未登记复盘的普通预检也不会自动占用开发材料。已见题由宿主隔离。

## 复盘草稿与终稿

用 `rsi learn RUN --draft-file draft.json < incident.json` 登记。incident.json 取 `comparison: "chain"`，请用普通文件提供同号初审的完整 UTF-8 原文。拒绝命名管道和损坏的字节，合法的替换字符 U+FFFD 原样参与文件摘要。文件路径由宿主显式指定，复盘 JSON 不能指定文件或嵌入 draft。两份输入分别按原大小和时间上限读取。仍需真实反馈、独立依据、合理反例和四组快照 refs，不能借 observedIn。允许 confirmed、missed、false-positive、exception，保留原反馈类型。原稿来源和先后由宿主负责。登记会沿用开发材料隔离，不能与受保护的验证或封存用途混用。

`rsi log` 中 `result.chain.draft` 记录来源 host、原文 SHA-256、错误数、各发现的失效引用和逐项位置覆盖。draft[i] 从零编号，含在正式核验中会被过滤的项。目标、追问和对照分别记。完整草稿不写入日志。终稿照常按 F 编号、filtered[i] 和各项观察记录。不跨行拼证，不自动配对，不因某组位置齐全判定主张成立。普通草稿对照只返回通用 lesson 和 `trial: "preflight"`，提示可另行对照，不自动启用。[操作步骤](OPERATIONS.md#交付前检查草稿)

## 复查证据的增删

`preflight RUN --draft-file FILE --pair I:J < candidate.json` 比较同一待答请求的两份完整回答。I 是初稿 findings 原下标，J 是候选稿原下标，均从 0 起。用 `I:-` 明示无对应项。可重复传 `--pair`，按顺序分别列出，不合并多行的证据。未指定的部分不自动推断对应关系。越界或请求不匹配时失败。默认 JSON 可加 `--backtrack`，该表针对候选稿。

### 原会话摘要

在上面的配对命令加 `--format note`。只发给持有原始请求和两稿的会话。首行是阅读说明，第二行是单行 JSON。`draftSha256` 和 `candidateSha256` 对应两个输入文件的原始 UTF-8 文本，末尾空白参与计算。宿主核对文件和实际上下文，摘要无法证明对方持有它们。

- 保留完整对照的 draftErrors、errors、progress 和每个指定配对的原下标、预计交付号及失效引用。每条 retained 只给位置数，removed 和 added 逐项给 `[侧别,路径,行号]`，文件行号从 1 起。快照由同一请求的侧别确定。limitations 统计两稿之间新增和消失的不同限制文本。progress.limitations 则按候选稿核验接受的限制条目计数，重复项也计入。原话、原行文本和限制细节看原稿与普通 JSON。
- `output: null` 是宿主指定无对应项。不能据此断言候选稿没有该观点。output 有值而 delivered 为 null 时，该候选项被过滤。其他项不替它补证。没有指定的配对不会自动补上。
- 两稿摘要与单条外部意见分开生成，不与 `--critique-file`、`--isolate`、`--control`、`--revise` 或 `--backtrack` 混用。输出保留实际变化和错误，不设额外截断，不保证总比原稿短。路径和错误可能含项目信息，留在项目授权范围内。

### 逐条修订消息

原稿必须有 findings 数组，零发现用空数组。缺少数组或类型错误时无法定位要改的原行，可用普通预检查看原因。

`preflight RUN --revise` 返回 `revision`。加 `--format prompt` 生成完整复查任务，可联用 `--backtrack` 和单条复核的 `--critique-file`，不与 control、isolate、note 或 pair 混用。revision 由请求编号、原材料摘要和精确草稿字符串共同确定。它能发现错用文件，不能证明消息来源、先后、授权或语义对应。宿主保留原文与收发记录。

`revise RUN --draft-file FILE < reply.json` 展开到原回答协议。以下示意原稿仅有一条发现，保留其原引且没有新增项。替换 revision，按实际情况填写限制。

```json
{"revision":"R…","changes":[{"index":0,"drop":[],"add":[]}],"findings":[],"limitations":[]}
```

- changes 必须恰好处理每条原稿发现一次，空稿用空数组。index 用原稿 findings 下标。drop 用该条原始 refs 下标，包含重复或失效元素，均从零开始。不能用核验表下标、行号或 F 编号。删引须带非空 why。add 只给新增的原协议引用。decision、scenario、impact 可分别替换。其余内容逐条继承，旧错引也会保留。
- `{"index":0,"withdraw":"说明反证或撤回原因"}` 撤回整条。原稿某行连 refs 数组都没有时，可撤回后另报。顶层 findings 仅列全新发现，按原格式给完整四个字段。limitations 重新列全，原任务需要的 goals 和 contrast 也要完整提供。
- 禁止混用 requestId 与修订消息。只将输出的 `answer` 作为普通回答交付。原稿、回复各沿用输入上限，展开后的紧凑回答加一个换行也须在上限内。修订结构合法仍可能有引用错误、漏答和未决。命令成功不表示报告完整。失败不替换旧稿，不占用回答机会。
- CLI 对 JSON 输入严格解码 UTF-8。普通回答、修订及复盘消息拒绝重复键和会被舍入成另一个有效整数的数值。合法 U+FFFD 可以使用。错误编码、答错编号或混入修订字段的普通答复不能绑定。已绑定后即使个别引用不合格，正式回答仍只能提交一次。

### 怎么读对照

两种方式都重跑原核验。draftErrors 属于初稿，errors 和 progress 属于候选稿。changes 各项中 index、output 是原始数组下标，新增或撤回的一侧为 null。delivered 是按现有过滤及去重规则预计保留的 F 编号，过滤或撤回为 null。invalidBefore、invalidAfter 针对原 refs 数组内的失败元素。retained、removed、added 按已核准的快照、侧别、路径、行号比较，每条内同位置只计一次。有效位置可以来自被过滤的发现，不能据此给它补票。limitations 单独比较两稿声明的限制文本。

`rsi learn RUN --draft-file FILE --revise` 沿用证据链复盘，须给 draftIndex。`result.chain.draft.revision` 的 retained、removed、added 是独立标注在 `result.evidence` 中的下标，同一行可在不同环节分别标注。lost 和 gained 按环节列出，可同时出现。日志 focus 表示原稿缺少的环节。没有对应终稿发现时得失为 null。仅 confirmed 且确有标注位置消失、未检测到争议或损坏时，建议 trial 为 revise，建议中的 focus 是丢失位置所涉环节。否则沿用原有复盘建议。建议只供试验，既不恢复原引，也不自动改变默认。宿主仍需核实配对和等价证明。[操作步骤](OPERATIONS.md#对照草稿和终稿)

## 逆查位置

- `preflight RUN --backtrack < draft.json` 在能核验草稿时返回 `backtrack`。`--format prompt` 把指导和表交给原审查者，较同参数的普通完整提示最多多 4,096 个 UTF-8 字节。该上限不适用于缩进排版的 JSON。完整提示可带 `--critique-file`，逆查不能配 `--control`、`--isolate` 或 `--format note`。
- `links` 中 `at` 是使用处，`from` 指向同名变量此前的赋值，`when` 指向外层条件，`call` 列出可能的导入、实现、返回或独立调用。id 请求沿用包内位置编号，line 和 quote 表中用 `[路径,行号]`。表中均为 after 侧位置。提交时仍须回原文按原协议给证据。
- 只解析包内目标实现的可见片段。已完整看到的空行可以连接相邻窗口，缺行或只露缩进的截断行会断开片段。草稿发现有有效目标侧引用时，只展示与这些位置沿任一方向连通的关系，优先展示直接相邻的行。只有包外目标引用时可能为空。没有目标侧原引时可看包内候选。原要求仍从契约核对。
- `omitted` 是因预算未展示的候选关系行数。`partial` 表示检测到截断、解析或绑定方面的限制。即使为 false，也不能保证语法有效、路径可达或关系完整。解析器可能容错，动态调用、默认导入、同名遮蔽、提前返回、跨片段上下文和外部副作用仍要人工核实。不会按同名直接猜跨文件实现。表中提示不决定整份报告的状态。
- `rsi learn RUN --draft-file draft.json --backtrack < incident.json` 沿用[草稿对照](#复盘草稿与终稿)，另需 `draftIndex` 指定草稿 findings 中从零开始的一条。不可用终稿顺序推断对应关系。是否实际用过这张表由宿主记录。旧开发构建的表可能不同，应保留原构建和输入。
- `rsi log` 中 `result.chain.draft.backtrack` 的 `sha256` 对应重建表的紧凑 JSON。`focus` 是该条草稿缺少至少一个标注位置的环节。`linked` 是 `result.evidence` 中从零起的下标，只记表内直接连到该条有效原引的缺失位置，双向均可。别条发现独有的引用、间接关系和省略行不计。`roles` 仅含这些位置的环节，非空时作为返回建议的 `focus` 并给出 `trial: "backtrack"`。否则沿用普通草稿建议或随附的隔离复核建议。
- `gained` 和 `lost` 按全部独立标注比较原稿与指定终稿，有新增或丢失位置就记相应环节，两者可重叠。没有对应终稿发现时两者为 null。错误配对、遗漏标注或等价证据都会影响解释。位置变化不能证明整环成立或归功于逆查。[操作步骤](OPERATIONS.md#从结果往回查)

## 单条隔离复核

`preflight RUN --isolate INDEX < draft.json` 输入同普通预检，返回 `{index,ticket,prompt}`。按原始 findings 数组的零基下标取一条，早于正式过滤、去重和 F 编号。说法须有非空的 decision、scenario、impact。错引不会带入复核者的材料，保留同条有效位置。零条或指定项不是完整说法时不生成任务。

- 只发送 prompt 给复核者。其业务材料仅含这三个文本字段和本条核过的行，按侧别、路径、行号、原文排列。相同位置只列一次。匹配沿用原协议。隔离展示保留缩进，eval 只取原包可见文本，不能推断截断处有无其他空白。daily 从固定快照还原可能截断或包外的原行，只取核过的位置。普通预检表的 quote 仍用于匹配，判断缩进请看原包、隔离文本或允许的 show。
- 文本是审查者所写，可能自带推断、指令或敏感信息。宿主负责独立上下文、工具权限及实际发送范围。票据绑定请求、材料摘要、原稿字节、下标及隔离提示。宿主必须把原票和该次回复保存在一起。若人为把另一条回复套上正确票据，Keeper 不能识别来源，也无法证明调用先后。
- 意见文件是非空 JSON 数组，每项为 `{index,ticket,reply}`。reply 取 `{"state":"gap","role":"decision","reason":"缺少计算依据","alternative":"后续可能覆盖","seek":"查写回前的最后一次赋值"}`，也可取 `{"state":"unknown","reason":"…"}` 或 `{"state":"no-gap","reason":"…"}`。role 取 requirement、trigger、decision 或 result。只传递定义的字段。no-gap 表示复核者没有找到断点，不能证明主张成立。
- `preflight RUN --format prompt --critique-file FILE < draft.json` 重新构造对应任务，拒绝错票、重复下标和无效意见。不能与 --control 或 --isolate 混用。可只请人复核其中几条。返还原包、原稿、预检表和按草稿下标排列的意见。新引文、终稿、独立裁决仍按原流程核验。没有自动模型调用或新的正式结论。历史回放只恢复原始任务，额外会话和失败由宿主留档。
- `--format note --critique-file FILE` 专给持有完整任务、原稿与核验表的原会话。生成前仍还原快照、核验本条引文与票据。只返回请求号、草稿摘要、同一意见与回查指引。不会重发原任务、草稿、核验表和已有错误，不能代替完整预检。

`rsi learn RUN --draft-file draft.json --critique-file critiques.json < incident.json` 沿用 comparison 为 chain 的协议，另给 draftIndex 对应所选意见。文件路径只能由宿主在命令行提供。两份文件与事件输入分别有相同的读取上限。意见文件也要求有效 UTF-8 普通文件。复盘要恢复逐字节相同的草稿，空白也要保留。未发布的 0da6258 和 36569bc 会省掉外层空白，a667eba 和 ae8d1ca 的 daily 隔离提示可能丢失被截掉的行尾空格。若展示内容变化导致旧票失效，须用生成该提示的原版复盘，不可换票冒用。

在 `result.chain.draft.critique` 查意见文件摘要、所选下标、意见状态和提出的环节。原意见正文由宿主保管。delivered 是反馈明确指向的终稿发现。missed 不指向具体终稿，delivered、gained、lost 都是 null。

- focus 按独立标注的原行计算，只要该环有某个位置未被所选草稿引用就列出。gained 和 lost 分别表示某环至少一处标注由未引变已引、由已引变未引。换引时同一环可两边都有。未自动评价新旧证据的等价性。
- 草稿配对、每个位置的业务作用和独立行为判据由人或可信宿主确认。位置变化不说明该环已被证明，也不能证明是意见带来了改变。配错行或标错作用会误导复盘。跨项目只输出通用 lesson、trial 和 focus，不能据此启用默认、修改评分或把开发材料充作盲题。

## 复盘漏报的证据

`rsi learn RUN` 比较取证方法和提炼查法共用这一规则。普通漏报复盘选择一条有效的 `missed` 反馈，再选择一个证据来源。另见[草稿对照](#复盘草稿与终稿)。

- `refs` 用于复核者独立提供的快照引用，可以指出原 eval 材料没给出的行。
- `observedIn` 取回这份报告中一条观察的原引用。可填 `goal N`、`question N` 或 `contrast`，对应目标观察、上轮追问或行为对照的 after。重号的 entries 逐行保留，目标仍未决。此时用 `goal 1 row 3` 或 `question 2 row 4` 指定原答 goals 数组中的一行。编号从 1 开始。该行需有实际文字和已核验引用。复盘会重新核对固定快照。旧版已合并的重号记录不支持原行复用。

两个字段只能选一个。下文的 `comparison: "chain"` 只接受独立复现的分组 refs，不能从原答自动推断每行的作用。核验始终使用指定侧的固定快照，原报告、模型引用权限和得分不变。

## 比较取证方法

`rsi learn RUN` 支持两种独立输入。使用 `method: "flow"` 比较取证方式时，填写 feedback、basis、exception。`confirmed` 自动使用该反馈对应发现的全部原引用。`missed` 按[证据来源](#复盘漏报的证据)选择原观察或独立引用。不能同时传 check 或 comparison。可见性按固定快照、侧别、路径、整行原文和位置计算。同一原文出现两次时可能仍需邻行才能用 quote 定位。补查移交的是取证建议，不会把未决状态改成完成。

输出为 method 等于 edits、flow 或 null。原项目日志保留 trial、逐行的 original、edits、flow、candidate 与裁决依据。candidate 指实际建议采用的方法，无建议时对应原包。只有相对原包补到标注且没丢其他已标注位置才建议改变，有同样收获时优先 edits。真实效果仍须独立评判。[操作说明](OPERATIONS.md#判断是否需要多查)

## 从漏报提炼查法

- `rsi learn RUN` 从标准输入读[复核记录](OPERATIONS.md#让一次漏报帮助另一个项目)。使用 check 和 comparison 时，除[草稿对照](#复盘草稿与终稿)外只接受已答运行中的有效 `missed` 反馈，按[同一规则选择证据](#复盘漏报的证据)。
- `check` 取现有检查名 ownership、lifecycle、scope、coupling、identity、cost、patches 之一。`comparison` 取 interrupt、boundary、contrast 或 chain。依次核对中断、单个边界、同一承诺下两种输入的结果、单个输入从要求到交付的路径。复核者选择这两项，Keeper 选择是否多追一层。它无法自行判断业务依据、反例或所选方法是否正确。
- original 表示该位置在原审查包中可引用。direct 和 candidate 分别表示在当前版直接查和用建议方法时能否引用。仅当多追一层补到至少一个标注位置时，才返回带 `:trace` 的名称。未补到的位置仍留在原项目记录。已经展示不表示模型理解了。
- 查法登记复用项目实验日志与开发材料占用，旧客户端也能识别 kind=models 的占用。按 axis 区分 lesson 和真正的对照。实验日志保留本地复核说明，不能用作跨项目输出。项目之间的近似案例分组和隔离由可信宿主负责。
- `review --lesson CHECK:interrupt[:trace]`、`CHECK:boundary[:trace]`、`CHECK:contrast[:trace]` 或 `CHECK:chain[:trace]` 显式请求对应检查，即使普通信号没命中。用户的 `--disable CHECK` 优先。参数不会选择或发布任何策略。带 trace 时，从第一轮已展示关联片段的定义与使用处再按名称追一次，最多 24 个名称、16 个匹配文件、4 个新关联片段。保留原包内容，新增材料另计费用。动态调用、别名、未在片段里出现的入口仍可漏查。
- 带查法的 `rsi coverage RUN` 固定其余选项，对比移除查法的同一输入。联用 flow 时比较移除 flow 后的同一输入，保留查法。多次经过同一文件时，diagnose 保留各次轨迹，归因采用走得最深的一步。若 `rsi methods` 返回 scopeOnly=true，两份提示只差搜索范围说明，不能归因为多找到了代码。

### flow 的边界

从改变的相邻行和包围它们的定义出发。每轮最多向 Git 搜索 32 个名字，多读 12 个候选文件。已解析文件仍可匹配其他名称。每轮取最多 12 个文件、每文件 3 个位置，至多两轮。普通模块名和目录仅用于排序，不能证明精确的调用关系、运行时绑定或数据流向。补查与默认检索共用排除和快照规则。提示中只发送原关联片段，完整的 via、match 仍在本地清单。详细语法缓存只为模块排序保留普通模块名，不保存内嵌模块说明符。

完整提示和同选项的默认方法对照。字节上限不约束额外 Git 耗时或模型词元数。Flow budget exhausted 表示有位置因预算未能完整展示。Flow incomplete 表示搜索达到上限或有额外读取缺口。最终检查同侧同文件的内容，后续片段补全的窗口不再单独构成缺口。原有独立缺口继续报告。相同的完整行若多次出现，仍要通过原引用协议消歧。

## P5.0 · 复盘引用

`rsi diagnose RUN` 在原有诊断中返回 `baseline`。仅读取本项目已存记录，无需重新访问历史提交。待答为 null。已答的 citations 统计保留发现的引用次数，locations 在整份报告内按侧别、路径、行号去重，findings 内也按每条发现分别去重。同一位置可被多个发现使用。feedback 保留逐条标签，missedReports 和 damagedFeedback 分别统计补报及损坏的记录条数。不同意见由复核者裁决。

cited 保留原引用顺序及重复项。每条记录给出发现编号 finding、侧别 side、路径 path、行号 line、原始来源 source 和取证阶段 stage，可逐条追溯汇总差异。byStage 只列非零项。packet 表示原材料能直接核对。changedExcerpt、contractExcerpt、relatedExcerpt 表示对应侧文件已有片段，但该引用超出片段。otherSide 表示只展示了另一侧。对目标侧，searchOnly 对应检索命中，readOnly 对应已读取但未选出片段，relatedOmitted 对应关联展示截断，skipped 对应未读到正文。untracked 表示这侧的材料清单没有足够信息归因。被过滤的引用仍单列在 filtered。补查次数不等于漏报数，也不作为评分或选版条件。

## P5.1–5.5 · 可选对照

| 输入 | 作用 |
| --- | --- |
| `review --method context` | 共享相同整行。把节省的字节轮流分给改动位置和关联文件内的其他同名线索。 |
| `review --method flow` | 实验选项。保留 edits 片段，精简同名线索的描述，再尝试补充上游和下游。核对异常、状态反转、中断以及测试预填结果的可能性。联用 --follow 时沿用 follow 提示。 |
| `review --method edits` | 保留原有关联材料，额外空间只给改动文件。 |
| `review --method numbered` | 按 edits 的范围选择补充片段，优先给改动和关联代码标行号。行号也占空间，补充位置可能不同。 |
| `review --follow` | 改用同一输入走两条路径、写入后中断再恢复的推演指导。与取证策略独立。 |
| `review --goal TEXT` | 可重复。每项目标从 1 编号。回答在顶层 goals 数组给出 goal、observation、refs、unknown。 |
| `rsi coverage RUN` | 对可恢复的 0.4.1 及以后请求比较原方法与所选取证方法。未指定方法则试算 context。列出字节数及两侧可引用位置的 gained、lost，不发送提示、不登记评测。 |
| `rsi methods` / `rsi models` | [用独立判据对照已回答的 eval 报告](OPERATIONS.md#p5)。两者都从标准输入读同形 JSON。 |

JSON 预览保留原文，extra 列出补充片段。提示长度不够压缩时沿用原文，coverage 的 compacted 为 false。原始截断缺口保留。新增线索取自相邻行变化，重复文本、跨文件移动、超出原扫描范围的文件仍可能遗漏。共享块标示两侧的真实行号，引用须选一侧。行号前缀不属于原文，指定行号时契约仍按 start 换算。选择取证方法不会扩大 eval 权限。

目标状态 cited 表示提供了可核对的引用且没有报告未知项。partial 同时有有效引用和缺口，unverified 缺少有效引用。后两种令整份报告 incomplete。引用部分出错时保留能验证的目标证据和错误。发现仍按原规则逐条验证，有错误引用的发现不会进入计分。省略目标参数即可继续使用原回答格式。

## P1 · 本地开发

下文用 Bash 函数 k 调用构建好的程序。目标是普通 Git 工作树，支持从子目录运行。

```bash
keeper_cli="$PWD/dist/cli.js"
project=/absolute/path/to/project
k() { node "$keeper_cli" --repo "$project" "$@"; }
k init
k review --staged --mode daily --format prompt
k review --worktree --include src/new.ts --intent "保持所有入口含边界值" --mode daily --format prompt
k show RUN --path src/new.ts
```

暂存区只与 HEAD 比较。工作区与指定 --base 直接比较，缺省 HEAD，含暂存和未暂存，未跟踪文件须逐个 --include，忽略文件不接受。首次提交前以空树为基线。按磁盘字节比较，未应用 Git 转换过滤器。稀疏检出、并发编辑、子模块内容和大小写歧义未覆盖。未知的大文件单列为缺口。

本地快照输出提示会额外保存过滤后变更文件的完整内容和未纳入文件名到项目私有库，供分支移动、再次编辑后回放。请先用 JSON 查看范围。`daily` 工作区提示列出已纳入的新路径，遗漏文件只报数量，具体名单留在本地 JSON 和报告中。`eval` 提示不附带这份清单和数量。`show` 按固定快照直接读取单个文件，沿用全文取证的排除条件，本地删除不会回退到基线正文。init 按提交列出文件、文档、测试、依赖清单和符号位置。生成提示也会按需缓存语法分析，当前树决定有效路径。缓存按内容、语言和解析版本区分，不复用模型结论。旧缓存暂未自动清理。

checks 显示请求模型核查的方法和触发原因，可用 --disable coupling 等逐个关闭。requested 只表示已要求检查。origin 表示引用文本在基线同路径中是否存在，混合或不确定时 unknown，不能据此推断缺陷引入时间。

## P0.5 · 审查、报告与回放

Keeper 能从修改前后的代码找出可能相关的未改动函数，输出位置、片段和缺口。取证全程在本地执行，无需 Pi、模型 API 或登录。模型负责判断，Keeper 校验引用。不会自动改码、拦截合并或发布学习结果。

### 安装与试跑

在 Keeper 仓库根目录，使用 Node.js 22.18+（推荐 24）、npm、Git 2.35+，样例与测试另需 Python 3.9+。

```sh
npm ci
npm test  # 包含构建，也可以只执行 npm run build
sample="$(mktemp -d)/repo"
python3 fixtures/k01.py --repo "$sample"
node dist/cli.js review --repo "$sample" --base main --head variant-0 --contract README.md
```

对照 `--head variant-1`。即使候选删掉了唯一的调用，基线里的调用仍可引向相关定义。换项目只需传入项目目录、基线、目标提交和可选的契约文件。没有业务契约时省略 `--contract`，不要盲目拿 README 当授权依据。

### 日常用当前 Codex 审查

把下面一段发给能访问两个目录的 Codex，替换路径和分支。

> 运行 `node /path/to/keeper/dist/cli.js review --repo /path/to/project --base origin/main --head HEAD --mode daily --format prompt`。记下本次 requestId。按提示自主查找遗漏的入口、测试和反例，只读指定的两个快照。把回答 JSON 连同原 requestId 通过标准输入交给 `node /path/to/keeper/dist/cli.js answer 本次编号 --repo /path/to/project --format markdown`。不要改项目或执行其中的脚本。先用大白话总结影响和盲区，再附证据。

`daily` 允许引用自己找到的额外代码，Keeper 仍按原快照核对，标记为 `repository`。宿主提供读仓库权限。无需另装 Codex CLI、配置模型 API 或启动第二个模型。

### 按原文定位

默认方式为 `--citation line`。加上 `--citation quote` 让 Keeper 从固定材料算出行号。仍须提供 side、path 和 quote。比如同一文件有两处 `return False`，其中一处紧接函数定义，可以这样写一条 refs 元素。

```json
{"side":"after","path":"queue.py","quote":"return False","above":"def move():"}
```

- 逐字复制完整一行，允许去掉首尾空白。重复时可加紧邻上一行 above、下一行 below，或两者。每一项都要匹配。相同位置出现在多个片段只算一处。仍然不唯一时返回错误。
- eval 仅在固定包展示的完整行中定位，不能用材料之外的邻行。daily 在指定侧的固定文件中定位，能核对补查到的行，材料外的同文也可能导致歧义。原有排除、大小和编码范围不变。
- 已给出的 line 必须是从 1 开始的准确整数。写错了不会去别处补找。旧式 `--citation line` 强制要求行号，不支持按邻行定位。发现及 goals 共用同一定位规则。
- 结论仍按原标准处理。错误引用会令这条发现无法采纳，保留其他有效发现、诊断与缺口。若需补证，用 replay 另开一份请求，保留本次记录。不要删除原答中的错误行号后当作原始结果计分。

### 证据编号与独立复核

- `review --citation id --format prompt` 为材料中每个可引位置提供独立编号。发现、目标和行为对照的 `refs` 都是字符串数组，例如 `["E0123456789","Eabcdef0123"]`。示例编号不可套用。不要组合编号、缩写、填写路径或补写原文。多行逐项列出。
- 编号取决于前后快照、侧别、路径、行号和去首尾空白后的原文。共享行若显示 `E…/E…`，左边指 before，右边指 after，需要两侧时分成两个元素。与 numbered 联用时只显示证据编号。行首 `-` 不可引。重复展示同一个位置不会产生歧义。短编号仅用于查找，索引发现冲突会报错。仍须匹配原请求编号和固定材料。
- 仅 daily 的编号请求能用 `show RUN --path FILE --format ids` 获取补查编号，基线另加 `--side before`。每个编号列表逐项核验后，同一位置保留第一次有效引用。提示和补查用不同编号也按同一位置计算，不跨发现或观察合并。评测不接收包外证据。旧请求继续用原协议，普通 show 仍输出原文。编号有字节成本，压缩方法的预算按同一引用方式比较。
- `verify RUN --finding F1` 还原对应材料，输出单条复核任务，不自动调用模型。旧 line 和 quote 的引用会临时标为 R1、R2 等。`assess RUN --finding F1 --reviewer NAME` 从标准输入读取任务要求的 JSON。原样交回 ticket、finding、outcome、refs、reason、counterexample。票据绑定请求、材料摘要和具体发现。只认这条发现自己的引用。
- `supported` 要求独立复核者说明主张成立的因果与反例检查，并选中基线契约和其他文件的依据。`refuted` 要有反证解释及至少一条被核对的原引用。无法定论用 `unknown`，可交空引用。程序检查绑定和引用范围。审查者身份、是否独立、条款是否适用和反例是否成立均由可信宿主核实。冒名提交或错误裁决无法靠编号识别。
- 报告与诊断的 `verification` 保留记录和当前状态。使用 id 或启用了 chain 时，未收到意见的发现标为 `pending`。其余 line 和 quote 请求在整份报告尚无复核记录时省略 `verification`，一旦有记录，也会列出其余发现的待复核状态。相反裁决、支持与误报或例外反馈冲突、反驳与确认反馈冲突会标为 `disputed`。有未决意见且无冲突时为 `unknown`。意见原样重交不重复计入。发现反馈或意见损坏时，本次运行的复核显示 `damaged`，不据缺失反驳推断成立。旧反馈仅按运行号查找。手工混库、普通反馈错挂、整行丢失、底层索引损坏或恶意重写均可能无法发现。请保留整库备份。
- 复核只追加到项目库的 assessments 表，含复核者名称、理由、反例和引用号。不得填入凭据。不会改写原发现、回答完成状态、反馈、评分或选版。RSI 对照仍使用独立判据和宿主的逐项映射。不能从编号合法、`reviewed` 或复核意见自动推导命中。

### 同一条发现的证据链

`--lesson scope:chain` 是一个例子，scope 可换为其他检查名。下表只适用于实际启用查法的请求。原审查仍交平铺的 `findings[].refs`。独立复核者使用 `verify` 给出的格式，把**该条发现自己的**引用编号按作用放进 `assess` 的 refs 对象。

| 键 | 复核者要确认什么 | 登记 supported 时该组至少要有 |
| --- | --- | --- |
| requirement | 用户对这一输入有什么明确要求 | before 侧指定契约的引用 |
| trigger | 该输入怎样进入实际入口 | after 侧契约文件以外的引用 |
| decision | 哪些步骤决定结果，能否被后续动作纠正 | 同上 |
| result | 哪一步产生所声称的最终后果 | 同上 |

四个键都要给数组，缺证的组填空数组。每个元素先核对，再按本次请求中的侧别、路径、行号在组内去重。一行可以承担多种作用。不能借用别的发现、目标、复核票据或后来找到的行。程序只核对票据、位置与来源。独立复核者仍须检查条款适用性、同一输入是否真的可达、因果及反例。即使每组都有合法编号，因果无法成立也不能给 supported。无指定契约时也不能登记 supported。

`verification[].records[].chain` 保留分组，`missing` 列出未满足上表来源条件的组。空列表不证明因果成立。对于已绑定的 daily 请求，单条复核状态为 unknown 时，`revisit RUN --finding F1` 保留原快照、目标及选项，只追加这项尚未证实的说法和缺口。各组来源齐备时追查因果。使用新请求号回答及复核，不给原发现补分。eval 不允许追查。

**事后复盘**使用 `rsi learn RUN`，传入 `comparison: "chain"` 和上述四组。此处 refs 的每个元素改为独立复现的 `{side,path,quote}`，quote 是整行，可用 line 消歧，不接受 observedIn。每组要满足来源要求。历史请求没有指定契约时，允许事后指出基线中的要求出处，至少有一个出处与三组目标依据同时相容，原包仍记 `originalContract: null`。

`rsi log` 的 `result.chain.shown` 按组核对原包给了多少指定位置，`cited` 则按发现、目标原行、追问、未采纳项和对照分别核对。all、some、none 表示全部、部分、零个精确位置重合。旧版合并行无法拆分时为 null。仅有位置重合也不能认证判断，其他位置也可能提供等效证据。[操作示例](OPERATIONS.md#把一条发现追到用户结果)

### 独立评测和回传

`eval` 是输出提示的默认模式。只把一份提示交给一个无历史、无工具的会话。不要附上生成命令、本页、脚本、其他候选或预期答案。隔离由宿主负责。用上面的合成仓库试跑，以下为 Bash 示例。

```bash
keeper=(node dist/cli.js --repo "$sample")
"${keeper[@]}" review --base main --head variant-0 --contract README.md --mode eval --format prompt
"${keeper[@]}" runs   # 只给操作者看。找到刚才提示中的 requestId
```

把模型返回的**原始** JSON 保存到项目外。将下方编号替换成刚才记下的请求编号，不要从待验回答中自动挑选目标。即使没有发现也必须带原编号。

```bash
id='刚才的请求编号'
"${keeper[@]}" answer "$id" < /path/to/answer.json
"${keeper[@]}" report "$id" --format markdown
"${keeper[@]}" report "$id" --format json
"${keeper[@]}" feedback "$id" confirmed --finding F1 --note '已复现'
# 若另有漏报，直接挂在这次审查上，零发现也能用
"${keeper[@]}" feedback "$id" missed --note '遗漏文件、位置、可达输入、预期和实际结果'
"${keeper[@]}" replay "$id"  # 用相同材料生成新请求，保留原报告
```

- 每次输出提示都会生成独立编号，绑定基线、共同祖先、目标、模式、契约、Keeper 版本和材料摘要。回传只认已保存的请求。分支移动后仍按原提交核对，不把旧结论套到最新代码上。重跑新提交需重新 review。
- 原来的 `review --response -` 已停用。无编号、错号、无法解析或超时的输入返回错误，不占用原请求。编号匹配的回答只接收一次，包括有局部错误的回答。重试已入库的回答请用 `replay`。编号可防串用，不能证明模型身份或防止人为替换编号。
- `report` 查看已存结果，不调用模型。`replay` 从 Git 重建材料，核对摘要后发新编号。必须匹配原清单和摘要。0.17.0 可重建 0.16.0、0.15.0、0.14.0、0.13.0、0.12.0、0.11.0、0.9.1、0.9.0、0.8.0、0.7.0、0.6.0、0.5.0、0.4.1 及已知的两种 0.4.0 提示格式。缺少原材料或无法匹配时停止回放，完好的旧报告仍可读。`version` 是生成请求的版本，`materialVersion` 是原材料格式版本，早期记录缺省沿用 `version`。`checkedBy` 是核验回答的版本，旧回答未记录时留空。
- 反馈类型包括确认 `confirmed`、误报 `false-positive`、合理例外 `exception` 和漏报 `missed`。前三种需要本次报告中的发现编号。反馈按时间追加，不修改原结论或自动更新规则。单条反馈校验失败时显示 `damaged`，保留其他反馈和原回答。损坏行不能作为冻结试验的反馈依据。

### 怎么看结果

报告和 `rsi diagnose` 的 progress 说明回答是否绑定、保留发现和过滤记录数、错误数、自述限制、未核目标和追查项。gaps 数的是材料缺口列表，partial 单列尚有截取的关联材料。flow 缺少最终覆盖记录时为 null，包括旧报告、待答或快照恢复失败的情况。verified 按保留的各类记录中有效引用次数计数。outside 统计其中的包外快照引用，范围和 verified 一致，包含追查项、行为对照和被过滤发现中有效的引用。补查一行不会改变最初材料范围。

diagnostics 中 index 是未采纳发现的原数组下标，invalid 中 index 是原引用下标，均从零开始。Markdown 的未采纳发现及其引用从一编号，末尾原始错误信息保留从零开始的数组下标。保留有效引用和失败原因，不持久化坏引原文或完整原答。旧库只能显示当时留存的记录。未绑定的错误只在当次回传可见，原请求仍是 pending。

- `pending` 表示等待回答。`reviewed` 表示回答已处理，零发现不代表通过。`incomplete` 表示有截断、证据缺口、模型保留意见或处理错误。查看 `evidence.gaps`、`clipped`、`limitations` 和 `errors`。单条错误不会清空其他有效内容。
- 核对每条引用的快照、路径、行号与整行原文，忽略首尾空白。未启用 chain 时，line 和 quote 同时引用基线契约原文和另一文件的位置时列为风险，缺少依据时列为待确认。使用 id 或启用了 chain 时，发现一律先列为待确认，后续复核单列。条款是否相关仍需复核，模型不能自行判定“已证实”或“本次新增”。
- 回传输入限制为 120 秒、1,048,576 个 UTF-16 码元。校验错误非零退出，发现数量不触发门禁。`responseWaitAndCheckMs` 统计本地重建、等待和校验时间。可在 answer 时用 `--model 名称` 记录宿主声明，默认未知。无法推算模型推理时间或费用。

### 数据存在哪里

普通取证 JSON 不建库。使用已登记任务或选中方法时会打开项目库。输出提示后，运行和反馈保存在用户本地 `~/.keeper` 下的 SQLite，使用 Node 内置模块。可用 `KEEPER_HOME` 指定固定的仓库外私有目录。按 Git 公共目录的真实路径、设备、文件号和创建时间区分本地仓库实例，同仓库的子目录和工作树共享历史。移动仓库或另行克隆会使用不同记录。

0.0.4 的库缺失实例信息，原文件保留，不自动认领。需要读取时在已核实归属的原仓库及备份上使用 50ebc8f。新库文件以 0600 创建，存储目录必须位于所有关联工作树之外。文件系统标识变化可能导致重新建档。请备份整个私有目录。

报告中 trace 只记录符合关联搜索条件的文件。hit 为仅命中，skipped 为读取未成功，read 为读取但未选中，clipped 为已匹配但未展示，packet 为放进提示。diagnostics 中的引用只用于排查，cost 为 null 表示未知。文字和引用集合相同的发现只编号一次。语义相似项仍需人判断。

保存材料摘要、片段位置、判定、所引用的代码行、缺口和反馈，提交间比较不存整段提示、完整源文件或原始对话。引用和反馈可能含敏感信息，数据库请留在本地。记录能证明提示里放了什么，不能证明模型看完了什么。

### 输出及边界

- 默认 `--format json`。查看 `range` 中的请求基线、共同祖先和目标提交。使用 --head 时只取已提交版本，不检出分支，不运行目标代码，不把工作区修改算进去。没有唯一共同祖先时非零退出。
- `--contract` 按仓库根目录的相对路径，从共同祖先读取。候选改写的契约只作为本轮改动。传错路径或明确指定的契约不可读时非零退出。
- `changes` 包含修改前后片段，模式变化时 `modes` 列出前后 Git 文件模式，例如 `100755 → 100644`。无法确认的工作区内容见 `gaps`。`related` 的 `via`、`match` 和 `excerpt` 给出关联依据。使用 Git 和 ast-grep 在 Python、JS、TS 查找同名定义与使用点，限一跳、每个关联文件一个匹配。调用关系仍需核实。其他语言只提供变更文本。重命名按删除和新增展示。
- 先看 `gaps` 和 `clipped`。首版最多检查 32 个变更路径、64 个符号、48 个命中文件、展示 12 个关联文件。每份变更展示首次差异附近最多 60 行，每段最多 4,000 字符。超出窗口、动态引用和间接别名可能漏掉。空结果不代表通过。
- 跳过常见生成目录、部分敏感路径、私钥标记、二进制、符号链接、子模块和超过 128 KiB 的文件。过滤不保证移除所有敏感内容。向任何外部模型提供真实项目材料前应检查授权和输出。JSON 包含快照 ID。独立评测提示省略 ID、分支名和提交消息，保留定位代码所需的文件名。

## P0.1 · 独立样例与回归判据

样例只供开发和验证，产品不导入其代码或读取答案。

需要 Python 3.9+ 与 Git 2.35+。在项目根目录运行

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

历史回答没有请求编号，不能作为新回答提交。`npm test` 会在隔离的临时目录将它们作为模拟输入，核对引用、报告与反馈，不调用模型，也不产生新的盲测结果。

第一份找到一个冲突，五条引用都对得上。第二份没有报告冲突。两份回答都指出了材料的局限，因此均为 `incomplete`，且 `errors` 为空。这里只验证这对合成样例，不能推算真实项目的准确率。

### P0.5 复验记录

在 f8f0644 的合成仓库上用两个无开发历史的独立 Codex 上下文分别接收一份 eval 提示，要求禁用工具。错误版报告一项风险，五处引用通过核对。合理版零发现，因调用方和输入类型未见而标为 incomplete。会话未使用工具，未验证宿主强制禁用能力、具体模型构建号及费用。另测八个并发回答只有一个入库，十六条并发反馈全部保留。后续版本请重新评测。

## P2 · 审查整个任务

沿用上文 k 函数。任务开始时记录目标和基线，输出候选入口与已有文档。改完后显式选择任务，避免多个分支互相借用意图。

```sh
k plan --intent '统一入口判断，保留独立执行条件'
k review --task TASK --worktree --mode daily --format prompt
k review --task TASK --head HEAD --mode daily --format prompt
k audit --focus '重复修复和状态写入' --base origin/main --head HEAD
k sample
k prefer COMPARISON A --note '解释了边界输入'
```

将 TASK、COMPARISON 换成前一步输出的编号。任务审查固定任务起点和目标，日常提示还附带期间各提交与文件。与任务起点不在同一历史链时需重新核对范围。审查暂存区仍只比较 HEAD，使用 --intent。任务与 audit 在范围包含根提交时都显式计入首次文件变更，不受 `log.showRoot` 影响。audit 缺省沿 HEAD 可见历史，返回多次修改的路径，交给当前对话按 focus 继续查证，合并提交可能没有文件明细。不会推断修改次数多就有问题。

同一输入有多次有效回答后，sample 从相邻回答随机抽一对有分歧的发现、一对相同发现（包括零发现）。展示共同范围、共同引用和匿名发现，遇损坏记录在标准错误流说明并跳过，手工复核模型文字中可能自报的身份。抽样逐条核验回答，无需载入反馈。按运行读取反馈时使用项目库索引。选 A、B、tie、both-wrong 或 unknown。登记偏好时再次核对项目、双方顺序和两份原回答，原回答损坏会拒绝写入。跳过不影响开发。偏好只影响该项目的比较记录，不能用作事实判据。抽样展示不含逐条目标、追查与行为对照的完整记录，不能据此判断这些内容已核实。

可选的 [post-commit 与 CI 示例](examples/review.sh) 使用同一 CLI。在目标项目根目录设置 KEEPER_CLI 为已构建的绝对路径，执行 sh /path/to/examples/review.sh origin/main HEAD。无参数比较 HEAD^ 和 HEAD，首次提交无父时明确失败。未自动安装，示例只生成本地 JSON，不要把私有内容输出到公开 CI 日志。用 python3 fixtures/task.py 重跑四次提交的合成身份、历史扫描和兼容写入对照。

## P3 · 可选运行取证

用 npm run fixture:derived -- /absolute/path/to/d1429a7/dist/cli.js 可加上旧版本对照。旧版本需从 d1429a7 独立解包并构建，且必须是你信任的程序。性能样例的计时是函数调用耗时，容器启动和处理器架构差异请另看 runs 与 host。

只在你明确批准的本地隔离环境使用。仅支持本地 Docker Unix socket、已有的可信 Linux Python 镜像（内含 /usr/local/bin/python，无生产凭据、预置卷或外部服务）和合成数据。首次先核对两个版本的入口和所选文件，授权仅限这一次命令。不会拉取镜像或在宿主上降级执行。

```sh
image=$(docker image inspect python:3.11-slim --format '{{.Id}}')
npm run fixture:runtime -- "$image"
npm run fixture:derived
# 对自己已审阅和授权的合成项目，使用 daily 请求编号
k probe RUN --allow-run --image "$image" --entry measure.py --include subject.py
k observations RUN
```

两边分别启动临时容器，只向标准输入传入点名文件，两个版本都要可读。无宿主目录挂载，断网、非 root、只读根目录，临时文件 16 MiB、内存 128 MiB、1 CPU、32 个进程、入口 15 秒、每路输出上限 256 KiB。记录会保存 UTF-8 文本输出，非二进制归档。损坏的一条标为 damaged 并非零退出，其他记录仍可看，使用前排除私密材料。超时或异常记录 incomplete。observed 只表示进程正常退出。业务结果由独立断言核对，运行日志不改写审查结论。Docker 可用性及隔离配置由宿主维护，未覆盖任意不可信镜像和多租户。环境缺失时命令明确报错，请保留复现步骤与缺口，不推断通过。

## P4 · 用反馈改进检查

日常开发无需开启。使用过 P4 试验提交时，请按[升级说明](OPERATIONS.md#从早期-p4-试验提交升级)核查材料使用记录和旧选择。先用 npm run fixture:rsi 在临时合成仓库跑完整操作。操作说明、JSON 数据格式、恢复和独立验收见 [操作手册](OPERATIONS.md)。检查触发的改善和退化是实际执行结果，样本分组、偏好和替换模型适配器为演示。没有自动发布、语义正确率保证或跨项目推广。

跨轮按材料和事故组保留开发与验证的分工。0.4.1 根据[使用记录](src/ledger.ts)在终验和批准前复查同一检查已测的严重正例。开发、验证从 trial 算起，封存从 judge 开封后算起。旧版缺少指纹时按原材料还原，无法核对时暂停同项目新试验。只有 `review` 显式传 `--selected` 才使用项目内已选定的触发调整。默认规则可随时独立运行。回放以原始规则及输入为准。
