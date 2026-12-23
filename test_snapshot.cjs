const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {webcrypto:crypto} = require('node:crypto');
const path = require('node:path');
const src = file=>fs.readFileSync(path.join(__dirname,'extension',file+'.js'),'utf8');
const href='https://dion.vc/event/test';
const sender={id:'helper',url:'chrome-extension://helper/background.js'};
async function fixture({videos=1,change=false,old=false,ended=false,hidden=false,swap=false,hang=false,sharing=true,menu,other=false,double=false,manual}={}) {
  const page=crypto.randomUUID(), nodes={}, calls=[];
  const track={readyState:ended?'ended':'live',enabled:true};
  const visible={getClientRects:()=>[{}]};
  const video={...visible,closest:()=>null,readyState:4,videoWidth:1200,videoHeight:800,
    checkVisibility:()=>!hidden,getBoundingClientRect:()=>({width:800,height:600,left:0,top:0,right:800,bottom:600}),
    srcObject:{getVideoTracks:()=>[track]}};
  const root={...visible,matches:()=>false,querySelectorAll:()=>Array(videos).fill(video)};
  const document={getElementById:id=>nodes[id]??={dataset:{}},
    querySelectorAll:s=>s==='#screenshare'&&sharing?[root]:[],
    createElement:()=>({getContext:()=>({drawImage:v=>{assert.equal(v,video);calls.push('frame');}}),
      toDataURL:()=> 'data:image/png;base64,'+'a'.repeat(80000)})};
  const meeting=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(href))).toString('hex');
  let listen, ack, query=0;
  const chrome={storage:{local:{get:async()=>({'journalDoc:1':{page,client:'client-01',meeting}})},onChanged:{addListener(){}}},
    runtime:{id:sender.id,getURL:()=>sender.url,onMessage:{addListener:f=>listen=f},sendMessage:async()=>{},
      connectNative:()=>({onMessage:{addListener:f=>ack=f},onDisconnect:{addListener(){}},disconnect(){},
        postMessage:m=>{calls.push(m.type);assert.ok(JSON.stringify(m).length<65536);
          ack({ok:!old,state:m.type==='screen_start'?'screen_ready':'screen_saved',clock:'12:00:00'});}})},
    tabs:{query:async()=>[{id:1,url:query++ && change?href+'other':href}],
      sendMessage:(_,msg)=>new Promise(resolve=>{
        if (hang) return;
        if (swap && msg.type==='confirmShare') video.srcObject={getVideoTracks:()=>[track]};
        listen(msg,sender,resolve);
      })}};
  vm.runInNewContext(src('content'),{chrome,crypto:{randomUUID:()=>page},location:{href},document,
    innerWidth:1200,innerHeight:900,getComputedStyle:()=>({visibility:'visible'}),clearInterval(){},setInterval(){},setTimeout(){}});
  await new Promise(setImmediate);
  let clicked, right, reset, install, popup='', opened='', badge='', result={}, items=[];
  chrome.action={onClicked:{addListener:f=>clicked=f},
    setPopup:async v=>{popup=v.popup;},openPopup:async()=>{opened=popup;},
    setBadgeBackgroundColor:async()=>{},setBadgeTextColor:async()=>{},setBadgeText:async v=>{badge=v.text;}};
  chrome.runtime.onInstalled={addListener:f=>install=f};
  let popupMessage;
  chrome.runtime.onMessage={addListener:f=>popupMessage=f};
  chrome.runtime.getURL=file=>'chrome-extension://helper/'+file;
  chrome.runtime.openOptionsPage=async()=>{opened='settings';};
  chrome.contextMenus={onClicked:{addListener:f=>right=f},removeAll:f=>{items=[];f();},create:o=>items.push(o.id)};
  chrome.tabs.onRemoved={addListener:()=>{}};
  chrome.storage.session={set:async obj=>{result=obj['screenResult:1'];}};
  vm.runInNewContext(src('snapshot'),{chrome,crypto,TextEncoder,AbortController,
    setTimeout:(fn,ms)=>{if(ms===2000){reset=fn;return;}return setTimeout(fn,hang?15:ms);},clearTimeout});
  install();install();
  assert.deepEqual(items,['journal','settings','diagnostics']);
  assert.deepEqual(calls,[]);
  const tab={id:1,windowId:5,url:other?'https://example.org/':href};
  if(manual){
    const request={type:'popupSnapshot',tabId:manual==='other'?2:1,page:manual==='stale'?'stale':page,meeting};
    const response=await new Promise(resolve=>popupMessage(request,{id:'helper',url:chrome.runtime.getURL('popup.html')},resolve));
    return {calls,ok:response.ok};
  }
  if(menu)await right({menuItemId:menu},tab);
  else await Promise.all([clicked(tab),double?clicked(tab):null]);
  assert.equal(popup,'');
  if(opened){assert.equal(badge,'');return {calls,opened};}
  assert.equal(badge,result.ok?'✓':'!');
  reset();assert.equal(badge,'');
  return {calls,tone:result.ok?'success':'error'};
}
test('popup capture refuses a switched tab or a new document',async()=>{
  for(const manual of ['other','stale'])assert.deepEqual(await fixture({manual}),{calls:[],ok:false});
  assert.equal((await fixture({manual:'same'})).ok,true);
});
test('ordinary click and right-click menu never start capture',async()=>{
  for(const opt of [{other:true},{sharing:false},{menu:'journal'},{menu:'settings'},{menu:'diagnostics'}]){
    const opened=opt.menu==='settings'?'settings':opt.menu==='diagnostics'?'popup.html#diagnostics':'popup.html';
    assert.deepEqual(await fixture(opt),{calls:[],opened});
  }
});
test('one click, one frame, bounded messages, one commit',async()=>{
  assert.deepEqual(await fixture({double:true}),{tone:'success',calls:['screen_start','frame','screen_part','screen_part','screen_save']});
});
test('no fallback for absent, ambiguous, inactive, changed or unsupported share',async()=>{
  for(const options of [{videos:0},{videos:2},{ended:true},{change:true},{old:true},{hidden:true},{swap:true},{hang:true}]){
    const r=await fixture(options);
    assert.equal(r.tone,'error');
    assert.ok(!r.calls.includes('screen_save'));
    if(!options.change && !options.swap)assert.ok(!r.calls.includes('frame'));
  }
});
