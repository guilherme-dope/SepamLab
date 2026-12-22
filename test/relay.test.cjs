const test=require('node:test')
const assert=require('node:assert/strict')
const net=require('node:net')
const {once}=require('node:events')
const {Relay,profiles}=require('../engine.cjs')
function relay(model='T40',n=1){
  return new Relay({name:'Teste '+n,ip:'127.0.7.'+n,port:18502,unit:1,model})
}
function query(fc,a,n){
  const buf=Buffer.from([0,42,0,0,0,6,1,fc,0,0,0,0])
  buf.writeUInt16BE(a,8);buf.writeUInt16BE(n,10)
  return buf
}
test('identificação, escalas e preservação de bits',()=>{
  const t=relay(),s=relay('S40'),big=relay('T87')
  assert.equal(t.get(15),716);assert.equal(t.get(716),44);assert.equal(s.get(716),41)
  assert.equal(big.get(15),384)
  t.change([{key:'Ia',value:150.5},{key:'Hz',value:60},{key:'BkrTr',value:1},{key:'CtlFlt',value:1}])
  assert.equal(t.get(275),1505);assert.equal(t.get(295),6000)
  assert.equal(t.get(263),2176);assert.equal(t.respond(query(1,4215,1))[9],1)
  t.change([{key:'BkrTr',value:0}]);assert.equal(t.get(263),2048)
  big.change([{key:'kWTot',value:7000.1}])
  assert.deepEqual([big.get(554),big.get(555)],[1,4465])
  assert.throws(()=>t.change([{key:'Ia',value:1.23}]))
  assert.equal(t.get(275),1505)
  assert.throws(()=>new Relay({...s.c,ip:'192.168.0.1'}))
})
test('leituras e exceções',()=>{
  const t=relay()
  assert.equal(t.respond(query(1,4102,134))[8],17)
  assert.equal(t.respond(query(6,296,1))[8],1)
  assert.equal(t.respond(query(3,65535,2))[8],2)
  assert.equal(t.respond(query(3,0,126))[8],3)
  const q=query(4,15,1)
  assert.equal(t.respond(q).readUInt16BE(9),716)
  q[6]=2;assert.equal(t.respond(q)[8],11)
})
test('35 IPs, mesma porta e mesmo ID, requisições fragmentadas e concatenadas',async t=>{
  const rs=Array.from({length:35},(_,i)=>relay(['T40','T87','S40'][i%3],i+1))
  t.after(()=>Promise.all(rs.map(r=>r.stop())))
  await Promise.all(rs.map(r=>r.start()))
  assert.ok(rs.every(r=>r.server))
  await Promise.all(rs.map(async (r,i)=>{
    const f=profiles[r.c.model].find(x=>x.key==='kWTot')
    r.change([{key:f.key,value:i+100}])
    const c=net.createConnection(r.c.port,r.c.ip)
    c.setTimeout(3500,()=>c.destroy(Error('Tempo limite')))
    await once(c,'connect')
    const q=query(3,f.a,f.w)
    c.write(q.subarray(0,5));c.write(Buffer.concat([q.subarray(5),q]))
    let answer=Buffer.alloc(0)
    for await(const chunk of c){
      answer=Buffer.concat([answer,chunk])
      if(answer.length>=2*(9+2*f.w))break
    }
    assert.equal(r.count,2)
    assert.equal(answer.readUIntBE(9,2*f.w),(i+100)*(f.w===2?10:1))
    assert.equal(answer.readUInt16BE(0),42)
    c.destroy()
  }))
})
