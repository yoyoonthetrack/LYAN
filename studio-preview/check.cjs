const assert=require('node:assert/strict'),vm=require('node:vm')
require('./build.cjs')
const nodes={}
function el(){return {dataset:{},add(){},setAttribute(){},replaceChildren(...children){this.children=children},focus(){},querySelector(){return el()}}}
const get=k=>nodes[k]??=el()
get('#period').value='30';get('#region').value='-1';get('#search').value=''
const ctx={document:{querySelector:get,querySelectorAll:()=>[],body:el(),createElement:el},Option:class{},location:{hash:''}}
vm.createContext(ctx)
vm.runInContext(require('node:fs').readFileSync('studio-preview/client.js','utf8'),ctx)
for(const style of ['jade','sable','lagon']){
 ctx.theme(style)
 for(const n of [7,30,90]){
 get('#period').value=String(n)
 for(let m=0;m<4;m++){
 const all=ctx.series(m,-1,n)
 assert.deepEqual(Array.from(all),Array.from(all,(_,i)=>[0,1,2,3,4].reduce((sum,t)=>sum+ctx.series(m,t,n)[i],0)))
 get('#cards').children[m].onclick()
 for(let t=-1;t<5;t++){
 get('#region').value=String(t);ctx.draw()
 assert.equal(get('tbody').children.length,t<0?10:2)
 assert(!/NaN|undefined|Infinity/.test(get('#plot').innerHTML))
 }
 }
 }
}
get('#region').value='-1';get('#search').value='piano';ctx.list();assert.equal(get('tbody').children.length,1)
console.log('216 états simulés et recherche OK')
