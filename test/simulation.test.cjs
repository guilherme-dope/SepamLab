const test=require('node:test')
const assert=require('node:assert/strict')
const {Relay}=require('../engine.cjs')
function relay(model='T40',n=1){
  return new Relay({name:'Teste '+n,ip:'127.0.7.'+n,port:18502,unit:1,model})
}
function query(fc,a,n){
  const buf=Buffer.from([0,42,0,0,0,6,1,fc,0,0,0,0])
  buf.writeUInt16BE(a,8);buf.writeUInt16BE(n,10)
  return buf
}
test('FP da série 40 mantém outros bits e fornece TS126 ou TS127',()=>{
  for(const model of ['T40','S40']){
    const r=relay(model)
    r.change([{key:'ThmAlm',value:1},{key:'PFTot',value:0.94}])
    assert.equal(r.snapshot()[301],94)
    assert.equal(r.snapshot()[264],0x4002)
    assert.equal(r.respond(query(1,0x108d,2))[9],2)
    r.change([{key:'PFTot',value:-0.87}])
    assert.equal(r.snapshot()[336],65536-87)
    assert.equal(r.snapshot()[264],0x2002)
    assert.equal(r.respond(query(1,0x108d,2))[9],1)
    assert.throws(()=>r.change([{key:'PFTot',value:1.01}]))
  }
  const t=relay('T87')
  t.change([{key:'PFTot',value:-0.87}])
  assert.deepEqual([t.snapshot()[560],t.snapshot()[561]],[65535,65536-87])
})
test('eventos agrupados, releitura estável e confirmações independentes',()=>{
  for(const model of ['T40','S40','T87']){
    const r=relay(model),q=r.queues[0]
    const change=value=>r.change([{key:'Prot5051_1',value}])
    change(1);change(1)
    assert.equal(q.pending.length,1)
    const first=r.respond(query(3,64,33))
    assert.equal(first.readUInt16BE(9),0x101)
    assert.equal(first.readUInt16BE(11),0x800)
    assert.equal(first.readUInt16BE(13),model==='T87'?0xc940:0x1010)
    assert.equal(first.readUInt16BE(17),1)
    assert.equal(r.snapshot()[12]&32768,32768)
    for(const v of [0,1,0,1,0])change(v)
    r.respond(query(6,64,0x200))
    assert.deepEqual(r.respond(query(3,64,33)),first)
    assert.deepEqual(r.respond(query(6,64,0x100)),query(6,64,0x100))
    assert.equal(r.respond(query(3,64,33)).readUInt16BE(9),0x204)
    const ack=Buffer.concat([query(16,64,1),Buffer.from([2,2,0])])
    ack[5]=9
    assert.deepEqual(r.respond(ack),query(16,64,1))
    assert.equal(q.pending.length,1)
    assert.equal(r.queues[1].pending.length,6)
    r.respond(query(6,64,255))
    assert.equal(r.snapshot()[12]&32768,0)
    assert.equal(r.queues[1].pending.length,6)
    assert.equal(r.respond(query(16,64,2))[8],3)
    assert.equal(r.respond(query(6,65,0))[8],1)
  }
})
test('saturação e transições por registrador bruto',()=>{
  const r=relay()
  for(let i=0;i<70;i++)r.change([{address:257,value:1-i%2}])
  assert.equal(r.queues[0].pending.length,64)
  assert.equal(r.snapshot()[256]&0xc000,0xc000)
  for(let i=1;i<=16;i++){
    r.respond(query(3,64,33))
    r.respond(query(6,64,i<<8))
  }
  assert.equal(r.queues[0].pending[0].value,0)
  assert.equal(r.snapshot()[256]&0x4000,0)
})
test('senoide e rampa usam a resolução da tag e preservam o valor manual',()=>{
  const r=relay()
  r.change([{key:'Ia',value:12.3}])
  const wave={mode:'sine',min:10,max:20,period:4,start:1000}
  r.wave('Ia',wave)
  assert.deepEqual([1000,2000,3000,5000].map(t=>r.snapshot(t)[275]),[100,150,200,100])
  r.wave('Ia',{...wave,mode:'ramp'})
  assert.equal(new Relay(r.c).snapshot(2000)[275],125)
  assert.throws(()=>r.wave('Ia',{...wave,period:0}))
  assert.throws(()=>r.wave('Prot5051_1',wave))
  r.wave('Ia',null)
  assert.equal(r.snapshot()[275],123)
  r.wave('Ia',wave)
  r.change([{address:275,value:1000}])
  assert.equal(r.snapshot()[275],1000)
  assert.deepEqual(r.c.waves,{})
})
