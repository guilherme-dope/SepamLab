const $=id=>document.getElementById(id)
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const fmt=x=>x.toLocaleString('pt-BR',{maximumFractionDigits:5})
const labels={kWTot:'Potência ativa',kVATot:'Potência aparente',kVArTot:'Potência reativa',Ia:'Corrente A',Ib:'Corrente B',Ic:'Corrente C',Ig:'Corrente de terra',Hz:'Frequência',PFTot:'Fator de potência',Vab:'Tensão A–B',Vbc:'Tensão B–C',Vca:'Tensão C–A',Van:'Tensão A–N',Vbn:'Tensão B–N',Vcn:'Tensão C–N',BkrTr:'Disparo',ReqRst:'Reset necessário',BkrLoc:'Bloqueio remoto',ThmTr:'Disparo térmico',ThmAlm:'Alarme térmico',OpHrsCnt:'Horas de operação',BkrOpCnt:'Operações',CtlFlt:'Falha de controle',I0Sum:'Corrente residual',ResV0:'Tensão residual',VTFlt:'Falha de TP',CTFlt:'Falha de TC'}
const title=k=>labels[k]||k.replace(/^Ind/,'Entrada ').replace(/^DigOut/,'Saída ').replace(/^Prot/,'Proteção ').replace(/^Trip_/,'Disparo · ').replace(/^Dmd/,'Demanda · ')
const tabs=['Medições','Digitais','Registradores','Tráfego','Eventos']
let profiles,state,r,id='',tab=0,search='',base=0,timer,version=0,busy=false,editing=false
const word=a=>r.words[a]??0
function raw(f){return f.w===2?word(f.a)*65536+word(f.a+1):word(f.a)}
function value(f){
  if(f.bit!=null)return (word(f.a)>>f.bit)&1
  let v=raw(f)
  if(/^(kWTot|kVArTot|PFTot|kW[abc]|kVAr[abc])$/.test(f.key)&&v>=2**(16*f.w-1))v-=2**(16*f.w)
  return Number((v*10**f.exp).toFixed(6))
}
function toast(msg){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(timer);timer=setTimeout(()=>$('toast').hidden=true,4000)}
async function request(url,options){
  const response=await fetch(url,options),data=await response.json()
  if(!response.ok)throw Error(data.error||'Falha no servidor.')
  return data
}
async function poll(full=false,wanted=id){
  if(busy)return
  const v=++version
  try{
    const next=await request('/state?id='+wanted)
    if(v!==version)return
    $('offline').hidden=true
    const changed=id!==(next.selected?.id||'')
    render(next,full||changed)
  }catch(e){$('offline').hidden=false;console.error(e)}
}
async function act(op,extra={},msg=''){
  if(busy)return
  busy=true;version++
  try{
    const data=await request('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,id,...extra})})
    $('popup').close()
    if(id!==data.selected?.id){tab=0;search='';base=0}
    render(data,true)
    if(op==='merge')toast(data.added+' adicionados · '+data.skipped+' já existentes preservados')
    else if(msg)toast(msg)
  }catch(e){if($('popup').open)$('error').textContent=e.message;else toast(e.message)}
  finally{busy=false}
}
function list(){
  const s=$('filter').value.toLowerCase()
  const html=state.list.filter(x=>(x.name+' '+x.ip+' '+x.model).toLowerCase().includes(s)).map(x=>
    '<button data-id="'+x.id+'" class="'+(x.id===id?'active':'')+'"><i class="dot '+(x.online?'good':x.error?'bad':'')+'"></i><b>'+esc(x.name)+'<small>'+x.model+' · '+x.ip+':'+x.port+'</small></b></button>').join('')
  if($('list').innerHTML!==html)$('list').innerHTML=html||'<p>Nenhum dispositivo</p>'
}
function render(next,full){
  if(JSON.stringify(r?.waves)!==JSON.stringify(next.selected?.waves))full=true
  state=next;r=state.selected;id=r?.id||''
  $('total').textContent=state.list.length
  $('health').textContent=state.list.filter(x=>x.online).length+' em escuta  ·  '+state.list.reduce((s,x)=>s+x.clients,0)+' conexões'
  list()
  $('workspace').hidden=!r;$('empty').hidden=!!r
  if(!r)return
  $('name').textContent=r.name
  $('meta').innerHTML='SEPAM '+r.model+' &nbsp; · &nbsp; '+r.ip+':'+r.port+' &nbsp; · &nbsp; ID '+r.unit+' &nbsp; <span class="pill '+(r.online?'':'gray')+'">'+(!r.online?'Parado':r.clients?r.clients+' conectado(s)':'Em escuta')+'</span>'
  $('toggle').textContent=r.online?'Parar relé':'Iniciar relé'
  $('warn').hidden=!r.error;$('warn').textContent=r.error
  const fields=profiles[r.model]
  $('metrics').innerHTML=['kWTot','Ia','Vab','Hz'].map(k=>{
    const f=fields.find(f=>f.key===k)
    return '<button data-metric="'+k+'">'+title(k)+'<strong>'+fmt(value(f))+' <em>'+f.unit+'</em></strong><small>'+k+' · '+loc(f)+'</small></button>'
  }).join('')
  if(full){
    $('tabs').innerHTML=tabs.map((s,i)=>'<button class="'+(tab===i?'on':'')+'" data-tab="'+i+'">'+s+'</button>').join('')
    $('controls').innerHTML=tab<2?'<input id="q" aria-label="Buscar tag" placeholder="Buscar tag ou endereço" value="'+esc(search)+'"><button id="reset">Zerar valores</button><span id="hits"></span>':tab===2?'<label>Início decimal</label><input type="number" id="base" min="0" max="65535" value="'+base+'"><button id="go">Ir</button><span>Palavras de 16 bits</span>':tab===4?'<select id="queue" aria-label="Fila"><option value="0">Fila 1 · 64</option><option value="1">Fila 2 · 112</option></select><span id="qinfo"></span>':'<b id="req"></b><span>Últimos 80 pedidos · atualização automática</span>'
    if($('queue'))$('queue').onchange=panel
    if($('q'))$('q').oninput=e=>{search=e.target.value;panel()}
    panel()
  } else if(tab>=3)panel()
  else if(tab===0)updateLive()
  else if(tab===2&&!$('panel').contains(document.activeElement)&&!$('panel').querySelector('[data-dirty]'))panel()
}
const loc=f=>f.w===2?f.a+'–'+(f.a+1):String(f.a)
function entry(key,v,u=''){
  return '<input aria-label="'+key+'" id="v'+key+'" inputmode="decimal" value="'+v+'"><span class="unit">'+u+'</span><button data-set="'+key+'">Aplicar</button>'
}
function panel(){
  let heads,rows=[]
  if(tab<2){
    heads=tab?['Sinal','Palavra / bit','Coil','Estado']:['Grandeza','Registro','Bruto','Valor simulado']
    const fields=profiles[r.model].filter(f=>(f.bit!=null)===(tab===1))
    const rank=f=>Object.keys(labels).includes(f.key)?Object.keys(labels).indexOf(f.key):100
    const clean=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    for(const f of fields.sort((a,b)=>rank(a)-rank(b)||a.a-b.a)){
      const k=f.key,v=value(f),coil=tab?f.a*16+f.bit:''
      if(!clean([title(k),k,loc(f),coil].join(' ')).includes(clean(search.trim())))continue
      const label='<b>'+esc(title(k))+'</b><small>'+k+'</small>'
      rows.push(tab?[label,f.a+' / '+f.bit,coil,'<button class="switch '+(v?'enabled':'')+'" data-bit="'+k+'">'+(v?'1 · Ativo':'0 · Inativo')+'</button>']:[label,loc(f),'<code id="raw'+k+'">'+raw(f)+'</code>',entry(k,String(v).replace('.',','),f.unit)+' <button class="wave '+(r.waves[k]?'running':'')+'" data-wave="'+k+'">'+(r.waves[k]?(r.waves[k].mode==='sine'?'Senoide':'Rampa')+' · '+fmt(r.waves[k].period)+' s':'∿ Simular')+'</button>'])
    }
    $('hits').textContent=rows.length+' de '+fields.length+' sinais'
  }else if(tab===2){
    heads=['Endereço','Hex','Bits 15 → 0','Decimal']
    for(let a=base;a<Math.min(base+32,65536);a++){
      const v=word(a)
      rows.push([a,'0x'+v.toString(16).toUpperCase().padStart(4,'0'),'<code>'+v.toString(2).padStart(16,'0').match(/..../g).join(' ')+'</code>',entry(a,v)])
    }
  }else if(tab===4){
    const q=r.queues[+$('queue').value]
    $('qinfo').textContent=q.pending+' na fila · '+q.acks+' lotes confirmados · '+q.clears+' limpezas'+(q.lost?' · Fila cheia, perda de eventos':'')
    heads=['Hora local','Sinal','Endereço hex','Estado','Lote','Entrega']
    rows=q.history.map(e=>[new Date(e.time).toLocaleTimeString('pt-BR',{hour12:false,fractionalSecondDigits:3,hour:'2-digit',minute:'2-digit',second:'2-digit'}),esc(e.key),'0x'+e.address.toString(16).toUpperCase(),e.value?'Ativo':'Inativo',e.seq??'—',e.stage])
  }else{
    heads=['Hora','ID','Função','Início','Qtd.','Resposta · hex']
    $('req').textContent=r.requests+' pedidos'
    rows=r.log.map(l=>[new Date(l.time).toLocaleTimeString('pt-BR'),l.uid,'FC '+String(l.fc).padStart(2,'0'),l.addr,l.qty,l.error?'Exceção '+l.error:'<code>'+l.hex+(l.hex.length===32?'…':'')+'</code>'])
  }
  $('panel').innerHTML=rows.length?'<table><thead><tr>'+heads.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table>':'<div class="notice">'+(tab===4?'Altere um sinal em Digitais para gerar um evento.':tab===3?'Aguardando leituras Modbus TCP de um cliente.':'Nenhum sinal encontrado.')+'</div>'
}
function modal(html){
  $('form').innerHTML=html+'<p id="error" role="alert"></p>'
  $('popup').showModal()
}
function simulate(key){
  const f=profiles[r.model].find(x=>x.key===key)
  const current=r.waves[key],v=value(f),step=10**f.exp
  const round=x=>Number((Math.round(x/step)*step).toFixed(6))
  const delta=Math.max(step,Math.abs(v)*0.1)
  const preset=key==='PFTot'?[0.8,1]:key==='Hz'?[59.8,60.2]:v?[round(v-delta),round(v+delta)]:[0,100*step]
  const number=(name,label,x)=>'<label>'+label+'<input name="'+name+'" inputmode="decimal" required value="'+String(x).replace('.',',')+'"></label>'
  modal('<h2>'+esc(title(key))+'</h2><small>'+key+' · '+esc(r.name)+' · passo '+fmt(step)+' '+f.unit+'</small>'+
    '<label>Forma de onda<select name="mode"><option value="sine">Senoide</option><option value="ramp">Rampa crescente</option></select></label>'+
    '<svg viewBox="0 0 360 72" id="curve" aria-label="Dois ciclos"><path d="M0 36 H360 M180 0 V72" stroke="#badcd4" stroke-dasharray="4 4"/><path id="trace" fill="none" stroke="#008669" stroke-width="2.5"/></svg>'+
    '<div class="bar">'+number('min','Mínimo',current?.min??preset[0])+number('max','Máximo',current?.max??preset[1])+'</div>'+
    number('period','Período (s)',current?.period??20)+
    '<small>Ao parar, o valor manual volta. Aplicar outro valor encerra a simulação.</small>'+
    '<div class="bar">'+(current?'<button type="button" id="endWave">Parar</button>':'')+'<button type="button" id="cancel">Cancelar</button><button class="primary">'+(current?'Atualizar':'Iniciar')+'</button></div>')
  const form=$('form'),mode=form.elements.mode
  mode.value=current?.mode||'sine'
  mode.onchange=()=>$('trace').setAttribute('d',mode.value==='ramp'?'M0 63 L180 9 V63 L360 9':Array.from({length:121},(_,i)=>(i?'L':'M')+(i*3)+' '+(36+27*Math.cos(i*Math.PI/30))).join(' '))
  mode.onchange()
  if(current)$('endWave').onclick=()=>act('wave',{key,wave:null},'Valor manual restaurado')
  form.onsubmit=e=>{
    e.preventDefault()
    const wave=Object.fromEntries(new FormData(form))
    for(const k of ['min','max','period']){
      if(!wave[k].trim())return $('error').textContent='Preencha todos os campos.'
      wave[k]=Number(wave[k].replace(',','.'))
    }
    act('wave',{key,wave},'Simulação ativa · '+key)
  }
}
function updateLive(){
  for(const f of profiles[r.model]){
    const el=$('v'+f.key)
    if(!el||!r.waves[f.key])continue
    $('raw'+f.key).textContent=raw(f)
    if(document.activeElement!==el&&!el.dataset.dirty)el.value=String(value(f)).replace('.',',')
  }
}
function configure(edit){
  editing=edit
  let n=1
  while(state.list.some(x=>x.ip==='127.0.5.'+n))n++
  const x=edit?r:{name:'Relé '+String(n).padStart(2,'0'),ip:'127.0.5.'+n,model:'T40',port:state.list[0]?.port||1502,unit:1}
  modal('<h2>'+(edit?'Configurar relé':'Adicionar dispositivo')+'</h2><label>Nome<input required maxlength="60" name="name" value="'+esc(x.name)+'"></label><label>Perfil<select name="model">'+Object.keys(profiles).map(m=>'<option '+(x.model===m?'selected':'')+'>'+m+'</option>').join('')+'</select></label><label>IP local<input name="ip" required value="'+x.ip+'"></label><div class="bar"><label>Porta<input required type="number" min="1" max="65535" name="port" value="'+x.port+'"></label><label>Unit ID<input required type="number" min="1" max="247" name="unit" value="'+x.unit+'"></label></div><small>Use um IP 127.x.x.x exclusivo. Trocar o modelo reinicia os valores.</small><div class="bar">'+(edit?'<button type="button" id="del" class="danger">Remover</button>':'')+'<button type="button" id="cancel">Cancelar</button><button class="primary">Salvar</button></div>')
  $('form').onsubmit=e=>{
    e.preventDefault()
    const cfg=Object.fromEntries(new FormData(e.target))
    cfg.port=Number(cfg.port);cfg.unit=Number(cfg.unit)
    if(edit&&cfg.model!==r.model&&!confirm('Trocar o modelo e zerar a memória deste relé?'))return
    act(edit?'edit':'add',{cfg})
  }
}
function manage(){
  modal('<h2>Gerenciar bancada</h2><p>'+state.list.length+' dispositivos. Cada par IP e porta tem memória própria.</p><div class="bar"><button type="button" id="allOn" class="primary">Iniciar todos</button><button type="button" id="allOff">Parar todos</button></div><a class="btn" href="/export">Exportar todos · JSON</a>'+(r?'<a class="btn" href="/export?id='+id+'">Exportar somente '+esc(r.name)+'</a>':'')+'<label>Ao importar JSON<select id="mode"><option value="merge">Adicionar e preservar existentes</option><option value="import">Substituir a bancada</option></select></label><label>Importar dispositivos<input type="file" id="file" accept=".json"></label>'+(state.bench?'<button type="button" id="bench">Carregar bancada local</button>':'')+'<small>Dispositivos importados começam parados. Ao adicionar, IP e porta repetidos são ignorados. Carregar a bancada local substitui a atual. Para usar a porta 502, desconecte o Modbus Slave com F4.</small><button type="button" id="cancel">Voltar</button>')
  $('file').onchange=async e=>{
    try{const cfg=JSON.parse(await e.target.files[0].text())
    const mode=$('mode').value
    if(!Array.isArray(cfg)||!cfg.length)throw Error()
    if(mode==='merge'||confirm('Substituir a bancada atual por '+cfg.length+' dispositivos?'))act(mode,{cfg})}catch{$('error').textContent='Arquivo JSON inválido.'}
  }
}
$('panel').oninput=e=>{e.target.dataset.dirty='1'}
$('filter').oninput=list
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.closest('#panel'))e.target.parentElement.querySelector('button').click();if(e.key==='Enter'&&e.target.id==='base')$('go').click()})
document.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b||!state||busy)return
  const d=b.dataset
  if(d.id&&!busy){tab=0;search='';base=0;poll(true,d.id);return}
  if(d.tab!=null||d.metric){tab=Number(d.tab||0);search=d.metric||'';render(state,true);$('panel').scrollTop=0;return}
  if(d.wave)return simulate(d.wave)
  if(d.set){
    const s=$('v'+d.set).value.trim().replace(',','.'),value=Number(s)
    if(!s||!Number.isFinite(value))return toast('Informe um número válido.')
    return act('change',{changes:[tab===2?{address:Number(d.set),value}:{key:d.set,value}]},'Valor aplicado em '+r.name)
  }
  if(d.bit){const f=profiles[r.model].find(x=>x.key===d.bit);return act('change',{changes:[{key:f.key,value:1-value(f)}]})}
  switch(b.id){
    case 'add':case 'add2':case 'first':configure(false);break
    case 'edit':configure(true);break
    case 'toggle':act(r.online?'off':'on');break
    case 'manage':manage();break
    case 'allOn':case 'allOff':act(b.id);break
    case 'cancel':$('popup').close();break
    case 'bench':if(confirm('Carregar a bancada local e substituir a atual?'))act('bench');break
    case 'del':if(confirm('Remover '+r.name+' e seus valores?'))act('delete');break
    case 'reset':if(confirm('Parar as simulações, zerar medições e digitais e restaurar a identificação deste relé?'))act('reset');break
    case 'go':base=Math.min(65535,Math.max(0,Math.floor(Number($('base').value)||0)));$('base').value=base;panel();$('panel').scrollTop=0
  }
})
request('/profiles').then(data=>{profiles=data;poll(true);setInterval(()=>poll(),800)}).catch(()=>$('offline').hidden=false)
