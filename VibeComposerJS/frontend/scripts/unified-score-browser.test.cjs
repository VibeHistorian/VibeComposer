const { multiSectionProject, withMultiSectionProject } = require('./support/multi-section-project.cjs');
const { clearWorkspace, readSetting } = require('./support/workspace-browser.cjs');
const { withPhraseDraftReader } = require('./support/phrase-draft-browser.cjs');
const { findBrowser, connectToPage, createBrowserServer, listen, launchBrowser, closeBrowser, requireProductionBuild } = require('./support/browser-harness.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs'); const path=require('node:path'); const test=require('node:test');
const browser=findBrowser();
test('unified score keeps the workspace, filters drums and applies contextual harmonic and drum edits', {skip:!browser,timeout:60000},async()=>{
 const root=requireProductionBuild();
 const html=withMultiSectionProject(fs.readFileSync(path.join(root,'index.html'),'utf8'));
 const server=createBrowserServer({ root, html: withPhraseDraftReader(html) });
 await listen(server);
 const profile=fs.mkdtempSync(path.resolve(__dirname,'../.angular/unified-score-'));
 const child=launchBrowser(browser,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0','--window-size=1600,1100','--user-data-dir='+profile,'http://127.0.0.1:'+server.address().port]);
 let socket;
 try {
  const connection = await connectToPage(child);
  socket = connection.socket;
  const command = connection.command;
  const evaluate=async expression=>{let result;for(let retry=0;retry<3;retry++){try{result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});break;}catch(error){if(!error.message.includes('Execution context was destroyed'))throw error;await new Promise(r=>setTimeout(r,500));}}assert.equal(result.exceptionDetails,undefined,JSON.stringify({...result,expressionContext:expression.split('\n').slice(18,25)}));return result.result.value;};
  const waitCode=`const wait=async f=>{for(let i=0;i<200;i++){const v=await f();if(v)return v;await new Promise(r=>setTimeout(r,25));}throw Error('Timed out waiting for score');};`;
  const roleVisibility = await evaluate(`(async()=>{${waitCode}
    await wait(()=>document.querySelectorAll('.score-role-controls button').length===5);
    const buttons=[...document.querySelectorAll('.score-role-controls button')];
    const visible=()=>buttons.flatMap((b,i)=>b.getAttribute('aria-pressed')==='true'?[i]:[]);
    const middle=async i=>{buttons[i].dispatchEvent(new MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true}));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return visible();};
    const solo=await middle(0), hiddenSolo=await middle(1), reset=await middle(1);
    return {solo,hiddenSolo,reset};
  })()`);
  assert.deepEqual(roleVisibility,{solo:[0],hiddenSolo:[1],reset:[0,1,2,3,4]});
  const headerSelection=await evaluate(`(async()=>{${waitCode}
    await wait(()=>document.querySelectorAll('button.score-ruler-section').length>=2);
    const headers=()=>[...document.querySelectorAll('button.score-ruler-section')];
    const selected=()=>headers().flatMap((button,index)=>button.getAttribute('aria-pressed')==='true'?[index]:[]);
    const canvas=await wait(()=>document.querySelector('vc-score-canvas canvas'));
    const gl=canvas.getContext('webgl2');
    const readScore=()=>{
      const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    };
    const checkFocusedScore=async()=>{
      // An overlay redraw presents the current snapshot. A zero-delta wheel redraws the same viewport directly.
      canvas.dispatchEvent(new PointerEvent('pointerleave'));
      await Promise.resolve();
      const cached=readScore();
      canvas.dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,cancelable:true}));
      await Promise.resolve();
      const direct=readScore();
      let difference=0,energy=0;
      for(let i=0;i<direct.length;i++) {
        if(i%4===3)continue;
        difference+=Math.abs(direct[i]-cached[i]);
        energy+=direct[i];
      }
      if(!energy||difference/energy>.02)throw Error('Cached score differs from the current section viewport');
    };
    const click=async(index,modifiers={})=>{
      headers()[index].dispatchEvent(new MouseEvent('click',{bubbles:true,...modifiers}));
      await new Promise(r=>setTimeout(r,60));
      await checkFocusedScore();
      return selected();
    };
    const plain=await click(0),shift=await click(1,{shiftKey:true}),ctrl=await click(0,{ctrlKey:true}),meta=await click(1,{metaKey:true}),cleared=await click(1);
    const b=headers()[0].getBoundingClientRect();
    return {plain,shift,ctrl,meta,cleared,background:getComputedStyle(headers()[0]).backgroundColor,x:b.left+Math.min(8,b.width/2),y:b.top+b.height/2};
  })()`);
  assert.deepEqual(headerSelection.plain,[0]);assert.deepEqual(headerSelection.shift,[1]);
  assert.deepEqual(headerSelection.ctrl,[0]);assert.deepEqual(headerSelection.meta,[1]);assert.deepEqual(headerSelection.cleared,[]);
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:headerSelection.x,y:headerSelection.y});
  const hoveredHeader=await evaluate(`({background:getComputedStyle(document.querySelector('.score-ruler-section')).backgroundColor,
    expected:getComputedStyle(document.documentElement).getPropertyValue('--surface-hover').trim(),hovered:document.querySelector('.score-ruler-section').matches(':hover')})`);
  assert.equal(hoveredHeader.hovered,true);assert.notEqual(hoveredHeader.background,headerSelection.background);
  const liveViewport = await evaluate(`(async()=>{${waitCode}
    const canvas = await wait(() => document.querySelector('vc-score-canvas canvas'));
    const scroll = document.querySelector('vc-score-canvas .horizontal-scroll');
    const viewport = () => ({ width: parseFloat(scroll.firstElementChild.style.width), left: scroll.scrollLeft });
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const live = document.querySelector('[aria-label="Toggle live reload"]');
    if (live.getAttribute('aria-pressed') !== 'true') live.click();
    await wait(() => live.getAttribute('aria-pressed') === 'true');
    const track = document.querySelector('.track-group.bass .track-select');
    track.click();
    const seed = await wait(() => document.querySelector('.part-settings-panel [data-control-key="patternSeed"] input'));
    const value = seed.value === '8675309' ? '8675310' : '8675309';
    await settle();
    const fitted = viewport();
    const bounds = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true,
      deltaY: -350, clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 }));
    await settle();
    const zoomed = viewport();
    seed.focus();
    await changeControl(seed, value);
    await wait(() => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.tracks
      .find(track => track.role === 'bass').generatorSettings.patternSeed === Number(value));
    await settle();
    return { fitted, zoomed, edited: viewport(), selected: document.querySelectorAll('.score-ruler-section[aria-pressed="true"]').length };
  })()`);
  assert.equal(liveViewport.selected, 0);
  assert.ok(liveViewport.zoomed.width > liveViewport.fitted.width && liveViewport.zoomed.left > 0);
  assert.deepEqual(liveViewport.edited, liveViewport.zoomed, 'a LIVE track edit keeps the unselected score zoomed and panned');
  await evaluate(`(async()=>{${waitCode}await wait(()=>document.querySelector('vc-score-canvas canvas'));const seed=document.querySelector('[aria-label="Generation seed"]');await changeControl(seed, '43');window.dispatchEvent(new Event('pagehide'));const p=await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')));p.arrangement=[{...p.arrangement[0],measures:4,trackPresence:Object.fromEntries(p.tracks.map(t=>[t.id,true]))}];for(const t of p.tracks)t.editedPhrase=[{id:t.id+'-fixture',midi:t.role==='drums'?36:t.role==='bass'?48:60,startBeat:0,durationBeats:1,velocity:90}];const bass=p.tracks.find(t=>t.role==='bass');bass.editedPhrase.push({id:'bass-low',midi:24,startBeat:4,durationBeats:1,velocity:90},{id:'bass-high',midi:96,startBeat:8,durationBeats:1,velocity:90});const drum=p.tracks.find(t=>t.role==='drums');for(const [index,pitch] of [[2,38],[3,42]])p.tracks.push({...drum,id:'track-drums-'+index,name:'D'+index,generatorSettings:{...drum.generatorSettings,pitch},editedPhrase:[{id:'shared-drum',midi:pitch,startBeat:0,durationBeats:1,velocity:90}]});await (${clearWorkspace})();sessionStorage.setItem('vibecomposer.project.v12',JSON.stringify(p));return true;})()`);
  await command('Page.reload');
  const initial=await evaluate(`(async()=>{${waitCode}await wait(()=>document.querySelector('.drum-label'));return {labels:document.querySelectorAll('.pitch-key').length,drums:document.querySelectorAll('.drum-label').length,arrangement:!!document.querySelector('vc-arrangement-overview canvas'),velocity:!!document.querySelector('.velocity-label')};})()`);
  assert.ok(initial.labels>=17);assert.equal(initial.drums,3);assert.equal(initial.arrangement,true);assert.equal(initial.velocity,false);
  const scrubTracks = await evaluate(`(() => {
    const tracks = JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).tracks;
    return ['bass', 'melody', 'drums'].map(role => tracks.find(track => track.role === role));
  })()`);
  const seekSelection = await evaluate(`(async()=>{${waitCode}
    const buttons=[...document.querySelectorAll('.track-group.drums .track-select')];
    buttons.at(-1).click();
    await wait(()=>buttons.at(-1).getAttribute('aria-pressed')==='true');
    const snapshot=()=>({track:[...document.querySelectorAll('.track-select[aria-pressed="true"]')].map(button=>button.textContent.trim()),
      inspector:document.querySelector('#part-inspector').textContent});
    const before=snapshot(),canvas=document.querySelector('vc-score-canvas canvas'),bounds=canvas.getBoundingClientRect();
    canvas.dispatchEvent(new MouseEvent('click',{bubbles:true,button:0,clientX:bounds.left+bounds.width*.7,clientY:bounds.top+2}));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return {before,after:snapshot()};
  })()`);
  assert.deepEqual(seekSelection.after,seekSelection.before,'seeking in empty score space preserves the selected drum track and inspector');
  assert.equal(await evaluate(`(async()=>{${waitCode}
    const press=key=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    const progress=document.querySelector('[aria-label="Song position"]');
    press('ArrowLeft'); await wait(()=>Number(progress.getAttribute('aria-valuenow'))===0);
    press('ArrowRight'); await wait(()=>Number(progress.getAttribute('aria-valuenow'))===100);
    const drums=[...document.querySelectorAll('.track-group.drums .track-select')];
    press('ArrowUp'); await wait(()=>drums.at(-2).getAttribute('aria-pressed')==='true');
    press('ArrowDown'); await wait(()=>drums.at(-1).getAttribute('aria-pressed')==='true');
    return true;
  })()`),true,'global arrows seek along the arrangement grid and move the selected track');
  const capture=async name=>{const png=await command('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.resolve(__dirname,'../.angular/'+name+'.png'),Buffer.from(png.data,'base64'));};
  await capture('unified-score');
  const fittedScroll = await evaluate(`(async()=>{
    const host=document.querySelector('vc-score-canvas'),v=host.querySelector('.vertical-scroll');
    const result=[];
    for(const height of ['', '700px','700.6px','701.4px']){
      host.style.height=height;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      result.push({height,overflow:getComputedStyle(v).overflowY,content:v.firstElementChild.getBoundingClientRect().height,viewport:v.getBoundingClientRect().height});
    }
    host.style.height='';await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return result;
  })()`);
  for(const row of fittedScroll){
    assert.equal(row.overflow,'hidden',JSON.stringify(row));
    assert.ok(row.content<=row.viewport,JSON.stringify(row));
  }
  const tooltip = await evaluate(`(async()=>{${waitCode}
    const canvas=document.querySelector('vc-score-canvas canvas'),c=canvas.getBoundingClientRect();
    const row=document.querySelector('.pitch-key:not(.drum-label)[data-midi="48"]').getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:c.left+5,clientY:row.top+row.height/2}));
    const tip=await wait(()=>document.querySelector('.note-tooltip'));
    const result={text:tip.textContent,color:getComputedStyle(tip.querySelector('strong')).color,native:canvas.title,
      fits:tip.getBoundingClientRect().right<=c.right,pointerEvents:getComputedStyle(tip).pointerEvents};
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    await wait(()=>!document.querySelector('.note-tooltip'));return result;
  })()`);
  assert.match(tooltip.text,/B1/);assert.match(tooltip.text,/C3 \[48\]/);assert.match(tooltip.text,/V90/);
  assert.match(tooltip.text,/Global edited phrase/);assert.equal(tooltip.native,'');assert.equal(tooltip.fits,true);assert.equal(tooltip.pointerEvents,'none');
  const scrollbars=await evaluate(`(async()=>{
    const canvas=document.querySelector('vc-score-canvas canvas'),h=document.querySelector('.horizontal-scroll'),v=document.querySelector('.vertical-scroll');
    const wheel=extra=>canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-350,clientX:canvas.getBoundingClientRect().left,clientY:canvas.getBoundingClientRect().top,...extra}));
    const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    await settle();
    const fit=h.scrollWidth<=h.clientWidth+1&&v.scrollHeight<=v.clientHeight+1;
    wheel({ctrlKey:true});wheel({altKey:true});await settle();
    const ranges=h.scrollWidth>h.clientWidth&&v.scrollHeight>v.clientHeight;
    const visible=v.offsetWidth-v.clientWidth>=6;
    wheel({shiftKey:true,deltaY:120});wheel({deltaY:80});await settle();
    const moved=h.scrollLeft>0&&v.scrollTop>0;
    h.scrollLeft=0;await settle();v.scrollTop=0;await settle();
    const reset=h.scrollLeft===0&&v.scrollTop===0;
    wheel({ctrlKey:true,deltaY:10000});wheel({altKey:true,deltaY:10000});await settle();
    const restored=h.scrollWidth<=h.clientWidth+1&&v.scrollHeight<=v.clientHeight+1;
    return {fit,ranges,visible,moved,reset,restored};
  })()`);
  assert.deepEqual(scrollbars,{fit:true,ranges:true,visible:true,moved:true,reset:true,restored:true},'native scrollbars are visible and track zoom and pan in both directions');
  await command('Page.reload');
  await evaluate(`(async()=>{${waitCode}await wait(()=>document.querySelector('.drum-label'));})()`);
  for (const panelLayout of ['compact','spacious']) {
    await evaluate(`(async()=>{${waitCode}
      document.querySelector('[aria-label="Settings"]').click();
      (await wait(()=>document.querySelector('[aria-label="Appearance General"]'))).click();
      await changeControl(await wait(()=>document.querySelector('[aria-label="Panel layout"]')), '${panelLayout}');
      document.querySelector('[aria-label="Close settings"]').click();
    })()`);
  for (const [width,height] of [[1601,766],[1600,766],[1600,765],[1400,906],[1400,905],[1401,905],[1280,800],[780,2160]]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    const layout=await evaluate(`(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const box=selector=>document.querySelector(selector).getBoundingClientRect();
      const canvas=box('vc-score-canvas canvas'), horizontal=box('.horizontal-scroll'), vertical=box('.vertical-scroll'), ruler=box('.score-ruler-viewport');
      const dock=box('.transport-dock');
      const h=document.querySelector('.horizontal-scroll'),v=document.querySelector('.vertical-scroll');
      if(document.querySelectorAll('.score-role-controls button').length!==5 || [...document.querySelectorAll('.score-role-controls button')].some(b=>b.textContent.trim()))throw Error('Expected five dot-only role buttons');
      if(parseFloat(getComputedStyle(document.querySelector('.score-panel')).paddingTop)!==3)throw Error('Expected compact score padding');
      return {panelRadius:parseFloat(getComputedStyle(document.querySelector('.score-panel')).borderTopLeftRadius),
        columnGap:parseFloat(getComputedStyle(document.querySelector('.workspace-canvas')).columnGap),
        expectedDockGap:parseFloat(getComputedStyle(document.querySelector('.workspace-canvas')).marginBottom),
        visible:getComputedStyle(document.querySelector('.score-role-controls')).display!=='none',
        scoreClearance:dock.top-box('.score-panel').bottom,dockBottom:dock.bottom,viewportHeight:innerHeight,
        topMargin:box('.app-frame').top,bottomMargin:innerHeight-dock.bottom,
        horizontalGap:horizontal.bottom-canvas.bottom-(h.offsetHeight-h.clientHeight),verticalGap:vertical.right-canvas.right-(v.offsetWidth-v.clientWidth),rulerGap:ruler.right-canvas.right};
    })()`);
    assert.equal(layout.visible,true,`role controls at ${width}x${height}`);
    assert.equal(layout.panelRadius===0,panelLayout==='compact','compact panels have square corners');
    assert.equal(layout.columnGap<=1,panelLayout==='compact','compact panels have minimal gaps');
    assert.ok(layout.scoreClearance>=-1,`transport does not cover score at ${width}x${height}: ${JSON.stringify(layout)}`);
    if(width>1050)assert.ok(Math.abs(layout.scoreClearance-layout.expectedDockGap)<=1,`score fills space above transport in ${panelLayout} at ${width}x${height}: ${JSON.stringify(layout)}`);
    assert.ok(layout.dockBottom<=layout.viewportHeight,`transport fits viewport at ${width}x${height}: ${JSON.stringify(layout)}`);
    assert.ok(Math.abs(layout.topMargin-layout.bottomMargin)<=1,`matching outer vertical margins in ${panelLayout} at ${width}x${height}: ${JSON.stringify(layout)}`);
    for(const key of ['horizontalGap','verticalGap','rulerGap'])assert.ok(Math.abs(layout[key])<=1,`${key} at ${width}x${height}: ${JSON.stringify(layout)}`);
  }
    await capture('unified-score-'+panelLayout);
  }
  await command('Emulation.setDeviceMetricsOverride',{width:1600,height:1100,deviceScaleFactor:1,mobile:false});
  await evaluate(`(async()=>{${waitCode}document.querySelector('.track-group.arpeggio .track-select').click();await wait(()=>document.querySelector('#part-inspector').dataset.controlRole==='arpeggio');})()`);
  const filters=await evaluate(`(async()=>{${waitCode}
    const role=document.querySelector('.score-role-controls [aria-label="Drums"]');
    const bassRole=document.querySelector('.score-role-controls [aria-label="Bass"]');
    const bassMute=document.querySelector('.track-group.bass .group-mix-controls .mute-toggle');
    const before=document.querySelector('vc-score-canvas canvas');
    const project=()=>sessionStorage.getItem('vibecomposer.project.v12');
    const original=project();
    const openScore=async()=>{
      document.querySelector('[aria-label="Settings"]').click();
      (await wait(()=>document.querySelector('.settings-sidebar [aria-label="Appearance Score"]'))).click();
      return await wait(()=>document.querySelector('[aria-label="Highlight audible"]'));
    };
    const shrink=()=>document.querySelector('[aria-label="Shrink piano roll to visible notes"]');
    const closeSettings=()=>document.querySelector('[aria-label="Close settings"]').click();
    const pitchRows=()=>JSON.stringify([...document.querySelectorAll('.pitch-key:not(.drum-label)')]
      .map(row=>[row.getAttribute('aria-description'),row.style.top,row.style.height]));
    const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const rowsAfter=async button=>{button.click();await settle();return pitchRows();};
    role.click();await wait(()=>!document.querySelector('.drum-label'));
    if (!(await openScore()).checked) throw Error('Highlight audible should default to on');
    if(shrink().checked)throw Error('Piano-roll shrinking should default to off');
    closeSettings();
    if(project()!==original)throw Error('Score preference changed mix');
    role.click();await wait(()=>document.querySelectorAll('.drum-label').length===3);
    const fullRows=pitchRows();
    if(await rowsAfter(bassRole)!==fullRows)throw Error('Hiding a pitched role changed the pitch rows with shrinking off');
    await rowsAfter(bassRole);
    if(await rowsAfter(bassMute)!==fullRows)throw Error('Muting a pitched role changed the pitch rows with shrinking off');
    await rowsAfter(bassMute);
    await openScore();shrink().click();closeSettings();
    const shrunkRows=await rowsAfter(bassRole);
    if(JSON.parse(shrunkRows).length>=JSON.parse(fullRows).length)throw Error('Hiding a pitched role should shrink the piano roll');
    if(await rowsAfter(bassRole)!==fullRows)throw Error('Restoring the role should restore the full pitch range');
    if(await rowsAfter(bassMute)!==shrunkRows)throw Error('Muting a pitched role should shrink the piano roll to the same range');
    await rowsAfter(bassMute);
    role.click();await wait(()=>!document.querySelector('.drum-label'));
    role.click();await wait(()=>document.querySelectorAll('.drum-label').length===3);
    const mute=document.querySelector('.track-group.drums .group-mix-controls .mute-toggle');
    mute.click();await wait(()=>!document.querySelector('.drum-label'));
    mute.click();await wait(()=>document.querySelectorAll('.drum-label').length===3);
    const solo=document.querySelector('.track-group.bass .group-mix-controls .solo-toggle');
    solo.click();await wait(()=>!document.querySelector('.drum-label'));
    const soloed=project();role.click();role.click();
    if(project()!==soloed)throw Error('Score role buttons changed Solo/Mute');
    solo.click();await wait(()=>document.querySelectorAll('.drum-label').length===3);
    (await openScore()).click();shrink().click();closeSettings();
    role.click();await wait(()=>!document.querySelector('.drum-label'));
    return document.querySelector('vc-score-canvas canvas')===before;
  })()`);assert.equal(filters,true);
  const overviewViewport=await evaluate(`(()=>{const canvas=document.querySelector('vc-score-canvas canvas');const c=canvas.getBoundingClientRect();canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-346.57,ctrlKey:true,clientX:c.left,clientY:c.top+10,bubbles:true,cancelable:true}));const content=document.querySelector('vc-score-canvas .horizontal-scroll > div');return content.style.width;})()`);
  const point=await evaluate(`(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const canvas=document.querySelector('vc-score-canvas canvas');canvas.scrollIntoView({block:'center'});const c=canvas.getBoundingClientRect(),key=document.querySelector('.pitch-key:not(.drum-label)[data-midi="48"]').getBoundingClientRect();return {x:c.left+c.width/32,y:key.top+key.height/2};})()`);
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
  const edit = await evaluate(`(async()=>{${waitCode}
    await wait(()=>selectedNoteCount()===1);
    const inspector = document.querySelector('#part-inspector');
    const groups = [...inspector.querySelectorAll(':scope > fieldset')];
    const [source, timing, recording, selection] = groups;
    const count = selection?.querySelector('.selected-note-count');
    const harmony = inspector.lastElementChild;
    return {
      arrangement: !!document.querySelector('vc-arrangement-overview canvas'),
      settings: !!document.querySelector('.part-settings-panel'),
      local: [...document.querySelectorAll('.score-display-header button')].some(button=>button.textContent==='✔Section'),
      noStepGrid: !document.querySelector('.drum-grid'),
      namedGroups: groups.map(group=>group.firstElementChild?.matches('legend') && group.firstElementChild.textContent.trim()).join('|')
        ==='Phrase source|Timing|Recording|Note actions',
      borderedGroups: groups.every(group=>{
        const style = getComputedStyle(group);
        return ['Top', 'Right', 'Bottom', 'Left'].every(side=>style['border'+side+'Width']==='1px');
      }),
      sourceAction: source?.querySelector('button')?.textContent.trim()==='Restore generated phrase',
      timingControls: !!timing?.querySelector('#phrase-grid + label[for="phrase-timing-grid"] + #phrase-timing-grid')
        && !!timing.querySelector('.phrase-timing-controls'),
      recordingControls: !!recording?.querySelector('vc-live-recording'),
      selectionSummary: count?.textContent.trim()==='1 note selected' && count===selection.lastElementChild
        && !!selection.querySelector('.phrase-actions'),
      harmonyLast: harmony?.matches('vc-phrase-harmony') && harmony.querySelector('legend')?.textContent.trim()==='Harmony',
      noHelpOrNoteFields: !inspector.querySelector('.phrase-help, #note-pitch, #note-start, #note-length, #note-velocity, .remove-note'),
    };
  })()`);
  for (const [check, passed] of Object.entries(edit)) assert.equal(passed, true, check);
  await capture('unified-score-edit');
  assert.equal(await evaluate(`(() => {
    const canvas = document.querySelector('vc-score-canvas canvas').getBoundingClientRect();
    return [22, 48, 98].every(midi => {
      const row = document.querySelector('.pitch-key:not(.drum-label)[data-midi="' + midi + '"]')?.getBoundingClientRect();
      return row && row.top >= canvas.top - 1 && row.bottom <= canvas.bottom + 1;
    });
  })()`), true, 'clicking a note fits the full phrase pitch range after the editor layout settles');
  assert.equal(await evaluate(`(() => {
    const inspector = document.querySelector('#part-inspector');
    const style = getComputedStyle(inspector);
    return inspector.dataset.controlRole === 'bass'
      && style.getPropertyValue('--accent-primary').trim() === style.getPropertyValue('--role-bass').trim();
  })()`), true, 'phrase inspector colors follow the edited bass track rather than the remembered arpeggio');
  assert.equal(await evaluate(`(async()=>{${waitCode}
    const canvas=document.querySelector('vc-score-canvas canvas'), bounds=canvas.getBoundingClientRect();
    const row=document.querySelector('.pitch-key:not(.drum-label)[data-midi="60"]').getBoundingClientRect();
    const position=document.querySelector('[aria-label="Song position"]');
    const before=Number(position.getAttribute('aria-valuenow'));
    const saved=sessionStorage.getItem('vibecomposer.project.v12');
    const point={bubbles:true,cancelable:true,button:0,pointerId:1,clientX:bounds.left+bounds.width*.63,clientY:row.top+row.height/2};
    canvas.dispatchEvent(new PointerEvent('pointerdown',point));
    canvas.dispatchEvent(new PointerEvent('pointerup',point));
    canvas.dispatchEvent(new MouseEvent('click',point));
    await wait(()=>Number(position.getAttribute('aria-valuenow'))!==before);
    return selectedNoteCount()===1
      && [...document.querySelectorAll('.score-display-header button')].find(b=>b.textContent==='✔Global').disabled
      && sessionStorage.getItem('vibecomposer.project.v12')===saved;
  })()`),true,'Plain left click on empty phrase grid seeks the global transport without changing the draft or selection');
  assert.equal(await evaluate(`(async()=>{${waitCode}
    const canvas=document.querySelector('vc-score-canvas canvas');
    if(document.activeElement!==canvas) throw Error('Phrase grid should have focus after seeking');
    const press=key=>canvas.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    const position=()=>Number(document.querySelector('[aria-label="Song position"]').getAttribute('aria-valuenow'));
    for(let i=0;i<4;i++) press('ArrowLeft');
    await wait(()=>position()===0);
    canvas.blur();
    canvas.focus();
    for(const percent of [25,50,75]){
      press('ArrowRight'); await wait(()=>position()===percent);
    }
    press('ArrowRight'); press('ArrowUp'); press('ArrowDown');
    await new Promise(requestAnimationFrame);
    return position()===75 && selectedNoteCount()===1 && document.querySelector('#part-inspector').dataset.controlRole==='bass';
  })()`),true,'horizontal arrows move by measure with pointer and keyboard focus while preserving the note selection');
  const placements=await evaluate(`(async()=>{${waitCode}
    const canvas=document.querySelector('vc-score-canvas canvas'),bounds=canvas.getBoundingClientRect();
    const row=document.querySelector('.pitch-key:not(.drum-label)[data-midi="60"]').getBoundingClientRect();
    const notes=[];
    const apply=()=>[...document.querySelectorAll('.score-display-header button')].find(b=>b.textContent==='✔Global');
    const existing = await readPhraseDraft();
    const point={bubbles:true,cancelable:true,button:0,pointerId:1,clientX:bounds.left+bounds.width*.637,clientY:row.top+row.height/2};
    for(const {modifiers,drag} of [
      {modifiers:{ctrlKey:true}}, {modifiers:{shiftKey:true}}, {modifiers:{ctrlKey:true},drag:true},
    ]){
      canvas.dispatchEvent(new PointerEvent('pointermove',{...point,...modifiers}));
      await new Promise(r=>requestAnimationFrame(r));
      if(!apply().disabled)throw Error('Hover must not edit the draft');
      canvas.dispatchEvent(new PointerEvent('pointerdown',{...point,...modifiers,buttons:1}));
      const release=drag ? {...point,clientX:point.clientX+bounds.width*.0413,shiftKey:true} : {...point,...modifiers};
      if(drag){
        canvas.dispatchEvent(new PointerEvent('pointermove',{...release,buttons:1}));
        await new Promise(requestAnimationFrame);
        if(!apply().disabled)throw Error('Dragging a new note must preview without editing the draft');
      }
      canvas.dispatchEvent(new PointerEvent('pointerup',release));
      await wait(()=>!apply().disabled);
      const placed = await waitForPhraseNote(note=>!existing.some(original=>original.startBeat===note.startBeat && original.midi===note.midi));
      notes.push({start:placed.startBeat,duration:placed.durationBeats,midi:placed.midi});
      canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
      await wait(()=>apply().disabled);
    }
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    return notes;
  })()`);
  const [snappedClick, freeClick, freeDrag]=placements;
  assert.ok(Math.abs(snappedClick.start*4-Math.round(snappedClick.start*4))<1e-8,'Ctrl placement snaps to the grid');
  assert.ok(Math.abs(freeClick.start*4-Math.round(freeClick.start*4))>1e-3,'Shift placement bypasses the grid');
  assert.equal(freeDrag.start,snappedClick.start,'Shift during the drag preserves the snapped placement start');
  assert.equal(freeDrag.midi,snappedClick.midi);
  assert.ok(freeDrag.duration>snappedClick.duration,'Dragging right lengthens the placed note');
  assert.ok(Math.abs(freeDrag.duration*4-Math.round(freeDrag.duration*4))>1e-3,'Shift during the drag bypasses duration snapping');
  assert.equal(await evaluate(`(async()=>{${waitCode}
    const canvas=document.querySelector('vc-score-canvas canvas');
    const press=(target,extra={})=>{const e=new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true,cancelable:true,...extra});target.dispatchEvent(e);return e.defaultPrevented;};
    if(!press(canvas))throw Error('Space must prevent scrolling');
    await wait(()=>document.querySelector('.transport-dock button[aria-label="Pause"]'));
    press(canvas,{repeat:true});
    if(!document.querySelector('.transport-dock button[aria-label="Pause"]'))throw Error('Held Space must not toggle again');
    if(press(document.querySelector('[aria-label="Generation seed"]')))throw Error('Field must keep Space');
    const pauseButton=document.querySelector('.transport-dock button[aria-label="Pause"]');
    if(press(pauseButton))throw Error('Button must keep Space activation: '+pauseButton.outerHTML);
    press(canvas);await wait(()=>document.querySelector('.transport-dock button[aria-label="Resume"]'));
    press(canvas);await wait(()=>document.querySelector('.transport-dock button[aria-label="Pause"]'));
    press(canvas);await wait(()=>document.querySelector('.transport-dock button[aria-label="Resume"]'));
    document.querySelector('[aria-label="Stop"]').click();
    return !!document.querySelector('#phrase-grid');
  })()`),true,'Space starts, pauses and resumes from the phrase grid while fields and buttons retain their Space behavior');
  const shortcuts = await evaluate(`(async()=>{${waitCode}
    if (document.querySelector('#phrase-grid').getAttribute("value") !== '0.25') throw Error('Initial grid does not match snapping');
    const key=(key,extra={})=>document.querySelector('vc-score-canvas canvas').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
    const apply=()=>[...document.querySelectorAll('.score-display-header button')].find(b=>b.textContent==='✔Global');
    if (!apply().disabled || apply().classList.contains('active')) throw Error('✔Global must be disabled when the draft is unchanged');
    const snap=document.querySelector('vc-select[aria-label="Harmony snapping"]');
    const recordingMode=document.querySelector('vc-select[aria-label="Recording mode"]');
    const recordingControls=recordingMode.closest('.recording-controls');
    const recordButton=recordingControls.querySelector('button');
    for (const [select, button] of [[snap, apply()], [recordingMode, recordButton]]) {
      const triggerStyle=getComputedStyle(select), buttonStyle=getComputedStyle(button);
      if (triggerStyle.fontSize!==buttonStyle.fontSize || triggerStyle.padding!==buttonStyle.padding) {
        throw Error(select.getAttribute('aria-label')+' must use the adjacent button spacing and type size');
      }
    }
    const originalMode=recordingMode.getAttribute('value');
    const [otherTracks, click, beatColumn, discardOnLoop]=['♫ Other Tracks','♪ Click','Beat Column','Discard on Loop'].map(label=>
      recordingControls.querySelector('button[aria-label="'+label+'"]'));
    for (const mode of ['count-in', 'armed']) {
      await changeControl(recordingMode,mode);
      await wait(()=>recordingMode.getAttribute('value')===mode);
      const bottom=Math.max(recordButton.getBoundingClientRect().bottom, recordingMode.getBoundingClientRect().bottom);
      const [first, second, third, nextRow]=[otherTracks, click, beatColumn, discardOnLoop].map(button=>button.getBoundingClientRect());
      if (first.top<=bottom || second.top!==first.top || third.top!==first.top || second.left<=first.right || third.left<=second.right) {
        throw Error('Other Tracks, Click and Beat Column must share a row in that order below recording mode in '+mode);
      }
      if (nextRow.top<=third.bottom) throw Error('The remaining recording controls must start on a new row in '+mode);
    }
    if (beatColumn.getAttribute('aria-pressed')!=='false') throw Error('Beat Column must default off');
    beatColumn.click();await wait(()=>beatColumn.getAttribute('aria-pressed')==='true');
    beatColumn.click();await wait(()=>beatColumn.getAttribute('aria-pressed')==='false');
    await changeControl(recordingMode,originalMode);
    if (snap.getAttribute('value') !== 'global' || !document.querySelector('.pitch-key.in-scale')) throw Error('Global snapping must start enabled and highlight rows');
    await changeControl(snap,'section');
    await wait(()=>snap.getAttribute('value')==='section');
    const dragPitch=(from,to)=>dragPhraseNote(phraseNotePoint(.5,from),phraseNotePoint(.5,to));
    dragPitch(48,49);
    await new Promise(r=>requestAnimationFrame(r));
    if (!(await readPhraseDraft()).some(note=>note.startBeat===0 && note.midi===48) || !apply().disabled) throw Error('Pitch drag must snap without creating an edit');
    await changeControl(snap,'off');await wait(()=>snap.getAttribute('value')==='off');
    if (document.querySelector('.pitch-key.in-scale')) throw Error('Scale highlight must turn off');
    dragPitch(48,49);
    await wait(()=>!apply().disabled && apply().classList.contains('active'));
    await waitForPhraseNote(note=>note.startBeat===0 && note.midi===49);
    key('z',{ctrlKey:true});await wait(()=>apply().disabled);await waitForPhraseNote(note=>note.startBeat===0 && note.midi===48);
    await changeControl(snap,'global');await wait(()=>snap.getAttribute('value')==='global');
    const oldShortcut=new KeyboardEvent('keydown',{key:'t',ctrlKey:true,bubbles:true,cancelable:true});
    document.querySelector('vc-score-canvas canvas').dispatchEvent(oldShortcut);
    if (oldShortcut.defaultPrevented || document.querySelector('#phrase-transpose')) throw Error('Ctrl+T must remain available to the browser');
    key('a',{ctrlKey:true});
    key('t',{shiftKey:true});
    const input=await wait(()=>{const field=document.querySelector('#phrase-transpose');return field && document.activeElement===field ? field : null;});
    input.value='12';input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    await waitForPhraseNote(note=>note.startBeat===0 && note.midi===60);
    key('z',{ctrlKey:true});await waitForPhraseNote(note=>note.startBeat===0 && note.midi===48);
    key('y',{ctrlKey:true});await waitForPhraseNote(note=>note.startBeat===0 && note.midi===60);
    key('z',{ctrlKey:true});await waitForPhraseNote(note=>note.startBeat===0 && note.midi===48);
    key('Delete');await wait(()=>selectedNoteCount()===0);
    key('z',{ctrlKey:true});await waitForPhraseNote(note=>note.startBeat===0 && note.midi===48);
    const field=document.querySelector('[aria-label="Generation seed"]');
    const typing=new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true,cancelable:true});field.dispatchEvent(typing);
    const persisted=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
    return {typingUnaffected:!typing.defaultPrevented,globalUntouched:persisted.tracks.find(t=>t.role==='bass').editedPhrase[0].midi===48,localUntouched:!persisted.arrangement[0].trackPhrases};
  })()`);
  assert.deepEqual(shortcuts,{typingUnaffected:true,globalUntouched:true,localUntouched:true});
  assert.equal(await evaluate(`(async()=>{${waitCode}
    const change = changeControl;
    const transpose=document.querySelector('[aria-label="Transpose in semitones"]');
    const pitch=value=>waitForPhraseNote(note=>note.startBeat===0 && note.midi===value);
    const apply=()=>[...document.querySelectorAll('.score-display-header button')].find(b=>b.textContent==='✔Global');
    const key=key=>document.querySelector('vc-score-canvas canvas').dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:true,bubbles:true,cancelable:true}));
    await change(transpose,'7');await pitch(55);
    await wait(()=>document.querySelector('.pitch-key:not(.drum-label)[data-midi="55"].in-scale'));
    if(!apply().disabled) throw Error('Transpose must update the roll and scale without dirtying the draft');
    dragPhraseNote(phraseNotePoint(.5,55),phraseNotePoint(.5,57));await wait(()=>!apply().disabled);
    await change(transpose,'-5');await pitch(45);
    key('z');await pitch(43);await wait(()=>apply().disabled);
    key('y');await pitch(45);await wait(()=>!apply().disabled);
    await change(transpose,'0');await pitch(50);
    key('z');await pitch(48);await wait(()=>apply().disabled);
    return true;
  })()`),true,'open phrase follows global transpose while preserving draft edits and history');
  const middleStart=await evaluate(`(()=>{const canvas=document.querySelector('vc-score-canvas canvas');const c=canvas.getBoundingClientRect();const row=document.querySelector('.pitch-key:not(.drum-label)[data-midi="48"]').getBoundingClientRect();const section=document.querySelector(".score-ruler-section").getBoundingClientRect();return {x:section.left+section.width/32,y:row.top+row.height/2};})()`);
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...middleStart,modifiers:1});
  await capture('velocity-hover');
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...middleStart,button:'left',modifiers:1,clickCount:1});
  const middleEnd={x:middleStart.x+100,y:middleStart.y-10};
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',...middleEnd,button:'left',buttons:1,modifiers:1});
  const velocityFeedback=await evaluate(`(async()=>{${waitCode}return await wait(()=>{const text=document.querySelector('.time-tooltip')?.textContent;return text?.startsWith('Velocity ')?text:null;});})()`);
  const velocityMatch=/^Velocity (\d+) \[\+(\d+)\]$/.exec(velocityFeedback);
  assert.ok(velocityMatch,'velocity drag displays its current value and positive change');
  assert.equal(Number(velocityMatch[1]),90+Number(velocityMatch[2]));
  await capture('velocity-drag-feedback');
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',...middleEnd,button:'left',modifiers:1,clickCount:1});
  const middleGuard=await evaluate(`(async()=>{await new Promise(r=>requestAnimationFrame(r));const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));return {editing:!!document.querySelector('#phrase-grid'),global:p.tracks.find(t=>t.role==='bass').editedPhrase[0].velocity,local:!!p.arrangement[0].trackPhrases};})()`);
  assert.deepEqual(middleGuard,{editing:true,global:90,local:false},'Velocity drag ending empty must not apply');
  const local=await evaluate(`(async()=>{${waitCode}
    const transpose=document.querySelector('[aria-label="Transpose in semitones"]');
    await changeControl(transpose, '7');
    const note=await waitForPhraseNote(note=>note.startBeat===0 && note.midi===55);
    await wait(()=>document.querySelector('.pitch-key[data-midi="55"]'));
    const from=phraseNotePoint(.5,55);
    dragPhraseNote(from,{...from,y:from.y+note.velocity-115},{altKey:true});
    await waitForPhraseNote(note=>note.startBeat===0 && note.velocity===115);
    [...document.querySelectorAll('.score-display-header button')].find(b=>b.textContent==='✔Section').click();
    await changeControl(transpose, '0');
    const p=await wait(()=>{const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));return p.arrangement[0].trackPhrases&&p.transposeSemitones===0?p:null;});
    return {global:p.tracks.find(t=>t.role==='bass').editedPhrase[0].velocity,local:p.arrangement[0].trackPhrases['track-bass-1'][0].velocity,pitch:p.arrangement[0].trackPhrases['track-bass-1'][0].midi};
  })()`);assert.deepEqual(local,{global:90,local:115,pitch:48});
  const restored=await evaluate(`(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return document.querySelector('vc-score-canvas .horizontal-scroll > div').style.width;})()`);
  assert.equal(restored,overviewViewport,'closing the editor restores the overview time zoom');
  const smart=await evaluate(`(async()=>{${waitCode}
    const read=()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
    // Let the gutter labels catch up with the restored overview before measuring the click target.
    const open=async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const canvas=document.querySelector('vc-score-canvas canvas'),c=canvas.getBoundingClientRect(),row=document.querySelector('.pitch-key:not(.drum-label)[data-midi="48"]').getBoundingClientRect();const point={bubbles:true,button:0,clientX:c.left+5,clientY:row.top+row.height/2};canvas.dispatchEvent(new PointerEvent('pointerdown',point));canvas.dispatchEvent(new MouseEvent('click',point));await wait(()=>selectedNoteCount()===1);};
    const exit=()=>{const canvas=document.querySelector('vc-score-canvas canvas'),c=canvas.getBoundingClientRect(),p={bubbles:true,cancelable:true,button:1,pointerId:7,clientX:c.left+c.width*.7,clientY:c.top+20};canvas.dispatchEvent(new PointerEvent('pointerdown',p));canvas.dispatchEvent(new PointerEvent('pointerup',p));canvas.dispatchEvent(new MouseEvent('auxclick',p));};
    await open();
    await waitForPhraseNote(note=>note.startBeat===0 && note.velocity===115);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const from=phraseNotePoint(.5,48);
    dragPhraseNote(from,{...from,y:from.y-4},{altKey:true});
    await waitForPhraseNote(note=>note.startBeat===0 && note.velocity===119);
    exit();
    await wait(()=>!document.querySelector('#phrase-grid'));
    await wait(()=>read().arrangement[0].trackPhrases['track-bass-1'][0].velocity===119);
    const local=read().arrangement[0].trackPhrases['track-bass-1'][0].velocity===119 && read().tracks.find(t=>t.role==='bass').editedPhrase[0].velocity===90;
    await open();const before=JSON.stringify(read());exit();await wait(()=>!document.querySelector('#phrase-grid'));
    return {local,unchanged:JSON.stringify(read())===before};
  })()`);assert.deepEqual(smart,{local:true,unchanged:true});
  await command('Page.reload');
  await evaluate(`(async()=>{${waitCode}await wait(()=>document.querySelector('.score-role-controls'));document.querySelector('.score-role-controls [aria-label="Drums"]').click();await wait(()=>!document.querySelector('.drum-label'));document.querySelector('.score-role-controls [aria-label="Drums"]').click();await wait(()=>document.querySelector('.drum-label'));})()`);
  const drumPoint=await evaluate(`(()=>{const canvas=document.querySelector('vc-score-canvas canvas');canvas.scrollIntoView({block:'center'});const c=canvas.getBoundingClientRect(),key=[...document.querySelectorAll('.drum-label')].find(row=>row.textContent.trim().toUpperCase().startsWith('KICK')).getBoundingClientRect();return {x:c.left+c.width/32,y:key.top+key.height/2};})()`);
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...drumPoint,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',...drumPoint,button:'left',clickCount:1});
  await capture('unified-drums-unselected');
  const editingDrumPoint=await evaluate(`(async()=>{${waitCode}await wait(()=>selectedNoteCount()===1);if(document.querySelectorAll('.drum-label').length!==3)throw Error('All drum rows must be visible');const canvas=document.querySelector('vc-score-canvas canvas');canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true,cancelable:true}));await wait(()=>selectedNoteCount()===3);const c=canvas.getBoundingClientRect(),row=[...document.querySelectorAll('.drum-label')].find(row=>row.textContent.trim().toUpperCase().startsWith('KICK')).getBoundingClientRect();const section=document.querySelector(".score-ruler-section").getBoundingClientRect();return {x:section.left+section.width/32,y:row.top+row.height/2};})()`);
  await capture('unified-drums-edit');
  assert.equal(await evaluate(`(async()=>{${waitCode}
    const transpose=document.querySelector('[aria-label="Transpose in semitones"]');
    const notes=JSON.stringify(await readPhraseDraft());
    await changeControl(transpose, '7');
    await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).transposeSemitones===7);
    const unchanged=JSON.stringify(await readPhraseDraft())===notes
      && [...document.querySelectorAll('.score-display-header button')].find(b=>b.textContent==='✔Global').disabled;
    await changeControl(transpose, '0');
    await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).transposeSemitones===0);
    return unchanged;
  })()`),true,'global transpose leaves drum drafts unchanged');
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...editingDrumPoint,button:'left',modifiers:1,clickCount:1});
  await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:editingDrumPoint.x,y:editingDrumPoint.y-11,button:'left',buttons:1,modifiers:1});
  await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:editingDrumPoint.x,y:editingDrumPoint.y-11,button:'left',modifiers:1,clickCount:1});
  const empty=await evaluate(`(()=>{const c=document.querySelector('vc-score-canvas canvas').getBoundingClientRect();return {x:c.left+c.width*.7,y:c.top+20};})()`);
  await command('Input.dispatchMouseEvent',{type:'mousePressed',...empty,button:'middle',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',...empty,button:'middle',modifiers:1,clickCount:1});
  const globalDrum=await evaluate(`(async()=>{${waitCode}return await wait(()=>{const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));return p.tracks.filter(t=>t.role==='drums').every(t=>t.phraseEdits?.at(-1).notes[0].velocity===101);});})()`);assert.equal(globalDrum,true);
  for (const width of [1024,780]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});
    const layout=await evaluate(`(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const score=document.querySelector('vc-score-canvas canvas');score.scrollIntoView({block:'center'});const box=score.getBoundingClientRect();return {width:box.width,height:box.height,fits:document.documentElement.scrollWidth<=innerWidth+1};})()`);
    assert.ok(layout.width>0 && layout.height>0);assert.equal(layout.fits,true,'workspace fits at '+width+'px');
    await capture('unified-score-'+width);
  }
  // Preserve touch zoom coverage on a supported landscape viewport.
  await command('Emulation.setDeviceMetricsOverride',{width:1024,height:768,deviceScaleFactor:2,mobile:false});
  await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  await evaluate(`(async()=>{${waitCode}[...document.querySelectorAll('#part-inspector button')].find(b=>b.textContent.trim().startsWith('Edit notes')).click();await wait(()=>document.querySelector('#phrase-grid'));})()`);
  const touchCanvas=await evaluate(`(async()=>{await new Promise(r=>setTimeout(r,400));const canvas=document.querySelector('vc-score-canvas canvas');canvas.scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(r));const c=canvas.getBoundingClientRect();return {x:c.left+c.width/2,y:c.top+c.height/2,height:c.height,width:c.width,range:parseFloat(document.querySelector('vc-score-canvas .horizontal-scroll > div').style.width),project:sessionStorage.getItem('vibecomposer.project.v12'),notes:selectedNoteCount()};})()`);
  assert.ok(touchCanvas.height>100 && touchCanvas.height<=640,'landscape canvas height is bounded');
  const touch=async(type,distance)=>command('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{id:1,x:touchCanvas.x-distance/2,y:touchCanvas.y},{id:2,x:touchCanvas.x+distance/2,y:touchCanvas.y}]});
  await touch('touchStart',40);await touch('touchMove',80);await touch('touchMove',120);await touch('touchEnd',0);
  const zoomed=await evaluate(`({range:parseFloat(document.querySelector('vc-score-canvas .horizontal-scroll > div').style.width),height:document.querySelector('vc-score-canvas canvas').getBoundingClientRect().height})`);
  assert.ok(zoomed.range>touchCanvas.range*1.5,'pinch apart zooms into the phrase');
  await touch('touchStart',120);await touch('touchMove',80);await touch('touchMove',40);await touch('touchEnd',0);
  const zoomOut=await evaluate(`({range:parseFloat(document.querySelector('vc-score-canvas .horizontal-scroll > div').style.width),height:document.querySelector('vc-score-canvas canvas').getBoundingClientRect().height,project:sessionStorage.getItem('vibecomposer.project.v12'),notes:selectedNoteCount()})`);
  assert.ok(zoomOut.range<zoomed.range*.75,'pinch together zooms out');
  assert.ok(Math.abs(zoomOut.height-touchCanvas.height)<=1,'canvas does not grow during rendering');
  assert.equal(zoomOut.project,touchCanvas.project,'pinching does not commit note edits');
  assert.equal(zoomOut.notes,touchCanvas.notes,'pinching does not add notes');
  await command('Emulation.setTouchEmulationEnabled',{enabled:false});
  await command('Emulation.setDeviceMetricsOverride',{width:1600,height:1100,deviceScaleFactor:1,mobile:false});
  await evaluate(`(async()=>{
    window.dispatchEvent(new Event('pagehide')); // Flush before replacing the saved fixture.
    const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
    p.scale='major';p.transposeSemitones=2;p.progression=[1,4];delete p.progressionChords;
    const bass=p.tracks.find(t=>t.role==='bass');
    const base={...p.arrangement[0],measures:2};
    delete base.trackPhrases;delete base.trackPartOverrides;delete base.rolePartOverrides;
    delete base.chordDegrees;delete base.customChords;delete base.customDurations;delete base.context;
    delete base.useMelodyHarmony;delete base.generatedTrackIds;
    p.arrangement=[base,{...base,id:'section-harmony',chordDegrees:[2,5],customDurations:[2,6],generatedTrackIds:[bass.id]}];
    await (${clearWorkspace})();sessionStorage.setItem('vibecomposer.project.v12',JSON.stringify(p));
  })()`);
  await command('Page.reload');
  const harmonyHeader=await evaluate(`(async()=>{${waitCode}
    await wait(()=>document.querySelectorAll('.score-chord-slot').length===4);
    await wait(()=>document.querySelector('vc-score-canvas canvas'));
    const slots=[...document.querySelectorAll('.score-chord-slot')];
    return {labels:slots.map(s=>s.querySelector('.score-chord-label').textContent),
      beats:slots.map(s=>[+s.dataset.startBeat,+s.dataset.endBeat]),
      measures:[...document.querySelectorAll('.measure-range')].map(s=>s.textContent),
      leftAligned:slots.every(s=>Math.abs(s.querySelector('.score-chord-label').getBoundingClientRect().left-s.getBoundingClientRect().left-4)<.1),
      rightAligned:[...document.querySelectorAll('.score-section-measure')].every(s=>Math.abs(s.parentElement.getBoundingClientRect().right-s.getBoundingClientRect().right-4)<.1),
      ratio:slots[3].getBoundingClientRect().width/slots[2].getBoundingClientRect().width,
      colors:slots.map(s=>getComputedStyle(s.querySelector('.score-chord-label')).color)};
  })()`);
  assert.deepEqual(harmonyHeader.labels,['D','G','Em','A']);
  assert.deepEqual(harmonyHeader.beats,[[0,4],[4,8],[8,10],[10,16]]);
  assert.deepEqual(harmonyHeader.measures,['01–02','03–04']);assert.ok(Math.abs(harmonyHeader.ratio-3)<.02);
  assert.equal(harmonyHeader.leftAligned,true);assert.equal(harmonyHeader.rightAligned,true);
  assert.notEqual(harmonyHeader.colors[0],harmonyHeader.colors[2]);
  const independentLabels=await evaluate(`(async()=>{${waitCode}
    const labels=[...document.querySelectorAll('.score-ruler-section:first-of-type .score-chord-label')];
    const label=labels[0],name=label.querySelector('.score-chord-name'),original=name.textContent;
    name.textContent='Dmaj13'.repeat(30);
    await wait(()=>label.classList.contains('chord-clipped'));
    const result={short:getComputedStyle(label,'::after').content,
      neighborVisible:labels.slice(1).every(other=>!other.classList.contains('chord-clipped')&&getComputedStyle(other).visibility==='visible')};
    name.textContent=original;
    await wait(()=>!label.classList.contains('chord-clipped'));
    return result;
  })()`);
  assert.equal(independentLabels.short,'"D..."');assert.equal(independentLabels.neighborVisible,true);
  const measureFallback=await evaluate(`(async()=>{${waitCode}
    const section=document.querySelector('.score-ruler-section'),slot=section.querySelector('.score-chord-slot:last-of-type');
    const label=slot.querySelector('.score-chord-label'),range=slot.querySelector('.measure-range'),end=slot.querySelector('.measure-end');
    const sectionStyle=section.style.cssText,slotStyle=slot.style.cssText;
    const resize=width=>{section.style.width=width+'px';slot.style.left='0px';slot.style.width=width+'px';};
    resize(label.offsetWidth+end.offsetWidth+17);
    await wait(()=>section.classList.contains('measures-compact'));
    const compact=getComputedStyle(range).visibility==='hidden'&&getComputedStyle(end).visibility==='visible'
      &&end.textContent==='02'&&getComputedStyle(label).visibility==='visible';
    resize(label.offsetWidth+range.offsetWidth+20);
    await wait(()=>!section.classList.contains('measures-compact'));
    const expanded=getComputedStyle(range).visibility==='visible'&&getComputedStyle(end).visibility==='hidden';
    section.style.cssText=sectionStyle;slot.style.cssText=slotStyle;
    return {compact,expanded};
  })()`);
  assert.deepEqual(measureFallback,{compact:true,expanded:true});
  const harmonyTooltip=await evaluate(`(async()=>{${waitCode}
    for(const name of ['Melody','Chords','Arps','Drums']){
      const b=document.querySelector('.score-role-controls [aria-label="'+name+'"]');
      if(b.getAttribute('aria-pressed')==='true')b.click();
    }
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const canvas=document.querySelector('vc-score-canvas canvas'),c=canvas.getBoundingClientRect();
    for(const fraction of [.505,.52,.55,.6])for(const row of document.querySelectorAll('.pitch-key')){
      const box=row.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:c.left+c.width*fraction,clientY:box.top+box.height/2}));
      await new Promise(r=>requestAnimationFrame(r));
      const text=document.querySelector('.note-tooltip')?.textContent;
      if(text?.includes('Global track [Section harmony]')){
        const tip=document.querySelector('.note-tooltip'),source=tip.querySelector('.note-tooltip-source'),track=tip.querySelector('.note-tooltip-track');
        const s=source.getBoundingClientRect(),t=track.getBoundingClientRect();
        return {text,source:source.textContent,trackBelow:t.top>=s.bottom,trackLast:tip.lastElementChild===track,
          sourceFits:source.scrollWidth<=source.clientWidth&&s.height<20};
      }
    }
    throw Error('No generated bass note showed the section harmony source');
  })()`);
  assert.match(harmonyTooltip.source,/Global track \[Section harmony\] \[Section rhythm\]/);
  assert.equal(harmonyTooltip.trackBelow,true);assert.equal(harmonyTooltip.trackLast,true);assert.equal(harmonyTooltip.sourceFits,true);
  await capture('section-harmony-headers');
  const scoreSettings=await evaluate(`(async()=>{${waitCode}
    const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text||b.getAttribute('aria-label')===text);
    button('Settings').click();(await wait(()=>button('Score'))).click();
    const toggle=await wait(()=>document.querySelector('[aria-label="Chord-based grid subdivisions"]'));
    const defaultOff=!toggle.checked;toggle.click();
    await wait(async()=>(await (${readSetting})('vibecomposer.ui-preferences.v1'))?.scoreChordGrid===true);
    button('Close settings').click();
    return {defaultOff,saved:(await (${readSetting})('vibecomposer.ui-preferences.v1')).scoreChordGrid,
      border:getComputedStyle(document.querySelector('.score-chord-label')).borderTopWidth,
      sectionSeparator:getComputedStyle(document.querySelector('.score-header-separator.section-end')).width,
      chordSeparator:getComputedStyle(document.querySelector('.score-header-separator')).width};
  })()`);
  assert.deepEqual(scoreSettings,{defaultOff:true,saved:true,border:'0px',sectionSeparator:'1px',chordSeparator:'1px'});
  for(const width of [1600,1023,781]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
    const alignment=await evaluate(`(async()=>{${waitCode}
      const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      await settle();
      const canvas=document.querySelector('vc-score-canvas canvas'),h=document.querySelector('.horizontal-scroll');
      const check=()=>{
        const bounds=canvas.getBoundingClientRect(),content=parseFloat(document.querySelector('.horizontal-scroll > div').style.width);
        return [...document.querySelectorAll('.score-header-separator')].map(line=>{
          const expected=Math.floor(+line.dataset.beat/16*content-h.scrollLeft);
          return Math.abs(line.getBoundingClientRect().left-bounds.left-expected);
        });
      };
      const c=canvas.getBoundingClientRect();
      const wheel=deltaY=>canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY,clientX:c.left,clientY:c.top}));
      wheel(10000);await settle();const fit=check();
      wheel(-350);await settle();h.scrollLeft=37;await settle();const zoomed=check();
      wheel(10000);await settle();
      return {fit,zoomed};
    })()`);
    assert.ok([...alignment.fit,...alignment.zoomed].every(error=>error<.02),'pixel-aligned separators at '+width+'px: '+JSON.stringify(alignment));
  }
  await command('Emulation.setDeviceMetricsOverride',{width:1600,height:1100,deviceScaleFactor:1,mobile:false});
  await evaluate(`(async()=>{
    window.dispatchEvent(new Event('pagehide')); // Flush before replacing the saved fixture.
    const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
    p.arrangement=[{...p.arrangement[0],measures:1,customDurations:[.25],chordDegrees:[1]},p.arrangement[1]];
    await (${clearWorkspace})();sessionStorage.setItem('vibecomposer.project.v12',JSON.stringify(p));
  })()`);
  await command('Page.reload');
  const shortSection=await evaluate(`(async()=>{${waitCode}
    const section=await wait(()=>document.querySelector('.score-ruler-section:has(.chord-clipped)'));
    const label=section.querySelector('.score-chord-label');
    const initial={hidden:label.classList.contains('chord-clipped'),measure:section.querySelector('.measure-end').textContent,
      separator:getComputedStyle(section.querySelector('.score-header-separator')).backgroundColor,
      saved:(await (${readSetting})('vibecomposer.ui-preferences.v1')).scoreChordGrid};
    const canvas=await wait(()=>document.querySelector('vc-score-canvas canvas')),c=canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:true,deltaY:-1000,clientX:c.left,clientY:c.top}));
    await wait(()=>!label.classList.contains('chord-clipped'));
    return {...initial,reappeared:getComputedStyle(label).visibility==='visible'};
  })()`);
  assert.equal(shortSection.hidden,true);assert.equal(shortSection.measure,'01');assert.equal(shortSection.saved,true);
  assert.equal(shortSection.reappeared,true);assert.notEqual(shortSection.separator,'rgba(0, 0, 0, 0)');
  await capture('score-chord-grid-short-sections');
  for (const scope of ['Section','Global']) {
  const scoreAddition=await evaluate(`(async()=>{${waitCode}
    const canvas=document.querySelector('vc-score-canvas canvas'),bounds=canvas.getBoundingClientRect();
    const before=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).tracks.length;
    canvas.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:bounds.left+bounds.width*.7,clientY:bounds.top+2}));
    const menu=await wait(()=>document.querySelector('.cdk-overlay-container [role="menu"]'));
    const items=[...menu.querySelectorAll('[role="menuitem"]')];
    const labels=items.map(item=>item.querySelector('span').textContent.trim());
    items.find(item=>item.querySelector('span').textContent.trim()==='Bass').click();
    const submenu=await wait(()=>[...document.querySelectorAll('.cdk-overlay-container [role="menu"]')].find(m=>[...m.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent.trim()==='Section')));
    const choices=[...submenu.querySelectorAll('[role="menuitem"]')];
    if(choices.map(item=>item.textContent.trim()).join(',')!=='Section,Global')throw Error('Expected scope choices');
    choices.find(item=>item.textContent.trim()==='${scope}').click();
    const project=await wait(()=>{const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));return p.tracks.length===before+1?p:null;});
    const track=project.tracks.at(-1),number=project.tracks.filter(t=>t.role==='bass').length;
    const present=project.arrangement.filter(s=>Array.isArray(s.trackPresence.bass)?s.trackPresence.bass.includes(number):s.trackPresence[track.id]);
    return {labels,role:track.role,present:present.length,total:project.arrangement.length,rerolls:project.trackRerollCounts.bass};
  })()`);
  assert.deepEqual(scoreAddition.labels,['Melody','Chords','Arpeggio','Bass','Drums']);
  assert.equal(scoreAddition.role,'bass');assert.equal(scoreAddition.present,scope==='Section'?1:scoreAddition.total);
  assert.ok(scoreAddition.rerolls>0);
  }
  for (const action of ['From Section 1 [VERSE1]','From All Sections','Track']) {
    await evaluate(`(async()=>{
      window.dispatchEvent(new Event('pagehide')); // Flush before replacing the saved fixture.
      const p=JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
      p.transposeSemitones=0;
      p.tracks=[p.tracks.find(t=>t.role==='bass'),p.tracks.find(t=>t.role==='melody')];
      p.tracks.forEach(t=>{t.editedPhrase=[{id:t.id+'-menu',midi:t.role==='bass'?48:60,startBeat:0,durationBeats:1,velocity:90}];delete t.phraseEdits;});
      p.arrangement=['menu-a','menu-b'].map(id=>({id,type:'VERSE1',measures:1,trackPresence:Object.fromEntries(p.tracks.map(t=>[t.id,true]))}));
      await (${clearWorkspace})();sessionStorage.setItem('vibecomposer.project.v12',JSON.stringify(p));
    })()`);
    await command('Page.reload');
    const removal=await evaluate(`(async()=>{${waitCode}
      const canvas=await wait(()=>document.querySelector('vc-score-canvas canvas'));
      await wait(()=>document.querySelector('.pitch-key:not(.drum-label)[data-midi="48"]'));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const c=canvas.getBoundingClientRect(),row=document.querySelector('.pitch-key:not(.drum-label)[data-midi="48"]').getBoundingClientRect();
      const point={bubbles:true,cancelable:true,clientX:c.left+c.width/16,clientY:row.top+row.height/2};
      canvas.dispatchEvent(new PointerEvent('pointerdown',{...point,button:1}));
      await new Promise(r=>requestAnimationFrame(r));
      if(document.querySelector('#phrase-grid'))throw Error('MMB must select parameters for manual notes');
      if(!document.querySelector('#part-inspector').textContent.includes('Bass'))throw Error('Expected Bass parameters');
      const read=()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
      const before=read(),trackId=before.tracks.find(t=>t.role==='bass').id;
      canvas.dispatchEvent(new MouseEvent('contextmenu',{...point,button:2}));
      const remove=await wait(()=>[...document.querySelectorAll('.cdk-overlay-container [role="menuitem"]')].find(b=>b.querySelector('span')?.textContent.trim()==='Remove'));
      remove.click();
      const options=await wait(()=>{const items=[...document.querySelectorAll('.cdk-overlay-container [role="menuitem"]')].filter(b=>['From Section 1 [VERSE1]','From All Sections','Track'].includes(b.textContent.trim()));return items.length===3?items:null;});
      options.find(b=>b.textContent.trim()==='${action}').click();
      const present=s=>Array.isArray(s.trackPresence.bass)?s.trackPresence.bass.includes(1):s.trackPresence[trackId];
      await wait(()=>{
        const project=read();
        if('${action}'==='Track')return !project.tracks.some(t=>t.id===trackId);
        return project.arrangement.every((section,index)=>!!present(section)===('${action}'==='From Section 1 [VERSE1]'&&index===1));
      });
      const after=read();
      return {removed:!after.tracks.some(t=>t.id===trackId),presence:after.arrangement.map(s=>!!present(s))};
    })()`);
    assert.deepEqual(removal,action==='Track'?{removed:true,presence:[false,false]}:
      {removed:false,presence:action==='From Section 1 [VERSE1]'?[false,true]:[false,false]});
  }
  await evaluate(`(async () => {
    window.dispatchEvent(new Event('pagehide'));
    const project = JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
    project.transposeSemitones = 0;
    project.progression = [1, 5, 6, 4];
    delete project.progressionChords;
    const [bass, melody, drum] = ${JSON.stringify(scrubTracks)};
    project.tracks = [
      bass, melody, drum,
      {...drum, id: 'scrub-drums', name: 'Scrub drums', generatorSettings: {...drum.generatorSettings, pitch: 70 }},
    ];
    for (const [track, notes] of [
      [project.tracks[0], [[48, 0], [54, 4.125], [36, 13], [64, 13]]],
      [project.tracks[1], [[55, 8.125]]],
      [project.tracks[2], [[36, 10.125]]],
      [project.tracks[3], [[70, 14]]],
    ]) {
      track.editedPhrase = notes.map(([midi, startBeat], index) =>
        ({ id: track.id + '-' + index, midi, startBeat, durationBeats: 0.5, velocity: 90 }));
      delete track.phraseEdits;
    }
    project.arrangement = [{ id: 'scrub', type: 'VERSE1', measures: 4,
      trackPresence: Object.fromEntries(project.tracks.map(track => [track.id, true])) }];
    await (${clearWorkspace})();
    sessionStorage.setItem('vibecomposer.project.v12', JSON.stringify(project));
  })()`);
  await command('Page.reload');
  await evaluate(`(async () => { ${waitCode}
    (await wait(() => document.querySelector('.track-group.bass .track-select'))).click();
    (await wait(() => [...document.querySelectorAll('#part-inspector button')].find(button => button.textContent.trim().startsWith('Edit notes')))).click();
    await wait(() => document.querySelector('#phrase-grid'));
    const roles = [...document.querySelectorAll('.score-role-controls button')];
    if (roles.length !== 5) throw Error('All five role dots must remain available while editing');
    const role = name => roles.find(button => button.getAttribute('aria-label') === name);
    const drumsVisible = () => !!document.querySelector('.drum-label');
    const middleClick = button => button.dispatchEvent(new MouseEvent('auxclick', {
      button: 1, bubbles: true, cancelable: true,
    }));
    await wait(drumsVisible);
    role('Drums').click();
    await wait(() => !drumsVisible());
    role('Drums').click();
    await wait(drumsVisible);
    middleClick(role('Melody'));
    await wait(() => !drumsVisible() && roles.every(button =>
      button.getAttribute('aria-pressed') === String(button === role('Melody'))));
    middleClick(role('Melody'));
    await wait(drumsVisible);
    // Keep Bass off through the draft selection and editing checks below.
    role('Bass').click();
    await wait(() => role('Bass').getAttribute('aria-pressed') === 'false');

    const setGhosts = async enabled => {
      document.querySelector('[aria-label="Settings"]').click();
      (await wait(() => document.querySelector('[aria-label="Appearance Score"]'))).click();
      const toggle = await wait(() => document.querySelector('[aria-label="Ghost notes from other tracks"]'));
      if (toggle.checked !== enabled) toggle.click();
      document.querySelector('[aria-label="Close settings"]').click();
      await wait(() => !!document.querySelector('.drum-label') === enabled);
    };
    window.scrubGhosts = setGhosts;
    await setGhosts(false);
  })()`);
  const percentPerBeat = await evaluate(`(async () => {
    const slider = document.querySelector('[aria-label="Song position"]');
    for (const key of ['Home', 'ArrowRight']) {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }
    await new Promise(resolve => requestAnimationFrame(resolve));
    return Number(slider.getAttribute('aria-valuenow'));
  })()`);
  const dragPlayhead = async (beat, pitch, expected) => {
    const points = await evaluate(`(() => {
      const section = document.querySelector('.score-ruler-section');
      const bounds = section.getBoundingClientRect();
      const lastSlot = [...section.querySelectorAll('.score-chord-slot')].at(-1);
      const pixelsPerBeat = bounds.width / Number(lastSlot.dataset.endBeat);
      const row = document.querySelector(${JSON.stringify(pitch === 'drum' ? '.drum-label' : '.pitch-key:not(.drum-label)[data-midi="' + pitch + '"]')}).getBoundingClientRect();
      const y = row.top + row.height / 2;
      return { from: { x: bounds.left + 2 * pixelsPerBeat, y }, to: { x: bounds.left + ${beat} * pixelsPerBeat, y } };
    })()`);
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...points.from, button: 'left', buttons: 1, clickCount: 1 });
    try {
      await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...points.to, button: 'left', buttons: 1 });
      const percent = await evaluate(`(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const slider = document.querySelector('[aria-label="Song position"]');
        return Number(slider.getAttribute('aria-valuenow'));
      })()`);
      assert.ok(Math.abs(percent - expected * percentPerBeat) < 1e-8,
        `drag to beat ${beat} at pitch ${pitch} snapped to ${percent / percentPerBeat}, expected ${expected}`);
    } finally {
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...points.to, button: 'left', buttons: 0, clickCount: 1 });
    }
  };
  await dragPlayhead(6.31, 48, 6.25);
  await dragPlayhead(4.20, 48, 4.125); // Exactly six semitones away.
  await dragPlayhead(4.20, 47, 4.25);
  await dragPlayhead(8.20, 53, 8.25);
  await evaluate('window.scrubGhosts(true)');
  await dragPlayhead(8.20, 53, 8.125);
  await dragPlayhead(10.20, 36, 10.25);
  await dragPlayhead(10.20, 'drum', 10.125); // The other drum row can latch to MIDI 36.
  assert.equal(await evaluate(`[...document.querySelectorAll('.score-display-header button')]
    .find(button => button.textContent === '✔Global').disabled`), true, 'dragging the playhead leaves the phrase draft clean');

  const timingControls = await evaluate(`(async () => { ${waitCode}
    const knob = label => document.querySelector('input[aria-label="' + label + '"]');
    const swing = knob('Swing'), quantize = knob('Quantize');
    const grid = document.querySelector('#phrase-timing-grid');
    const applySwing = document.querySelector('button[aria-label="Apply swing"]');
    const applyQuantize = document.querySelector('button[aria-label="Apply quantize"]');
    const defaults = [swing.value, quantize.value, grid.textContent.trim()];
    const disabled = [swing, quantize, applySwing, applyQuantize].every(control => control.disabled);
    const inspectorButtons = [...document.querySelectorAll('#part-inspector button')];
    const start = beat => waitForPhraseNote(note => note.midi === 48 && note.startBeat === beat);
    // Swing operates on the offbeat, so move the first note there on the score.
    dragPhraseNote(phraseNotePoint(.25,48),phraseNotePoint(.75,48));
    await start(.5);
    inspectorButtons.find(button => button.textContent.trim() === 'Select all').click();
    await wait(() => [swing, quantize, applySwing, applyQuantize].every(control => !control.disabled));
    await changeControl(swing, '75');
    await wait(() => swing.getAttribute('aria-valuetext') === '75%');
    const beforeApply = (await start(.5)).startBeat;
    applySwing.click();
    await start(.75);
    await changeControl(quantize, '25');
    await wait(() => quantize.getAttribute('aria-valuetext') === '25%');
    applyQuantize.click();
    await start(.8125);
    await changeControl(grid, '0.25');
    await changeControl(quantize, '100');
    await wait(() => quantize.getAttribute('aria-valuetext') === '100%');
    applyQuantize.click();
    await start(.75);
    const undo = [...document.querySelectorAll('.score-display-header button')]
      .find(button => button.textContent.trim() === 'Undo');
    for (const beat of [.8125, .75, .5]) {
      undo.click();
      await start(beat);
    }
    undo.click();
    await wait(() => undo.disabled);
    return { defaults, disabled, beforeApply, drawingGrid: document.querySelector('#phrase-grid').textContent.trim() };
  })()`);
  assert.deepEqual(timingControls, { defaults: ['50', '100', '1/8 note'], disabled: true, beforeApply: .5, drawingGrid: '0.25' });

  const scalePoints = await evaluate(`(async () => { ${waitCode}
    const canvas = document.querySelector('vc-score-canvas canvas');
    canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
    await wait(()=>selectedNoteCount()===4);
    const section = document.querySelector('.score-ruler-section');
    const bounds = section.getBoundingClientRect();
    const lastSlot = [...section.querySelectorAll('.score-chord-slot')].at(-1);
    const pixelsPerBeat = bounds.width / Number(lastSlot.dataset.endBeat);
    const pitchCenter = midi => {
      const row = document.querySelector('.pitch-key:not(.drum-label)[data-midi="' + midi + '"]').getBoundingClientRect();
      return row.top + row.height / 2;
    };
    const x = bounds.left + 2;
    return { from: { x, y: pitchCenter(48) }, to: { x: x + 8.17 * pixelsPerBeat, y: pitchCenter(53) } };
  })()`);
  const readScaleTooltip = `document.querySelector('.time-tooltip')?.textContent.trim()`;
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...scalePoints.from, button: 'left', buttons: 1, modifiers: 10, clickCount: 1 });
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...scalePoints.to, button: 'left', buttons: 1, modifiers: 10 });
  const freePreview = await evaluate(`(async () => { ${waitCode} return wait(() => {
    const text = ${readScaleTooltip};
    return text?.startsWith('Start 03:1.') ? text : null;
  }); })()`);
  assert.equal(await evaluate(`(async()=> (await readPhraseDraft()).find(note=>note.midi===48).startBeat)()`), 0, 'the draft stays unchanged during the preview');
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', modifiers: 2 });
  await evaluate(`(async () => { ${waitCode} return wait(() => {
    const text = ${readScaleTooltip};
    return text?.startsWith('Start 03:1.') && text !== ${JSON.stringify(freePreview)} ? text : null;
  }); })()`);
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...scalePoints.to, button: 'left', modifiers: 2, clickCount: 1 });
  const scaled = await evaluate(`(async () => { ${waitCode}
    const note = await waitForPhraseNote(note=>note.midi===48 && note.startBeat!==0);
    return { start: note.startBeat, length: note.durationBeats };
  })()`);
  assert.equal(scaled.start, 8.125, 'the selection edge latches to the visible ghost onset');
  assert.ok(Math.abs(scaled.length - 0.5 * (13.5 - 8.125) / 13.5) <= 1 / 960, 'exported MIDI rounds to the nearest tick');
  await evaluate(`(async () => { ${waitCode}
    document.querySelector('vc-score-canvas canvas').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    await wait(() => [...document.querySelectorAll('.score-display-header button')].find(button => button.textContent === '✔Global').disabled);
  })()`);

  const velocityPoint = await evaluate(`(async () => { ${waitCode}
    const canvas = document.querySelector('vc-score-canvas canvas');
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true }));
    await wait(() => selectedNoteCount()===4);
    return { x: document.querySelector('.score-ruler-section').getBoundingClientRect().left + 2, y: canvas.getBoundingClientRect().bottom - 10 };
  })()`);
  const velocityTarget = { ...velocityPoint, y: velocityPoint.y - 20 };
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...velocityPoint, button: 'left', buttons: 1, modifiers: 8, clickCount: 1 });
  await command('Input.dispatchMouseEvent', { type: 'mouseMoved', ...velocityTarget, button: 'left', buttons: 1, modifiers: 8 });
  await evaluate(`(async () => { ${waitCode}
    await wait(() => document.querySelector('.time-tooltip')?.textContent.trim() === 'Velocity 110 [+20]');
  })()`);
  assert.equal(await evaluate(`(async()=> (await readPhraseDraft()).find(note=>note.startBeat===0).velocity)()`), 90, 'velocity scaling previews the change before release');
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...velocityTarget, button: 'left', modifiers: 8, clickCount: 1 });
  const scaledVelocities = await evaluate(`(async () => { ${waitCode}
    const canvas = document.querySelector('vc-score-canvas canvas');
    const apply = () => [...document.querySelectorAll('.score-display-header button')].find(button => button.textContent === '✔Global');
    const shortcut = key => canvas.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }));
    await waitForPhraseNote(note=>note.startBeat===0 && note.velocity===110);
    shortcut('z');
    await wait(() => apply().disabled);
    shortcut('y');
    await waitForPhraseNote(note=>note.startBeat===0 && note.velocity===110);
    await wait(()=>!apply().disabled);
    apply().click();
    const notes = await wait(() => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).tracks[0].phraseEdits?.at(-1).notes);
    return notes.map(note => [note.startBeat, note.velocity]);
  })()`);
  assert.deepEqual(scaledVelocities, [[0, 110], [4.125, 104], [13, 90], [13, 90]]);
 } finally {
    await closeBrowser({ child, server, socket });
  }
});

test('the piano roll fits a saved note beyond the shortened section margin and blocks placement there', { skip: !browser, timeout: 25000 }, async () => {
  const root = requireProductionBuild();
  const project = multiSectionProject();
  const trackId = project.tracks.find(track => track.role === 'bass').id;
  project.arrangement = [{ ...project.arrangement[0], customDurations: [3], measures: 2, trackPresence: { [trackId]: true },
    trackPhrases: { [trackId]: [
      { id: 'body', midi: 52, startBeat: 1, durationBeats: 1, velocity: 90 },
      { id: 'overflow', midi: 52, startBeat: 10.5, durationBeats: 1.5, velocity: 90 },
    ] } }];
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('</head>',
    `<script>if (!sessionStorage.getItem('vibecomposer.project.v12')) sessionStorage.setItem('vibecomposer.project.v12', ${JSON.stringify(JSON.stringify(project))});</script></head>`);
  const server = createBrowserServer({ root, html: withPhraseDraftReader(html) });
  await listen(server);
  const profile = fs.mkdtempSync(path.resolve(__dirname, '../.angular/score-overflow-'));
  const child = launchBrowser(browser, ['--headless', '--disable-gpu', '--window-size=1600,1100',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port]);
  let socket;
  try {
    const connection = await connectToPage(child);
    socket = connection.socket;
    const { command } = connection;
    const evaluate = async expression => {
      const result = await command('Runtime.evaluate', { expression: `(async () => {
        const wait = async find => {
          for (let i = 0; i < 160; i++) {
            const result = find();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 25));
          }
          throw Error('Timed out waiting for phrase overflow workflow');
        };
        const point = beat => {
          const section = document.querySelector('.score-ruler-section').getBoundingClientRect();
          const pitch = document.querySelector('.pitch-key[data-midi="52"]').getBoundingClientRect();
          return { x: section.left + section.width * beat / 6, y: pitch.top + pitch.height / 2 };
        };
        const apply = () => [...document.querySelectorAll('.score-display-header button')]
          .find(button => button.textContent.trim() === '✔Section');
        ${expression}
      })()`, awaitPromise: true, returnByValue: true });
      assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const click = async (point, modifiers = 0) => {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, modifiers, clickCount: 1 });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', modifiers, clickCount: 1 });
    };
    await click(await evaluate(`
      await wait(() => document.querySelector('vc-score-canvas canvas') && document.querySelector('.pitch-key[data-midi="52"]'));
      return point(11);
    `));
    const points = await evaluate(`
      await wait(() => selectedNoteCount() === 1);
      await wait(() => point(11.75).x < document.querySelector('vc-score-canvas canvas').getBoundingClientRect().right);
      return { empty: point(9.75), tail: point(11.75) };
    `);
    await click(points.empty, 2);
    assert.equal(await evaluate('return apply().disabled;'), true);
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...points.tail, button: 'right', buttons: 2, clickCount: 1 });
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...points.tail, button: 'right', clickCount: 1 });
    const savedIds = await evaluate(`
      (await wait(() => !apply().disabled && apply())).click();
      const saved = await wait(() => {
        const notes = JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).arrangement[0].trackPhrases[${JSON.stringify(trackId)}];
        return notes.length === 1 && notes;
      });
      return saved.map(note => note.id);
    `);
    assert.deepEqual(savedIds, ['body']);
  } finally {
    await closeBrowser({ child, server, socket });
  }
});
