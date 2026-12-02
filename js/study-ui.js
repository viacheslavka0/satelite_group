"use strict";
(function studyUiModule(){
  const $=id=>document.getElementById(id),f=App.fmt;
  const esc=text=>String(text??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const names={up:"увеличится",down:"уменьшится",same:"не изменится",unknown:"пока не знаю"};
  const actualNames={up:"увеличилось",down:"уменьшилось",same:"без заметного изменения"};
  const controls=()=>App.CONTROLS_ORBIT.concat(App.CONTROLS_LINK);
  function valueLabel(key,value){
    const c=controls().find(c=>c.key===key);
    if(c?.options)return c.options.find(o=>o[0]===value)?.[1]||value;
    if(typeof value==="boolean")return value?"да":"нет";
    return typeof value==="number"?f.num(value,c?.displayDigits??(c?.step<1?1:0))+(c?.unit?" "+c.unit:""):value;
  }
  function comparison(before,after,predictions){
    const changes=App.experiments.changedKeys(before.state,after.state).map(key=>{
      const c=controls().find(c=>c.key===key);
      return `<li>${esc(c?.label||key)}: <b>${esc(valueLabel(key,before.state[key]))}</b> → <b>${esc(valueLabel(key,after.state[key]))}</b></li>`;
    }).join("");
    const assessments=predictions?App.experiments.assess(before,after,predictions):[];
    const rows=App.experiments.METRICS.map(m=>{
      const d=Number((after.metrics[m.key]-before.metrics[m.key]).toFixed(m.digits)),a=assessments.find(a=>a.key===m.key);
      const verdict=a?`<div class="prediction-verdict">Прогноз: ${esc(names[a.predicted])}. `+(a.match===null?`Результат: ${actualNames[a.actual]}.`:a.match?"Прогноз совпал.":`Получилось иначе: ${actualNames[a.actual]}.`)+"</div>":"";
      return `<tr><td>${m.label}${verdict}</td><td class="n">${f.num(before.metrics[m.key],m.digits)}</td><td class="n">${f.num(after.metrics[m.key],m.digits)}</td><td class="n">${d>0?"+":""}${f.num(d,m.digits)} ${m.deltaUnit||m.unit}</td></tr>`;
    }).join("");
    return (changes?`<ul class="changed-params">${changes}</ul>`:"<p>Параметры решений совпадают.</p>")+`<div class="table-scroll"><table class="readout comparison"><thead><tr><th>Показатель</th><th>До / A</th><th>После / Б</th><th>Изменение</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function setup(handlers){
    let baseline=null,outcome=null,trial=null,waiting=false;
    const parameter=$("experimentParam"),numeric=$("experimentValue"),choice=$("experimentChoice"),coverage=$("predictCoverage"),rate=$("predictRate");
    const status=message=>{$("experimentStatus").textContent=message;};
    function updateRun(){$("experimentRun").disabled=waiting||!coverage.value||!rate.value;}
    function fillTarget(){
      if(!baseline)return;const c=controls().find(c=>c.key===parameter.value);
      $("experimentOriginal").textContent="Сейчас: "+valueLabel(c.key,baseline.state[c.key]);
      numeric.hidden=!!c.options;choice.hidden=!c.options;
      if(c.options){choice.innerHTML=c.options.map(([v,label])=>`<option value="${v}">${label}</option>`).join("");choice.value=baseline.state[c.key];}
      else{numeric.min=c.min;numeric.max=c.key==="phasing"?baseline.state.planes-1:c.max;numeric.step=c.step;numeric.value=baseline.state[c.key];}
      coverage.value="";rate.value="";updateRun();
    }
    function end(message){
      baseline=outcome=trial=null;waiting=false;$("experimentStart").hidden=false;$("experimentActive").hidden=true;handlers.lock(false);status(message);
    }
    $("experimentStart").addEventListener("click",()=>{
      if(!handlers.ready())return;baseline=App.experiments.snapshot(handlers.result());
      const expert=document.body.classList.contains("expert");
      parameter.innerHTML=controls().filter(c=>c.level!=="expert"||expert).map(c=>`<option value="${c.key}">${c.label}</option>`).join("");
      $("experimentStart").hidden=true;$("experimentActive").hidden=false;$("experimentForm").disabled=false;$("experimentOutcome").hidden=true;
      $("experimentHypothesis").value="";$("experimentReflection").value="";$("experimentCancel").disabled=false;
      handlers.lock(true);fillTarget();status("Исходное решение зафиксировано. Выберите одно изменение и сделайте прогноз.");
    });
    parameter.addEventListener("change",fillTarget);coverage.addEventListener("change",updateRun);rate.addEventListener("change",updateRun);
    $("experimentRun").addEventListener("click",()=>{
      if(!baseline||waiting||!coverage.value||!rate.value)return;
      try{
        const c=controls().find(c=>c.key===parameter.value),next=App.experiments.candidate(baseline.state,c.key,c.options?choice.value:numeric.value);
        trial={before:baseline,changedKey:c.key,predictions:{continuousShare:coverage.value,edgeRateMbps:rate.value},hypothesis:$("experimentHypothesis").value.trim()};
        waiting=true;$("experimentForm").disabled=true;$("experimentCancel").disabled=true;status("Считаю результат эксперимента…");handlers.apply(next);
      }catch(error){status(error.message);}
    });
    $("experimentCancel").addEventListener("click",()=>{
      if(!baseline||waiting)return;const state=baseline.state;end("Эксперимент отменён. Восстановлено исходное решение.");handlers.apply(state);
    });
    function save(revert){
      const reflection=$("experimentReflection").value.trim();
      if(!outcome||!reflection){status("Запишите короткий вывод по результатам опыта.");return;}
      const original=baseline.state;handlers.save(outcome,reflection,{...trial,reflection});
      end("Эксперимент сохранён в журнале. Можно продолжить свободный поиск или начать следующий опыт.");if(revert)handlers.apply(original);
    }
    $("experimentKeep").addEventListener("click",()=>save(false));$("experimentRevert").addEventListener("click",()=>save(true));
    function onCalculated(result){
      if(!waiting)return;waiting=false;outcome=result;$("experimentOutcome").hidden=false;$("experimentCancel").disabled=false;
      $("experimentComparison").innerHTML=comparison(baseline,App.experiments.snapshot(result),trial.predictions);status("Расчёт готов. Сравните результат с прогнозом и запишите вывод.");
    }
    function updateComparison(){
      const entries=handlers.entries(),a=entries.find(e=>e.id===$("compareA").value),b=entries.find(e=>e.id===$("compareB").value);
      $("savedComparison").innerHTML=a&&b&&a.id!==b.id?comparison(a,b):"";
      $("compareSame").hidden=!a||!b||a.id!==b.id||entries.length<2;
      const selected=b?.experiment;$("savedExperiment").hidden=!selected;
      if(selected){$("savedExperimentComparison").innerHTML=comparison(selected.before,b,selected.predictions);$("savedHypothesis").textContent=(selected.legacy?"Опыт импортирован из v5: при пересчёте усиления в площадь изменяются несколько полей. ":"")+(selected.hypothesis||"Предположение не записано.");$("savedReflection").textContent=selected.reflection;}
    }
    function renderComparison(){
      const entries=handlers.entries();
      for(const [id,fallback]of[["compareA",1],["compareB",0]]){
        const select=$(id),previous=select.value;
        select.innerHTML=entries.map(e=>`<option value="${esc(e.id)}">${esc(e.note||"Без комментария")} · ${f.num(e.metrics.satCount,0)} КА · ${esc(new Date(e.at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"}))}</option>`).join("");
        select.value=entries.some(e=>e.id===previous)?previous:entries[Math.min(fallback,entries.length-1)]?.id||"";
      }
      if(entries.length>=2&&$("compareA").value===$("compareB").value){$("compareA").value=entries[1].id;$("compareB").value=entries[0].id;}
      $("compareEmpty").hidden=entries.length>=2;$("compareControls").hidden=entries.length<2;updateComparison();
    }
    $("compareA").addEventListener("change",updateComparison);$("compareB").addEventListener("change",updateComparison);
    return{active:()=>!!baseline,onCalculated,renderComparison};
  }
  App.studyUI={setup,comparison};
})();
