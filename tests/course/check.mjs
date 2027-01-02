import fs from "node:fs";
import {pathToFileURL} from "node:url";
import {execFileSync as run} from "node:child_process";
import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT || "playwright");
const b=await chromium.launch(process.env.CHROME?{channel:"chrome"}:{});
try {
  const p=await b.newPage({offline:true});
  const errors=[];
  p.on("pageerror",err=>errors.push(err.message));
  await p.goto(pathToFileURL("dist/Satellight/index.html").href);
  await p.waitForFunction("init && !busy");
  const dir="dist/check/course/";
  fs.mkdirSync(dir,{recursive:true});
  run("c++",["-std=c++17","-O2","-Itests/course","-I../SateLink/tests/print","-Idist/arduino/SateLink/src","tests/course/extra.cpp","-o",dir+"extra"]);
  const list=process.argv.includes("--public") ? [] : fs.readdirSync(dir).filter(n=>n.endsWith(".0"));
  if(list.length) assert.equal(list.length,25);
  else assert(process.argv.includes("--public"));
  let passed=0,empty=0;
  for(const mode of ["2","3"]) for(const file of [...list,"extra"]){
    const text=file==="extra"?run(dir+file):fs.readFileSync(dir+file);
    const binary=file==="extra"?run(dir+file,mode==="3"?["1","group"]:["1"]):fs.readFileSync(dir+file.replace(/0$/,mode));
    if(!text.length){ assert(!binary.length);empty++;continue; }
    const result=await p.evaluate(async bytes=>{
      state.paused=true;
      const src=Uint8Array.from(bytes);
      const rec=create("serial");
      const isolated=new WebAssembly.Instance(compiled).exports;
      for(let i=0;i<src.length;i+=13) ingest(rec,src.slice(i,i+13),1700000000+i/1000,true,isolated);
      const offline=create("binary");
      ingest(offline,src,1700000000,true);
      const report=courseTranscript(rec);
      session=rec.name; end=rec.rows.length;
      while(busy) await new Promise(resolve=>setTimeout(resolve,10));
      await poll();
      show("messages");chooseMessages("raw");
      return {report,values:rec.v,offline:offline.v,stats:rec.stats,lines:rec.messages?.map(x=>x[1]).join(""),
        trail:rec.trail.length,feed:$("messageFeed").textContent};
    },Array.from(binary));
    const {report,values,offline,lines,trail,stats,feed}=result;
    assert.equal(report.raw,text.toString(),file);
    assert.equal(report.pending+report.invalid,0,file);
    assert.deepEqual(values,offline,file);
    assert.equal(stats.duplicate||0,0,file);
    if(!file.includes("UnitJ_03")) assert.equal(lines,text.toString(),file);
    if(file.includes("UnitJ_04")) {assert.equal(trail,6);assert.equal(values.altitude_msl_m,545.4);assert.match(feed,/GPGGA/);}
    if(file.includes("UnitJ_03")) {assert.equal(values.Tin,26.31);assert.match(feed,/SECEP,2,TEMP,NA/);}
    if(file.includes("UnitF_03")) assert.equal(values.ax,.125);
    if(file.includes("UnitF_02")) assert.equal(values.ax,.125);
    if(file.includes("UnitE_01")) assert.equal(values.ADC0,530);
    if(file.includes("UnitD_02")) assert.equal(values.Tin,26.31);
    if(file==="extra"){
      let learned=false,batched=false;
      for(let off=0;off<binary.length;off+=21+binary.readUInt16LE(off+17)){
        if(binary[off+3]===244 && binary[off+27]===2) learned=true;
        if(binary[off+3]===246) batched=true;
      }
      assert(learned && batched);
      assert.equal(values.ADC0,530);assert.equal(values.ADC1,531);
      assert.equal(values.Vbatt,7.12);assert.equal(values.longitude,120.21);assert.equal(trail,2);
      assert.match(feed,/未知/);assert.equal(stats.unknown||0,0);
      await p.screenshot({path:"dist/check/course-binary.png"});
    }
    passed++;
  }
  assert.deepEqual(errors,[]);
  console.log("Full byte matches via Wasm + 13-byte serial chunks",passed,"empty sketches",empty);
} finally {await b.close()}
