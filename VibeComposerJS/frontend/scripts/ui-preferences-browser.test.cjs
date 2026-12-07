const { observeSettings } = require('./support/workspace-browser.cjs');
const { findBrowser, connectToPage, createBrowserServer, listen, launchBrowser, closeBrowser, watchBrowser, requireProductionBuild, readBrowserDownload } = require('./support/browser-harness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const browser = findBrowser();

// Stay tall enough to exercise the quick-settings panel rather than its inspector layout.
test('quick-settings placement and UI preference transfer at 1440px', { skip: !browser }, async () => {
  const width = 1440;
  const root = requireProductionBuild();
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const script = `<script>${observeSettings}(async () => {
    const wait = async (read, label) => {
      for (let i=0;i<200;i++) { const value=await read(); if(value) return value; await new Promise(r=>setTimeout(r,30)); }
      throw new Error('Timed out: '+label);
    };
    const ensure = (value, label) => { if(!value) throw new Error(label); };
    const button = label => [...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label || b.getAttribute('aria-label')===label);
    const scopeControl = label => document.querySelector('vc-select[aria-label="'+label+' scope"]');
    const key = 'vibecomposer.ui-preferences.v1';
    const quick = () => document.querySelector('.part-settings-content vc-part-settings-editor');
    const inspector = () => document.querySelector('#part-inspector vc-part-settings-editor');
    const control = (editor, key) => editor.querySelector('[data-control-key="'+key+'"]');
    try {
      await wait(()=>innerWidth===${width},'viewport');
      await wait(()=>button('Edit quick settings'),'workspace');
      const focusedSelect = document.querySelector('vc-menu-select.track-instrument');
      focusedSelect.focus();
      ensure(focusedSelect.matches(':focus-visible'),'instrument menu selector shows keyboard focus');
      const focusProbe = document.createElement('span');
      focusProbe.style.color='var(--border-focus)';
      focusedSelect.parentElement.append(focusProbe);
      ensure(getComputedStyle(focusedSelect).outlineColor===getComputedStyle(focusProbe).color,':is(vc-select, vc-menu-select) focus outline follows the active theme');
      ensure(getComputedStyle(focusedSelect).outlineStyle!=='none' && parseFloat(getComputedStyle(focusedSelect).outlineWidth)>0,':is(vc-select, vc-menu-select) has a visible focus outline');
      focusProbe.remove();
      focusedSelect.blur();
      for (const [family, weights] of [['DM Sans', [400, 500, 600, 700]], ['DM Mono', [400, 500]]]) {
        for (const weight of weights) {
          const faces = await document.fonts.load(weight + ' 12px "' + family + '"', 'Árvíztűrő tükörfúrógép');
          ensure(faces.length > 0 && faces.every(face => face.status === 'loaded'), 'bundled font loaded: ' + family + ' ' + weight);
        }
      }
      if (sessionStorage.getItem('ui-preferences-reloaded')) {
        ensure(JSON.parse(storedSetting(key)).scoreNoteShape==='instrument-log','note shape restored after reload');
        ensure(JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.behaviorSettings?.drumRerollMode==='legacy','Legacy drum reroll restored after reload');
        ensure(JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.behaviorSettings?.accompanimentFitting===false,'Accompaniment Fitting restored after reload');
        ensure(JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).trackGenerationPolicies.drums.rerollStyle==='dnb',
          'Kit style restored with project after reload');
        ensure(button('Harmony On Compose').getAttribute('aria-pressed')==='false','harmony Compose toggle restored after reload');
        ensure(getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim()==='#dd88ee','main theme restored after reload');
        ensure(getComputedStyle(document.querySelector('.arrangement-panel > .canvas-heading')).backgroundColor==='rgb(56, 40, 72)','app heading restored after reload');
        ensure(getComputedStyle(document.querySelector('.context-inspector')).backgroundColor==='rgb(33, 24, 49)','inspector background restored after reload');
        ensure(getComputedStyle(document.querySelector('.track-group')).backgroundColor==='rgb(80, 64, 96)','role group background restored after reload');
        ensure(getComputedStyle(document.documentElement).getPropertyValue('--role-bass').trim()==='#8855cc', 'role color restored after reload');
        ensure(getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim()==='Verdana, sans-serif', 'font restored after reload');
        ensure(control(quick(),'feedbackCount'), 'persisted placement after reload');
        ensure(!control(quick(),'transpose'), 'removed quick control after reload');
        button('Settings').click();
        (await wait(()=>button('Appearance General'),'appearance after reload')).click();
        await wait(()=>document.querySelector('[aria-label="Interface text and controls font"]'),'font selectors after reload');
        const checkFonts=()=>{
          ensure(document.querySelector('[aria-label="Interface text and controls font"]').getAttribute("value")==='Verdana, sans-serif','saved interface font selected');
          ensure(document.querySelector('[aria-label="Headings and track groups font"]').getAttribute("value")==='Georgia, serif','saved heading font selected');
          ensure(document.querySelector('[aria-label="Numbers and music labels font"]').getAttribute("value")==="'Courier New', monospace",'saved numeric font selected');
        };
        checkFonts();
        button('Project').click();
        await wait(()=>!document.querySelector('[aria-label="Interface text and controls font"]'),'leave appearance');
        const fields = await wait(()=>document.querySelector('.export-name-fields'),'export filename fields');
        const preview = () => document.querySelector('.export-name-preview').textContent.trim();
        const seedToggle = [...fields.querySelectorAll('button')].find(b=>b.textContent.trim()==='Seed');
        ensure(seedToggle.getAttribute('aria-pressed')==='true','export naming restored after reload');
        const originalPreview = preview();
        seedToggle.click();
        await wait(()=>preview()!==originalPreview,'filename preview updates');
        await wait(()=>JSON.parse(storedSetting(key))?.exportNameFields.includes('seed')===false,'filename toggle saved');
        seedToggle.click();
        await wait(()=>seedToggle.getAttribute('aria-pressed')==='true','restore seed field');
        for (const toggle of fields.querySelectorAll('button')) toggle.click();
        await wait(()=>JSON.parse(storedSetting(key)).exportNameFields.length===0,'disable all export fields');
        await wait(()=>preview().endsWith('.vibe.json') && !/^\\d{8}_/.test(preview()),'project name only preview');
        for (const toggle of fields.querySelectorAll('button')) toggle.click();
        await wait(()=>JSON.parse(storedSetting(key)).exportNameFields.length===5,'restore export fields');
        button('Appearance General').click();
        await wait(()=>document.querySelector('[aria-label="Interface text and controls font"]'),'return to appearance');
        checkFonts();
        document.querySelector('[aria-label="Close settings"]').click();
        button('Settings').click();
        await wait(()=>document.querySelector('#midi-settings-title'),'Settings reopens on MIDI');
        button('New Project Defaults General').click();
        const defaultRerollMode = await wait(()=>document.querySelector('vc-select[aria-label="Drum reroll mode"]'),'new-project drum default');
        ensure(defaultRerollMode.getAttribute('value')==='kit','project Legacy selection leaves the app default on Kit');
        ensure(button('Preview').getAttribute('aria-pressed')==='false','preview resets when reopened');
        ensure(!document.querySelector('.cdk-overlay-backdrop.appearance-preview'),'reopened dialog dims workspace');
        button('Appearance General').click();
        await wait(()=>document.querySelector('#appearance-title'),'appearance after reopening');
        ensure(scopeControl('Brightness').getAttribute('value')==='app' && scopeControl('Hue shift').getAttribute('value')==='role' &&
          scopeControl('Saturation').getAttribute('value')==='all','independent scopes restored after reload');
        await wait(()=>document.querySelector('[aria-label="Interface text and controls font"]'),'reopened font selectors');
        checkFonts();
        document.querySelector('[aria-label="Close settings"]').click();
      } else {
        ensure([...document.querySelectorAll('.group-policy-toggle')].every(b=>b.getAttribute('aria-pressed')==='true'), 'role Compose defaults on');
        const tempoStar = document.querySelector('input[aria-label="Tempo in beats per minute"]').closest('vc-compact-knob').querySelector('button.compose-star');
        const transposeStar = document.querySelector('input[aria-label="Transpose in semitones"]').closest('vc-compact-knob').querySelector('button[aria-pressed]');
        const harmonyStar = button('Harmony On Compose');
        ensure(harmonyStar?.getAttribute('aria-pressed')==='true','harmony Compose defaults on');
        const harmony = () => {
          const project = JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
          return JSON.stringify([project.progression, project.progressionChords]);
        };
        harmonyStar.click();
        await wait(()=>harmonyStar.getAttribute('aria-pressed')==='false','harmony Compose disabled');
        const beforeHarmony = harmony();
        ensure(tempoStar?.getAttribute('aria-pressed')==='true' && transposeStar?.getAttribute('aria-pressed')==='true', 'global Compose stars default on');
        const tempo = document.querySelector('input[aria-label="Tempo in beats per minute"]').value;
        const transpose = document.querySelector('input[aria-label="Transpose in semitones"]').value;
        tempoStar.click(); transposeStar.click();
        await wait(()=>tempoStar.getAttribute('aria-pressed')==='false','star disabled');
        const seedInput = document.querySelector('input[aria-label="Generation seed"]');
        await changeControl(seedInput, '0');
        button('Compose').click();
        await wait(()=>{
          const generated = JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
          return generated?.seed!=='0' && document.querySelector('.transport-project > span').textContent.trim()==='SEED '+generated?.seed;
        },'generated seed summary');
        ensure(seedInput.value==='0','automatic seed input remains zero');
        ensure(harmony()===beforeHarmony,'disabled harmony star preserves chords on Compose');
        ensure(document.querySelector('input[aria-label="Tempo in beats per minute"]').value===tempo,'disabled BPM star preserves tempo');
        ensure(document.querySelector('input[aria-label="Transpose in semitones"]').value===transpose,'disabled transpose star preserves transpose');
        const summary = document.querySelector('.transport-project > span');
        const generatedProject = JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'));
        ensure(summary.textContent.trim()==='SEED '+generatedProject.seed,'Seed hint shows actual generation seed');
        ensure(summary.getAttribute('aria-description').endsWith(generatedProject.tempoBpm+' BPM | SEED '+generatedProject.seed),'seed hint retains full song tooltip');
        for (const label of ['History', 'Settings']) {
          ensure(button(label).scrollWidth<=button(label).clientWidth, label+' text fits');
        }
        const dock = document.querySelector('.transport-dock').getBoundingClientRect();
        ensure([...document.querySelectorAll('.transport-tools > *')].every(element => {
          const box = element.getBoundingClientRect();
          return box.left >= dock.left && box.right <= dock.right;
        }), 'project actions fit inside transport');
        const seed=await wait(()=>document.querySelector('[aria-label="Generation seed"]'),'seed');
        await changeControl(seed, '123');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.seed==='123','project saved');
        let before=sessionStorage.getItem('vibecomposer.project.v12');
        button('Edit quick settings').click();
        await wait(()=>button('Save quick settings'),'edit mode');
        ensure(document.querySelector('.workspace-canvas.quick-layout-editing'),'focused workspace');
        const target=control(quick(),'transpose').querySelector('.placement-target');
        target.focus();
        ensure(getComputedStyle(target).boxShadow!=='none','focus glow');
        ensure(control(quick(),'transpose').querySelector('.control-content').inert,'parameter subtree inert');
        target.click();
        await wait(()=>control(inspector(),'transpose'),'move quick to inspector');
        control(inspector(),'feedbackCount').querySelector('.placement-target').click();
        await wait(()=>control(quick(),'feedbackCount'),'move inspector to quick');
        control(quick(),'rhythm').querySelector('.placement-target').click();
        const inspectorPattern=await wait(()=>control(inspector(),'rhythm'),'move Pattern to inspector');
        inspectorPattern.querySelector('.placement-target').click();
        await wait(()=>control(quick(),'rhythm'),'restore quick Pattern');
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===before,'placement changed musical project');
        ensure(!storedSetting(key),'draft persisted before save');
        button('Save quick settings').click();
        await wait(()=>button('Edit quick settings'),'save mode');
        await wait(()=>JSON.parse(storedSetting(key))?.quickSettings.bass.includes('feedbackCount'),'saved preference');
        const areas=quick().querySelectorAll('.part-control-area');
        ensure([...areas].every(area=>getComputedStyle(area).display==='contents'),'quick categories must flow');
        ensure([...inspector().querySelectorAll('.part-control-area')].every(area=>getComputedStyle(area).display!=='contents'),'inspector category areas');
        const velocities=[...quick().querySelectorAll('.joined-member[data-control-key]')].map(c=>c.dataset.controlKey).filter(k=>k.startsWith('velocity'));
        ensure(velocities.join(',')==='velocityMin,velocityMax','fixed velocity order');
        const delay=control(quick(),'feedbackCount');
        const delaySelect=delay.querySelector(':is(vc-select, vc-menu-select)');
        ensure(delaySelect.matches(':is(vc-select, vc-menu-select)[role="combobox"]'),'shared select uses an ARIA combobox trigger');
        let delayChanges=0;
        delaySelect.addEventListener('change',()=>delayChanges++);
        ensure((await selectOptions(delaySelect)).map(o=>o.value).join(',')==='0,1,2,3,4,5','delay count choices');
        for (const select of quick().querySelectorAll(':is(vc-select, vc-menu-select)')) {
          const value=select.querySelector('.select-value');
          ensure(value.scrollWidth<=value.clientWidth,'quick combobox shows its full text: '+value.textContent);
        }
        for (const choices of quick().querySelectorAll('.choice-controls')) {
          const panel=choices.closest('.part-control').getBoundingClientRect();
          for (const child of choices.children) {
            const bounds=child.getBoundingClientRect();
            ensure(bounds.left>=panel.left && bounds.right<=panel.right,'selector and flip button fit inside the control');
          }
        }
        ensure(delay.querySelector('[aria-label="FB duration"]'),'delay time shares count panel');
        const scroll = (select, deltaY) => select.dispatchEvent(new WheelEvent('wheel',{deltaY,bubbles:true,cancelable:true}));
        scroll(delaySelect, -1);
        await wait(()=>delaySelect.getAttribute("value")==='1','scroll delay count up');
        scroll(delaySelect, -1);
        await wait(()=>delaySelect.getAttribute("value")==='2','scroll delay count up again');
        scroll(delaySelect, 1);
        await wait(()=>delaySelect.getAttribute("value")==='1','scroll delay count down');
        delaySelect.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
        await wait(()=>delaySelect.getAttribute("value")==='0','reset delay count');
        ensure(delayChanges===0,'wheel and reset update bindings without synthetic DOM change events');
        delaySelect.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
        const selectZoom=new WheelEvent('wheel',{deltaY:1,ctrlKey:true,bubbles:true,cancelable:true});
        delaySelect.dispatchEvent(selectZoom);
        ensure(delayChanges===0 && !selectZoom.defaultPrevented && delaySelect.getAttribute("value")==='0','default reset is a no-op and modified wheel preserves zoom');
        const rhythm=control(quick(),'rhythm'), rhythmSelect=rhythm.querySelector(':is(vc-select, vc-menu-select)');
        await changeControl(rhythmSelect, 'full');
        const shift=await wait(()=>rhythm.querySelector('[aria-label="Shift"]'),'combined pattern shift');
        ensure((await selectOptions(shift)).map(o=>o.value).join(',')==='0,1,2,3,4,5,6,7,8','shift choices');
        scroll(shift, -1);
        await wait(()=>shift.getAttribute("value")==='1','scroll shift up');
        shift.dispatchEvent(new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true}));
        await changeControl(rhythmSelect, 'bass1');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).tracks.find(t=>t.role==='bass').generatorSettings.rhythm==='bass1','restore bass rhythm');
        window.dispatchEvent(new Event('pagehide')); // Establish a saved baseline for the UI-only assertions below.
        before=sessionStorage.getItem('vibecomposer.project.v12');
        document.querySelector('.track-group.bass .group-select').click();
        await wait(()=>document.querySelector('.track-group.bass.group-selected'),'selected bass role');
        button('Settings').click();
        const dialog=await wait(()=>document.querySelector('vc-settings-dialog'),'settings dialog');
        await wait(()=>dialog.querySelector('#midi-settings-title'),'Settings opens on MIDI');
        const sidebar = dialog.querySelector('.settings-sidebar');
        ensure([...sidebar.children].slice(0,2).map(category=>category.getAttribute('aria-label')).join(',')==='MIDI,Project',
          'MIDI and Project are the first two categories');
        ensure(dialog.querySelectorAll('.scope-legend vc-settings-scope-indicator').length===3,'scope legend');
        const scopeColors=['ui','compose','sound'].map(scope=>getComputedStyle(dialog.querySelector('.scope-legend [data-scope="'+scope+'"]')).color);
        ensure(new Set(scopeColors).size===3,'distinct muted UI and musical scope colors');
        const beforeLayoutCheck=sessionStorage.getItem('vibecomposer.project.v12');
        for (const category of [...dialog.querySelectorAll('.settings-sidebar button')]) {
          ensure(category.querySelector('vc-settings-scope-indicator'),'category scope indicator');
          category.click(); await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          const rows=[...dialog.querySelectorAll('.settings-content .setting-row, .settings-content .variation-preference-row')];
          ensure(rows.length>0,'every category has settings rows: '+category.textContent.trim());
          for (const row of rows) {
            if(row.matches('.variation-preference-row')) {
              if(!row.querySelector('input[type="range"]'))continue;
              const copy=row.querySelector('.variation-enable').getBoundingClientRect(),controls=row.querySelector('.variation-defaults').getBoundingClientRect();
              ensure(copy.right<=controls.left||copy.bottom<=controls.top,'variation labels precede slider controls');
              ensure(controls.right<=dialog.querySelector('.settings-content').getBoundingClientRect().right,'variation controls inside settings');
              continue;
            }
            const copy=row.querySelector('.setting-copy').getBoundingClientRect(), controls=row.querySelector('.setting-controls').getBoundingClientRect();
            ensure(copy.right<=controls.left,'labels left of controls: '+category.textContent.trim());
            ensure(controls.right<=dialog.querySelector('.settings-content').getBoundingClientRect().right,'controls inside settings');
          }
          const content=dialog.querySelector('.settings-content');
          ensure(content.scrollWidth<=content.clientWidth+1,'settings fit without horizontal overflow: '+category.textContent.trim());
          const modeHarmony=dialog.querySelector('vc-select[aria-label="Reinterpret harmony on Mode change"]');
          if(modeHarmony) {
            ensure(modeHarmony.getAttribute('value')==='all','mode harmony defaults to All');
            ensure((await selectOptions(modeHarmony)).map(o=>o.value).join(',')==='off,global,all','mode harmony scopes');
            for(const scope of ['off','global','all']) {
              await changeControl(modeHarmony,scope);
              await wait(()=>JSON.parse(storedSetting(key)).harmonyFollowsMode===scope,'mode harmony preference persists');
              ensure(sessionStorage.getItem('vibecomposer.project.v12')===beforeLayoutCheck,'mode harmony preference does not edit the project');
            }
          }
          if (category.getAttribute('aria-label')?.startsWith('Shortcuts ')) {
            ensure(category.querySelectorAll('[data-scope="ui"]').length===1 && category.querySelectorAll('vc-settings-scope-indicator').length===1,'shortcuts are UI only');
            ensure(!button('Record Undo') && !button('Record Play / pause') && !button('Record Extend / trim sections'),'universal shortcuts stay hidden');
            const record = async (label, event, id) => {
              button('Record '+label).click();
              await wait(()=>button('Record '+label).getAttribute('aria-pressed')==='true','capture starts');
              document.dispatchEvent(event);
              await wait(()=>button('Record '+label).getAttribute('aria-pressed')==='false','capture ends');
              await new Promise(resolve=>setTimeout(resolve,550));
              return JSON.parse(storedSetting(key)).shortcuts[id][0];
            };
            if (category.getAttribute('aria-label')==='Shortcuts General') {
              ensure(button('Record Reset value') && button('Record Fine knob dragging'),'general includes controls and modifiers');
              ensure(button('Record Toggle parameter lock'),'general includes parameter lock shortcut');
              const lock=await record('Toggle parameter lock',new PointerEvent('pointerdown',{button:1,ctrlKey:true,altKey:true,bubbles:true,cancelable:true}),'controlFreeze');
              ensure(lock.kind==='mouse' && lock.input==='1' && lock.ctrl && lock.alt && !lock.shift,'parameter lock shortcut can be remapped');
              const unfreeze=JSON.parse(storedSetting(key)).shortcuts.controlUnfreeze[0];
              ensure(unfreeze.input==='2' && unfreeze.shift && !unfreeze.ctrl,'remapping global lock preserves section unfreeze');
              await record('Toggle parameter lock',new PointerEvent('pointerdown',{button:2,shiftKey:true,bubbles:true,cancelable:true}),'controlFreeze');
              const fine=await record('Fine knob dragging',new KeyboardEvent('keyup',{key:'Alt',shiftKey:true,bubbles:true,cancelable:true}),'fineDrag');
              ensure(fine.kind==='modifier' && fine.shift && fine.alt,'capture modifier combination');
            }
            if (category.getAttribute('aria-label')==='Shortcuts Arrangement') {
              ensure(button('Record Duplicate section') && !button('Record Zoom time'),'arrangement includes section headers only');
              const reroll=await record('Reroll settings',new PointerEvent('pointerdown',{button:0,ctrlKey:true,altKey:true,bubbles:true,cancelable:true}),'reroll');
              ensure(reroll.kind==='mouse' && reroll.input==='0' && reroll.ctrl && reroll.alt,'capture mouse combination');
              await record('Toggle presence',new PointerEvent('pointerdown',{button:1,bubbles:true,cancelable:true}),'presence');
              button('Record Reroll settings').click();
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
              await wait(()=>dialog.textContent.includes('Already used by Undo'),'global shortcut conflicts across settings pages');
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
            }
            if (category.getAttribute('aria-label')==='Shortcuts Score') {
              const zoom=await record('Zoom time',new WheelEvent('wheel',{deltaY:-100,shiftKey:true,altKey:true,bubbles:true,cancelable:true}),'zoomTime');
              ensure(zoom.kind==='wheel' && zoom.shift && zoom.alt,'capture wheel combination');
            }
            if (category.getAttribute('aria-label')==='Shortcuts Phrase editor') {
              ensure(button('Record Split note') && button('Record Bypass time grid'),'phrase editor includes gestures and modifiers');
              ensure(!button('Record Drag velocity bars') && !button('Record Move notes') && !button('Record Trim note end') && !button('Record Bypass split time grid'),'standard drags and shared grid bypass need no duplicate settings');
              ensure(dialog.querySelector('section[aria-label="Drag actions"] .shortcut-fixed')?.textContent.includes('Left Mouse'),'fixed mouse part is displayed separately');
              const trim=await record('Drag note start',new KeyboardEvent('keyup',{key:'Control',shiftKey:true,altKey:true,bubbles:true,cancelable:true}),'trimStart');
              ensure(trim.kind==='mouse' && trim.input==='0' && trim.ctrl && trim.shift && trim.alt,'start trimming records only modifiers');
              const bypass=await record('Bypass time grid',new KeyboardEvent('keyup',{key:'Control',bubbles:true,cancelable:true}),'freeGrid');
              ensure(bypass.kind==='modifier' && bypass.ctrl,'shared grid bypass can be remapped');
              const velocityScale=await record('Scale selected velocities',new KeyboardEvent('keyup',{key:'Control',bubbles:true,cancelable:true}),'scaleNoteVelocity');
              ensure(velocityScale.kind==='modifier' && velocityScale.ctrl,'velocity scaling can use the same modifier as grid bypass');
              const snapped=await record('Place note on grid',new PointerEvent('pointerdown',{button:0,ctrlKey:true,altKey:true,bubbles:true,cancelable:true}),'addNote');
              ensure(snapped.input==='0' && snapped.ctrl && snapped.alt,'snapped placement has its own binding');
              const free=JSON.parse(storedSetting(key)).shortcuts.addNoteFree[0];
              ensure(free.input==='0' && free.shift && !free.ctrl,'remapping snapped placement preserves free placement');
              button('Record Place note off grid').click();
              document.dispatchEvent(new PointerEvent('pointerdown',{button:0,ctrlKey:true,altKey:true,bubbles:true,cancelable:true}));
              await wait(()=>dialog.textContent.includes('Already used by Place note on grid'),'placement variants share a context and require distinct bindings');
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
              const transpose=await record('Open transpose',new KeyboardEvent('keydown',{key:'u',ctrlKey:true,shiftKey:true,altKey:true,bubbles:true,cancelable:true}),'transposeNotes');
              ensure(transpose.kind==='key' && transpose.input==='u' && transpose.ctrl && transpose.shift && transpose.alt,'capture full key combination');
              button('Record Delete selected notes').click();
              await wait(()=>button('Record Delete selected notes').getAttribute('aria-pressed')==='true','record conflict');
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'u',ctrlKey:true,shiftKey:true,altKey:true,bubbles:true,cancelable:true}));
              await wait(()=>dialog.textContent.includes('Already used by Open transpose'),'conflict explained');
              document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
              await wait(()=>button('Record Delete selected notes').getAttribute('aria-pressed')==='false','escape cancels');
              button('Clear Open transpose').click();
              await wait(()=>JSON.parse(storedSetting(key)).shortcuts.transposeNotes.length===0,'clear binding');
            }
            button('Reset to app defaults').click();
            await wait(()=>JSON.parse(storedSetting(key))?.shortcuts.transposeNotes[0]?.input==='t','reset shortcuts');
            await wait(()=>JSON.parse(storedSetting(key))?.shortcuts.reroll[0]?.input==='1','mouse defaults restored');
          }
          if (category.getAttribute('aria-label')==='New Project Defaults Melody') {
            ensure(dialog.querySelector('[aria-label="Contextual Melody"]').closest('.setting-row').querySelector('[data-scope="sound"]'),'algorithm affects track sound');
            ensure(dialog.querySelector('[aria-label="Randomize range on Compose"]').closest('.setting-row').querySelector('[data-scope="compose"]'),'range randomization applies on Compose');
          }
          if (category.getAttribute('aria-label')==='New Project Defaults Section Types') {
            const setChance=(input,value)=>{input.value=String(value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));};
            const chance=dialog.querySelector('[aria-label="INTRO Melody preference"]');
            ensure(chance?.type==='range','section chance slider');
            await setChance(chance,'37');
            await wait(()=>JSON.parse(storedSetting(key))?.sectionTypeChances?.INTRO.melody===37,'section chance persists');
            const roles=['melody','chords','arpeggio','bass','drums'];
            const row=dialog.querySelector('[data-section-type="INTRO"]');
            const sliders=[...row.querySelectorAll('input[type="range"]')];
            const distribution=row.querySelector('.chance-distribution');
            const segment=part=>row.querySelector('.share-segment[data-role="'+part+'"]');
            for (const [index,value] of [0,1,50,100,25].entries()) await setChance(sliders[index],String(value));
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            const name=row.querySelector('.setting-copy').getBoundingClientRect(), bar=distribution.getBoundingClientRect(), controls=row.querySelector('.chance-sliders').getBoundingClientRect();
            ensure(name.right<=bar.left&&bar.right<=controls.left,'proportional bar sits between section name and sliders');
            const values=[0,1,50,100,25], brightness=[0.25,0.5,0.5+49/99*0.5,1,0.5+24/99*0.5];
            const referenceFill=segment(roles[3]).querySelector('.share-color').getBoundingClientRect();
            const referenceArea=referenceFill.width*referenceFill.height;
            for (const [index,part] of roles.entries()) {
              ensure(segment(part).getBoundingClientRect().width/bar.width>=0.099,'bar width respects visibility minimum for '+part);
              const fill=segment(part).querySelector('.share-color').getBoundingClientRect();
              ensure(Math.abs(fill.width*fill.height/referenceArea-values[index]/100)<0.002,'filled area follows '+part+' preference');
              ensure(fill.height<=bar.height,'fill fits bar for '+part);
              ensure(Math.abs(fill.bottom-bar.bottom)<1,'fill anchored to bar bottom');
              const label=segment(part).querySelector('.share-value').getBoundingClientRect();
              ensure(Math.abs((label.top+label.bottom-bar.top-bar.bottom)/2)<1,'graph label centered in full height');
              const sliderBox=sliders[index].getBoundingClientRect(), percent=sliders[index].closest('label').querySelector('output').getBoundingClientRect();
              ensure(percent.bottom<=sliderBox.top,'slider percent above control');
              ensure(!row.querySelector('.role-label'),'no visible role name labels');
              const filter=getComputedStyle(segment(part).querySelector('.share-color')).filter;
              ensure(Math.abs(Number(filter.match(/[0-9.]+/)[0])-brightness[index])<0.00001,'exact brightness curve for '+part);
              ensure(getComputedStyle(sliders[index]).getPropertyValue('--role-color').trim()===getComputedStyle(document.documentElement).getPropertyValue('--role-'+part).trim(),'slider uses themed role color');
              ensure(sliders[index].getAttribute('aria-valuetext')===values[index]+' percent','accessible slider percent');
            }
            for (const slider of sliders) await setChance(slider,'0');
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            ensure(distribution.classList.contains('empty'),'all-zero distribution');
            for (const part of roles) {
              ensure(Math.abs(segment(part).getBoundingClientRect().width/distribution.getBoundingClientRect().width-0.2)<0.001,'all-zero shares have equal widths');
              ensure(getComputedStyle(segment(part).querySelector('.share-color')).filter==='brightness(0.25)','zero brightness');
              ensure(segment(part).querySelector('.share-color').getBoundingClientRect().height===0,'zero chance has no filled height');
            }
            await setChance(sliders[0],'100');
            await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
            ensure(Math.abs(segment('melody').getBoundingClientRect().width/distribution.getBoundingClientRect().width-0.6)<0.001,'single active role leaves 10% for each other role');
            button('Reset defaults').click();
            await wait(()=>JSON.parse(storedSetting(key))?.sectionTypeChances.INTRO.melody===20,'section chances reset');
          }
        }
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===beforeLayoutCheck,'browsing categories and section defaults preserves project');
        button('Appearance General').click();
        await wait(()=>dialog.querySelector('#appearance-title'),'return from layout checks');
        const beforeRandomize = JSON.parse(storedSetting(key));
        const projectBeforeRandomize = sessionStorage.getItem('vibecomposer.project.v12');
        button('Random dark mode').click();
        const randomized = await wait(()=>{
          const appearance = JSON.parse(storedSetting(key)).appearance;
          return appearance.themeColors.background !== '#161919' && appearance;
        },'random palette saved');
        const brightness = color => [1,3,5].reduce((sum,offset)=>sum+parseInt(color.slice(offset,offset+2),16),0)/3;
        ensure(brightness(randomized.themeColors.background)<80,'dark button produces dark background');
        ensure(new Set(Object.values(randomized.roleColors)).size===5,'five randomized track colors');
        ensure(JSON.stringify(randomized.fonts)===JSON.stringify(beforeRandomize.appearance.fonts),'randomizer preserves fonts');
        ensure(Object.values(randomized.colorAdjustments).every(value=>value===0),'randomizer neutralizes adjustments');
        const randomStyle = getComputedStyle(document.documentElement);
        ensure(randomStyle.getPropertyValue('--accent-primary').trim()===randomized.themeColors.accent,'random theme applied immediately');
        for (const [role,color] of Object.entries(randomized.roleColors)) {
          ensure(randomStyle.getPropertyValue('--role-'+role).trim()===color,'random track color applied: '+role);
        }
        button('Random light mode').click();
        await wait(()=>brightness(JSON.parse(storedSetting(key)).appearance.themeColors.background)>220,'light button produces light background');
        button('Random Mid Tone').click();
        const mid = await wait(()=>{
          const appearance = JSON.parse(storedSetting(key)).appearance;
          return appearance.themeTone === 'mid' && appearance;
        },'Mid Tone palette saved');
        const midStyle = getComputedStyle(document.documentElement);
        const token = name => midStyle.getPropertyValue(name).trim();
        const canvasBrightness = brightness(token('--surface-canvas'));
        ensure(token('--surface-canvas')===mid.themeColors.background && canvasBrightness>125 && canvasBrightness<195,'Mid Tone applies a gray canvas');
        ensure(brightness(token('--surface-button'))>brightness(token('--surface-base')),'Mid Tone lightens controls');
        ensure(brightness(token('--border-strong'))<canvasBrightness && brightness(token('--text-primary'))<canvasBrightness,'Mid Tone uses dark outlines and text');
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===projectBeforeRandomize,'randomizer preserves musical project');
        button('Reset appearance to defaults').click();
        await wait(()=>getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim()==='#3ee3fa','reset randomized palette');
        button('Appearance Score').click();
        const noteShape = await wait(()=>document.querySelector('vc-select[aria-label="Note shape"]'),'note shape combobox');
        ensure(JSON.stringify((await selectOptions(noteShape)).map(option=>option.value))===JSON.stringify(['classic','triangle','instrument','instrument-log']),'note shape choices');
        for (const mode of ['triangle','instrument','classic','instrument-log']) {
          await changeControl(noteShape, mode);
          await wait(()=>JSON.parse(storedSetting(key)).scoreNoteShape===mode,'note shape saved: '+mode);
          ensure(document.querySelector('vc-score-canvas canvas'),'score canvas remains mounted after shape change');
        }

        const ghostToggle = await wait(()=>document.querySelector('[aria-label="Ghost notes from other tracks"]'),'ghost preference');
        ensure(ghostToggle.checked, 'ghost notes default on');
        ghostToggle.click();
        await wait(()=>JSON.parse(storedSetting(key)).scoreGhostNotes===false,'ghost preference off persisted');
        ghostToggle.click();
        await wait(()=>JSON.parse(storedSetting(key)).scoreGhostNotes===true,'ghost preference on persisted');
        button('Appearance General').click();
        await wait(()=>dialog.querySelector('#appearance-title'),'return to general appearance');
        const backdrop=()=>document.querySelector('.cdk-overlay-backdrop');
        ensure(button('Preview').getAttribute('aria-pressed')==='true','Appearance preview defaults on');
        await wait(()=>getComputedStyle(backdrop()).backgroundColor==='rgba(0, 0, 0, 0)','preview clears dimming');
        button('Appearance Arrangement').click();
        await wait(()=>dialog.querySelector('#arrangement-appearance-title'),'arrangement appearance');
        ensure(button('Preview').getAttribute('aria-pressed')==='true','arrangement preview defaults on');
        button('Behavior').click();
        await wait(()=>!backdrop().classList.contains('appearance-preview'),'leaving Appearance disables preview');
        button('Preview').click();
        await wait(()=>backdrop().classList.contains('appearance-preview'),'Preview works outside Appearance');
        button('Preview').click();
        await wait(()=>!backdrop().classList.contains('appearance-preview'),'Preview can be disabled outside Appearance');
        const restart=await wait(()=>button('Restart playback on Compose'),'restart Compose preference');
        ensure(restart.getAttribute('aria-pressed')==='true','restart defaults on');
        restart.click();
        await wait(()=>restart.getAttribute('aria-pressed')==='false','restart toggles off');
        await wait(()=>JSON.parse(storedSetting(key)).restartPlaybackOnCompose===false,'restart preference persisted');
        const poolToggle=button('Limit instrument options to selected pool');
        const bassInstrument=()=>document.querySelector('.track-group.bass vc-menu-select.track-instrument');
        ensure(poolToggle?.getAttribute('aria-pressed')==='true','instrument pool filtering defaults on');
        poolToggle.click();
        await wait(async()=>(await selectOptions(bassInstrument())).length===128,'all GM instruments available when filtering is off');
        const selectedProgram=bassInstrument().getAttribute("value");
        const projectBeforePoolToggle=sessionStorage.getItem('vibecomposer.project.v12');
        poolToggle.click();
        const bassPool=[32,33,34,35,36,37,38,39,43,58,70];
        await wait(async()=>(await selectOptions(bassInstrument())).length<128,'instrument options filtered immediately');
        const expected=[...new Set([...bassPool,Number(selectedProgram)])].sort((a,b)=>a-b);
        ensure(JSON.stringify((await selectOptions(bassInstrument())).map(option=>Number(option.value)))===JSON.stringify(expected),'bass pool plus selected instrument');
        ensure(bassInstrument().getAttribute("value")===selectedProgram,'filter retains selected instrument');
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===projectBeforePoolToggle,'filter does not edit musical project');
        await wait(()=>JSON.parse(storedSetting(key)).limitInstrumentsToPool===true,'pool filter preference persisted');
        poolToggle.click();
        await wait(async()=>(await selectOptions(bassInstrument())).length===128,'toggle restores full instrument catalog');
        await wait(()=>!backdrop().classList.contains('appearance-preview'),'preview only applies in Appearance');
        ensure(getComputedStyle(backdrop()).backgroundColor!=='rgba(0, 0, 0, 0)','other categories dim workspace');
        button('Appearance General').click();
        await wait(()=>backdrop().classList.contains('appearance-preview'),'returning to Appearance restores preview');
        button('Preview').click();
        await wait(()=>!backdrop().classList.contains('appearance-preview'),'preview can be disabled');
        const colorInput=await wait(()=>dialog.querySelector('[aria-label="Bass color"]'),'appearance colors');
        ensure(dialog.querySelectorAll('input[type="color"]').length===14,'nine theme and five role colors');
        const style=()=>getComputedStyle(document.documentElement);
        const checkFavicon=async()=>{
          const icon=document.head.querySelector('link[rel="icon"]');
          ensure(icon?.href.startsWith('data:image/png;base64,'),'tab icon is a local PNG');
          const image=new Image();
          image.src=icon.href;
          await image.decode();
          const canvas=document.createElement('canvas');
          canvas.width=image.width;
          canvas.height=image.height;
          const context=canvas.getContext('2d');
          context.drawImage(image,0,0);
          const [red,green,blue]=context.getImageData(image.width/2,4,1,1).data;
          const color='#'+[red,green,blue].map(value=>value.toString(16).padStart(2,'0')).join('');
          ensure(color===style().getPropertyValue('--accent-primary').trim(),'tab icon follows visible accent');
        };
        await checkFavicon();
        const accentInput=dialog.querySelector('[aria-label="Accent theme color"]');
        accentInput.value='#ab1267'; accentInput.dispatchEvent(new Event('input',{bubbles:true}));
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#ab1267','custom accent');
        await checkFavicon();
        const originalSurface=style().getPropertyValue('--surface-base');
        const originalCellSurface=style().getPropertyValue('--role-bass-cell-surface');
        const surfaceInput=dialog.querySelector('[aria-label="Surface theme color"]');
        const textInput=dialog.querySelector('[aria-label="Text theme color"]');
        surfaceInput.value='#ffffff'; surfaceInput.dispatchEvent(new Event('input',{bubbles:true}));
        textInput.value='#000000'; textInput.dispatchEvent(new Event('input',{bubbles:true}));
        await wait(()=>style().getPropertyValue('--role-bass-header').trim()==='#8ce4ff','role header follows light surface');
        ensure(getComputedStyle(document.querySelector('.track-group.bass .group-heading')).backgroundColor==='rgb(140, 228, 255)','light role header rendered');
        ensure(style().getPropertyValue('--role-bass-cell-surface')===originalCellSurface,'arrangement cell retains its background blend when surface changes');
        ensure(style().getPropertyValue('--role-bass-text').trim()==='#002b38','role text follows dark theme text');
        button('Reset appearance to defaults').click();
        await wait(()=>style().getPropertyValue('--surface-base')===originalSurface,'restore dark surface');
        const changeAdjustment=async(label,value)=>{
          const knob=dialog.querySelector('vc-compact-knob input[aria-label="'+label+'"]');
          ensure(knob && knob.min==='-50' && knob.max==='50','adjustment knob range');
          await changeControl(knob, String(value));
        };
        for (const [label,defaultScope] of [['Brightness','all'],['Hue shift','all'],['Saturation','all']]) {
          const scope=scopeControl(label);
          ensure(scope?.getAttribute('role')==='combobox' && scope.getAttribute('value')===defaultScope,label+' scope default');
          const knob=scope.parentElement.querySelector('vc-compact-knob');
          ensure(scope.getBoundingClientRect().top>=knob.getBoundingClientRect().bottom,label+' scope below knob');
          ensure(JSON.stringify((await selectOptions(scope)).map(option=>option.textContent.trim()))===
            JSON.stringify(['All','Role','App']),label+' scope choices');
        }
        const compose = document.querySelector('.compose-button');
        const master = document.querySelector('vc-compact-knob input[aria-label="Master volume"]');
        const face = master.parentElement.querySelector('.mix-face');
        const outline = getComputedStyle(face).borderColor;
        const neutralArc = getComputedStyle(face).backgroundImage;
        master.value = '199.5';
        master.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(()=>master.getAttribute('aria-valuetext')==='+6.0 dB','boost master volume');
        const boostArc = getComputedStyle(face).backgroundImage;
        ensure(boostArc!==neutralArc && getComputedStyle(face).borderColor===outline,'mix accent changes the arc only');
        ensure(getComputedStyle(compose).backgroundColor==='rgb(242, 181, 68)','default Compose color');
        await changeAdjustment('Brightness',-50);
        await wait(()=>getComputedStyle(compose).backgroundColor==='rgb(121, 90, 34)','Compose follows brightness');
        ensure(style().getPropertyValue('--mix-boost-accent').trim()==='#691414' &&
          getComputedStyle(face).backgroundImage!==boostArc,'boost arc dims with brightness');
        await changeControl(scopeControl('Brightness'), 'role');
        await wait(()=>getComputedStyle(compose).backgroundColor==='rgb(242, 181, 68)','Role brightness excludes Compose');
        ensure(getComputedStyle(face).backgroundImage===boostArc,'Role brightness excludes the master boost arc');
        await changeControl(scopeControl('Brightness'), 'all');
        await changeControl(master, '100');
        await changeAdjustment('Brightness',50);
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#5dffff','brightness scales and clamps');
        await checkFavicon();
        ensure(style().getPropertyValue('--role-melody').trim()==='#ff00ff','brightness adjusts role colors');
        await changeAdjustment('Brightness',0);
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#3ee3fa','brightness returns to original');
        await changeControl(scopeControl('Hue shift'), 'app');
        await changeAdjustment('Hue shift',50);
        await wait(()=>style().getPropertyValue('--accent-primary').trim()!=='#3ee3fa','hue shifts main theme');
        ensure(style().getPropertyValue('--role-melody').trim()==='#d200fb','App hue shift excludes role colors');
        await changeControl(scopeControl('Hue shift'), 'all');
        await wait(()=>style().getPropertyValue('--role-melody').trim()==='#29fb00','All shifts role hues too');
        await changeControl(scopeControl('Hue shift'), 'role');
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#3ee3fa','Role scope restores main theme hue');
        ensure(style().getPropertyValue('--role-melody').trim()==='#29fb00','Role scope retains shifted role hue');
        await changeControl(scopeControl('Brightness'), 'app');
        await changeAdjustment('Brightness',50);
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#5dffff','App brightness adjusts the main theme');
        ensure(style().getPropertyValue('--role-melody').trim()==='#29fb00','App brightness excludes role colors');
        await changeAdjustment('Saturation',-50);
        await wait(()=>style().getPropertyValue('--role-melody').trim()==='#92fb7e','saturation combines with scoped role hue');
        await wait(()=>JSON.parse(storedSetting(key)).appearance.colorAdjustments.saturation===-50,'adjustment persisted');
        ensure(JSON.parse(storedSetting(key)).appearance.roleColors.melody==='#d200fb','chosen color retained');
        const adjustedAccent=style().getPropertyValue('--accent-primary').trim();
        const adjustedCompose=getComputedStyle(compose).backgroundColor;
        button('Apply to Base Colors').click();
        const applied=await wait(()=>{ const appearance=JSON.parse(storedSetting(key)).appearance; return appearance.roleColors.melody==='#92fb7e' && appearance; },'adjusted colors saved');
        ensure(applied.themeColors.accent===adjustedAccent && applied.roleColors.melody==='#92fb7e','apply saves the scoped preview');
        ensure(style().getPropertyValue('--accent-primary').trim()===adjustedAccent &&
          style().getPropertyValue('--role-melody').trim()==='#92fb7e','apply preserves visible colors');
        ensure(getComputedStyle(compose).backgroundColor===adjustedCompose,'apply preserves the Compose color');
        ensure(Object.values(applied.colorAdjustments).every(value=>value===0),'apply neutralizes the knobs');
        ensure(applied.colorAdjustmentScopes.brightness==='app' && applied.colorAdjustmentScopes.hueShift==='role' &&
          applied.colorAdjustmentScopes.saturation==='all','apply retains independent scopes');
        button('Reset appearance to defaults').click();
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#3ee3fa','reset applied palette');
        await changeControl(scopeControl('Brightness'), 'app');
        await changeControl(scopeControl('Hue shift'), 'role');
        for (const [label,value] of [['Background','#100818'],['Surface','#281838'],['App Heading','#382848'],['Inspector background','#211831'],['Transport dock','#123456'],['Role groups background','#504060'],['Text','#e8dfef'],['Border','#78618a'],['Accent','#dd88ee']]) {
          const input=dialog.querySelector('[aria-label="'+label+' theme color"]');
          input.value=value; input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        await wait(()=>style().getPropertyValue('--accent-primary').trim()==='#dd88ee','live main accent');
        ensure(style().getPropertyValue('--surface-base')!==originalSurface,'live main surface');
        ensure(style().getPropertyValue('--surface-canvas').trim()==='#100818','live background');
        ensure(getComputedStyle(document.querySelector('.arrangement-panel > .canvas-heading')).backgroundColor==='rgb(56, 40, 72)','live app heading background');
        ensure(getComputedStyle(document.querySelector('.arrangement-panel')).backgroundColor==='rgb(40, 24, 56)','app heading leaves the arrangement surface independent');
        ensure(getComputedStyle(document.querySelector('.context-inspector')).backgroundColor==='rgb(33, 24, 49)','live inspector background');
        ensure(getComputedStyle(document.querySelector('.transport-dock')).backgroundColor==='rgb(18, 52, 86)','live transport dock background');
        ensure(getComputedStyle(document.querySelector('.context-inspector')).backgroundImage.includes('rgb(18, 52, 86)'),'inspector gradient ends at transport dock color');
        ensure(getComputedStyle(document.querySelector('.track-group')).backgroundColor==='rgb(80, 64, 96)','live role group background');
        ensure(style().getPropertyValue('--surface-role-group-selected').trim()==='#3d2f4a','selected role settings blend toward the page background');
        ensure(/^#[0-9a-f]{6}$/i.test(style().getPropertyValue('--grid-measure').trim()),'concrete canvas palette');
        const previousBassSurface=style().getPropertyValue('--role-bass-surface');
        const previousDrumSurface=style().getPropertyValue('--role-drum-surface');
        colorInput.value='#8855cc'; colorInput.dispatchEvent(new Event('input',{bubbles:true}));
        await wait(()=>style().getPropertyValue('--role-bass').trim()==='#8855cc','live role color');
        ensure(style().getPropertyValue('--role-bass-surface')!==previousBassSurface,'derived bass surface');
        ensure(style().getPropertyValue('--role-drum-surface')===previousDrumSurface,'other role retained');
        const drums=dialog.querySelector('[aria-label="Drums color"]');
        drums.value='#44bb99'; drums.dispatchEvent(new Event('input',{bubbles:true}));
        await wait(()=>style().getPropertyValue('--role-drums').trim()==='#44bb99','live drums');
        ensure(style().getPropertyValue('--role-drum-surface')!==previousDrumSurface,'derived drum surface');
        ensure(style().getPropertyValue('--role-kick').trim()==='#44bb99','derived percussion colors');
        const font=dialog.querySelector('[aria-label="Interface text and controls font"]');
        await changeControl(font, 'Verdana, sans-serif');
        await wait(()=>getComputedStyle(dialog).fontFamily.includes('Verdana'),'live interface font');
        const headings=dialog.querySelector('[aria-label="Headings and track groups font"]');
        await changeControl(headings, 'Georgia, serif');
        await wait(()=>getComputedStyle(dialog.querySelector('h2')).fontFamily.includes('Georgia'),'live heading font');
        const numbers=dialog.querySelector('[aria-label="Numbers and music labels font"]');
        await changeControl(numbers, "'Courier New', monospace");
        await wait(()=>style().getPropertyValue('--font-mono').includes('Courier New'),'live numeric font');
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===before,'appearance changed musical project');
        const footer=dialog.querySelector('.preferences-transfer');
        ensure(footer.querySelectorAll('button').length===3,'transfer buttons');
        ensure(footer.querySelector('button').textContent.trim()==='Import Theme','theme import first');
        ensure(footer.querySelector('a.source-link[href]'),'project source link');
        const explainers=dialog.querySelector('[aria-label="Settings explainers as tooltips"]');
        ensure(explainers.checked,'explainers default to tooltips');
        explainers.click(); await new Promise(resolve=>setTimeout(resolve,30));
        ensure(!dialog.classList.contains('explainers-as-tooltips'),'inline explainers toggle');
        explainers.click(); await new Promise(resolve=>setTimeout(resolve,30));
        ensure(dialog.classList.contains('explainers-as-tooltips'),'tooltip explainers toggle');
        let exported;
        const create=URL.createObjectURL;
        URL.createObjectURL=blob=>{exported=blob;return create(blob);};
        button('Export UI preferences').click();
        const json=await exported.text();
        ensure(JSON.parse(json).appearance.themeColors.accent==='#dd88ee','exported main theme');
        ensure(JSON.parse(json).appearance.themeColors.appHeading==='#382848','exported app heading background');
        ensure(JSON.parse(json).appearance.themeColors.inspector==='#211831','exported inspector background');
        ensure(JSON.parse(json).appearance.themeColors.roleGroups==='#504060','exported role group background');
        ensure(JSON.parse(json).appearance.roleColors.bass==='#8855cc','exported appearance');
        ensure(JSON.parse(json).kind==='vibecomposer-ui-preferences','UI export kind');
        ensure(!JSON.parse(json).tracks,'project excluded from UI export');
        const fileInput=footer.querySelector('[aria-label="Import UI preferences file"]');
        const upload=async text=>{
          const data=new DataTransfer(); data.items.add(new File([text],'preferences.json',{type:'application/json'}));
          fileInput.files=data.files; fileInput.dispatchEvent(new Event('change',{bubbles:true}));
        };
        await upload(before);
        await wait(()=>footer.textContent.includes('Invalid UI preferences'),'reject project as UI preferences');
        ensure(storedSetting(key)===JSON.stringify(JSON.parse(json)),'invalid import changed preferences');
        await upload(json);
        await wait(()=>footer.textContent.includes('UI preferences imported.'),'valid UI import');
        await wait(()=>storedSetting(key)===JSON.stringify(JSON.parse(json)),'imported UI preferences saved');
        const imported=storedSetting(key);
        await upload(JSON.stringify({...JSON.parse(json),appearance:{...JSON.parse(json).appearance,roleColors:{...JSON.parse(json).appearance.roleColors,bass:'invalid'}}}));
        await wait(()=>footer.textContent.includes('Invalid UI preferences'),'invalid appearance rejected');
        ensure(storedSetting(key)===imported,'invalid appearance import atomic');
        await upload(JSON.stringify({...JSON.parse(json),appearance:{...JSON.parse(json).appearance,themeColors:{...JSON.parse(json).appearance.themeColors,accent:'invalid'}}}));
        await wait(()=>footer.textContent.includes('Invalid UI preferences'),'invalid main theme rejected');
        ensure(storedSetting(key)===imported,'invalid main theme import atomic');
        button('Reset appearance to defaults').click();
        await wait(()=>style().getPropertyValue('--role-bass').trim()==='#00c2ff','reset appearance');
        ensure(style().getPropertyValue('--accent-primary').trim()==='#3ee3fa','main theme reset');
        await wait(()=>scopeControl('Hue shift').getAttribute('value')==='all','reset restores All hue scope');
        await upload(json);
        await wait(()=>style().getPropertyValue('--role-bass').trim()==='#8855cc','import reapplies appearance');
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===before,'UI import changed musical project');
        dialog.querySelector('[aria-label="Close settings"]').click();
        button('Edit quick settings').click();
        await wait(()=>button('Reset to default'),'reset button');
        button('Reset to default').click();
        await wait(()=>control(quick(),'transpose')&&!control(quick(),'feedbackCount'),'reset predefined defaults');
        const drumHeader = document.querySelector('.track-group.drums');
        if (drumHeader.querySelector('.collapse-group-button').getAttribute('aria-expanded')==='false') {
          drumHeader.querySelector('.collapse-group-button').click();
        }
        const kitRules = await wait(()=>drumHeader.querySelector('[aria-label="Drum kit reroll rules"]'),'expanded Drums kit rules');
        const rerollStyle = drumHeader.querySelector('vc-select[aria-label="Reroll style"]');
        ensure(rerollStyle?.getAttribute('value')==='any','Any is the default Kit style');
        ensure((await selectOptions(rerollStyle)).map(option=>option.textContent.trim()).join(',')===
          'Any,Deep House,Trap,Reggae,Swing Jazz,DnB,Funk,Trance,Samba,Techno,Synthwave,Disco,Boom Bap,Lo-fi Hip Hop,'+
          'UK Garage,Dubstep,Dub,Afrobeat,Bossa Nova,Blues Shuffle,Indie Rock,Pop Punk,Acoustic Folk,Ambient,Cinematic Pulse','Kit style choices');
        const drumTracks = () => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).tracks.filter(track=>track.role==='drums');
        const beforeStyle = JSON.stringify(drumTracks());
        await changeControl(rerollStyle, 'cinematic-pulse');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).trackGenerationPolicies?.drums?.rerollStyle==='cinematic-pulse',
          'last Kit style saved in the project');
        await changeControl(rerollStyle, 'dnb');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).trackGenerationPolicies?.drums?.rerollStyle==='dnb',
          'Kit style saved in the project');
        ensure(JSON.stringify(drumTracks())===beforeStyle,'selecting a Kit style preserves current tracks');
        for (const [label, value] of [['Density',45],['Stereo width',55],['Experiment',20],['Layering',25],['Ring',25]]) {
          const knob = kitRules.querySelector('input[aria-label="Reroll '+label+' %"]');
          ensure(knob?.matches('input[type="range"]') && +knob.value===value,'Drums kit knob default: '+label);
        }
        await changeControl(kitRules.querySelector('input[aria-label="Reroll Density %"]'), '68');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12')).trackGenerationPolicies?.drums?.density===68,'Kit density saved in the project');
        const mix = drumHeader.querySelector('.track-mix-controls');
        const pan = mix.querySelector('button[aria-label^="Auto pan "]');
        const volume = mix.querySelector('output.knob-value');
        ensure(pan?.getAttribute('aria-description')?.includes('Kit rerolls') && pan.textContent.trim() && !pan.textContent.includes('Auto'),'pan readout is the Auto toggle');
        ensure(Math.abs(pan.getBoundingClientRect().top-volume.getBoundingClientRect().top)<1 &&
          Math.abs(pan.getBoundingClientRect().height-volume.getBoundingClientRect().height)<1,'pan and volume share the same readout line');
        const panText = pan.textContent.trim(), pressed = pan.getAttribute('aria-pressed');
        pan.click();
        await wait(()=>pan.getAttribute('aria-pressed')!==pressed,'pan readout toggles Auto');
        ensure(pan.textContent.trim()===panText,'toggle preserves pan value');
        pan.click();
        await wait(()=>pan.getAttribute('aria-pressed')===pressed,'pan readout toggles back');
        button('Project Settings').click();
        (await wait(()=>button('General'),'project General')).click();
        const rerollMode = await wait(()=>document.querySelector('vc-select[aria-label="Drum reroll mode"]'),'Drum reroll combobox');
        const fitting = button('Accompaniment Fitting');
        ensure(fitting?.getAttribute('aria-pressed')==='true','Accompaniment Fitting defaults on in Project Settings');
        fitting.click();
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.behaviorSettings?.accompanimentFitting===false && fitting.getAttribute('aria-pressed')==='false',
          'Accompaniment Fitting switched off and saved');
        ensure(rerollMode.getAttribute('value')==='kit','Kit defaults on');
        ensure(JSON.stringify((await selectOptions(rerollMode)).map(option=>option.value))===JSON.stringify(['kit','legacy']),'Drum reroll modes');
        await changeControl(rerollMode,'legacy');
        await wait(()=>JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.behaviorSettings?.drumRerollMode==='legacy','Legacy setting committed');
        document.querySelector('[aria-label="Close project settings"]').click();
        await wait(()=>!drumHeader.querySelector('[aria-label="Drum kit reroll rules"]') && !drumHeader.querySelector('[aria-label="Reroll style"]') &&
          drumHeader.querySelector('input[aria-label="Reroll Overrandomize %"]'),'Legacy rules shown in the Drums header');
        ensure(!mix.querySelector('button[aria-label^="Auto pan "]') && mix.querySelectorAll('output.knob-value').length===2,'Legacy keeps the plain pan readout');

        // Reapply customized placement and verify browser storage restoration on reload.
        control(quick(),'transpose').querySelector('.placement-target').click();
        await wait(()=>control(inspector(),'transpose'),'move after reset');
        control(inspector(),'feedbackCount').querySelector('.placement-target').click();
        await wait(()=>control(quick(),'feedbackCount'),'delay after reset');
        button('Save quick settings').click();
        await wait(()=>!quick().querySelector('.placement-target'),'saved');
        sessionStorage.setItem('ui-preferences-reloaded','true'); location.reload(); return;
      }
      await fetch('/result',{method:'POST',body:JSON.stringify({ok:true})});
    } catch(error) { await fetch('/result',{method:'POST',body:JSON.stringify({error:String(error),stack:error.stack})}); }
  })();</script>`;
  let resolve, reject;
  const result = new Promise((done, fail) => { resolve = done; reject = fail; });
  result.catch(() => {}); // CDP setup can fail before the result is awaited.
  const server = createBrowserServer({ root, html: index.replace('</body>', script + '</body>'), resolve, reject });
  await listen(server);
  const profile = fs.mkdtempSync(path.resolve(__dirname, '../.angular/ui-preferences-browser-'));
  const downloadPath = path.join(profile, 'downloads');
  fs.mkdirSync(downloadPath);
  fs.mkdirSync(path.join(profile, 'Default'));
  // Configure before launch so the injected workflow cannot export to the user's Downloads.
  fs.writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({
    download: { default_directory: downloadPath, prompt_for_download: false },
  }));
  const child = launchBrowser(browser, ['--headless', '--remote-debugging-port=0', '--window-size='+width+',1100', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--no-default-browser-check',
    '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port + '/'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const watchdog = watchBrowser(child, reject, 30000);
  let socket;
  try {
    const connection = await connectToPage(child);
    socket = connection.socket;
    const command = connection.command;
    await command('Emulation.setDeviceMetricsOverride', { width, height: 1100, deviceScaleFactor: 1, mobile: false });
    const actual = await result;
    assert.equal(actual.error, undefined, JSON.stringify(actual));
    assert.equal(actual.ok, true);
    // Use trusted mouse input: synthetic change events cannot exercise native popup lifetime.
    const instrumentPoint = await command('Runtime.evaluate', { expression: `(() => {
      const select = document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])');
      const rect = select.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, value: select.getAttribute("value") };
    })()`, returnByValue: true });
    const { x, y, value: beforeWheel } = instrumentPoint.result.value;
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const clickInstrument = async () => {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };
    await clickInstrument();
    await new Promise(resolve => setTimeout(resolve, 100));
    await clickInstrument();
    await command('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 100 });
    await clickInstrument();
    await new Promise(resolve => setTimeout(resolve, 250));
    const wheelSelection = await command('Runtime.evaluate', { expression: `document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])').getAttribute("value")`, returnByValue: true });
    assert.notEqual(wheelSelection.result.value, beforeWheel, 'trusted wheel changes the remembered instrument');
    const popup = await command('Runtime.evaluate', { expression: `document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])').getAttribute('aria-expanded')`, returnByValue: true });
    assert.equal(popup.result.value, 'true', 'selection menu stays open after open-close-wheel-immediate-reopen');
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    const press = async (key, code, windowsVirtualKeyCode) => {
      await command('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, ...(key === 'Enter' ? { text: '\r' } : {}) });
      await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
    };
    await command('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: 100 });
    await press(' ', 'Space', 32);
    await new Promise(resolve => setTimeout(resolve, 250));
    const keyboardPopup = await command('Runtime.evaluate', { expression: `(() => {
      const trigger = document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])');
      return { expanded: trigger.getAttribute('aria-expanded'), value: trigger.getAttribute("value") };
    })()`, returnByValue: true });
    assert.equal(keyboardPopup.result.value.expanded, 'true', 'Space opens a stable popup immediately after wheel input');
    await press('ArrowDown', 'ArrowDown', 40);
    await press('Escape', 'Escape', 27);
    const cancelledSelection = await command('Runtime.evaluate', { expression: `document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])').getAttribute("value")`, returnByValue: true });
    assert.equal(cancelledSelection.result.value, keyboardPopup.result.value.value, 'Escape cancels keyboard browsing without changing selection');
    await press(' ', 'Space', 32);
    await new Promise(resolve => setTimeout(resolve, 40));
    await press('Home', 'Home', 36);
    await press('ArrowRight', 'ArrowRight', 39);
    await new Promise(resolve => setTimeout(resolve, 100));
    await press('End', 'End', 35);
    const activeChoice = await command('Runtime.evaluate', { expression: `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const trigger = document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])');
      const active = document.activeElement;
      resolve({ value: trigger.getAttribute("value"), next: active?.getAttribute('data-value') });
    })))`, awaitPromise: true, returnByValue: true });
    assert.equal(activeChoice.result.value.value, cancelledSelection.result.value, 'keyboard navigation alone does not commit');
    assert.ok(activeChoice.result.value.next, 'keyboard focus reaches the submenu option');
    await press('Enter', 'Enter', 13);
    await new Promise(resolve => setTimeout(resolve, 40));
    const committedChoice = await command('Runtime.evaluate', { expression: `(() => {
      const trigger = document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])');
      return { value: trigger.getAttribute("value"), expanded: trigger.getAttribute('aria-expanded') };
    })()`, returnByValue: true });
    assert.equal(committedChoice.result.value.value, activeChoice.result.value.next, 'Enter commits the activated option');
    assert.equal(committedChoice.result.value.expanded, 'false', 'Enter closes the popup');
    const popupGeometry = await command('Runtime.evaluate', { expression: `(async () => {
      const trigger = document.querySelector('vc-select.track-channel:not([aria-disabled="true"])');
      const previous = trigger.getAttribute('style');
      const results = [];
      for (const edge of ['bottom', 'top']) {
        Object.assign(trigger.style, { position: 'fixed', left: '12px', top: edge === 'bottom' ? (innerHeight - 36) + 'px' : '12px', width: '140px', zIndex: '9999' });
        const panel = await selectPopup(trigger);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const anchor = trigger.getBoundingClientRect(), bounds = panel.getBoundingClientRect();
        results.push({ edge, fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
          correctSide: edge === 'bottom' ? bounds.bottom <= anchor.top : bounds.top >= anchor.bottom,
          scrolls: panel.scrollHeight > panel.clientHeight });
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      if (previous === null) trigger.removeAttribute('style'); else trigger.setAttribute('style', previous);
      return results;
    })()`, awaitPromise: true, returnByValue: true });
    assert.equal(popupGeometry.exceptionDetails, undefined, JSON.stringify(popupGeometry));
    assert.ok(popupGeometry.result.value.every(result => result.fits && result.correctSide && result.scrolls), JSON.stringify(popupGeometry.result.value));
    const channel = 'vc-select.track-channel:not([aria-disabled="true"])';
    const waitFor = async (predicate, message) => {
      const result = await command('Runtime.evaluate', { expression: `(async () => {
        for (let i = 0; i < 150; i++) {
          const value = (${predicate})();
          if (value) return value;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      })()`, awaitPromise: true, returnByValue: true });
      assert.ok(result.result.value, message);
      return result.result.value;
    };
    const clickAt = async ({ x, y }) => {
      await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };
    const clickControl = async selector => clickAt(await waitFor(`() => {
      const control = document.querySelector(${JSON.stringify(selector)});
      if (!control) return;
      control.scrollIntoView({ block: 'nearest' });
      const rect = control.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }`, 'control is available: ' + selector));
    const trigger = `document.querySelector(${JSON.stringify(channel)})`;
    await clickControl(channel);
    await clickAt(await waitFor(`() => {
      const trigger = ${trigger};
      const panel = document.getElementById(trigger.getAttribute('aria-controls'));
      if (document.activeElement !== trigger || !panel) return;
      const option = panel.querySelector('[role="option"]:not([aria-disabled="true"])');
      if (!option) return;
      const rect = option.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }`, 'pointer-opened channel combobox keeps focus while expanded'));
    await waitFor(`() => ${trigger}.getAttribute('aria-expanded') === 'false' && document.activeElement !== ${trigger}`,
      'choosing a channel releases the closed combobox');
    await press(' ', 'Space', 32);
    await waitFor(`() => document.querySelector('.play-button').ariaLabel === 'Pause'`, 'Space starts playback after choosing a channel');
    await clickControl('.harmony-compose-star');
    await waitFor(`() => !document.activeElement.matches('.harmony-compose-star')`, 'pointer button releases focus');
    await press(' ', 'Space', 32);
    await waitFor(`() => document.querySelector('.play-button').ariaLabel === 'Resume'`, 'Space pauses after clicking a toggle');
    await clickControl('.midi-port-button');
    await clickControl('.midi-menu [role="menuitemradio"]:not([aria-disabled="true"])');
    await waitFor(`() => !document.querySelector('.midi-menu') && !document.activeElement.matches('.midi-port-button')`,
      'choosing a MIDI output releases the menu trigger');
    await press(' ', 'Space', 32);
    await waitFor(`() => document.querySelector('.play-button').ariaLabel === 'Pause'`, 'Space resumes after a menu selection');
    await clickControl('.stop-button');
    await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    const restoredTitle = await command('Runtime.evaluate', { expression: `new Promise(resolve => requestAnimationFrame(() => resolve(document.querySelector('vc-menu-select.track-instrument:not([aria-disabled="true"])').getAttribute('aria-description'))))`, awaitPromise: true, returnByValue: true });
    assert.ok(restoredTitle.result.value.startsWith('Instrument:'), 'instrument tooltip remains available');
    const exported = JSON.parse(await readBrowserDownload(child, 'vibecomposer-ui-preferences.json'));
    assert.equal(exported.kind, 'vibecomposer-ui-preferences');
    assert.equal(exported.appearance.themeColors.accent, '#dd88ee');
    const screenshot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.resolve(__dirname, '../.angular/quick-settings-' + width + '.png'), Buffer.from(screenshot.data, 'base64'));
    await command('Runtime.evaluate', { expression: "[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Edit quick settings').click()" });
    await new Promise(resolve => setTimeout(resolve, 100));
    const layout = await command('Runtime.evaluate', { expression: `(() => {
      const arrangement=document.querySelector('vc-arrangement-overview .arrangement-panel').getBoundingClientRect();
      const heading=document.querySelector('.part-settings-heading').getBoundingClientRect();
      return { arrangementBottom: arrangement.bottom, headingTop: heading.top };
    })()`, returnByValue: true });
    assert.ok(layout.result.value.headingTop >= layout.result.value.arrangementBottom, 'arrangement overlaps save/reset header');
    const editingScreenshot = await command('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.resolve(__dirname, '../.angular/quick-settings-edit-' + width + '.png'), Buffer.from(editingScreenshot.data, 'base64'));

  } finally {
    await closeBrowser({ child, server, socket, watchdog });
  }
});


for (const width of [780, 1440, 2560, 3840]) test(width === 780
  ? 'workspace controls remain visible at 780px'
  : `workspace width limits use available space and persist at ${width}px`, { skip: !browser }, async () => {
  const root = requireProductionBuild();
  const script = `<script>${observeSettings}(async () => {
    const wait = async (read, label) => {
      for (let i=0;i<200;i++) { const value=read(); if(value)return value; await new Promise(r=>setTimeout(r,25)); }
      throw new Error(label);
    };
    const ensure = (value, label) => { if(!value)throw new Error(label); };
    const settle = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const read = () => JSON.parse(storedSetting('vibecomposer.ui-preferences.v1'));
    const open = async () => {
      document.querySelector('.project-tools [aria-label="Settings"]').click();
      const tab = await wait(()=>document.querySelector('[aria-label="Appearance General"]'),'appearance tab');
      tab.click();
      return await wait(()=>document.querySelector('[aria-label="Window width limit"]'),'width preference');
    };
    try {
      await wait(()=>innerWidth===${width} && document.querySelector('.project-tools [aria-label="Settings"]'),'workspace');
      await document.fonts.ready;
      const before = sessionStorage.getItem('vibecomposer.project.v12');
      const restored = sessionStorage.getItem('width-limit-reloaded');
      let control = await open();
      const measure = async limit => {
        await settle(); await settle();
        const frame=document.querySelector('.app-frame').getBoundingClientRect();
        const gutter=innerWidth<=900?40:48;
        const expected=Math.min(document.documentElement.clientWidth-gutter,limit==='none'?Infinity:Number(limit));
        ensure(Math.abs(frame.width-expected)<=1,'frame width: '+JSON.stringify({limit,frame:frame.toJSON(),expected}));
        ensure(frame.left>=0 && frame.right<=innerWidth,'frame fits viewport');
        ensure(document.documentElement.scrollWidth<=innerWidth,'no horizontal page overflow');
        const middle=document.querySelector('.song-canvas').getBoundingClientRect();
        if(innerWidth>1050) {
          const tracks=document.querySelector('.track-browser').getBoundingClientRect();
          const inspector=document.querySelector('#part-inspector').getBoundingClientRect();
          const workspace=document.querySelector('.workspace-canvas');
          const gap=parseFloat(getComputedStyle(workspace).columnGap);
          ensure(Math.abs(middle.width-(workspace.clientWidth-tracks.width-inspector.width-2*gap))<=1,'middle fills remaining space');
          const dock=document.querySelector('.transport-dock').getBoundingClientRect();
          ensure(Math.abs(dock.width-frame.width)<=1,'dock follows workspace limit: '+JSON.stringify({frame:frame.toJSON(),dock:dock.toJSON()}));
          for(const selector of ['vc-arrangement-overview','.part-settings-panel','.score-panel']) {
            const panel=document.querySelector(selector);
            if(panel)ensure(Math.abs(panel.getBoundingClientRect().width-middle.width)<=1,selector+' fills middle');
          }
        }
        return {frame:frame.width,middle:middle.width};
      };
      if (innerWidth === 780) {
        await changeControl(control, '1440');
        await wait(() => control.getAttribute('value') === '1440', 'width selection');
        document.querySelector('[aria-label="Close settings"]').click();
        await measure('1440');
        const edit = await wait(() => [...document.querySelectorAll('button')]
          .find(button => button.textContent.trim() === 'Edit quick settings'), 'quick settings');
        edit.click();
        const target = await wait(() => document.querySelector('.part-settings-panel .placement-target'), 'quick placement controls');
        target.scrollIntoView({ block: 'nearest' });
        await settle();
        const bounds = target.getBoundingClientRect();
        ensure(bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.right <= innerWidth
          && bounds.top >= 0 && bounds.bottom <= innerHeight,
          'quick placement controls fit the narrow viewport');
      } else if(restored) {
        ensure(read().appearance.windowWidthLimit==='1600','stored width restored');
        document.querySelector('[aria-label="Close settings"]').click();
        await measure('1600');
      } else {
        ensure((read()?.appearance.windowWidthLimit??'none')==='none','default is unlimited');
        ensure(JSON.stringify((await selectOptions(control)).map(option=>option.value))===JSON.stringify(['none','1440','1600','1920','2560','3840']),'width choices');
        let unlimited;
        for(const limit of ['none','1440','1600','1920','2560','3840']) {
          await changeControl(control,limit);
          if(limit!=='none')await wait(()=>read()?.appearance.windowWidthLimit===limit,'preference saved');
          document.querySelector('[aria-label="Close settings"]').click();
          const bounds=await measure(limit);
          if(limit==='none')unlimited=bounds;
          else ensure(bounds.frame<=unlimited.frame+1 && bounds.middle<=unlimited.middle+1,'limits cap available space');
          if(limit==='none' && innerWidth>=2560)ensure(bounds.frame>1980,'unlimited exceeds previous cap');
          control=await open();
        }
        await changeControl(control,'1600');
        await wait(()=>read().appearance.windowWidthLimit==='1600','reload preference');
        ensure(sessionStorage.getItem('vibecomposer.project.v12')===before,'layout leaves project unchanged');
        sessionStorage.setItem('width-limit-reloaded','true');location.reload();return;
      }
      await fetch('/result',{method:'POST',body:JSON.stringify({ok:true})});
    } catch(error) { await fetch('/result',{method:'POST',body:JSON.stringify({error:error.stack})}); }
  })();</script>`;
  let resolve, reject;
  const result = new Promise((done, fail) => { resolve=done;reject=fail; });
  result.catch(()=>{});
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace('</body>',script+'</body>');
  const server=createBrowserServer({root,html,resolve,reject});await listen(server);
  const profile=fs.mkdtempSync(path.resolve(__dirname,'../.angular/window-width-'));
  const child=launchBrowser(browser,['--headless','--remote-debugging-port=0','--disable-gpu','--no-first-run',
    '--disable-background-networking','--window-size='+width+',1100','--user-data-dir='+profile,
    'http://127.0.0.1:'+server.address().port+'/'],{stdio:['ignore','ignore','pipe']});
  const watchdog=watchBrowser(child,reject,45000);let socket;
  try {
    const connection=await connectToPage(child);socket=connection.socket;
    await connection.command('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
    const actual=await result;assert.equal(actual.error,undefined,JSON.stringify(actual));assert.equal(actual.ok,true);
    const screenshot=await connection.command('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.resolve(__dirname,'../.angular/window-width-'+width+'.png'),Buffer.from(screenshot.data,'base64'));
  } finally {await closeBrowser({child,server,socket,watchdog});}
});
