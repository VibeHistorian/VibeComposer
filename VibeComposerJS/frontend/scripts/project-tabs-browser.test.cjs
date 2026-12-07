const { findBrowser, createBrowserServer, listen, launchBrowser, closeBrowser, watchBrowser, requireProductionBuild } = require('./support/browser-harness.cjs');
const { readWorkspace, observeSettings } = require('./support/workspace-browser.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const browser = findBrowser();
for (const width of [700, 1440]) test(`project pills, context actions, checkpoint history and reload at ${width}px`, {skip: !browser}, async () => {
  const root = requireProductionBuild();
  const script = `<script>${observeSettings}(async () => {
    const wait = async (read, label) => { for(let i=0;i<250;i++) {const v=await read();if(v)return v;await new Promise(r=>setTimeout(r,25));}throw Error('Timed out: '+label); };
    const ensure = (v,label) => {if(!v)throw Error(label);};
    const button = label => [...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label || b.getAttribute('aria-label')===label);
    const pills = () => [...document.querySelectorAll('.project-pill')];
    const engine = () => document.querySelector('[aria-label="Audio instrument engine"]');
    const read = ${readWorkspace};
    const savedProject = async name => {
      const workspace = await read();
      return workspace?.tabs.find(tab => tab.id === workspace.activeId && tab.project.name === name);
    };
    const name = () => ({value: document.querySelector('button.project-pill.active')?.textContent.trim()});
    let checkpointName = sessionStorage.getItem('checkpoint-name');
    const editor = () => document.querySelector('input[aria-label="Project name"]');
    const editName = async (value, key='Enter') => {
      const input=await wait(editor,'inline name input');
      await wait(()=>document.activeElement===input && input.selectionStart===0 && input.selectionEnd===input.value.length,'selected whole name');
      input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      await wait(()=>!editor(),'name editor closed');
    };
    const rename = async value => {document.querySelector('button.project-pill.active').click();await editName(value);await wait(()=>pills().some(b=>b.textContent.trim()===value),'rename');};
    const context = async (index, label) => {
      pills()[index].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:100,button:2}));
      (await wait(()=>[...document.querySelectorAll('[role="menuitem"]')].find(b=>b.textContent.trim()===label),label)).click();
    };
    try {
      await wait(()=>pills().length,'tabs');
      ensure(document.querySelector('.canvas-heading .brand').textContent.trim()==='V','logo only');
      ensure(!document.querySelector('.canvas-heading > input'),'redundant name field removed');
      const checkpoint=document.querySelector('.branch-project');
      ensure(getComputedStyle(checkpoint).display==='grid' && getComputedStyle(checkpoint).padding==='0px','checkpoint centering');
      if(sessionStorage.getItem('tabs-reload')) {
        await wait(()=>{
          const restored = pills();
          return restored.length===2 && restored[0].textContent.trim()==='Original'
            && restored[1].textContent.trim()===checkpointName;
        },'both project tabs restored');
        ensure(name().value==='Original','restored active');
        await wait(()=>engine()?.getAttribute('value')==='chiptune','original synth restored after reload');
        pills()[1].click();await wait(()=>name().value===checkpointName,'switch restored copy');
        await wait(()=>engine().getAttribute('value')==='synth','copied project restores its own synth');
        ensure(!button('Undo').disabled,'checkpoint retained undo after reload');
        await context(0,'Remove Project');await wait(()=>pills().length===1,'remove inactive');
        ensure(name().value===checkpointName,'removal keeps current project');
        await context(0,'Duplicate Project');await wait(()=>pills().length===2,'context duplicate');
        ensure(name().value===checkpointName+' (copy)','context duplicate activated');
        const downloads=[]; const native=HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click=function(){if(this.download)downloads.push({name:this.download,url:this.href});else native.call(this);};
        await context(0,'Export Project');await wait(()=>downloads.length,'export');
        const exported=await (await fetch(downloads[0].url)).json();
        ensure(exported.name===checkpointName,'exports clicked inactive tab');
        ensure(downloads[0].name.endsWith('.vibe.json'),'project extension');
        HTMLAnchorElement.prototype.click=native;
        const open = async project => {
          const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(project)],'opened.vibe.json',{type:'application/json'}));
          const input=document.querySelector('input[type="file"][accept*=".json"]');
          input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
          await wait(()=>name().value===project.name,'file opened');
        };
        await open({...exported,name:'Opened in new tab',soundbankName:'Unavailable.sf2'});
        ensure(pills().length===3,'file opens new tab by default');
        await wait(()=>engine().getAttribute('value')==='synth','unavailable soundbank falls back to TinySynth');
        const missing = await wait(()=>savedProject('Opened in new tab'),'project with unavailable bank is saved');
        ensure(missing.project.soundbankName==='Unavailable.sf2','fallback retains the saved bank name');
        await changeControl(engine(),'synth');
        await wait(async ()=>(await savedProject('Opened in new tab'))?.project.soundbankName==='synth','explicit TinySynth selection replaces the missing bank');
        button('Settings').click();(await wait(()=>button('Project'),'project settings')).click();
        const setting=await wait(()=>document.querySelector('[aria-label="Replace current project tab when opening projects"]'),'replace setting');
        ensure(!setting.checked,'new tabs default');setting.click();
        await wait(()=>JSON.parse(storedSetting('vibecomposer.ui-preferences.v1'))?.replaceCurrentProjectTab===true,'setting saved');
        button('Close settings').click();
        const active=(await wait(()=>savedProject('Opened in new tab'),'saved open project')).id;
        await open({...exported,name:'Replaced current tab'});
        const replaced=await wait(()=>savedProject('Replaced current tab'),'replacement saved');
        ensure(pills().length===3 && replaced.id===active,'preference replaces the current tab');
        ensure(button('Undo').disabled,'opened file starts its own history');
        const gear = button('Project Settings');
        const mode = document.querySelector('.transport-dock [aria-label="Mode"]');
        ensure(mode.nextElementSibling===gear && gear.getBoundingClientRect().left>=mode.getBoundingClientRect().right,
          'project settings gear sits immediately right of Mode');
        const harmony = () => document.querySelector('vc-settings-dialog [aria-label="Harmony generation"]');
        const openProjectHarmony = async () => {
          gear.focus(); gear.click();
          const dialog = await wait(()=>document.querySelector('[role="dialog"][aria-labelledby="settings-title"]'),'Project Settings dialog');
          await wait(()=>dialog.contains(document.activeElement),'project dialog receives focus');
          ensure(dialog.querySelector('#settings-title').textContent.trim()==='Project Settings','project dialog title');
          return await wait(harmony,'project Harmony');
        };
        const closeProjectHarmony = async () => {
          button('Close project settings').click();
          await wait(()=>!harmony() && document.activeElement===gear,'project dialog restores focus');
        };
        const current = await openProjectHarmony();
        ensure(current.getAttribute('value')==='RANDOM','missing harmony uses Random');
        await changeControl(current,'FUNCTIONAL');
        await wait(async ()=>(await savedProject('Replaced current tab'))?.project.harmonySettings?.generation==='FUNCTIONAL','project Harmony saved');
        await closeProjectHarmony();
        button('Settings').click();
        (await wait(()=>button('New Project Defaults Harmony'),'new-project Harmony page')).click();
        const defaults = await wait(harmony,'Harmony default control');
        ensure(defaults.getAttribute('value')==='RANDOM','editing the project keeps the app default');
        await changeControl(defaults,'FIFTHS');
        await wait(()=>JSON.parse(storedSetting('vibecomposer.ui-preferences.v1'))?.projectDefaults?.harmonySettings?.generation==='FIFTHS','Harmony default saved');
        button('Close settings').click();
        checkpoint.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:100,button:2}));
        (await wait(()=>button('Empty Project'),'empty project menu item')).click();
        await wait(()=>pills().length===4,'new empty project opened');
        ensure((await openProjectHarmony()).getAttribute('value')==='FIFTHS','new project copies the configured default');
        await closeProjectHarmony();
        pills().find(pill=>pill.textContent.trim()==='Replaced current tab').click();
        ensure((await openProjectHarmony()).getAttribute('value')==='FUNCTIONAL','existing project restores its own value');
        await closeProjectHarmony();
        const beforeImport = pills().map(pill => pill.textContent.trim());
        const nativeText = File.prototype.text;
        let finishReading;
        File.prototype.text = function() {
          return new Promise(resolve => {
            finishReading = () => resolve(nativeText.call(this));
          });
        };
        try {
          const pending = open({ ...exported, name: 'Opened after switching tabs' });
          await wait(() => finishReading, 'project file read started');
          pills().find(pill => !pill.classList.contains('active')).click();
          finishReading();
          await pending;
        } finally {
          File.prototype.text = nativeText;
        }
        ensure(pills().length === beforeImport.length + 1
          && beforeImport.every(tabName => pills().some(pill => pill.textContent.trim() === tabName)),
          'a delayed import never replaces the tab selected during the read');

        const arrangementName = index => 'Late night arrangement ' + index;
        button('Settings').click();
        (await wait(() => button('Project'), 'project settings')).click();
        (await wait(() => document.querySelector('[aria-label="Replace current project tab when opening projects"]'),
          'replace setting')).click();
        await wait(() => JSON.parse(storedSetting('vibecomposer.ui-preferences.v1'))?.replaceCurrentProjectTab === false,
          'new tab preference saved');
        button('Close settings').click();
        for (let index = 1; index <= 14; index++) await open({...exported, name: arrangementName(index)});
        const checkSelectedPill = () => {
          const selected = document.querySelector('.project-pill.active');
          const bounds = selected.getBoundingClientRect();
          const strip = selected.closest('.project-pills').getBoundingClientRect();
          ensure(selected.clientWidth >= selected.scrollWidth,
            'crowded project strip fits the selected name (label needs ' + selected.scrollWidth
            + 'px, available ' + selected.clientWidth + 'px in a ' + strip.width + 'px strip)');
          ensure(bounds.left >= strip.left - 1 && bounds.right <= strip.right + 1,
            'crowded project strip reveals the selected tab');
        };
        checkSelectedPill();
        const earlierPill = pills().find(pill => pill.textContent.trim() === arrangementName(1));
        ensure(earlierPill.clientWidth < earlierPill.scrollWidth, 'inactive names truncate when space is limited');
        earlierPill.click();
        await wait(()=>name().value === arrangementName(1), 'switch crowded tab');
        checkSelectedPill();

        const peer = new BroadcastChannel('vibecomposer-workspace-presence');
        try {
          const warning = () => [...document.querySelectorAll('[role="alert"]')].find(element => element.textContent.includes('Edits may be lost'));
          ensure(!warning(), 'no browser-tab warning before another instance opens');
          let replied = false;
          peer.onmessage = event => { replied ||= event.data === 'present'; };
          peer.postMessage('opened');
          await wait(() => replied && warning(), 'browser-tab warning and reply');
          button('Dismiss multiple-tab warning').click();
          await wait(() => !warning(), 'dismissed browser-tab warning');
        } finally {
          peer.close();
        }
        ensure(document.documentElement.scrollWidth<=innerWidth,'no page overflow');
        await fetch('/result',{method:'POST',body:JSON.stringify({ok:true})});
      } else {
        await rename('Original');
        await changeControl(await wait(engine,'instrument engine'),'chiptune');
        document.querySelector('button.project-pill.active').click();await editName('Discard this','Escape');
        ensure(name().value==='Original','Escape cancels rename');
        button('Branch project').click();await wait(()=>pills().length===2,'branch');
        checkpointName=name().value;
        ensure(/^Original \\(\\d{2}_\\d{2}\\)$/.test(checkpointName),'branch timestamp');
        sessionStorage.setItem('checkpoint-name',checkpointName);
        ensure(!button('Undo').disabled,'branch has source history');
        await wait(()=>engine().getAttribute('value')==='chiptune','branch inherits synth');
        await rename('Independent edit');button('Undo').click();await wait(()=>name().value===checkpointName,'independent undo');
        await changeControl(engine(),'synth');
        pills()[0].click();await wait(()=>name().value==='Original','left click switching');
        await wait(()=>engine().getAttribute('value')==='chiptune','switch restores original synth');
        const active=(await wait(()=>savedProject('Original'),'original is active in storage')).id;
        await context(1,'Rename Project');await editName('Renamed inactive');
        ensure((await read()).activeId===active && name().value==='Original','inactive rename keeps active tab');
        ensure(pills()[1].textContent.trim()==='Renamed inactive','inactive name changed');
        await context(1,'Rename Project');await editName(checkpointName);
        pills()[1].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:100,button:2}));
        await wait(()=>button('Remove Project'),'right click menu');
        ensure((await read()).activeId===active,'right click does not switch');
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        await wait(async ()=>{
          const workspace = await read();
          return workspace?.activeId===active && workspace.tabs.length===2
            && workspace.tabs[0].id===active && workspace.tabs[0].project?.name==='Original'
            && workspace.tabs[1].project?.name===checkpointName;
        },'both project tabs saved before reload');
        sessionStorage.setItem('tabs-reload','true');location.reload();
      }
    } catch(error) {await fetch('/result',{method:'POST',body:JSON.stringify({error:error.stack})});}
  })();</script>`;
  let resolve,reject;
  const result=new Promise((done,fail)=>{resolve=done;reject=fail;});result.catch(()=>{});
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace('</body>',script+'</body>');
  const server=createBrowserServer({root,html,resolve,reject});await listen(server);
  const profile=fs.mkdtempSync(path.resolve(__dirname,'../.angular/project-tabs-browser-'));
  const child=launchBrowser(browser,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--window-size='+width+',1000','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port],{stdio:['ignore','ignore','pipe']});
  const watchdog=watchBrowser(child,reject,45000);
  try {const output=await result;assert.equal(output.error,undefined,JSON.stringify(output));assert.equal(output.ok,true);}
  finally {await closeBrowser({child,server,watchdog});}
});
