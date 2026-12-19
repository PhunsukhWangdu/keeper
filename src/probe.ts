import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type { collect } from './evidence.js'

// Only the operator invokes this adapter. Neither the answer protocol nor a repository config can enable it.
type Options = { allowRun?: boolean; image?: string; entry?: string; include?: string[] }
const limits = { memoryMiB:128, cpus:1, pids:32, tmpMiB:16, seconds:15, outputBytes:262144 }
const bootstrap = `import json, os, pathlib, runpy, sys, tempfile
files, entry = json.load(sys.stdin)
os.chdir(tempfile.mkdtemp())
for name, text in files.items():
    path = pathlib.Path(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode())
sys.path.insert(0, os.getcwd())
runpy.run_path(entry, run_name="__main__")`

// The container's primary process retains its own deadline even if the host CLI exits.
const supervisor = `import subprocess, sys
try:
    sys.exit(subprocess.run([sys.executable, "-I", "-B", "-c", sys.argv[1]],
                            timeout=int(sys.argv[2])).returncode)
except subprocess.TimeoutExpired:
    sys.exit(124)`

function engine(image:string) {
  const endpoint = process.env.DOCKER_HOST || execFileSync('docker',
    ['context','inspect','--format','{{.Endpoints.docker.Host}}'], {encoding:'utf8',timeout:5000}).trim()
  if (!endpoint.startsWith('unix:///')) throw new Error('A local Docker socket is required')
  const docker = ['--host', endpoint, '--config', '/keeper-empty-' + randomUUID()]
  const id = execFileSync('docker',[...docker,'image','inspect','--format','{{.Id}}',image],
    {encoding:'utf8',timeout:5000}).trim()
  if (id !== image) throw new Error('Approved local Python image missing')
  return docker
}

function execute(docker:string[], image:string, input:string) {
  const name = 'keeper-' + randomUUID()
  const start = Date.now()
  const run = spawnSync('docker',[...docker,'run','--rm','--name',name,'--pull=never','-i',
    '--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--log-driver=none','--user=65534:65534','--pids-limit='+limits.pids,'--cpus='+limits.cpus,
    '--memory='+limits.memoryMiB+'m','--memory-swap='+limits.memoryMiB+'m',
    '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size='+limits.tmpMiB+'m',
    '--entrypoint=/usr/local/bin/python',image,'-I','-B','-c',supervisor,bootstrap,String(limits.seconds)],
    { input, encoding:'utf8', timeout:(limits.seconds+5)*1000, killSignal:'SIGKILL', maxBuffer:limits.outputBytes })
  let cleanup: string | undefined
  if (run.error || run.signal) {
    const removed = spawnSync('docker',[...docker,'rm','-f',name],{timeout:5000})
    if (removed.status !== 0) cleanup = 'Check container cleanup: ' + name
  }
  return {status:run.status, signal:run.signal, elapsedMs:Date.now()-start,
    stdout:run.stdout, stderr:run.stderr, error:run.error?.message, cleanup}
}

export function probe(context:ReturnType<typeof collect>, options:Options) {
  const {image,entry,include=[]} = options
  if (!options.allowRun || !entry || !image || !/^sha256:[a-f0-9]{64}$/.test(image))
    throw new Error('Specify --allow-run --image sha256:... --entry path.py')
  const paths = [...new Set([entry,...include])]
  const inputs = (['before','after'] as const).map(side => {
    const files = paths.map(path=>{
      const source = context.read(side,path)
      if (!source || path.split('/').some(part=>!part || part==='.' || part==='..'))
        throw new Error('Unavailable approved file: '+side+' '+path)
      return [path,source.text]
    })
    return {side, input:JSON.stringify([Object.fromEntries(files),entry])}
  })
  const docker = engine(image)
  const observations = inputs.map(({side,input})=>({side,...execute(docker,image,input)}))
  return {image,entry,paths,limits,at:new Date().toISOString(),range:context.evidence.range,observations,
    state: observations.every(r=>r.status===0 && !r.error) ? 'observed' : 'incomplete'}
}
