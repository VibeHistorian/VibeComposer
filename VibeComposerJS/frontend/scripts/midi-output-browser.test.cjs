const { findBrowser, createBrowserServer, listen, launchBrowser, closeBrowser, watchBrowser, requireProductionBuild } = require('./support/browser-harness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const browser = findBrowser();

for (const width of [1440, 780, 700]) test(`MIDI dropdown permissions, keyboard, selection and hotplug at ${width}px`, { skip: !browser }, async () => {
  const root = requireProductionBuild();
  const script = `<script>
    let requests=0, denied=true, changed, opens=0, failNextTimed=false;
    const messages=[];
    const output={id:'test',name:'External synthesizer with a very long device name',manufacturer:'Test',state:'connected',
      async open(){opens++;this.connection='open';},async close(){this.connection='closed';},
      send(data,timestamp){
        if(failNextTimed && (data[0]&0xf0)===0x90){
          failNextTimed=false;
          throw new DOMException('Injected connection failure','InvalidStateError');
        }
        messages.push({data,timestamp,sentAt:performance.now()});
      }};
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async options=>{
      requests++; if(options.sysex!==false) throw Error('Unexpected SysEx');
      if(denied) throw new DOMException('Denied','NotAllowedError');
      return {outputs:new Map([[output.id,output]]),addEventListener(type,callback){changed=callback;}};
    }});
    (async()=>{
      const wait=async(read,label)=>{for(let i=0;i<400;i++){const value=read();if(value)return value;await new Promise(r=>setTimeout(r,25));}throw Error('Timed out: '+label);};
      const ensure=(value,label)=>{if(!value)throw Error(label);};
      const menu=()=>document.querySelector('[role="menu"][aria-label="MIDI output"]');
      const item=label=>[...menu().querySelectorAll('button')].find(button=>button.textContent.includes(label));
      const key=(target,value)=>target.dispatchEvent(new KeyboardEvent('keydown',{key:value,keyCode:{ArrowDown:40,Escape:27}[value],bubbles:true,cancelable:true}));
      try{
        const trigger=await wait(()=>document.querySelector('.midi-port-button'),'MIDI trigger');
        const tone=()=>document.querySelector('.track-group.melody .track-instrument-tone');
        const letters=await wait(tone,'melodic instrument tone');
        ensure([...letters.querySelectorAll('.knob-face')].map(face=>face.textContent.trim()).join('')==='ADSRVT','six compact letters');
        ensure(!document.querySelector('.track-group.drums .track-instrument-tone'),'drum tracks omit tone');
        const instrument=letters.closest('.track-row-card').querySelector('.track-instrument').getBoundingClientRect();
        const toneBounds=letters.getBoundingClientRect();
        ensure(Math.abs(instrument.left-toneBounds.left)<1 && toneBounds.top>=instrument.bottom,'controls align below instrument');
        const attack=letters.querySelector('input[aria-label^="Attack "]');
        const initialAttack=attack.getAttribute('aria-valuetext');
        attack.value='500';
        attack.dispatchEvent(new Event('change',{bubbles:true}));
        const savedAttack=await wait(()=>attack.getAttribute('aria-valuetext') !== initialAttack && attack.getAttribute('aria-valuetext'),'attack value');
        ensure(!attack.closest('.compact-knob').classList.contains('at-default'),'edit uses custom accent');
        ensure(requests===0,'no permission prompt on page load');
        ensure(trigger.textContent.includes('MIDI Port...') && !trigger.classList.contains('midi-connected'),'inactive label and style');
        const settings=document.querySelector('[aria-label="Settings"]');
        ensure(trigger.nextElementSibling===settings,'selector immediately before Settings');
        const rect=trigger.getBoundingClientRect();
        ensure(rect.left>=0 && rect.right<=innerWidth,'button inside viewport');
        trigger.focus();key(trigger,'ArrowDown');
        await wait(()=>menu()?.textContent.includes('site settings'),'denial shown');
        ensure(menu().contains(document.activeElement),'keyboard opens menu and focuses item');
        key(document.activeElement,'Escape');
        await wait(()=>!menu() && document.activeElement===trigger,'Escape restores focus');
        denied=false;trigger.click();
        await wait(()=>menu() && item('External synthesizer'),'output listed after retry');
        const bounds=menu().getBoundingClientRect();
        ensure(bounds.left>=0 && bounds.right<=innerWidth && bounds.top>=0 && bounds.bottom<=innerHeight,'menu inside viewport');
        item('External synthesizer').click();
        await wait(()=>trigger.classList.contains('midi-connected'),'connected glow');
        ensure(!tone(),'external MIDI hides instrument tone');
        ensure(trigger.textContent.includes(output.name),'selected name');
        document.querySelector('[aria-label="Play"]').click();
        const firstNote=await wait(()=>messages.find(message=>(message.data[0]&0xf0)===0x90 && (message.data[0]&0x0f)!==9),'scheduled MIDI note');
        const channel=firstNote.data[0]&0x0f;
        ensure(messages.slice(0,messages.indexOf(firstNote)).some(message=>message.data[0]===(0xc0|channel)
          && message.timestamp===firstNote.timestamp && Number.isFinite(message.timestamp)),
          'program change precedes note-on at its Web MIDI timestamp');
        await wait(()=>messages.slice(messages.indexOf(firstNote)+1).some(message=>
          message.data[0]===(0x80|channel) && message.data[1]===firstNote.data[1]),'matching melodic note-off');
        await wait(()=>messages.some(message=>(message.data[0]&0xf0)===0x90 && message.timestamp>message.sentAt),
          'browser gets future note timestamps');
        document.querySelector('[aria-label="Stop"]').click();
        const selectedBounds=trigger.getBoundingClientRect();
        ensure(selectedBounds.left>=0 && selectedBounds.right<=innerWidth,'long device name stays inside viewport');
        const files=document.querySelector('[aria-label="Project files"]').getBoundingClientRect();
        ensure(files.left>=0 && files.right<=innerWidth,'project file actions remain inside viewport');
        const glowing=getComputedStyle(trigger).boxShadow;
        ensure(glowing!=='none','accent glow visible');
        const drumOption=()=>[...document.querySelectorAll('.track-group.drums .track-instrument')].find(option=>option.textContent.includes('Kick ·'));
        ensure(drumOption()?.textContent.trim()==='Kick · 37','Auto displays chromatic drum pitch for external device');
        document.querySelector('[aria-label="Project Settings"]').click();
        const midiTab=await wait(()=>[...document.querySelectorAll('.settings-sidebar button')].find(button=>button.textContent.trim()==='MIDI'),'MIDI settings tab');
        midiTab.click();
        const mapping=await wait(()=>document.querySelector('[aria-label="Drum pitch mapping"]'),'drum mapping setting');
        ensure(mapping.getAttribute("value")==='auto','Auto is default');
        const setMode=async(mode,label)=>{await changeControl(mapping, mode);await wait(()=>drumOption()?.textContent.trim()===label,'mapping updates drum labels: '+mode);};
        await setMode('general-midi','Kick · 36');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.behaviorSettings?.drumMapping==='general-midi','mapping persisted');
        await setMode('chromatic','Kick · 37');
        await setMode('auto','Kick · 37');
        document.querySelector('[aria-label="Close project settings"]').click();
        await wait(()=>!document.querySelector('[aria-label="Drum pitch mapping"]'),'settings closed');
        trigger.click();await wait(menu,'selected menu');
        ensure(item('External synthesizer').getAttribute('aria-checked')==='true','selected output accessible');
        item('Internal synth').click();
        await wait(()=>!trigger.classList.contains('midi-connected'),'internal synth clears glow');
        const restoredTone=await wait(tone,'internal instrument tone restores');
        ensure(restoredTone.querySelector('input[aria-label^="Attack "]').getAttribute('aria-valuetext')===savedAttack,'routing retains the edited tone');
        ensure(trigger.textContent.includes('MIDI Port...'),'empty label restored');
        await wait(()=>drumOption()?.textContent.trim()==='Kick · 36','Auto restores GM labels for internal synth');
        trigger.click();await wait(menu,'reselect menu');item('External synthesizer').click();
        await wait(()=>trigger.classList.contains('midi-connected'),'reselected');
        output.state='disconnected';changed();
        await wait(()=>!trigger.classList.contains('midi-connected'),'disconnect resets selector');
        trigger.click();await wait(()=>menu()?.textContent.includes('disconnected'),'disconnect status');
        ensure(!item('External synthesizer'),'disconnected output removed');
        output.state='connected';changed();
        await wait(()=>item('External synthesizer'),'hotplug output appears');
        item('External synthesizer').click();
        await wait(()=>trigger.classList.contains('midi-connected'),'expanded sound external routing');
        const expand=document.querySelector('.track-group.drums [aria-label="Expand Drums randomization settings"]');
        if(expand)expand.click();
        const pool=await wait(()=>document.querySelector('.track-group.drums [aria-label="Instrument pool"]'),'drum pool selector');
        const pools=await selectOptions(pool);
        ensure(['DRUM','DRUM_FULL','DRUM_ACOUSTIC','DRUM_HAND'].every(value=>pools.some(option=>option.value===value)),'all drum pools available');
        await changeControl(pool,'DRUM_FULL');
        const percussion = document.querySelector('.track-group.drums .track-instrument');
        const choices = await selectOptions(percussion);
        ensure(choices.some(option=>option.value==='49') && choices.some(option=>option.value==='81'),'expanded catalogue in grouped menu');
        await changeControl(percussion,'49');
        await wait(()=>percussion.textContent.trim()==='Crash cymbal · 37','unique replacement keeps MIDI slot');
        const savedSlots=JSON.stringify(JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).drumSlots);
        trigger.click();await wait(menu,'switch expanded sound to internal');item('Internal synth').click();
        await wait(()=>percussion.textContent.trim()==='Crash cymbal · 49','Auto restores expanded internal pitch');
        ensure(JSON.stringify(JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).drumSlots)===savedSlots,'routing preserves project mapping');
        await changeControl(pool,'DRUM_ACOUSTIC');
        ensure(percussion.textContent.trim()==='Crash cymbal · 49','pool change keeps selected sound');
        ensure(JSON.stringify(JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).drumSlots)===savedSlots,'pool change preserves slots');
        if(innerWidth>=1000){
          trigger.click();await wait(menu,'reselect external port for live edits');item('External synthesizer').click();
          await wait(()=>trigger.classList.contains('midi-connected'),'external port selected for live edits');
          const noteOn=message=>(message.data[0]&0xf0)===0x90;
          const initial=messages.length;
          document.querySelector('[aria-label="Play"]').click();
          await wait(()=>messages.slice(initial).some(noteOn),'playback before live edits');
          const mute=document.querySelector('.track-group.melody .mute-toggle');
          const solo=document.querySelector('.track-group.bass .solo-toggle');
          mute.click();solo.click();
          await wait(()=>mute.getAttribute('aria-pressed')==='true' && solo.getAttribute('aria-pressed')==='true','live mute and solo');
          ensure(trigger.classList.contains('midi-connected'),'mute and solo keep the selected port');
          mute.click();solo.click();
          const compose=messages.length;
          document.querySelector('[aria-label="Compose"]').click();
          await wait(()=>messages.slice(compose).some(message=>(message.data[0]&0xf0)===0xb0 && message.data[1]===120)
            && messages.slice(compose).some(noteOn),'Compose silences old notes and sends new notes');
          ensure(trigger.classList.contains('midi-connected'),'Compose keeps the selected port');
          const beforeRecovery=messages.length, beforeOpens=opens;
          failNextTimed=true;
          await wait(()=>opens===beforeOpens+1 && messages.slice(beforeRecovery).some(noteOn),'transient fault reopens and resumes the same port');
          ensure(trigger.classList.contains('midi-connected') && document.querySelector('[aria-label="Pause"]'),'transport continues on the external port');
          document.querySelector('[aria-label="Stop"]').click();
        }
        await fetch('/result',{method:'POST',body:JSON.stringify({ok:true})});
      }catch(error){await fetch('/result',{method:'POST',body:JSON.stringify({error:error.stack})});}
    })();
  </script>`;
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace('</body>', script + '</body>');
  let resolve, reject;
  const result = new Promise((done, fail) => { resolve = done; reject = fail; });
  result.catch(() => {}); // CDP setup can fail before the result is awaited.
  const server = createBrowserServer({ root, html: index, resolve, reject });
  await listen(server);
  const profile = fs.mkdtempSync(path.resolve(__dirname, '../.angular/midi-browser-'));
  const child = launchBrowser(browser, ['--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--no-default-browser-check',
    '--user-data-dir=' + profile, '--autoplay-policy=no-user-gesture-required', '--window-size=' + width + ',1000',
    'http://127.0.0.1:' + server.address().port], { stdio: ['ignore', 'ignore', 'pipe'] });
  const watchdog = watchBrowser(child, reject, 25000);
  try { const output = await result; assert.equal(output.error, undefined, JSON.stringify(output)); assert.equal(output.ok, true); }
  finally {
    await closeBrowser({ child, server, watchdog });
  }
});
