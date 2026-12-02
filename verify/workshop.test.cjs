"use strict";
(function workshopTests(){
  const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
  const {JSDOM,VirtualConsole}=require("jsdom");
  const root=path.resolve(__dirname,".."),plain=v=>JSON.parse(JSON.stringify(v));
  async function createApp(){
    const errors=[],console=new VirtualConsole();console.on("jsdomError",e=>errors.push(e));
    const dom=new JSDOM(fs.readFileSync(path.join(root,"index.html"),"utf8"),{url:"https://workshop.test/",runScripts:"outside-only",pretendToBeVisual:true,virtualConsole:console});
    const w=dom.window,queue=[];let time=0;
    w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
    w.requestAnimationFrame=callback=>{queue.push(callback);return queue.length;};w.cancelAnimationFrame=()=>{};
    w.confirm=()=>true;
    for(const el of w.document.querySelectorAll("script[src]")){
      const src=el.getAttribute("src");
      if(src==="js/app.js"){
        w.App.globe={...w.App.globe,init(){},resize:()=>false,readColors(){},draw(){},setCoverage(){}};
        w.App.chart={drawMargin(){},drawSweep(){}};
      }
      w.eval(fs.readFileSync(path.join(root,src),"utf8"));
    }
    const $=id=>w.document.getElementById(id);
    async function until(predicate,label="UI did not settle"){
      for(let i=0;i<1500;i++){
        if(predicate()){assert.equal(errors.length,0,errors.map(e=>e.stack).join("\n"));return;}
        time+=16;const batch=queue.splice(0);
        for(const fn of batch)fn(time);
        await new Promise(resolve=>setTimeout(resolve,1));
      }
      assert.fail(label+": "+errors.map(e=>e.stack).join("\n"));
    }
    function value(id,v,event="change"){$(id).value=String(v);$(id).dispatchEvent(new w.Event(event,{bubbles:true}));}
    async function ready(){await until(()=>!$("actExport").disabled,"calculation did not finish");}
    async function importCsv(csv){
      Object.defineProperty($("resultsFile"),"files",{configurable:true,value:[{size:Buffer.byteLength(csv),text:async()=>csv}]});
      $("resultsFile").dispatchEvent(new w.Event("change"));
      await until(()=>!$("actImport").disabled,"CSV import did not finish");await ready();
    }
    const app={dom,w,A:w.App,$,value,until,ready,importCsv,close:()=>dom.window.close()};
    await ready();return app;
  }
  test("boots without Task tab; real-time to 10 min/s, default 1 min/s",async()=>{
    const app=await createApp();try{
      assert.equal(app.$("tabTask"),null);assert.equal(app.$("viewTask"),null);
      assert.equal(app.$("tabSummary").getAttribute("aria-selected"),"true");
      assert.equal(app.$("timeSpeed").value,"60");assert.equal(app.$("timeSpeedLabel").textContent,"1 мин/с");
      app.value("timeSpeedNumber",1);assert.equal(app.$("timeSpeed").value,"1");assert.match(app.$("timeSpeedLabel").textContent,/Реальное/);
      app.value("timeSpeedNumber",600);assert.equal(app.$("timeSpeed").value,"600");assert.equal(app.$("timeSpeedLabel").textContent,"10 мин/с");
      app.value("timeSpeedNumber",-10);assert.equal(app.$("timeSpeed").value,"1");
      app.value("timeSpeedNumber",900);assert.equal(app.$("timeSpeed").value,"600");
      app.$("modeToggle").click();app.$("tabCheck").click();app.$("modeToggle").click();
      assert.equal(app.$("tabSummary").getAttribute("aria-selected"),"true");
      assert.equal(app.A.selftest.run().every(t=>t.pass),true);
    }finally{app.close();}
  });
  test("predict, calculate, save, compare, export and restore in a clean session",async()=>{
    const app=await createApp();let file;
    try{
      const original=plain(app.A.state);
      app.$("tabExperiment").click();app.$("experimentStart").click();
      assert.equal(app.$("parameterControls").disabled,true);assert.equal(app.$("actReset").disabled,true);
      app.value("experimentValue",700,"input");
      assert.deepEqual(plain(app.A.state),original,"draft leaked into live model");
      assert.equal(app.$("experimentRun").disabled,true);
      app.value("predictCoverage","unknown");assert.equal(app.$("experimentRun").disabled,true);
      app.value("predictRate","down");assert.equal(app.$("experimentRun").disabled,false);
      const hypothesis='=1+1;\n"Зона шире"';app.value("experimentHypothesis",hypothesis,"input");
      app.$("experimentRun").click();
      await app.until(()=>!app.$("experimentOutcome").hidden,"experiment did not finish");
      assert.equal(app.A.state.altitudeKm,700);assert.equal(app.A.session.all().length,0);
      assert.match(app.$("experimentComparison").textContent,/Покрытие|покрытие/);
      app.$("experimentKeep").click();assert.equal(app.A.session.all().length,0,"empty reflection accepted");
      const reflection='Вывод;\n"скорость" <script>bad()</script>';
      app.value("experimentReflection",reflection,"input");app.$("experimentKeep").click();await app.ready();
      assert.equal(app.$("parameterControls").disabled,false);assert.equal(app.A.session.all().length,1);
      const saved=app.A.session.all()[0];assert.equal(saved.experiment.hypothesis,hypothesis);assert.equal(saved.experiment.before.state.altitudeKm,550);
      app.value("logNote","Второе решение");app.$("logAdd").click();
      assert.equal(app.$("compareControls").hidden,false);assert.notEqual(app.$("compareA").value,app.$("compareB").value);
      assert.equal(app.$("logTable").querySelector("script"),null);
      app.A.session.download=(name,text)=>{file=text;};app.$("actExport").click();
      assert.ok(file);assert.equal(app.A.resultsCsv.parse(file).length,3);
    }finally{app.close();}
    const clean=await createApp();try{
      await clean.importCsv("\ufeff"+file);assert.equal(clean.A.state.altitudeKm,700);assert.equal(clean.A.session.all().length,2);
      const experiment=clean.A.session.all().find(e=>e.experiment);
      assert.equal(experiment.experiment.before.state.altitudeKm,550);assert.match(experiment.experiment.reflection,/<script>/);
      assert.equal(clean.$("savedExperimentComparison").querySelector("script"),null);
      const expected=clean.A.model.solve({...clean.A.state});assert.equal(clean.A.session.all()[0].metrics.edgeRateMbps,expected.metrics.edgeRateMbps);
      await clean.importCsv(file);assert.equal(clean.A.session.all().length,2,"duplicate import created entries");
      const previous=JSON.stringify(clean.A.session.all());
      await clean.importCsv(file.replace('"700"','"1200"'));assert.match(clean.$("importStatus").textContent,/Не удалось/);
      assert.equal(JSON.stringify(clean.A.session.all()),previous,"invalid import changed journal");
    }finally{clean.close();}
  });
  test("cancel and save-with-revert restore the baseline",async()=>{
    const app=await createApp();try{
      app.$("experimentStart").click();app.value("experimentValue",800,"input");app.$("experimentCancel").click();await app.ready();
      assert.equal(app.A.state.altitudeKm,550);assert.equal(app.A.session.all().length,0);
      app.$("experimentStart").click();app.value("experimentValue",800,"input");app.value("predictCoverage","up");app.value("predictRate","down");app.$("experimentRun").click();
      await app.until(()=>!app.$("experimentOutcome").hidden);app.value("experimentReflection","Проверили влияние высоты","input");app.$("experimentRevert").click();await app.ready();
      assert.equal(app.A.state.altitudeKm,550);assert.equal(app.A.session.all().length,1);assert.equal(app.A.session.all()[0].state.altitudeKm,800);
    }finally{app.close();}
  });
  test("rain and antenna changes recalculate coverage; fast successive edits cannot reuse stale coverage",async()=>{
    const app=await createApp();try{
      const target={...app.A.DEFAULT_STATE,altitudeKm:900,inclinationDeg:87.9,planes:12,satsPerPlane:12,pattern:"star",minElevationDeg:15};
      const r=app.A.model.solve(target);app.A.session.add(r,"Контрольная конфигурация");
      app.$("logNote").value="refresh";app.$("logAdd").click();app.$("logTable").querySelector('.restore[data-i="1"]').click();await app.ready();
      assert.equal(app.A.state.altitudeKm,900);
      app.value("num_rainZenithDb",10);
      assert.equal(app.$("actExport").disabled,true,"stale result remained exportable");
      await app.ready();const expected=app.A.model.solve({...app.A.state});app.$("logAdd").click();
      assert.equal(app.A.session.all()[0].metrics.continuousShare,expected.metrics.continuousShare);
      assert.equal(expected.metrics.continuousShare,0);
      app.$("controlsLink").querySelector('[data-value="dish"]').click();await app.ready();app.$("logAdd").click();
      const dish=app.A.model.solve({...app.A.state});assert.equal(app.A.session.all()[0].metrics.continuousShare,dish.metrics.continuousShare);
      app.value("num_altitudeKm",600);app.value("num_altitudeKm",900);app.value("num_rainZenithDb",0);await app.ready();app.$("logAdd").click();
      assert.equal(app.A.session.all()[0].metrics.continuousShare,app.A.model.solve({...app.A.state}).metrics.continuousShare);
    }finally{app.close();}
  });
  test("CSV preserves defaults and rejects malformed or incompatible data",async()=>{
    const app=await createApp();try{
      const A=app.A,s={...A.DEFAULT_STATE,planes:12,phasing:8};const r=A.model.solve(s);
      const entry={...A.experiments.snapshot(r),id:"one",at:"2026-11-30T00:00:00Z",note:"'Примечание"};
      const csv=A.resultsCsv.stringify([entry]);const rows=A.resultsCsv.parse(csv);
      assert.equal(A.link.antennaGainDbi(rows[0].state),43.2);assert.equal(rows[0].state.phasing,8);assert.equal(rows[0].note,entry.note);
      assert.throws(()=>A.resultsCsv.parse(csv.replace('"550"','"1200"')));
      assert.throws(()=>A.resultsCsv.validateState({...s,planes:3.5}));
      assert.throws(()=>A.resultsCsv.validateState({...s,inclinationDeg:20}));
      assert.throws(()=>A.resultsCsv.parse("old;csv\n1;2"));
      assert.throws(()=>A.resultsCsv.parse(csv.slice(0,-1)));
      assert.equal(A.experiments.direction(20.01,20.02,"continuousShare"),"same");
      assert.equal(A.experiments.assess(entry,entry,{continuousShare:"unknown",edgeRateMbps:"same"})[0].match,null);
      assert.throws(()=>A.experiments.candidate(s,"planes",8));
    }finally{app.close();}
  });
  test("ECI/ECEF toggle leaves the model unchanged; power and effective aperture are student controls",async()=>{
    const app=await createApp();try{
      const original=JSON.stringify(app.A.state), rate=app.A.model.solve({...app.A.state}).metrics.edgeRateMbps;
      assert.equal(app.A.globe.getFrame(),"eci");
      app.value("coordinateFrame","ecef");assert.equal(app.A.globe.getFrame(),"ecef");
      app.value("coordinateFrame","eci");assert.equal(JSON.stringify(app.A.state),original);
      assert.equal(app.A.CONTROLS_LINK.find(c=>c.key==="termTxDbm").level,undefined);
      assert.equal(app.A.CONTROLS_LINK.find(c=>c.key==="termEffectiveAreaM2").level,undefined);
      app.value("num_termTxDbm",36);await app.ready();
      assert.equal(app.A.state.termTxDbm,36);assert.ok(app.A.model.solve({...app.A.state}).metrics.edgeRateMbps>rate);
      app.value("num_termEffectiveAreaM2","0,3");await app.ready();
      assert.equal(app.A.state.termEffectiveAreaM2,0.3);
      assert.doesNotMatch(app.$("linkFacts").textContent,/NaN/);
      app.$("experimentStart").click();app.value("experimentParam","termEffectiveAreaM2");
      app.value("experimentValue",0.4,"input");app.value("predictCoverage","unknown");app.value("predictRate","up");app.$("experimentRun").click();
      await app.until(()=>!app.$("experimentOutcome").hidden);app.value("experimentReflection","Увеличили эффективную апертуру","input");app.$("experimentKeep").click();await app.ready();
      const e=app.A.session.all()[0];assert.equal(e.experiment.changedKey,"termEffectiveAreaM2");
      assert.deepEqual(plain(app.A.experiments.changedKeys(e.experiment.before.state,e.state)),["termEffectiveAreaM2"]);
      const file=app.A.resultsCsv.stringify(app.A.session.all());assert.equal(app.A.resultsCsv.parse(file)[0].state.termEffectiveAreaM2,0.4);
    }finally{app.close();}
  });
})();
