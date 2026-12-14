import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const src=fs.readFileSync(new URL('ershoufang.js',import.meta.url),'utf8')
const origin='https://dl.ke.com'
function fixture(cards, redirect) {
  const a=href=>({getAttribute:()=>href,textContent:'home'})
  const doc={querySelectorAll:s=>s.includes('li.clear')?cards.map(([district,price,rooms])=>({
    querySelectorAll:()=>[a('/ershoufang/'+district+'/')],
    querySelector:k=>k==='.title a'?a('/ershoufang/123.html'):{textContent:k==='.houseInfo'?rooms+'室1厅 | 35平米 | 南':price}
  })):[]}
  const fetch=async url=>({ok:true,url:redirect||url,text:async()=>''})
  return Function('location','DOMParser','fetch','return ('+src+'\n)')({origin},class{parseFromString(){return doc}},fetch)
}
const args={city:'dl',district:'ganjingzi','min-price':20,'max-price':30,rooms:2}
test('district and price verified before limit, including both endpoints',async()=>{
 const run=fixture([['other','22',2],['ganjingzi','31',2],['ganjingzi','21',3],['ganjingzi','20',2],['ganjingzi','30',2]])
 assert.deepEqual((await run(args)).map(x=>x.total_price),['20万','30万'])
 assert.equal((await run({...args,limit:1}))[0].total_price,'20万')
})
test('reject citywide redirects, missing evidence and invalid arguments',async()=>{
 await assert.rejects(fixture([],origin+'/ershoufang/')(args),/redirected/)
 await assert.rejects(fixture([['other','20',2]])(args),/evidence/)
 await assert.rejects(fixture([['ganjingzi','未知',2]])(args),/evidence/)
 await assert.rejects(fixture([])({...args,'min-price':32}),/exceeds/)
 await assert.rejects(fixture([])({...args,city:'dl.evil'}),/Invalid/)
})
