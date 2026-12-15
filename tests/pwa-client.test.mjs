import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=(await readFile(new URL('../dist/js/pwa.js',import.meta.url),'utf8')).replaceAll('import.meta.url',JSON.stringify('https://example.test/book/js/pwa.js'));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};

function fixture() {
  const registrationResult=deferred(),updateResult=deferred();
  const timers=new Map(),warnings=[];
  let nextTimer=0,registerCalls=0,updateCalls=0;
  const workerEvents=new Map();
  const worker={state:'activated',addEventListener(name,fn){workerEvents.set(name,fn);},postMessage(message,ports){ports[0].peer.onmessage({data:{ok:true,ready:true}});}};
  const registration={active:worker,installing:null,waiting:null,addEventListener(){},update(){updateCalls++;return updateResult.promise;}};
  const document={documentElement:{dataset:{}},activeElement:null,addEventListener(){},querySelector(){return null;}};
  const context=vm.createContext({
    URL,document,
    window:{isSecureContext:true,matchMedia(){return {matches:false};},addEventListener(){}},
    location:{protocol:'https:',reload(){}},
    navigator:{serviceWorker:{register(){registerCalls++;return registrationResult.promise;},addEventListener(){}},platform:'Linux',maxTouchPoints:0,userAgent:'Test'},
    setTimeout(fn,delay){const id=++nextTimer;timers.set(id,{fn,delay});return id;},clearTimeout(id){timers.delete(id);},
    MessageChannel:class {constructor(){this.port1={onmessage:null,close(){}};this.port2={peer:this.port1};}},
    console:{warn(...args){warnings.push(args);}},
  });
  vm.runInContext(source,context,{filename:'pwa.js'});
  return {context,document,registrationResult,updateResult,registration,worker,workerEvents,warnings,
    counts:()=>({registerCalls,updateCalls}),
    state:()=>JSON.parse(vm.runInContext('JSON.stringify(state)',context)),
    run:code=>vm.runInContext(code,context),
    fire(delay){for(const [id,timer]of [...timers])if(timer.delay===delay){timers.delete(id);timer.fn();}},
  };
}

test('a stalled registration times out without duplicate requests and recovers on eventual success',async()=>{
  const f=fixture();await flush();assert.equal(f.counts().registerCalls,1);
  f.fire(15000);await flush();
  assert.equal(f.state().offline,'error');assert.equal(f.document.documentElement.dataset.pwaStage,'register-timeout');
  f.run('start()');await flush();assert.equal(f.counts().registerCalls,1,'A pending browser operation must not be queued again.');
  f.registrationResult.resolve(f.registration);await flush();
  assert.equal(f.state().offline,'ready');assert.equal(f.document.documentElement.dataset.pwaStage,'ready');
});

test('a stalled update releases the checking UI and keeps an already offline-ready app usable',async()=>{
  const f=fixture();f.registrationResult.resolve(f.registration);await flush();
  assert.equal(f.state().offline,'ready');
  const checking=f.run('checkForUpdate()');await flush();assert.equal(f.state().checking,true);
  f.fire(15000);await checking;await flush();
  assert.equal(f.state().checking,false);assert.equal(f.state().offline,'ready');assert.equal(f.state().phase,'update-timeout');
  const again=f.run('checkForUpdate()');await flush();assert.equal(f.counts().updateCalls,1);
  f.updateResult.resolve(f.registration);await again;await flush();assert.equal(f.state().checking,false);
});

test('a stalled initial install times out but a later activation still restores readiness',async()=>{
  const f=fixture();f.worker.state='installing';f.registration.active=null;f.registration.installing=f.worker;
  f.registrationResult.resolve(f.registration);await flush();assert.equal(f.state().offline,'preparing');
  f.fire(45000);await flush();assert.equal(f.state().offline,'error');assert.equal(f.state().phase,'prepare-timeout');
  f.worker.state='activated';f.registration.active=f.worker;f.registration.installing=null;f.workerEvents.get('statechange')();await flush();
  assert.equal(f.state().offline,'ready');
});
