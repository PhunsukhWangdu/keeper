import { meanings, roles } from './chain.js'
import { repeatedGoal, targets } from './review.js'
import { progress } from './diagnosis.js'
import type { Report } from './store.js'

export function report({ request, result, feedback,verification }: Report, format = 'json') {
  const summary = progress({request,result})
  const data = { ...request, status: 'pending', ...result, feedback, verification, progress:summary }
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
    lines.push('', result.bound ? '回答已绑定。' : '本次回答未能绑定，原请求仍等待有效回答。')
    lines.push(`保留 ${summary.retained} 项发现，过滤记录 ${summary.filtered} 项，核验错误 ${summary.errors} 项。`,
      `材料缺口 ${summary.gaps} 项，模型自述限制 ${summary.limitations} 项，未核实完整的目标 ${summary.uncheckedGoals} 项。`)
    if (summary.uncheckedQuestions) lines.push('尚未核实的追查项 '+summary.uncheckedQuestions+' 项。')
    if (summary.partial) lines.push('关联材料有截取，补查引用仅证明对应行。')
    if (summary.partial===null) lines.push('没有可核实的最终截取状态。')
    if (summary.outside) lines.push(`各项记录共 ${summary.outside} 次包外快照引用通过核验。`)
    if (!result.findings.length) lines.push('', '没有可报告的发现，不能据此判定通过。')
    if (verification?.length) lines.push('','引用核验只确认位置。独立复核意见单列，不改变原答完成状态。')
    for (const f of result.findings) {
      const check=verification?.find(v=>v.finding===f.id)
      const verdict=f.verdict === 'risk' ? '风险' : '待确认'
      const title=check ? verdict+' · '+({pending:'待独立复核',unknown:'依据不足',refuted:'复核反驳',supported:'复核支持',disputed:'复核有分歧',damaged:'复核记录损坏'} as const)[check.state]
        : verdict
      lines.push('', `## ${f.id} · ${title} · 引用文本 ${f.origin === 'unknown' ? '是否新增未知' : f.origin}`)
      literal([f.decision, '触发条件　' + f.scenario, '影响　' + f.impact,
        ...f.refs.map((r,i) => `${check ? ('id' in r ? r.id : 'R'+(i+1))+' ' : ''}${r.side} ${r.path}:${r.line} [${r.source}] ${r.quote}`)].join('\n'))
      for (const item of check?.records ?? []) {
        if ('state' in item) continue
        literal([`复核　${item.reviewer} · ${item.outcome}　${item.refs.join(' ')}`,
          ...(item.chain ? roles.map(role=>meanings[role]+'　'+item.chain![role].join(' ')+
            (item.missing?.includes(role) ? '（缺证）' : '')) : []),
          '依据　'+item.reason,'反例　'+item.counterexample].join('\n'))
      }
    }
    for (const d of result.diagnostics) {
      literal([`未采纳原答发现 ${d.index+1}`,
        ...(d.invalid ?? []).map(i=>`引用 ${i.index+1}　${i.reason}`),
        ...d.refs.map(r=>`有效引用　${r.side} ${r.path}:${r.line}　${r.quote}`)].join('\n'))
    }
    if (summary.errors && result.bound)
      lines.push('', `重验请用 keeper replay ${id}，按新编号重新审查。已保留核验记录，完整原答请在宿主留存。`)
    if (!result.bound) lines.push('回答未绑定，尚未核验引用。')
    else if (summary.verified) lines.push(`有 ${summary.verified} 次引用通过原文核验，业务关联仍需复核。`)
    else lines.push('没有通过原文核验的引用。')
    literal(`模型（宿主声明） ${result.model ?? '未知'} · 费用未知 · 回传处理 ${result.responseWaitAndCheckMs} ms · ${result.finishedAt}`)
  }
  if (summary.contrast && !result?.contrast) lines.push('行为对照尚未核实。')
  if (result?.contrast) {
    const c=result.contrast
    lines.push('## 行为对照 · 模型推演，未实测')
    literal([c.state==='cited'?'有引用':c.state==='partial'?'仍有缺口':'未核实',
      '输入　'+(c.pair ?? '未知'),'应得　'+(c.expected ?? '未知'),
      '基线　'+(c.before ?? '未知'),'目标　'+(c.after ?? '未知'),
      ...c.refs.map(r=>`${r.side} ${r.path}:${r.line} [${r.source}] ${r.quote}`),
      ...c.unknown.map(s=>'未验证　'+s)].join('\n'))
  }
  const revisit=evidence.scopeInput.revisit
  if (revisit) lines.push('本次追查源于 '+revisit.source+'，上轮未决说法不作为事实。')
  if (evidence.scopeInput.goals || revisit) {
    lines.push('## 核验记录 · 引用原文不能证明行为通过')
    targets(evidence.scopeInput).forEach(({target,kind},i)=>{
      const row = result?.goals?.[i]
      const state = row?.state==='cited' ? '有引用' : row?.state==='partial' ? '仍有缺口' : '未核实'
      const title=`${i+1} ${kind==='question'?'待核说法':'业务目标'}　${target} · ${state}`
      if (!row) return literal(title)
      const legacy = row.invalid?.includes(repeatedGoal)
      const heading = legacy ? title+' · 历史重号记录，无法确认每条原话对应的引用' : title
      if (row.entries) literal(heading)
      for (const entry of row.entries ?? [row]) {
        literal(['row' in entry ? '原回答第 '+entry.row+' 项（重号）' : heading,
          entry.observation ?? '',
          ...(entry.refs ?? []).map(r=>`${r.side} ${r.path}:${r.line} [${r.source}] ${r.quote}`),
          ...(entry.unknown ?? []).map(s=>'未验证　'+s)].join('\n'))
      }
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
