"use strict";
(function resultsCsvModule(){
  const FORMAT="sobery-results-v2";
  const FIELDS=[
    ["altitudeKm","Высота, км"],["inclinationDeg","Наклонение, °"],["planes","Плоскостей P"],["satsPerPlane","Спутников в плоскости S"],["phasing","Фазовый сдвиг F"],["pattern","Расстановка плоскостей"],["minElevationDeg","Минимальный угол места, °"],["freqGHz","Частота, ГГц"],["termTxDbm","Мощность терминала, дБм"],["termEffectiveAreaM2","Эффективная апертура, м²"],["termAntenna","Антенна терминала"],["satGOverTDbK","G/T спутника, дБ/К"],["bandwidthMHz","Полоса, МГц"],["rainZenithDb","Ослабление в дожде, дБ"],["useJ2","Учёт J2"],["window","Окно расчёта"]
  ];
  const HEAD=["Формат","ID","Тип","Время UTC","Комментарий",...FIELDS.map(f=>f[1]),"Спутников","Непрерывное покрытие, %","Перерыв p99, мин","Скорость на краю, Мбит/с","ТЗ выполнено","Прогноз покрытия","Прогноз скорости","Предположение","Вывод","Эксперимент"];
  const quoted=v=>'"'+String(v??"").replace(/"/g,'""')+'"';
  const number=v=>typeof v==="number"?String(v).replace(".",","):typeof v==="boolean"?(v?"1":"0"):v;
  const protect=v=>/^[=+\-@\t\r']/.test(v||"")?"'"+v:v||"";
  const unprotect=v=>/^'[=+\-@\t\r']/.test(v||"")?v.slice(1):v;
  function stringify(entries,current){
    const rows=entries.map(e=>({...e,type:e.experiment?"experiment":"attempt"}));
    if(current)rows.unshift({...App.experiments.snapshot(current),id:App.experiments.id(),at:new Date().toISOString(),note:"Текущее решение",type:"current"});
    return [HEAD,...rows.map(e=>[FORMAT,e.id||App.experiments.id(),e.type,e.at,protect(e.note),...FIELDS.map(([k])=>number(e.state[k])),number(e.metrics.satCount),number(e.metrics.continuousShare),number(e.metrics.gapP99Min),number(e.metrics.edgeRateMbps),e.passed?"да":"нет",e.experiment?.predictions.continuousShare||"",e.experiment?.predictions.edgeRateMbps||"",protect(e.experiment?.hypothesis),protect(e.experiment?.reflection),e.experiment?JSON.stringify(e.experiment):""])].map(row=>row.map(quoted).join(";")).join("\r\n");
  }
  function readRows(text){
    if(text.length>2*1024*1024)throw new Error("Файл слишком большой: допустимо до 2 МБ.");
    text=text.replace(/^\uFEFF/,"");const rows=[],row=[];let cell="",inside=false,closed=false;
    function pushCell(){row.push(cell);cell="";closed=false;}
    function pushRow(){pushCell();if(row.some(v=>v!==""))rows.push(row.slice());row.length=0;}
    for(let i=0;i<text.length;i++){
      const ch=text[i];
      if(inside){if(ch==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(ch==='"'){inside=false;closed=true;}else cell+=ch;}
      else if(ch==='"'&&!cell&&!closed)inside=true;
      else if(ch===";")pushCell();
      else if(ch==="\r"||ch==="\n"){if(ch==="\r"&&text[i+1]==="\n")i++;pushRow();}
      else if(closed||ch==='"')throw new Error("Нарушены кавычки CSV.");
      else cell+=ch;
      if(rows.length>102)throw new Error("В файле допускается до 100 записей журнала и текущее решение.");
    }
    if(inside)throw new Error("В CSV не закрыты кавычки.");
    if(cell||row.length||closed)pushRow();return rows;
  }
  function validateState(source){
    if(!source||typeof source!=="object"||Array.isArray(source))throw new Error("Нет параметров решения.");
    source=App.link.normalizeState(source);
    const state={};
    for(const [key] of FIELDS){
      const def=App.DEFAULT_STATE[key],raw=source[key],c=App.CONTROLS_ORBIT.concat(App.CONTROLS_LINK).find(c=>c.key===key);
      if(typeof def==="number"){
        if(raw===null||raw===undefined||String(raw).trim()==="")throw new Error("Не указан параметр «"+key+"».");
        const v=Number(String(raw).replace(",","."));
        if(!Number.isFinite(v)||v<c.min||v>c.max||(key!=="termEffectiveAreaM2"&&v!==def&&Math.abs((v-c.min)/c.step-Math.round((v-c.min)/c.step))>1e-6))throw new Error("Параметр «"+c.label+"» вне допустимого диапазона или шага.");
        state[key]=v;
      }else if(typeof def==="boolean"){
        if(![true,false,"0","1"].includes(raw))throw new Error("Некорректный признак J2.");state[key]=raw===true||raw==="1";
      }else{
        const allowed=key==="window"?["day"]:c.options.map(o=>o[0]);
        if(!allowed.includes(raw))throw new Error("Неизвестное значение «"+key+"».");state[key]=raw;
      }
    }
    if(state.phasing>=state.planes)throw new Error("Фазовый сдвиг должен быть меньше числа плоскостей.");return state;
  }
  function parse(text){
    const rows=readRows(text),head=rows.shift();
    const legacy=!!head?.includes("Усиление терминала, дБи");
    const expected=legacy?HEAD.map(h=>h==="Эффективная апертура, м²"?"Усиление терминала, дБи":h):HEAD;
    if(!head||head.length!==expected.length||head.some((h,i)=>h!==expected[i]))throw new Error("Нужен CSV, сохранённый кнопкой «Скачать CSV» в этой версии программы. Старые отчёты не содержат всех параметров.");
    if(!rows.length)throw new Error("В файле нет решений.");
    if(rows.length>101)throw new Error("В файле допускается до 100 записей журнала и текущее решение.");
    const ids=new Set();let currentCount=0;
    return rows.map((cells,index)=>{
      try{
        if(cells.length!==HEAD.length)throw new Error("Не совпадает число столбцов.");
        const data=Object.fromEntries(head.map((h,i)=>[h,cells[i]]));
        if(data["Формат"]!==(legacy?"sobery-results-v1":FORMAT))throw new Error("Неизвестная версия формата.");
        if(!["attempt","experiment","current"].includes(data["Тип"]))throw new Error("Неизвестный тип записи.");
        if(data["Тип"]==="current"&&++currentCount>1)throw new Error("В файле несколько текущих решений.");
        const id=data.ID;if(!id||id.length>200||ids.has(id))throw new Error("Пустой или повторяющийся ID решения.");ids.add(id);
        if(!Number.isFinite(Date.parse(data["Время UTC"])))throw new Error("Некорректная дата.");
        const values=Object.fromEntries(FIELDS.filter(([k])=>!legacy||k!=="termEffectiveAreaM2").map(([k,label])=>[k,data[label]]));
        if(legacy)values.termGainDbi=Number(data["Усиление терминала, дБи"].replace(",","."));
        const state=validateState(values);let experiment=null;
        if(data["Эксперимент"]){
          const raw=JSON.parse(data["Эксперимент"]),before=validateState(raw.before?.state),changed=App.experiments.changedKeys(before,state);
          const changedKey=raw.changedKey==="termGainDbi"?"termEffectiveAreaM2":raw.changedKey;
          if(!changed.includes(changedKey)||(!legacy&&!raw.legacy&&changed.length!==1))throw new Error("В эксперименте должен меняться один параметр.");
          experiment={before:{state:before},changedKey,legacy:changed.length>1,predictions:{continuousShare:data["Прогноз покрытия"],edgeRateMbps:data["Прогноз скорости"]},hypothesis:unprotect(data["Предположение"]).slice(0,500),reflection:unprotect(data["Вывод"]).slice(0,1000)};
          if(!App.experiments.PREDICTIONS.includes(experiment.predictions.continuousShare)||!App.experiments.PREDICTIONS.includes(experiment.predictions.edgeRateMbps))throw new Error("Некорректный прогноз.");
        }
        if((data["Тип"]==="experiment")!==!!experiment)throw new Error("Не совпадают тип и данные эксперимента.");
        return {id,at:new Date(data["Время UTC"]).toISOString(),note:unprotect(data["Комментарий"]).slice(0,1000),state,experiment,current:data["Тип"]==="current"};
      }catch(error){throw new Error(`Запись ${index+1}: ${error.message}`);}
    });
  }
  App.resultsCsv={stringify,parse,validateState};
})();
