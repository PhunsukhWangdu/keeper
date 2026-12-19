"""Build independent traces for a four-commit task using synthetic, constant sources."""
import os, subprocess, tempfile, pathlib, sys, json

def make(path):
    root=pathlib.Path(path)
    root.mkdir()
    env=dict(PATH=os.environ['PATH'], HOME=str(root), GIT_CONFIG_NOSYSTEM='1')
    def run(*args):
        return subprocess.check_output(args, cwd=root, env=env, text=True).strip()
    def git(*args):
        return run('git','-c','user.name=Fixture','-c','user.email=test@example.invalid',*args)
    def update(file, source):
        (root/file).write_text(source+'\n')
        git('add',file)
        git('commit','-qm','update module')
    git('init','--template=','-q','-b','main')
    update('terms.md','Identity is the customer number, regardless of trace ID. Views agree on identity. Only audit scans history. Legacy input must be written in current format.')
    update('domain.py','def identity(n, trace): return n')
    update('view.py','from domain import identity as lookup')
    update('save.py','def save(old): return "current"')
    update('read.py','def read(rows, audit): return len(list(rows)) if audit else 0')
    probe='from domain import identity as key;from view import lookup;from save import save;from read import read;import json;print(json.dumps([key(7,"a")==key(7,"b"),key(7,"a")==lookup(7,"a"),save(True),save(False),read(range(128),False),read(range(128),True)]))'
    counter = """from read import read
class Rows:
    def __init__(self):
        self.count=0
    def __iter__(self):
        for i in range(128):
            self.count+=1
            yield i
for audit in [False,True]:
    rows=Rows()
    read(rows,audit)
    print(rows.count)
"""
    for branch in ['main','a','b']:
        if branch!='main':
            git('checkout','-qb',branch,'main')
            bad=branch=='a'
            update('domain.py','def identity(n, trace): return (n,trace)' if bad else 'def identity(n, trace): return (n)')
            update('view.py','def lookup(n, trace): return n' if bad else 'from domain import identity\nlookup = identity')
            update('save.py','def save(old): return "legacy" if old else "current"' if bad else 'def save(old):\n    return "current"')
            update('read.py','def read(rows, audit): return len(list(rows))' if bad else 'def read(rows, audit): return sum(1 for _ in rows) if audit else 0')
        result=json.loads(run(sys.executable,'-B','-S','-c',probe))
        assert result==([False,False,'legacy','current',128,128] if branch=='a' else [True,True,'current','current',0,128])
        visits=list(map(int,run(sys.executable,'-B','-S','-c',counter).splitlines()))
        assert visits==([128,128] if branch=='a' else [0,128])
        print('rows visited',visits)
        print(branch,git('rev-parse','HEAD'),result)
    git('checkout','-q','main')

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        make(sys.argv[1] if len(sys.argv)>1 else tmp+'/repo')
