const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const {Relay,profiles}=require('./engine.cjs')
process.chdir(__dirname)
const folder=process.env.SEPAM_DATA||'local'
fs.mkdirSync(folder,{recursive:true})
const file=path.join(folder,'devices.json')
const bench=path.join(folder,'bancada.json')
const port=Number(process.env.SEPAM_UI||18740)
const host='127.0.0.1:'+port
const demo=['T40','T40','T87'].map((model,i)=>({model,ip:'127.0.5.'+(i+1),port:1502,unit:1,name:'Transformador 0'+(i+1),enabled:true}))
let relays=[]
function load(cfg){
  if(!Array.isArray(cfg)||cfg.length>100)throw Error('Limite de 100 relés.')
  const next=cfg.map(d=>new Relay(d))
  if(new Set(next.map(r=>r.c.ip+':'+r.c.port)).size!==next.length)throw Error('Cada relé precisa de um IP e porta exclusivos.')
  return next
}
function save(){
  fs.writeFileSync(file+'.tmp',JSON.stringify(relays.map(r=>r.c),null,2))
  fs.renameSync(file+'.tmp',file)
}
function state(id){
  const r=relays.find(r=>r.c.id===id)||relays[0]
  return {list:relays.map(t=>t.status()),bench:fs.existsSync(bench),selected:r&&{...r.status(),words:r.snapshot(),queues:r.queues.map(q=>q.info()),log:r.log}}
}
async function action({op,id,cfg,changes,key,wave}){
  let r=relays.find(t=>t.c.id===id)
  let skipped=0,added=0
  if(op==='merge'){
    const incoming=load(cfg)
    const available=incoming.filter(x=>!relays.some(y=>x.c.ip===y.c.ip&&x.c.port===y.c.port))
    added=available.length
    skipped=incoming.length-added
    if(relays.length+added>100)throw Error('Limite de 100 relés.')
    for(const x of available){x.c.enabled=false;relays.push(x)}
    id=available[0]?.c.id||id
  }else if(op==='import'||op==='bench'){
    const next=load(op==='bench'?JSON.parse(fs.readFileSync(bench)):cfg)
    await Promise.all(relays.map(x=>x.stop()))
    relays=next
    for(const x of next)x.c.enabled=false
    id=null
  }else if(op==='allOn'||op==='allOff'){
    await Promise.all(relays.map(x=>op==='allOn'?x.start():x.stop()))
  }else if(op==='add'||op==='edit'){
    if(op==='add'&&relays.length>=100)throw Error('Máximo de 100 relés.')
    if(op==='edit'&&!r)throw Error('Selecione o relé novamente.')
    const newR=new Relay({...cfg,waves:op==='edit'&&cfg.model===r.c.model?r.c.waves:{},words:op==='edit'&&cfg.model===r.c.model?r.c.words:{},enabled:false})
    if(relays.some(x=>!(op==='edit'&&x===r)&&x.c.ip===newR.c.ip&&x.c.port===newR.c.port))throw Error('Este IP e porta já estão em uso na bancada.')
    if(op==='edit'){
      const on=!!r.server
      await r.stop()
      relays[relays.indexOf(r)]=newR
      if(on)await newR.start()
    }else {relays.push(newR);await newR.start()}
    id=newR.c.id
  }else if(!r)throw Error('Dispositivo não encontrado.')
  else if(op==='delete'){await r.stop();relays=relays.filter(x=>x!==r)}
  else if(op==='on')await r.start()
  else if(op==='off')await r.stop()
  else if(op==='change')r.change(changes)
  else if(op==='wave')r.wave(key,wave)
  else if(op==='reset')r.change([],true)
  else throw Error('Ação desconhecida.')
  save()
  return {...state(id),added,skipped}
}
const files={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']}
let queue=Promise.resolve()
const server=http.createServer(async(req,res)=>{
  const send=(data,status=200,type='application/json')=>{
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; object-src 'none'",'X-Content-Type-Options':'nosniff'})
    res.end(type==='application/json'?JSON.stringify(data):data)
  }
  try{
    if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host)return send({},403)
    const url=new URL(req.url,'http://'+host),p=url.pathname
    if(req.method==='GET'){
      if(Object.hasOwn(files,p)){const [f,m]=files[p];return send(fs.readFileSync('public/'+f),200,m)}
      if(p==='/profiles')return send(profiles)
      if(p==='/state')return send(state(url.searchParams.get('id')))
      if(p==='/export'){
        const id=url.searchParams.get('id')
        const items=relays.filter(x=>!id||x.c.id===id)
        if(id&&!items.length)return send({error:'Dispositivo não encontrado.'},404)
        const label=id?'-'+items[0].c.name.replace(/[^a-z0-9_-]/gi,'_'):'-bancada'
        res.setHeader('Content-Disposition','attachment; filename=sepamlab'+label+'.json')
        return send(items.map(x=>x.c))
      }
    }
    if(req.method==='POST'&&p==='/api'&&req.headers['content-type']==='application/json'){
      let body=''
      req.setEncoding('utf8')
      for await(const chunk of req){body+=chunk;if(body.length>8000000)return send({},413)}
      const work=queue.then(()=>action(JSON.parse(body)))
      queue=work.catch(()=>{})
      return send(await work)
    }
    send({},404)
  }catch(e){send({error:e.message},400)}
})
server.on('error',e=>{console.error(e.code);process.exit(1)})
server.listen(port,'127.0.0.1',async()=>{
  const fresh=!fs.existsSync(file)
  relays=load(fresh?demo:JSON.parse(fs.readFileSync(file)))
  if(fresh)relays.forEach((r,i)=>r.change(Object.entries({Ia:120+i*20,Ib:118+i*20,Ic:122+i*20,Vab:13800,Vbc:13800,Vca:13800,kWTot:[350,120,280][i],Hz:60}).map(([key,value])=>({key,value}))))
  await Promise.all(relays.filter(r=>r.c.enabled).map(r=>r.start()))
  save()
  console.log('SepamLab • http://'+host+' • Ctrl+C para encerrar')
})
