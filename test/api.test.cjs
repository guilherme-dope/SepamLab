const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {spawn}=require('node:child_process')
const {once}=require('node:events')

test('exportação, importação e conflitos de dispositivos', {timeout:10000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sepam-test-'))
  fs.writeFileSync(path.join(dir,'devices.json'),'[]')
  const child=spawn(process.execPath,[path.resolve(__dirname,'../server.cjs')],{
    env:{...process.env,SEPAM_DATA:dir,SEPAM_UI:'18743'},windowsHide:true
  })
  t.after(async()=>{
    if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit}
    fs.rmSync(dir,{recursive:true,force:true})
  })
  await once(child.stdout,'data')
  const base='http://127.0.0.1:18743'
  const post=async(op,cfg)=>fetch(base+'/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({op,cfg})})
  const data=require('../examples/t40.json')
  const s=await (await post('merge',data)).json()
  assert.equal(s.added,1)
  assert.equal(s.selected.online,false)
  const exported=await (await fetch(base+'/export?id='+s.selected.id)).json()
  assert.equal(exported[0].words[296],350)
  assert.equal((await (await post('merge',exported)).json()).skipped,1)
  assert.equal((await post('import',[...data,...data])).status,400)
  assert.equal((await (await fetch(base+'/export')).json()).length,1)
  assert.equal((await post('import',exported)).status,200)
})
