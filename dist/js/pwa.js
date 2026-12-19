const BASE = new URL('../', import.meta.url);
const WORKER_URL = new URL('sw.js', BASE);
const supported = 'serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isAppleMobile = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const state = {offline:supported?'preparing':'unsupported', phase:supported?'registering':'unsupported', updating:false, checking:false, waiting:false, message:'', error:false, persisted:null, installed:false};
let registration=null, installPrompt=null, dialog=null, restoreFocus=null, reloadPending=false, activationTimer=null, starting=null;
let pendingRegistration=null, pendingUpdate=null, preparationTimer=null;
const watchedWorkers = new WeakSet();
const watchedRegistrations = new WeakSet();

function syncState() {
  document.documentElement.dataset.offline = state.offline;
  document.documentElement.dataset.pwaStage = state.phase;
  document.documentElement.dataset.appDisplay = isStandalone() ? 'standalone' : 'browser';
  if (!dialog?.open) return;
  const focusedAction = document.activeElement?.dataset.pwaAction;
  const detailsOpen = dialog.querySelector('details')?.open;
  const installed = isStandalone();
  const offlineLabel = {ready:'利用できます', preparing:'準備中…', unsupported:'この環境では利用できません', error:'準備できていません'}[state.offline];
  let installContent;
  if (installed) installContent='<p>ホーム画面のアプリで開いています。</p>';
  else if (installPrompt) installContent='<button type="button" class="button primary" data-pwa-action="install">ホーム画面に追加</button>';
  else if (isAppleMobile()) installContent='<ol><li>Safariでこのページを開く</li><li>共有メニューから「ホーム画面に追加」</li><li>「Webアプリとして開く」がある場合はオンにして追加</li></ol>';
  else installContent='<p>Chromeのメニューから「アプリをインストール」または「ホーム画面に追加」を選びます。</p>';
  dialog.innerHTML=`<div class="pwa-dialog-header"><h2 id="pwa-title">アプリ・オフライン</h2><button type="button" class="pwa-close" data-pwa-action="close" aria-label="閉じる" ${state.updating?'disabled':''}>×</button></div><div class="pwa-dialog-body"><dl class="pwa-status"><div><dt>オフライン</dt><dd data-ready="${state.offline==='ready'}">${offlineLabel}</dd></div><div><dt>起動方法</dt><dd>${installed?'ホーム画面':'ブラウザ'}</dd></div></dl><section class="pwa-section"><h3>ホーム画面に追加</h3>${installContent}${!installed?'<p class="pwa-muted">追加後、ホーム画面のアイコンからオンラインで一度開き、上のオフライン表示が「利用できます」になるまでお待ちください。</p>':''}</section><section class="pwa-section"><h3>アプリの更新</h3><div class="pwa-actions">${state.waiting?`<button type="button" class="button primary" data-pwa-action="update" ${state.updating?'disabled':''}>${state.updating?'保存を確認して更新中…':'更新して再起動'}</button>`:`<button type="button" class="button secondary" data-pwa-action="check" ${!supported||state.checking||state.updating?'disabled':''}>${state.checking?'確認中…':'更新を確認'}</button>`}${state.offline==='error'?`<button type="button" class="button secondary" data-pwa-action="retry" ${state.checking||state.updating?'disabled':''}>オフライン準備を再試行</button>`:''}</div></section>${state.message?`<p class="pwa-message ${state.error?'error':''}" role="status">${esc(state.message)}</p>`:''}<details class="pwa-details" ${detailsOpen?'open':''}><summary>データの保存について</summary><p>定跡はこの端末・ブラウザに保存されます。別の端末やURLへの移行には、ライブラリのJSONバックアップを使ってください。</p><p>iPhoneではSafariとホーム画面のアプリで保存場所が分かれます。Safariで作った定跡はJSONを書き出し、ホーム画面のアプリで読み込んでください。</p><p>ブラウザのデータ消去・端末の故障に備えて、バックアップも保存してください。</p>${navigator.storage?.persist?`<button type="button" class="button secondary small" data-pwa-action="persist" ${state.persisted===true?'disabled':''}>${state.persisted===true?'保存領域を保護済み':'保存領域の保護をリクエスト'}</button>`:''}</details></div>`;
  if (focusedAction) dialog.querySelector(`[data-pwa-action="${focusedAction}"]:not(:disabled)`)?.focus();
}

function notice(message, error=false) {state.message=message;state.error=error;syncState();}

function withDeadline(promise, operation, timeout=15000) {
  return new Promise((resolve,reject) => {
    const timer=setTimeout(() => {
      const error=new Error(operation+' did not finish within '+timeout+' ms.');
      error.name='TimeoutError';
      reject(error);
    },timeout);
    Promise.resolve(promise).then(value => {clearTimeout(timer);resolve(value);},error => {clearTimeout(timer);reject(error);});
  });
}

function operationFailed(operation,error) {
  state.phase=operation+(error?.name==='TimeoutError'?'-timeout':'-failed');
  if (state.offline!=='ready') state.offline='error';
  console.warn('[将棋研究帳 PWA] '+state.phase,error);
  syncState();
}

function watchPreparation() {
  if (preparationTimer || state.offline==='ready') return;
  preparationTimer=setTimeout(() => {
    preparationTimer=null;
    if (state.offline==='preparing') {
      const error=new Error('Offline files did not become ready within 45 seconds.');error.name='TimeoutError';
      operationFailed('prepare',error);
    }
  },45000);
}

function workerMessage(worker, type, timeout=8000) {
  return new Promise((resolve,reject) => {
    if (!worker) {reject(new Error('Service worker is not ready.')); return;}
    const channel = new MessageChannel();
    const timer = setTimeout(() => {channel.port1.close();reject(new Error('Service worker timed out.'));},timeout);
    channel.port1.onmessage = event => {clearTimeout(timer);channel.port1.close();resolve(event.data);};
    try {worker.postMessage({type},[channel.port2]);} catch(error) {clearTimeout(timer);channel.port1.close();reject(error);}
  });
}

async function refreshStatus() {
  state.waiting = !!registration?.waiting;
  if (!supported) {state.offline='unsupported';syncState();return;}
  const worker = registration?.active;
  if (!worker || worker.state !== 'activated') {syncState();return;}
  try {
    const status = await workerMessage(worker,'JOSEKI_PWA_STATUS');
    state.offline = status.ok && status.ready ? 'ready' : 'error';
    state.phase=state.offline==='ready'?'ready':'cache-incomplete';
    clearTimeout(preparationTimer);preparationTimer=null;
  } catch(error) {state.offline='error';operationFailed('status',error);}
  syncState();
}

function watchWorker(worker) {
  if (!worker || watchedWorkers.has(worker)) return;
  watchedWorkers.add(worker);
  worker.addEventListener('statechange',() => {
    if (worker.state === 'redundant' && !registration?.active) {state.offline='error';state.phase='install-failed';clearTimeout(preparationTimer);preparationTimer=null;}
    if (worker.state === 'installed' || worker.state === 'activated' || worker.state === 'redundant') refreshStatus();
    syncState();
  });
}

function adoptRegistration(value) {
  registration=value;
  if (!watchedRegistrations.has(value)) {
    watchedRegistrations.add(value);
    value.addEventListener('updatefound',() => {watchWorker(value.installing);watchPreparation();});
  }
  watchWorker(value.installing);
  watchWorker(value.waiting);
  watchWorker(value.active);
  if (state.offline!=='ready') {state.offline='preparing';state.phase=value.active?'activating':'installing';watchPreparation();}
  refreshStatus();
}

function registerOnce() {
  if (registration) return Promise.resolve(registration);
  if (!pendingRegistration) {
    const request=Promise.resolve().then(() => navigator.serviceWorker.register(WORKER_URL.href,{scope:BASE.href,updateViaCache:'none'}));
    pendingRegistration=request;
    // A browser operation cannot be cancelled. Keep its eventual result without queuing duplicate requests.
    request.then(value => {if(pendingRegistration===request)pendingRegistration=null;adoptRegistration(value);},() => {if(pendingRegistration===request)pendingRegistration=null;});
  }
  return pendingRegistration;
}

function updateWithDeadline() {
  if (!pendingUpdate) {
    const request=Promise.resolve().then(() => registration.update());
    pendingUpdate=request;
    request.then(() => {
      if(pendingUpdate===request)pendingUpdate=null;
      if(state.phase==='update-timeout')notice('更新の確認が完了しました。');
      watchWorker(registration.installing);refreshStatus();
    },() => {if(pendingUpdate===request)pendingUpdate=null;});
  }
  return withDeadline(pendingUpdate,'update');
}

async function start() {
  if (!supported) {syncState();return;}
  if (starting) return starting;
  starting = (async () => {
    try {
      await withDeadline(registerOnce(),'register');
      await refreshStatus();
    } catch(error) {operationFailed('register',error);}
  })();
  try {await starting;} finally {starting=null;}
}

function openSettings() {
  if (dialog?.open) return;
  restoreFocus=document.activeElement;
  if (!dialog) {
    dialog=document.createElement('dialog');
    dialog.className='pwa-dialog';
    dialog.setAttribute('aria-labelledby','pwa-title');
    dialog.addEventListener('cancel',event => {if(state.updating)event.preventDefault();});
    dialog.addEventListener('close',() => {
      document.body.classList.remove('pwa-dialog-open');
      if (restoreFocus?.isConnected) restoreFocus.focus();
      else document.querySelector('[data-pwa-action="settings"]')?.focus();
    });
    document.body.append(dialog);
  }
  dialog.showModal();
  document.body.classList.add('pwa-dialog-open');
  syncState();
  dialog.querySelector('[data-pwa-action="close"]')?.focus();
  refreshStatus();
  navigator.storage?.persisted?.().then(value => {state.persisted=value;syncState();}).catch(()=>{});
}

async function checkForUpdate() {
  if (!supported || state.checking || state.updating) return;
  state.checking=true;state.message='';syncState();
  try {
    if (!registration) await start();
    if (!registration) throw new Error('No registration');
    await updateWithDeadline();
    watchWorker(registration.installing);
    await refreshStatus();
    notice(registration.waiting?'新しい版を利用できます。':registration.installing?'新しい版を準備しています。':'更新を確認しました。');
  } catch(error) {operationFailed('update',error);notice('更新を確認できませんでした。通信できる状態でお試しください。',true);}
  finally {state.checking=false;syncState();}
}

async function repairOffline() {
  if (state.checking || state.updating) return;
  state.checking=true;state.offline='preparing';state.message='';syncState();
  try {
    if (!registration) await start();
    if (!registration) throw new Error('No registration');
    const worker=registration.active;
    if (worker?.state==='activated') {
      const result=await workerMessage(worker,'JOSEKI_PWA_REPAIR',45000);
      if (result.reason==='new-release') {
        await updateWithDeadline();watchWorker(registration.installing);
        notice('新しい版を準備しています。準備後に更新してください。');
      } else if (!result.ok) throw new Error('Repair failed');
    } else {await updateWithDeadline();watchWorker(registration.installing);watchPreparation();}
    await refreshStatus();
  } catch {state.offline='error';notice('準備できませんでした。通信と端末の空き容量をご確認ください。',true);}
  finally {state.checking=false;syncState();}
}

async function waitUntilSaved() {
  const deadline=Date.now()+15000;
  while (Date.now()<deadline) {
    const saved=document.querySelector('.save-status')?.dataset.status;
    if (saved==='error') throw new Error('定跡を保存できていません。JSONバックアップを保存してから更新してください。');
    let journal=false;
    try {journal=!!localStorage.getItem('joseki-note:recovery:v1');} catch {}
    if (saved==='saved' && !journal) return;
    await new Promise(resolve => setTimeout(resolve,100));
  }
  throw new Error('保存の完了を確認できませんでした。少し待ってから更新してください。');
}

async function applyUpdate() {
  if (state.updating || !registration?.waiting) return;
  state.updating=true;state.message='';syncState();
  try {
    await waitUntilSaved();
    reloadPending=true;
    const result=await workerMessage(registration.waiting,'JOSEKI_PWA_ACTIVATE');
    if (!result.ok) {
      reloadPending=false;
      throw new Error(result.reason==='other-windows'?'ほかのタブやウインドウの将棋研究帳を閉じてから更新してください。':'新しい版を準備できていません。通信できる状態で再度お試しください。');
    }
    activationTimer=setTimeout(() => {
      if (!reloadPending) return;
      reloadPending=false;state.updating=false;
      notice('切り替えに時間がかかっています。いったん閉じて、アプリを開き直してください。',true);
    },12000);
  } catch(error) {reloadPending=false;state.updating=false;notice(error.message,true);}
}

window.addEventListener('beforeinstallprompt',event => {event.preventDefault();installPrompt=event;syncState();});
window.addEventListener('appinstalled',() => {installPrompt=null;state.installed=true;notice('ホーム画面に追加しました。アイコンからオンラインで一度開いてください。');});
window.addEventListener('online',() => {if(state.offline!=='ready')start();else refreshStatus();});
if (supported) {
  navigator.serviceWorker.addEventListener('message',event => {if(event.data?.type==='JOSEKI_PWA_READY')refreshStatus();});
  navigator.serviceWorker.addEventListener('controllerchange',() => {
    if (reloadPending) {clearTimeout(activationTimer);reloadPending=false;location.reload();}
    else refreshStatus();
  });
}

// The main app has board shortcuts. Native dialog keys must never reach those handlers.
document.addEventListener('keydown',event => {if(dialog?.open)event.stopImmediatePropagation();},true);
document.addEventListener('click',async event => {
  const target=event.target.closest?.('[data-pwa-action]');
  if (!target || target.disabled) return;
  const action=target.dataset.pwaAction;
  if (action==='settings') openSettings();
  else if (action==='close') {if(!state.updating)dialog?.close();}
  else if (action==='check') checkForUpdate();
  else if (action==='retry') repairOffline();
  else if (action==='update') applyUpdate();
  else if (action==='install' && installPrompt) {
    const prompt=installPrompt;installPrompt=null;syncState();
    try {await prompt.prompt();const result=await prompt.userChoice;if(result.outcome==='accepted')notice('追加後、ホーム画面のアイコンからオンラインで一度開いてください。');} catch {notice('ブラウザのメニューからホーム画面に追加してください。');}
  } else if (action==='persist' && navigator.storage?.persist) {
    try {
      state.persisted=await navigator.storage.persist();
      notice(state.persisted?'保存領域を保護しました。JSONバックアップも併用してください。':'保護はブラウザが判断します。JSONバックアップを保存してください。');
    } catch {notice('保存領域を保護できませんでした。JSONバックアップを保存してください。',true);}
  }
});

syncState();
start();
