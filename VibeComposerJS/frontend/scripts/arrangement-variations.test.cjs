const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture, multiSectionFixture } = require('./support/project-fixture.cjs');

function drumFillSetup() {
  const f=endFillSetup(), source=f.project.tracks.find(t=>t.role==='drums');
  const track={...source,generatorSettings:{...source.generatorSettings,pitch:38,rhythm:'full',hitsPerPattern:8,ghosts:false,pauseChance:0,exceptionChance:0,patternShift:0,patternFlip:false,swingPercent:50}};
  f.project.tracks=f.project.tracks.map(t=>t.id===track.id?track:t);
  const choice={trackId:track.id,kind:'drum-end-fill',amount:1,enabled:true,parameters:{fillLimit:2}};
  const section={...f.project.arrangement[1],variations:{seed:'9223372036854775807',policy:{chance:100,maxChanges:6},choices:[choice]}};
  return {...f,track,choice,section,drum:f.load('core/music/arrangement-drum-fill.ts')};
}

test('snare fills share score and MIDI notes, preserve baseline draws and survive the complete choice lifecycle', () => {
  const {project,track,section,choice,service,phrase,midi,load,commands}=drumFillSetup(),{Midi}=require('@tonejs/midi');
  const fill=load('core/music/arrangement-end-fill.ts'),window={startBeat:30,endBeat:32};
  for(const humanization of [undefined,{timingBeats:.25,durationBeats:.25}]) {
    assert.equal(service.importProjectJson(JSON.stringify({...project,humanization})),true);
    const before=service.exportProjectJson(),baseline=phrase.layOutTrackPhrase(service.project(),track,true,true);
    assert.equal(service.applyArrangementVariationDraft(service.project(),{[section.id]:section.variations}),'changed');
    const saved=service.exportProjectJson(),actual=phrase.layOutTrackPhrase(service.project(),track,true,true),owned=baseline.filter(n=>n.sectionId===section.id);
    const expected=fill.applyArpEndFill(owned,window,BigInt(section.variations.seed),track.id+'/drum',2,baseline.filter(n=>n.sectionId!==section.id));
    assert.deepEqual(actual.filter(n=>n.sectionId===section.id),expected);
    const additions=actual.filter(n=>n.id.includes('-end-fill-'));
    assert.ok(additions.length>0&&additions.length<=2);assert.ok(additions.every(n=>n.midi===38&&n.startBeat>=30&&n.startBeat+n.durationBeats<=32));
    assert.deepEqual(actual.filter(n=>n.sectionId!==section.id),baseline.filter(n=>n.sectionId!==section.id));
    assert.deepEqual(actual.filter(n=>n.sectionId===section.id&&n.startBeat<30),owned.filter(n=>n.startBeat<30));
    const bytes=midi.generateCompositionMidi(service.project());
    const decodedMidi = new Midi(bytes);
    const parsed=decodedMidi.tracks.find(t=>t.name===track.name),sort=(a,b)=>a[1]-b[1]||a[0]-b[0];
    const offset=-service.project().tracks.flatMap(t=>phrase.layOutTrackPhrase(service.project(),t)).reduce((minimum,n)=>Math.min(minimum,n.startBeat),0);
    assert.deepEqual(parsed.notes.map(n=>[n.midi,n.ticks,Math.round(n.velocity*127)]).sort(sort),actual.map(n=>[n.midi,Math.round((n.startBeat+offset)*decodedMidi.header.ppq),n.velocity]).sort(sort));
    assert.deepEqual(parsed.notes.map(n=>[n.midi,n.ticks+n.durationTicks]).sort(sort),actual.map(n=>[n.midi,Math.max(
      Math.round((n.startBeat+offset)*decodedMidi.header.ppq)+1,Math.round((n.startBeat+offset+n.durationBeats)*decodedMidi.header.ppq))]).sort(sort));
    service.undo();assert.equal(service.exportProjectJson(),before);service.redo();assert.equal(service.exportProjectJson(),saved);
    assert.equal(service.importProjectJson(saved),true);assert.deepEqual(midi.generateCompositionMidi(service.project()),bytes);
    assert.deepEqual(commands.duplicateSection(service.project(),1).arrangement[2].variations,section.variations);
    service.removeTrack(track.id);assert.ok(service.project().arrangement.every(s=>!s.variations?.choices.some(c=>c.trackId===track.id)));
  }
  const source=[{id:'snare',midi:38,startBeat:14,durationBeats:.2,velocity:80}],neighbor=[{id:'next',midi:38,startBeat:14.4,durationBeats:1,velocity:80}];
  assert.deepEqual(fill.applyArpEndFill(source,{startBeat:14,endBeat:16},1n,track.id+'/drum',4,neighbor),source,'neighboring ringing snare prevents a collision');
});

test('snare fill eligibility protects instruments, interpretation and all manual ownership', () => {
  const {track,section,choice,drum,load,engine,project}=drumFillSetup(),inspect=load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  assert.equal(drum.drumEndFillEligibility(track,section),undefined);
  for(const pitch of [38,40])assert.equal(drum.drumEndFillEligibility({...track,generatorSettings:{...track.generatorSettings,pitch}},section),undefined);
  for(const patch of [{pitch:36},{pitch:42},{ghosts:true},{hitsPerPattern:16},{pauseChance:10},{exceptionChance:1},{swingPercent:60},{patternShift:1},{rhythm:'melody'},{rhythm:'custom'},{customPattern:[1,0]},{velocityMin:1},{feedbackCount:1},{offset:10}])
    assert.equal(drum.drumEndFillEligibility({...track,generatorSettings:{...track.generatorSettings,...patch}},section),'incompatible',JSON.stringify(patch));
  for(const key of drum.DRUM_FILL_KEYS) {
    const s={...section,trackPartOverrides:{[track.id]:{[key]:track.generatorSettings[key]??0}}};
    assert.equal(drum.resolveDrumEndFill(track,s),undefined);assert.equal(inspect(track,s,choice).status,'overridden');
  }
  for(const t of [{...track,editedPhrase:[]},{...track,phraseEdits:[{startBeat:14,endBeat:16,notes:[]}]},{...track,phraseEdits:[{startBeat:12,endBeat:13,notes:[{id:'sustain',midi:38,startBeat:12,durationBeats:4,velocity:80}]}]}])
    assert.equal(drum.drumEndFillEligibility(t,section),'manual');
  assert.equal(drum.drumEndFillEligibility({...track,phraseEdits:[{startBeat:1,endBeat:2,notes:[]}]},section),undefined);
  assert.equal(drum.drumEndFillEligibility({...track,editedPhrase:[]},{...section,generatedTrackIds:[track.id]}),undefined);
  assert.equal(drum.drumEndFillEligibility(track,{...section,trackPhrases:{[track.id]:[]},generatedTrackIds:[track.id]}),'manual');
  assert.equal(drum.resolveDrumEndFill(track,{...section,trackPresence:{}}),undefined);
  assert.equal(drum.resolveDrumEndFill(track,{...section,variations:{...section.variations,choices:[{...choice,enabled:false}]}}),undefined);
  for(const invalid of [{...choice,amount:-1},{...choice,trackId:project.tracks.find(t=>t.role==='arpeggio').id},{...choice,parameters:{fillLimit:9}}])
    assert.equal(engine.validSectionVariations({...section.variations,choices:[invalid]},project.tracks),false);
});

test('snare fill fallback is deterministic, budgeted, scoped and isolated from existing events', () => {
  const {track,project,engine,load}=drumFillSetup(),context=load('core/music/arrangement-variation-context.ts');
  const sections=project.arrangement,index=1;
  assert.equal(context.resolveVariationContext(project.tracks,sections,index).endFill,true);
  const plan=(tracks,seed,budget=6,extra={})=>engine.planSectionVariations(tracks,sections,index,seed,{chance:100,maxChanges:budget},{allTracks:project.tracks,...extra});
  for(let seed=0n;seed<20n;seed++) {
    const fallback=plan([track],seed);assert.ok(fallback.choices.some(c=>c.kind==='drum-end-fill'));
    assert.deepEqual(fallback,plan([track],seed));
    assert.ok(!plan([track],seed,5).choices.some(c=>c.kind==='drum-end-fill'));
    assert.ok(!plan([track],seed,6,{generation:{allowedKinds:[]}}).choices.length);
    const arp=project.tracks.find(t=>t.role==='arpeggio');
    const full=plan([track,arp],seed);assert.ok(!full.choices.some(c=>c.kind==='drum-end-fill'));
    assert.deepEqual(full,plan([arp,track],seed));
    const retained=[{trackId:arp.id,kind:'arp-end-fill',amount:1,enabled:false}];
    assert.ok(!plan([track],seed,6,{retainedChoices:retained}).choices.some(c=>c.kind==='drum-end-fill'));
  }
  assert.ok(!plan([{...track,rerollLocked:true}],1n).choices.length);
  assert.deepEqual(engine.planSectionVariations([track],sections,index,1n,{chance:0,maxChanges:6}).choices,[]);
});

test('all strength preferences validate, persist and feed manual and automatic realization', () => {
  const {project,track,engine,load,uiPreferences,uiStored}=endFillSetup();
  const catalogue=load('core/music/arrangement-variation-catalogue.ts'),preferences=load('core/music/variation-reroll-settings.ts');
  const defaults=preferences.defaultVariationRerolls();
  const old={allowedKinds:defaults.allowedKinds,melodySpeedDelta:30};
  assert.deepEqual(preferences.decodeVariationRerolls(old),{...defaults,melodySpeedDelta:30});
  const settings = () => uiPreferences.preferences().variationRerolls;
  const setStrength = (kind, value) => uiPreferences.updateProjectBehaviorDefaults({
    variationRerolls: { ...settings(), strengths: { ...settings().strengths, [kind]: value } },
  });
  for(const row of preferences.VARIATION_ROWS) {
    const spec=catalogue.variationStrength(row.kind);if(!spec||row.kind==='melody-speed')continue;
    const value=Math.min(spec.max,spec.defaultValue+1);
    setStrength(row.kind,value);
    assert.equal(settings().strengths[row.kind],value);
    for(const bad of [0,spec.max+1,1.5]) {
      setStrength(row.kind,bad);assert.equal(settings().strengths[row.kind],value);
      assert.equal(preferences.decodeVariationRerolls({...defaults,strengths:{[row.kind]:bad}}),null);
    }
  }
  uiPreferences.updateProjectBehaviorDefaults({ variationRerolls: { ...settings(), velocityFallDelta: 35 } });
  assert.equal(settings().velocityFallDelta,35);
  assert.equal(catalogue.variationParameters('accompaniment-velocity-ramp',-1,settings()).velocityDelta,35);
  assert.equal(catalogue.variationParameters('accompaniment-velocity-ramp',1,settings()).velocityDelta,16);
  for(const strengths of [null,[],{missing:2},{'bass-weight':2},{'melody-speed':30}])
    assert.equal(preferences.decodeVariationRerolls({...defaults,strengths}),null);
  assert.equal(preferences.decodeVariationRerolls({...defaults,velocityFallDelta:51}),null);
  const stored=JSON.parse(uiStored.get('vibecomposer.ui-preferences.v1')).variationRerolls;
  assert.deepEqual(preferences.decodeVariationRerolls(stored),settings());
  stored.strengths['arp-contour']=7;assert.notEqual(settings().strengths['arp-contour'],7);
  const generation=settings(), additions=load('core/project/arrangement-variation-additions.ts').variationAdditions;
  for(const section of project.arrangement) {
    for(const option of additions(project,section,project.tracks,generation)) {
      const spec=catalogue.variationStrength(option.choice.kind,option.choice.amount);
      if(spec)assert.deepEqual(option.choice.parameters,catalogue.variationParameters(option.choice.kind,option.choice.amount,generation));
    }
    const index=project.arrangement.indexOf(section);
    for(let seed=0n;seed<15n;seed++) {
      const plan=engine.planSectionVariations(project.tracks,project.arrangement,index,seed,{chance:100,maxChanges:6},{generation});
      for(const choice of plan.choices) {
        const spec=catalogue.variationStrength(choice.kind,choice.amount);
        if(spec)assert.deepEqual(choice.parameters,catalogue.variationParameters(choice.kind,choice.amount,generation));
      }
    }
  }
  const guarded={...track,phraseEdits:[{startBeat:13.8,endBeat:14.2,notes:[]}]};
  const generated=engine.planSectionVariations([guarded],project.arrangement,2,1n,{chance:100,maxChanges:6},{generation:{strengths:{'pre-drop-cut':8}}});
  assert.ok(!generated.choices.some(c=>c.kind==='pre-drop-cut'),'requested cut window protects manual material during planning');
});

test('saved timed strengths reach shared layout and parsed MIDI with earlier sections intact', () => {
  const {project,track,service,phrase,midi,load}=endFillSetup(),{Midi}=require('@tonejs/midi');
  for(const [kind,parameters] of [['pre-drop-cut',{cutQuarters:8}],['arp-end-fill',{fillLimit:1}],['arp-subdivision-ramp',{subdivisionLimit:1}]]) {
    assert.equal(service.importProjectJson(JSON.stringify(project)),true);
    const initial=service.project(), baseline=phrase.layOutTrackPhrase(initial,track,true,true);
    const section=initial.arrangement[1], choice={trackId:track.id,kind,amount:kind==='pre-drop-cut'?-1:1,enabled:true,parameters};
    const variations={seed:'9223372036854775807',policy:{chance:100,maxChanges:5},choices:[choice]};
    assert.equal(service.applyArrangementVariationDraft(initial,{[section.id]:variations}),'changed');
    const actual=phrase.layOutTrackPhrase(service.project(),track,true,true);
    assert.deepEqual(actual.filter(n=>n.sectionId!==section.id),baseline.filter(n=>n.sectionId!==section.id));
    assert.notDeepEqual(actual,baseline);
    if(kind==='pre-drop-cut') {
      const cut=load('core/music/arrangement-boundary-events.ts');
      assert.deepEqual(actual,baseline.flatMap(n=>n.sectionId===section.id?cut.applySectionCut([n],{startBeat:30,endBeat:32}):[n]));
    } else assert.equal(actual.filter(n=>n.id.includes(kind==='arp-end-fill'?'-end-fill-':'-subdivision-')).length,1);
    const bytes=midi.generateCompositionMidi(service.project());
    const decodedMidi = new Midi(bytes);
    const parsed=decodedMidi.tracks.find(t=>t.name===track.name),sort=(a,b)=>a[1]-b[1]||a[0]-b[0];
    assert.deepEqual(parsed.notes.map(n=>[n.midi,n.ticks,n.durationTicks,Math.round(n.velocity*127)]).sort(sort),actual.map(n=>[n.midi,Math.round(n.startBeat*decodedMidi.header.ppq),Math.round(n.durationBeats*decodedMidi.header.ppq),n.velocity]).sort(sort));
    const saved=service.exportProjectJson();assert.equal(service.importProjectJson(saved),true);assert.deepEqual(midi.generateCompositionMidi(service.project()),bytes);
  }
});

test('timed strengths bound output without changing event identity outside their window', () => {
  const {section,track,load,fill}=endFillSetup(), cut=load('core/music/arrangement-boundary-events.ts');
  const ramp=load('core/music/arrangement-subdivision-ramp.ts'), catalogue=load('core/music/arrangement-variation-catalogue.ts');
  assert.deepEqual(cut.preDropCutWindow(section,1),{startBeat:15.75,endBeat:16});
  assert.deepEqual(cut.preDropCutWindow(section,8),{startBeat:14,endBeat:16});
  assert.deepEqual(cut.preDropCutWindow({...section,customDurations:[4,4,4,.5]},8),{startBeat:12.25,endBeat:12.5});
  const protectedTrack={...track,phraseEdits:[{startBeat:13.8,endBeat:14.2,notes:[]}]};
  assert.equal(cut.preDropCutEligibility(protectedTrack,section,4),undefined);
  assert.equal(cut.preDropCutEligibility(protectedTrack,section,8),'manual');
  const longChoice={trackId:track.id,kind:'pre-drop-cut',amount:-1,enabled:true,parameters:{cutQuarters:8}};
  const protectedSection={...section,variations:{...section.variations,choices:[longChoice]}};
  assert.equal(cut.resolvePreDropCut(protectedTrack,protectedSection),undefined);
  assert.equal(load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation(protectedTrack,protectedSection,longChoice).status,'manual');
  const notes=Array.from({length:8},(_,i)=>({id:`source-${i}`,midi:60+i,startBeat:14+i*.25,durationBeats:.1,velocity:80}));
  const before=structuredClone(notes),window={startBeat:14,endBeat:16};
  const small=fill.applyArpEndFill(notes,window,9223372036854775807n,track.id,2);
  const large=fill.applyArpEndFill(notes,window,9223372036854775807n,track.id,8);
  const added=ns=>ns.filter(n=>n.id.includes('-end-fill-'));
  assert.equal(added(small).length,2);assert.equal(added(large).length,8);
  assert.ok(added(small).every(n=>added(large).some(other=>JSON.stringify(n)===JSON.stringify(other))),'same seeded ranking and realization');
  assert.deepEqual(notes,before);
  const source=Array.from({length:8},(_,i)=>({id:`ramp-${i}`,midi:60+i,startBeat:8+i,durationBeats:.8,velocity:80}));
  const slots=[{startBeat:8,endBeat:12},{startBeat:12,endBeat:16}];
  const limited=ramp.applyArpSubdivision(source,{startBeat:8,endBeat:16},slots,4,track.id,[],3);
  const full=ramp.applyArpSubdivision(source,{startBeat:8,endBeat:16},slots,4,track.id);
  const additions=ns=>ns.filter(n=>n.id.includes('-subdivision-'));
  assert.equal(additions(limited).length,3);assert.ok(additions(full).length>3);
  assert.deepEqual(additions(limited),additions(full).slice(0,3),'attack identity and ordering are stable across limits');
  for(const kind of ['pre-drop-cut','arp-end-fill','arp-subdivision-ramp']) {
    const spec=catalogue.variationStrength(kind);
    for(const value of [1,spec.max]) assert.equal(catalogue.validVariationParameters(kind,{[spec.key]:value}),true);
    for(const value of [0,spec.max+1,1.5,'2']) assert.equal(catalogue.validVariationParameters(kind,{[spec.key]:value}),false);
    assert.equal(catalogue.validVariationParameters(kind,{[spec.key]:1,speedDelta:15}),false);
  }
});

test('rhythmic and contour strengths preserve defaults, meaningful steps and instrument ceilings', () => {
  const {project,engine,load}=setup(), catalogue=load('core/music/arrangement-variation-catalogue.ts');
  const arp=project.tracks.find(t=>t.role==='arpeggio'), drums=project.tracks.find(t=>t.role==='drums');
  const make=(track,kind,amount,parameters)=>({trackId:track.id,kind,amount,enabled:true,parameters});
  const full={...arp,generatorSettings:{rhythm:'full',hitsPerPattern:4}};
  assert.equal(engine.variationPatch(full,make(full,'arp-activity',1,{activitySteps:3})).hitsPerPattern,32);
  assert.equal(engine.variationPatch(full,make(full,'arp-activity',-1,{activitySteps:3})).hitsPerPattern,1);
  assert.equal(engine.variationPatch(full,make(full,'arp-activity',1)).hitsPerPattern,8);
  const euclid={...arp,generatorSettings:{rhythm:'euclid',hitsPerPattern:8,euclideanPulses:3}};
  assert.deepEqual(engine.variationPatch(euclid,make(euclid,'arp-density',1,{densitySteps:3})),{euclideanPulses:6});
  assert.deepEqual(engine.variationPatch(euclid,make(euclid,'arp-density',-1,{densitySteps:3})),{euclideanPulses:1});
  for(const pitch of [42,44,46,53]) {
    const hat={...drums,generatorSettings:{rhythm:'full',hitsPerPattern:4,pitch}};
    assert.equal(engine.variationPatch(hat,make(hat,'drum-density',1,{densitySteps:3})).hitsPerPattern,pitch===42?16:8);
    const authored={...hat,generatorSettings:{...hat.generatorSettings,hitsPerPattern:32}};
    assert.deepEqual(engine.variationPatch(authored,make(authored,'drum-density',1,{densitySteps:3})),{});
    assert.equal(engine.variationPatch(authored,make(authored,'drum-density',-1,{densitySteps:3})).hitsPerPattern,4);
    const activity={...hat,generatorSettings:{...hat.generatorSettings,pauseChance:40}};
    assert.equal(engine.variationPatch(activity,make(activity,'drum-activity',1,{pauseDelta:30})).pauseChance,10);
    assert.equal(engine.variationPatch(activity,make(activity,'drum-activity',-1,{pauseDelta:100})).pauseChance,100);
  }
  for(const amount of [-1,1]) {
    assert.deepEqual(engine.variationPatch(full,make(full,'arp-contour',amount,{contourSteps:5})).arpContour,amount>0?[0,3,5,0]:[5,3,0,0]);
    assert.deepEqual(engine.variationPatch(full,make(full,'arp-contour',amount)).arpContour,amount>0?[0,1,2,0]:[2,1,0,0]);
  }
  for(const kind of ['arp-density','drum-density','arp-activity','drum-activity','arp-contour']) {
    const spec=catalogue.variationStrength(kind);
    for(const value of [1,spec.max]) assert.equal(catalogue.validVariationParameters(kind,{[spec.key]:value}),true);
    for(const value of [0,spec.max+1,1.5,'2']) assert.equal(catalogue.validVariationParameters(kind,{[spec.key]:value}),false);
    assert.equal(catalogue.validVariationParameters(kind,{[spec.key]:1,velocityDelta:15}),false);
  }
});

test('typed strengths validate by kind and realize bounded range, chance and velocity changes', () => {
  const {project,engine,load}=setup();
  const catalogue=load('core/music/arrangement-variation-catalogue.ts');
  for(const [kind,key,max] of [['melody-range','rangeDelta',12],['chord-transition','transitionDelta',75],['accompaniment-velocity-ramp','velocityDelta',50]]) {
    for(const value of [1,max]) assert.equal(catalogue.validVariationParameters(kind,{[key]:value}),true);
    for(const value of [0,max+1,1.5,'2',null]) assert.equal(catalogue.validVariationParameters(kind,{[key]:value}),false);
    assert.equal(catalogue.validVariationParameters(kind,{[key]:2,speedDelta:15}),false);
    assert.equal(catalogue.validVariationParameters(kind,{speedDelta:15}),false);
  }
  const melody=project.tracks.find(t=>t.role==='melody');
  const choice={trackId:melody.id,kind:'melody-range',amount:1,enabled:true,parameters:{rangeDelta:3}};
  const track={...melody,generatorSettings:{...melody.generatorSettings,rangeMin:48,rangeMax:72,transpose:0}};
  assert.deepEqual(engine.variationPatch(track,choice),{rangeMin:45,rangeMax:75});
  assert.deepEqual(engine.variationPatch(track,{...choice,parameters:{rangeDelta:12}}),{},'never clamp authored range boundaries');
  const chords=project.tracks.find(t=>t.role==='chords');
  const chordTrack={...chords,generatorSettings:{rhythm:'full',hitsPerPattern:8,transitionChance:40}};
  const transition={trackId:chords.id,kind:'chord-transition',amount:1,enabled:true,parameters:{transitionDelta:10}};
  assert.equal(engine.variationPatch(chordTrack,transition).transitionChance,50);
  assert.equal(engine.variationPatch(chordTrack,{...transition,parameters:{transitionDelta:75}}).transitionChance,75);
  assert.equal(engine.variationPatch(chordTrack,{...transition,amount:-1}).transitionChance,30);
  const ramp=load('core/music/arrangement-velocity-envelope.ts');
  const notes=[0,4,7,8].map((startBeat,i)=>({id:String(i),midi:60,startBeat,durationBeats:1,velocity:80}));
  assert.deepEqual(ramp.applyVelocityEnvelope(notes,{startBeat:0,endBeat:8},1,50).map(n=>n.velocity),[80,100,115,80]);
  assert.deepEqual(ramp.applyVelocityEnvelope(notes,{startBeat:0,endBeat:8},-1,50).map(n=>n.velocity),[80,60,45,80]);
});

test('strength edits for timed and settings choices remain detached, pin seeds and survive history', () => {
  for(const [kind,key,value,method] of [['accompaniment-velocity-ramp','velocityDelta',35,'setStrength'],['chord-transition','transitionDelta',40,'setStrength'],['melody-range','rangeDelta',3,'setStrength'],['arp-density','densitySteps',3,'setStrength'],['drum-density','densitySteps',2,'setStrength'],['arp-activity','activitySteps',2,'setStrength'],['drum-activity','pauseDelta',30,'setStrength'],['arp-contour','contourSteps',5,'setStrength'],['pre-drop-cut','cutQuarters',8,'setStrength'],['arp-end-fill','fillLimit',2,'setStrength'],['arp-subdivision-ramp','subdivisionLimit',3,'setStrength']]) {
    const f=fixture({dialogData:{}}), initial=f.service.project();
    const track=initial.tracks.find(t=>t.role===(kind==='melody-range'?'melody':kind.startsWith('arp-')?'arpeggio':kind.startsWith('drum-')?'drums':'chords'));
    const section={...initial.arrangement[0],measures:4,trackPresence:{[track.id]:true},variations:{seed:'9223372036854775807',policy:{chance:100,maxChanges:4},choices:[{trackId:track.id,kind,amount:kind==='pre-drop-cut'?-1:1,enabled:true}]}};
    f.service.state.set({...initial,arrangement:[section]});
    const Dialog=f.load('features/arrangement/arrangement-variations-dialog.component.ts').ArrangementVariationsDialogComponent;
    const d=new Dialog();d.dialog={close(){}};const before=f.service.exportProjectJson();
    d[method](section.id,track.id,{target:{value:String(value)}});
    const saved=d.draft()[section.id].choices[0];
    assert.equal(saved.parameters[key],value);assert.equal(saved.origin,'authored');assert.equal(saved.seed,section.variations.seed);
    for(const invalid of ['', '0','1000','1.5']) {const target={value:invalid};d[method](section.id,track.id,{target});assert.equal(target.value,String(value));}
    assert.equal(f.service.exportProjectJson(),before);d.apply();
    const after=f.service.exportProjectJson();assert.notEqual(after,before);
    f.service.undo();assert.equal(f.service.exportProjectJson(),before);f.service.redo();assert.equal(f.service.exportProjectJson(),after);
    assert.equal(f.service.importProjectJson(after),true);assert.equal(f.service.project().arrangement[0].variations.choices[0].parameters[key],value);
  }
});

function setup() {
  const f = multiSectionFixture({ contextualMelody: false });
  const project = structuredClone(f.service.project());
  project.arrangement = ['INTRO', 'BUILDUP2', 'CLIMAX', 'OUTRO'].map((type, index) => ({
    id: `section-${index + 1}`, type, measures: 4,
    trackPresence: Object.fromEntries(project.tracks.map(t => [t.id, true])),
  }));
  return { ...f, project, engine: f.load('core/music/arrangement-variations.ts'),
    settings: f.load('core/music/part-settings.ts'), commands: f.load('core/project/project-arrangement-commands.ts') };
}

test('variation planning is exact-seed deterministic, bounded and independent of track traversal', () => {
  const { project, engine } = setup();
  for (let seed = 0n; seed < 30n; seed++) {
    const make = tracks => engine.planSectionVariations(tracks, project.arrangement, 1, 9223372036854775807n - seed);
    const result = make(project.tracks);
    assert.deepEqual(result, make(project.tracks));
    assert.deepEqual(result, make([...project.tracks].reverse()));
    assert.ok(result.choices.length <= 2);
    assert.equal(new Set(result.choices.map(c => c.trackId)).size, result.choices.length);
    assert.ok(result.choices.every(c => c.amount === 1));
    assert.ok(engine.planSectionVariations(project.tracks, project.arrangement, 0, seed).choices.every(c => c.amount === -1));
    assert.ok(engine.planSectionVariations(project.tracks, project.arrangement, 2, seed).choices.every(c =>
      c.amount === (['bass-weight', 'chord-space'].includes(c.kind) ? 1 : -1)), 'release can reinforce weight while reducing activity');
  }
  assert.deepEqual(engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n, { chance: 0, maxChanges: 4 }).choices, []);
  assert.deepEqual(engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n, { chance: 100, maxChanges: 0 }).choices, []);
});

test('planner excludes absent, locked, manual and explicitly customized targets', () => {
  const { project, engine } = setup();
  const melody = project.tracks.find(t => t.role === 'melody');
  const tracks = [{ ...melody, editedPhrase: [] }];
  const section = project.arrangement[1];
  assert.deepEqual(engine.planSectionVariations(tracks, [section], 0, 1n).choices, []);
  assert.ok(engine.planSectionVariations(tracks, [{ ...section, generatedTrackIds: [melody.id] }], 0, 1n).choices.length);
  for (const change of [{ trackPresence: {} }, { trackPhrases: { [melody.id]: [] } },
    { rolePartOverrides: { melody: { speed: 80, targetDirection: 'ASC' } } }]) {
    assert.deepEqual(engine.planSectionVariations([melody], [{ ...section, ...change }], 0, 1n).choices, []);
  }
  assert.deepEqual(engine.planSectionVariations([{ ...melody, rerollLocked: true }], [section], 0, 1n).choices, []);
});

test('resolution respects explicit precedence and incompatible rhythm edits', () => {
  const { project, settings } = setup();
  const arp = project.tracks.find(t => t.role === 'arpeggio');
  const track = { ...arp, generatorSettings: { ...arp.generatorSettings, rhythm: 'full', hitsPerPattern: 8 } };
  const section = { ...project.arrangement[1], variations: { seed: '1', policy: { chance: 100, maxChanges: 2 },
    choices: [{ trackId: arp.id, kind: 'arp-activity', amount: 1, enabled: true }] } };
  assert.equal(settings.resolvePartTrack(track, section).generatorSettings.hitsPerPattern, 16);
  assert.equal(settings.resolvePartTrack(track, { ...section, rolePartOverrides: { arpeggio: { hitsPerPattern: 4 } } }).generatorSettings.hitsPerPattern, 4);
  assert.equal(settings.resolvePartTrack(track, { ...section, rolePartOverrides: { arpeggio: { hitsPerPattern: 4 } },
    trackPartOverrides: { [arp.id]: { hitsPerPattern: 2 } } }).generatorSettings.hitsPerPattern, 2);
  assert.equal(settings.resolvePartTrack(track, { ...section, rolePartOverrides: { arpeggio: { rhythm: 'melody' } } }).generatorSettings.hitsPerPattern, 8);
  assert.equal(settings.resolvePartTrack(track, { ...section, trackPresence: {} }).generatorSettings.hitsPerPattern, 8);
});

test('variation commands persist, undo atomically, duplicate and prune deleted identities', () => {
  const { service, project, commands, stored } = setup();
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  const before = service.exportProjectJson();
  assert.equal(service.randomizeArrangementVariations('section-2', undefined, 9223372036854775807n), 'changed');
  let saved = service.exportProjectJson();
  service.flushPersistence();
  assert.equal(JSON.parse(stored.get('vibecomposer.project.v12')).arrangement[1].variations.seed, '9223372036854775807');
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved), true);
  assert.deepEqual(JSON.parse(service.exportProjectJson()), JSON.parse(saved));
  saved = service.exportProjectJson();
  const s = service.project().arrangement[1], choice = s.variations.choices[0];
  assert.ok(choice);
  assert.equal(service.setArrangementVariationEnabled(s.id, choice.trackId, false), 'changed');
  assert.equal(service.project().arrangement[1].variations.choices[0].enabled, false);
  service.undo(); assert.equal(service.exportProjectJson(), saved);
  const copy = commands.duplicateSection(service.project(), 1).arrangement[2];
  assert.deepEqual(copy.variations, s.variations);
  assert.notEqual(copy.variations, s.variations);
  service.removeTrack(choice.trackId);
  assert.ok(service.project().arrangement.every(s => !s.variations?.choices.some(c => c.trackId === choice.trackId)));
  service.undo(); assert.equal(service.exportProjectJson(), saved);
  service.resetArrangementVariations(s.id);
  assert.equal(service.project().arrangement[1].variations, undefined);
  service.undo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.randomizeArrangementVariations('missing'), 'invalid');
  assert.equal(service.randomizeArrangementVariations(s.id, { chance: 101, maxChanges: 2 }), 'invalid');
});

test('invalid persisted variation identities, operations, seeds and budgets are rejected', () => {
  const { engine, project, service } = setup();
  const v = engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n);
  assert.equal(engine.validSectionVariations(v, project.tracks), true);
  for (const patch of [{ seed: '9223372036854775808' }, { seed: '1.5' }, { policy: { chance: -1, maxChanges: 2 } },
    { choices: [v.choices[0], v.choices[0]] }, { choices: [{ ...v.choices[0], trackId: 'missing' }] },
    { choices: [{ ...v.choices[0], kind: 'unknown' }] }, { choices: [{ ...v.choices[0], amount: 99 }] }]) {
    assert.equal(engine.validSectionVariations({ ...v, ...patch }, project.tracks), false);
    const before = service.exportProjectJson();
    const warn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
      const candidate = { ...project, arrangement: [{ ...project.arrangement[1], variations: { ...v, ...patch } }] };
      assert.equal(service.importProjectJson(JSON.stringify(candidate)), false);
      assert.equal(service.exportProjectJson(), before);
      assert.match(JSON.stringify(warnings), /variations/);
    } finally { console.warn = warn; }
  }
});

test('shared phrase output and melody dependency rhythm consume variations while manual notes retain ownership', () => {
  const { project, phrase, settings } = setup();
  const melody = project.tracks.find(t => t.role === 'melody');
  const base = { ...melody, generatorSettings: { ...melody.generatorSettings, speed: 50 } };
  const section = { ...project.arrangement[1], variations: { seed: '1', policy: { chance: 100, maxChanges: 2 },
    choices: [{ trackId: base.id, kind: 'melody-speed', amount: 1, enabled: true }] } };
  const varied = { ...project, tracks: [base], arrangement: [section] };
  const explicit = { ...varied, arrangement: [{ ...section, variations: undefined, trackPartOverrides: { [base.id]: { speed: 65 } } }] };
  assert.deepEqual(phrase.layOutTrackPhrase(varied, base), phrase.layOutTrackPhrase(explicit, base));
  assert.deepEqual(phrase.sectionMelodyContext(varied, section), phrase.sectionMelodyContext(explicit, explicit.arrangement[0]));
  const original = { ...varied, arrangement: [{ ...section, variations: undefined }] };
  assert.notDeepEqual(phrase.layOutTrackPhrase(varied, base), phrase.layOutTrackPhrase(original, base));
  const manual = { ...base, editedPhrase: [{ id: 'manual', midi: 60, startBeat: 0, durationBeats: 1, velocity: 90 }] };
  assert.deepEqual(phrase.layOutTrackPhrase({ ...varied, tracks: [manual] }, manual),
    phrase.layOutTrackPhrase({ ...original, tracks: [manual] }, manual));
  const ranged = { ...base, phraseEdits: [{ startBeat: 0, endBeat: 4,
    notes: [{ id: 'range', midi: 62, startBeat: 0, durationBeats: 1, velocity: 80 }] }] };
  const rangeNotes = phrase.layOutTrackPhrase({ ...varied, tracks: [ranged] }, ranged);
  assert.deepEqual(rangeNotes.filter(n => n.startBeat < 4),
    phrase.layOutTrackPhrase({ ...original, tracks: [ranged] }, ranged).filter(n => n.startBeat < 4));
});

test('inspection explains actual precedence, ownership, bounds and mode eligibility', () => {
  const { project, load } = setup();
  const { inspectArrangementVariation: inspect } = load('core/music/arrangement-variation-inspection.ts');
  const track = project.tracks.find(t => t.role === 'melody');
  const section = project.arrangement[1];
  const choice = { trackId: track.id, kind: 'melody-speed', amount: 1, enabled: true };
  assert.equal(inspect(track, section, choice).status, 'active');
  assert.equal(inspect(track, section, { ...choice, enabled: false }).status, 'disabled');
  assert.equal(inspect(track, { ...section, trackPresence: {} }, choice).status, 'absent');
  assert.equal(inspect({ ...track, editedPhrase: [] }, section, choice).status, 'manual');
  assert.equal(inspect(track, { ...section, trackPhrases: { [track.id]: [] } }, choice).status, 'manual');
  assert.equal(inspect({ ...track, generatorSettings: { ...track.generatorSettings, rhythm: 'durations' } }, section, choice).status, 'incompatible');
  assert.equal(inspect({ ...track, generatorSettings: { ...track.generatorSettings, speed: 100 } }, section, choice).status, 'unchanged');
  const overridden = inspect(track, { ...section, rolePartOverrides: { melody: { speed: 70 } }, trackPartOverrides: { [track.id]: { speed: 80 } } }, choice);
  assert.equal(overridden.status, 'overridden');
  assert.equal(overridden.changes[0].effective, 80);
  assert.equal(overridden.changes[0].source, 'Section track override');
});

test('draft rerolls and resets preserve structure, presence and choices outside a role/track scope', () => {
  const { project, load, engine } = setup();
  const drafts = load('core/project/arrangement-variation-draft.ts');
  const section = project.arrangement[1], melody = project.tracks.find(t => t.role === 'melody');
  section.variations = engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n, { chance: 100, maxChanges: 4 });
  const before = structuredClone(project);
  const scope = { sectionId: section.id, trackId: melody.id };
  const initial = drafts.initialVariationDraft(project, scope);
  const others = initial[section.id].choices.filter(c => c.trackId !== melody.id);
  const draft = drafts.rerollVariationDraft(project, scope, initial, 2n);
  assert.deepEqual(draft[section.id].choices.filter(c => c.trackId !== melody.id), others);
  assert.ok(draft[section.id].choices.length <= 4);
  assert.deepEqual(project, before, 'draft work never mutates the project');
  const reset = drafts.resetVariationDraft(project, scope, draft);
  assert.deepEqual(reset[section.id].choices, others);
  const roleScope = { sectionId: section.id, role: 'bass' };
  const bassIds = new Set(project.tracks.filter(track => track.role === 'bass').map(track => track.id));
  const roleDraft = drafts.rerollVariationDraft(project, roleScope, initial, 4n);
  assert.deepEqual(roleDraft[section.id].choices.filter(choice => !bassIds.has(choice.trackId)),
    initial[section.id].choices.filter(choice => !bassIds.has(choice.trackId)));
  const whole = drafts.rerollVariationDraft(project, {}, drafts.initialVariationDraft(project, {}), 3n);
  assert.equal(Object.keys(whole).length, project.arrangement.length);
  assert.deepEqual(project, before);
});

test('draft Apply commits once, preserves non-variation state, rejects stale drafts and restores history', () => {
  const { project, service, load } = setup();
  service.importProjectJson(JSON.stringify(project));
  const expected = service.project(), before = service.exportProjectJson();
  const drafts = load('core/project/arrangement-variation-draft.ts');
  const draft = drafts.rerollVariationDraft(expected, {}, drafts.initialVariationDraft(expected, {}), 5n);
  assert.equal(service.exportProjectJson(), before);
  assert.equal(service.applyArrangementVariationDraft(expected, draft), 'changed');
  assert.deepEqual(service.project().arrangement.map(({ variations, ...rest }) => rest), expected.arrangement.map(({ variations, ...rest }) => rest));
  const saved = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.applyArrangementVariationDraft(expected, draft), 'invalid');
  assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.applyArrangementVariationDraft(service.project(), { missing: undefined }), 'invalid');
  const invalid = structuredClone(draft);
  invalid['section-2'].choices[0].amount = 99;
  assert.equal(service.applyArrangementVariationDraft(service.project(), invalid), 'invalid');
  assert.equal(service.exportProjectJson(), saved);
});

test('dialog keeps reroll, delete and reset local until Apply, and rejects stale Apply', () => {
  const { service, load } = fixture({ contextualMelody: false, dialogData: {} });
  const { ArrangementVariationsDialogComponent: Dialog } = load('features/arrangement/arrangement-variations-dialog.component.ts');
  const dialog = new Dialog();
  let closed = false;
  dialog.dialog = { close() { closed = true; } };
  const before = service.exportProjectJson();
  dialog.reroll();
  assert.equal(service.exportProjectJson(), before);
  const row = dialog.rows().find(row => row.choices.length);
  assert.ok(row);
  const choice = row.choices[0].inspection.choice;
  dialog.remove(row.section.id, choice.trackId);
  assert.ok(!dialog.draft()[row.section.id].choices.some(c => c.trackId === choice.trackId));
  assert.ok(dialog.rows().find(r => r.section.id === row.section.id).additions.some(o => o.choice.trackId === choice.trackId));
  assert.equal(service.exportProjectJson(), before);
  dialog.reset(); assert.ok(Object.values(dialog.draft()).every(value => value === undefined));
  dialog.reroll(); dialog.apply();
  assert.equal(closed, true);
  assert.notEqual(service.exportProjectJson(), before);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  const staleDialog = new Dialog();
  staleDialog.dialog = { close() { throw new Error('Stale dialog must remain open'); } };
  staleDialog.reroll(); service.updateSettings({ name: 'Project changed' });
  const changed = service.exportProjectJson();
  staleDialog.apply(); assert.equal(service.exportProjectJson(), changed);
});

test('variation dialogs use the project presence settings and isolate new-project defaults', () => {
  const { service, load, uiPreferences } = fixture({ contextualMelody: false, dialogData: {} });
  const Dialog = load('features/arrangement/arrangement-variations-dialog.component.ts').ArrangementVariationsDialogComponent;
  service.updateProjectBehavior({ rerollPresenceWithVariations: false });
  const dialog = new Dialog(), before = service.exportProjectJson();
  uiPreferences.updateProjectBehaviorDefaults({ rerollPresenceWithVariations: false });
  uiPreferences.updateProjectBehaviorDefaults({ rerollPresenceWithVariations: true });
  assert.equal(dialog.stale(), false, 'new-project defaults do not invalidate project drafts');
  dialog.reroll();
  assert.equal(dialog.presenceDraft(), undefined);
  assert.equal(service.exportProjectJson(), before);
  service.updateProjectBehavior({ rerollPresenceWithVariations: true });
  assert.equal(dialog.stale(), true);
  const reopened = new Dialog(), configured = service.exportProjectJson();
  reopened.reroll();
  assert.ok(reopened.presenceDraft());
  assert.equal(service.exportProjectJson(), configured);
});

test('musical variation policy is validated and detached while new-project defaults stay in UI preferences', () => {
  const { service, project, load, uiPreferences } = setup();
  service.importProjectJson(JSON.stringify(project));
  service.updateSettings({ arrangementVariationPolicy: { chance: 65, maxChanges: 3 } });
  service.randomizeArrangementVariations(undefined, undefined, 7n);
  const saved = service.exportProjectJson(), position = service.historyPosition();
  uiPreferences.updateProjectBehaviorDefaults({ generateArrangementVariations: true });
  uiPreferences.updateProjectBehaviorDefaults({ rerollPresenceWithVariations: true });
  assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.historyPosition(), position);
  assert.equal(service.importProjectJson(saved), true);
  assert.equal(uiPreferences.preferences().generateArrangementVariations, true, 'project import never changes app defaults');
  const codec = load('core/project/project-codec.ts'), chances = load('core/project/section-type-chances.ts').DEFAULT_SECTION_TYPE_CHANCES;
  const input = JSON.parse(saved), decoded = codec.decodeProject(input, chances, () => .5);
  input.arrangementVariationPolicy.chance = 99;
  assert.equal(decoded.arrangementVariationPolicy.chance, 65);
  assert.equal(Object.hasOwn(decoded, 'arrangementVariationGeneration'), false);
  for (const invalid of [null, [], { chance: 101, maxChanges: 2 }, { chance: 100, maxChanges: 7 }, { chance: 100, maxChanges: 2, enabled: true }]) {
    assert.equal(codec.decodeProject({ ...project, arrangementVariationPolicy: invalid }, chances, () => .5), undefined);
    assert.equal(codec.isProject({ ...project, arrangementVariationPolicy: invalid }, chances, () => .5), false);
  }
});

test('new arrangement and insertion consume explicit behavior inputs without shifting structure, presence or track streams', () => {
  const { project, commands, load } = setup();
  const chances = load('core/project/section-type-chances.ts').DEFAULT_SECTION_TYPE_CHANCES;
  const configured = { ...project, arrangementVariationPolicy: { chance: 100, maxChanges: 3 } };
  const plain = commands.randomizeArrangement(configured, chances, 9223372036854775807n, false);
  const varied = commands.randomizeArrangement(configured, chances, 9223372036854775807n, true);
  assert.deepEqual(varied.arrangement.map(({ variations, ...section }) => section), plain.arrangement);
  assert.equal(varied.tracks, project.tracks);
  assert.ok(varied.arrangement.every(s => s.variations && s.variations.policy.maxChanges === 3));
  assert.ok(varied.arrangement.some(s => s.variations.choices.length));
  assert.ok(plain.arrangement.every(s => s.variations === undefined));
  const inserted = commands.addSection(configured, 'BUILDUP2', 0, chances, () => .5, true);
  assert.ok(inserted.arrangement[1].variations);
  assert.deepEqual(inserted.arrangement.filter((_, i) => i !== 1), project.arrangement);
  assert.equal(commands.addSection(configured, 'BUILDUP2', 0, chances, () => .5, false).arrangement[1].variations, undefined);
});

test('Compose, insertion and toolbar rerolls use project behavior while Regenerate retains choices', () => {
  const { service, project, load } = setup();
  const defaults = load('core/music/track-generation.ts').DEFAULT_TRACK_POLICIES;
  project.trackGenerationPolicies = Object.fromEntries(Object.entries(defaults).map(([role, policy]) => [role,
    { ...policy, onCompose: false, ...(role === 'melody' ? { patternsOnCompose: false, targetsOnCompose: false } : {}) }]));
  project.randomizeHarmonyOnCompose = false; project.randomizeTempoOnCompose = false; project.randomizeTransposeOnCompose = false;
  project.randomizeArrangementOnCompose = true; project.arrangementManual = true;
  project.arrangementVariationPolicy = { chance: 100, maxChanges: 2 };
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  const arrangement = service.project().arrangement;
  service.updateProjectBehavior({ generateArrangementVariations: true });
  assert.equal(service.project().arrangement, arrangement, 'changing the policy leaves realized choices intact');
  const before = service.exportProjectJson();
  assert.equal(service.generateComposition(), 'changed');
  assert.deepEqual(service.project().arrangement.map(s => [s.id, s.type, s.measures]), project.arrangement.map(s => [s.id, s.type, s.measures]));
  assert.ok(service.project().arrangement.every(s => s.variations));
  const choices = structuredClone(service.project().arrangement.map(s => s.variations));
  const composed = service.exportProjectJson();
  service.undo(); assert.equal(service.exportProjectJson(), before);
  assert.equal(service.behaviorSettings().generateArrangementVariations, true, 'undoing Compose retains the project policy');
  service.redo(); assert.equal(service.exportProjectJson(), composed);
  service.randomizeArrangementPresence(); assert.deepEqual(service.project().arrangement.map(s => s.variations), choices);
  service.updateProjectBehavior({ generateArrangementVariations: false });
  service.generateComposition(); assert.deepEqual(service.project().arrangement.map(s => s.variations), choices);
  service.updateSettings({ arrangementManual: false }); service.generateComposition();
  assert.ok(service.project().arrangement.every(s => s.variations === undefined));
  service.updateProjectBehavior({ generateArrangementVariations: true });
  service.generateComposition(); assert.ok(service.project().arrangement.every(s => s.variations));
  service.randomizeArrangement(); assert.ok(service.project().arrangement.every(s => s.variations));
  service.addSection('BUILDUP2', 0); assert.ok(service.project().arrangement[1].variations);
});

test('presence and variations are planned together, committed atomically and reject incomplete presence drafts', () => {
  const { project, service, load, phrase, midi } = setup();
  service.importProjectJson(JSON.stringify(project));
  const drafts = load('core/project/arrangement-variation-draft.ts');
  const chances = load('core/project/section-type-chances.ts').DEFAULT_SECTION_TYPE_CHANCES;
  const expected = service.project(), before = service.exportProjectJson();
  const presence = drafts.rerollVariationPresence(expected, chances, 123n);
  assert.deepEqual(presence, drafts.rerollVariationPresence(expected, chances, 123n));
  const candidate = drafts.projectWithVariationPresence(expected, presence);
  const variations = drafts.rerollVariationDraft(candidate, {}, drafts.initialVariationDraft(expected, {}), 123n);
  assert.ok(candidate.arrangement.some(s => JSON.stringify(s.trackPresence) !== JSON.stringify(expected.arrangement.find(p => p.id === s.id).trackPresence)));
  assert.ok(candidate.arrangement.every(s => variations[s.id].choices.every(c => s.trackPresence[c.trackId])));
  assert.equal(service.exportProjectJson(), before);
  assert.equal(service.applyArrangementVariationDraft(expected, variations, { presence }), 'changed');
  const resolvedCandidate = { ...candidate, arrangement: candidate.arrangement.map(s => ({ ...s, variations: variations[s.id] })) };
  for (const track of expected.tracks) assert.deepEqual(phrase.layOutTrackPhrase(service.project(), track), phrase.layOutTrackPhrase(resolvedCandidate, track));
  assert.deepEqual(midi.generateCompositionMidi(service.project()), midi.generateCompositionMidi(resolvedCandidate));
  const after = service.exportProjectJson();
  assert.deepEqual(service.project().arrangement.map(({ trackPresence, variations, ...rest }) => rest),
    expected.arrangement.map(({ trackPresence, variations, ...rest }) => rest));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  assert.equal(service.applyArrangementVariationDraft(service.project(), variations, { presence: {} }), 'invalid');
  const incomplete = structuredClone(presence); delete incomplete['section-1'][expected.tracks[0].id];
  assert.equal(service.applyArrangementVariationDraft(service.project(), variations, { presence: incomplete }), 'invalid');
  assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), after);
});

test('neighbor context distinguishes recovery from anticipation at the same verse energy', () => {
  const { project, load } = setup();
  const { resolveVariationContext } = load('core/music/arrangement-variation-context.ts');
  const sections = types => types.map((type, i) => ({ ...project.arrangement[0], id: `context-${i}`, type }));
  const recovering = resolveVariationContext(project.tracks, sections(['CLIMAX', 'VERSE1', 'CHILL']), 1);
  const anticipating = resolveVariationContext(project.tracks, sections(['INTRO', 'VERSE1', 'BUILDUP2']), 1);
  assert.equal(recovering.intent.energy, anticipating.intent.energy);
  assert.equal(recovering.gesture, 'thin');
  assert.equal(anticipating.gesture, 'build-pulse');
  assert.equal(resolveVariationContext(project.tracks, sections(['INTRO', 'VERSE2', 'CHORUS1']), 1).gesture, 'build-pulse',
    'a quarter-scale rise is not lost to floating-point rounding');
  assert.equal(resolveVariationContext(project.tracks, sections(['INTRO', 'VERSE1']), 0).gesture, 'establish');
  assert.equal(resolveVariationContext(project.tracks, sections(['BUILDUP2', 'CHORUS2', 'OUTRO']), 1).gesture, 'release-tension');
  assert.equal(resolveVariationContext(project.tracks, sections(['VERSE1', 'OUTRO']), 1).gesture, 'resolve');
});

test('anticipation uses one activity driver and leaves foundations stable over many seeds', () => {
  const { project, engine, load } = setup();
  const { isActivityVariation } = load('core/music/arrangement-variation-context.ts');
  const tracks = project.tracks.flatMap(track => Array.from({ length: 4 }, (_, i) => ({ ...track, id: `${track.id}-${i}`,
    generatorSettings: { ...track.generatorSettings, ...(track.role === 'melody' ? { targetDirection: 'ANY' }
      : track.role === 'arpeggio' ? { rhythm: 'full', hitsPerPattern: 8 } : track.role === 'drums' ? { pitch: 42, rhythm: 'full', pauseChance: 30 } : {}) } })));
  const sections = ['INTRO', 'VERSE1', 'BUILDUP2'].map((type, i) => ({ id: `driver-${i}`, type, measures: 4,
    trackPresence: Object.fromEntries(tracks.map(t => [t.id, true])) }));
  for (let seed = 0n; seed < 50n; seed++) {
    const plan = engine.planSectionVariations(tracks, sections, 1, seed, { chance: 100, maxChanges: 4 });
    assert.equal(plan.gesture, 'build-pulse');
    const activity = plan.choices.filter(c => isActivityVariation(c.kind));
    assert.equal(activity.length, 1);
    assert.ok(['arp-activity', 'drum-activity', 'arp-end-fill'].includes(activity[0].kind));
    assert.ok(plan.choices.every(c => c.kind !== 'bass-weight' && c.kind !== 'chord-space'));
    const roles = plan.choices.map(c => tracks.find(t => t.id === c.trackId).role);
    assert.equal(new Set(roles).size, roles.length);
  }
});

test('hook returns share eligible track and operation identities without section-ID seed coupling', () => {
  const { project, engine, load } = setup();
  const { resolveVariationContext } = load('core/music/arrangement-variation-context.ts');
  const tracks = project.tracks.flatMap(track => Array.from({ length: 3 }, (_, i) => ({ ...track, id: `${track.id}-${i}` })));
  const sections = ['INTRO', 'CHORUS1', 'VERSE1', 'CHORUS3', 'VERSE2', 'CLIMAX', 'OUTRO'].map((type, i) => ({
    id: `return-${i}`, type, measures: 4, trackPresence: Object.fromEntries(tracks.map(t => [t.id, true])),
  }));
  assert.equal(resolveVariationContext(tracks, sections, 3).occurrence, 1);
  const policy = { chance: 100, maxChanges: 3 };
  const anchors = choices => choices.filter(c => !['melody-register', 'arp-register'].includes(c.kind));
  for (let seed = 0n; seed < 40n; seed++) {
    const first = engine.planSectionVariations(tracks, sections, 1, seed, policy).choices;
    assert.equal(first.length, 2);
    assert.deepEqual(anchors(engine.planSectionVariations(tracks, sections, 3, seed, policy).choices), first);
    assert.deepEqual(anchors(engine.planSectionVariations(tracks, sections.map((s, i) => ({ ...s, id: `renamed-${i}` })), 5, seed, policy).choices), first);
    const missing = first.find(c => c.kind === 'bass-weight');
    const later = sections.map((s, i) => i === 3 ? { ...s, trackPresence: { ...s.trackPresence, [missing.trackId]: false } } : s);
    const adapted = engine.planSectionVariations(tracks, later, 3, seed, policy).choices;
    assert.ok(!adapted.some(c => c.trackId === missing.trackId));
    assert.deepEqual(adapted.find(c => c.kind === 'chord-space'), first.find(c => c.kind === 'chord-space'));
  }
});

test('randomization only plans chord spacing for resolved triads with a different effective setting', () => {
  const { project, commands } = setup();
  const chords = project.tracks.find(track => track.role === 'chords');
  const section = { ...project.arrangement[0], type: 'OUTRO', chordDegrees: [1, 4], measures: 4, variations: undefined };
  const open = { ...chords, generatorSettings: { ...chords.generatorSettings, voicing: 'open' } };
  const close = { ...chords, generatorSettings: { ...chords.generatorSettings, voicing: 'close' } };
  const choices = (track, candidate) => commands.randomizeArrangementVariations({
    ...project, tracks: project.tracks.map(other => other.id === track.id ? track : other), arrangement: [candidate],
  }, 13n, candidate.id, { chance: 100, maxChanges: 1 }, { allowedKinds: ['chord-space'] }).arrangement[0].variations.choices;

  assert.deepEqual(choices(open, section), [{ trackId: chords.id, kind: 'chord-space', amount: -1, enabled: true }]);
  assert.deepEqual(choices(close, section), []);
  assert.deepEqual(choices(open, { ...section, rolePartOverrides: { chords: { voicing: 'close' } } }), []);
  assert.deepEqual(choices(open, { ...section, trackPartOverrides: { [chords.id]: { voicing: 'close' } } }), []);
  const extended = [{ root: 0, spice: 'maj7', inversion: 0 }, { root: 5, spice: 'maj7', inversion: 0 }];
  assert.deepEqual(choices(open, { ...section, customChords: extended }), []);
  assert.deepEqual(choices(open, { ...section, customChords: [extended[0], null] }), choices(open, section));
});

test('solo quiet material keeps its pulse, short sections limit changes, and scoped rerolls use the full orchestration', () => {
  const { project, engine, load } = setup();
  const melody = project.tracks.find(t => t.role === 'melody');
  const sections = ['CLIMAX', 'VERSE1', 'CHILL'].map((type, i) => ({ id: `sparse-${i}`, type, measures: 4, trackPresence: { [melody.id]: true } }));
  assert.deepEqual(engine.planSectionVariations([melody], sections, 1, 1n).choices, []);
  const dense = sections.map(s => ({ ...s, trackPresence: Object.fromEntries(project.tracks.map(t => [t.id, true])) }));
  const scoped = engine.planSectionVariations([melody], dense, 1, 1n, { chance: 100, maxChanges: 4 }, { allTracks: project.tracks });
  assert.equal(scoped.choices[0].kind, 'melody-speed');
  assert.equal(scoped.choices[0].amount, -1);
  const short = dense.map((s, i) => i === 1 ? { ...s, customDurations: [1] } : s);
  assert.ok(engine.planSectionVariations(project.tracks, short, 1, 1n, { chance: 100, maxChanges: 4 }).choices.length <= 1);
  const long = short.map((s, i) => i === 1 ? { ...s, context: { beatDurationMultiplier: 2 } } : s);
  assert.ok(engine.planSectionVariations(project.tracks, long, 1, 1n, { chance: 100, maxChanges: 4 }).choices.length > 1);
  const anticipatory = dense.map((s, i) => ({ ...s, type: ['INTRO', 'VERSE1', 'BUILDUP2'][i] }));
  const retained = [{ trackId: project.tracks.find(t => t.role === 'arpeggio').id, kind: 'arp-activity', amount: 1, enabled: true }];
  assert.deepEqual(engine.planSectionVariations([melody], anticipatory, 1, 1n, { chance: 100, maxChanges: 4 },
    { allTracks: project.tracks, retainedChoices: retained }).choices, []);
});

test('realized purpose survives move/import while the dialog derives a context mismatch', () => {
  const { project, service, engine, load } = setup();
  project.arrangement = ['INTRO', 'VERSE1', 'BUILDUP2', 'CHORUS2', 'OUTRO'].map((type, i) => ({
    ...project.arrangement[0], id: `section-${i + 1}`, type,
  }));
  project.arrangement[1].variations = engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n);
  assert.equal(project.arrangement[1].variations.gesture, 'build-pulse');
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  const saved = structuredClone(service.project().arrangement[1].variations);
  service.moveSection(1, 1);
  assert.deepEqual(service.project().arrangement[2].variations, saved);
  const Dialog = load('features/arrangement/arrangement-variations-dialog.component.ts').ArrangementVariationsDialogComponent;
  const dialog = new Dialog();
  const row = dialog.rows().find(r => r.section.id === 'section-2');
  assert.equal(row.context.gesture, 'thin');
  assert.equal(row.gestureMismatch, true);
  assert.equal(engine.validSectionVariations({ ...saved, gesture: 'unknown' }, project.tracks), false);
  assert.equal(engine.validSectionVariations({ ...saved, gesture: 5 }, project.tracks), false);
  const legacy = structuredClone(saved); delete legacy.gesture;
  assert.equal(engine.validSectionVariations(legacy, project.tracks), true);
});

test('activity gestures reach the actual arp consumer without changing track identity or seed', () => {
  const { project, engine, phrase } = setup();
  const arp = project.tracks.find(t => t.role === 'arpeggio');
  const track = { ...arp, generatorSettings: { ...arp.generatorSettings, rhythm: 'full', hitsPerPattern: 8, pauseChance: 0 } };
  const presence = Object.fromEntries(project.tracks.map(t => [t.id, true]));
  const sections = types => types.map((type, i) => ({ ...project.arrangement[0], id: `consumer-${i}`, type, trackPresence: presence }));
  const build = engine.planSectionVariations([track], sections(['INTRO', 'VERSE1', 'BUILDUP2']), 1, 99n,
    { chance: 100, maxChanges: 2 }, { allTracks: project.tracks });
  const thin = engine.planSectionVariations([track], sections(['CLIMAX', 'VERSE1', 'CHILL']), 1, 99n,
    { chance: 100, maxChanges: 2 }, { allTracks: project.tracks });
  const generate = plan => phrase.generateTrackPhrase(project, { ...track,
    generatorSettings: { ...track.generatorSettings, ...engine.variationPatch(track, plan.choices[0]) } });
  assert.ok(generate(build).length > generate(thin).length);
  assert.equal(project.seed, '42');
  assert.equal(track.generatorSettings.hitsPerPattern, 8);
});

test('register operations preserve the audible phrase shape and rhythm while shifting one octave', () => {
  const { project, engine, phrase } = setup();
  for (const contextualMelody of [false, true]) for (const [key, scale] of [['C', 'major'], ['F♯', 'dorian'], ['B', 'natural-minor']]) {
    const p = { ...project, key, scale, melodyGlobal: { contextualMelody } };
    for (const role of ['melody', 'arpeggio']) {
      const track = project.tracks.find(t => t.role === role);
      const choice = { trackId: track.id, kind: role === 'melody' ? 'melody-register' : 'arp-register', amount: 1, enabled: true };
      const patch = engine.variationPatch(track, choice);
      assert.equal(patch.transpose, 12);
      const base = phrase.generateTrackPhrase(p, track);
      const lifted = phrase.generateTrackPhrase(p, { ...track, generatorSettings: { ...track.generatorSettings, ...patch } });
      assert.ok(base.length);
      assert.deepEqual(lifted, base.map(note => ({ ...note, midi: note.midi + 12 })), `${role}, ${key}, ${scale}, contextual=${contextualMelody}`);
      assert.ok(lifted.every(note => note.midi >= 0 && note.midi <= 127));
    }
  }
});

test('arp contours change selected pitches diatonically without rewriting rhythm or velocities', () => {
  const { project, engine, phrase, load } = setup();
  const arp = project.tracks.find(t => t.role === 'arpeggio');
  const track = { ...arp, generatorSettings: { ...arp.generatorSettings, rhythm: 'full', hitsPerPattern: 8, pauseChance: 0 } };
  for (const scale of ['major', 'dorian', 'natural-minor']) for (const amount of [-1, 1]) {
    const p = { ...project, scale };
    const choice = { trackId: track.id, kind: 'arp-contour', amount, enabled: true };
    const patch = engine.variationPatch(track, choice);
    assert.equal(patch.arpContourChordMode, true);
    const base = phrase.generateTrackPhrase(p, track);
    const varied = phrase.generateTrackPhrase(p, { ...track, generatorSettings: { ...track.generatorSettings, ...patch } });
    assert.deepEqual(varied.map(({ midi, ...note }) => note), base.map(({ midi, ...note }) => note));
    assert.notDeepEqual(varied, base);
    const attacks = varied.filter(note => note.startBeat < 4).filter((_, i) => i % 2 === 0).map(note => note.midi);
    assert.ok(amount > 0 ? attacks[0] < attacks[1] && attacks[1] < attacks[2] : attacks[0] > attacks[1] && attacks[1] > attacks[2]);
    const steps = load('core/music/scales.ts').scaleNotes(scale);
    assert.ok(attacks.every(pitch => steps.includes(pitch % 12)));
  }
});

test('new operations protect authored direction, explicit interpretation and declared register bounds', () => {
  const { project, engine, settings, load } = setup();
  const inspect = load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  const arp = project.tracks.find(t => t.role === 'arpeggio'), melody = project.tracks.find(t => t.role === 'melody');
  const contour = { trackId: arp.id, kind: 'arp-contour', amount: 1, enabled: true };
  for (const patch of [{ arpContour: [0, 4, 1] }, { pattern: 'custom' }, { arpPatternCustom: [0, 1] },
    { rhythm: 'melody' }, { chordSpan: 2 }, { useOctaveAdjustments: true }, { rhythm: 'durations' }]) {
    assert.deepEqual(engine.variationPatch({ ...arp, generatorSettings: { ...arp.generatorSettings, ...patch } }, contour), {});
  }
  const section = { ...project.arrangement[1], rolePartOverrides: { arpeggio: { arpContourChordMode: false } },
    variations: { seed: '1', policy: { chance: 100, maxChanges: 2 }, choices: [contour] } };
  assert.equal(settings.resolvePartTrack(arp, section).generatorSettings.arpContour, undefined, 'never apply half a contour operation');
  assert.equal(inspect(arp, section, contour).status, 'overridden');
  const register = { trackId: melody.id, kind: 'melody-register', amount: 1, enabled: true };
  for (const patch of [{ transpose: 24 }, { rangeMax: 100 }, { chordNoteChoices: [24] }]) {
    assert.deepEqual(engine.variationPatch({ ...melody, generatorSettings: { ...melody.generatorSettings, ...patch } }, register), {});
  }
  const ranged = { ...project.arrangement[2], trackPartOverrides: { [melody.id]: { rangeMin: 48 } },
    variations: { seed: '1', policy: { chance: 100, maxChanges: 2 }, choices: [register] } };
  assert.equal(settings.resolvePartTrack(melody, ranged).generatorSettings.transpose, undefined);
  assert.equal(inspect(melody, ranged, register).status, 'overridden');
});

test('stronger hook returns reserve a lift without exceeding budgets or replacing anchor choices', () => {
  const { project, engine } = setup();
  const tracks = project.tracks.flatMap(track => Array.from({ length: 3 }, (_, i) => ({ ...track, id: `${track.id}-${i}` })));
  const sections = ['INTRO', 'CHORUS1', 'VERSE1', 'CHORUS3', 'CHORUS3', 'VERSE2', 'CLIMAX', 'CHORUS1', 'OUTRO'].map((type, i) => ({
    id: `lift-${i}`, type, measures: 4, trackPresence: Object.fromEntries(tracks.map(t => [t.id, true])),
  }));
  const isLift = c => ['melody-register', 'arp-register'].includes(c.kind);
  for (let seed = 0n; seed < 40n; seed++) {
    const first = engine.planSectionVariations(tracks, sections, 1, seed);
    assert.equal(first.choices.length, 1);
    assert.ok(!first.choices.some(isLift));
    let lift;
    for (const i of [3, 4, 6]) {
      const plan = engine.planSectionVariations(tracks, sections, i, seed);
      assert.equal(plan.choices.length, 2);
      assert.deepEqual(plan.choices.filter(c => !isLift(c)), first.choices);
      assert.equal(plan.choices.filter(isLift).length, 1);
      const current = plan.choices.find(isLift);
      if (lift) assert.deepEqual(current, lift); else lift = current;
      assert.equal(current.amount, 1);
      assert.equal(engine.variationPatch(tracks.find(t => t.id === current.trackId), current).transpose, 12, 'lift is relative to base, never stacked');
    }
    assert.ok(!engine.planSectionVariations(tracks, sections, 7, seed).choices.some(isLift), 'lower return does not keep climbing');
    assert.equal(engine.planSectionVariations(tracks, sections, 3, seed, { chance: 100, maxChanges: 1 }).choices.length, 1);
    assert.ok(!engine.planSectionVariations(tracks, sections, 3, seed, { chance: 100, maxChanges: 1 }).choices.some(isLift));
  }
});

test('custom/locked/manual lift targets keep anchor capacity and new choices persist through history and export', () => {
  const { project, service, engine, load, phrase, midi } = setup();
  project.arrangement = ['INTRO', 'CHORUS1', 'VERSE1', 'CLIMAX', 'OUTRO'].map((type, i) => ({ ...project.arrangement[0], id: `section-${i + 1}`, type }));
  const noLifts = project.tracks.map(track => ['melody', 'arpeggio'].includes(track.role) ? { ...track, rerollLocked: true } : track);
  assert.equal(engine.planSectionVariations(noLifts, project.arrangement, 1, 1n).choices.length, 2);
  assert.ok(!engine.planSectionVariations(noLifts, project.arrangement, 3, 1n).choices.some(c => c.kind.endsWith('-register')));
  const manual = project.tracks.map(track => ['melody', 'arpeggio'].includes(track.role) ? { ...track, editedPhrase: [] } : track);
  assert.equal(engine.planSectionVariations(manual, project.arrangement, 1, 1n).choices.length, 2);
  const authored = project.tracks.map(track => track.role === 'melody' ? { ...track, generatorSettings: { ...track.generatorSettings, rangeMax: 100 } }
    : track.role === 'arpeggio' ? { ...track, generatorSettings: { ...track.generatorSettings, arpContour: [0, 4] } } : track);
  assert.equal(engine.planSectionVariations(authored, project.arrangement, 1, 1n).choices.length, 2);
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  const before = service.exportProjectJson();
  service.randomizeArrangementVariations(undefined, undefined, 1n);
  const saved = service.exportProjectJson(), notes = service.project().tracks.map(t => phrase.layOutTrackPhrase(service.project(), t));
  const bytes = midi.generateCompositionMidi(service.project());
  assert.ok(service.project().arrangement[3].variations.choices.some(c => c.kind.endsWith('-register')));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved), true);
  assert.deepEqual(service.project().tracks.map(t => phrase.layOutTrackPhrase(service.project(), t)), notes);
  assert.deepEqual(midi.generateCompositionMidi(service.project()), bytes);
});

test('builtin and Euclidean arp density changes reach the consumer while preserving the rhythm vocabulary', () => {
  const { project, engine, phrase } = setup();
  const arp = project.tracks.find(t => t.role === 'arpeggio');
  for (const rhythm of ['half', 'tresillo', 'sparse', 'euclid']) {
    const track = { ...arp, generatorSettings: { ...arp.generatorSettings, rhythm, hitsPerPattern: 8,
      euclideanPulses: 4, patternShift: 1, pauseChance: 0, exceptionChance: 0 } };
    const generate = amount => {
      const patch = engine.variationPatch(track, { trackId: track.id, kind: 'arp-density', amount, enabled: true });
      assert.ok(Object.keys(patch).length, rhythm);
      assert.equal(Object.hasOwn(patch, 'rhythm'), false);
      assert.equal(Object.hasOwn(patch, 'patternShift'), false);
      if (rhythm === 'euclid') assert.equal(Object.hasOwn(patch, 'hitsPerPattern'), false, 'Euclid keeps the grid fixed');
      return phrase.generateTrackPhrase(project, { ...track, generatorSettings: { ...track.generatorSettings, ...patch } });
    };
    const base = phrase.generateTrackPhrase(project, track), higher = generate(1), lower = generate(-1);
    assert.ok(higher.length > base.length, rhythm);
    assert.ok(lower.length < base.length && lower.length > 0, rhythm);
    assert.equal(track.generatorSettings.hitsPerPattern, 8);
  }
  const single = { ...arp, generatorSettings: { ...arp.generatorSettings, rhythm: 'single', hitsPerPattern: 4 } };
  assert.deepEqual(engine.variationPatch(single, { trackId: single.id, kind: 'arp-density', amount: -1, enabled: true }), {}, 'never reduce the last sounded pulse');
  assert.equal(engine.variationPatch(single, { trackId: single.id, kind: 'arp-density', amount: 1, enabled: true }).hitsPerPattern, 16, 'skip grid sizes that add no sounded notes');
});

test('hat/ride density uses instrument bounds and never introduces kick rolls', () => {
  const { project, engine, phrase } = setup();
  const drums = project.tracks.find(t => t.role === 'drums');
  const choice = { trackId: drums.id, kind: 'drum-density', amount: 1, enabled: true };
  for (const pitch of [42, 44, 46, 51, 53, 59]) {
    for (const rhythm of ['full', 'half', 'euclid']) {
      const track = { ...drums, generatorSettings: { ...drums.generatorSettings, pitch, rhythm, hitsPerPattern: 4, euclideanPulses: 2 } };
      const patch = engine.variationPatch(track, choice);
      const base = phrase.generateTrackPhrase(project, track);
      const varied = phrase.generateTrackPhrase(project, { ...track, generatorSettings: { ...track.generatorSettings, ...patch } });
      assert.ok(varied.length > base.length, `${pitch}, ${rhythm}`);
      assert.ok(varied.every(note => note.midi === pitch));
    }
  }
  for (const pitch of [35, 36, 38, 40, 49, 52, 55, 57]) assert.deepEqual(engine.variationPatch({ ...drums, generatorSettings: { ...drums.generatorSettings, pitch } }, choice), {});
  const capped = pitch => ({ ...drums, generatorSettings: { ...drums.generatorSettings, pitch, hitsPerPattern: pitch === 42 ? 16 : 8 } });
  for (const pitch of [42, 46, 53]) assert.deepEqual(engine.variationPatch(capped(pitch), choice), {});
});

test('snare ghosts add quiet rest hits and retain the existing anchor notes exactly', () => {
  const { project, engine, phrase } = setup();
  const drums = project.tracks.find(t => t.role === 'drums');
  const track = { ...drums, generatorSettings: { ...drums.generatorSettings, pitch: 38, rhythm: 'half', hitsPerPattern: 8, velocityMin: 80, velocityMax: 100 } };
  const choice = { trackId: track.id, kind: 'drum-ghosts', amount: 1, enabled: true };
  const patch = engine.variationPatch(track, choice);
  const base = phrase.generateTrackPhrase(project, track);
  const varied = phrase.generateTrackPhrase(project, { ...track, generatorSettings: { ...track.generatorSettings, ...patch } });
  assert.ok(varied.length > base.length);
  for (const note of base) assert.ok(varied.some(n => n.startBeat === note.startBeat && n.midi === note.midi
    && n.durationBeats === note.durationBeats && n.velocity === note.velocity));
  const ghosts = varied.filter(n => !base.some(note => note.startBeat === n.startBeat));
  assert.ok(ghosts.length && ghosts.every(note => note.midi === 38 && note.velocity <= 50));
  const removed = engine.variationPatch({ ...track, generatorSettings: { ...track.generatorSettings, ghosts: true } }, { ...choice, amount: -1 });
  assert.equal(removed.ghosts, false);
  assert.deepEqual(engine.variationPatch({ ...track, generatorSettings: { ...track.generatorSettings, rhythm: 'full' } }, choice), {});
});

test('late chord anticipation changes pitches on existing late hits without changing timing, dynamics or opening harmony', () => {
  const { project, engine, phrase } = setup();
  const chords = project.tracks.find(t => t.role === 'chords');
  const track = { ...chords, generatorSettings: { ...chords.generatorSettings, rhythm: 'full', hitsPerPattern: 8, transitionChance: 50 } };
  const choice = { trackId: track.id, kind: 'chord-transition', amount: 1, enabled: true };
  const patch = engine.variationPatch(track, choice);
  assert.equal(patch.transitionChance, 75);
  let changed = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const p = { ...project, seed: String(seed) };
    const base = phrase.generateTrackPhrase(p, track);
    const varied = phrase.generateTrackPhrase(p, { ...track, generatorSettings: { ...track.generatorSettings, ...patch } });
    assert.deepEqual(varied.map(({ midi, ...note }) => note), base.map(({ midi, ...note }) => note));
    assert.deepEqual(varied.filter(n => n.startBeat % 4 < 2.5), base.filter(n => n.startBeat % 4 < 2.5));
    if (varied.some((note, i) => note.midi !== base[i].midi)) changed++;
  }
  assert.ok(changed > 0, 'the actual chord consumer anticipates harmony for representative seeds');
  assert.equal(engine.variationPatch(track, { ...choice, amount: -1 }).transitionChance, 25);
  assert.deepEqual(engine.variationPatch({ ...track, generatorSettings: { ...track.generatorSettings, transitionChance: 100 } }, choice), {}, 'positive variation never lowers an already high chance');
});

test('rhythmic operations protect authored/dependent grids and explicit interpretation controls', () => {
  const { project, engine, settings, load } = setup();
  const inspect = load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  const tracks = [
    { ...project.tracks.find(t => t.role === 'arpeggio'), kind: 'arp-density' },
    { ...project.tracks.find(t => t.role === 'chords'), kind: 'chord-transition' },
    { ...project.tracks.find(t => t.role === 'drums'), kind: 'drum-density' },
  ];
  for (const original of tracks) {
    const track = { ...original, generatorSettings: { ...original.generatorSettings,
      rhythm: original.role === 'arpeggio' ? 'euclid' : 'full', hitsPerPattern: 8, euclideanPulses: 4,
      ...(original.role === 'drums' ? { pitch: 42 } : {}) } };
    const choice = { trackId: track.id, kind: track.kind, amount: 1, enabled: true };
    for (const patch of [{ customPattern: Array(32).fill(1) }, { useCustomVelocities: true }, { patternFlip: true },
      { chordSpan: 2 }, { pauseChance: 10 }, { exceptionChance: 10 }, { rhythm: 'melody' }, { rhythm: 'durations' }]) {
      assert.deepEqual(engine.variationPatch({ ...track, generatorSettings: { ...track.generatorSettings, ...patch } }, choice), {});
    }
    const section = { ...project.arrangement[1], trackPartOverrides: { [track.id]: { hitsPerPattern: 8 } },
      variations: { seed: '1', policy: { chance: 100, maxChanges: 2 }, choices: [choice] } };
    assert.deepEqual(engine.resolveVariationPatch(track, section), {});
    assert.equal(inspect(track, section, choice).status, 'overridden');
    assert.equal(settings.resolvePartTrack(track, section).generatorSettings.hitsPerPattern, 8);
  }
});

test('new rhythmic vocabulary coordinates one activity driver with a chord companion and respects retained drivers', () => {
  const { project, engine, load } = setup();
  const context = load('core/music/arrangement-variation-context.ts');
  const tracks = project.tracks.map(track => track.role === 'arpeggio'
    ? { ...track, generatorSettings: { ...track.generatorSettings, rhythm: 'euclid', hitsPerPattern: 8, euclideanPulses: 4 } } : track);
  // Keep this static-vocabulary check inside anticipation, without a boundary release.
  project.arrangement[2] = { ...project.arrangement[2], type: 'BUILDUP2' };
  for (let seed = 0n; seed < 30n; seed++) {
    const plan = engine.planSectionVariations(tracks, project.arrangement, 1, seed, { chance: 100, maxChanges: 4 });
    assert.ok(plan.choices.some(c => c.kind === 'arp-density'));
    assert.ok(plan.choices.some(c => c.kind === 'chord-transition'));
    assert.equal(plan.choices.filter(c => context.isActivityVariation(c.kind)).length, 1);
  }
  const snareTracks = tracks.map(track => track.role === 'arpeggio' ? { ...track, generatorSettings: { ...track.generatorSettings, rhythm: 'custom', customPattern: Array(32).fill(1) } }
    : track.role === 'drums' ? { ...track, generatorSettings: { ...track.generatorSettings, pitch: 38, rhythm: 'half', hitsPerPattern: 8 } } : track);
  const fallback = engine.planSectionVariations(snareTracks, project.arrangement, 1, 1n, { chance: 100, maxChanges: 4 });
  assert.equal(fallback.choices.find(c => context.isActivityVariation(c.kind)).kind, 'drum-ghosts');
  const arp = tracks.find(t => t.role === 'arpeggio');
  assert.deepEqual(engine.planSectionVariations([arp], project.arrangement, 1, 1n, { chance: 100, maxChanges: 3 }, {
    allTracks: snareTracks, retainedChoices: [{ trackId: tracks.find(t => t.role === 'drums').id, kind: 'drum-ghosts', amount: 1, enabled: true }],
  }).choices, []);
});

test('new rhythmic kinds validate, persist, undo and reproduce shared phrase/MIDI output', () => {
  for (const kind of ['arp-density', 'chord-transition', 'drum-density', 'drum-ghosts']) {
    const { project, service, phrase, midi, engine } = setup();
    const role = kind === 'arp-density' ? 'arpeggio' : kind === 'chord-transition' ? 'chords' : 'drums';
    const track = project.tracks.find(t => t.role === role);
    Object.assign(track.generatorSettings, kind === 'arp-density' ? { rhythm: 'euclid', hitsPerPattern: 8, euclideanPulses: 4 }
      : kind === 'chord-transition' ? { rhythm: 'full', hitsPerPattern: 8, transitionChance: 50 }
      : kind === 'drum-density' ? { pitch: 42, rhythm: 'full', hitsPerPattern: 4 } : { pitch: 38, rhythm: 'half', hitsPerPattern: 8 });
    assert.equal(service.importProjectJson(JSON.stringify(project)), true);
    const before = service.exportProjectJson();
    const choice = { trackId: track.id, kind, amount: 1, enabled: true };
    const variations = { seed: '9223372036854775807', policy: { chance: 100, maxChanges: 2 }, choices: [choice] };
    assert.equal(engine.validSectionVariations(variations, project.tracks), true);
    const wrongRole = project.tracks.find(t => t.role !== role);
    assert.equal(engine.validSectionVariations({ ...variations, choices: [{ ...choice, trackId: wrongRole.id }] }, project.tracks), false);
    assert.equal(service.applyArrangementVariationDraft(service.project(), { 'section-2': variations }), 'changed');
    const saved = service.exportProjectJson();
    const notes = service.project().tracks.map(t => phrase.layOutTrackPhrase(service.project(), t));
    const bytes = midi.generateCompositionMidi(service.project());
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), saved);
    assert.equal(service.importProjectJson(saved), true);
    assert.deepEqual(service.project().tracks.map(t => phrase.layOutTrackPhrase(service.project(), t)), notes);
    assert.deepEqual(midi.generateCompositionMidi(service.project()), bytes);
  }
});

test('capacity follows all project tracks, validates imports and fills larger budgets after role diversity', () => {
  const { project, engine, commands, service, load } = setup();
  const base = project.tracks.find(t => t.role === 'bass');
  project.tracks = Array.from({ length: 13 }, (_, i) => ({ ...base, id: `track-bass-${i + 1}` }));
  project.arrangement = project.arrangement.map(s => ({ ...s, trackPresence: Object.fromEntries(project.tracks.map(t => [t.id, true])) }));
  const policy = { chance: 100, maxChanges: 7 };
  assert.deepEqual([0, 11, 12, 13, 30, 64].map(engine.maximumSectionVariations), [6, 6, 6, 7, 15, 32]);
  const planned = commands.randomizeArrangementVariations(project, 1n, undefined, policy);
  assert.equal(planned.arrangement[2].variations.choices.length, 7);
  assert.deepEqual(engine.planSectionVariations([...project.tracks].reverse(), project.arrangement, 2, 1n, policy), planned.arrangement[2].variations);
  assert.equal(service.importProjectJson(JSON.stringify(planned)), true);
  assert.equal(service.randomizeArrangementVariations(undefined, { ...policy, maxChanges: 8 }), 'invalid');
  const invalid = structuredClone(planned); invalid.arrangement[2].variations.choices.push({ ...invalid.arrangement[2].variations.choices[0], trackId: project.tracks.find(t => !invalid.arrangement[2].variations.choices.some(c => c.trackId === t.id)).id });
  assert.equal(service.importProjectJson(JSON.stringify(invalid)), false);
  const draft = load('core/project/arrangement-variation-draft.ts');
  const scoped = draft.rerollVariationDraft(planned, { role: 'bass' }, draft.initialVariationDraft(planned, {}), 2n, policy);
  assert.equal(scoped['section-3'].choices.length, 7);
  const singleScope = { trackId: project.tracks.find(t => !planned.arrangement[2].variations.choices.some(c => c.trackId === t.id)).id };
  const retainedDraft = draft.rerollVariationDraft(planned, singleScope, draft.initialVariationDraft(planned, {}), 2n, policy);
  assert.equal(retainedDraft['section-3'].choices.length, 7, 'full capacity is retained across scoped rerolls');
  const remainingTracks = project.tracks.filter(t => !planned.arrangement[2].variations.choices.slice(0, 4).some(c => c.trackId === t.id));
  const selected = engine.planSectionVariations(remainingTracks, project.arrangement, 2, 2n, { chance: 100, maxChanges: 3 }, {
    allTracks: project.tracks, retainedChoices: planned.arrangement[2].variations.choices.slice(0, 4),
  });
  assert.equal(selected.choices.length, 3, 'scoped capacity uses the full budget, including retained choices');
  const Dialog = load('features/arrangement/arrangement-variations-dialog.component.ts').ArrangementVariationsDialogComponent;
  const dialog = new Dialog();
  assert.equal(dialog.maximumChanges, 7);
  dialog.policy.set(policy); assert.equal(dialog.policyValid(), true);
  dialog.policy.set({ ...policy, maxChanges: 8 }); assert.equal(dialog.policyValid(), false);
});

test('track removal, role reduction and preset replacement resize policies and choices atomically', () => {
  const { project, service } = setup();
  const bass = project.tracks.find(t => t.role === 'bass');
  project.tracks = Array.from({ length: 13 }, (_, i) => ({ ...bass, id: `track-bass-${i + 1}` }));
  project.arrangementVariationPolicy = { chance: 100, maxChanges: 7 };
  project.arrangement = project.arrangement.map(s => ({ ...s, trackPresence: Object.fromEntries(project.tracks.map(t => [t.id, true])), variations: {
    seed: '1', policy: { chance: 100, maxChanges: 7 }, choices: project.tracks.slice(0, 7).map(t => ({ trackId: t.id, kind: 'bass-weight', amount: 1, enabled: true })),
  } }));
  for (const remove of [() => service.removeTrack('track-bass-13'), () => service.setRoleTrackCount('bass', 11), () => service.loadTrackPreset('bass', [bass], true)]) {
    assert.equal(service.importProjectJson(JSON.stringify(project)), true);
    const before = service.exportProjectJson();
    remove();
    const after = service.exportProjectJson(); assert.notEqual(after, before);
    assert.equal(service.project().arrangementVariationPolicy.maxChanges, 6);
    for (const s of service.project().arrangement) {
      assert.equal(s.variations.policy.maxChanges, 6);
      assert.ok(s.variations.choices.length <= 6);
      assert.ok(s.variations.choices.every(c => service.project().tracks.some(t => t.id === c.trackId)));
    }
    service.undo(); assert.equal(service.exportProjectJson(), before);
    service.redo(); assert.equal(service.exportProjectJson(), after);
  }
});

test('larger budgets retain one anticipation driver and at most one register lift', () => {
  const { project, engine, load } = setup();
  const context = load('core/music/arrangement-variation-context.ts');
  const tracks = project.tracks.flatMap(t => Array.from({ length: 6 }, (_, i) => ({ ...t, id: `${t.id}-${i}` })));
  const sections = ['BUILDUP2', 'CHORUS1', 'VERSE1', 'CLIMAX', 'OUTRO'].map((type, i) => ({ id: `large-${i}`, type, measures: 4, trackPresence: Object.fromEntries(tracks.map(t => [t.id, true])) }));
  for (let seed = 0n; seed < 30n; seed++) {
    const build = engine.planSectionVariations(tracks, sections, 0, seed, { chance: 100, maxChanges: 15 });
    assert.equal(build.choices.filter(c => context.isActivityVariation(c.kind)).length, 1);
    const peak = engine.planSectionVariations(tracks, sections, 3, seed, { chance: 100, maxChanges: 15 });
    assert.ok(peak.choices.length > 4 && peak.choices.length <= 15);
    assert.equal(peak.choices.filter(c => context.isRegisterVariation(c.kind)).length, 1);
    assert.equal(new Set(peak.choices.map(c => c.trackId)).size, peak.choices.length);
  }
});

test('contextual range is bounded, atomic and inactive in block melody mode', () => {
  const { project, engine, settings, load } = setup();
  const track = project.tracks.find(t => t.role === 'melody');
  const choice = { trackId: track.id, kind: 'melody-range', amount: -1, enabled: true };
  const section = { ...project.arrangement[1], variations: { seed: '1', policy: { chance: 100, maxChanges: 2 }, choices: [choice] } };
  const inspect = load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  assert.deepEqual(engine.variationPatch(track, choice), { rangeMin: 50, rangeMax: 70 });
  assert.deepEqual(engine.variationPatch(track, { ...choice, amount: 1 }), { rangeMin: 46, rangeMax: 74 });
  assert.deepEqual(engine.variationPatch(track, choice, { contextualMelody: false }), {});
  assert.equal(inspect(track, section, choice, { contextualMelody: false }).status, 'incompatible');
  assert.equal(inspect(track, section, choice, { contextualMelody: true }).status, 'active');
  for (const [rangeMin, rangeMax, transpose, amount] of [[48, 60, 0, -1], [36, 72, 0, 1], [36, 60, -12, 1], [60, 84, 12, 1]]) {
    assert.deepEqual(engine.variationPatch({ ...track, generatorSettings: { ...track.generatorSettings, rangeMin, rangeMax, transpose } }, { ...choice, amount }), {});
  }
  for (const key of ['rangeMin', 'rangeMax', 'transpose']) {
    const protectedSection = { ...section, rolePartOverrides: { melody: { [key]: key === 'rangeMin' ? 48 : key === 'rangeMax' ? 72 : 0 } } };
    assert.deepEqual(settings.resolvePartTrack(track, protectedSection).generatorSettings, { ...track.generatorSettings, ...protectedSection.rolePartOverrides.melody });
    assert.equal(inspect(track, protectedSection, choice).status, 'overridden');
  }
  const sections = ['INTRO', 'CHORUS3', 'CHILL'].map((type, i) => ({ ...section, id: `range-${i}`, type, variations: undefined }));
  const positive = engine.planSectionVariations(project.tracks, sections, 1, 1n, { chance: 100, maxChanges: 6 });
  assert.ok(positive.choices.some(c => c.kind === 'melody-range' && c.amount === 1));
  const quiet = sections.map((s, i) => i === 2 ? { ...s, trackPartOverrides: { [track.id]: { speed: 50, targetDirection: 'ASC' } } } : s);
  const contraction = engine.planSectionVariations(project.tracks, quiet, 2, 1n, { chance: 100, maxChanges: 6 });
  assert.ok(contraction.choices.some(c => c.kind === 'melody-range' && c.amount === -1));
  const block = engine.planSectionVariations(project.tracks, sections, 1, 1n, { chance: 100, maxChanges: 6 }, { melodyGlobal: { contextualMelody: false } });
  assert.ok(!block.choices.some(c => c.kind === 'melody-range'));
});

test('contextual range reaches shared notes, melody dependencies and MIDI while preserving manual ownership', () => {
  const { project, engine, phrase, midi, service } = setup();
  const base = project.tracks.find(t => t.role === 'melody');
  const choice = { trackId: base.id, kind: 'melody-range', amount: -1, enabled: true };
  const section = { ...project.arrangement[1], variations: { seed: '1', policy: { chance: 100, maxChanges: 2 }, choices: [choice] } };
  const patch = engine.variationPatch(base, choice);
  let pitchChanges = 0;
  for (const [scale, transposeSemitones] of [['major', 0], ['dorian', 6], ['natural-minor', 11]]) for (let seed = 1; seed <= 10; seed++) {
    const p = { ...project, seed: String(seed), transposeSemitones, scale, melodyGlobal: { contextualMelody: true }, arrangement: [section] };
    const explicit = { ...p, arrangement: [{ ...section, variations: undefined, trackPartOverrides: { [base.id]: patch } }] };
    const bare = { ...p, arrangement: [{ ...section, variations: undefined }] };
    const notes = phrase.layOutTrackPhrase(p, base);
    assert.ok(notes.length && notes.every(n => n.midi >= patch.rangeMin + transposeSemitones && n.midi <= patch.rangeMax + transposeSemitones));
    assert.deepEqual(notes, phrase.layOutTrackPhrase(explicit, base));
    assert.deepEqual(phrase.sectionMelodyContext(p, section), phrase.sectionMelodyContext(explicit, explicit.arrangement[0]));
    assert.deepEqual(midi.generateCompositionMidi(p), midi.generateCompositionMidi(explicit));
    if (JSON.stringify(notes) !== JSON.stringify(phrase.layOutTrackPhrase(bare, base))) pitchChanges++;
  }
  assert.ok(pitchChanges > 0, 'range affects actual generated pitches');
  const p = { ...project, melodyGlobal: { contextualMelody: true }, arrangement: [section] };
  const manual = [{ id: 'owned', midi: 40, startBeat: 0, durationBeats: 1, velocity: 88 }];
  for (const local of [false, true]) {
    const track = local ? base : { ...base, editedPhrase: manual };
    const s = local ? { ...section, trackPhrases: { [base.id]: manual } } : section;
    assert.deepEqual(phrase.layOutTrackPhrase({ ...p, tracks: [track], arrangement: [s] }, track).map(n => n.midi), [40]);
  }
  const edited = { ...base, phraseEdits: [{ startBeat: 0, endBeat: 4, notes: manual }] };
  const ranged = { ...p, tracks: [edited] };
  assert.deepEqual(phrase.layOutTrackPhrase(ranged, edited).filter(n => n.startBeat < 4), phrase.layOutTrackPhrase({ ...ranged, arrangement: [{ ...section, variations: undefined }] }, edited).filter(n => n.startBeat < 4));
  const blockProject = { ...p, melodyGlobal: { contextualMelody: false } };
  assert.deepEqual(phrase.layOutTrackPhrase(blockProject, base), phrase.layOutTrackPhrase({ ...blockProject, arrangement: [{ ...section, variations: undefined }] }, base));
  assert.deepEqual(phrase.sectionMelodyContext(blockProject, section), phrase.sectionMelodyContext({ ...blockProject, arrangement: [{ ...section, variations: undefined }] }, { ...section, variations: undefined }));
  assert.equal(service.importProjectJson(JSON.stringify(p)), true);
  const saved = service.exportProjectJson(), bytes = midi.generateCompositionMidi(service.project());
  service.setArrangementVariationEnabled(section.id, base.id, false);
  service.undo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved), true);
  assert.deepEqual(midi.generateCompositionMidi(service.project()), bytes);
});

test('pre-drop cut planning reserves one timed accent without consuming static streams or exceeding scoped budgets', () => {
  const { project, engine, load } = setup();
  const contexts = load('core/music/arrangement-variation-context.ts');
  assert.equal(contexts.resolveVariationContext(project.tracks, project.arrangement, 1).preDrop, true);
  for (let seed = 0n; seed < 40n; seed++) {
    const plan = engine.planSectionVariations(project.tracks, project.arrangement, 1, seed, { chance: 100, maxChanges: 3 });
    const cuts = plan.choices.filter(c => c.kind === 'pre-drop-cut');
    assert.equal(cuts.length, 1); assert.equal(cuts[0].amount, -1);
    assert.equal(project.tracks.find(t => t.id === cuts[0].trackId).role, 'chords');
    assert.ok(plan.choices.length <= 3);
    assert.equal(plan.choices.filter(c => contexts.isActivityVariation(c.kind)).length, 1);
    assert.equal(new Set(plan.choices.map(c => c.trackId)).size, plan.choices.length);
    assert.deepEqual(plan, engine.planSectionVariations([...project.tracks].reverse(), project.arrangement, 1, seed, { chance: 100, maxChanges: 3 }));
    const staticPlan = engine.planSectionVariations(project.tracks, project.arrangement, 1, seed);
    assert.ok(!staticPlan.choices.some(c => c.kind === 'pre-drop-cut'));
    const activity = plan.choices.find(c => contexts.isActivityVariation(c.kind));
    assert.deepEqual(activity, staticPlan.choices.find(c => c.trackId === activity.trackId));
    const scoped = engine.planSectionVariations(project.tracks.filter(t => t.id !== cuts[0].trackId), project.arrangement, 1, seed,
      { chance: 100, maxChanges: 2 }, { allTracks: project.tracks, retainedChoices: cuts });
    assert.ok(!scoped.choices.some(c => c.kind === 'pre-drop-cut'));
  }
  assert.deepEqual(engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n, { chance: 0, maxChanges: 3 }).choices, []);
  for (const nextType of ['OUTRO', 'BUILDUP2', 'CHILL']) {
    const sections = project.arrangement.map((s, i) => i === 2 ? { ...s, type: nextType } : s);
    assert.ok(!engine.planSectionVariations(project.tracks, sections, 1, 1n, { chance: 100, maxChanges: 6 }).choices.some(c => c.kind === 'pre-drop-cut'));
  }
});

test('section-end event windows use actual nonuniform durations, repeats and beat multipliers', () => {
  const { project, load } = setup();
  const events = load('core/music/arrangement-boundary-events.ts');
  const { sectionDurationBeats } = load('core/music/section-context.ts');
  const section = project.arrangement[1];
  for (const [measures, customDurations, multiplier, expected] of [
    [4, undefined, 1, { startBeat: 15, endBeat: 16 }],
    [9, [3, 5, .5], 1, { startBeat: 25.25, endBeat: 25.5 }],
    [4, [3, 2], .5, { startBeat: 4.5, endBeat: 5 }],
    [3, [2, 3, 1], 2, { startBeat: 11, endBeat: 12 }],
    [1, [8], 1, { startBeat: 7, endBeat: 8 }],
  ]) {
    const s = { ...section, measures, customDurations, context: { beatDurationMultiplier: multiplier } };
    assert.deepEqual(events.preDropCutWindow(s), expected);
    assert.equal(expected.endBeat, sectionDurationBeats(project, s));
  }
  assert.equal(events.preDropCutWindow({ ...section, measures: 1 }), undefined);
  const note = (id, startBeat, durationBeats) => ({ id, midi: 60, startBeat, durationBeats, velocity: 80 });
  const notes = [note('early', 2, 1), note('cross', 14, 4), note('at-start', 15, .25), note('late', 15.9, 1), note('at-end', 16, 1)];
  assert.deepEqual(events.applySectionCut(notes, { startBeat: 15, endBeat: 16 }), [notes[0], { ...notes[1], durationBeats: 1 }, notes[4]]);
  assert.equal(notes[1].durationBeats, 4, 'input notes remain immutable');
});

test('shared cut output preserves earlier notes, other sections and humanization draws exactly', () => {
  const { project, phrase, load } = setup();
  const events = load('core/music/arrangement-boundary-events.ts');
  for (const role of ['chords', 'arpeggio']) for (const humanization of [undefined, { timingBeats: .25, durationBeats: .25 }]) {
    const source = project.tracks.find(t => t.role === role);
    const track = { ...source, generatorSettings: { ...source.generatorSettings, rhythm: 'full', hitsPerPattern: 8, ...(role === 'chords' ? { noteLengthPercent: 100 } : { noteLengthMultiplier: 150 }) } };
    for (const [measures, customDurations, multiplier] of [[4, undefined, 1], [9, [3, 5, .5], 1], [4, [3, 2], .5]]) {
      const section = { ...project.arrangement[1], measures, customDurations, context: { beatDurationMultiplier: multiplier } };
      const p = { ...project, humanization, tracks: project.tracks.map(t => t.id === track.id ? track : t),
        arrangement: project.arrangement.map((s, i) => i === 1 ? section : s) };
      const choice = { trackId: track.id, kind: 'pre-drop-cut', amount: -1, enabled: true };
      const varied = { ...p, arrangement: p.arrangement.map((s, i) => i === 1 ? { ...s, variations: { seed: '1', policy: { chance: 100, maxChanges: 3 }, choices: [choice] } } : s) };
      const baseline = phrase.layOutTrackPhrase(p, track, true, true), actual = phrase.layOutTrackPhrase(varied, track, true, true);
      const start = 16, window = events.preDropCutWindow(section);
      const absolute = { startBeat: start + window.startBeat, endBeat: start + window.endBeat };
      const expected = baseline.flatMap(n => n.sectionId === section.id ? events.applySectionCut([n], absolute) : [n]);
      assert.deepEqual(actual, expected);
      assert.notDeepEqual(actual, baseline, 'actual musical output changes');
      assert.ok(actual.filter(n => n.sectionId === section.id).every(n => n.startBeat >= absolute.endBeat || n.startBeat + n.durationBeats <= absolute.startBeat));
      assert.deepEqual(actual.filter(n => n.sectionId !== section.id), baseline.filter(n => n.sectionId !== section.id));
      assert.deepEqual(phrase.sectionMelodyContext(varied, varied.arrangement[1]), phrase.sectionMelodyContext(p, section));
      for (const other of p.tracks.filter(t => t.id !== track.id)) assert.deepEqual(phrase.layOutTrackPhrase(varied, other), phrase.layOutTrackPhrase(p, other));
      const copy = phrase.layOutTrackPhrase(varied, track); copy[0].midi = 1;
      assert.deepEqual(phrase.layOutTrackPhrase(varied, track, true, true), expected, 'cache returns detached notes');
    }
  }
});

test('cut eligibility protects authored timing, dependency rhythms and manual regions with humanization headroom', () => {
  const { project, load, engine, phrase } = setup();
  const events = load('core/music/arrangement-boundary-events.ts');
  const inspect = load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  const track = project.tracks.find(t => t.role === 'chords');
  const choice = { trackId: track.id, kind: 'pre-drop-cut', amount: -1, enabled: true };
  const section = { ...project.arrangement[1], variations: { seed: '1', policy: { chance: 100, maxChanges: 3 }, choices: [choice] } };
  assert.equal(inspect(track, section, choice).status, 'active');
  assert.equal(events.resolvePreDropCut(track, { ...section, trackPresence: {} }), undefined);
  assert.equal(events.resolvePreDropCut(track, { ...section, variations: { ...section.variations, choices: [{ ...choice, enabled: false }] } }), undefined);
  for (const key of events.PRE_DROP_CUT_KEYS) {
    const s = { ...section, trackPartOverrides: { [track.id]: { [key]: track.generatorSettings[key] ?? 0 } } };
    assert.equal(events.resolvePreDropCut(track, s), undefined);
    assert.equal(inspect(track, s, choice).status, 'overridden');
  }
  for (const generatorSettings of [{ rhythm: 'melody' }, { rhythm: 'custom' }, { customDurations: [[1]] }, { feedbackCount: 1 }, { offset: 100 }, { chordSpan: 2 }]) {
    assert.equal(events.preDropCutEligibility({ ...track, generatorSettings: { ...track.generatorSettings, ...generatorSettings } }, section), 'incompatible');
  }
  const manual = [{ id: 'owned', midi: 60, startBeat: 14, durationBeats: 3, velocity: 80 }];
  for (const t of [{ ...track, editedPhrase: manual }, { ...track, phraseEdits: [{ startBeat: 15, endBeat: 16, notes: [] }] },
    { ...track, phraseEdits: [{ startBeat: 13, endBeat: 14.5, notes: manual }] },
    { ...track, phraseEdits: [{ startBeat: 14, endBeat: 14.6, notes: [] }] }]) {
    assert.equal(events.preDropCutEligibility(t, section), 'manual');
    assert.equal(inspect(t, section, choice).status, 'manual');
    const p = { ...project, tracks: [t], arrangement: [section], humanization: { timingBeats: .25, durationBeats: .25 } };
    assert.deepEqual(phrase.layOutTrackPhrase(p, t), phrase.layOutTrackPhrase({ ...p, arrangement: [{ ...section, variations: undefined }] }, t));
  }
  assert.equal(events.preDropCutEligibility({ ...track, editedPhrase: manual, phraseEdits: [{ startBeat: 15, endBeat: 16, notes: [] }] },
    { ...section, generatedTrackIds: [track.id] }), undefined);
  assert.equal(events.preDropCutEligibility(track, { ...section, trackPhrases: { [track.id]: [] }, generatedTrackIds: [track.id] }), 'manual');
  const earlyEdit = { ...track, phraseEdits: [{ startBeat: 0, endBeat: 4, notes: [{ ...manual[0], startBeat: 0, durationBeats: 1 }] }] };
  assert.equal(events.preDropCutEligibility(earlyEdit, section), undefined);
  const locked = project.tracks.map(t => ['chords', 'arpeggio'].includes(t.role) ? { ...t, rerollLocked: true } : t);
  assert.ok(!engine.planSectionVariations(locked, project.arrangement, 1, 1n, { chance: 100, maxChanges: 3 }).choices.some(c => c.kind === 'pre-drop-cut'));
});

test('timed choices validate, persist and share note output with MIDI through history and moved sections', () => {
  const { project, engine, service, phrase, midi, load, commands } = setup();
  const { Midi } = require('@tonejs/midi');
  const track = project.tracks.find(t => t.role === 'chords');
  const choice = { trackId: track.id, kind: 'pre-drop-cut', amount: -1, enabled: true };
  const variations = { seed: '9223372036854775807', policy: { chance: 100, maxChanges: 3 }, gesture: 'build-pulse', choices: [choice] };
  assert.equal(engine.validSectionVariations(variations, project.tracks), true);
  for (const invalid of [{ ...choice, amount: 1 }, { ...choice, trackId: project.tracks.find(t => t.role === 'melody').id }, { ...choice, window: [15, 16] }]) {
    assert.equal(engine.validSectionVariations({ ...variations, choices: [invalid] }, project.tracks), false);
  }
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  const before = service.exportProjectJson();
  assert.equal(service.applyArrangementVariationDraft(service.project(), { 'section-2': variations }), 'changed');
  const saved = service.exportProjectJson(), notes = phrase.layOutTrackPhrase(service.project(), track);
  const bytes = midi.generateCompositionMidi(service.project());
  const decodedMidi = new Midi(bytes);
  const parsed = decodedMidi.tracks.find(t => t.name === track.name);
  assert.deepEqual(parsed.notes.map(n => [n.midi, n.ticks, n.durationTicks]), notes.map(n => [n.midi, Math.round(n.startBeat * decodedMidi.header.ppq), Math.max(1, Math.round((n.startBeat + n.durationBeats) * decodedMidi.header.ppq) - Math.round(n.startBeat * decodedMidi.header.ppq))]));
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved), true);
  assert.deepEqual(phrase.layOutTrackPhrase(service.project(), service.project().tracks.find(t => t.id === track.id)), notes);
  assert.deepEqual(midi.generateCompositionMidi(service.project()), bytes);
  const changedType = { ...service.project(), arrangement: service.project().arrangement.map((s, i) => i === 1 ? { ...s, type: 'VERSE1' } : s) };
  assert.deepEqual(phrase.layOutTrackPhrase(changedType, track), notes, 'saved choices survive context changes until explicitly rerolled');
  const duplicate = commands.duplicateSection(service.project(), 1);
  assert.deepEqual(duplicate.arrangement[2].variations, variations);
  const context = load('core/music/arrangement-variation-context.ts').resolveVariationContext(changedType.tracks, changedType.arrangement, 1);
  assert.equal(load('core/music/arrangement-variation-context.ts').variationAmountForContext(context, 'pre-drop-cut'), undefined);
});

function endFillSetup() {
  const f = setup();
  f.project.arrangement = ['INTRO', 'VERSE1', 'BUILDUP2', 'CLIMAX', 'OUTRO'].map((type, i) => ({ id: `fill-${i}`, type, measures: 4,
    trackPresence: Object.fromEntries(f.project.tracks.map(t => [t.id, true])) }));
  const track = f.project.tracks.find(t => t.role === 'arpeggio');
  Object.assign(track.generatorSettings, { rhythm: 'full', hitsPerPattern: 8 });
  const choice = { trackId: track.id, kind: 'arp-end-fill', amount: 1, enabled: true };
  const section = { ...f.project.arrangement[1], variations: { seed: '9223372036854775807', policy: { chance: 100, maxChanges: 3 }, choices: [choice] } };
  return { ...f, track, choice, section, fill: f.load('core/music/arrangement-end-fill.ts') };
}

test('end fills prepare rises as the sole activity driver with independent deterministic selection', () => {
  const { project, track, engine, load } = endFillSetup();
  const { resolveVariationContext, isActivityVariation } = load('core/music/arrangement-variation-context.ts');
  assert.equal(resolveVariationContext(project.tracks, project.arrangement, 1).endFill, true);
  assert.equal(resolveVariationContext(project.tracks, project.arrangement, 2).endFill, false);
  for (let seed = 0n; seed < 40n; seed++) {
    const policy = { chance: 100, maxChanges: 3 };
    const plan = engine.planSectionVariations(project.tracks, project.arrangement, 1, seed, policy);
    assert.equal(plan.choices.filter(c => c.kind === 'arp-end-fill').length, 1);
    assert.equal(plan.choices.filter(c => isActivityVariation(c.kind)).length, 1);
    assert.ok(plan.choices.length <= 3);
    assert.equal(new Set(plan.choices.map(c => c.trackId)).size, plan.choices.length);
    assert.deepEqual(plan, engine.planSectionVariations([...project.tracks].reverse(), project.arrangement, 1, seed, policy));
    assert.ok(!engine.planSectionVariations(project.tracks, project.arrangement, 1, seed).choices.some(c => c.kind === 'arp-end-fill'));
    const retained = [{ trackId: project.tracks.find(t => t.role === 'drums').id, kind: 'drum-density', amount: 1, enabled: true }];
    const scoped = engine.planSectionVariations([track], project.arrangement, 1, seed, { chance: 100, maxChanges: 2 }, { allTracks: project.tracks, retainedChoices: retained });
    assert.ok(!scoped.choices.some(c => isActivityVariation(c.kind)));
    const savedFill = [{ trackId: track.id, kind: 'arp-end-fill', amount: 1, enabled: true }];
    const remaining = engine.planSectionVariations(project.tracks.filter(t => t.id !== track.id), project.arrangement, 1, seed, policy,
      { allTracks: project.tracks, retainedChoices: savedFill });
    assert.ok(!remaining.choices.some(c => isActivityVariation(c.kind)));
  }
  const boundary = [{ trackId: project.tracks.find(t => t.role === 'chords').id, kind: 'pre-drop-cut', amount: -1, enabled: false }];
  assert.ok(!engine.planSectionVariations([track], project.arrangement, 1, 1n, { chance: 100, maxChanges: 2 },
    { allTracks: project.tracks, retainedChoices: boundary }).choices.some(c => c.kind === 'arp-end-fill'));
  assert.ok(!engine.planSectionVariations(project.tracks.filter(t => t.id !== track.id), project.arrangement, 2, 1n, { chance: 100, maxChanges: 2 },
    { allTracks: project.tracks, retainedChoices: [{ trackId: track.id, kind: 'arp-end-fill', amount: 1, enabled: false }] }).choices.some(c => c.kind === 'pre-drop-cut'));
  assert.deepEqual(engine.planSectionVariations(project.tracks, project.arrangement, 1, 1n, { chance: 0, maxChanges: 3 }).choices, []);
});

test('end-fill windows and retriggers are bounded, collision-safe and immutable', () => {
  const { section, fill } = endFillSetup();
  for (const [measures, customDurations, multiplier, window] of [[4, undefined, 1, { startBeat: 14, endBeat: 16 }],
    [9, [3, 5, .5], 1, { startBeat: 25, endBeat: 25.5 }], [4, [3, 2], .5, { startBeat: 4, endBeat: 5 }]]) {
    assert.deepEqual(fill.arpEndFillWindow({ ...section, measures, customDurations, context: { beatDurationMultiplier: multiplier } }), window);
  }
  assert.equal(fill.arpEndFillWindow({ ...section, measures: 1 }), undefined);
  const notes = Array.from({ length: 16 }, (_, i) => ({ id: `anchor-${i}`, midi: 60 + i % 3, startBeat: i * .25, durationBeats: .25, velocity: 90 }));
  const original = structuredClone(notes), window = { startBeat: 2, endBeat: 4 };
  const actual = fill.applyArpEndFill(notes, window, 123n, 'arp');
  assert.deepEqual(notes, original);
  assert.deepEqual(actual, fill.applyArpEndFill(notes, window, 123n, 'arp'));
  const added = actual.filter(n => n.id.includes('-end-fill-'));
  assert.equal(added.length, 4); assert.equal(new Set(added.map(n => n.id)).size, 4);
  assert.deepEqual(actual.filter(n => n.startBeat < 2), notes.filter(n => n.startBeat < 2));
  assert.ok(added.every(n => n.startBeat >= 2 && n.startBeat + n.durationBeats <= 4 && n.velocity >= 63 && n.velocity <= 81));
  const sorted = [...actual].sort((a,b) => a.startBeat - b.startBeat);
  assert.ok(sorted.every((n,i) => i === 0 || n.startBeat - sorted[i-1].startBeat >= .125 - 1e-9));
  assert.ok(sorted.every((n,i) => !sorted.slice(0,i).some(p => p.midi === n.midi && p.startBeat + p.durationBeats > n.startBeat + 1e-9)));
  const held = [{ id: 'held', midi: 60, startBeat: 0, durationBeats: 5, velocity: 90 }, { id: 'late', midi: 60, startBeat: 3, durationBeats: .25, velocity: 90 }];
  assert.deepEqual(fill.applyArpEndFill(held, window, 1n, 'arp'), held, 'earlier ringing key blocks a colliding retrigger');
  assert.deepEqual(fill.applyArpEndFill([], window, 1n, 'arp'), []);
  const dense = notes.map(n => ({ ...n, startBeat: n.startBeat / 4 }));
  assert.deepEqual(fill.applyArpEndFill(dense, { startBeat: 0, endBeat: 1 }, 1n, 'arp'), dense);
});

test('shared end-fill output keeps harmony, manual ownership and unrelated humanization intact', () => {
  const { project, track, section, phrase, fill } = endFillSetup();
  for (const [key, scale] of [['C', 'major'], ['F♯', 'dorian'], ['B', 'natural-minor']]) for (const humanization of [undefined, { timingBeats: .25, durationBeats: .25 }])
    for (const timing of [{}, { measures: 9, customDurations: [3,5,2] }, { measures: 4, customDurations: [3,2], context: { beatDurationMultiplier: 2 } }]) {
    const timedSection = { ...section, ...timing };
    const p = { ...project, key, scale, humanization, arrangement: project.arrangement.map((s,i) => i === 1 ? { ...timedSection, variations: undefined } : s) };
    const varied = { ...p, arrangement: p.arrangement.map((s,i) => i === 1 ? timedSection : s) };
    const baseline = phrase.layOutTrackPhrase(p, track, true, true), notes = phrase.layOutTrackPhrase(varied, track, true, true);
    const relative = fill.arpEndFillWindow(timedSection);
    const window = { startBeat: 16 + relative.startBeat, endBeat: 16 + relative.endBeat }, added = notes.filter(n => n.id.includes('-end-fill-'));
    assert.ok(added.length >= 1 && added.length <= 4);
    assert.ok(added.every(n => n.startBeat >= window.startBeat && n.startBeat + n.durationBeats <= window.endBeat));
    assert.deepEqual(notes.filter(n => n.startBeat < window.startBeat || n.sectionId !== section.id), baseline.filter(n => n.startBeat < window.startBeat || n.sectionId !== section.id));
    assert.deepEqual(phrase.sectionMelodyContext(varied, timedSection), phrase.sectionMelodyContext(p, p.arrangement[1]));
    for (const other of p.tracks.filter(t => t.id !== track.id)) assert.deepEqual(phrase.layOutTrackPhrase(varied, other), phrase.layOutTrackPhrase(p, other));
    for (const n of added) {
      const source = baseline.find(a => a.sectionId === section.id && a.startBeat >= window.startBeat && a.startBeat < n.startBeat && n.id.startsWith(a.id + '-end-fill-'));
      assert.ok(source && source.midi === n.midi && n.velocity <= source.velocity);
      assert.equal(n.phraseSource, source.phraseSource); assert.equal(n.sectionId, section.id);
    }
  }
  const early = { ...track, phraseEdits: [{ startBeat: 0, endBeat: 4, notes: [{ id: 'owned', midi: 60, startBeat: 0, durationBeats: 1, velocity: 80 }] }] };
  const p = { ...project, tracks: [early], arrangement: [section] };
  const variedNotes = phrase.layOutTrackPhrase(p, early);
  assert.deepEqual(variedNotes.filter(n => n.startBeat < 14), phrase.layOutTrackPhrase({ ...p, arrangement: [{ ...section, variations: undefined }] }, early).filter(n => n.startBeat < 14));
  assert.ok(variedNotes.some(n => n.id.includes('-end-fill-')));
  assert.equal(fill.arpEndFillEligibility(early, section), undefined);
});

test('end fills exclude authored grids, dense or empty endings, local replacements and protected manual windows', () => {
  const { project, track, section, choice, fill, load, engine } = endFillSetup();
  const inspect = load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  assert.equal(inspect(track, section, choice).status, 'active');
  for (const change of [{ rhythm: 'melody' }, { rhythm: 'custom' }, { pattern: 'custom' }, { arpContour: [0,1] }, { hitsPerPattern: 32 },
    { customDurations: [[1]] }, { feedbackCount: 1 }, { offset: 100 }, { chordSpan: 2 }, { patternRepeat: 2 }, { pauseChance: 10 },
    { exceptionChance: 10 }, { chordSpanFill: 'HALF1' }, { rhythm: 'euclid', euclideanPulses: 0 }]) {
    const t = { ...track, generatorSettings: { ...track.generatorSettings, ...change } };
    assert.equal(fill.arpEndFillEligibility(t, section), 'incompatible', JSON.stringify(change));
  }
  assert.equal(fill.arpEndFillEligibility({ ...track, generatorSettings: { ...track.generatorSettings, rhythm: 'euclid', euclideanPulses: 4 } }, section), undefined);
  for (const key of load('core/music/arrangement-boundary-events.ts').PRE_DROP_CUT_KEYS) {
    const s = { ...section, rolePartOverrides: { arpeggio: { [key]: track.generatorSettings[key] ?? 0 } } };
    assert.equal(inspect(track, s, choice).status, 'overridden');
    assert.equal(fill.resolveArpEndFill(track, s), undefined);
  }
  const manual = [{ id: 'owned', midi: 60, startBeat: 13, durationBeats: 3, velocity: 80 }];
  for (const t of [{ ...track, editedPhrase: manual }, { ...track, phraseEdits: [{ startBeat: 14, endBeat: 16, notes: [] }] },
    { ...track, phraseEdits: [{ startBeat: 13, endBeat: 13.6, notes: [] }] }, { ...track, phraseEdits: [{ startBeat: 12, endBeat: 13.5, notes: manual }] }]) {
    assert.equal(fill.arpEndFillEligibility(t, section), 'manual');
    assert.equal(inspect(t, section, choice).status, 'manual');
  }
  assert.equal(fill.arpEndFillEligibility({ ...track, editedPhrase: manual }, { ...section, generatedTrackIds: [track.id] }), undefined);
  assert.equal(fill.arpEndFillEligibility(track, { ...section, trackPhrases: { [track.id]: [] } }), 'manual');
  assert.equal(fill.resolveArpEndFill(track, { ...section, trackPresence: {} }), undefined);
  assert.equal(fill.resolveArpEndFill(track, { ...section, variations: { ...section.variations, choices: [{ ...choice, enabled: false }] } }), undefined);
  const locked = project.tracks.map(t => t.role === 'arpeggio' ? { ...t, rerollLocked: true } : t);
  assert.ok(!engine.planSectionVariations(locked, project.arrangement, 1, 1n, { chance: 100, maxChanges: 3 }).choices.some(c => c.kind === 'arp-end-fill'));
});

test('saved fills validate and reproduce actual MIDI, history, duplication and context changes', () => {
  const { project, track, section, choice, engine, service, phrase, midi, commands } = endFillSetup();
  const { Midi } = require('@tonejs/midi');
  assert.equal(engine.validSectionVariations(section.variations, project.tracks), true);
  for (const invalid of [{ ...choice, amount: -1 }, { ...choice, trackId: project.tracks.find(t => t.role === 'chords').id }, { ...choice, window: [14,16] }])
    assert.equal(engine.validSectionVariations({ ...section.variations, choices: [invalid] }, project.tracks), false);
  assert.equal(service.importProjectJson(JSON.stringify(project)), true);
  const before = service.exportProjectJson();
  assert.equal(service.applyArrangementVariationDraft(service.project(), { [section.id]: section.variations }), 'changed');
  const saved = service.exportProjectJson(), notes = phrase.layOutTrackPhrase(service.project(), track);
  const bytes = midi.generateCompositionMidi(service.project());
  const decodedMidi = new Midi(bytes);
  const parsed = decodedMidi.tracks.find(t => t.name === track.name), ppq = decodedMidi.header.ppq;
  const expected = notes.map(n => [n.midi, Math.round(n.startBeat*ppq), Math.max(1,Math.round((n.startBeat+n.durationBeats)*ppq)-Math.round(n.startBeat*ppq))]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
  assert.deepEqual(parsed.notes.map(n => [n.midi,n.ticks,n.durationTicks]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]), expected);
  service.undo(); assert.equal(service.exportProjectJson(), before);
  service.redo(); assert.equal(service.exportProjectJson(), saved);
  assert.equal(service.importProjectJson(saved), true);
  assert.deepEqual(phrase.layOutTrackPhrase(service.project(), service.project().tracks.find(t => t.id === track.id)), notes);
  assert.deepEqual(midi.generateCompositionMidi(service.project()), bytes);
  const duplicate = commands.duplicateSection(service.project(), 1);
  assert.deepEqual(duplicate.arrangement[2].variations, section.variations);
  const changed = { ...service.project(), arrangement: service.project().arrangement.map((s,i) => i === 1 ? { ...s, type: 'CHILL' } : s) };
  assert.deepEqual(phrase.layOutTrackPhrase(changed, track), notes);
  service.removeTrack(track.id);
  assert.ok(service.project().arrangement.every(s => !s.variations?.choices.some(c => c.trackId === track.id)));
});

test('velocity envelopes sample continuous section progress with bounded integer MIDI velocities', () => {
  const { project, load } = setup();
  const ramp = load('core/music/arrangement-velocity-envelope.ts');
  for (const [measures, customDurations, multiplier, expected] of [[4, undefined, 1, { startBeat: 8, endBeat: 16 }],
    [9, [3,5,2], 1, { startBeat: 22, endBeat: 30 }], [4, [3,2], .5, { startBeat: 2.5, endBeat: 5 }],
    [4, [3,2], 2, { startBeat: 12, endBeat: 20 }]]) {
    assert.deepEqual(ramp.velocityEnvelopeWindow({ ...project.arrangement[1], measures, customDurations, context: { beatDurationMultiplier: multiplier } }), expected);
  }
  assert.equal(ramp.velocityEnvelopeWindow({ ...project.arrangement[1], measures: 1 }), undefined);
  const notes = [7,8,10,12,14,15,16,17].map((startBeat,i)=>({ id:`ramp-${i}`, midi:60, startBeat, durationBeats:1, velocity:80, sectionId:'own' }));
  const before = structuredClone(notes), window = { startBeat:8,endBeat:16 };
  assert.deepEqual(ramp.applyVelocityEnvelope(notes,window,1).map(n=>n.velocity), [80,80,83,86,89,91,80,80]);
  assert.deepEqual(ramp.applyVelocityEnvelope(notes,window,-1).map(n=>n.velocity), [80,80,76,72,68,66,80,80]);
  assert.deepEqual(notes,before);
  for (const amount of [-1,1]) {
    const applied=ramp.applyVelocityEnvelope(notes,window,amount);
    assert.deepEqual(applied.map(({velocity,...n})=>n),notes.map(({velocity,...n})=>n));
    assert.ok(applied.every(n=>Number.isInteger(n.velocity)&&n.velocity>=1&&n.velocity<=127));
  }
  const special=[0,1,127].map((velocity,i)=>({...notes[0],id:`edge-${i}`,startBeat:15.9,velocity}));
  assert.deepEqual(ramp.applyVelocityEnvelope(special,window,1).map(n=>n.velocity),[0,1,127]);
  assert.deepEqual(ramp.applyVelocityEnvelope(special,window,-1).map(n=>n.velocity),[0,1,102]);
});

test('ramp planning reserves one compatible companion while preserving activity and boundary responsibilities', () => {
  const { project, engine, load } = endFillSetup();
  const context=load('core/music/arrangement-variation-context.ts');
  const kind='accompaniment-velocity-ramp';
  for (let seed=0n;seed<40n;seed++) {
    const low=engine.planSectionVariations(project.tracks,project.arrangement,1,seed,{chance:100,maxChanges:3});
    const high=engine.planSectionVariations(project.tracks,project.arrangement,1,seed,{chance:100,maxChanges:4});
    assert.equal(high.choices.filter(c=>c.kind===kind).length,1);
    assert.equal(high.choices.find(c=>c.kind===kind).amount,1);
    assert.equal(high.choices.filter(c=>context.isActivityVariation(c.kind)).length,1);
    assert.deepEqual(high.choices.find(c=>context.isActivityVariation(c.kind)),low.choices.find(c=>context.isActivityVariation(c.kind)));
    assert.equal(new Set(high.choices.map(c=>c.trackId)).size,high.choices.length);
    assert.ok(high.choices.length<=4&&!low.choices.some(c=>c.kind===kind));
    assert.deepEqual(high,engine.planSectionVariations([...project.tracks].reverse(),project.arrangement,1,seed,{chance:100,maxChanges:4}));
    const ending=engine.planSectionVariations(project.tracks,project.arrangement,4,seed,{chance:100,maxChanges:4});
    assert.equal(ending.choices.find(c=>c.kind===kind).amount,-1);
    const retained=[{...high.choices.find(c=>c.kind===kind),enabled:false}];
    const scoped=engine.planSectionVariations(project.tracks.filter(t=>t.id!==retained[0].trackId),project.arrangement,1,seed,
      {chance:100,maxChanges:3},{allTracks:project.tracks,retainedChoices:retained});
    assert.ok(!scoped.choices.some(c=>c.kind===kind));
  }
  assert.deepEqual(engine.planSectionVariations(project.tracks,project.arrangement,1,1n,{chance:0,maxChanges:4}).choices,[]);
  assert.equal(context.variationAmountForContext(context.resolveVariationContext(project.tracks,project.arrangement,3),kind),undefined,'stable peak keeps its foundation');
});

test('shared ramps alter only target velocities across harmony, timing and maximum humanization', () => {
  const { project, phrase, load }=endFillSetup();
  const ramp=load('core/music/arrangement-velocity-envelope.ts');
  for (const role of ['chords','arpeggio']) for (const amount of [-1,1])
    for (const [key,scale] of [['C','major'],['F♯','dorian'],['B','natural-minor']])
    for (const humanization of [undefined,{timingBeats:.25,durationBeats:.25}])
    for (const timing of [{},{measures:9,customDurations:[3,5,2]},{measures:4,customDurations:[3,2],context:{beatDurationMultiplier:2}}]) {
      const track=project.tracks.find(t=>t.role===role);
      const section={...project.arrangement[1],...timing};
      const p={...project,key,scale,humanization,arrangement:project.arrangement.map((s,i)=>i===1?section:s)};
      const varied={...p,arrangement:p.arrangement.map((s,i)=>i===1?{...s,variations:{seed:'9223372036854775807',policy:{chance:100,maxChanges:4},
        choices:[{trackId:track.id,kind:'accompaniment-velocity-ramp',amount,enabled:true}]}}:s)};
      const baseline=phrase.layOutTrackPhrase(p,track,true,true),notes=phrase.layOutTrackPhrase(varied,track,true,true);
      assert.equal(notes.length,baseline.length);
      assert.deepEqual(notes.map(({velocity,...n})=>n),baseline.map(({velocity,...n})=>n));
      const window=ramp.velocityEnvelopeWindow(section),absolute={startBeat:16+window.startBeat,endBeat:16+window.endBeat};
      assert.deepEqual(notes,baseline.map(n=>n.sectionId===section.id?ramp.applyVelocityEnvelope([n],absolute,amount)[0]:n));
      assert.ok(notes.some((n,i)=>n.velocity!==baseline[i].velocity));
      assert.ok(notes.every((n,i)=>amount>0?n.velocity>=baseline[i].velocity:n.velocity<=baseline[i].velocity));
      assert.deepEqual(phrase.sectionMelodyContext(varied,varied.arrangement[1]),phrase.sectionMelodyContext(p,section));
      for (const other of p.tracks.filter(t=>t.id!==track.id)) assert.deepEqual(phrase.layOutTrackPhrase(varied,other),phrase.layOutTrackPhrase(p,other));
    }
});

test('ramps keep explicit velocity controls and manual regions protected', () => {
  const { project, track, phrase, load }=endFillSetup();
  const ramp=load('core/music/arrangement-velocity-envelope.ts');
  const inspect=load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  const choice={trackId:track.id,kind:'accompaniment-velocity-ramp',amount:1,enabled:true};
  const section={...project.arrangement[1],variations:{seed:'1',policy:{chance:100,maxChanges:4},choices:[choice]}};
  assert.equal(inspect(track,section,choice).status,'active');
  for (const key of ramp.VELOCITY_ENVELOPE_KEYS) {
    const s={...section,trackPartOverrides:{[track.id]:{[key]:track.generatorSettings[key]??0}}};
    assert.equal(ramp.resolveVelocityEnvelope(track,s),undefined);
    assert.equal(inspect(track,s,choice).status,'overridden');
  }
  for (const percent of [0,100,150]) {
    const s={...section,context:{velocityPercent:{arpeggio:percent}}};
    assert.equal(ramp.resolveVelocityEnvelope(track,s),undefined);
    assert.equal(inspect(track,s,choice).status,'overridden');
    const p={...project,arrangement:[s]};
    assert.deepEqual(phrase.layOutTrackPhrase(p,track),phrase.layOutTrackPhrase({...p,arrangement:[{...s,variations:undefined}]},track));
  }
  assert.ok(ramp.resolveVelocityEnvelope(track,{...section,context:{velocityPercent:{bass:100}}}));
  for (const [velocityMin,velocityMax,amount] of [[127,127,1],[1,3,1],[1,2,-1]])
    assert.equal(ramp.velocityEnvelopeEligibility({...track,generatorSettings:{...track.generatorSettings,velocityMin,velocityMax}},section,amount),'incompatible');
  const manual=[{id:'owned',midi:60,startBeat:6,durationBeats:4,velocity:90}];
  for (const t of [{...track,editedPhrase:manual},{...track,phraseEdits:[{startBeat:8,endBeat:16,notes:[]}]},
    {...track,phraseEdits:[{startBeat:6,endBeat:7,notes:manual}]}]) {
    assert.equal(ramp.velocityEnvelopeEligibility(t,section,1),'manual');
    const p={...project,tracks:[t],arrangement:[section],humanization:{timingBeats:.25,durationBeats:.25}};
    assert.deepEqual(phrase.layOutTrackPhrase(p,t),phrase.layOutTrackPhrase({...p,arrangement:[{...section,variations:undefined}]},t));
  }
  const early={...track,phraseEdits:[{startBeat:0,endBeat:4,notes:[{...manual[0],startBeat:0,durationBeats:1}]}]};
  assert.equal(ramp.velocityEnvelopeEligibility(early,section,1),undefined);
  const shifted={...track,generatorSettings:{...track.generatorSettings,manualOffset:1000},
    phraseEdits:[{startBeat:6,endBeat:7,notes:[{...manual[0],startBeat:6.75,durationBeats:.125}]}]};
  assert.equal(ramp.velocityEnvelopeEligibility(shifted,section,1),'manual');
  assert.equal(ramp.velocityEnvelopeEligibility({...track,generatorSettings:{...track.generatorSettings,useCustomVelocities:true}},section,1),'incompatible');
  assert.equal(ramp.velocityEnvelopeEligibility({...track,editedPhrase:manual},{...section,generatedTrackIds:[track.id]},1),undefined);
  assert.equal(ramp.velocityEnvelopeEligibility(track,{...section,trackPhrases:{[track.id]:[]}},1),'manual');
  assert.equal(ramp.resolveVelocityEnvelope(track,{...section,trackPresence:{}}),undefined);
  assert.equal(ramp.resolveVelocityEnvelope(track,{...section,variations:{...section.variations,choices:[{...choice,enabled:false}]}}),undefined);
});

test('ramps sample generated onsets after track and section timing controls', () => {
  const { project, track, phrase, load } = endFillSetup();
  const ramp = load('core/music/arrangement-velocity-envelope.ts');
  const inspect = load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  const choice = { trackId: track.id, kind: 'accompaniment-velocity-ramp', amount: 1, enabled: true };
  const edited = { ...track, generatorSettings: { ...track.generatorSettings, offset: 36, feedbackCount: 1 } };
  const base = { ...project.arrangement[1], rolePartOverrides: { arpeggio: { chordSpan: 2, swingPercent: 59 } },
    trackPartOverrides: { [track.id]: { rhythm: 'custom', offset: -50, customPattern: Array.from({ length: 32 }, (_, i) => i % 2) } } };
  const section = { ...base, variations: { seed: '1', policy: { chance: 100, maxChanges: 4 }, choices: [choice] } };
  const p = { ...project, tracks: [edited], arrangement: [section] };
  const notes = phrase.layOutTrackPhrase(p, edited);
  const baseline = phrase.layOutTrackPhrase({ ...p, arrangement: [base] }, edited);
  assert.equal(inspect(edited, section, choice).status, 'active');
  assert.deepEqual(notes, ramp.applyVelocityEnvelope(baseline, ramp.velocityEnvelopeWindow(section), 1));
  assert.ok(notes.some((note, i) => note.velocity > baseline[i].velocity));
});

test('velocity ramps persist through history and expose the same velocities in parsed MIDI', () => {
  const { project, engine, service, phrase, midi, commands }=endFillSetup();
  const { Midi }=require('@tonejs/midi');
  for (const role of ['chords','arpeggio']) for (const amount of [-1,1]) for (const parameters of [undefined,{velocityDelta:35}]) {
    const track=project.tracks.find(t=>t.role===role),choice={trackId:track.id,kind:'accompaniment-velocity-ramp',amount,enabled:true,...(parameters?{parameters}:{})};
    const variations={seed:'9223372036854775807',policy:{chance:100,maxChanges:4},choices:[choice]};
    assert.equal(engine.validSectionVariations(variations,project.tracks),true);
    for (const invalid of [{...choice,amount:0},{...choice,trackId:project.tracks.find(t=>t.role==='melody').id},{...choice,gain:[1,1.15]}])
      assert.equal(engine.validSectionVariations({...variations,choices:[invalid]},project.tracks),false);
    assert.equal(service.importProjectJson(JSON.stringify(project)),true);
    const before=service.exportProjectJson();
    assert.equal(service.applyArrangementVariationDraft(service.project(),{[project.arrangement[1].id]:variations}),'changed');
    const saved=service.exportProjectJson(),notes=phrase.layOutTrackPhrase(service.project(),track),bytes=midi.generateCompositionMidi(service.project());
    const decodedMidi = new Midi(bytes);
    const parsed=decodedMidi.tracks.find(t=>t.name===track.name);
    const expected=notes.map(n=>[n.midi,Math.round(n.startBeat*decodedMidi.header.ppq),Math.round(n.durationBeats*decodedMidi.header.ppq),n.velocity]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
    assert.deepEqual(parsed.notes.map(n=>[n.midi,n.ticks,n.durationTicks,Math.round(n.velocity*127)]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]),expected);
    service.undo();assert.equal(service.exportProjectJson(),before);
    service.redo();assert.equal(service.exportProjectJson(),saved);
    assert.equal(service.importProjectJson(saved),true);
    assert.deepEqual(midi.generateCompositionMidi(service.project()),bytes);
    assert.deepEqual(commands.duplicateSection(service.project(),1).arrangement[2].variations,variations);
    service.removeTrack(track.id);assert.ok(service.project().arrangement.every(s=>!s.variations?.choices.some(c=>c.trackId===track.id)));
  }
});

test('shared variation catalogue agrees on role support, direction, labels and timed consumers', () => {
  const { project, load, engine } = setup();
  const { VARIATION_DEFINITIONS: definitions, VARIATION_KINDS_BY_ROLE: roles, supportsVariation } = load('core/music/arrangement-variation-catalogue.ts');
  const { VARIATION_LABELS: labels } = load('core/music/arrangement-variation-inspection.ts');
  const context = load('core/music/arrangement-variation-context.ts');
  for (const [role, kinds] of Object.entries(roles)) {
    assert.equal(new Set(kinds).size, kinds.length);
    for (const [kind, definition] of Object.entries(definitions)) {
      assert.equal(kinds.includes(kind), definition.roles.includes(role));
      assert.equal(supportsVariation(role, kind), kinds.includes(kind));
      for (const amount of [-1, 1]) assert.equal(supportsVariation(role, kind, amount), kinds.includes(kind) && definition.directions.includes(amount));
    }
  }
  for (const [kind, definition] of Object.entries(definitions)) {
    assert.equal(labels[kind], definition.label);
    assert.equal(context.isActivityVariation(kind), definition.activity);
    assert.equal(context.isRegisterVariation(kind), definition.register);
    if (definition.consumer === 'timed') {
      const track = project.tracks.find(t => definition.roles.includes(t.role));
      assert.deepEqual(engine.variationPatch(track, { trackId: track.id, kind, amount: definition.directions[0], enabled: true }), {});
    }
  }
  for (const unknown of ['missing', '__proto__', null, 3]) assert.equal(supportsVariation('melody', unknown), false);
  assert.equal(supportsVariation('melody', 'melody-speed', 0), false);
});

test('Melody speed generation captures strength independently of later policy edits', () => {
  const { project, engine }=setup();
  const melody=project.tracks.find(t=>t.role==='melody');
  const sections=[{...project.arrangement[1],trackPresence:{[melody.id]:true}}];
  const plan=delta=>engine.planSectionVariations([melody],sections,0,1n,{chance:100,maxChanges:2},{generation:delta===undefined?undefined:{melodySpeedDelta:delta}});
  const initial=plan(undefined).choices.find(c=>c.kind==='melody-speed');
  assert.equal(initial.parameters.speedDelta,15);
  const saved=plan(30),choice=saved.choices.find(c=>c.kind==='melody-speed');
  assert.equal(choice.parameters.speedDelta,30);
  assert.equal(engine.variationPatch(melody,choice).speed,80);
  saved.policy.melodySpeedDelta=60;
  assert.equal(engine.variationPatch(melody,choice).speed,80);
  assert.equal(engine.variationPatch(melody,plan(60).choices.find(c=>c.kind==='melody-speed')).speed,100);
  assert.equal(engine.variationPatch(melody,{...choice,amount:-1}).speed,20);
  assert.equal(engine.variationPatch(melody,{...choice,parameters:undefined}).speed,65);
  assert.equal(engine.variationPatch({...melody,generatorSettings:{...melody.generatorSettings,rhythm:'durations',customDurations:[[1]]}},choice).speed,undefined);
});

test('saved speed strengths validate strictly, preserve overrides and reproduce phrase/dependency/MIDI output', () => {
  const { project, service, engine, settings, phrase, midi, commands }=setup();
  const melody=project.tracks.find(t=>t.role==='melody');
  const choice={trackId:melody.id,kind:'melody-speed',amount:1,enabled:true,parameters:{speedDelta:30}};
  const variations={seed:'9223372036854775807',policy:{chance:100,maxChanges:2,melodySpeedDelta:30},choices:[choice]};
  assert.equal(engine.validSectionVariations(variations,project.tracks),true);
  for (const bad of [null,[],{}, {speedDelta:0},{speedDelta:201},{speedDelta:1.5},{speedDelta:'30'},{speedDelta:30,extra:1}])
    assert.equal(engine.validSectionVariations({...variations,choices:[{...choice,parameters:bad}]},project.tracks),false);
  assert.equal(engine.validSectionVariations({...variations,choices:[{...choice,kind:'melody-direction'}]},project.tracks),false);
  for (const bad of [0,201,1.5,'30',null]) assert.equal(engine.validVariationPolicy({chance:100,maxChanges:2,melodySpeedDelta:bad}),false);
  const section={...project.arrangement[1],variations};
  assert.equal(settings.resolvePartTrack(melody,{...section,rolePartOverrides:{melody:{speed:10}}}).generatorSettings.speed,10);
  assert.equal(settings.resolvePartTrack(melody,{...section,trackPresence:{}}).generatorSettings.speed,undefined);
  const p={...project,arrangement:[section]},explicit={...project,arrangement:[{...section,variations:undefined,trackPartOverrides:{[melody.id]:{speed:80}}}]};
  assert.deepEqual(phrase.layOutTrackPhrase(p,melody),phrase.layOutTrackPhrase(explicit,melody));
  assert.deepEqual(phrase.sectionMelodyContext(p,section),phrase.sectionMelodyContext(explicit,explicit.arrangement[0]));
  assert.deepEqual(midi.generateCompositionMidi(p),midi.generateCompositionMidi(explicit));
  assert.equal(service.importProjectJson(JSON.stringify(project)),true);
  const before=service.exportProjectJson();
  assert.equal(service.applyArrangementVariationDraft(service.project(),{[section.id]:variations},{policy:variations.policy}),'changed');
  const saved=service.exportProjectJson(),bytes=midi.generateCompositionMidi(service.project());
  variations.choices[0].parameters.speedDelta=90;
  assert.equal(service.project().arrangement[1].variations.choices[0].parameters.speedDelta,30);
  service.undo();assert.equal(service.exportProjectJson(),before);
  service.redo();assert.equal(service.exportProjectJson(),saved);
  assert.equal(service.importProjectJson(saved),true);
  assert.deepEqual(midi.generateCompositionMidi(service.project()),bytes);
  const duplicate=commands.duplicateSection(service.project(),1);
  duplicate.arrangement[2].variations.choices[0].parameters.speedDelta=40;
  assert.equal(service.project().arrangement[1].variations.choices[0].parameters.speedDelta,30);
});

test('authored choices retain seed, strength and slots through rerolls and fixed-section Compose', () => {
  const {project,track,section,choice,service,phrase,midi,commands,engine,load}=endFillSetup();
  const authored={...choice,origin:'authored',seed:section.variations.seed};
  project.arrangement[1]={...section,variations:{...section.variations,choices:[authored]}};
  const baseline=phrase.layOutTrackPhrase(project,track),bytes=midi.generateCompositionMidi(project);
  for(const seed of [1n,2n,9223372036854775807n]) {
    const next=commands.randomizeArrangementVariations(project,seed,undefined,{chance:100,maxChanges:1});
    assert.deepEqual(next.arrangement[1].variations.choices,[authored]);
    assert.deepEqual(phrase.layOutTrackPhrase({...next,arrangement:project.arrangement.map((s,i)=>i===1?next.arrangement[1]:s)},track),baseline);
    assert.deepEqual(midi.generateCompositionMidi({...next,arrangement:project.arrangement.map((s,i)=>i===1?next.arrangement[1]:s)}),bytes);
  }
  const drafts=load('core/project/arrangement-variation-draft.ts');
  const initial=drafts.initialVariationDraft(project,{});
  const draft=drafts.rerollVariationDraft(project,{trackId:track.id},initial,10n,{chance:100,maxChanges:0});
  assert.deepEqual(draft[section.id].choices,[authored],'authored ownership can exceed automatic budget');
  assert.equal(engine.validSectionVariations(draft[section.id],project.tracks),true);
  assert.equal(drafts.resetVariationDraft(project,{trackId:track.id},draft)[section.id].choices.length,0);
  assert.equal(service.importProjectJson(JSON.stringify(project)),true);
  service.updateSettings({arrangementManual:true,randomizeArrangementOnCompose:true});
  service.updateProjectBehavior({ generateArrangementVariations: true });
  service.generateComposition();
  assert.deepEqual(service.project().arrangement[1].variations.choices.find(c=>c.trackId===track.id),authored);
  const saved=service.exportProjectJson();
  service.randomizeArrangementVariations(undefined,undefined,30n);
  assert.deepEqual(service.project().arrangement[1].variations.choices.find(c=>c.trackId===track.id),authored);
  service.undo();assert.equal(service.exportProjectJson(),saved);
  assert.equal(service.importProjectJson(saved),true);
  assert.deepEqual(commands.duplicateSection(service.project(),1).arrangement[2].variations,service.project().arrangement[1].variations);
  service.resetArrangementVariations(section.id);assert.equal(service.project().arrangement[1].variations,undefined);
});

test('authored metadata validates strictly and disabled authored drivers remain preserved', () => {
  const {project,section,choice,engine,commands,load}=endFillSetup();
  const authored={...choice,origin:'authored',seed:'-9223372036854775808',enabled:false};
  for(const bad of [{...authored,origin:'unknown'},{...authored,seed:undefined},{...authored,seed:'9223372036854775808'},
    {...authored,seed:1},{...authored,seed:'1.5'},{...authored,origin:null}])
    assert.equal(engine.validSectionVariations({...section.variations,choices:[bad]},project.tracks),false);
  project.arrangement[1]={...section,variations:{...section.variations,choices:[authored]}};
  const next=commands.randomizeArrangementVariations(project,4n,undefined,{chance:100,maxChanges:4});
  assert.deepEqual(next.arrangement[1].variations.choices.find(c=>c.trackId===choice.trackId),authored);
  assert.equal(next.arrangement[1].variations.choices.filter(c=>c.kind==='arp-end-fill').length,1);
  const fit=load('core/project/arrangement-variation-capacity.ts').fitVariationCapacity;
  const choices=Array.from({length:7},(_,i)=>({trackId:`t-${i}`,kind:'bass-weight',amount:1,enabled:true,...(i===6?{origin:'authored',seed:'1'}:{})}));
  const reduced=fit({...project,tracks:project.tracks.slice(0,1),arrangement:[{...section,variations:{...section.variations,choices}}]});
  assert.equal(reduced.arrangement[0].variations.choices.length,6);
  assert.equal(reduced.arrangement[0].variations.choices.at(-1).origin,'authored');
});

test('project variation reroll settings round trip and filter all generation entry points', () => {
  const {project,service,engine,commands,load}=setup();
  assert.equal(service.importProjectJson(JSON.stringify(project)),true);
  const variationRerolls = { ...service.behaviorSettings().variationRerolls, allowedKinds: [], melodySpeedDelta: 30 };
  service.updateProjectBehavior({ variationRerolls });
  const before = service.exportProjectJson();
  assert.equal(JSON.parse(before).behaviorSettings.variationRerolls.melodySpeedDelta, 30);
  assert.deepEqual(service.behaviorSettings().variationRerolls.allowedKinds, []);
  service.randomizeArrangementVariations(undefined,undefined,1n);
  assert.ok(service.project().arrangement.every(s=>s.variations.choices.length===0));
  service.undo();assert.equal(service.exportProjectJson(),before);
  assert.equal(service.behaviorSettings().variationRerolls.melodySpeedDelta,30);
  service.updateProjectBehavior({ generateArrangementVariations: true });
  service.randomizeArrangement();assert.ok(service.project().arrangement.every(s=>s.variations.choices.length===0));
  service.addSection();assert.equal(service.project().arrangement.at(-1).variations.choices.length,0);
  service.updateSettings({arrangementManual:true,randomizeArrangementOnCompose:true});
  service.generateComposition();assert.ok(service.project().arrangement.every(s=>s.variations.choices.length===0));
  const melody=project.tracks.find(t=>t.role==='melody');
  const choice={trackId:melody.id,kind:'melody-speed',amount:1,enabled:true,parameters:{speedDelta:40},origin:'authored',seed:'1'};
  const p={...project,arrangement:project.arrangement.map(s=>({...s,variations:{seed:'1',policy:{chance:100,maxChanges:2},choices:[choice]}}))};
  const retained=commands.randomizeArrangementVariations(p,2n,undefined,undefined,service.behaviorSettings().variationRerolls);
  assert.ok(retained.arrangement.every(s=>s.variations.choices[0].parameters.speedDelta===40));
  assert.equal(engine.variationPatch(melody,choice).speed,90,'eligibility preferences never affect resolution');
  const decoder=load('core/music/variation-reroll-settings.ts').decodeVariationRerolls;
  for(const bad of [null,[],{allowedKinds:['missing'],melodySpeedDelta:30},{allowedKinds:[{}],melodySpeedDelta:30},{allowedKinds:['melody-speed','melody-speed'],melodySpeedDelta:30},{allowedKinds:[],melodySpeedDelta:0}])assert.equal(decoder(bad),null);
  assert.equal(service.importProjectJson(before), true);
  assert.equal(service.behaviorSettings().variationRerolls.melodySpeedDelta, 30);
});

test('manual addition catalogue ignores random exclusions but enforces scope, occupancy and compatibility', () => {
  const {project,load}=setup();
  const additions=load('core/project/arrangement-variation-additions.ts').variationAdditions;
  const melody=project.tracks.find(t=>t.role==='melody');
  const section=project.arrangement[1];
  const options=additions(project,section,[melody],{allowedKinds:[],melodySpeedDelta:30});
  const speed=options.find(o=>o.choice.kind==='melody-speed');
  assert.ok(speed);assert.equal(speed.choice.parameters.speedDelta,30);
  assert.equal(new Set(options.map(o=>o.value)).size,options.length);
  assert.ok(options.every(o=>o.choice.trackId===melody.id));
  assert.deepEqual(additions(project,{...section,trackPresence:{}},[melody]),[]);
  assert.deepEqual(additions(project,{...section,trackPhrases:{[melody.id]:[]}},[melody]),[]);
  assert.deepEqual(additions(project,{...section,variations:{seed:'1',policy:{chance:100,maxChanges:2},choices:[{...speed.choice,enabled:false}]}},[melody]),[]);
  const occupied=Array.from({length:6},(_,i)=>({...speed.choice,trackId:`occupied-${i}`}));
  assert.deepEqual(additions(project,{...section,variations:{seed:'1',policy:{chance:100,maxChanges:2},choices:occupied}},[melody]),[]);
  const dialogFixture=fixture({dialogData:{sectionId:section.id,trackId:melody.id},contextualMelody:false});
  assert.equal(dialogFixture.service.importProjectJson(JSON.stringify(project)),true);
  const Dialog=dialogFixture.load('features/arrangement/arrangement-variations-dialog.component.ts').ArrangementVariationsDialogComponent;
  const current = dialogFixture.service.behaviorSettings().variationRerolls;
  dialogFixture.service.updateProjectBehavior({ variationRerolls: { ...current, melodySpeedDelta: 30, allowedKinds: current.allowedKinds.filter(kind => kind !== 'melody-speed') } });
  const dialog = new Dialog();
  const before=dialogFixture.service.exportProjectJson();
  const candidate=dialog.rows()[0].additions.find(o=>o.choice.kind==='melody-speed');
  dialog.policy.set({chance:101,maxChanges:2});dialog.add(section.id,candidate.value);
  assert.equal(dialog.draft()[section.id],undefined,'invalid policy cannot poison a new manual section draft');
  dialog.policy.set({chance:100,maxChanges:2});
  dialog.add(section.id,candidate.value);
  const added=dialog.draft()[section.id].choices[0];
  assert.equal(added.origin,'authored');assert.equal(added.parameters.speedDelta,30);
  assert.equal(dialog.rows()[0].additions.length,0);
  assert.equal(dialogFixture.service.exportProjectJson(),before);
  assert.equal(dialogFixture.service.applyArrangementVariationDraft(dialog.initialProject,dialog.draft()),'changed');
  dialogFixture.service.undo();assert.equal(dialogFixture.service.exportProjectJson(),before);
});


test('Arp subdivision stages bounded rates while preserving original attacks, metadata and outside material', () => {
  const { load } = setup(), ramp=load('core/music/arrangement-subdivision-ramp.ts');
  const window={startBeat:8,endBeat:16}, slots=[{startBeat:8,endBeat:12},{startBeat:12,endBeat:16}];
  for (const hits of [4,8]) {
    const notes=Array.from({length:16*hits/4+1},(_,i)=>({id:'stage-'+i,midi:60+i%3,startBeat:i*4/hits,durationBeats:4/hits,velocity:80,sectionId:'own',phraseSource:'generated'}));
    const copy=structuredClone(notes), applied=ramp.applyArpSubdivision(notes,window,slots,hits,'arp');
    assert.deepEqual(notes,copy);
    assert.deepEqual(applied.filter(n=>n.startBeat<8||n.startBeat>=16),notes.filter(n=>n.startBeat<8||n.startBeat>=16));
    for (const original of notes) {
      const actual=applied.find(n=>n.id===original.id);
      assert.deepEqual({...actual,durationBeats:original.durationBeats},original);
    }
    assert.equal(applied.filter(n=>n.startBeat>=8&&n.startBeat<12).length,8);
    assert.equal(applied.filter(n=>n.startBeat>=12&&n.startBeat<16).length,16);
    const extra=applied.filter(n=>n.id.includes('-subdivision-'));
    assert.ok(extra.every(n=>n.velocity===64&&n.sectionId==='own'&&n.phraseSource==='generated'&&n.startBeat+n.durationBeats<=16));
    assert.equal(new Set(applied.map(n=>n.id)).size,applied.length);
    assert.deepEqual(applied,ramp.applyArpSubdivision(notes,window,slots,hits,'arp'));
  }
  const source={id:'source',midi:60,startBeat:12,durationBeats:1,velocity:80};
  const ringing={...source,id:'ringing',startBeat:7,durationBeats:9};
  assert.deepEqual(ramp.applyArpSubdivision([ringing,source],window,slots,4,'arp'),[ringing,source]);
  assert.deepEqual(ramp.applyArpSubdivision([],window,slots,4,'arp'),[]);
  const simultaneous={...source,id:'double'};
  assert.deepEqual(ramp.applyArpSubdivision([source,simultaneous],window,slots,4,'arp'),[source,simultaneous]);
});

test('Arp subdivision eligibility protects manual ownership, explicit settings, dense and dependent grids', () => {
  const {track,section,load}=endFillSetup(), ramp=load('core/music/arrangement-subdivision-ramp.ts');
  assert.equal(ramp.arpSubdivisionEligibility(track,section),undefined);
  assert.deepEqual(ramp.arpSubdivisionWindow(section),{startBeat:8,endBeat:16});
  assert.deepEqual(ramp.arpSubdivisionWindow({...section,measures:4,customDurations:[3,2],context:{beatDurationMultiplier:2}}),{startBeat:12,endBeat:20});
  for (const patch of [{hitsPerPattern:16},{rhythm:'melody'},{rhythm:'euclid'},{patternRepeat:2},{patternShift:1},{swingPercent:60},{pauseChance:10},{arpContour:[0,1]},{useCustomVelocities:true}])
    assert.equal(ramp.arpSubdivisionEligibility({...track,generatorSettings:{...track.generatorSettings,...patch}},section),'incompatible');
  for (const key of ['hitsPerPattern','rate','swingPercent','arpContour'])
    assert.equal(ramp.arpSubdivisionEligibility(track,{...section,trackPartOverrides:{[track.id]:{[key]:track.generatorSettings[key]??8}}}),'overridden');
  assert.equal(ramp.arpSubdivisionEligibility(track,{...section,trackPhrases:{[track.id]:[]}}),'manual');
  assert.equal(ramp.arpSubdivisionEligibility({...track,phraseEdits:[{startBeat:10,endBeat:11,notes:[]}]},section),'manual');
  assert.equal(ramp.arpSubdivisionEligibility({...track,phraseEdits:[{startBeat:0,endBeat:2,notes:[]}]},section),undefined);
  assert.equal(ramp.arpSubdivisionEligibility(track,{...section,measures:1}),'incompatible');
  assert.equal(ramp.arpSubdivisionEligibility(track,{...section,customDurations:[1,4]}),'incompatible');
});

test('Arp subdivision planning reserves one activity event and keeps lower-budget streams stable', () => {
  const {project,track,engine,load}=endFillSetup(), kind='arp-subdivision-ramp';
  const context=load('core/music/arrangement-variation-context.ts');
  for (let seed=0n;seed<30n;seed++) {
    const plan=engine.planSectionVariations(project.tracks,project.arrangement,1,seed,{chance:100,maxChanges:5});
    assert.equal(plan.choices.filter(c=>c.kind===kind).length,1);
    assert.equal(plan.choices.filter(c=>context.isActivityVariation(c.kind)).length,1);
    assert.ok(plan.choices.length<=5);
    assert.deepEqual(plan,engine.planSectionVariations([...project.tracks].reverse(),project.arrangement,1,seed,{chance:100,maxChanges:5}));
    const low=engine.planSectionVariations(project.tracks,project.arrangement,1,seed,{chance:100,maxChanges:4});
    assert.ok(!low.choices.some(c=>c.kind===kind));
    const retained=[{trackId:track.id,kind,amount:1,enabled:false}];
    const scoped=engine.planSectionVariations(project.tracks.filter(t=>t.id!==track.id),project.arrangement,1,seed,{chance:100,maxChanges:4},{allTracks:project.tracks,retainedChoices:retained});
    assert.ok(!scoped.choices.some(c=>[kind,'arp-end-fill','pre-drop-cut'].includes(c.kind)));
  }
});

test('Arp subdivision shares section-owned output with parsed MIDI and survives Apply, history and import', () => {
  const {project,track,service,phrase,midi,load}=endFillSetup(), {Midi}=require('@tonejs/midi');
  const choice={trackId:track.id,kind:'arp-subdivision-ramp',amount:1,enabled:true};
  const variations={seed:'9223372036854775807',policy:{chance:100,maxChanges:5},choices:[choice]};
  assert.equal(service.importProjectJson(JSON.stringify(project)),true);
  const before=service.exportProjectJson();
  const baseline=phrase.layOutTrackPhrase(service.project(),track,true,true);
  assert.equal(service.applyArrangementVariationDraft(service.project(),{[project.arrangement[1].id]:variations}),'changed');
  const saved=service.exportProjectJson(), notes=phrase.layOutTrackPhrase(service.project(),track,true,true);
  const added=notes.filter(n=>n.id.includes('-subdivision-'));
  assert.ok(added.length>0);assert.ok(added.every(n=>n.sectionId===project.arrangement[1].id));
  assert.deepEqual(notes.filter(n=>n.sectionId!==project.arrangement[1].id),baseline.filter(n=>n.sectionId!==project.arrangement[1].id));
  const bytes=midi.generateCompositionMidi(service.project());
  const decodedMidi = new Midi(bytes);
  const parsed=decodedMidi.tracks.find(t=>t.name===track.name);
  const sort=(a,b)=>a[1]-b[1]||a[0]-b[0];
  assert.deepEqual(parsed.notes.map(n=>[n.midi,n.ticks,n.durationTicks,Math.round(n.velocity*127)]).sort(sort),
    notes.map(n=>[n.midi,Math.round(n.startBeat*decodedMidi.header.ppq),Math.round(n.durationBeats*decodedMidi.header.ppq),n.velocity]).sort(sort));
  service.undo();assert.equal(service.exportProjectJson(),before);service.redo();assert.equal(service.exportProjectJson(),saved);
  assert.equal(service.importProjectJson(saved),true);assert.deepEqual(midi.generateCompositionMidi(service.project()),bytes);
  const inspect=load('core/music/arrangement-variation-inspection.ts').inspectArrangementVariation;
  assert.equal(inspect(track,{...project.arrangement[1],variations},choice).status,'active');
});


test('choice replacement and speed editing retain authored ownership, exact seeds and detached history', () => {
  const f=fixture({contextualMelody:false,dialogData:{}}), Dialog=f.load('features/arrangement/arrangement-variations-dialog.component.ts').ArrangementVariationsDialogComponent;
  const initial=f.service.project();
  f.service.state.set({...initial,arrangement:initial.arrangement.map(section=>({...section,trackPresence:Object.fromEntries(initial.tracks.map(t=>[t.id,true]))}))});
  const d=new Dialog(), before=f.service.exportProjectJson();d.dialog={close(){}};
  const row=d.rows().find(r=>r.additions.some(o=>o.choice.kind==='melody-speed'));
  const option=row.additions.find(o=>o.choice.kind==='melody-speed');
  d.add(row.section.id,option.value);
  let item=d.rows().find(r=>r.section.id===row.section.id).choices.find(i=>i.track.id===option.choice.trackId);
  const originalSeed=item.inspection.choice.seed;
  d.setStrength(row.section.id,item.track.id,{target:{value:'45'}});
  assert.equal(d.draft()[row.section.id].choices.find(c=>c.trackId===item.track.id).parameters.speedDelta,45);
  for (const value of ['0','201','1.5','']) {
    const target={value};d.setStrength(row.section.id,item.track.id,{target});assert.equal(target.value,'45');
  }
  const replacement=item.replacements.find(o=>o.choice.kind==='melody-direction');assert.ok(replacement);
  d.replace(row.section.id,item.track.id,replacement.value);
  const changed=d.draft()[row.section.id].choices.find(c=>c.trackId===item.track.id);
  assert.equal(changed.kind,'melody-direction');assert.equal(changed.parameters,undefined);
  assert.equal(changed.origin,'authored');assert.equal(changed.seed,originalSeed);
  assert.equal(f.service.exportProjectJson(),before);
  const snapshot=structuredClone(d.draft());d.replace(row.section.id,item.track.id,'invalid');assert.deepEqual(d.draft(),snapshot);
  d.apply();const saved=f.service.exportProjectJson();assert.notEqual(saved,before);
  f.service.undo();assert.equal(f.service.exportProjectJson(),before);f.service.redo();assert.equal(f.service.exportProjectJson(),saved);
  d.replace(row.section.id,item.track.id,option.value);assert.deepEqual(d.draft(),snapshot,'stale edits rejected');
});


test('subdivision output preserves baseline draws across custom timing, harmony and maximum humanization', () => {
  const {project,track,phrase,load,engine}=endFillSetup();
  const ramp=load('core/music/arrangement-subdivision-ramp.ts');
  for (const hits of [4,8]) for (const customDurations of [undefined,[3,5,2]]) for (const multiplier of [1,2])
    for (const humanization of [undefined,{timingBeats:.25,durationBeats:.25}]) {
    const t={...track,generatorSettings:{...track.generatorSettings,hitsPerPattern:hits}};
    const section={...project.arrangement[1],measures:6,customDurations,context:{beatDurationMultiplier:multiplier}};
    const arrangement=project.arrangement.map(s=>s.id===section.id?section:s);
    const p={...project,transposeSemitones:6,scale:'dorian',humanization,tracks:project.tracks.map(track=>track.id===t.id?t:track),arrangement};
    const baseline=phrase.layOutTrackPhrase(p,t,true,true);
    const choice={trackId:t.id,kind:'arp-subdivision-ramp',amount:1,enabled:true};
    const variations={seed:'-9223372036854775808',policy:{chance:100,maxChanges:5},choices:[choice]};
    assert.equal(engine.validSectionVariations(variations,p.tracks),true);
    const applied=phrase.layOutTrackPhrase({...p,arrangement:arrangement.map(s=>s.id===section.id?{...s,variations}:s)},t,true,true);
    assert.ok(applied.length>baseline.length);
    const window=ramp.arpSubdivisionWindow(section), start=16;
    const originals=new Map(applied.filter(n=>!n.id.includes('-subdivision-')).map(n=>[n.sectionId+'/'+n.id+'/'+n.startBeat,n]));
    for(const note of baseline) {
      const actual=originals.get(note.sectionId+'/'+note.id+'/'+note.startBeat);assert.ok(actual);
      if(note.sectionId!==section.id||note.startBeat<start+window.startBeat||note.startBeat>=start+window.endBeat)assert.deepEqual(actual,note);
      else assert.deepEqual({...actual,durationBeats:note.durationBeats},note);
    }
    const extra=applied.filter(n=>n.id.includes('-subdivision-'));
    assert.ok(extra.length<=64&&extra.every(n=>n.startBeat>=start+window.startBeat&&n.startBeat+n.durationBeats<=start+window.endBeat));
    for (const invalid of [{...choice,amount:-1},{...choice,parameters:{speedDelta:15}},{...choice,trackId:project.tracks.find(t=>t.role==='melody').id}])
      assert.equal(engine.validSectionVariations({...variations,choices:[invalid]},p.tracks),false);
  }
  const note={id:'own',midi:60,startBeat:12,durationBeats:1,velocity:80}, neighbor={...note,id:'neighbor',startBeat:11,durationBeats:5};
  assert.deepEqual(ramp.applyArpSubdivision([note],{startBeat:8,endBeat:16},[{startBeat:12,endBeat:16}],4,'arp',[neighbor]),[note]);
});
