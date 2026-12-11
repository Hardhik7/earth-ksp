export function designStage(stats, requested) {
  const index = Math.max(0, Math.min(requested, stats.designStages.length - 1));
  const data = stats.designStages[index] ?? { stage: 0, deltaV: 0, twr: 0, time: 0, engines: 0 };
  return { index, ...data };
}

export function designReadout(stats, requested) {
  const stage = designStage(stats, requested);
  const row = (name, value) => '<div><small>'+name+'</small> '+value+'</div>';
  return row('Mass', Math.round(stats.mass).toLocaleString()+' kg')+row('Thrust',(stats.thrust/1000).toFixed(1)+' kN')+
    row('Isp',stats.isp.toFixed(1)+' s')+row('TWR',stats.twr.toFixed(2))+
    '<nav><button aria-label="Previous stage" data-mobile="prev" '+(stage.index ? '' : 'disabled')+'>‹</button> Stage '+stage.stage+
    ' <button aria-label="Next stage" data-mobile="next" '+(stage.index+1 < stats.designStages.length ? '' : 'disabled')+'>›</button></nav>'+
    row('Δv',Math.round(stage.deltaV)+' m/s')+row('Burn time',stage.time.toFixed(1)+' s')+
    row('Starting TWR',stage.twr.toFixed(2))+row('Engines',stage.engines);
}
