const methods = {
  ownership: ['.', '找同一决策的其他入口，比较同一输入。排除分工和读写投影差异。'],
  lifecycle: ['=|\\b(await|retry|resume|save|write|emit|update)\\b', '核对状态写入、事件、中断、恢复及重试。区分幂等重放与重复副作用。'],
  scope: ['\\b(if|return|throw|except|else|default|catch)\\b|[?:<>]', '逐项说明新条件排除了哪些输入。缺少需求、授权时列疑问，并查合法例外。'],
  coupling: ['test|spec|assert|mock|spy', '尝试等价重构和行为变异，找无效断言。顺序本身属契约时允许约束。'],
  identity: ['hash|key|equal|dedup|==|\\b(id|set|map)\\b', '只改诊断字段再改业务字段，对比最终身份和去重结果。'],
  cost: ['for|while|select|scan|read|load|map\\(', '检查高频入口是否重复扫描历史。区分审计迁移，固定有效工作量扩大规模。'],
  patches: ['.', '沿历史查多处重复修补，区分旧数据兼容读取与重新产生旧写入。'],
}
export function checks(text: string, disabled: string[]) {
  for (const name of disabled) if (!Object.hasOwn(methods, name)) throw new Error('Unknown check: ' + name)
  return Object.entries(methods).map(([name, [pattern, method]]) => {
    const hit = new RegExp(pattern,'i').exec(text)
    if (disabled.includes(name) || !hit) return { name, state:'skipped', reason: disabled.includes(name) ? 'disabled' : 'no signal' }
    return { name, state:'requested', reason: pattern === '.' ? 'baseline' : hit[0], method }
  })
}
