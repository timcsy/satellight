"""Run the local course sketches without copying their source into the repository."""
from pathlib import Path
import subprocess,tempfile,sys,os
root=Path(sys.argv[1] if len(sys.argv)>1 else '../各校檔案/教學程式')
out=Path("dist/check/course")
out.mkdir(exist_ok=True,parents=True)
parts=['#include "boards.h"','#include <chrono>']
runs=[]
for path in sorted(root.glob('Unit */*/*.ino')):
    fast=os.environ.get("COURSE_IMU")=="1" and path.stem.startswith(("UnitF_02","UnitF_03","UnitF_04"))
    j=path.stem.startswith("UnitJ")
    source=path.read_text(encoding="utf-8-sig")
    if j:
        source=source.replace('#include "RF_Config.h"',(path.parent/'RF_Config.h').read_text())
    source='\n'.join(l for l in source.splitlines() if not l.startswith(('#include','#pragma')))
    if path.stem.startswith('UnitJ_04'):
        source=source.replace('// TODO: forward','RF_UART.println(latest); // forward')
    if 'PingPong' in path.stem:
        source=source.replace('// TODO: if cmd','if (!strcmp(cmd,"PING")) RF_UART.println("PONG"); // if cmd')
    for mode in range(4):
        ns='case'+str(len(runs))
        port='RF_UART' if j else 'Serial'
        code=source.replace(port+'.print','Telemetry.print') if mode else source
        parts.append('namespace '+ns+' {\n'+code+'\n}\n#undef RF_UART\n#undef GNSS_UART\n#undef ONE_WIRE_BUS')
        target='Serial2' if j else 'Serial'
        runs.append('''{
  UART &dst=%s; tick=1000;Serial.tx.clear();Serial2.tx.clear();
  auto start=std::chrono::steady_clock::now();
  assert(Telemetry.begin(dst,%d));
  if(%d) assert(Telemetry.groupLines());
  %s::setup();
  Serial2.rx="PING\\r\\n";
  for(int i=0;i<%d;i++){
    Serial5.rx="$GPGGA,123519,4807.038,N,01131.000,E,1,08,0.9,545.4,M,46.9,M,,*47\\r\\n";
    %s::loop();tick+=%d;assert(Telemetry.poll());
  }
  assert(Telemetry.flush() && !Telemetry.errors());
  auto ns=std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now()-start).count();
  fprintf(stderr,"%%lld %%zu %%zu\\n",(long long)ns,sizeof(Telemetry),sizeof(SateLink::AutoSchema));
  if(!bench) {FILE *f=fopen("%s/%s.%d","wb");assert(f);
  fwrite(dst.tx.data(),1,dst.tx.size(),f);fclose(f);}
}'''%(target,int(mode>=2),int(mode==3),ns,120 if fast else 6,ns,0 if fast else 1000,out,path.stem,mode))
assert len(runs)==100,len(runs)
with tempfile.TemporaryDirectory() as tmp:
    src=Path(tmp)/'run.cpp'
    src.write_text('\n'.join(parts+['int main(int argc,char**){bool bench=argc>1;']+runs+['}']))
    subprocess.run(['c++','-std=c++17','-O2','-Itests/course','-I../SateLink/tests/print','-I'+os.environ.get('COURSE_SRC','dist/arduino/SateLink/src'),src,'-o',tmp+'/test'],check=True)
    if os.getenv("COURSE_EXE"):
        import shutil
        shutil.copy(tmp+'/test',os.environ['COURSE_EXE'])
    subprocess.run([tmp+'/test'],check=True,stderr=subprocess.PIPE)
for p in sorted(out.glob('*.0')):
    assert p.read_bytes()==p.with_suffix('.1').read_bytes(),p
    print(p.stem,len(p.read_bytes()),p.with_suffix('.2').stat().st_size,p.with_suffix('.3').stat().st_size)
