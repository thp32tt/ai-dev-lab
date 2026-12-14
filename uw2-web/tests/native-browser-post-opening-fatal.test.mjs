import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Test the non-module watchdog independently of a working original game set.
const bootstrap=fs.readFileSync(new URL('../web/boot-visibility.js',import.meta.url),'utf8');
const app=fs.readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const elements=new Map();
const handlers=new Map();
for(const name of ['screen','boot-recovery','boot-diagnostic','boot-retry','boot-skip',
                   'controller-mode','runtime-status']){
 elements.set(name,{textContent:'',style:{display:'none'},
   addEventListener(){},getContext(){return {
    fillRect(){},strokeRect(){},fillText(){}
   }},width:640,height:400});
}
const window={addEventListener:(type,fn)=>handlers.set(type,fn)};
const document={getElementById:id=>elements.get(id)};
vm.runInNewContext(bootstrap,{window,document,
 setInterval(){return 1},clearInterval(){},setTimeout(){},
 location:{reload(){}}});
const errorView=()=>elements.get('boot-recovery').style.display;
assert.equal(errorView(),'none');
handlers.get('uw2-game-state')({detail:{mode:'opening'}});
assert.equal(window.__uw2BootDiagnostic().ready,true);
assert.equal(elements.get('boot-skip').style.display,'block');
handlers.get('uw2-game-state')({detail:{mode:'opening-title'}});
assert.equal(elements.get('boot-skip').style.display,'none');
// A generic optional audio error after initial rendering is not a fatal
// original-asset boot error and must not cover the source canvas.
handlers.get('error')({message:'optional audio failed'});
assert.equal(errorView(),'none');
handlers.get('uw2-boot-failure')({detail:{
 phase:'MAIN 원본 리소스',message:'MENU.DAT HTTP 404'}});
assert.equal(errorView(),'flex');
assert.match(elements.get('boot-diagnostic').textContent,/MAIN 원본 리소스: MENU.DAT HTTP 404/);
assert.equal(window.__uw2BootDiagnostic().failed,true);

// Source wiring must report all three original boot failure boundaries and
// publish the opening-title state, not silently leave the controller in OPEN.
assert.match(app,/function reportOriginalBootFailure\(phase, error\)/);
assert.match(app,/reportOriginalBootFailure\("OPEN 원본 그래픽", err\)/);
assert.match(app,/reportOriginalBootFailure\("MAIN 원본 리소스", new Error\(gameResourceFailure\)\)/);
assert.match(app,/reportOriginalBootFailure\("OPEN 재생", err\)/);
const title=app.slice(app.indexOf('function drawOpeningTitleHold('),
 app.indexOf('function completeOpening('));
assert.match(title,/viewMode = "opening-title";/);
assert.match(title,/publishControllerState\(\);/);
console.log('UW2 source boot: intro-to-title state + immediate fatal resource diagnostics PASS');

// Exercise the app's actual boot wiring with independently controlled fetches.
// No timing threshold: first flush a full event-loop turn while audio is pending.
const { Uw2BootGate } = await import('../web/boot-sequence.js');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const appBoot = app.slice(app.indexOf('const openingBoot ='));
async function startBoot() {
  const gate = new Uw2BootGate();
  const tables = Promise.withResolvers();
  const audio = Promise.withResolvers();
  const events = [];
  const resource = async () => {};
  const runtime = {
    bootGate: gate, viewMode: 'loading', musicPlayer: null, gameResourceFailure: null,
    loadOpeningGraphics: resource, loadManifest: resource, loadTables: () => tables.promise,
    loadSaves: resource, loadPortraits: resource, loadPortMaps: resource,
    loadTownSupport: resource, loadWorldSupport: resource, loadCharacterSupport: resource,
    loadFontSupport: resource, loadMusicSupport: () => {
      events.push('music-request');
      return audio.promise;
    },
    startOpeningPlayback() { gate.startOpening(); runtime.viewMode = 'opening'; },
    enterSystemMenu() { events.push('menu'); runtime.viewMode = 'system-menu'; },
    reportOriginalBootFailure(phase) { events.push(phase); },
    publishControllerState(detail) { if (detail?.musicLoadError) events.push('music-error'); },
    $: () => ({})
  };
  vm.runInNewContext(appBoot, runtime);
  await nextTurn();
  assert.equal(gate.opening, 'playing');
  assert.deepEqual(events, ['music-request']);
  return { gate, tables, audio, events };
}
{
  const { gate, tables, audio, events } = await startBoot();
  assert.equal(gate.finishOpening(), false, 'MENU.DAT must still be required');
  tables.resolve();
  await nextTurn();
  assert.equal(gate.canShowSystemMenu(), true, 'a slow optional music request must not hold MAIN');
  assert.deepEqual(events, ['music-request', 'menu']);
  audio.reject(new Error('no audio'));
  await nextTurn();
  assert.deepEqual(events, ['music-request', 'menu', 'music-error']);
  assert.equal(gate.canShowSystemMenu(), true);
}
{
  const { gate, tables, audio, events } = await startBoot();
  tables.reject(new Error('MENU.DAT failed'));
  await nextTurn();
  assert.equal(gate.gameResourcesFailed, true, 'audio must not mask a fatal game-data error');
  audio.resolve();
  await nextTurn();
  assert.equal(gate.finishOpening(), false);
  assert.deepEqual(events, ['music-request', 'MAIN 원본 리소스']);
}

// After a real skip or finish, OPEN owns neither sound nor the restore button.
const waiting = {
  openingTitle: {}, openingData: {}, viewMode: 'opening', canvas: {}, ctx: { fillRect() {} },
  KOREAN_OPENING_SCENE_PLAN: [], drawOpeningFit() {}, $: () => ({}),
  musicPlayer: { playing: true, pause() { this.playing = false; } },
  publishControllerState() {}
};
vm.runInNewContext(title + '\ndrawOpeningTitleHold("skip");', waiting);
assert.equal(waiting.musicPlayer.playing, false, 'finished intro audio must stop before MAIN is ready');

const controllerSource = fs.readFileSync(new URL('../web/web-controller.js', import.meta.url), 'utf8');
const restore = { disabled: false };
const controls = {
  dataset: {}, addEventListener() {}, querySelectorAll: () => [],
  querySelector: selector => selector.includes('checkpoint-load') ? restore : null
};
const controlHandlers = new Map();
vm.runInNewContext(controllerSource.slice(controllerSource.indexOf('const controller =')), {
  document: { getElementById: id => id === 'web-controller' ? controls : null },
  window: { addEventListener: (type, fn) => controlHandlers.set(type, fn) },
  nativeContextCommandsFor: () => null, queueMicrotask() {}
});
for (const mode of ['loading', 'opening', 'opening-title', 'system-menu']) {
  controlHandlers.get('uw2-game-state')({ detail: { mode } });
  assert.equal(restore.disabled, mode !== 'system-menu', 'restore gate: ' + mode);
}

// A bad optional media URL must not be mistaken for a required-file error
// by the intro watchdog, which watches the runtime-status text.
const activation = app.slice(app.indexOf('$("opening-audio-enable").addEventListener'),
  app.indexOf('function startSelectedGame('));
let onEnable;
const status = { textContent: '오프닝' };
const rejectedPlayer = {
  rendered: true, desiredPlaying: true,
  play: async () => { throw new Error('missing track'); },
  pause() { this.desiredPlaying = false; }
};
let warning;
vm.runInNewContext(activation, {
  viewMode: 'opening', musicPlayer: rejectedPlayer, musicAutostartPending: true,
  $: id => id === 'opening-audio-enable' ? { addEventListener(_, fn) { onEnable = fn; } } : status,
  publishControllerState(detail) { warning = detail?.musicLoadError; }
});
onEnable();
await nextTurn();
assert.equal(status.textContent, '오프닝');
assert.equal(rejectedPlayer.desiredPlaying, false);
assert.equal(warning, 'missing track');

console.log('UW2 independent optional audio, fatal MAIN, title sound/restore gate PASS');
