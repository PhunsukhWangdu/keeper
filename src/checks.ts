const methods = {
  ownership: ['.', '找同一决策的其他入口，比较同一输入。排除分工和读写投影差异。'],
  lifecycle: ['=|\\b(await|retry|resume|save|write|emit|update)\\b', '核对状态写入、事件、中断、恢复及重试。区分幂等重放与重复副作用。'],
  scope: ['\\b(if|return|throw|except|else|default|catch)\\b|[?:<>]', '逐项说明新条件排除了哪些输入。缺少需求、授权时列疑问，并查合法例外。'],
  coupling: ['test|spec|assert|mock|spy', '尝试等价重构和行为变异，找无效断言。顺序本身属契约时允许约束。'],
  identity: ['hash|key|equal|dedup|==|\\b(id|set|map)\\b', '只改诊断字段再改业务字段，对比最终身份和去重结果。'],
  cost: ['for|while|select|scan|read|load|map\\(', '检查高频入口是否重复扫描历史。区分审计迁移，固定有效工作量扩大规模。'],
  patches: ['.', '沿历史查多处重复修补，区分旧数据兼容读取与重新产生旧写入。'],
}
export type Change = { check: string; action:'extend'|'replace'; term: string }
export function signals(changes: {path:string; versions:{text:string}[]}[]) {
  return changes.flatMap(c => [c.path, ...c.versions.map(v => v.text)]).join('\n')
}
export function checks(text: string, disabled: string[], strategy: Change[] = [], focus?:ReturnType<typeof lesson>) {
  for (const name of disabled) if (!Object.hasOwn(methods, name)) throw new Error('Unknown check: ' + name)
  return Object.entries(methods).map(([name, [pattern, method]]) => {
    let hit = new RegExp(pattern,'i').exec(text)?.[0]
    for (const change of strategy) {
      if (change.check !== name) continue
      const match = text.toLowerCase().includes(change.term.toLowerCase()) ? change.term : undefined
      hit = change.action === 'replace' ? match : hit ?? match
    }
    if (focus?.check===name && !disabled.includes(name))
      return {name,state:'requested',reason:'lesson',contrast:focus.contrast,chain:focus.chain,method:method+' '+focus.method+' 给出支持和可能推翻判断的证据，缺口写入 limitations。'}
    if (disabled.includes(name) || !hit) return { name, state:'skipped', reason: disabled.includes(name) ? 'disabled' : 'no signal' }
    return { name, state:'requested', reason: pattern === '.' ? 'baseline' : hit, method }
  })
}

// Only names of reusable operations cross projects. No incident text is
// interpolated into a different review, even when the host supplies the ID.
const comparisons = {
  chain:'固定一个可达输入，从用户最终看到的结果反推决定它的操作，再从实际入口正推，核实两条路径相接。',
  contrast:'从明确承诺反推应区分的两种输入或历史。沿改动逐步代入，寻找首次丢失区别的地方，查后续是否还能还原。反查允许合并或不可达的情形。',
  interrupt:'固定同一对象，在关键事实发生前、发生后但流程尚未完成时分别中断。沿写入、恢复、下次读取追到用户结果。区分尚未发生与已经生效，核对允许撤销或重放的反例。',
  boundary:'固定其余输入，只改变一个决定结果的条件。比较边界两侧及恰好相等时各入口最终读回的结果。核对是否有不同职责或合法例外。',
}

export const lessonSyntax = 'CHECK:'+Object.keys(comparisons).join('|')+'[:trace]'

export function lesson(value:string) {
  if (typeof value!=='string') throw new Error('Expected lesson name')
  const [check,comparison,step,...rest] = value.split(':')
  if (!Object.hasOwn(methods,check) || !Object.hasOwn(comparisons,comparison) ||
      (step!==undefined && step!=='trace') || rest.length)
    throw new Error('Expected '+lessonSyntax)
  return {check,trace:step==='trace',contrast:comparison==='contrast' || undefined,chain:comparison==='chain' || undefined,method:comparisons[comparison as keyof typeof comparisons]}
}
