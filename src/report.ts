import type { Run, FeedbackRow } from './store.js'

export function report({ request, result, feedback }: Run & {feedback:FeedbackRow[]}, format = 'json') {
  const data = { ...request, status: 'pending', ...result, feedback }
  if (format === 'json') return JSON.stringify(data, null, 2)
  const { evidence, mode, id, version, digest, createdAt } = request
  const { range, contract, gaps, changes, related } = evidence
  const lines = [`# Keeper 审查 · ${data.status}`, '', `运行 ${id} · ${mode} · v${version} · ${createdAt}`]
  if (request.materialVersion && request.materialVersion!==version)
    lines.push('', '原始材料版本 v'+request.materialVersion)
  if (result?.checkedBy) lines.push('', '回传核验版本 v'+result.checkedBy)
  if (request.replayOf) lines.push('', '回放自 ' + request.replayOf)
  // Render arbitrary file names, quotes, feedback and model text as inert literal blocks.
  function literal(text: string) {
    lines.push('', text.split(/\r\n?|\n/).map(s => '    ' + s).join('\n'), '')
  }
  if (!result) lines.push('', '等待回答，尚无结论。')
  else {
    if (!result.bound) lines.push('', '本次回答未能绑定，原请求仍等待有效回答。')
    if (!result.findings.length) lines.push('', '没有可报告的发现，不能据此判定通过。')
    for (const f of result.findings) {
      lines.push('', `## ${f.id} · ${f.verdict === 'risk' ? '风险' : '待确认'} · 引用文本 ${f.origin === 'unknown' ? '是否新增未知' : f.origin}`)
      literal([f.decision, '触发条件　' + f.scenario, '影响　' + f.impact,
        ...f.refs.map(r => `${r.side} ${r.path}:${r.line} [${r.source}] ${r.quote}`)].join('\n'))
    }
    for (const d of result.diagnostics) literal('未采纳发现中的有效引用 ' + d.refs.map(r => r.path + ':' + r.line).join(', '))
    lines.push('已核对引用原文，业务关联仍需复核。')
    literal(`模型（宿主声明） ${result.model ?? '未知'} · 费用未知 · 回传处理 ${result.responseWaitAndCheckMs} ms · ${result.finishedAt}`)
  }
  if (evidence.scopeInput.goals) {
    lines.push('## 业务目标 · 引用原文不能证明行为通过')
    evidence.scopeInput.goals.forEach((target,i)=>{
      const row = result?.goals?.[i]
      const state = row?.state==='cited' ? '有引用' : row?.state==='partial' ? '仍有缺口' : '未核实'
      literal([`${i+1} ${target} · ${state}`,row?.observation ?? '',
        ...(row?.refs ?? []).map(r=>`${r.side} ${r.path}:${r.line} [${r.source}] ${r.quote}`),
        ...(row?.unknown ?? []).map(s=>'未验证　'+s)].join('\n'))
    })
  }
  lines.push('## 范围与缺口')
  literal([`请求基线 ${range.base}`, `before ${range.before}`, `after  ${range.after}`, `摘要 ${digest}`,
    `变更文件 ${changes.length}/${evidence.changedCount}`, `契约 ${contract?.path ?? '未提供'}`,
    ...changes.flatMap(c => [
      ...(c.modes ? [`文件模式 ${c.path} ${c.modes.before ?? '–'} → ${c.modes.after ?? '–'}`] : []),
      ...c.versions.map(v => `${v.side} ${v.path}:${v.start}-${v.end}`)]),
    ...(evidence.scopeInput?.method ? ['取证方法 ' + evidence.scopeInput.method] : []),
    ...(evidence.scopeInput?.lesson ? ['试用查法 ' + evidence.scopeInput.lesson] : []),
    ...(evidence.extra ?? []).map(s=>`补查 ${s.side} ${s.path}:${s.start}-${s.end}`),
    ...related.map(({excerpt: s}) => `关联 ${s.path}:${s.start}-${s.end}${s.clipped ? '（截取）' : ''}`),
    ...(evidence.scopeInput?.task ? ['任务编号 ' + evidence.scopeInput.task] : []),
    ...(evidence.scopeInput?.history?.commits ?? []).map(c => c.id + ' ' + c.paths.join(', ')),
    ...(evidence.scopeInput?.intent ? ['任务 ' + evidence.scopeInput.intent] : []),
    ...(evidence.checks ?? []).map(c => [c.name, c.state, c.reason].join(' ')),
    ...(evidence.local?.included ?? []).map(p => '已纳入 ' + p),
    ...(evidence.local?.omitted ?? []).map(p => '未纳入 ' + p),
    ...evidence.trace.map(r => '检索 ' + r.path + ' ' + r.state + (r.reason ? ' ' + r.reason : '')),
    ...gaps.map(g => '取证缺口　' + g), ...(result?.limitations ?? []).map(s => '未验证　' + s),
    ...(result?.errors ?? []).map(s => '错误　' + s)].join('\n'))
  if (feedback.length) {
    lines.push('## 反馈')
    for (const f of feedback) literal('state' in f ? '反馈记录损坏，无法核验' : `${f.at} ${f.kind} ${f.finding ?? id} ${f.note}`)
  }
  return lines.join('\n')
}
