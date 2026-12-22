const net = require('node:net')
const {randomUUID} = require('node:crypto')
const profiles = require('./profiles.json')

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
  return {id:randomUUID(),name,model,ip,port,unit,enabled:enabled===true,words}
}

function encode(field,value) {
  const {a,w,exp,key}=field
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
    this.defaults=m==='T87'?{6:256,8:0x1200,15:384,387:0x5438,388:0x3720,389:0x2020}:{15:716,716:m==='T40'?44:41}
  }
  resetStats(){ this.count=0; this.last=0; this.log=[]; this.error='' }
  get(a){return this.c.words[a]??this.defaults[a]??0}
  change(changes) {
    const words={...this.c.words}
    for(const {key,value,address} of changes){
      if(address!==undefined){
        if(!Number.isInteger(address)||address<0||address>65535||!Number.isInteger(value)||value<0||value>65535)throw Error('Use inteiros de 0 a 65535.')
        words[address]=value
        continue
      }
      const f=profiles[this.c.model].find(t=>t.key===key)
      if(!f)throw Error('Tag inválida.')
      if(f.bit==null) Object.assign(words,encode(f,value))
      else {
        if(![0,1].includes(value))throw Error('Use 0 ou 1.')
        const before=words[f.a]??this.get(f.a), mask=1<<f.bit
        words[f.a]=value?before|mask:before&~mask
      }
    }
    this.c.words=words
  }
  respond(frame) {
    const fc=frame[7],uid=frame[6], bits=fc===1||fc===2
    const addr=frame.length>=12?frame.readUInt16BE(8):0
    const qty=frame.length>=12?frame.readUInt16BE(10):0
    const error=uid!==this.c.unit?11:![1,2,3,4].includes(fc)?1:
      frame.length!==12||!qty||qty>(bits?2000:125)?3:addr+qty>65536?2:0
    const size=error?0:bits?Math.ceil(qty/8):qty*2
    const out=Buffer.alloc(9+size)
    frame.copy(out,0,0,7)
    out.writeUInt16BE(out.length-6,4)
    out[7]=error?fc|128:fc
    out[8]=error||size
    if(!error) for(let i=0;i<qty;i++){
      const j=addr+i
      if(bits)out[9+(i>>3)]|=((this.get(j>>4)>>(j%16))&1)<<(i%8)
      else out.writeUInt16BE(this.get(j),9+i*2)
    }
    this.last=Date.now()
    this.log.unshift({n:++this.count,time:this.last,fc,uid,addr,qty,error,hex:out.subarray(9,25).toString('hex')})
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
