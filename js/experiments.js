"use strict";
(function experimentsModule() {
  const METRICS=[
    {key:"satCount",label:"Спутников",unit:"",digits:0},
    {key:"continuousShare",label:"Непрерывное покрытие",unit:"%",deltaUnit:"п. п.",digits:1},
    {key:"gapP99Min",label:"Перерыв на 99 % площади",unit:"мин",digits:1},
    {key:"edgeRateMbps",label:"Скорость на краю зоны",unit:"Мбит/с",digits:0}
  ];
  const PREDICTIONS=["up","down","same","unknown"];
  const clone=value=>JSON.parse(JSON.stringify(value));
  function id(){return typeof crypto!=="undefined"&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);}
  function snapshot(result){return {state:clone(result.state),metrics:clone(result.metrics),effectiveElevationDeg:result.effectiveElevationDeg,passed:App.model.allPassed(result),failed:result.requirements.filter(r=>!r.pass).map(r=>r.label)};}
  function changedKeys(before,after){return Object.keys(App.DEFAULT_STATE).filter(key=>before[key]!==after[key]);}
  function candidate(before,key,raw){
    const c=App.CONTROLS_ORBIT.concat(App.CONTROLS_LINK).find(c=>c.key===key);
    if(!c)throw new Error("Выберите параметр эксперимента.");
    const state={...before};
    if(c.options){if(!c.options.some(o=>o[0]===raw))throw new Error("Выберите значение параметра.");state[key]=raw;}
    else{
      const v=Number(String(raw).trim().replace(",","."));
      const max=key==="phasing"?before.planes-1:c.max;
      if(String(raw).trim()===""||!Number.isFinite(v)||v<c.min||v>max)throw new Error(`Задайте значение от ${c.min} до ${max}.`);
      state[key]=Number((c.min+Math.round((v-c.min)/c.step)*c.step).toFixed(6));
    }
    if(state.phasing>=state.planes)throw new Error("При таком числе плоскостей текущий фазовый сдвиг недопустим. Сначала измените его отдельным опытом.");
    if(changedKeys(before,state).length!==1)throw new Error("Измените значение: в эксперименте проверяется один параметр.");
    return state;
  }
  function direction(before,after,key){const m=METRICS.find(m=>m.key===key);const a=Number(before.toFixed(m.digits)),b=Number(after.toFixed(m.digits));return b>a?"up":b<a?"down":"same";}
  function assess(before,after,predictions){return ["continuousShare","edgeRateMbps"].map(key=>{const actual=direction(before.metrics[key],after.metrics[key],key),predicted=predictions[key];return {key,actual,predicted,match:predicted==="unknown"?null:predicted===actual};});}
  App.experiments={METRICS,PREDICTIONS,clone,id,snapshot,changedKeys,candidate,direction,assess};
})();
