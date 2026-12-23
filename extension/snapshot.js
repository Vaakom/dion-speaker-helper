// Runs in the service worker. Never send image data to the journal.
(() => {
  const busy = new Set(), marks = new Map();
  async function popup(tab, diagnostics=false) {
    const [active] = await chrome.tabs.query({active:true, currentWindow:true});
    if (active?.id !== tab.id) return;
    const tabId=tab.id;
    await chrome.action.setPopup({tabId,popup:diagnostics?'popup.html#diagnostics':'popup.html'});
    try { await chrome.action.openPopup({windowId:tab.windowId}); }
    finally { await chrome.action.setPopup({tabId,popup:''}); }
  }
  async function feedback(tabId, ok, message, doc) {
    const marker = {};
    marks.set(tabId,marker);
    if (doc) await chrome.storage.session.set({['screenResult:'+tabId]:{ok,message,page:doc.page,meeting:doc.meeting}});
    if (marks.get(tabId)!==marker) return;
    await chrome.action.setBadgeBackgroundColor({tabId,color:ok?'#15803d':'#b91c1c'});
    await chrome.action.setBadgeTextColor({tabId,color:'#ffffff'});
    await chrome.action.setBadgeText({tabId,text:ok?'✓':'!'});
    setTimeout(()=>{
      if (marks.get(tabId)!==marker) return;
      marks.delete(tabId);
      chrome.action.setBadgeText({tabId,text:''}).catch(()=>{});
    },2000);
  }
  async function current() {
    const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
    if (!tab?.url || !/^https:\/\/(?:[\w-]+\.)*dion\.vc\/event\//i.test(tab.url))
      throw Error('Откройте вкладку встречи Dion.');
    const key = 'journalDoc:' + tab.id;
    const stored = await chrome.storage.local.get([key, 'autoJournalEnabled']);
    const doc = stored[key];
    if (!doc || stored.autoJournalEnabled === false) throw Error('Нет привязки к журналу встречи.');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tab.url));
    if (Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,'0')).join('') !== doc.meeting)
      throw Error('Изменилась встреча. Дождитесь обновления журнала.');
    return {tab:tab.id, client:doc.client, page_id:doc.page, meeting_id:doc.meeting, route:tab.url};
  }
  async function capture(signal, tab, manual, origin) {
    const token = {route:tab.url, id:crypto.randomUUID()};
    const share = await chrome.tabs.sendMessage(tab.id,{type:'shareStatus',...token},{frameId:0});
    signal.throwIfAborted();
    if (!manual && share?.sharing === false) return null;
    if (!share?.sharing) throw Error(share?.error || 'Нет демонстрации.');
    const {route, ...identity} = await current();
    if (tab.id !== identity.tab || tab.url !== route || identity.page_id !== share.page ||
        origin?.page !== share.page || origin?.meeting !== identity.meeting_id)
      throw Error('Активная встреча изменилась.');
    token.page = identity.page_id;
    signal.throwIfAborted();
    const port = chrome.runtime.connectNative('local.dion_speaker_helper');
    let waiting, closed = false;
    signal.addEventListener('abort',()=>{fail(); port.disconnect();},{once:true});
    function fail() {
      closed = true;
      waiting?.reject(Error('Нет ответа обработчика. Проверьте версию и состояние записи.'));
    }
    port.onDisconnect.addListener(()=>{void chrome.runtime.lastError; fail();});
    port.onMessage.addListener(result=>{
      if (!waiting) return;
      if (result.ok !== true) waiting.reject(Error(result.reason || 'Обновите локальный обработчик Dion.'));
      else waiting.resolve(result);
      waiting = null;
    });
    function request(message) {
      if (closed) throw Error('Соединение с обработчиком закрыто.');
      return new Promise((resolve,reject)=>{
        waiting = {resolve,reject};
        port.postMessage(message);
      });
    }
    const ask = type => {
      signal.throwIfAborted();
      return chrome.tabs.sendMessage(identity.tab, {type, ...token}, {frameId:0});
    };
    try {
      const start = await request({type:'screen_start', ...identity});
      if (start.state !== 'screen_ready') throw Error('Нужен обработчик Dion 0.9.0 или новее.');
      const frame = await ask('captureShare');
      if (!frame?.data) throw Error(frame?.error || 'Нет кадра демонстрации.');
      let count = 0;
      for (let i=0; i<frame.data.length; i+=60000) {
        await request({type:'screen_part', index:count++, data:frame.data.slice(i,i+60000)});
      }
      const check = await current();
      if (check.route !== route || Object.keys(identity).some(k=>identity[k] !== check[k]) ||
          !(await ask('confirmShare'))?.ok) throw Error('Вкладка или демонстрация изменилась.');
      const done = await request({type:'screen_save', count, at:frame.at});
      if (done.state !== 'screen_saved') throw Error('Нет подтверждения записи.');
      return done.clock;
    } finally { port.disconnect(); }
  }
  async function run(tab, manual=false) {
    if (!tab || busy.has(tab.id)) return {ok:false,message:'Снимок уже выполняется.'};
    busy.add(tab.id);
    const controller = new AbortController();
    let timer, origin;
    try {
      const expiry = new Promise((_,reject)=>{
        timer = setTimeout(()=>{
          reject(Error('Нет подтверждения за 20 секунд. Проверьте папку протоколов.'));
          controller.abort();
        },20000);
      });
      const key='journalDoc:'+tab.id;
      origin = await Promise.race([chrome.storage.local.get(key).then(s=>s[key]), expiry]);
      if (manual && (manual.tabId!==tab.id || !origin || manual.page!==origin.page || manual.meeting!==origin.meeting))
        throw Error('Вкладка встречи изменилась.');
      const clock = await Promise.race([capture(controller.signal,tab,manual,origin), expiry]);
      if (clock === null) return await popup(tab);
      const message='Снимок сохранён в '+clock+'. Появится в протоколе.';
      await feedback(tab.id,true,message,origin).catch(()=>{});
      return {ok:true,message};
    } catch (e) {
      const message=/[а-яё]/i.test(e.message)?e.message:'Проверьте вкладку и версии расширения и обработчика.';
      await feedback(tab.id,false,message,origin).catch(()=>{});
      return {ok:false,message};
    } finally { clearTimeout(timer); busy.delete(tab.id); }
  }
  chrome.action.onClicked.addListener(tab=>{
    if (!tab.url || !/^https:\/\/(?:[\w-]+\.)*dion\.vc\/event\//i.test(tab.url))
      return popup(tab).catch(()=>{});
    return run(tab);
  });
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if (msg.type!=='popupSnapshot' || sender.id!==chrome.runtime.id || sender.tab ||
        sender.url?.split('#')[0]!==chrome.runtime.getURL('popup.html')) return;
    chrome.tabs.query({active:true,currentWindow:true}).then(([tab])=>tab?.id===msg.tabId?run(tab,msg):
      {ok:false,message:'Активная вкладка изменилась.'}).then(reply,
      ()=>reply({ok:false,message:'Нет активной вкладки.'}));
    return true;
  });
  chrome.runtime.onInstalled.addListener(()=>{
    chrome.contextMenus.removeAll(()=>{
      for (const [id,title] of [['journal','Журнал встречи'],['settings','Настройки Dion'],['diagnostics','Диагностика']])
        chrome.contextMenus.create({id,title,contexts:['action']});
    });
  });
  chrome.contextMenus.onClicked.addListener((info,tab)=>{
    if (info.menuItemId==='settings') return chrome.runtime.openOptionsPage();
    if (tab && ['journal','diagnostics'].includes(info.menuItemId))
      return popup(tab,info.menuItemId==='diagnostics').catch(()=>{});
  });
  chrome.tabs.onRemoved.addListener(id=>{
    marks.delete(id);
    chrome.storage.session.remove('screenResult:'+id).catch(()=>{});
  });
})();
