'use strict'
const el = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const translations = all('[data-zh]').map(node => [node, node.textContent])
const project = 'https://github.com/PhunsukhWangdu/keeper'
const requested = new URL(location.href).searchParams.get('lang')
let zh = requested ? requested.startsWith('zh') : navigator.language.startsWith('zh')
let revision = 1
let copyTimer
const say = (en, cn) => zh ? cn : en

// Rows taken from fixtures/k01.py, grouped by Git snapshot.
// Every triple contains queue readiness, dashboard readiness and dispatch.
const samples = [
  [[true,true,null],[true,true,null],[true,true,null],[true,true,null],[false,false,null],[false,false,null]],
  [[true,true,null],[true,false,null],[true,false,null],[true,false,null],[false,false,null],[false,false,null]],
  [[true,true,true],[true,true,true],[true,true,false],[true,true,true],[false,false,false],[false,false,false]]
]
const source = [
  'ready = is_ready(job, finished)\nreturn ready, None',
  'ready = job["state"] == "queued" and not job["requires"]\nreturn ready, None',
  'ready = is_ready(job, finished)\nreturn ready, ready and slots > 0'
]
function updateCase(){
  const index = el('scenario').selectedIndex
  const [q,d,send] = samples[revision][index]
  const inconsistent = q !== d
  const ready = value => value ? say('Ready','已就绪') : say('Waiting','未就绪')
  all('[data-v]').forEach(btn => btn.setAttribute('aria-pressed', Number(btn.dataset.v)===revision))
  el('variant').textContent = [
    say('Original · shared rule','原版本 · 复用队列规则'),
    say('A · inline check','改法 A · 自行判断'),
    say('B · shared rule + dispatch','改法 B · 复用规则并判断派发')
  ][revision]
  el('logic').textContent = source[revision]
  el('logic').classList.toggle('issue',inconsistent)
  el('q').textContent = ready(q)
  el('d').textContent = ready(d)
  el('d').classList.toggle('warn',inconsistent)
  el('dispatch').textContent = send===null ? say('N/A','未判断') : send ? say('Send','可派发') : say('Hold','暂缓')
  el('result').textContent = inconsistent ? say('Mismatch','判断不一致') : say('Same readiness','就绪判断一致')
  el('result').parentNode.classList.toggle('warn',inconsistent)
  const why = [
    say('There are no dependencies. Both checks pass for this job.','这个任务没有依赖，两种检查都能通过。'),
    say('The dependency is complete. The job is ready.','依赖已经完成，任务就绪。'),
    say('The job stays ready. Zero slots prevent dispatch only.','没有空位只影响派发，任务依然就绪。'),
    say('The slot is back. Readiness never changed.','空位恢复，任务的就绪状态始终没变。'),
    say('An unfinished dependency keeps the job waiting.','还有一项依赖没有完成，任务需要等待。'),
    say('A completed job is no longer queued.','任务已经结束，不再处于排队状态。')
  ][index]
  el('reason').textContent = inconsistent
    ? say('The dependency is complete but still on the list. Patch A expects an empty list.','依赖虽然完成了，却还在列表里。改法 A 只认空列表，所以误判为未就绪。')
    : why
}
function translate(){
  clearTimeout(copyTimer)
  document.documentElement.lang = say('en','zh-CN')
  document.title = say('Keeper · Review beyond the diff','Keeper · 看见改动之外的代码')
  translations.forEach(([node,english])=>{ node.textContent = say(english,node.dataset.zh) })
  el('language').textContent = say('中文','EN')
  el('language').lang = say('zh-CN','en')
  el('language').setAttribute('aria-label',say('切换至中文','Switch to English'))
  el('art').setAttribute('aria-label',say('From the deleted call in dashboard.py to the original rule in scheduling.py.','从面板里被删除的调用追到调度文件中未改动的定义。'))
  document.querySelector('.tabs').setAttribute('aria-label',say('Version','代码版本'))
  el('scenario').setAttribute('aria-label',say('Scenario','任务条件'))
  el('guide').href = project + '/blob/main/' + say('README.md','README.zh-CN.md')
  el('download').href = say('keeper-en.mp4','keeper-zh.mp4')
  updateCase()
}
el('language').addEventListener('click',()=>{
  zh=!zh
  const url=new URL(location.href)
  url.searchParams.set('lang',say('en','zh'))
  try {history.replaceState(null,'',url)} catch {}
  translate()
})
el('scenario').addEventListener('change',updateCase)
all('[data-v]').forEach(button=>button.addEventListener('click',()=>{
  revision=Number(button.dataset.v)
  updateCase()
}))
el('copy').addEventListener('click',async()=>{
  const node = el('commands')
  try {
    await navigator.clipboard.writeText(node.textContent)
    el('copy').textContent = say('Copied','已复制')
  } catch {
    window.getSelection().selectAllChildren(node)
    el('copy').textContent = say('Selected · copy manually','已选中，请手动复制')
  }
  clearTimeout(copyTimer)
  copyTimer=setTimeout(()=>{el('copy').textContent=say('Copy commands','复制命令')},2800)
})
const film=el('film'), video=film.querySelector('video')
el('watch').addEventListener('click',()=>{
  video.src=el('download').href
  film.showModal()
  video.play().catch(()=>{})
})
el('close').addEventListener('click',()=>film.close())
film.addEventListener('close',()=>{video.pause();video.removeAttribute('src');video.load()})
film.addEventListener('click',event=>{
  if(event.target===film)film.close()
})
translate()

const art=el('art'), ctx=art.getContext('2d')
const motion=matchMedia('(prefers-reduced-motion: reduce)')
let start=performance.now(),current=0,target=0,frame=0,last=0
function draw(t) {
  frame=0
  if(!motion.matches && t-last<33){frame=requestAnimationFrame(draw);return}
  last=t
  const progress=motion.matches?1:Math.min(1,(t-start)/1150)
  current+=.16*(target-current)
  ctx.setTransform(2,0,0,2,20,28)
  ctx.clearRect(-10,-14,780,680)
  drawPress(ctx,1-.8*Math.pow(1-progress,4)+(motion.matches?0:.065*current),motion.matches?0:t/2000)
  if(!motion.matches && (progress<1||Math.abs(target-current)>.009||target===1))frame=requestAnimationFrame(draw)
}
function repaint(value){target=value;if(!frame)frame=requestAnimationFrame(draw)}
art.addEventListener('pointerenter',()=>repaint(1))
art.addEventListener('pointerleave',()=>repaint(0))
motion.addEventListener('change',()=>repaint(0))
repaint(0)
