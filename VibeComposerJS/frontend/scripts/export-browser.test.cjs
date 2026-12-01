const { observeSettings } = require('./support/workspace-browser.cjs');
const { findBrowser, createBrowserServer, listen, launchBrowser, closeBrowser, watchBrowser, requireProductionBuild } = require('./support/browser-harness.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { DEFAULT_PROJECT, DEFAULT_TRACKS } = require('./music-loader.cjs').loadMusic('../project/project-defaults.ts');
const browser = findBrowser();

for (const { width, missingMethod, sampler, chiptune, lateClock, stems } of [
  { width: 1440, stems: true }, { width: 780 }, { width: 1440, sampler: true },
  { width: 1440, chiptune: true },
  { width: 1440, missingMethod: 'suspend' },
  { width: 1440, missingMethod: 'resume' },
  { width: 1440, lateClock: true },
]) test(`production export menu and offline Opus download at ${width}px${sampler ? ' with GM sampler' : ''}${chiptune ? ' with Chiptune' : ''}${missingMethod ? ` without ${missingMethod}` : ''}${lateClock ? ' with a late render clock' : ''}`, { skip: !browser }, async () => {
  const root = requireProductionBuild();
  const sf2Base64 = sampler ? fs.readFileSync(path.join(__dirname, '../../Super_Nintendo_Unofficial_update.sf2')).toString('base64') : '';
  const trackId = 'track-bass-1';
  const presence = Object.fromEntries(DEFAULT_TRACKS.map(track => [track.id, true]));
  const project = { ...DEFAULT_PROJECT, name: 'Export: test', seed: '42', transposeSemitones: 7, tracks: DEFAULT_TRACKS.map(track => ({
    ...track, mix: { ...track.mix, program: chiptune ? 13 : 19, solo: track.id === trackId, panPercent: -100 },
  })), arrangement: [
    { id: 'first', type: 'VERSE1', measures: 1, trackPresence: presence, context: { tempoBpm: 120 },
      trackPhrases: { [trackId]: [{ id: 'sustain', midi: 48, startBeat: .5, durationBeats: 5, velocity: 100 }] } },
    { id: 'second', type: 'VERSE2', measures: 1, trackPresence: presence, context: { tempoBpm: 60 },
      trackPhrases: { [trackId]: [{ id: 'late', midi: 48, startBeat: 3.6, durationBeats: .125, velocity: 100 }] } },
  ] };
  const stemTracks = stems ? [
    ...project.tracks.map(track => ({ ...track, mix: { ...track.mix,
      solo: track.role !== 'drums', muted: track.role === 'chords', volumePercent: track.role === 'arpeggio' ? 0 : 100,
    } })),
    { ...project.tracks[1], id: 'track-bass-2', name: 'B2', midiChannel: 5, mix: { ...project.tracks[1].mix, panPercent: 100 } },
    { ...project.tracks[1], id: 'track-bass-3', name: 'B3', midiChannel: 6, mix: { ...project.tracks[1].mix, muted: true } },
  ] : [];
  const stemProject = { ...project, name: 'Stem test', tracks: stemTracks, arrangement: project.arrangement.map((section, index) => ({
    ...section,
    trackPresence: Object.fromEntries(stemTracks.map(track => [track.id, index === 0 || track.role !== 'melody'])),
    trackPhrases: Object.fromEntries(stemTracks.map(track => [track.id, [{
      id: `note-${track.id}`, midi: track.role === 'drums' ? 36 : 48, durationBeats: .4, velocity: 100,
      startBeat: track.name === 'B1' ? .5 : track.name === 'B2' ? 2 : 3.3,
    }]])),
  })) };
  const sharedTracks = [33, 73].map((program, index) => ({
    ...project.tracks.find(track => track.id === trackId),
    id: `shared-${index}`, name: `Shared ${index + 1}`, midiChannel: 3,
    mix: { program, volumePercent: 100, panPercent: 0, muted: false, solo: false },
  }));
  const sharedProject = { ...project, name: 'Shared MIDI', tracks: sharedTracks, arrangement: [{
    ...project.arrangement[0], trackPresence: { 'shared-0': true, 'shared-1': true },
    trackPhrases: Object.fromEntries(sharedTracks.map((track, index) => [track.id,
      [{ id: track.id, midi: 48 + index * 12, startBeat: 0, durationBeats: 2, velocity: 100 }]])),
  }] };
  const script = `<script>${observeSettings}
    sessionStorage.setItem('vibecomposer.project.v12', ${JSON.stringify(JSON.stringify(project))});
    (async () => {
      const wait = async (read, label) => {
        for (let i=0;i<400;i++) { const value=read(); if(value) return value; await new Promise(r=>setTimeout(r,25)); }
        throw Error('Timed out: '+label);
      };
      const ensure = (value,label) => { if(!value) throw Error(label); };
      const downloads = [];
      const renderProgress = [];
      let completionGlow = false;
      const noticeObserver = new MutationObserver(() => {
        const notice = document.querySelector('.project-message');
        const match = notice?.textContent.match(/Rendering audio: (\\d+)%/);
        if (match) {
          const percent = Number(match[1]);
          if (renderProgress.at(-1) !== percent) renderProgress.push(percent);
          if (percent === 100) {
            completionGlow ||= notice.classList.contains('export-finishing')
              && getComputedStyle(notice, '::after').animationName.includes('export-border-orbit');
          }
        }
      });
      noticeObserver.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
      const unhandledRejections = [];
      addEventListener('unhandledrejection', event => unhandledRejections.push(String(event.reason)));
      let offlineResumes = 0;
      const sourceStartTimes = [];
      const readClock = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime').get;
      if (${Boolean(lateClock)}) Object.defineProperty(OfflineAudioContext.prototype, 'currentTime', {
        get() {
          const now = readClock.call(this);
          return now > 0 ? now + 2 : now;
        },
      });
      for (const { prototype } of [AudioBufferSourceNode, OscillatorNode]) {
        const nativeStart = prototype.start;
        prototype.start = function(...args) {
          if (this.context instanceof OfflineAudioContext && this.context.sampleRate === 48000) {
            sourceStartTimes.push({ now: readClock.call(this.context), start: args[0], hz: this.frequency?.value });
          }
          return nativeStart.apply(this, args);
        };
      }
      const nativeOfflineResume = OfflineAudioContext.prototype.resume;
      OfflineAudioContext.prototype.resume = function(...args) {
        offlineResumes++;
        return nativeOfflineResume.apply(this, args);
      };
      // Exercise Firefox's missing checkpoint APIs while retaining real audio rendering.
      const missingMethod = ${JSON.stringify(missingMethod ?? null)};
      if (missingMethod) Object.defineProperty(OfflineAudioContext.prototype, missingMethod, { value: undefined, configurable: true });
      HTMLAnchorElement.prototype.click = function() { downloads.push({ name: this.download, blob: fetch(this.href).then(r=>r.blob()) }); };
      const menu = () => document.querySelector('[role="menu"][aria-label="Export"]');
      const item = label => [...menu().querySelectorAll('button')].find(button=>button.textContent.trim()===label);
      const key = (target, value) => target.dispatchEvent(new KeyboardEvent('keydown', {
        key:value, keyCode: {ArrowDown:40,ArrowRight:39,Escape:27}[value], bubbles:true,cancelable:true,
      }));
      const audioMenu = async (region = false, keyboard = false) => {
        const label = region ? 'Export Audio (region)' : 'Export Audio';
        const parent = await wait(() => menu() && item(label), label);
        if (keyboard) { parent.focus(); key(parent, 'ArrowRight'); }
        else parent.click();
        const submenu = await wait(() => document.querySelector('[role="menu"][aria-label="' + label + '"]'), label + ' submenu');
        const buttons = [...submenu.querySelectorAll('button')];
        ensure(buttons.map(button => button.textContent.trim()).join(',') === 'Mix,Role Stems,Individual Stems', 'audio export choices');
        const bounds = submenu.getBoundingClientRect();
        ensure(bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight, 'audio submenu inside viewport');
        if (keyboard) ensure(document.activeElement === buttons[0], 'keyboard submenu focus');
        return choice => buttons.find(button => button.textContent.trim() === choice).click();
      };
      const selectSecondSection = () => {
        const overview = document.querySelector('vc-arrangement-overview canvas');
        const bounds = overview.getBoundingClientRect();
        overview.dispatchEvent(new MouseEvent('click', {bubbles:true, clientX:bounds.left+bounds.width*.8, clientY:bounds.top+15}));
      };
      const NativeAudioContext = window.AudioContext;
      let realtimeContexts = 0;
      window.AudioContext = class { constructor() { realtimeContexts++; throw Error('Export opened a realtime context'); } };
      try {
        if (${Boolean(sampler)}) {
          const engineSelect = await wait(() => document.querySelector(':is(vc-select, vc-menu-select)[aria-label="Audio instrument engine"]'), 'instrument selector');
          const projectNormalization = async () => {
            document.querySelector('[aria-label="Project Settings"]').click();
            const dialog = await wait(() => document.querySelector('vc-settings-dialog'), 'Project Settings');
            (await wait(() => dialog.querySelector('.settings-sidebar [aria-label="MIDI"]'), 'project MIDI page')).click();
            return await wait(() => dialog.querySelector('[aria-label="Instrument loudness normalization"]'), 'normalization checkbox');
          };
          const savedNormalization = () => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.behaviorSettings?.normalizeInstrumentLoudness ?? true;
          const initialNormalization = await projectNormalization();
          ensure(initialNormalization.checked, 'normalization defaults on');
          initialNormalization.click();
          await wait(() => savedNormalization() === false, 'disabled normalization saved in the project');
          document.querySelector('[aria-label="Close project settings"]').click();
          document.querySelector('[aria-label="Settings"]').click();
          const settings = await wait(() => document.querySelector('vc-settings-dialog'), 'soundfont settings');
          (await wait(() => settings.querySelector('[aria-label="New Project Defaults MIDI"]'), 'new-project MIDI page')).click();
          const defaultNormalization = await wait(() => settings.querySelector('[aria-label="Instrument loudness normalization"]'), 'normalization default');
          ensure(defaultNormalization.checked && savedNormalization() === false, 'the new-project default stays on');
          (await wait(() => [...settings.querySelectorAll('.settings-sidebar button')].find(b => b.querySelector('span')?.textContent.trim() === 'MIDI'), 'MIDI category')).click();
          const input = await wait(() => settings.querySelector('input[aria-label="Load soundfont"]'), 'soundfont picker');
          const bytes = Uint8Array.from(atob('${sf2Base64}'), c => c.charCodeAt(0));
          const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'SNES.sf2'));
          input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
          await wait(() => !input.disabled && settings.textContent.includes('Loaded SNES.sf2.'), 'soundfont loaded');
          const upload = async (name, oversized = false) => {
            const selected = new File([bytes], name);
            if (oversized) Object.defineProperty(selected, 'size', { value: 250 * 1048576 + 1 });
            const items = new DataTransfer(); items.items.add(selected); input.files = items.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            await wait(() => !input.disabled && settings.textContent.includes(oversized ? '250 MiB or smaller' : 'Loaded ' + name + '.'), name);
          };
          await upload('oversized.sf2', true);
          ensure(settings.querySelectorAll('[aria-label^="Unload "]').length === 1, 'oversized font does not evict');
          for (const name of ['Second.sf2', 'Third.sf2', 'Fourth.sf2']) await upload(name);
          const options = await selectOptions(engineSelect);
          const engineMenu = await selectPopup(engineSelect);
          ensure(engineMenu.querySelector('[data-action="load-soundfont"][role="menuitem"]'), 'soundfont load is an action');
          engineSelect.click();
          ensure(options.length === 6 && !options.some(o => o.textContent.includes('SNES.sf2')), 'fourth load evicts oldest; three fonts plus three synths');
          ensure(options.find(o => o.value === 'sgm-prototype')?.textContent.includes('SGM (TinySynth)'), 'SGM has a built-in selector entry');
          const second = options.find(o => o.textContent.includes('Second.sf2'));
          await changeControl(engineSelect, second.value);
          settings.querySelector('[aria-label="Unload Second.sf2"]').click();
          await wait(() => engineSelect.getAttribute('value') === 'synth', 'unloading selected font chooses synth');
          ensure(!document.querySelector('.track-group.bass .track-instrument-tone'), 'fallback hides the unavailable patch controls');
          const fourth = (await selectOptions(engineSelect)).find(o => o.textContent.includes('Fourth.sf2'));
          await changeControl(engineSelect, fourth.value);
          settings.querySelector('[aria-label="Close settings"]').click();
          const normalization = await projectNormalization();
          ensure(!normalization.checked, 'project setting remains off');
          const projectSettings = normalization.closest('vc-settings-dialog');
          normalization.click();
          await wait(() => savedNormalization() === true, 'enabled normalization saved in the project');
          await wait(() => projectSettings.textContent.includes('Calibrating instrument loudness:'), 'calibration progress while settings is open');
          await wait(() => projectSettings.textContent.includes('Loudness normalization ready for Fourth.sf2.'), 'soundfont ready before playback or export');
          ensure(downloads.length === 0, 'calibration does not require exporting');
          await changeControl(engineSelect, 'synth');
          await wait(() => !projectSettings.querySelector('[role="status"]'), 'TinySynth clears soundfont calibration status');
          await changeControl(engineSelect, 'chiptune');
          ensure(!projectSettings.querySelector('[role="status"]'), 'Chiptune shows no calibration status');
          await changeControl(engineSelect, 'sgm-prototype');
          await wait(() => JSON.parse(sessionStorage.getItem('vibecomposer.project.v12'))?.soundbankName === 'sgm-prototype',
            'project saves the SGM soundbank key');
          ensure(!projectSettings.querySelector('[role="status"]'), 'SGM shows no calibration status');
          await changeControl(engineSelect, fourth.value);
          await wait(() => projectSettings.textContent.includes('Loudness normalization ready for Fourth.sf2.'), 'cached soundfont ready after reselection');
          projectSettings.querySelector('[aria-label="Close project settings"]').click();
        }
        if (${!!chiptune}) {
          const engineSelect = await wait(() => document.querySelector(':is(vc-select, vc-menu-select)[aria-label="Audio instrument engine"]'), 'instrument selector');
          await changeControl(engineSelect, 'chiptune');
        }
        if (${Boolean(sampler || chiptune)}) {
          const controls = await wait(() => document.querySelector('.track-group.bass .track-instrument-tone'), 'selected patch tone controls');
          ensure(controls.querySelectorAll('input').length === 6, 'every tone control is available for the selected engine');
          const vibrato = controls.querySelector('input[aria-label="Vibrato B1"]');
          vibrato.value = '20';
          vibrato.dispatchEvent(new Event('change', { bubbles: true }));
          await wait(() => vibrato.getAttribute('aria-valuetext') === '20 cents', 'vibrato depth');
        }
        const trigger = await wait(()=>document.querySelector('button[aria-label="Export"]'), 'export trigger');
        trigger.focus(); key(trigger,'ArrowDown');
        await wait(()=>menu() && menu().contains(document.activeElement),'keyboard menu focus');
        const rect=menu().getBoundingClientRect();
        ensure(rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight,'menu inside viewport');
        key(document.activeElement,'ArrowDown');
        ensure(document.activeElement===item('Export MIDI with Spare Channels'),'spare channel option is keyboard accessible');
        key(document.activeElement,'ArrowDown');
        ensure(document.activeElement===item('Export Project'),'arrow navigation');
        key(document.activeElement,'Escape');
        await wait(()=>!menu() && document.activeElement===trigger,'Escape restores focus');
        trigger.click(); await wait(menu,'project menu'); item('Export Project').click();
        await wait(()=>downloads.length===1,'project download');
        const saved=JSON.parse(await (await downloads[0].blob).text());
        const filenamePattern = /^\\d{8}_\\d{2}-\\d{2}_G_${project.tempoBpm}_${project.seed}_Export- test/;
        ensure(!Object.hasOwn(saved, 'key') && saved.transposeSemitones===7,'project export stores global transpose');
        if (${Boolean(sampler)}) ensure(saved.soundbankName==='Fourth.sf2','project export stores the selected soundfont filename');
        if (${Boolean(sampler || chiptune)}) ensure(saved.tracks.find(track=>track.id==='track-bass-1').instrumentTone?.vibratoCents===20, 'project export keeps the edited tone');
        ensure(saved.name==='Export: test' && filenamePattern.test(downloads[0].name) && downloads[0].name.endsWith('.vibe.json'),'project export preserved with automatic filename');
        trigger.click(); await wait(menu,'MIDI menu'); item('Export MIDI').click();
        await wait(()=>downloads.length===2,'MIDI download');
        const midi=await (await downloads[1].blob).arrayBuffer();
        ensure(new TextDecoder().decode(midi.slice(0,4))==='MThd' && filenamePattern.test(downloads[1].name) && downloads[1].name.endsWith('.mid'),'MIDI export');
        trigger.click(); (await audioMenu(false, true))('Mix');
        trigger.click(); await wait(menu,'busy menu');
        ensure([...menu().querySelectorAll('button')].some(b=>b.disabled && b.textContent.includes('Audio')),'duplicate audio export disabled');
        key(document.activeElement,'Escape');
        await wait(()=>downloads.length===3,'audio download');
        const exportMessage = await wait(() => {
          const message = document.querySelector('.project-message span')?.textContent;
          return message && !message.startsWith('Rendering audio:') ? message : undefined;
        }, 'final audio export message');
        ensure(${Boolean(lateClock)} ? exportMessage.includes('Timing may differ from playback. 1 note was scheduled late') : exportMessage === 'Audio exported.',
          'export reports late scheduling: '+exportMessage);
        ensure(realtimeContexts===0,'offline export never opens audio device');
        const audio=await downloads[2].blob;
        ensure(filenamePattern.test(downloads[2].name) && downloads[2].name.endsWith('.opus') && audio.type.includes('audio/ogg'),'Opus filename and MIME');
        const bytes=await audio.arrayBuffer();
        ensure(new TextDecoder().decode(bytes.slice(0,4))==='OggS','Ogg container');
        const context=new NativeAudioContext({sampleRate:48000});
        try {
          const decoded=await context.decodeAudioData(bytes);
          const maxDuration = ${chiptune ? 6.4 : 6.1}; // Chiptune xylophone releases for 0.63s after the late note.
          ensure(decoded.numberOfChannels===2 && decoded.duration>6 && decoded.duration<maxDuration,
            'full tempo-mapped arrangement and release tail: '+decoded.duration);
          const rms=(channel,from,to)=> {
            const data=decoded.getChannelData(channel).subarray(from*48000,to*48000);
            return Math.sqrt(data.reduce((sum,v)=>sum+v*v,0)/data.length);
          };
          ensure(rms(0,1,1.5)>.001 && rms(0,3,3.25)>.001,'sustain crosses section tempo change');
          ensure(rms(1,1,1.5)<.00001,'pan and solo exclude other tracks');
          ensure(rms(0,5,5.5)<.00001,'voice release ends and trailing section stays silent');
          ensure(rms(0,5.62,5.7)>.001,'late note remains audible');
          ensure(sourceStartTimes.some(({now,start}) => start>5.5 && start>=now && (missingMethod ? now===0 : now>0)),
            'later notes are scheduled at the expected offline clock position');
          if (${Boolean(sampler || chiptune)}) ensure(sourceStartTimes.some(({start,hz}) => start>5.5 && hz===5), 'audio export schedules the edited vibrato');
        } finally { await context.close(); }
        ensure(offlineResumes===(missingMethod ? 0 : 19),'only supported render checkpoints suspend and resume');
        ensure(renderProgress[0]===0 && renderProgress.at(-1)===100,'render progress runs from 0 to 100: '+renderProgress);
        if (!missingMethod) ensure(renderProgress.some(percent=>percent>0 && percent<100),'intermediate render progress visible');
        ensure(renderProgress.every((percent,index)=>!index || percent>renderProgress[index-1]),'render progress increases');
        ensure(completionGlow,'100% render progress shows animated completion border');
        document.querySelector('[aria-label="Settings"]').click();
        const settings = await wait(()=>document.querySelector('vc-settings-dialog'),'settings');
        (await wait(()=>[...settings.querySelectorAll('.settings-sidebar button')].find(b=>b.textContent.trim()==='Project'),'Project category')).click();
        const fields = await wait(()=>settings.querySelector('.export-name-fields'),'filename toggles');
        ensure(fields.querySelectorAll('button').length===5,'five filename fields enabled by default');
        const preview = () => settings.querySelector('.export-name-preview').textContent.trim();
        await wait(()=>filenamePattern.test(preview()),'current project filename preview');
        for (const toggle of fields.querySelectorAll('button')) toggle.click();
        await wait(()=>preview()==='Export- test.vibe.json','project name only preview');
        await wait(()=>JSON.parse(storedSetting('vibecomposer.ui-preferences.v1'))?.exportNameFields.length===0,'filename preferences saved');
        settings.querySelector('[aria-label="Close settings"]').click();
        trigger.click(); await wait(menu,'project menu after filename settings'); item('Export Project').click();
        await wait(()=>downloads.length===4,'project name only download');
        ensure(downloads[3].name==='Export- test.vibe.json','exports honor disabled fields');
        ensure(!document.querySelector('.export-finishing'),'completion clears animated border');
        ensure(unhandledRejections.length===0,'unhandled export rejections: '+unhandledRejections.join('; '));
        // Mute every track; report failure and allow retry.
        for (const label of ['M1','B1','C1','A1','D1']) {
          const mute=document.querySelector('[aria-label="Mute '+label+'"]');
          ensure(mute,'track mute control '+label); mute.click();
          await wait(()=>document.querySelector('[aria-label="Unmute '+label+'"]'),'track muted '+label);
        }
        trigger.click(); (await audioMenu())('Mix');
        await wait(()=>document.querySelector('.project-message')?.textContent.includes('no audible notes'),'export failure feedback');
        ensure(!document.querySelector('.export-finishing'),'failure clears animated border');
        ensure(downloads.length===4,'failed export does not download');
        trigger.click(); await wait(menu,'retry menu'); ensure(!item('Export Audio').disabled,'failure clears busy state');
        ensure(!item('Export Audio (region)'), 'no region action without selection');
        key(document.activeElement,'Escape');
        document.querySelector('[aria-label="Unmute B1"]').click();
        selectSecondSection();
        trigger.click(); (await audioMenu(true))('Mix');
        await wait(()=>downloads.length===5, 'region download');
        const regionContext = new NativeAudioContext({sampleRate:48000});
        try {
          const decoded = await regionContext.decodeAudioData(await (await downloads[4].blob).arrayBuffer());
          ensure(Math.abs(decoded.duration-4)<.05, 'region uses second section tempo and exact bounds: '+decoded.duration);
          ensure(decoded.getChannelData(0).some(value=>Math.abs(value)>.001), 'note crossing region start remains audible');
        } finally { await regionContext.close(); }
        if (${Boolean(stems)}) {
          const input = document.querySelector('.project-file-tools input[type="file"]');
          const transfer = new DataTransfer();
          transfer.items.add(new File([${JSON.stringify(JSON.stringify(stemProject))}], 'stems.vibe.json'));
          input.files = transfer.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          await wait(() => document.querySelector('.project-message')?.textContent.includes('Loaded Stem test.'), 'stem project loaded');
          const stemContext = new NativeAudioContext({ sampleRate: 48000 });
          try {
            for (const region of [false, true]) {
              if (region) selectSecondSection();
              for (const mode of ['Role Stems', 'Individual Stems']) {
                const index = downloads.length;
                trigger.click(); (await audioMenu(region))(mode);
                const download = await wait(() => downloads[index], mode + ' archive');
                ensure(download.name === 'Stem test' + (region ? '-region-' : '-') + mode.toLowerCase().replace(' ', '-') + '.zip', 'stem archive name');
                const archive = await download.blob;
                ensure(archive.type === 'application/zip', 'ZIP MIME type');
                const bytes = await archive.arrayBuffer();
                const zip = new DataView(bytes);
                const end = bytes.byteLength - 22;
                ensure(zip.getUint32(end, true) === 0x06054b50, 'ZIP end record');
                let offset = zip.getUint32(end + 16, true);
                const entries = new Map();
                for (let i = 0; i < zip.getUint16(end + 10, true); i++) {
                  ensure(zip.getUint32(offset, true) === 0x02014b50 && zip.getUint16(offset + 10, true) === 0, 'stored ZIP entry');
                  const length = zip.getUint16(offset + 28, true);
                  const name = new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + length));
                  const local = zip.getUint32(offset + 42, true);
                  const start = local + 30 + zip.getUint16(local + 26, true) + zip.getUint16(local + 28, true);
                  entries.set(name, await stemContext.decodeAudioData(bytes.slice(start, start + zip.getUint32(offset + 20, true))));
                  offset += 46 + length + zip.getUint16(offset + 30, true) + zip.getUint16(offset + 32, true);
                }
                const roleStems = mode === 'Role Stems';
                const expected = roleStems ? ['Bass.opus'] : ['02 - B1.opus', '06 - B2.opus'];
                if (!region) expected.unshift(roleStems ? 'Melody.opus' : '01 - M1.opus');
                ensure([...entries.keys()].join(',') === expected.join(','), 'audible stem filenames: ' + [...entries.keys()]);
                for (const decoded of entries.values()) {
                  ensure(decoded.numberOfChannels === 2, 'stereo stem');
                  ensure(region ? Math.abs(decoded.duration - 4) < .05 : decoded.duration >= 6, 'stem spans export bounds');
                }
                const left = entries.get(roleStems ? 'Bass.opus' : '02 - B1.opus');
                const right = entries.get(roleStems ? 'Bass.opus' : '06 - B2.opus');
                const audible = (audio, channel, time) => audio.getChannelData(channel)
                  .subarray(time * 48000, (time + .15) * 48000).some(value => Math.abs(value) > .001);
                const second = region ? 0 : 2;
                ensure(audible(left, 0, second + .5) && audible(right, 1, second + 2), 'bass tracks retain timing and pan');
                ensure(!audible(left, 1, second + .5) && !audible(right, 0, second + 2), 'bass notes stay isolated in the mix');
                ensure(!audible(left, 0, second + 3.3), 'muted bass is absent from the role mix');
              }
            }
          } finally { await stemContext.close(); }
          const sharedTransfer = new DataTransfer();
          sharedTransfer.items.add(new File([${JSON.stringify(JSON.stringify(sharedProject))}], 'shared.vibe.json'));
          input.files = sharedTransfer.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          const notice = () => document.querySelector('.project-message span')?.textContent;
          await wait(() => notice()?.includes('Loaded Shared MIDI.'), 'shared MIDI project loaded');
          const sharedIndex = downloads.length;
          trigger.click(); await wait(menu, 'stored MIDI route'); item('Export MIDI').click();
          await wait(() => downloads[sharedIndex] && notice()?.includes('incompatible settings on MIDI channel 3'), 'shared channel warning');
          trigger.click(); await wait(menu, 'spare MIDI route'); item('Export MIDI with Spare Channels').click();
          await wait(() => downloads[sharedIndex + 1] && notice()?.trim() === 'MIDI exported.', 'spare channel export');
          trigger.click(); await wait(menu, 'project routes'); item('Export Project').click();
          const projectDownload = await wait(() => downloads[sharedIndex + 2], 'project after MIDI export');
          const stored = JSON.parse(await (await projectDownload.blob).text());
          ensure(stored.name === 'Shared MIDI' && stored.tracks.length === 2
            && stored.tracks.every(track => track.midiChannel === 3), 'spare channel export preserves project routes');
        }
        await fetch('/result',{method:'POST',body:JSON.stringify({ok:true})});
      } catch(error) { await fetch('/result',{method:'POST',body:JSON.stringify({error:error.stack,
        notice:document.querySelector('.project-message')?.textContent,downloads:downloads.map(d=>d.name),
        project:sessionStorage.getItem('vibecomposer.project.v12')})}); }
      finally { noticeObserver.disconnect(); window.AudioContext=NativeAudioContext; }
    })();
  </script>`;
  const index = fs.readFileSync(path.join(root,'index.html'),'utf8').replace('</body>',script+'</body>');
  let resolve, reject;
  const result = new Promise((done,fail)=>{resolve=done;reject=fail;});
  result.catch(() => {}); // CDP setup can fail before the result is awaited.
  const server = createBrowserServer({ root, html: index, resolve, reject });
  await listen(server);
  const profile=fs.mkdtempSync(path.resolve(__dirname,'../.angular/export-browser-'));
  const child=launchBrowser(browser,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--disable-background-timer-throttling','--disable-renderer-backgrounding','--no-default-browser-check',
    '--user-data-dir='+profile,
    '--autoplay-policy=no-user-gesture-required','--window-size='+width+',1000',
    'http://127.0.0.1:'+server.address().port],{stdio:['ignore','ignore','pipe']});
  const watchdog = watchBrowser(child, reject, 45000);
  try { const output=await result; assert.equal(output.error,undefined,JSON.stringify(output)); assert.equal(output.ok,true); }
  finally {
    await closeBrowser({ child, server, watchdog });
  }
});
