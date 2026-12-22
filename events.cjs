function clock(ms){
  const d=new Date(ms)
  return [d.getFullYear()%100,((d.getMonth()+1)<<8)|d.getDate(),
    (d.getHours()<<8)|d.getMinutes(),d.getSeconds()*1000+d.getMilliseconds()]
}

class EventQueue {
  constructor(base,status,present,loss){
    Object.assign(this,{base,status,present,loss})
    this.pending=[]
    this.batch=0
    this.seq=0
    this.lost=false
    this.acks=0
    this.clears=0
    this.history=[]
  }
  push(event){
    if(this.lost)return
    if(this.pending.length===63){
      this.lost=true
      event=this.lossEvent(1,event.time)
    }
    const item={...event,stage:'Na fila'}
    this.pending.push(item)
    this.history.unshift(item)
    if(this.history.length>80)this.history.pop()
  }
  lossEvent(value,time){
    return {time,key:'Perda de eventos',address:this.status*16+this.loss,value}
  }
  read(){
    if(!this.batch&&this.pending.length){
      this.seq=(this.seq+1)&255
      this.batch=Math.min(4,this.pending.length)
      for(const e of this.pending.slice(0,this.batch))Object.assign(e,{seq:this.seq,stage:'Lido'})
    }
  }
  write(word){
    if((word&255)===255){
      for(const e of this.pending)e.stage='Descartado'
      this.pending=[]
      this.batch=0
      this.lost=false
      this.clears++
    }else if(this.batch&&word===(this.seq<<8)){
      for(const e of this.pending.splice(0,this.batch))e.stage='Confirmado'
      this.batch=0
      this.acks++
      if(!this.pending.length&&this.lost){
        this.lost=false
        this.push(this.lossEvent(0,Date.now()))
      }
    }
  }
  snapshot(words){
    const n=this.batch||Math.min(4,this.pending.length)
    const seq=this.batch||!n?this.seq:(this.seq+1)&255
    const data=[(seq<<8)|n]
    for(const e of this.pending.slice(0,n))data.push(0x0800,e.address,0,e.value,...clock(e.time))
    for(let i=0;i<33;i++)words[this.base+i]=data[i]??0
    const mask=1<<this.present
    const flags=(this.pending.length?1<<this.present:0)|(this.lost?1<<this.loss:0)
    for(const a of [12,this.status])words[a]=((words[a]||0)&~mask)|flags
  }
  info(){
    const {base,seq,acks,clears,lost,history}=this
    return {base,seq,acks,clears,lost,history,pending:this.pending.length}
  }
}
function queues(model){
  const big=model==='T87',status=big?3215:256
  return [new EventQueue(64,status,15,14),new EventQueue(112,status,big?4:11,big?3:10)]
}
module.exports={queues,clock}
