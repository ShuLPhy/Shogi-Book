import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const dist=fileURLToPath(new URL('../dist/',import.meta.url));
const swSource=await readFile(path.join(dist,'sw.js'),'utf8');
const manifest=JSON.parse(await readFile(path.join(dist,'manifest.webmanifest'),'utf8'));
const mime={'.html':'text/html','.css':'text/css','.js':'text/javascript','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};

function memoryCaches() {
  const stores=new Map();
  let failPut='';
  const key=r=>typeof r==='string'?r:r.url;
  return {
    stores,
    failOnPut(value){failPut=value;},
    async has(name){return stores.has(name);},
    async keys(){return [...stores.keys()];},
    async delete(name){return stores.delete(name);},
    async open(name){
      if(!stores.has(name))stores.set(name,new Map());
      const entries=stores.get(name);
      return {
        async match(request){return entries.get(key(request))?.clone();},
        async put(request,response){if(failPut&&key(request).endsWith(failPut))throw Error('Quota exceeded');entries.set(key(request),response.clone());},
        async delete(request){return entries.delete(key(request));},
        async keys(){return [...entries.keys()].map(url=>new Request(url));},
      };
    },
  };
}

function worker({scope='https://example.test/my-shogi/', caches=memoryCaches(), revision, clients}={}) {
  const events=new Map();
  const code=revision?swSource.replace(/const CACHE_REVISION = ['"][^'"]+['"]/,'const CACHE_REVISION = '+JSON.stringify(revision)):swSource;
  const state={online:true,requests:[],skipWaiting:0,claims:0,overrides:new Map(),publishedSource:code,clients:clients??[{id:'this-app',url:scope,postMessage(){}}]};
  const self={
    location:new URL('sw.js',scope),
    addEventListener(type,fn){events.set(type,fn);},
    clients:{async matchAll(){return state.clients;},async claim(){state.claims++;}},
    async skipWaiting(){state.skipWaiting++;},
  };
  const fetch=async request=>{
    const url=typeof request==='string'?request:request.url;
    state.requests.push(url);
    if(!state.online)throw new TypeError('Offline');
    if(state.overrides.has(url))return state.overrides.get(url).clone();
    if(url===new URL('sw.js',scope).href)return new Response(state.publishedSource,{headers:{'content-type':'text/javascript'}});
    const base=new URL(scope), target=new URL(url);
    if(target.origin!==base.origin||!target.pathname.startsWith(base.pathname))return new Response('Outside',{status:404});
    const relative=target.pathname.slice(base.pathname.length)||'index.html';
    try{return new Response(await readFile(path.join(dist,relative)),{headers:{'content-type':mime[path.extname(relative)]||'application/octet-stream'}});}
    catch{return new Response('Missing',{status:404});}
  };
  const context=vm.createContext({self,caches,Request,Response,URL,fetch,console});
  vm.runInContext(code,context,{filename:'sw.js'});
  async function dispatch(type,extra={}) {
    const pending=[];
    let response;
    const event={...extra,waitUntil(promise){pending.push(promise);},respondWith(promise){response=promise;}};
    events.get(type)?.(event);
    await Promise.all(pending);
    return response===undefined?undefined:await response;
  }
  async function message(type,source={id:'this-app',url:scope}) {
    let reply;
    await dispatch('message',{data:{type},source,ports:[{postMessage(value){reply=value;}}]});
    return reply;
  }
  const request=(file,{navigation=false,method='GET'}={})=>dispatch('fetch',{request:{url:new URL(file,scope).href,method,mode:navigation?'navigate':'cors'}});
  return {state,caches,dispatch,message,request,scope};
}

test('manifest installs at a GitHub Pages subpath and icons are valid at declared sizes',async()=>{
  const manifestURL='https://someone.github.io/joseki-note/manifest.webmanifest';
  assert.equal(new URL(manifest.start_url,manifestURL).href,'https://someone.github.io/joseki-note/');
  assert.equal(new URL(manifest.scope,manifestURL).href,'https://someone.github.io/joseki-note/');
  // A relative manifest id is resolved from the origin, not the manifest URL. Omit it to inherit start_url.
  assert.equal(manifest.id,undefined);
  assert.equal(manifest.display,'standalone');
  for(const icon of manifest.icons){
    const bytes=await readFile(path.join(dist,icon.src));
    const size=Number(icon.sizes.split('x')[0]);
    assert.deepEqual([...bytes.subarray(0,8)],[137,80,78,71,13,10,26,10]);
    assert.equal(bytes.readUInt32BE(16),size);assert.equal(bytes.readUInt32BE(20),size);
    assert.ok(new URL(icon.src,manifestURL).pathname.startsWith('/joseki-note/icons/'));
  }
  assert.ok(manifest.icons.some(icon=>icon.sizes==='192x192'&&icon.purpose==='any'));
  assert.ok(manifest.icons.some(icon=>icon.sizes==='512x512'&&icon.purpose==='any'));
  assert.ok(manifest.icons.some(icon=>icon.purpose==='maskable'));
});

test('install saves the entire offline app, including every JS module and PDF export',async()=>{
  const w=worker();await w.dispatch('install');
  assert.equal(w.state.skipWaiting,0,'An open app must not be replaced during install.');
  const names=await w.caches.keys();assert.equal(names.length,1);
  const cached=await w.caches.open(names[0]);
  const files=await readdir(path.join(dist,'js'));
  for(const filename of files.filter(f=>f.endsWith('.js')))assert.ok(await cached.match(new URL('js/'+filename,w.scope).href),filename+' must be available offline');
  for(const filename of ['index.html','styles.css','pwa.css','manifest.webmanifest','icons/apple-touch-icon.png'])assert.ok(await cached.match(new URL(filename,w.scope).href));
  assert.ok(w.state.requests.every(url=>url.startsWith(w.scope)));
  assert.equal((await w.message('JOSEKI_PWA_STATUS')).ready,true);
});

test('a cold home navigation and all app modules work with the network disconnected',async()=>{
  const w=worker();await w.dispatch('install');await w.dispatch('activate');
  w.state.online=false;w.state.requests=[];
  const home=await w.request('./?from=homescreen',{navigation:true});
  assert.ok((await home.text()).includes('name="joseki-app" content="notebook"'));
  const index=await w.request('index.html',{navigation:true});assert.equal(index.status,200);
  for(const filename of (await readdir(path.join(dist,'js'))).filter(f=>f.endsWith('.js'))){
    const response=await w.request('js/'+filename);assert.equal(response.status,200);assert.ok((await response.text()).length>20);
  }
  assert.equal(w.state.requests.length,0,'Offline launch must not depend on a successful network request.');
});

test('only known app assets and home navigation are intercepted',async()=>{
  const w=worker();await w.dispatch('install');
  for(const [url,options] of [['/other-app/',{navigation:true}],['https://cdn.example.test/library.js',{}],['api/private-records',{}],['sw.js',{}],['unknown.html',{navigation:true}],['index.html',{method:'POST'}]]){
    assert.equal(await w.request(url,options),undefined,url+' should bypass the app cache');
  }
});

test('a missing release asset aborts installation without replacing the previous cache',async()=>{
  const caches=memoryCaches();const old=worker({caches,revision:'old-release'});await old.dispatch('install');
  const w=worker({caches,revision:'new-release'});
  w.state.overrides.set(new URL('js/graph-export.js',w.scope).href,new Response('Missing',{status:404}));
  await assert.rejects(w.dispatch('install'));
  assert.deepEqual(await caches.keys(),['joseki-note:%2Fmy-shogi%2F:old-release']);
  assert.equal((await old.message('JOSEKI_PWA_STATUS')).ready,true);
});

test('sign-in HTML is never accepted as a JavaScript module or an app shell',async()=>{
  for(const filename of ['js/model.js','index.html']){
    const w=worker();
    w.state.overrides.set(new URL(filename,w.scope).href,new Response('<html>Log in to access</html>',{headers:{'content-type':'text/html'}}));
    await assert.rejects(w.dispatch('install'));
    assert.equal((await w.caches.keys()).length,0);
  }
});

test('a cache quota failure discards the incomplete new release and retains the old one',async()=>{
  const caches=memoryCaches();const old=worker({caches,revision:'old-release'});await old.dispatch('install');
  caches.failOnPut('/icons/icon-512.png');
  const w=worker({caches,revision:'new-release'});
  await assert.rejects(w.dispatch('install'),/Quota/);
  assert.deepEqual(await caches.keys(),['joseki-note:%2Fmy-shogi%2F:old-release']);
  assert.equal((await old.message('JOSEKI_PWA_STATUS')).ready,true);
});

test('activation removes only older caches belonging to this exact app scope',async()=>{
  const caches=memoryCaches();
  for(const name of ['joseki-note:%2Fmy-shogi%2F:old','joseki-note:%2Fanother%2F:old','unrelated-cache'])await caches.open(name);
  const w=worker({caches,revision:'new'});await w.dispatch('install');await w.dispatch('activate');
  assert.deepEqual(new Set(await caches.keys()),new Set(['joseki-note:%2Fanother%2F:old','unrelated-cache','joseki-note:%2Fmy-shogi%2F:new']));
  assert.equal(w.state.claims,1);
});

test('readiness becomes false if even the lazy PDF module was evicted',async()=>{
  const w=worker();await w.dispatch('install');
  const cache=await w.caches.open((await w.caches.keys())[0]);
  await cache.delete(new URL('js/graph-export.js',w.scope).href);
  assert.equal((await w.message('JOSEKI_PWA_STATUS')).ready,false);
});

test('an update requires an explicit request and refuses to switch another open app window',async()=>{
  const w=worker();await w.dispatch('install');
  assert.equal(w.state.skipWaiting,0);
  w.state.clients.push({id:'other-app-tab',url:w.scope,postMessage(){}});
  assert.equal((await w.message('JOSEKI_PWA_ACTIVATE')).reason,'other-windows');assert.equal(w.state.skipWaiting,0);
  w.state.clients.pop();
  assert.equal((await w.message('JOSEKI_PWA_ACTIVATE')).ok,true);assert.equal(w.state.skipWaiting,1);
});

test('a message from a different path cannot inspect or activate this app worker',async()=>{
  const w=worker();await w.dispatch('install');
  const outside={id:'not-this-app',url:'https://example.test/other-app/'};
  assert.equal(await w.message('JOSEKI_PWA_STATUS',outside),undefined);
  assert.equal(await w.message('JOSEKI_PWA_ACTIVATE',outside),undefined);
  assert.equal(w.state.skipWaiting,0);
});

test('cache repair restores the full app only when the server still hosts the same release',async()=>{
  const w=worker();await w.dispatch('install');
  const cache=await w.caches.open((await w.caches.keys())[0]);
  await cache.delete(new URL('js/graph-export.js',w.scope).href);
  const sameSource=w.state.publishedSource;
  w.state.publishedSource=sameSource.replace(/const CACHE_REVISION = ['"][^'"]+['"]/,'const CACHE_REVISION = "different-release"');
  assert.equal((await w.message('JOSEKI_PWA_REPAIR')).reason,'new-release');
  assert.equal((await w.message('JOSEKI_PWA_STATUS')).ready,false);
  w.state.publishedSource=sameSource;
  assert.equal((await w.message('JOSEKI_PWA_REPAIR')).ok,true);
  assert.equal((await w.message('JOSEKI_PWA_STATUS')).ready,true);
});

test('the site root is also supported without a hardcoded GitHub repository path',async()=>{
  const w=worker({scope:'https://private.example.test/'});await w.dispatch('install');
  w.state.online=false;
  assert.equal((await w.request('./',{navigation:true})).status,200);
  assert.equal((await w.request('js/graph-export.js')).status,200);
  assert.equal((await w.message('JOSEKI_PWA_STATUS')).scope,'https://private.example.test/');
});
