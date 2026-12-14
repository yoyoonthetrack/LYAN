require('./build.cjs')
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs')
const nodes={}
function get(k){return nodes[k]??={dataset:{},value:'',showModal(){this.open=true},close(){this.open=false}}}
const context={document:{body:get('body'),querySelector:get,addEventListener(){}}}
vm.createContext(context)
const run=code=>vm.runInContext(code,context)
run(fs.readFileSync(__dirname+'/app.js','utf8'))
const click=context.openAction
let count=0
for(let region=-1;region<5;region++){
 run('area='+region)
 for(let theme=0;theme<3;theme++){
  click('theme',theme)
  for(let tab=0;tab<5;tab++){
   click('tab',tab)
   assert(!/undefined|NaN/.test(get('#content').innerHTML))
   assert.equal((get('nav').innerHTML.match(/aria-current="page"/g)||[]).length,1)
   count++
  }
 }
 const expected=run("chosen().filter(r=>r.state==='Terminée').reduce((s,r)=>s+r.amount,0)")
 click('tab',0)
 assert(get('#content').innerHTML.includes(run('euro('+expected+')')))
 click('helpers')
 assert(!get('#content').innerHTML.includes('<small>Demandeur'))
 click('tab',2)
 click('filter',4)
 assert(!get('#results').innerHTML.includes('En cours'))
 if(region>=0)assert(run('chosen().every(x=>x.place===area)'))
}
click('thread',4)
assert.equal(run('rows[4].unread'),false)
get('textarea').value='<img src=x>'
click('draft',4)
click('file',4)
assert(get('article').innerHTML.includes('D-305'))
click('thread',4)
assert.equal(get('textarea').value,'<img src=x>')
assert(!get('article').innerHTML.includes('<img src=x>'))
click('marketing')
assert(get('article').innerHTML.includes('J10'))
click('ranking')
click('place',2)
assert.equal(run('area'),2)
assert.equal(run('filter'),3)
console.log(count,'états simulés, agrégats et parcours Support OK')
