import * as Engine from './engine.js';
import * as Model from './model.js';
import {decodeKif, exportKIF, encodeKif} from './kif.js';
import {parseRecordText} from './record-import.js';
import {readClipboardText, createImportGate} from './clipboard-import.js';
import {createDemoLibrary} from './seed.js';
import {buildMoveHistory, historyPathAt, historyBranchPath} from './move-history.js';

const $ = (selector, root=document) => root.querySelector(selector);
const $$ = (selector, root=document) => [...root.querySelectorAll(selector)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons = {
  folder:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z"/>',
  folderPlus:'<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z"/><path d="M12 10v6m-3-3h6"/>',
  book:'<path d="M5 3h14v18H5a2 2 0 0 1 0-4h14M5 3a2 2 0 0 0-2 2v14m6-12h6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  chevronRight:'<path d="m9 5 7 7-7 7"/>',
  chevronLeft:'<path d="m15 5-7 7 7 7"/>',
  chevronDown:'<path d="m5 9 7 7 7-7"/>',
  chevronUp:'<path d="m5 15 7-7 7 7"/>',
  first:'<path d="M5 5v14m13-14-7 7 7 7"/>',
  flip:'<path d="M5 7h14l-3-3M19 17H5l3 3M19 7l-3 3M5 17l3-3"/>',
  upload:'<path d="M12 16V3m-4 4 4-4 4 4M4 14v6h16v-6"/>',
  clipboard:'<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H5v16h14V5h-3M8 11h8M8 15h6"/>',
  download:'<path d="M12 3v13m-4-4 4 4 4-4M4 17v4h16v-4"/>',
  quiz:'<path d="m12 3 8 4-8 4-8-4Z"/><path d="M4 12l8 4 8-4M4 17l8 4 8-4"/>',
  more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  merge:'<path d="M5 3v4c0 5 14 5 14 10v4M19 3v18M16 18l3 3 3-3"/>',
  branch:'<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10m12-10a8 8 0 0 1-8 8H6"/>',
  edit:'<path d="m16 3 5 5-12 12-6 1 1-6Z"/><path d="m13 6 5 5"/>',
  trash:'<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  save:'<path d="M5 3h12l4 4v14H3V3Zm2 0v6h10V3M7 21v-8h10v8"/>',
  undo:'<path d="M4 10h9a7 7 0 0 1 7 7M4 10l5-5m-5 5 5 5"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  file:'<path d="M5 3h9l5 5v13H5ZM14 3v6h5M8 13h8m-8 4h6"/>',
  star:'<path d="m12 3 2.8 5.7 6.3.9-4.5 4.4 1 6.2-5.6-3-5.6 3 1-6.2L3 9.6l6.2-.9Z"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/>',
  grip:'<circle cx="8" cy="5" r="1"/><circle cx="16" cy="5" r="1"/><circle cx="8" cy="12" r="1"/><circle cx="16" cy="12" r="1"/><circle cx="8" cy="19" r="1"/><circle cx="16" cy="19" r="1"/>',
};
const icon = (name, cls='') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.book}</svg>`;
const button = (action,label,ico,cls='secondary',attrs='') => `<button type="button" class="button ${cls}" data-action="${action}" ${attrs}>${ico?icon(ico):''}<span>${label}</span></button>`;
const iconButton = (action,label,ico,attrs='') => `<button type="button" class="icon-button" data-action="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${attrs}>${icon(ico)}</button>`;
const glyph = p => p.promoted ? ({P:'と',L:'杏',N:'圭',S:'全',B:'馬',R:'龍'}[p.kind] || Engine.PIECE_NAMES[p.kind]) : Engine.PIECE_NAMES[p.kind];
let library, saveTimer, saveRevision=0, saveStatus='saved', recoveryProtected=false, storageReady=true, currentDialog=null, lastFocus=null;
const ui = {bookId:null, folderId:null, path:[], flipped:false, selected:null, search:'', expanded:new Set(), mobileNav:false, undo:[], quiz:null, busy:false, pendingImport:null, pendingExport:null, editToken:null, history:null, flow:{context:'',pages:{outgoing:0}}};
const currentBook = () => library.books.find(b => b.id === ui.bookId) || null;
const currentKey = () => ui.path.at(-1) || currentBook()?.root;
const currentNode = () => currentBook()?.nodes[currentKey()];
const currentPosition = () => Engine.createPosition(currentNode().sfen);
const edgeCount = book => Object.values(book.edges).reduce((n,edges) => n + edges.length,0);
const markedCount = book => Object.values(book.nodes).filter(n => n.marked).length;
const localeCount = n => Number(n).toLocaleString('ja-JP');
function folderPath(id) {
  const parts=[], seen=new Set();
  while(id && !seen.has(id)) { seen.add(id); const f=library.folders.find(x=>x.id===id); if(!f)break; parts.unshift(f);id=f.parentId; }
  return parts;
}
const folderName = id => folderPath(id).map(f=>f.name).join(' / ') || '最上位';
function revealFolder(id) { for(const f of folderPath(id)) ui.expanded.add(f.id); }
function storeView() {
  try {localStorage.setItem('joseki-note:view:v1',JSON.stringify({bookId:ui.bookId,path:ui.path,flipped:ui.flipped,expanded:[...ui.expanded]}));}catch{}
}
function snapshot() {
  ui.undo.push({library:structuredClone(library),bookId:ui.bookId,path:[...ui.path],folderId:ui.folderId});
  if(ui.undo.length>12) ui.undo.shift();
}
function updateSaveStatus() {
  for(const el of $$('.save-status')) {
    el.dataset.status=saveStatus;
    el.innerHTML=icon(saveStatus==='saved'?'check':saveStatus==='error'?'info':'save')+`<span>${saveStatus==='saved'?'保存済み':saveStatus==='error'?'保存できません':'保存中…'}</span>`;
  }
  $('.mobile-toolbar [data-action="mobile-more"]')?.classList.toggle('save-error',saveStatus==='error');
}
function persist(immediate=false) {
  if(!storageReady) return;
  library.activeBookId=ui.bookId;
  saveStatus='saving'; updateSaveStatus();storeView();clearTimeout(saveTimer);
  const revision=++saveRevision;
  // Keep the latest mutation synchronously until the IndexedDB transaction commits.
  // This also recovers an edit if the page is closed immediately after a click.
  try {localStorage.setItem('joseki-note:recovery:v1',JSON.stringify({library,revision}));recoveryProtected=true;}catch{recoveryProtected=false;try{localStorage.removeItem('joseki-note:recovery:v1');}catch{}}
  const perform=()=>Model.saveLibrary(library).then(()=>{if(revision===saveRevision){saveStatus='saved';try{localStorage.removeItem('joseki-note:recovery:v1');}catch{}updateSaveStatus();}}).catch(err=>{saveStatus='error';updateSaveStatus();toast(`保存に失敗しました。JSONバックアップを保存してください。${err.message}`,'error',8000);});
  if(immediate||!recoveryProtected) return perform();
  saveTimer=setTimeout(perform,160);
}
function changed(message, rerender=true) {if(currentBook())currentBook().updatedAt=Date.now();persist();if(rerender)render();if(message)toast(message);}
function navigate(path) {ui.path=[...path];ui.selected=null;ui.editToken=null;storeView();render();}
function selectBook(id,path) {
  const book=library.books.find(x=>x.id===id);if(!book)return;
  ui.bookId=id;ui.folderId=book.folderId;ui.path=path?.length?path:[book.root];ui.selected=null;ui.quiz=null;ui.mobileNav=false;ui.editToken=null;revealFolder(book.folderId);storeView();render();
}
function validPath(book,path) {
  if(!Array.isArray(path)||path[0]!==book.root)return [book.root];
  const result=[book.root];for(const key of path.slice(1)){if(!book.nodes[key]||!(book.edges[result.at(-1)]||[]).some(e=>e.to===key))break;result.push(key);}return result;
}
function previousMove(book,path=ui.path) {if(path.length<2)return null;const e=(book.edges[path.at(-2)]||[]).find(x=>x.to===path.at(-1));return e?Engine.parseUSI(e.usi):null;}
function moveLabel(book,from,usi,path=null) {
  const prev=path?previousMove(book,path):null;
  return Engine.formatMove(Engine.createPosition(book.nodes[from].sfen),Engine.parseUSI(usi),prev?.to??null);
}
function routeLabel(book,path,limit=3) {
  if(!path||path.length<=1)return '初期局面から';
  const labels=[];for(let i=Math.max(1,path.length-limit);i<path.length;i++) {const e=(book.edges[path[i-1]]||[]).find(e=>e.to===path[i]);if(e)labels.push(moveLabel(book,path[i-1],e.usi,path.slice(0,i)));}
  return (path.length>limit+1?'… ':'')+labels.join('　');
}
function renderTree() {
  const target=$('.library-tree');if(!target)return;
  const query=ui.search.trim().toLocaleLowerCase();
  const matches=book=>!query||`${book.title} ${folderName(book.folderId)}`.toLocaleLowerCase().includes(query);
  function inside(folderId,seen=new Set()){if(seen.has(folderId))return false;seen.add(folderId);return library.books.some(b=>b.folderId===folderId&&matches(b))||library.folders.some(f=>f.parentId===folderId&&inside(f.id,seen));}
  function level(parentId,depth=0){
    let html='';
    const grip=(kind,item)=>`<button type="button" class="tree-drag-handle" data-action="item-order" data-kind="${kind}" data-id="${esc(item.id)}" aria-label="${esc(item.name||item.title)}を並べ替え" title="ドラッグして並べ替え" ${ui.quiz?'disabled':''}>${icon('grip')}</button>`;
    for(const {kind,item} of Model.directoryItems(library,parentId)) {
      if(kind==='book') {
        const b=item;if(!matches(b))continue;
        html+=`<div class="tree-row book-row ${b.id===ui.bookId?'active':''}" style="--depth:${depth}" data-parent-id="${esc(parentId)}" draggable="${!ui.quiz}" data-drag-kind="book" data-id="${esc(b.id)}"><button class="tree-label" data-action="book-select" data-id="${esc(b.id)}" ${b.id===ui.bookId?'aria-current="page"':''}>${icon('book')}<span>${esc(b.title)}</span></button><span class="tree-meta">${Object.keys(b.nodes).length}</span>${grip(kind,b)}</div>`;
        continue;
      }
      const f=item;
      if(query&&!inside(f.id))continue;
      const open=query||ui.expanded.has(f.id);
      html+=`<div class="tree-row folder-row ${ui.folderId===f.id?'selected':''}" style="--depth:${depth}" data-parent-id="${esc(parentId)}" data-drop-folder="${esc(f.id)}" draggable="${!ui.quiz}" data-drag-kind="folder" data-id="${esc(f.id)}"><button class="tree-toggle" data-action="folder-toggle" data-id="${esc(f.id)}" aria-expanded="${!!open}" aria-label="${esc(f.name)}を${open?'閉じる':'開く'}">${icon(open?'chevronDown':'chevronRight')}</button><button class="tree-label" data-action="folder-toggle" data-id="${esc(f.id)}">${icon('folder')}<span>${esc(f.name)}</span></button><span class="tree-actions">${iconButton('folder-settings',`${f.name}の設定`,'more',`data-id="${esc(f.id)}"`)}</span>${grip(kind,f)}</div>`;
      if(open)html+=level(f.id,depth+1);
    }
    return html;
  }
  const html=level(null);
  target.innerHTML=`<button type="button" class="tree-root ${ui.folderId===null?'selected':''}" data-drop-folder="" data-action="root-folder" aria-pressed="${ui.folderId===null}">${icon('folder')}<span>最上位</span><span class="tree-meta">${library.books.length}</span></button>${html||'<p class="tree-empty">'+(query?'一致する定跡帳がありません':'フォルダや定跡帳を追加できます')+'</p>'}`;
}
function renderSidebar() {
  const marks=library.books.reduce((n,b)=>n+markedCount(b),0);
  return `<aside class="sidebar ${ui.mobileNav?'open':''}" aria-label="定跡ライブラリ"><div class="sidebar-top"><label class="search-field">${icon('search')}<input id="book-search" type="search" value="${esc(ui.search)}" placeholder="定跡帳を検索" aria-label="定跡帳を検索"></label><div class="sidebar-heading"><span>ライブラリ</span><div>${iconButton('new-folder','フォルダを作成','folderPlus')}${iconButton('new-book','定跡帳を作成','plus')}</div></div></div><nav class="library-tree" aria-label="階層フォルダ"></nav><div class="sidebar-bottom"><div class="practice-card"><p>チェック済み <b>${marks}</b> 局面</p>${button('practice-marked','チェックした局面を復習',null,'secondary small')}</div><button class="sidebar-backup" data-action="backup">${icon('download')}<span>ライブラリをバックアップ</span></button><p class="local-storage-note">${icon('lock')}このブラウザに自動保存</p></div></aside>`;
}
function renderHands(position,side) {
  const current=position.turn===side;const name=side==='b'?'先手':'後手';
  const pieces=['R','B','G','S','N','L','P'].filter(k=>position.hands[side][k]>0);
  return `<div class="hands ${current?'current-hand':''}" aria-label="${name}の持ち駒${current?'・手番':''}"><span class="hand-label"><span class="hand-label-full"><i class="side-dot ${side==='b'?'black':'white'}"></i>${name}の持ち駒</span><span class="hand-label-short" title="${name}${current?'番':''}">${side==='b'?'▲':'△'}${current?`<span class="hand-ply">${ui.path.length-1}手</span>`:''}</span></span><div class="hand-pieces">${pieces.length?pieces.map(kind=>`<button type="button" class="hand-piece ${ui.selected?.drop===kind&&current?'active':''}" data-action="hand" data-kind="${kind}" ${!current?'disabled':''} aria-label="${name}の${Engine.PIECE_NAMES[kind]}${position.hands[side][kind]}枚">${Engine.PIECE_NAMES[kind]}${position.hands[side][kind]>1?`<span>${position.hands[side][kind]}</span>`:''}</button>`).join(''):'<span class="muted">なし</span>'}</div></div>`;
}
function renderBoard(book,key) {
  const node=book.nodes[key],pos=Engine.createPosition(node.sfen),moves=Engine.legalMoves(pos),prev=previousMove(book),selected=ui.selected;
  const targetMoves=selected?moves.filter(m=>selected.drop?m.drop===selected.drop:m.from===selected.from):[];
  const q=ui.quiz, quizLocked=q?.revealed;
  const squares=Array.from({length:81},(_,visible)=>{
    const i=ui.flipped?80-visible:visible,p=pos.board[i],coord=Engine.squareToCoord(i);
    const isSelected=selected?.from===i;
    return `<button type="button" class="square ${isSelected?'selected':''} ${targetMoves.some(m=>m.to===i)?'legal-target':''} ${prev?.from===i?'last-from':''} ${prev?.to===i?'last-to':''}" data-square="${i}" aria-label="${coord.file}${'一二三四五六七八九'[coord.rank-1]} ${p?(p.side==='b'?'先手':'後手')+glyph(p):'空き'}" ${quizLocked?'disabled':''}>${p?`<span class="piece ${p.side===(ui.flipped?'b':'w')?'opponent':''} ${p.promoted?'promoted':''}">${esc(glyph(p))}</span>`:''}</button>`;
  }).join('');
  const screen = i => {const v=ui.flipped?80-i:i;return{x:(v%9+.5)*100/9,y:(Math.floor(v/9)+.5)*100/9};};
  const answerMoves=q?.revealed?(book.edges[key]||[]).map(e=>Engine.parseUSI(e.usi)):[];
  const arrows=answerMoves.length?`<svg class="board-arrows" viewBox="0 0 100 100" aria-label="登録済みの正解手" role="img"><defs><marker id="answer-head" markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto"><path d="M0 0 5 2.5 0 5Z" fill="#c34e40"/></marker></defs>${answerMoves.map(m=>{const end=screen(m.to);if(m.drop)return `<circle cx="${end.x}" cy="${end.y}" r="4.2" fill="none" stroke="#c34e40" stroke-width=".9"/><text x="${end.x}" y="${end.y+1.3}" text-anchor="middle" fill="#a32e21" font-size="4.5">${Engine.PIECE_NAMES[m.drop]}打</text>`;const start=screen(m.from);return `<circle cx="${start.x}" cy="${start.y}" r="3.6" fill="none" stroke="#c34e40" stroke-width=".7"/><line x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}" stroke="#c34e40" stroke-width="1" marker-end="url(#answer-head)"/>`;}).join('')}</svg>`:'';
  const turn=pos.turn==='b'?'先手番':'後手番';
  return `<section class="board-card" aria-label="将棋盤"><div class="board-heading"><div class="position-meta"><span class="turn-pill"><i class="side-dot ${pos.turn==='b'?'black':'white'}"></i>${turn}</span><span class="ply-label">${ui.path.length-1}手目</span>${Engine.isCheck(pos)?'<span class="check-label">王手</span>':''}</div><button class="mark-button" data-action="mark" aria-pressed="${!!node.marked}" ${q?'disabled':''} title="この局面を次の一手の出題対象にする"><span class="checkbox-mark">${node.marked?icon('check'):''}</span><span>${node.marked?'出題にチェック済み':'出題にチェック'}</span></button></div>${renderHands(pos,ui.flipped?'b':'w')}<div class="board-stage"><div class="file-labels">${Array.from({length:9},(_,i)=>`<span>${ui.flipped?i+1:9-i}</span>`).join('')}</div><div class="board-and-ranks"><div class="shogi-board">${squares}${arrows}</div><div class="rank-labels">${[...'一二三四五六七八九'].map((_,i)=>`<span>${'一二三四五六七八九'[ui.flipped?8-i:i]}</span>`).join('')}</div></div></div>${renderHands(pos,ui.flipped?'w':'b')}<div class="board-nav"><div>${iconButton('first','初期局面へ戻る','first',q||ui.path.length<=1?'disabled':'')}${button('back','戻る','chevronLeft','ghost small',q||ui.path.length<=1?'disabled':'')}${button('next','進む','chevronRight','ghost small',q||!(book.edges[key]||[]).length?'disabled':'')}</div>${button('flip','反転','flip','ghost small',`aria-pressed="${ui.flipped}"`)}</div></section>`;
}
function renderIncoming(book,key) {
  const incoming=Model.incomingEdges(book,key);
  return `<section class="panel incoming-panel"><div class="panel-heading"><div class="panel-title">${icon('merge')}<h2>この局面への経路</h2></div>${incoming.length>1?`<span class="merge-badge">${incoming.length}通りで合流</span>`:''}</div><div class="incoming-list">${incoming.length?incoming.map((e,i)=>{
    const path=Model.findPath(book,e.from,{avoid:key})||Model.findPath(book,e.from);
    const current=ui.path.length>1&&ui.path.at(-2)===e.from;
    return `<button class="incoming-item ${current?'current':''}" data-action="incoming" data-index="${i}"><span class="incoming-top"><span class="incoming-label">${icon('chevronLeft')}${esc(moveLabel(book,e.from,e.usi,path))}<small>の前へ</small></span>${current?'<span class="current-route">今の経路</span>':''}</span><span class="incoming-route">${esc(routeLabel(book,path))}</span></button>`;
  }).join(''):'<div class="empty-state compact">初期局面</div>'}</div></section>`;
}
function renderMoves(book,key,quizAnswer=false) {
  const edges=book.edges[key]||[];
  return `<section class="panel moves-panel"><div class="panel-heading"><div class="panel-title">${icon('branch')}<h2>${quizAnswer?'登録済みの正解手':'次の指し手'}</h2></div><span class="count-badge">${edges.length}手</span></div><div class="move-list">${edges.length?edges.map((e,index)=>{const n=book.nodes[e.to],merged=Model.incomingEdges(book,e.to).length>1;return `<div class="move-row"><button class="move-choice" data-action="${quizAnswer?'quiz-explore':'edge'}" data-index="${index}"><span class="move-number">${index+1}</span><span class="move-name">${esc(moveLabel(book,key,e.usi,ui.path))}</span><span class="move-eval">${n.score===null?'—':`${n.score>0?'+':''}${n.score}`}</span>${merged?'<span class="merge-dot" title="この手の先で別の経路と合流">◆</span>':''}${icon('chevronRight')}</button>${!quizAnswer?`<div class="move-tools">${iconButton('edge-up','候補の順序を上げる','chevronUp',`data-index="${index}" ${index===0?'disabled':''}`)}${iconButton('edge-down','候補の順序を下げる','chevronDown',`data-index="${index}" ${index===edges.length-1?'disabled':''}`)}${iconButton('edge-delete','この指し手を削除','close',`data-index="${index}"`)}</div>`:''}</div>`;}).join(''):'<div class="empty-state compact">指し手が未登録です</div>'}</div></section>`;
}
function renderMobileToolbar() {
  const book=currentBook(),key=currentKey(),node=book?.nodes[key],q=ui.quiz;
  return `<nav class="mobile-toolbar" aria-label="盤面の操作">${iconButton('mobile-menu',ui.mobileNav?'ライブラリを閉じる':'ライブラリを開く','folder',`aria-expanded="${ui.mobileNav}"`)}${iconButton('back','戻る','chevronLeft',!book||q||ui.path.length<=1?'disabled':'')}${iconButton(q?'quiz-next':'next',q?'次の問題':'進む',q?'quiz':'chevronRight',!book||(!q&&!book.edges[key]?.length)?'disabled':'')}<button type="button" class="icon-button mobile-mark ${node?.marked?'is-marked':''}" data-action="mark" role="checkbox" aria-checked="${!!node?.marked}" aria-label="この局面を出題にチェック" title="出題にチェック" ${!book||q?'disabled':''}><span class="checkbox-mark">${node?.marked?icon('check'):''}</span></button>${iconButton('mobile-note','局面メモを開く','edit',!book||(q&&!q.revealed)?'disabled':'')}${iconButton('flip','盤面を反転','flip',`aria-pressed="${ui.flipped}" ${!book?'disabled':''}`)}${iconButton('mobile-more','メニュー','more')}</nav>`;
}
function renderMobileFlows(book,key) {
  if(ui.quiz&&!ui.quiz.revealed)return '';
  const context=`${book.id}:${key}:${ui.quiz?'quiz':'edit'}`;
  if(ui.flow.context!==context)ui.flow={context,pages:{outgoing:0}};
  const groups=ui.quiz?['outgoing']:['incoming','outgoing'];
  return `<section class="mobile-flows" aria-label="経路と次の指し手">${groups.map(kind=>{
    const incoming=kind==='incoming',items=incoming?Model.incomingEdges(book,key):(book.edges[key]||[]),size=incoming?Math.max(1,items.length):3,pages=Math.max(1,Math.ceil(items.length/size));
    const page=incoming?0:(ui.flow.pages.outgoing=Math.min(ui.flow.pages.outgoing,pages-1)),start=page*size,label=incoming?'この局面への経路':'次の指し手';
    const choices=items.slice(start,start+size).map((edge,offset)=>{
      const index=start+offset,path=incoming?(Model.findPath(book,edge.from,{avoid:key})||Model.findPath(book,edge.from)):ui.path;
      const name=moveLabel(book,incoming?edge.from:key,edge.usi,path),current=incoming&&ui.path.at(-2)===edge.from;
      const score=!incoming?book.nodes[edge.to].score:null,merged=!incoming&&Model.incomingEdges(book,edge.to).length>1;
      const detail=incoming?routeLabel(book,path,2):(score===null?'—':`${score>0?'+':''}${score}`);
      const accessible=incoming?`${name}の前へ。${routeLabel(book,path)}${current?'。今の経路':''}`:`${name}${score===null?'':`、評価値 ${score}`}${merged?'、合流先':''}`;
      const choice=`<button type="button" class="mobile-flow-option ${current?'current':''}" data-action="${incoming?'incoming':ui.quiz?'quiz-explore':'edge'}" data-index="${index}" aria-label="${esc(accessible)}" ${current?'aria-current="step"':''}><span class="flow-move">${esc(name)}${merged?'<span class="merge-dot">◆</span>':''}</span><span class="${incoming?'flow-route':'flow-score'}">${esc(detail)}</span></button>`;
      return incoming?choice:`<div class="mobile-move-card">${choice}${ui.quiz?'':`<button type="button" class="mobile-move-delete" data-action="edge-delete" data-index="${index}" aria-label="${esc(name)}を削除" title="${esc(name)}を削除">×</button>`}</div>`;
    }).join('');
    return `<div class="mobile-flow-row" data-kind="${kind}" data-total="${items.length}" data-page-size="${size}"><h2 class="mobile-flow-label" aria-label="${label}">${incoming?'前':'次'}<span>${items.length}</span></h2><div class="mobile-flow-options" ${incoming?'role="region" aria-label="前の手の経路" tabindex="0"':''}>${choices||`<span class="mobile-flow-empty">${incoming?'初期局面':'候補なし'}</span>`}</div>${pages>1?`<button type="button" class="mobile-flow-page" data-action="flow-page" data-kind="${kind}" data-pages="${pages}" aria-label="${label}の${page===pages-1?'先頭':'次'}のページ" title="${page===pages-1?'先頭':'次'}のページ"><span>${page+1}/${pages}</span>${icon(page===pages-1?'first':'chevronRight')}</button>`:''}</div>`;
  }).join('')}</section>`;
}
function syncMobileNavigation() {
  const sidebar=$('.sidebar');if(!sidebar)return;
  const hidden=window.matchMedia('(max-width: 720px)').matches&&!ui.mobileNav;
  sidebar.inert=hidden;
  if(hidden)sidebar.setAttribute('aria-hidden','true');else sidebar.removeAttribute('aria-hidden');
}
function mobileNoteDialog() {
  const book=currentBook();if(!book||(ui.quiz&&!ui.quiz.revealed))return;
  openDialog('局面メモ',renderNote(book,currentKey(),true),{footer:button('close-dialog','閉じる',null,'primary')});
  currentDialog.kind='mobile-note';
}
function mobileMovesDialog() {
  const book=currentBook();if(!book||ui.quiz)return;
  openDialog('候補手の編集',renderMoves(book,currentKey()),{footer:button('close-dialog','閉じる',null,'primary')});
  currentDialog.kind='mobile-moves';
}
function mobileMenuDialog() {
  const book=currentBook(),q=ui.quiz,disabled=!book||q?'disabled':'';
  openDialog('メニュー',`<div class="mobile-menu-status"><span class="save-status" data-status="${saveStatus}"></span></div><div class="mobile-action-grid">${button('import','読み込み','upload','secondary',q?'disabled':'')}${button('export','書き出し','download','secondary',!book?'disabled':'')}${button(q?'quiz-end':'quiz-settings',q?'復習を終了':'次の一手','quiz','secondary',!book?'disabled':'')}${button('export-diagram','分岐図を出力','file','secondary',disabled)}${button('book-from-position','この局面から定跡を作成','book','secondary',disabled)}${button('first','初期局面','first','secondary',disabled)}${button('mobile-moves','候補手の編集','branch','secondary',disabled)}${button('undo','元に戻す','undo','secondary',q||!ui.undo.length?'disabled':'')}${button('book-settings','定跡帳の設定','book','secondary',disabled)}${button('backup','バックアップ','save','secondary')}${button('mobile-pwa','アプリ・オフライン','info','secondary')}${button('help','使い方','info','secondary')}${q?button('quiz-edit','この局面を編集','edit','secondary'):button('new-book','定跡帳を作成','plus','secondary')}</div>`,{footer:button('close-dialog','閉じる',null,'secondary')});
  currentDialog.kind='mobile-menu';updateSaveStatus();
}
function renderQuiz(book,key) {
  const q=ui.quiz;
  return `<section class="panel quiz-card ${q.revealed?'answer-visible':''}"><div class="panel-heading"><div class="panel-title">${icon('quiz')}<h2>次の一手</h2></div><span class="count-badge">${q.number}問目</span></div><div class="panel-body"><div class="quiz-progress">${q.onlyMarked?icon('check')+'チェックした局面から':'登録した局面から'}<span>${q.pool.length}局面</span></div><h3 class="quiz-question">この局面、どう指しますか？</h3>${q.feedback?`<div class="quiz-feedback ${q.feedback.correct?'correct':'incorrect'}">${icon(q.feedback.correct?'check':'info')}${esc(q.feedback.text)}</div>`:''}<div class="quiz-actions">${button('quiz-reveal',q.revealed?(q.feedback?.correct?'正解':'答え'):'答えを見る','search','secondary',q.revealed?'disabled':'')}${button('quiz-next','次の問題','quiz','primary')}</div><button class="text-button" data-action="quiz-edit">この局面を編集する</button></div></section>${q.revealed?renderMoves(book,key,true):''}`;
}
function renderNote(book,key,inDialog=false) {
  const n=book.nodes[key],q=ui.quiz;
  if(q&&!q.revealed)return '';
  return `<section class="note-card ${inDialog?'mobile-note-dialog':''}"><div class="note-heading"><div class="panel-title">${icon('edit')}<h2>局面メモ</h2></div><label class="score-field" title="正の値は先手有利、負の値は後手有利"><span>評価値</span><input id="${inDialog?'mobile-':''}position-score" data-node-field="score" type="number" step="50" placeholder="未設定" value="${n.score===null?'':esc(n.score)}" aria-label="局面の評価値（正は先手有利）" ${q?'readonly':''}></label></div><textarea class="note-input" id="${inDialog?'mobile-':''}position-comment" data-node-field="comment" placeholder="狙い、注意点、覚えておきたい変化など…" aria-label="局面コメント" ${q?'readonly':''}>${esc(n.comment)}</textarea></section>`;
}
function renderWorkspaceFooter() {
  return `<footer class="workspace-footer"><button class="text-button" data-pwa-action="settings">アプリ・オフライン</button><button class="text-button" data-action="help">使い方と保存について</button></footer>`;
}
function historyMoveLabel(book,row) {
  if(!row.edge)return '開始局面';
  const previous=row.previousUSI?Engine.parseUSI(row.previousUSI):null;
  return Engine.formatMove(Engine.createPosition(book.nodes[row.from].sfen),Engine.parseUSI(row.edge.usi),previous?.to??null);
}
function renderMoveHistory(book) {
  const history=buildMoveHistory(book,ui.path);ui.history={bookId:book.id,report:history};
  return `<section class="panel history-panel" aria-labelledby="move-history-heading" data-book-id="${esc(book.id)}"><div class="panel-heading"><div class="panel-title">${icon('file')}<h2 id="move-history-heading">手順</h2></div><button type="button" class="text-button history-current" data-action="history-current">現在の局面</button></div><div class="move-history-list" role="region" aria-label="開始局面からの手順" tabindex="0">${history.rows.map(row=>`<div class="history-row ${row.isCurrent?'is-current':''} ${row.isFuture?'is-future':''} ${row.loopTo!==null?'is-loop':''}" data-history-index="${row.index}"><button type="button" class="history-move" data-action="history-go" data-index="${row.index}" ${row.isCurrent?'aria-current="step"':''} aria-label="${row.index===0?'開始局面':`${row.index}手目 ${esc(historyMoveLabel(book,row))}`}${row.isCurrent?'、現在の局面':''}"><span class="history-number">${row.index}</span><span class="history-move-label">${esc(historyMoveLabel(book,row))}</span>${row.loopTo!==null?`<span class="history-loop" title="${row.loopTo}手目と同じ局面">↩</span>`:''}</button>${row.isBranch?`<button type="button" class="history-branch" data-action="history-branch" data-index="${row.index}" aria-label="${row.index}手目の分岐を選ぶ" title="分岐を選ぶ">※</button>`:''}</div>`).join('')}</div></section>`;
}
function focusHistoryCurrent() {
  const list=$('.move-history-list'),row=$('.history-row.is-current');if(!list||!row)return;
  const top=row.getBoundingClientRect().top-list.getBoundingClientRect().top-list.clientTop+list.scrollTop,bottom=top+row.offsetHeight;
  if(top<list.scrollTop)list.scrollTop=top;
  else if(bottom>list.scrollTop+list.clientHeight)list.scrollTop=bottom-list.clientHeight;
}
function historyBranchDialog(index) {
  const book=currentBook(),history=ui.history?.report,row=history?.rows[index];
  if(!book||ui.quiz||ui.history.bookId!==book.id||!row?.isBranch)return;
  const options=row.branchOptions.map(edge=>({edge,label:historyMoveLabel(book,{...row,edge})}));
  openDialog(`${index}手目の分岐`, `<div class="history-branch-choices">${options.map(({edge,label})=>`<button type="button" class="history-branch-choice ${edge.usi===row.edge.usi?'chosen':''}" data-action="history-branch-select" data-usi="${esc(edge.usi)}" aria-pressed="${edge.usi===row.edge.usi}"><span>${esc(label)}</span>${edge.usi===row.edge.usi?icon('check'):''}</button>`).join('')}</div>`,{footer:button('close-dialog','閉じる',null,'secondary')});
  Object.assign(currentDialog,{kind:'history-branch',bookId:book.id,history,index});
}
function renderWorkspace() {
  const book=currentBook();
  if(!book)return `<main class="workspace"><div class="library-empty">${icon('book')}<h1>定跡帳がありません</h1><div>${button('new-book','定跡帳を作成','plus','primary')}${button('import','ファイルを読み込む','upload')}</div></div>${renderWorkspaceFooter()}</main>`;
  const key=currentKey(),q=ui.quiz,folds=folderPath(book.folderId);
  return `<main class="workspace has-book ${q?'is-quiz':''}"><div class="workspace-head"><nav class="breadcrumbs" aria-label="現在のフォルダ"><span>ライブラリ</span>${folds.map(f=>`${icon('chevronRight')}<button data-action="reveal-folder" data-id="${esc(f.id)}">${esc(f.name)}</button>`).join('')}</nav><div class="title-line"><h1>${esc(book.title)}</h1><div class="book-actions">${button('export-diagram','分岐図を出力','file','ghost small',q?'disabled':'')}${iconButton('book-settings','定跡帳の設定','more',q?'disabled':'')}</div></div><div class="book-meta"><span>${localeCount(Object.keys(book.nodes).length)} 局面</span><i>·</i><span>${localeCount(edgeCount(book))} 手</span><i>·</i><span>${icon('check')} ${markedCount(book)} 局面をチェック</span>${ui.undo.length&&!q?`<button class="undo-button" data-action="undo">${icon('undo')}元に戻す</button>`:''}</div></div>${!storageReady?'<div class="error-box">保存データを開けなかったため自動保存を停止しています。JSONバックアップを読み込み直してください。</div>':''}${q?`<div class="quiz-banner"><div>${icon('quiz')}<strong>復習モード</strong></div>${button('quiz-end','復習を終了','close','ghost small')}</div>`:''}<div class="work-grid"><div class="board-column">${renderBoard(book,key)}${renderNote(book,key)}</div><div class="right-column">${q?renderQuiz(book,key):renderIncoming(book,key)+renderMoves(book,key)}</div>${renderMobileFlows(book,key)}</div>${q?'':renderMoveHistory(book)}${renderWorkspaceFooter()}</main>`;
}
function render() {
  if(!library)return;
  const previousFlowContext=ui.flow.context,incomingScroll=$('.mobile-flow-row[data-kind="incoming"] .mobile-flow-options')?.scrollLeft||0;
  const historyBook=$('.history-panel')?.dataset.bookId,historyScroll=$('.move-history-list')?.scrollTop||0;
  const historyIndex=ui.history?.report.currentIndex,historyKey=ui.history?.report.keys[historyIndex];
  const sidebarScroll=$('.sidebar')?.scrollTop||0,pageScroll=window.scrollY;
  const focused=document.activeElement?.closest('.move-history-list [data-action]');
  const historyFocus=focused?{action:focused.dataset.action,index:focused.dataset.index}:null;
  $('#app').innerHTML=`<header class="app-header"><div class="brand">${iconButton('mobile-menu','ライブラリを開く','menu')}<img class="brand-mark" src="./icons/icon-192.png" width="36" height="36" alt=""><div><div class="brand-name">将棋研究帳<span>SHOGI STUDY NOTE</span></div></div></div><div class="header-actions"><span class="save-status" data-status="${saveStatus}" aria-live="polite"></span><button class="button secondary" data-action="import" aria-label="読み込み" ${ui.quiz?'disabled':''}>${icon('upload')}<span class="desktop-label">読み込み</span></button><button class="button secondary" data-action="export" aria-label="書き出し" ${!currentBook()?'disabled':''}>${icon('download')}<span class="desktop-label">書き出し</span></button><button class="button primary" data-action="quiz-settings" aria-label="次の一手" ${!currentBook()?'disabled':''}>${icon('quiz')}<span>次の一手</span></button></div></header>${renderMobileToolbar()}<div class="app-shell">${renderSidebar()}${renderWorkspace()}</div>${ui.mobileNav?'<div class="sidebar-scrim" data-action="mobile-close"></div>':''}`;
  // Mobile button is deliberately a single compact control.
  const menu=$('[data-action="mobile-menu"]');menu?.classList.add('mobile-menu-button');
  renderTree();updateSaveStatus();syncMobileNavigation();
  if(previousFlowContext===ui.flow.context){const incoming=$('.mobile-flow-row[data-kind="incoming"] .mobile-flow-options');if(incoming)incoming.scrollLeft=incomingScroll;}
  const sidebar=$('.sidebar');if(sidebar)sidebar.scrollTop=sidebarScroll;
  const historyList=$('.move-history-list');
  if(historyList){
    const sameBook=historyBook===ui.bookId;historyList.scrollTop=sameBook?historyScroll:0;
    if(!sameBook||historyIndex!==ui.history.report.currentIndex||historyKey!==currentKey())focusHistoryCurrent();
    if(sameBook&&historyFocus){const button=$(`.move-history-list [data-action="${historyFocus.action}"][data-index="${historyFocus.index}"]`);button?.focus({preventScroll:true});}
  } else ui.history=null;
  if(window.scrollY!==pageScroll)window.scrollTo({top:pageScroll,behavior:'instant'});
}
function toast(message,kind='',duration=4000) {
  const el=$('#toast');clearTimeout(toast.timer);el.className=`visible ${kind}`;el.textContent=message;toast.timer=setTimeout(()=>el.classList.remove('visible'),duration);
}
function openDialog(title,body,{submit='保存する',onSubmit=null,wide=false,footer=null}={}) {
  lastFocus=document.activeElement;
  currentDialog={onSubmit};document.body.classList.add('has-modal');
  $('#modal-root').innerHTML=`<div class="modal-backdrop"><form class="modal ${wide?'wide':''}" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div class="modal-header"><h2 id="dialog-title">${esc(title)}</h2>${iconButton('close-dialog','閉じる','close')}</div><div class="modal-body">${body}<div class="dialog-error" role="alert"></div></div><div class="modal-footer">${footer??`${button('close-dialog','キャンセル',null,'secondary')}${onSubmit?`<button type="submit" class="button primary">${esc(submit)}</button>`:''}`}</div></form></div>`;
  requestAnimationFrame(()=>{const focus=$('[autofocus]',$('#modal-root'))||$('input,select,textarea,button',$('#modal-root'));focus?.focus();});
}
function closeDialog() {
  const kind=currentDialog?.kind,action=lastFocus?.dataset?.action;
  $('#modal-root').innerHTML='';document.body.classList.remove('has-modal');currentDialog=null;
  if(kind==='mobile-note')render();
  const focus=lastFocus?.isConnected?lastFocus:(action?$(`.mobile-toolbar [data-action="${action}"]`):null)||$('.mobile-toolbar [data-action="mobile-more"]');
  focus?.focus?.({preventScroll:true});
}
function folderOptions(selected=null,excluded=null) {
  const options=[`<option value="" ${selected===null?'selected':''}>最上位</option>`],pending=Model.directoryItems(library,null).reverse();
  while(pending.length){
    const {kind,item}=pending.pop();if(kind!=='folder'||item.id===excluded)continue;
    options.push(`<option value="${esc(item.id)}" ${item.id===selected?'selected':''}>${esc(folderName(item.id))}</option>`);
    pending.push(...Model.directoryItems(library,item.id).reverse());
  }
  return options.join('');
}
function revealCreatedFolder(id) {
  const sidebar=$('.sidebar'),row=$$('.folder-row').find(element=>element.dataset.id===id);
  if(!sidebar||!row||sidebar.scrollHeight<=sidebar.clientHeight)return;
  const bounds=sidebar.getBoundingClientRect(),position=row.getBoundingClientRect();
  if(position.top<bounds.top)sidebar.scrollTop+=position.top-bounds.top-8;
  else if(position.bottom>bounds.bottom)sidebar.scrollTop+=position.bottom-bounds.bottom+8;
}
function newFolderDialog() {
  openDialog('フォルダを作成',`<label class="form-field"><span>フォルダ名</span><input name="name" required maxlength="160" placeholder="例：四間飛車 / 対抗系" autofocus></label><p class="help-text">「/」で区切ると、複数階層をまとめて作れます。</p><label class="form-field"><span>作成する場所</span><select name="parent">${folderOptions(ui.folderId)}</select></label>`,{submit:'作成する',onSubmit:fd=>{const names=String(fd.get('name')).split('/').map(s=>s.trim()).filter(Boolean);if(!names.length)throw Error('フォルダ名を入力してください。');const copy=structuredClone(library);let parent=fd.get('parent')||null;for(const name of names){let f=copy.folders.find(f=>f.parentId===parent&&f.name===name);if(!f)f=Model.createFolder(copy,name,parent);ui.expanded.add(f.id);parent=f.id;}snapshot();library=copy;ui.folderId=parent;ui.search='';revealFolder(parent);closeDialog();changed('フォルダを作成しました。');revealCreatedFolder(parent);}});
}
function newBookDialog() {
  openDialog('新しい定跡帳',`<label class="form-field"><span>定跡帳の名前</span><input name="title" required maxlength="160" placeholder="例：四間飛車 対急戦" autofocus></label><label class="form-field"><span>保存する場所</span><select name="folder">${folderOptions(ui.folderId)}</select></label><p class="help-text">平手の初期局面から始めます。盤上で指した手が自動で登録されます。</p>`,{submit:'作成する',onSubmit:fd=>{snapshot();const book=Model.createBook(library,String(fd.get('title')).trim(),fd.get('folder')||null);closeDialog();selectBook(book.id);changed('定跡帳を作成しました。');}});
}
function newBookFromPositionDialog() {
  const source=currentBook(),key=currentKey();if(!source||ui.quiz)return;
  const hasContinuations=!!source.edges[key]?.length;
  openDialog('この局面から定跡を作成',`<label class="form-field"><span>定跡帳の名前</span><input name="title" required maxlength="200" value="${esc((source.title+' — '+(ui.path.length-1)+'手目から').slice(0,200))}" autofocus></label><label class="form-field"><span>保存する場所</span><select name="folder">${folderOptions(source.folderId)}</select></label>${hasContinuations?'<label class="checkbox-field"><input name="continuations" type="checkbox">この局面以降の手順・分岐もコピー</label>':''}`,{submit:'作成する',onSubmit:fd=>{
    const copy=structuredClone(library);
    const book=Model.createBookFromPosition(copy,source.id,key,validateTitle(fd.get('title')),fd.get('folder')||null,{includeContinuations:fd.has('continuations')});
    snapshot();library=copy;closeDialog();selectBook(book.id);changed('この局面から定跡帳を作成しました。');
  }});
}
function itemOrderDialog(kind,id) {
  if(ui.quiz)return;
  const item=(kind==='folder'?library.folders:library.books).find(item=>item.id===id);if(!item)return;
  const parentId=kind==='folder'?item.parentId:item.folderId,siblings=Model.directoryItems(library,parentId),index=siblings.findIndex(entry=>entry.kind===kind&&entry.item.id===id);
  openDialog('並べ替え',`<div class="history-branch-choices">${button('item-order-up','ひとつ上へ','chevronUp','secondary',index<=0?'disabled':'')}${button('item-order-down','ひとつ下へ','chevronDown','secondary',index>=siblings.length-1?'disabled':'')}</div>`,{footer:button('close-dialog','閉じる',null,'secondary')});
  Object.assign(currentDialog,{kind:'item-order',itemKind:kind,itemId:id});
}
function folderSettings(id) {
  const folder=library.folders.find(f=>f.id===id);if(!folder)return;
  openDialog('フォルダの設定',`<label class="form-field"><span>名前</span><input name="name" required value="${esc(folder.name)}" autofocus></label><label class="form-field"><span>移動先</span><select name="parent">${folderOptions(folder.parentId,id)}</select></label><div class="danger-zone">${button('folder-delete','空のフォルダを削除','trash','danger small',`data-id="${esc(id)}"`)}<p class="help-text">中に定跡帳やフォルダがある場合は削除できません。</p></div>`,{onSubmit:fd=>{const copy=structuredClone(library);Model.renameFolder(copy,id,String(fd.get('name')).trim());Model.moveFolder(copy,id,fd.get('parent')||null);snapshot();library=copy;revealFolder(id);closeDialog();changed('フォルダを更新しました。');}});
}
function bookSettings() {
  const book=currentBook();if(!book)return;
  openDialog('定跡帳の設定',`<label class="form-field"><span>名前</span><input name="title" required maxlength="200" value="${esc(book.title)}" autofocus></label><label class="form-field"><span>保存する場所</span><select name="folder">${folderOptions(book.folderId)}</select></label><div class="dialog-list">${button('book-from-position','この局面から定跡を作成','branch','secondary small')}${button('book-copy','この定跡帳を複製','book','secondary small')}${button('book-delete','この定跡帳を削除','trash','danger small')}</div>`,{onSubmit:fd=>{const title=validateTitle(fd.get('title'));snapshot();book.title=title;Model.moveBook(library,book.id,fd.get('folder')||null);ui.folderId=book.folderId;revealFolder(book.folderId);closeDialog();changed('定跡帳を更新しました。');}});
}
function confirmDialog(title,text,onConfirm,submit='削除する') {openDialog(title,`<p>${esc(text)}</p>`,{submit,onSubmit:()=>{onConfirm();closeDialog();}});}
function boardClick(index) {
  if(!currentBook()||ui.quiz?.revealed)return;
  const pos=currentPosition(),piece=pos.board[index],moves=Engine.legalMoves(pos);
  if(ui.selected) {
    const options=moves.filter(m=>m.to===index&&(ui.selected.drop?m.drop===ui.selected.drop:m.from===ui.selected.from));
    if(options.length>1) {
      openDialog('成りますか？',`<p>成る手と、成らない手を選べます。</p><div class="promotion-choices">${options.map(m=>button('promotion',m.promote?'成る':'成らない',null,m.promote?'primary':'secondary',`data-usi="${Engine.moveUSI(m)}"`)).join('')}</div>`,{footer:button('close-dialog','キャンセル',null,'secondary')});return;
    }
    if(options.length){playMove(options[0]);return;}
  }
  if(piece?.side===pos.turn)ui.selected=ui.selected?.from===index?null:{from:index};else ui.selected=null;
  render();
}
function playMove(move) {
  const book=currentBook(),key=currentKey(),usi=Engine.moveUSI(move);
  if(ui.quiz) {
    const correct=(book.edges[key]||[]).some(e=>e.usi===usi);
    ui.quiz.feedback={correct,text:correct?'正解です。登録した候補手と一致しました。':'その手は未登録です。ほかの候補も考えてみましょう。'};
    if(correct)ui.quiz.revealed=true;ui.selected=null;render();return;
  }
  snapshot();const result=Model.addMove(book,key,move);ui.path.push(result.to);ui.selected=null;ui.editToken=null;changed(!result.createdNode&&result.createdEdge?'登録済みの局面に合流しました。':null);
}
function importDialog(draft='') {
  ui.pendingImport=null;
  openDialog('棋譜・定跡帳を読み込む',`<div class="record-paste">${button('import-clipboard','クリップボードから貼り付け','clipboard','secondary')}<label class="form-field"><span>棋譜テキスト</span><textarea id="import-text" name="record" rows="6" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="KIF・KI2・CSA・JSONを貼り付け">${esc(draft)}</textarea></label><p id="import-status" class="help-text" role="status"></p></div><label class="dropzone import-file-zone" id="file-dropzone"><strong>${icon('upload')}ファイルから読み込む</strong><span>.kif / .kifu / .ki2 / .ki2u / .csa / .json / .txt</span><input type="file" id="import-file" accept=".kif,.kifu,.ki2,.ki2u,.csa,.json,.txt,application/json,text/plain" aria-label="読み込む棋譜ファイル"></label>`,{submit:'内容を確認',onSubmit:prepareTextImport});
  const dialog=currentDialog;dialog.kind='import';dialog.gate=createImportGate(()=>currentDialog===dialog);
}
function clearImportMessage() {
  const error=$('.dialog-error'),status=$('#import-status');if(error)error.textContent='';if(status)status.textContent='';
}
async function pasteImportClipboard(el) {
  const dialog=currentDialog;if(dialog?.kind!=='import')return;
  const isCurrent=dialog.gate.begin();clearImportMessage();el.disabled=true;el.setAttribute('aria-busy','true');
  try {
    const text=await readClipboardText(navigator.clipboard);
    if(!isCurrent())return;
    if(text.length>20*1024*1024)throw Error('棋譜テキストは20 MB以下にしてください。');
    $('#import-text').value=text;$('#import-status').textContent='貼り付けました。';
  } catch(error) {
    if(isCurrent()){$('.dialog-error').textContent=error.message;$('#import-text')?.focus({preventScroll:true});}
  } finally {if(el.isConnected){el.disabled=false;el.removeAttribute('aria-busy');}}
}
function parseImportJSON(text) {
  const raw=JSON.parse(text.replace(/^\uFEFF/,''));
  if(raw?.format==='joseki-notebook'&&raw.folders&&raw.books)return {value:Model.validateLibrary(raw),type:'library'};
  return {value:Model.importBookJSON(raw),type:'book'};
}
function prepareTextImport(fd) {
  const dialog=currentDialog;if(dialog?.kind!=='import')return;
  dialog.gate.cancel();clearImportMessage();
  const text=String(fd.get('record')||'');if(text.length>20*1024*1024)throw Error('棋譜テキストは20 MB以下にしてください。');
  if(/^[{\[]/.test(text.trim()))showImportPreview({...parseImportJSON(text),name:'貼り付けたJSON',draft:text});
  else {const parsed=parseRecordText(text);showImportPreview({value:parsed.book,warnings:parsed.warnings,name:`貼り付けた棋譜（${parsed.format}）`,draft:text});}
}
async function prepareImport(file) {
  const dialog=currentDialog;if(!file||dialog?.kind!=='import')return;
  const isCurrent=dialog.gate.begin();clearImportMessage();
  try {
    if(file.size>25*1024*1024)throw Error('25 MBを超えるファイルです。定跡帳を分割して読み込んでください。');
    $('#import-status').textContent='ファイルを確認しています…';
    const name=file.name.replace(/\.[^.]+$/,'');let pending;
    if(/\.json$/i.test(file.name)) {const text=await file.text();if(!isCurrent())return;pending=parseImportJSON(text);}
    else {const bytes=await file.arrayBuffer();if(!isCurrent())return;const parsed=parseRecordText(decodeKif(bytes),{title:name});pending={value:parsed.book,warnings:parsed.warnings};}
    if(isCurrent())showImportPreview({...pending,name:file.name});
  } catch(error) {if(isCurrent()){clearImportMessage();$('.dialog-error').textContent=error.message;$('#import-file').value='';}}
}
function showImportPreview({type='book',value,warnings=[],name,draft}) {
  ui.pendingImport={type,value,warnings,name,draft};
  const stats=type==='library'?`${value.books.length}冊の定跡帳 / ${value.folders.length}フォルダ`:`${Object.keys(value.nodes).length}局面 / ${edgeCount(value)}手`;
  const footer=draft===undefined?null:`${button('import-back','戻る',null,'secondary')}<button type="submit" class="button primary">読み込む</button>`;
  openDialog('読み込み内容を確認',`<div class="file-summary">${icon('file')}<div><strong>${esc(name)}</strong><p>${stats}</p></div></div>${warnings.length?`<div class="warning-box"><strong>読み込み時の補足</strong><ul>${warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></div>`:''}${type==='library'?`<label class="form-field"><span>読み込み方法</span><select name="mode"><option value="append">フォルダごと現在のライブラリに追加</option><option value="replace">ライブラリ全体をバックアップから復元</option></select></label><p class="help-text">追加は既存の定跡を保持します。復元は現在のライブラリを置き換えます。</p>`:`<label class="form-field"><span>定跡帳の名前</span><input name="title" required maxlength="200" value="${esc(value.title||'読み込んだ棋譜')}"></label><label class="form-field"><span>読み込み方法</span><select name="mode"><option value="new">新しい定跡帳として追加</option>${currentBook()&&currentBook().root===value.root?'<option value="merge">現在の定跡帳に統合</option>':''}</select></label><label class="form-field"><span>新しく追加する場所</span><select name="folder">${folderOptions(ui.folderId)}</select></label><p class="help-text">統合では、既存のコメント・評価値を優先して、新しい局面と指し手を追加します。</p>`}`,{submit:'読み込む',onSubmit:fd=>applyImport(fd),footer});
  currentDialog.kind='import-confirm';
}
function appendLibrary(source) {
  const rootFolder=Model.createFolder(library,uniqueFolderName('読み込んだ定跡'),null);const mapping=new Map([[null,rootFolder.id]]),remaining=[...source.folders];
  while(remaining.length){const i=remaining.findIndex(f=>mapping.has(f.parentId));if(i<0)throw Error('フォルダ構造が不正です。');const f=remaining.splice(i,1)[0];const added=Model.createFolder(library,f.name,mapping.get(f.parentId));added.order=f.order;mapping.set(f.id,added.id);}
  for(const folder of source.folders)library.folders.find(item=>item.id===mapping.get(folder.id)).order=folder.order;
  let first=null;for(const sourceBook of source.books){const b=Model.importBookJSON(Model.exportBook(sourceBook));b.id=Model.id();b.folderId=mapping.get(sourceBook.folderId)||rootFolder.id;b.order=sourceBook.order;library.books.push(b);first??=b;}return first;
}
function uniqueFolderName(base){let name=base,n=2;while(library.folders.some(f=>f.parentId===null&&f.name===name))name=`${base} ${n++}`;return name;}
function applyImport(fd) {
  const pending=ui.pendingImport;if(!pending)return;const mode=fd.get('mode');
  if(pending.type==='library'&&mode==='replace'&&!window.confirm('現在のライブラリを、このバックアップの内容で置き換えます。続けますか？'))return;
  const importedTitle=pending.type==='book'&&mode!=='merge'?validateTitle(fd.get('title')||pending.value.title):null;
  snapshot();let selected;
  if(pending.type==='library') {
    if(mode==='replace'){library=structuredClone(pending.value);selected=library.books.find(b=>b.id===library.activeBookId)||library.books[0];}
    else selected=appendLibrary(pending.value);
  } else if(mode==='merge') {selected=currentBook();const result=Model.mergeBooks(selected,pending.value);toast(`${result.addedNodes}局面・${result.addedEdges}手を追加しました。`);}
  else {selected=structuredClone(pending.value);selected.id=Model.id();selected.title=importedTitle;selected.folderId=fd.get('folder')||null;delete selected.order;library.books.push(selected);Model.moveLibraryItem(library,{kind:'book',id:selected.id},{parentId:selected.folderId,before:null});}
  storageReady=true;ui.pendingImport=null;closeDialog();if(selected)selectBook(selected.id);else if(mode==='replace'||!library.books.length){ui.bookId=null;ui.path=[];}changed('読み込みが完了しました。');
}
function exportDialog(kind='book') {
  const book=currentBook();if(!book&&kind!=='library')return;
  const initial=kind==='diagram'?'pdf':kind==='library'?'library':'json';
  openDialog('書き出し',`<div class="file-summary">${icon('download')}<div><strong>${esc(kind==='library'?'ライブラリ全体':book?.title||'ライブラリ全体')}</strong><p>用途に合わせて形式を選べます。</p></div></div><label class="form-field"><span>ファイル形式</span><select name="format" id="export-format"><option value="pdf" ${initial==='pdf'?'selected':''}>PDF — 進行・分岐の一覧図</option><option value="text">テキスト — 進行・分岐の一覧図</option><option value="kif">KIF — 棋譜と変化手順</option><option value="json" ${initial==='json'?'selected':''}>JSON — この定跡帳を完全保存</option><option value="library" ${initial==='library'?'selected':''}>JSON — ライブラリ全体のバックアップ</option></select></label><div id="export-specific"></div>`,{submit:'ファイルを保存',onSubmit:fd=>performExport(fd),wide:false});
  renderExportOptions();
}
function renderExportOptions() {
  const format=$('#export-format')?.value;const el=$('#export-specific');if(!el)return;
  if(format==='pdf'||format==='text')el.innerHTML=`<label class="form-field"><span>出力する範囲</span><select name="scope"><option value="all">定跡帳全体の進行・分岐</option><option value="current">現在の局面以降の進行・分岐</option></select></label><div class="checkbox-group"><label class="checkbox-field"><input name="comments" type="checkbox" checked>局面コメントを含める</label><label class="checkbox-field"><input name="scores" type="checkbox" checked>評価値を含める</label></div><div class="info-box">分岐点だけに番号を付け、合流先は短い見出しで参照します。${format==='pdf'?'<br>PDFは日本語を画像として埋め込みます。文字の検索・編集にはテキスト版をご利用ください。':''}</div>`;
  else if(format==='kif')el.innerHTML=`<label class="form-field"><span>出力する手順</span><select name="mode"><option value="all">すべての登録手順・変化</option><option value="line">初期局面から現在までの手順</option></select></label><label class="form-field"><span>文字コード</span><select name="encoding"><option value="shift_jis">KIF (.kif) — Shift_JIS</option><option value="utf-8">KIFU (.kifu) — UTF-8</option></select></label><p class="help-text">コメント・評価値を含みます。フォルダや出題チェックの完全保存にはJSONをご利用ください。</p>`;
  else el.innerHTML=`<div class="info-box">${format==='library'?'すべてのフォルダ・定跡帳・局面・指し手・コメント・評価値・出題チェックを保存します。':'この定跡帳の局面・指し手・コメント・評価値・出題チェックを保存します。フォルダ構造も含める場合はライブラリ全体を選んでください。'}</div>`;
}
function validateTitle(value) {const title=String(value??'').trim();if(!title)throw Error('名前を入力してください。');if(title.length>200)throw Error('名前は200文字以内で入力してください。');if(/[\u0000-\u001f\u007f]/.test(title))throw Error('名前に制御文字は使用できません。');return title;}
function safeFilename(name) {return String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,100)||'定跡帳';}
function download(data,name,mime) {
  const blob=data instanceof Blob?data:new Blob([data],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function performExport(fd) {
  const format=fd.get('format'),book=currentBook();let data,mime,filename,warnings=[];
  if(format==='library'){data=JSON.stringify(library,null,2);mime='application/json';filename=`ライブラリ全体_${new Date().toLocaleDateString('sv-SE')}.json`;}
  else if(format==='json'){data=JSON.stringify(Model.exportBook(book),null,2);mime='application/json';filename=`${safeFilename(book.title)}.json`;}
  else if(format==='kif'){
    const result=exportKIF(book,{path:[...ui.path],mode:fd.get('mode'),title:book.title,maxLines:50000});warnings=result.warnings||[];
    const encoding=fd.get('encoding');data=encodeKif(result.text,encoding);mime='application/octet-stream';filename=`${safeFilename(book.title)}.${encoding==='utf-8'?'kifu':'kif'}`;
  }else {
    const {exportGraphText,exportGraphPDF}=await import('./graph-export.js');
    const scope=fd.get('scope');const options={root:scope==='current'?currentKey():book.root,includeComments:fd.has('comments'),includeScores:fd.has('scores'),onProgress:p=>{const el=$('.modal-footer button[type="submit"]');if(el)el.textContent=typeof p==='number'?`作成中… ${Math.round(p*100)}%`:(p?.total?`作成中… ${p.current} / ${p.total}`:'作成中…');}};
    if(format==='text'){const result=exportGraphText(book,options);data=result.text;mime='text/plain;charset=utf-8';filename=`${safeFilename(book.title)}_${scope==='current'?'この局面以降':'全分岐'}.txt`;}
    else {toast('分岐図のPDFを作成しています…');await new Promise(r=>requestAnimationFrame(r));const result=await exportGraphPDF(book,options);data=result.bytes;warnings=(result.warnings||[]).filter(w=>!w.includes('文字検索・コピーにはテキスト出力'));mime='application/pdf';filename=`${safeFilename(book.title)}_${scope==='current'?'この局面以降':'全分岐'}.pdf`;}
  }
  if(warnings.length){ui.pendingExport={data,mime,filename};openDialog('書き出しの補足',`<div class="warning-box"><ul>${warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul></div><p>${esc(filename)}</p>`,{submit:'確認して保存',onSubmit:()=>{const p=ui.pendingExport;download(p.data,p.filename,p.mime);ui.pendingExport=null;closeDialog();toast('ファイルを書き出しました。');}});}
  else{download(data,filename,mime);closeDialog();toast('ファイルを書き出しました。');}
}
function quizBookIds(scope) {
  if(scope==='all')return library.books.map(b=>b.id);
  if(scope==='folder'){const folders=new Set([ui.folderId??null]);let changed=true;while(changed){changed=false;for(const f of library.folders)if(folders.has(f.parentId)&&!folders.has(f.id)){folders.add(f.id);changed=true;}}return library.books.filter(b=>folders.has(b.folderId)).map(b=>b.id);}
  return currentBook()?[currentBook().id]:[];
}
function quizSettings(allMarked=false) {
  openDialog('次の一手を出題',`<div class="quiz-settings"><p class="help-text">局面にチェックを付けておくと、覚えたいところだけを繰り返し復習できます。</p><label class="form-field"><span>出題する範囲</span><select name="scope"><option value="book" ${!allMarked?'selected':''}>現在の定跡帳</option><option value="folder">選択したフォルダ以下</option><option value="all" ${allMarked?'selected':''}>すべての定跡帳</option></select></label><div class="radio-cards"><label class="radio-card"><input type="radio" name="source" value="marked" checked><span><strong>チェックした局面のみ</strong><small>自分で選んだ局面に集中</small></span>${icon('check')}</label><label class="radio-card"><input type="radio" name="source" value="all"><span><strong>すべての登録局面</strong><small>次の指し手がある局面から</small></span>${icon('branch')}</label></div><div class="form-grid"><label class="form-field"><span>手番</span><select name="side"><option value="all">先手・後手どちらも</option><option value="b">先手番</option><option value="w">後手番</option></select></label><label class="form-field"><span>何手目以降</span><input name="minimum" type="number" min="0" step="1" value="0"></label></div><p class="help-text">同じ局面は1つの出題候補として扱います。手数は最短経路で数えます。</p><div class="quiz-count-preview" id="quiz-count-preview"></div></div>`,{submit:'復習をはじめる',onSubmit:fd=>startQuiz(fd)});updateQuizCount();
}
function quizConfig(fd) {return {bookIds:quizBookIds(fd.get('scope')),onlyMarked:fd.get('source')==='marked',side:fd.get('side'),minimumPly:Math.max(0,Math.floor(Number(fd.get('minimum'))||0))};}
function updateQuizCount(){const target=$('#quiz-count-preview');if(!target)return;const form=target.closest('form');const candidates=Model.getCandidates(library,quizConfig(new FormData(form)));target.textContent=`出題できる局面：${candidates.length} 局面`;}
function shuffle(items){const arr=[...items];for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]];}return arr;}
function startQuiz(fd) {
  const config=quizConfig(fd),pool=Model.getCandidates(library,config);
  if(!pool.length)throw Error(config.onlyMarked?'チェック済みで、次の指し手が登録された局面がありません。局面をチェックするか、出題条件を変更してください。':'条件に合う局面がありません。次の指し手を登録するか、条件を変更してください。');
  const before=ui.quiz?.before||{bookId:ui.bookId,path:[...ui.path]};
  ui.quiz={pool,bag:shuffle(pool),before,onlyMarked:config.onlyMarked,number:0,revealed:false,feedback:null,last:null};closeDialog();nextQuestion();
}
function nextQuestion(){const q=ui.quiz;if(!q)return;if(!q.bag.length){q.bag=shuffle(q.pool);if(q.bag.length>1&&`${q.bag.at(-1).bookId}:${q.bag.at(-1).key}`===q.last)[q.bag[0],q.bag[q.bag.length-1]]=[q.bag[q.bag.length-1],q.bag[0]];}const entry=q.bag.pop();q.last=`${entry.bookId}:${entry.key}`;q.number++;q.revealed=false;q.feedback=null;ui.bookId=entry.bookId;ui.path=[...entry.path];ui.folderId=currentBook().folderId;ui.selected=null;revealFolder(ui.folderId);render();}
function endQuiz(restore=true){const before=ui.quiz?.before;ui.quiz=null;ui.selected=null;if(restore&&before)selectBook(before.bookId,before.path);else{storeView();render();}}
function helpDialog(){openDialog('将棋研究帳の使い方',`<div class="help-sections"><h3>手順を登録する</h3><p>盤上の駒を選び、移動先を押します。「戻る」で戻って別の手を指すと、候補手が増えます。同じ局面は自動で合流し、コメントと続きが共有されます。</p><h3>手順一覧をたどる</h3><p>盤面の下へスクロールすると手順一覧が現れます。手を押すとその局面へ移動し、「※」から別の候補を選ぶと主手順を切り替えられます。</p><h3>途中局面から定跡を作る</h3><p>メニューの「この局面から定跡を作成」で、表示中の局面を開始局面にした新しい定跡帳を作れます。続きの手順・分岐もコピーするかを選べます。</p><h3>合流前の経路を選ぶ</h3><p>「この局面への経路」に、直接つながる直前の手が並びます。経路を押すと、その手を指す前の局面へ戻れます。</p><h3>覚えたい局面だけ復習する</h3><p>盤上の「出題にチェック」をオンにし、「次の一手」でチェックした局面のみを選びます。次の指し手が未登録の局面は出題されません。</p><h3>フォルダで整理する</h3><p>作成する場所を「最上位」にすると、「自分の定跡」と同じ階層にフォルダを作れます。フォルダ名を / で区切って、階層をまとめて作れます。定跡帳とフォルダは、右端のつまみをドラッグして並べ替えられます。行の上下で前後に挿入し、フォルダ中央で中へ移動します。つまみを押して上下へ動かすこともできます。</p><h3>PDF・棋譜・バックアップ</h3><p>「分岐図を出力」から、全体または表示中の局面以降をPDF・テキストにできます。分岐点に番号を付け、合流と循環は対応する見出しへつなぎます。KIFは棋譜交換用、JSONは出題チェックやフォルダも残す完全バックアップ用です。</p><h3>保存について</h3><p>データはこのブラウザのIndexedDBに自動保存されます。他の端末や別ブラウザとは同期されません。ブラウザのデータを消す前に、ライブラリ全体のJSONを保存してください。評価値は手動入力で、自動解析エンジンは搭載していません。</p><h3>キーボード</h3><p>←：戻る　→：先頭の候補へ　Home：初期局面<br>F：盤面反転　M：出題チェック　Ctrl / ⌘ + Z：操作を元に戻す</p><p class="help-text">千日手・連続王手の終局判定は行いません。PDFは画像方式のため、文字検索にはテキスト版をご利用ください。</p></div>`,{wide:true,footer:button('close-dialog','閉じる',null,'primary')});}

async function handleAction(action,el) {
  const book=currentBook(),key=currentKey(),index=Number(el?.dataset?.index),edge=book?.edges[key]?.[index];
  if(ui.busy&&action!=='close-dialog')return;
  const moveEditor=currentDialog?.kind==='mobile-moves';
  if(action!=='close-dialog'&&(currentDialog?.kind==='mobile-menu'||moveEditor))closeDialog();
  switch(action) {
    case 'mobile-menu':ui.mobileNav=!ui.mobileNav;render();break;
    case 'mobile-close':ui.mobileNav=false;render();break;
    case 'mobile-note':mobileNoteDialog();break;
    case 'mobile-more':mobileMenuDialog();break;
    case 'mobile-moves':mobileMovesDialog();break;
    case 'mobile-pwa':$('.workspace-footer [data-pwa-action="settings"]')?.click();break;
    case 'flow-page':{const pages=Number(el.dataset.pages);if(el.dataset.kind==='outgoing'&&pages>1){ui.flow.pages.outgoing=(ui.flow.pages.outgoing+1)%pages;render();$('.mobile-flow-page[data-kind="outgoing"]')?.focus({preventScroll:true});}break;}
    case 'close-dialog':closeDialog();break;
    case 'root-folder':ui.folderId=null;renderTree();break;
    case 'folder-toggle':{const id=el.dataset.id;ui.folderId=id;if(ui.expanded.has(id))ui.expanded.delete(id);else ui.expanded.add(id);storeView();renderTree();break;}
    case 'reveal-folder':ui.folderId=el.dataset.id;revealFolder(ui.folderId);renderTree();break;
    case 'new-folder':if(!ui.quiz)newFolderDialog();break;
    case 'new-book':if(!ui.quiz)newBookDialog();break;
    case 'book-from-position':if(!ui.quiz)newBookFromPositionDialog();break;
    case 'item-order':itemOrderDialog(el.dataset.kind,el.dataset.id);break;
    case 'item-order-up':case 'item-order-down':{
      const dialog=currentDialog;if(dialog?.kind!=='item-order'||ui.quiz)break;
      const kind=dialog.itemKind,id=dialog.itemId,item=(kind==='folder'?library.folders:library.books).find(item=>item.id===id);if(!item)break;
      const parentId=kind==='folder'?item.parentId:item.folderId,siblings=Model.directoryItems(library,parentId),at=siblings.findIndex(entry=>entry.kind===kind&&entry.item.id===id);
      if(action==='item-order-up'&&at<=0||action==='item-order-down'&&at>=siblings.length-1)break;
      const next=siblings[action==='item-order-up'?at-1:at+2],before=next?{kind:next.kind,id:next.item.id}:null;
      commitTreeMove({kind,id},{parentId,before});closeDialog();itemOrderDialog(kind,id);break;
    }
    case 'folder-settings':if(!ui.quiz)folderSettings(el.dataset.id);break;
    case 'folder-delete':{snapshot();Model.removeFolder(library,el.dataset.id);if(ui.folderId===el.dataset.id)ui.folderId=null;closeDialog();changed('空のフォルダを削除しました。');break;}
    case 'book-settings':if(!ui.quiz)bookSettings();break;
    case 'book-select':if(ui.quiz)endQuiz(false);selectBook(el.dataset.id);break;
    case 'book-copy':{snapshot();const copy=Model.importBookJSON(Model.exportBook(book));copy.id=Model.id();copy.title=validateTitle(book.title.slice(0,195)+' のコピー');copy.folderId=book.folderId;delete copy.order;library.books.push(copy);Model.moveLibraryItem(library,{kind:'book',id:copy.id},{parentId:copy.folderId,before:null});closeDialog();selectBook(copy.id);changed('定跡帳を複製しました。');break;}
    case 'book-delete':confirmDialog('定跡帳を削除',`「${book.title}」の全局面・コメントを削除します。必要な場合は先にJSONを書き出してください。`,()=>{snapshot();library.books=library.books.filter(b=>b.id!==book.id);ui.bookId=library.books[0]?.id??null;ui.path=currentBook()?[currentBook().root]:[];changed('定跡帳を削除しました。');});break;
    case 'hand':{const kind=el.dataset.kind;ui.selected=ui.selected?.drop===kind?null:{drop:kind};render();break;}
    case 'promotion':{const move=Engine.parseUSI(el.dataset.usi);closeDialog();playMove(move);break;}
    case 'mark':if(book&&!ui.quiz){snapshot();Model.setNodeMeta(book,key,{marked:!book.nodes[key].marked});changed(book.nodes[key].marked?'この局面を出題対象にしました。':'出題チェックを外しました。');}break;
    case 'flip':ui.flipped=!ui.flipped;ui.selected=null;storeView();render();break;
    case 'first':if(book&&!ui.quiz)navigate([book.root]);break;
    case 'back':if(!ui.quiz&&ui.path.length>1)navigate(ui.path.slice(0,-1));break;
    case 'next':if(!ui.quiz&&book?.edges[key]?.length)navigate([...ui.path,book.edges[key][0].to]);break;
    case 'history-go':{
      if(!book||ui.quiz||ui.history?.bookId!==book.id)break;
      navigate(historyPathAt(ui.history.report,index));
      $(`.history-move[data-index="${index}"]`)?.focus({preventScroll:true});break;
    }
    case 'history-current':focusHistoryCurrent();$('.history-row.is-current .history-move')?.focus({preventScroll:true});break;
    case 'history-branch':historyBranchDialog(index);break;
    case 'history-branch-select':{
      const dialog=currentDialog;if(!book||ui.quiz||dialog?.kind!=='history-branch'||dialog.bookId!==book.id)break;
      const path=historyBranchPath(book,dialog.history,dialog.index,el.dataset.usi),row=dialog.history.rows[dialog.index];
      const priority=(book.edges[row.from]||[]).findIndex(edge=>edge.usi===el.dataset.usi);
      if(priority<0)break;
      if(priority>0){snapshot();for(let i=0;i<priority;i++)Model.moveEdge(book,row.from,el.dataset.usi,-1);}
      closeDialog();ui.path=path;ui.selected=null;ui.editToken=null;
      if(priority>0)changed();else{storeView();render();}
      $(`.history-move[data-index="${dialog.index}"]`)?.focus({preventScroll:true});break;
    }
    case 'edge':if(edge&&!ui.quiz)navigate([...ui.path,edge.to]);break;
    case 'incoming':{if(ui.quiz)break;const incoming=Model.incomingEdges(book,key)[index];if(incoming){const path=Model.findPath(book,incoming.from,{avoid:key})||Model.findPath(book,incoming.from);if(path)navigate(path);}break;}
    case 'edge-up':case 'edge-down':if(edge&&!ui.quiz){snapshot();Model.moveEdge(book,key,edge.usi,action==='edge-up'?-1:1);changed();if(moveEditor)mobileMovesDialog();}break;
    case 'edge-delete':if(edge&&!ui.quiz)confirmDialog('指し手を削除',`「${moveLabel(book,key,edge.usi,ui.path)}」を削除します。他の経路からたどれる合流先は残ります。この局面からの候補手の削除は、すべての到達経路に反映されます。`,()=>{snapshot();Model.removeEdge(book,key,edge.usi);ui.path=validPath(book,ui.path);changed('指し手を削除しました。');});break;
    case 'undo':{if(!ui.undo.length||ui.quiz)return;const old=ui.undo.pop();library=old.library;ui.bookId=old.bookId;ui.folderId=old.folderId;ui.path=old.path;ui.selected=null;changed('直前の変更を元に戻しました。');break;}
    case 'import':importDialog();break;
    case 'import-clipboard':await pasteImportClipboard(el);break;
    case 'import-back':if(currentDialog?.kind==='import-confirm')importDialog(ui.pendingImport?.draft||'');break;
    case 'export':exportDialog();break;
    case 'export-diagram':exportDialog('diagram');break;
    case 'backup':exportDialog('library');break;
    case 'quiz-settings':quizSettings();break;
    case 'practice-marked':quizSettings(true);break;
    case 'quiz-reveal':if(ui.quiz){ui.quiz.revealed=true;ui.selected=null;render();}break;
    case 'quiz-next':nextQuestion();break;
    case 'quiz-end':endQuiz(true);break;
    case 'quiz-edit':endQuiz(false);break;
    case 'quiz-explore':if(edge){const path=[...ui.path,edge.to];endQuiz(false);navigate(path);}break;
    case 'help':helpDialog();break;
  }
}
document.addEventListener('click',event=>{
  if(event.target.classList.contains('modal-backdrop')){closeDialog();return;}
  const square=event.target.closest('[data-square]');if(square){boardClick(Number(square.dataset.square));return;}
  const el=event.target.closest('[data-action]');if(!el||el.disabled)return;
  event.preventDefault();Promise.resolve(handleAction(el.dataset.action,el)).catch(err=>{const target=$('.dialog-error');if(target)target.textContent=err.message;else toast(err.message,'error');});
});
document.addEventListener('submit',async event=>{
  if(!event.target.matches('.modal'))return;event.preventDefault();if(!currentDialog?.onSubmit)return;
  const handler=currentDialog.onSubmit,form=event.target,submit=$('button[type="submit"]',form);if(submit?.disabled)return;
  if(submit){submit.disabled=true;submit.setAttribute('aria-busy','true');}
  try{await handler(new FormData(form));}catch(err){const target=$('.dialog-error');if(target)target.textContent=err.message;else toast(err.message,'error');}
  finally{if(submit?.isConnected){submit.disabled=false;submit.removeAttribute('aria-busy');if(submit.textContent.startsWith('作成中'))submit.textContent='ファイルを保存';}}
});
document.addEventListener('input',event=>{
  const el=event.target;
  if(el.id==='import-text'&&currentDialog?.kind==='import'){currentDialog.gate.cancel();clearImportMessage();return;}
  if(el.id==='book-search'){ui.search=el.value;renderTree();return;}
  if(el.dataset.nodeField==='comment'||el.dataset.nodeField==='score'){
    if(ui.quiz)return;const token=`${ui.bookId}:${currentKey()}:${el.id}`;if(ui.editToken!==token){snapshot();ui.editToken=token;}
    const patch=el.dataset.nodeField==='comment'?{comment:el.value}:{score:el.value.trim()===''?null:Number(el.value)};
    if(patch.score!==undefined&&patch.score!==null&&!Number.isFinite(patch.score))return;
    Model.setNodeMeta(currentBook(),currentKey(),patch);changed(null,false);return;
  }
  if(el.closest('.quiz-settings'))updateQuizCount();
});
document.addEventListener('change',event=>{
  const el=event.target;if(el.id==='import-file')prepareImport(el.files[0]);
  if(el.id==='export-format')renderExportOptions();
  if(el.closest('.quiz-settings'))updateQuizCount();
});
document.addEventListener('focusout',event=>{if(event.target.dataset?.nodeField)ui.editToken=null;});
document.addEventListener('keydown',event=>{
  if(treeDrag&&event.key==='Escape'){event.preventDefault();cancelledTreePointer=treeDrag.pointerId;stopTreeDrag();return;}
  if(currentDialog){if(event.key==='Escape'){event.preventDefault();closeDialog();return;}if(event.key==='Tab'){const focusable=$$('button:not([disabled]),input:not([disabled]),select,textarea,a[href]',$('.modal'));const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}return;}
  if(event.target.closest('input,textarea,select,[contenteditable]'))return;
  if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key)&&event.target.closest('.move-history-list'))return;
  if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)&&event.target.closest('.mobile-flow-row[data-kind="incoming"] .mobile-flow-options'))return;
  let action;if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z')action='undo';else if(event.key==='ArrowLeft')action='back';else if(event.key==='ArrowRight')action='next';else if(event.key==='Home')action='first';else if(!event.ctrlKey&&!event.metaKey&&event.key.toLowerCase()==='f')action='flip';else if(!event.ctrlKey&&!event.metaKey&&event.key.toLowerCase()==='m')action='mark';
  if(action){event.preventDefault();handleAction(action,{}).catch(err=>toast(err.message,'error'));}
});
let treeDrag=null,nativeTreeSource=null,suppressTreeClickUntil=0,cancelledTreePointer=null;
function clearTreeDrop() {
  for(const element of $$('.drop-before,.drop-after,.drop-inside,.drag-over'))element.classList.remove('drop-before','drop-after','drop-inside','drag-over');
}
function treeDropAt(element,clientY,source) {
  const target=element?.closest('.tree-row,.tree-root');
  if(!target||!target.closest('.library-tree')||!source)return null;
  if(target.dataset.dragKind===source.kind&&target.dataset.id===source.id)return null;
  let parentId=null,before=null,placement='inside',marker=target;
  if(!target.classList.contains('tree-root')) {
    const kind=target.dataset.dragKind,id=target.dataset.id,rect=target.getBoundingClientRect(),fraction=(clientY-rect.top)/rect.height;
    placement=kind==='folder'&&fraction>=.25&&fraction<=.75?'inside':fraction<.5?'before':'after';
    if(placement==='inside')parentId=id;
    else {
      parentId=target.dataset.parentId||null;
      const siblings=Model.directoryItems(library,parentId),index=siblings.findIndex(entry=>entry.kind===kind&&entry.item.id===id);
      const anchor=siblings[placement==='before'?index:index+1];before=anchor?{kind:anchor.kind,id:anchor.item.id}:null;
      if(placement==='after'&&kind==='folder'){
        const depth=Number(target.style.getPropertyValue('--depth'));let next=target.nextElementSibling;
        while(next?.classList.contains('tree-row')&&Number(next.style.getPropertyValue('--depth'))>depth){marker=next;next=next.nextElementSibling;}
      }
    }
  }
  if(source.kind==='folder'){
    let ancestor=parentId;const seen=new Set();
    while(ancestor&&!seen.has(ancestor)){if(ancestor===source.id)return null;seen.add(ancestor);ancestor=library.folders.find(folder=>folder.id===ancestor)?.parentId;}
  }
  return {parentId,before,placement,marker};
}
function paintTreeDrop(drop) {
  clearTreeDrop();if(drop)drop.marker.classList.add('drop-'+drop.placement);
}
function commitTreeMove(source,destination) {
  if(ui.quiz)return;
  const item=(source.kind==='folder'?library.folders:library.books).find(item=>item.id===source.id);if(!item)return;
  const previousParent=source.kind==='folder'?item.parentId:item.folderId;
  const signature=entries=>entries.map(entry=>entry.kind+':'+entry.item.id).join('|');
  const oldOrder=signature(Model.directoryItems(library,destination.parentId));
  const copy=structuredClone(library);Model.moveLibraryItem(copy,source,{parentId:destination.parentId,before:destination.before});
  if(previousParent===destination.parentId&&oldOrder===signature(Model.directoryItems(copy,destination.parentId)))return;
  snapshot();library=copy;
  if(source.kind==='book'&&source.id===ui.bookId)ui.folderId=destination.parentId;
  revealFolder(destination.parentId);if(destination.parentId)ui.expanded.add(destination.parentId);
  changed(previousParent===destination.parentId?'並び順を変更しました。':'移動しました。');
}
function stopTreeDrag() {
  const drag=treeDrag;treeDrag=null;
  if(drag){cancelAnimationFrame(drag.frame);try{drag.handle.releasePointerCapture(drag.pointerId);}catch{}drag.ghost?.remove();drag.row.classList.remove('drag-source');}
  document.body.classList.remove('tree-dragging');clearTreeDrop();return drag;
}
function updateTreeDrag() {
  const drag=treeDrag;if(!drag?.active)return;
  drag.ghost.style.left=Math.min(drag.x+12,window.innerWidth-drag.ghost.offsetWidth-8)+'px';
  drag.ghost.style.top=Math.max(4,Math.min(drag.y+12,window.innerHeight-drag.ghost.offsetHeight-8))+'px';
  drag.destination=treeDropAt(document.elementFromPoint(drag.x,drag.y),drag.y,drag.source);paintTreeDrop(drag.destination);
}
function autoScrollTree() {
  const drag=treeDrag;if(!drag?.active)return;
  const sidebar=$('.sidebar');
  if(sidebar){
    const bounds=sidebar.getBoundingClientRect(),inside=drag.x>=bounds.left&&drag.x<=bounds.right;
    const ownScroll=sidebar.scrollHeight>sidebar.clientHeight+1&&['auto','scroll'].includes(getComputedStyle(sidebar).overflowY);
    const top=Math.max(0,bounds.top),bottom=Math.min(window.innerHeight,bounds.bottom),band=44;
    const speed=inside?(drag.y<top+band?-Math.min(12,Math.max(0,(top+band-drag.y)/3)):drag.y>bottom-band?Math.min(12,Math.max(0,(drag.y-bottom+band)/3)):0):0;
    if(speed){if(ownScroll)sidebar.scrollTop+=speed;else window.scrollBy(0,speed);updateTreeDrag();}
  }
  drag.frame=requestAnimationFrame(autoScrollTree);
}
document.addEventListener('click',event=>{
  if(performance.now()<suppressTreeClickUntil){event.preventDefault();event.stopImmediatePropagation();suppressTreeClickUntil=0;}
},true);
document.addEventListener('pointerdown',event=>{
  cancelledTreePointer=null;
  const handle=event.target.closest('.tree-drag-handle');if(!handle||ui.quiz||event.button!==0||!event.isPrimary)return;
  event.preventDefault();
  const row=handle.closest('[data-drag-kind]');
  treeDrag={handle,row,pointerId:event.pointerId,source:{kind:row.dataset.dragKind,id:row.dataset.id},startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,active:false,frame:0,destination:null};
  handle.setPointerCapture(event.pointerId);handle.focus({preventScroll:true});
});
document.addEventListener('pointermove',event=>{
  const drag=treeDrag;if(!drag||event.pointerId!==drag.pointerId)return;event.preventDefault();drag.x=event.clientX;drag.y=event.clientY;
  if(!drag.active&&Math.hypot(drag.x-drag.startX,drag.y-drag.startY)>=6){
    drag.active=true;drag.row.classList.add('drag-source');document.body.classList.add('tree-dragging');
    drag.ghost=document.createElement('div');drag.ghost.className='tree-drag-ghost';drag.ghost.textContent=$('.tree-label span',drag.row)?.textContent||'';document.body.append(drag.ghost);
    drag.frame=requestAnimationFrame(autoScrollTree);
  }
  updateTreeDrag();
});
document.addEventListener('pointerup',event=>{
  if(cancelledTreePointer===event.pointerId){cancelledTreePointer=null;suppressTreeClickUntil=performance.now()+300;event.preventDefault();return;}
  if(!treeDrag||event.pointerId!==treeDrag.pointerId)return;event.preventDefault();
  if(treeDrag.active){treeDrag.x=event.clientX;treeDrag.y=event.clientY;updateTreeDrag();}
  const drag=stopTreeDrag();suppressTreeClickUntil=performance.now()+300;
  try{if(drag.active){if(drag.destination)commitTreeMove(drag.source,drag.destination);}else itemOrderDialog(drag.source.kind,drag.source.id);}catch(error){toast(error.message,'error');}
});
document.addEventListener('pointercancel',event=>{if(treeDrag?.pointerId===event.pointerId)stopTreeDrag();});
document.addEventListener('lostpointercapture',event=>{if(treeDrag?.pointerId===event.pointerId)stopTreeDrag();});
document.addEventListener('dragstart',event=>{
  const row=event.target.closest('[data-drag-kind]');if(!row)return;
  if(ui.quiz||treeDrag||event.target.closest('.tree-drag-handle')){event.preventDefault();return;}
  nativeTreeSource={kind:row.dataset.dragKind,id:row.dataset.id};event.dataTransfer.setData('application/x-joseki',JSON.stringify(nativeTreeSource));event.dataTransfer.effectAllowed='move';row.classList.add('drag-source');
});
document.addEventListener('dragover',event=>{
  const zone=event.target.closest('.dropzone');if(zone){event.preventDefault();zone.classList.add('drag-over');return;}
  if(!nativeTreeSource||ui.quiz)return;
  const destination=treeDropAt(event.target,event.clientY,nativeTreeSource);paintTreeDrop(destination);
  if(destination){event.preventDefault();event.dataTransfer.dropEffect='move';}
});
document.addEventListener('dragleave',event=>{event.target.closest('.dropzone')?.classList.remove('drag-over');if(!event.relatedTarget?.closest?.('.library-tree'))clearTreeDrop();});
document.addEventListener('dragend',()=>{nativeTreeSource=null;clearTreeDrop();for(const row of $$('.drag-source'))row.classList.remove('drag-source');});
document.addEventListener('drop',async event=>{
  const zone=event.target.closest('.dropzone');if(zone){event.preventDefault();zone.classList.remove('drag-over');await prepareImport(event.dataTransfer.files[0]);return;}
  if(!nativeTreeSource||ui.quiz)return;event.preventDefault();
  const source=nativeTreeSource,destination=treeDropAt(event.target,event.clientY,source);nativeTreeSource=null;clearTreeDrop();
  for(const row of $$('.drag-source'))row.classList.remove('drag-source');
  if(destination)try{commitTreeMove(source,destination);}catch(error){toast(error.message,'error');}
});
window.addEventListener('beforeunload',event=>{if(storageReady&&library&&saveStatus!=='saved'&&!recoveryProtected){event.preventDefault();event.returnValue='';}});
window.addEventListener('pagehide',()=>{if(library&&saveStatus==='saving')persist(true);});
window.addEventListener('resize',syncMobileNavigation);

async function boot(){
  let demo=null;try{library=await Model.loadLibrary();}catch(err){library=Model.emptyLibrary();storageReady=false;saveStatus='error';toast(`保存データを開けませんでした。${err.message}`,'error',10000);}
  try {const recovery=JSON.parse(localStorage.getItem('joseki-note:recovery:v1')||'null');if(recovery?.library){library=Model.validateLibrary(recovery.library);storageReady=true;await Model.saveLibrary(library);localStorage.removeItem('joseki-note:recovery:v1');}}catch(err){toast('保存途中のデータを復元できませんでした。最後に保存した定跡を開きます。','error',7000);}
  if(!library){demo=createDemoLibrary();library=demo.library;await Model.saveLibrary(library);}
  let view=null;try{view=JSON.parse(localStorage.getItem('joseki-note:view:v1'));}catch{}
  ui.bookId=library.books.some(b=>b.id===view?.bookId)?view.bookId:demo?.bookId||library.activeBookId||library.books[0]?.id||null;
  const book=currentBook();if(book){ui.path=demo?demo.path:validPath(book,view?.path);ui.folderId=book.folderId;}
  ui.flipped=!!view?.flipped;ui.expanded=new Set(view?.expanded||library.folders.map(f=>f.id));revealFolder(ui.folderId);render();
}
boot().catch(err=>{$('#app').innerHTML=`<div class="boot"><img class="boot-mark" src="./icons/icon-192.png" width="62" height="62" alt=""><h1>将棋研究帳を開けませんでした</h1><p>${esc(err.message)}</p><button onclick="location.reload()" class="button primary">再読み込み</button></div>`;console.error(err);});
