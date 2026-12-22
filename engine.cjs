const net = require('node:net')
const {randomUUID} = require('node:crypto')
const profiles = require('./profiles.json')

const {queues,clock}=require('./events.cjs')

function waveConfig(model,key,spec){
  const field=profiles[model].find(f=>f.key===key&&f.w)
  if(!field||!spec)throw Error('Selecione uma medição.')
  const {mode,min,max,period,start=Date.now()}=spec
  if(!['sine','ramp'].includes(mode)||!(min<max)||!Number.isFinite(period)||period<1||period>86400||!Number.isSafeInteger(start))
    throw Error('Use mínimo menor que máximo e período entre 1 e 86400 s.')
  encode(field,min)
  encode(field,max)
  return {mode,min,max,period,start}
}

function sample({mode,min,max,period,start},now,step){
  const t=(now-start)/(period*1000)
  const phase=t-Math.floor(t)
  const ratio=mode==='sine'?(1-Math.cos(2*Math.PI*phase))/2:phase
  return Math.round((min+(max-min)*ratio)/step)*step
}

function config(input) {
  const {model,ip,port,unit,enabled} = input
  const name = String(input.name || '').trim()
  const valid = (n,max) => Number.isInteger(n) && n>0 && n<=max
  if (!name || name.length>60 || !Object.hasOwn(profiles,model)) throw Error('Nome ou modelo inválido.')
  if (!net.isIPv4(ip) || !ip.startsWith('127.')) throw Error('Use um IPv4 local 127.x.x.x.')
  if (!valid(port,65535) || !valid(unit,247)) throw Error('Porta ou ID inválido.')
  const words = {}
  for (const [k,v] of Object.entries(input.words || {})) {
    if (!/^(0|[1-9]\d{0,4})$/.test(k) || +k>65535 || !Number.isInteger(v) || v<0 || v>65535) throw Error('Palavra inválida.')
    words[k]=v
  }
  const waves={}
  for(const [key,spec] of Object.entries(input.waves||{}))waves[key]=waveConfig(model,key,spec)
  return {waves,id:randomUUID(),name,model,ip,port,unit,enabled:enabled===true,words}
}

function encode(field,value) {
  const {a,w,exp,key}=field
  if(key==='PFTot'&&Math.abs(value)>1)throw Error('Fator de potência entre -1 e 1.')
  const signed=/^(kWTot|kVArTot|PFTot|kW[abc]|kVAr[abc])$/.test(key)
  const limit=2**(16*w-Number(signed))
  const x=value/10**exp, r=Math.round(x)
  if(!Number.isFinite(value) || Math.abs(r-x)>0.00001 || r<(signed?-limit:0) || r>=limit)
    throw Error('Valor fora da faixa ou da resolução de '+key+'.')
  return w===1 ? {[a]:r&65535} : {[a]:r>>>16,[a+1]:r&65535}
}

class Relay {
  constructor(input) {
    this.c=config(input)
    this.resetStats()
    this.sockets=new Set()
    this.server=null
    const m=this.c.model
    this.queues=queues(m)
    this.fields=profiles[m]
    this.defaults=m==='T87'?{6:256,8:0x1200,15:384,387:0x5438,388:0x3720,389:0x2020}:{15:716,716:m==='T40'?44:41}
  }
  resetStats(){ this.count=0; this.last=0; this.log=[]; this.error='' }
  get(a){return this.c.words[a]??this.defaults[a]??0}
  wave(key,spec){
    if(spec===null)delete this.c.waves[key]
    else this.c.waves[key]=waveConfig(this.c.model,key,spec)
  }
  snapshot(now=Date.now()){
    const words={...this.defaults,...this.c.words}
    clock(now).forEach((v,i)=>words[i+2]=v)
    for(const f of this.fields){
      const spec=this.c.waves[f.key]
      if(spec)Object.assign(words,encode(f,sample(spec,now,10**f.exp)))
    }
    if(this.c.model!=='T87'){
      // The Series 40 EPO driver derives the displayed sign from TS126/TS127.
      const pf=words[301]??0
      words[336]=pf
      words[264]=((words[264]??0)&~0x6000)|(pf&0x8000?0x2000:0x4000)
    }
    for(const q of this.queues)q.snapshot(words)
    return words
  }
  change(changes,reset=false) {
    const waves={...this.c.waves}
    const words=reset?{}:{...this.c.words}
    for(const {key,value,address} of changes){
      if(address!==undefined){
        if(!Number.isInteger(address)||address<0||address>65535||!Number.isInteger(value)||value<0||value>65535)throw Error('Use inteiros de 0 a 65535.')
        if((address>=2&&address<=5)||this.queues.some(q=>address>=q.base&&address<=q.base+32)||(address===336&&this.c.model!=='T87'))throw Error('Registrador automático.')
        for(const f of this.fields)if(address>=f.a&&address<f.a+f.w)delete waves[f.key]
        words[address]=value
        continue
      }
      const f=profiles[this.c.model].find(t=>t.key===key)
      if(!f)throw Error('Tag inválida.')
      delete waves[key]
      if(f.bit==null) Object.assign(words,encode(f,value))
      else {
        if(![0,1].includes(value))throw Error('Use 0 ou 1.')
        const before=words[f.a]??this.get(f.a), mask=1<<f.bit
        words[f.a]=value?before|mask:before&~mask
      }
    }
    const seen=new Set(),time=Date.now()
    for(const {a,bit,key} of this.fields){
      if(bit==null)continue
      const address=a*16+bit
      if(seen.has(address)||!(((words[a]??this.defaults[a]??0)^this.get(a))&(1<<bit)))continue
      seen.add(address)
      for(const q of this.queues)q.push({address,key,time,value:(words[a]>>bit)&1})
    }
    this.c.waves=reset?{}:waves
    this.c.words=words
  }
  respond(frame) {
    const fc=frame[7],uid=frame[6], bits=fc===1||fc===2
    const addr=frame.length>=12?frame.readUInt16BE(8):0
    const qty=frame.length>=12?frame.readUInt16BE(10):0
    const target=this.queues.find(q=>q.base===addr)
    const write=target&&(fc===6||fc===16)
    const validWrite=fc===6?frame.length===12:frame.length===15&&qty===1&&frame[12]===2
    const error=uid!==this.c.unit?11:write?(validWrite?0:3):![1,2,3,4].includes(fc)?1:
      frame.length!==12||!qty||qty>(bits?2000:125)?3:addr+qty>65536?2:0
    const size=error?0:write?3:bits?Math.ceil(qty/8):qty*2
    const out=Buffer.alloc(9+size)
    frame.copy(out,0,0,7)
    out.writeUInt16BE(out.length-6,4)
    out[7]=error?fc|128:fc
    out[8]=error||size
    if(!error&&write){
      target.write(frame.readUInt16BE(fc===6?10:13))
      frame.copy(out,8,8,12)
    }else if(!error){
      if(!bits)for(const q of this.queues)if(addr<=q.base+32&&addr+qty>q.base)q.read()
      const words=this.snapshot()
      for(let i=0;i<qty;i++){
        const j=addr+i
        if(bits)out[9+(i>>3)]|=(((words[j>>4]??0)>>(j%16))&1)<<(i%8)
        else out.writeUInt16BE(words[j]??0,9+i*2)
      }
    }
    this.last=Date.now()
    this.log.unshift({n:++this.count,time:this.last,fc,uid,addr,qty:write?1:qty,error,hex:write&&!error?frame.subarray(-2).toString("hex"):out.subarray(9,25).toString('hex')})
    if(this.log.length>80)this.log.pop()
    return out
  }
  async start(){
    if(this.server)return
    this.error=''
    const server=net.createServer(s=>{
      this.sockets.add(s)
      s.on('close',()=>this.sockets.delete(s))
      s.on('error',()=>s.destroy())
      let buf=Buffer.alloc(0)
      s.on('data',chunk=>{
        buf=Buffer.concat([buf,chunk])
        while(buf.length>=6){
          const len=buf.readUInt16BE(4)
          if(buf.readUInt16BE(2)||len<2||len>254)return s.destroy()
          if(buf.length<6+len)break
          if(s.writableLength>1048576)return s.destroy()
          s.write(this.respond(buf.subarray(0,6+len)))
          buf=buf.subarray(6+len)
        }
      })
    })
    server.maxConnections=32
    await new Promise(resolve=>{
      server.on('error',e=>{
        this.error=['EACCES','EADDRINUSE'].includes(e.code)?'Porta ocupada ou bloqueada. Desconecte o Modbus Slave (F4) ou troque a porta.':e.code
        this.c.enabled=false
        resolve()
      })
      server.listen(this.c.port,this.c.ip,()=>{this.server=server;this.c.enabled=true;resolve()})
    })
  }
  async stop(){
    this.c.enabled=false
    this.error=''
    for(const s of this.sockets)s.destroy()
    if(this.server)await new Promise(r=>this.server.close(r))
    this.server=null
  }
  status(){
    const {words,...c}=this.c
    return {...c,online:!!this.server,clients:this.sockets.size,requests:this.count,last:this.last,error:this.error}
  }
}
module.exports={Relay,profiles}
