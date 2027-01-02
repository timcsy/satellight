"""Compare both versions with the same local sketches. No network or board tools."""
from pathlib import Path
from statistics import median
import os, shutil, subprocess, sys, tempfile
trials=31
totals={}
results={}
with tempfile.TemporaryDirectory() as temp:
    for label,rev in [('previous','1568ec9'),('current',None)]:
        root=Path(temp)
        if rev:
            archive=subprocess.check_output(['git','-C','../SateLink','archive',rev,'arduino/SateLink/src'])
            subprocess.run(['tar','-xf','-','-C',temp],input=archive,check=True)
            src=root/'arduino/SateLink/src'
        else:
            src=Path('../SateLink/arduino/SateLink/src')
        dest=root/label
        shutil.copytree(src,dest)
        for h in Path('profile').glob('*.h'): shutil.copy(h,dest)
        exe=root/(label+'.bin')
        env=dict(os.environ,COURSE_SRC=str(dest),COURSE_EXE=str(exe))
        result=subprocess.check_output([sys.executable,'tests/course/replay.py',*sys.argv[1:]],env=env,text=True)
        rows=result.splitlines()
        assert len(rows)==25
        results[label]=result
        totals[label]=[]
    for trial in range(trials):
        order=list(results)
        if trial%2: order.reverse()
        for label in order:
            timing=subprocess.run([root/(label+'.bin'),'bench'],check=True,stderr=subprocess.PIPE)
            data=[list(map(int,row.split())) for row in timing.stderr.splitlines()]
            assert len(data)==100
            totals[label].append(data)
    for label,result in results.items():
        print(label,'Channel/AutoSchema',totals[label][0][0][1:])
        for mode,name in enumerate(('original','text','binary','group')):
            samples=[sum(d[0] for d in trial[mode::4]) for trial in totals[label]]
            total=sum(int(row.split()[max(mode,1)]) for row in result.splitlines())
            print(name,total,'bytes',median(samples)/1000,'us')
        print(result,flush=True)
