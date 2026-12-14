import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sha256Hex} from '../web/native-sha256.js';
import {parsePortDoors} from '../web/town.js';

const app=fs.readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const choose=app.slice(app.indexOf('function handleNativeNewGameKey('),
 app.indexOf('function openNativeGameSystemMenu('));
assert.ok(choose.includes('drawNewGameProfile('),
 'Enter on a new-game portrait must show the selected protagonist, NOT load a save');
assert.ok(choose.indexOf('if(key==="l")')>=0&&
 choose.indexOf('if(key==="l")')<choose.indexOf('nativeNewGameSourceDemo('),
 'loading an existing slot requires an explicit separate action');
const {parseNativeNewGameProfiles,readVerifiedNewGameProfiles,stageNativeNewGamePort}
 =await import('../web/native-new-game-source.js');

// Synthetic layout only: no game bytes/strings, no KOUKAI file or slot header.
const block=new Uint8Array(32573);
const w=new DataView(block.buffer);
const put=(at,s)=>block.set(new TextEncoder().encode(s),at);
const at=address=>address-0xc30;
const heroes=[3,2,5,0,1,4];
const ports=[12,23,37,44,57,63];
block.set([22,2,8,31,255,255],6);
w.setUint32(at(0x123a),1234,true);
w.setInt16(at(0x123e),-21,true);
block[at(0x1240)]=77;
block[at(0xc3c)]=17;
block.fill(255,at(0x2d57),at(0x2d57)+30);
block[at(0x1106)+10]=ports[0];
block[at(0x1242+50)+43]=41;
block[at(0x2db2)+heroes[1]*133+43+8]=0x10;
block[at(0xcee)]=4;
const doorsBuffer=new Uint8Array(2424);
const maps=Array(101);
for(let id=0;id<6;id++){
 const person=at(0x1242+50*id),fleet=at(0x2db2+133*heroes[id]);
 const port=at(0x5f54+20*ports[id]);
 put(person,'Hero'+id);put(person+13,'Family'+id);
 block[person+26]=id;block[person+42]=20+id;block[person+44]=heroes[id];
 block.set([10+id,20,30,40,50,60,70],person+28);
 w.setUint16(fleet,90+id,true);w.setUint16(fleet+2,125+id,true);
 block[fleet+38]=ports[id];
 for(let k=0;k<10;k++)block[fleet+43+k*9+7]=255;
 w.setUint16(port,92+id,true);w.setUint16(port+2,125+id,true);
 put(port+4,'Port'+id);
 block[port+19]=id;
 const x=id===0?2:id===5?92:30+id,y=id===0?1:id===5?94:40+id;
 doorsBuffer.set([22,23,34,35,40,41,x,y,50,51],ports[id]*24);
 maps[ports[id]]=new Uint8Array(96*96);
}
const portDoors=parsePortDoors(doorsBuffer.buffer);
const portAssets={maps,chipNo:new Uint8Array(100),walkBounds:[[0,1,2,3]]};
const before=await sha256Hex(block);
await assert.rejects(readVerifiedNewGameProfiles(block),/SHA-256/);
const profiles=parseNativeNewGameProfiles(block);
const {openingDockCounts}=await import('../web/native-new-game-source.js');
assert.equal(typeof openingDockCounts,'function','read storage slots separately from fleet and save state');
const counts=(profiles,id=0)=>openingDockCounts(profiles[id].scenarioSeed.harbor);
assert.deepEqual(counts(profiles),{stored:0,free:30,capacity:5});
assert.ok(Object.isFrozen(counts(profiles)));
assert.equal(counts(profiles,2),undefined);
assert.equal(openingDockCounts({...profiles[0].scenarioSeed.harbor}),undefined);
const occupied=block.slice();
for(let i=10;i<40;i++){
 occupied[at(0x5666)+9*i+8]=i===39?0x10:0x20;
 occupied[at(0x5210)+30*i+27]=ports[0]|128;
}
const limited=parseNativeNewGameProfiles(occupied);
assert.deepEqual(counts(limited),{stored:1,free:0,capacity:1});
assert.deepEqual(counts(limited,1),{stored:0,free:0,capacity:0});
occupied[at(0x5666)+9*10+8]=0x10;
occupied[at(0x5210)+30*10+27]=ports[0];
occupied[at(0x5666)+9*11+8]=0x30;
assert.deepEqual(counts(parseNativeNewGameProfiles(occupied)),{stored:1,free:1,capacity:2});
assert.equal(profiles.length,6);
for(const [id,p] of profiles.entries()){
 assert.equal(p.heroId,id);
 assert.equal(p.heroName,'Hero'+id+' Family'+id);
 assert.equal(p.age,20+id);
 assert.deepEqual(p.abilities,[10+id,20,30,40,50,60,70]);
 assert.equal(p.introductionId,50+id);
 assert.equal(p.fleetId,heroes[id]);
 assert.equal(p.port,ports[id]);
 assert.equal(p.portName,'Port'+id);
 assert.equal(p.money,1234);
 assert.equal(p.bankBalance,-2023);
 assert.equal(p.scenarioSeed.bankRemainder,77);
 assert.equal(p.dayFlags,17);
 assert.equal(p.scenarioSeed.sharedFlags,4);
 if(id===0)assert.deepEqual(p.scenarioSeed.harbor,
  {emptyRoster:true,heroAboard:true,condition:0,capital:true,activeShips:0});
 if(id===1)assert.deepEqual(p.scenarioSeed.harbor,
  {emptyRoster:true,heroAboard:false,condition:41,capital:false,activeShips:1});
 assert.equal(p.dateTime.year,1523);
 assert.deepEqual([p.dateTime.month,p.dateTime.day,p.dateTime.hour,p.dateTime.minute],[3,9,10,20]);
 assert.equal(p.fleet.count,0);
 assert.equal(p.scenario,id+1);
 assert.equal(p.scenarioSeed.firstName,'Hero'+id);
 assert.equal(p.scenarioSeed.lastName,'Family'+id);
 assert.ok(Object.isFrozen(p.scenarioSeed));
 assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.abilities));
 const staged=stageNativeNewGamePort(profiles,id,{portAssets,portDoors});
 assert.equal(staged.ready,true);
 assert.equal(staged.originalNewGameReady,false);
 assert.equal(staged.phase,'before-scenario');
 assert.equal(staged.session.index,undefined);
 assert.equal(staged.session.raw,undefined);
 const pos=staged.session.portState,door=portDoors[p.port][3];
 assert.deepEqual([pos.mapX,pos.mapY],[door.x,door.y]);
 assert.deepEqual([pos.viewX,pos.viewY],id===0?[0,0]:id===5?[72,72]:[door.x-12,door.y-13]);
 assert.equal(pos.mapX,pos.playerX+pos.viewX);
 assert.equal(pos.mapY,pos.playerY+pos.viewY);
 assert.deepEqual(staged.session.townActors.map(a=>[a.x,a.y,a.type]),[
  [20,24,2],[32,36,2],[40,41,2],[48,52,2],
  [24,24,0],[36,36,1],[255,255,2],[52,52,3]]);
 assert.equal(staged.session.townActors[6].active,false);
 assert.equal(staged.session.townActors.filter(a=>a.active).length,7);
 assert.ok(!('town' in staged),'a pre-script frame is not a playable save runtime');
}
assert.equal(await sha256Hex(block),before);
for(const id of [-1,6,NaN,'0',null]){
 assert.equal(stageNativeNewGamePort(profiles,id,{portAssets,portDoors}).ready,false);
}
const badDoors=structuredClone(portDoors);
badDoors[ports[0]][3].present=false;
assert.equal(stageNativeNewGamePort(profiles,0,{portAssets,portDoors:badDoors}).ready,false);
maps[ports[0]][2*96+2]=2;
assert.equal(stageNativeNewGamePort(profiles,0,{portAssets,portDoors}).ready,false);
assert.equal(stageNativeNewGamePort(profiles,1,{portAssets,portDoors}).ready,true);
assert.throws(()=>parseNativeNewGameProfiles(block.subarray(1)));
for(const [offset,v] of [[9,72],[11,1],[at(0x1242)+44,255],
 [at(0x2db2+heroes[0]*133+38),255],[at(0x2db2+heroes[0]*133+50),0]]){
 const changed=block.slice();changed[offset]=v;
 assert.throws(()=>parseNativeNewGameProfiles(changed));
}
const controller=fs.readFileSync(new URL('../web/web-controller.js',import.meta.url),'utf8');
for(const mode of ['new-game-profile','new-game-port']){
 assert.ok(app.includes('viewMode="'+mode+'"'));
 assert.ok(controller.includes('"'+mode+'"'));
}
assert.ok(app.includes('stageNativeNewGamePort('));
assert.ok(app.includes('readVerifiedNewGameProfiles('));
assert.ok(!choose.slice(0,choose.indexOf('if(key==="l")')).includes('selectLoadedSlot('));

// Exercise the shipped selector and confirm handlers, not a copy of their
// decision tree. Use original hit testing; no document or game files needed.
const vm=await import('node:vm');
const {nativeNewGameHeroChoices,nativeNewGameSourceDemo}=await import('../web/native-new-game-hero.js');
const {originalNewGameSelectorRect}=await import('../web/native-new-game-layout.js');
const {nativeNewGameHeroPointerHit,nativeYesNoPointerHit}=await import('../web/native-canvas-pointer.js');
const {UI_LAYOUT}=await import('../web/ui-layout.js');
const slice=(start,end)=>{
 const begin=app.indexOf(start),stop=app.indexOf(end,begin+start.length);
 assert.ok(begin>=0&&stop>begin,start);
 return app.slice(begin,stop);
};
const paint=[],actions=[],status={},live={port:91,heroId:3,money:567};
const noop=()=>{};
const scope=vm.createContext({
 newGameProfiles:profiles,newGameHeroCursor:0,newGameHeroNotice:'',
 viewMode:'system-menu',newGameMessagesVerified:true,newGameDoorsVerified:true,
 kaoPortraits:Array(6).fill(true),nativeNewGameHeroChoices,nativeNewGameSourceDemo,originalNewGameSelectorRect,
 nativeNewGameHeroPointerHit,nativeYesNoPointerHit,UI_LAYOUT,portAssets,portDoors,
 newGameGraphVerified:false,newGameTerrainVerified:false,newGameHarborMenu:null,
 readVerifiedOpeningHarbor:async()=>{throw new Error("no source in this fixture");},
 loadBuffer:noop,stageNativeNewGamePort,uiGraph:{yesNo:{}},ctx:{drawImage:noop,strokeRect:noop},
 document:{createElement:()=>({})},drawOriginalGraph:noop,drawIndexedCanvas:noop,
 drawSystemBase:noop,drawSystemWindow:noop,drawOriginalSceneFrame:noop,
 originalTownHudEntries:()=>[],drawTownArea:(state,id)=>paint.push({state,id}),
 drawOriginalTextTop:noop,formattedMessage:()=>'',drawOriginalPanelText:noop,
 $:id=>status[id]??={},renderSlots:noop,
 selected:live,townRuntime:{active:true},
 publishControllerState:detail=>actions.push(detail),
 enterSystemMenu:()=>{scope.viewMode='system-menu';},
 originalHeroNames:profiles.map(p=>p.heroName),
 slots:[{index:0,empty:false,heroId:0,heroName:'saved owner',
   raw:{page:0,personBase:0x6a9}}],
 selectLoadedSlot:index=>{actions.push({load:index});return true;}
});
vm.runInContext(slice('function drawNewGameHeroSelect(){','function openNativeGameSystemMenu(){')+
 slice('function handleSystemKey(event) {','const seaHold=createNativeSeaHold')+
 'function tap(point){if(false){'+
 slice('}else if(viewMode==="new-game-select"){','}else if(viewMode==="load-select"){')+
 '}}',scope);
const key=(k,repeat=false)=>scope.handleSystemKey({key:k,preventDefault:noop,repeat});
maps[ports[0]][2*96+2]=0;
scope.enterNativeNewGameSelect();
for(let id=0;id<6;id++){
 const {x,y}=originalNewGameSelectorRect(id);
 scope.tap({x:x+7,y:y+6});
 assert.equal(scope.viewMode,'new-game-profile');
 assert.equal(actions.at(-1).newGameHero,id);
 key('Enter',true);assert.equal(scope.viewMode,'new-game-profile');
 scope.tap({x:605,y:355});assert.equal(scope.viewMode,'new-game-select');
 key('Enter');assert.equal(scope.viewMode,'new-game-profile');
 if(id%2)key('Enter');else scope.tap({x:515,y:355});
 assert.equal(scope.viewMode,'new-game-port');
 const latest=actions.at(-1);
 assert.equal(latest.heroId,id);assert.equal(latest.port,ports[id]);
 assert.equal(latest.originalNewGameReady,false);
 assert.equal(paint.at(-1).id,id);
 key('ArrowUp');key('L');assert.equal(scope.viewMode,'new-game-port');
 assert.equal(scope.selected,live);assert.equal(scope.townRuntime.active,true);
 if(id%2)key('Escape');else scope.tap({x:120,y:33});
 assert.equal(scope.viewMode,'new-game-select');
}
scope.newGameHeroCursor=0;
for(const [field,invalid] of [['newGameMessagesVerified',false],
 ['newGameDoorsVerified',false],['newGameProfiles',null]]){
 const previous=scope[field];scope[field]=invalid;
 key('Enter');assert.equal(scope.viewMode,'new-game-select');
 scope[field]=previous;
}
assert.deepEqual(live,{port:91,heroId:3,money:567});
assert.equal(actions.filter(a=>Object.hasOwn(a,'load')).length,0);
assert.equal(paint.length,6);

// The actual UI must request the dialogue only for Up, once per visit.
// A late result must not paint into a later visit to the SAME character
// or into a restored web checkpoint. Use artificial English test data.
const {openingHarborWindow}=await import('../web/native-new-game-harbor.js');
const messagesPainted=[],queries=[],portraits=[];
let visits=0;
scope.sampleOpeningVisitTicks=()=>{visits++;return 3;};
const {nativeTownWalkPointerDirection}=await import('../web/native-canvas-pointer.js');
Object.assign(scope,{nativeTownWalkPointerDirection,newGameGraphVerified:true,newGameTerrainVerified:true,
 openingHarborWindow,newGamePortraitsVerified:true,
 ctx:{drawImage:(_,x,y)=>portraits.push([x,y]),strokeRect:noop},
 advanceVerifiedOpeningHarbor:(stage,page)=>{
   assert.equal(stage.session.heroId,1);
   if(page.page===1)return {phase:'harbor-next-wait',page:2,windowId:2,
    portrait:1,text:'Reply',door:3,waitOffset:71,messageId:15};
   return {phase:'harbor-service',page:2,stopOffset:72,door:3,flags:0};
 },
 buildingImages:[null,null,null,{}],drawBuildingImage:noop,fontAssets:{},
 drawOriginalTextTop:(text,x,y)=>messagesPainted.push({text,x,y}),measureUw2Text:(_,s)=>s.length*8,
 readVerifiedOpeningHarbor:(stage,opts)=>new Promise((resolve,reject)=>{
   assert.equal(opts.assetsVerified,true);queries.push({resolve,reject,stage});
 })});
const reply={phase:'harbor-first-wait',page:1,windowId:0,portrait:null,door:3,messageId:10,waitOffset:45,text:'Sample\ntext'};
const afterPaint=()=>new Promise(resolve=>setImmediate(resolve));
scope.newGameHeroCursor=1;
key('Enter');key('Enter');
assert.equal(queries.length,0);
key('ArrowDown');key('ArrowUp',true);
assert.equal(queries.length,0);
key('ArrowUp');key('ArrowUp');
assert.equal(queries.length,1);
key('Enter');assert.equal(scope.viewMode,'new-game-port');
key('Escape');key('Enter');key('Enter');
assert.equal(scope.viewMode,'new-game-port');
queries[0].resolve(reply);await afterPaint();
assert.equal(actions.at(-1).phase,'before-scenario');
assert.equal(messagesPainted.some(({text})=>text==='Sample'),false);
scope.tap({x:295,y:161});
assert.equal(queries.length,2);
queries[1].reject(new Error('bad source'));await afterPaint();
assert.equal(actions.at(-1).phase,'before-scenario');
assert.match(status['runtime-status'].textContent,/재시도/);
key('ArrowUp');assert.equal(queries.length,3);
queries[2].resolve(reply);await afterPaint();
assert.equal(actions.at(-1).phase,'harbor-first-wait');
assert.equal(actions.at(-1).messageId,10);
assert.equal(actions.at(-1).originalNewGameReady,false);
assert.equal(Object.hasOwn(actions.at(-1),'text'),false);
assert.deepEqual(messagesPainted.slice(-2),[{text:'Sample',x:256,y:16},{text:'text',x:256,y:32}]);
key('ArrowUp');key('l');
assert.equal(queries.length,3);
assert.equal(scope.selected,live);
key('Enter',true);assert.equal(actions.at(-1).page,1);
scope.newGamePortraitsVerified=false;
key('Enter');assert.equal(actions.at(-1).page,1);
scope.newGamePortraitsVerified=true;
scope.tap({x:336,y:48});assert.equal(scope.viewMode,'new-game-port');
assert.equal(actions.at(-1).page,2);
assert.deepEqual(messagesPainted.at(-1),{text:'Reply',x:248,y:192});
assert.deepEqual(portraits.at(-1),[176,192]);
scope.tap({x:336,y:48});assert.equal(actions.at(-1).phase,'harbor-next-wait');
scope.tap({x:336,y:216});assert.equal(actions.at(-1).phase,'harbor-service');
assert.equal(queries.length,3);
assert.equal(scope.selected,live);
key('Escape');assert.equal(scope.viewMode,'new-game-select');
key('Enter');key('Enter');key('ArrowUp');
const painted=messagesPainted.length;
scope.viewMode='town';
queries[3].resolve(reply);await afterPaint();
assert.equal(messagesPainted.length,painted);
assert.deepEqual(live,{port:91,heroId:3,money:567});
assert.equal(actions.filter(a=>Object.hasOwn(a,'load')).length,0);
// A verified F8 result alone releases walking. Synthetic dialogue
// admission here isolates the application; the shipped move transaction,
// pointer and in-memory runtime run unmodified.
assert.equal(visits,1,'only a prompt actually presented reserves visit time');
const {PortWalkingRuntime}=await import('../web/town.js');
const {prepareNativeTownMovement,commitNativeTownMovement}=await import('../web/native-town-movement.js');
const {recordOpeningMove}=await import('../web/native-new-game-checkpoint.js');
scope.recordOpeningMove=(walk,dir)=>recordOpeningMove(walk,dir,()=>0.2);
let released=0;
Object.assign(scope,{
 prepareNativeTownMovement:opts=>prepareNativeTownMovement({...opts,rng:()=>0.2}),
 commitNativeTownMovement,
 advanceVerifiedOpeningHarbor:()=>({phase:'harbor-return',page:1,door:3,stopOffset:100,flags:1}),
 prepareOpeningWalk:(stage,event,{visitTicks})=>{
  assert.equal(visitTicks,3);assert.equal(stage.session.heroId,3);released++;
  const session=structuredClone(stage.session);
  session.portState.mapY++;session.portState.playerY++;
  session.scenarioSeed.flags=event.flags;
  session.dateTime.timeTick+=visitTicks;
  return {session,runtime:new PortWalkingRuntime(session,portAssets,portDoors),inputs:[],visitTicks};
 }
});
scope.enterNativeNewGameSelect();scope.newGameHeroCursor=3;
key('Enter');key('Enter');key('ArrowUp');
queries[4].resolve(reply);await afterPaint();
assert.equal(visits,2);key('Enter',true);assert.equal(released,0);
key('Escape');assert.equal(released,0);
key('Enter');key('Enter');key('ArrowUp');
queries[5].resolve(reply);await afterPaint();
key('Enter');
assert.equal(released,1);
const landed=actions.at(-1);
assert.equal(landed.phase,'harbor-walk');assert.equal(landed.mapY,44);
assert.equal(landed.scenarioFlags,1);
assert.equal(landed.dateTime.timeTick,34);
assert.equal(landed.originalNewGameReady,false);
key('ArrowUp');assert.equal(actions.at(-1).mapY,44,'door held before action');
key('ArrowDown',true);assert.equal(actions.at(-1).mapY,44);
key('ArrowDown');assert.equal(actions.at(-1).mapY,45);
scope.tap({x:295,y:161});assert.equal(actions.at(-1).mapY,44);
assert.equal(actions.at(-1).dateTime.timeTick,34);
key('Enter');key('l');
assert.equal(visits,3);assert.equal(released,1);assert.equal(queries.length,6);
assert.equal(scope.viewMode,'new-game-port');
assert.equal(scope.selected,live);assert.equal(scope.townRuntime.active,true);
assert.deepEqual(live,{port:91,heroId:3,money:567});
assert.equal(actions.filter(a=>Object.hasOwn(a,'load')).length,0);
key('Escape');assert.equal(scope.viewMode,'new-game-select');
// The standard handler must show its actual three rows BEFORE the
// cancellation returns to the town. No activated item has a fallback.
const {openingMenuRow,openingMenuBox,openingDockMenuBox,openingDockNext}=
 await import('../web/native-new-game-harbor.js');
let serviceExits=0;
Object.assign(scope,{
 newGameHarborMenu:['One','Two','Three'],openingMenuRow,openingMenuBox,openingDockMenuBox,
 advanceOpeningDock:(_,e,action)=>{
  const phase=openingDockNext(e.phase,action),back=phase==='harbor-menu',wait=phase==='harbor-dock-wait';
  return Object.freeze({...e,phase,options:back?scope.newGameHarborMenu:['A','B','C'],
   disabledMask:back?3:0,title:back?null:'Storage',stored:0,capacity:5,messageId:back?56:wait?283:277,
   lines:back?['Back']:wait?['Empty']:['Dock','Capacity 5']});
 },
 advanceVerifiedOpeningHarbor:()=>({phase:'harbor-service',page:1,door:3,stopOffset:112,flags:0,pendingMarker:1}),
 prepareOpeningService:(s,e,menu)=>Object.freeze({...e,phase:'harbor-menu',options:menu,disabledMask:3}),
 prepareOpeningWalk:(stage,event,{visitTicks})=>{
  assert.equal(event.phase,'harbor-menu');assert.equal(visitTicks,3);
  serviceExits++;
  const session=structuredClone(stage.session);
  session.portState.mapY++;session.portState.playerY++;
  session.dateTime.timeTick+=visitTicks;
  return {session,runtime:new PortWalkingRuntime(session,portAssets,portDoors)};
 }
});
scope.newGameHeroCursor=1;
key('Enter');key('Enter');key('ArrowUp');queries.at(-1).resolve(reply);await afterPaint();
key('Enter');
assert.equal(actions.at(-1).phase,'harbor-menu');
assert.equal(actions.at(-1).menuCursor,0);assert.equal(actions.at(-1).disabledMask,3);
assert.deepEqual(messagesPainted.slice(-3),[
 {text:'One',x:496,y:120},{text:'Two',x:496,y:144},{text:'Three',x:496,y:168}]);
key('Enter');assert.equal(serviceExits,0);
key('ArrowUp');assert.equal(actions.at(-1).menuCursor,2);
key('ArrowDown');assert.equal(actions.at(-1).menuCursor,0);
scope.tap({x:500,y:145});assert.equal(actions.at(-1).menuCursor,1);
scope.tap({x:500,y:165});assert.equal(actions.at(-1).menuCursor,1);
scope.tap({x:500,y:169});
assert.equal(actions.at(-1).phase,'harbor-dock');
assert.equal(actions.at(-1).menuIndex,8);assert.equal(actions.at(-1).menuCursor,0);
assert.deepEqual(messagesPainted.slice(-6),[
 {text:'Storage',x:496,y:176},{text:'Dock',x:256,y:16},{text:'Capacity 5',x:256,y:40},
 {text:'A',x:496,y:80},{text:'B',x:496,y:104},{text:'C',x:496,y:128}
]);
key('ArrowUp');assert.equal(actions.at(-1).menuCursor,2);
key('Enter');assert.equal(actions.at(-1).menuCursor,0);
scope.tap({x:500,y:102});assert.equal(actions.at(-1).menuCursor,0);
scope.tap({x:500,y:110});assert.equal(actions.at(-1).phase,'harbor-dock-wait');
assert.deepEqual(messagesPainted.at(-1),{text:'Empty',x:256,y:16});
key('Escape',true);scope.tap({x:500,y:110});assert.equal(actions.at(-1).phase,'harbor-dock-wait');
scope.tap({x:329,y:48});assert.equal(actions.at(-1).phase,'harbor-dock');
key('2');key('1');assert.equal(actions.at(-1).phase,'harbor-dock-wait');
key('Escape');assert.equal(actions.at(-1).phase,'harbor-dock');
key('0');assert.equal(actions.at(-1).phase,'harbor-menu');assert.equal(actions.at(-1).menuCursor,0);
assert.equal(actions.at(-1).messageId,56);assert.equal(actions.at(-1).disabledMask,3);
key('ArrowUp');key('Enter');assert.equal(actions.at(-1).phase,'harbor-dock');
key('Escape');assert.equal(serviceExits,0);assert.equal(actions.at(-1).phase,'harbor-menu');
key('Escape',true);assert.equal(serviceExits,0);
key('Escape');assert.equal(serviceExits,1);assert.equal(actions.at(-1).phase,'harbor-walk');
assert.equal(actions.at(-1).mapY,42);assert.equal(actions.at(-1).dateTime.timeTick,34);
key('Escape');assert.equal(serviceExits,1);assert.equal(scope.viewMode,'new-game-select');
assert.equal(scope.selected,live);assert.equal(scope.townRuntime.active,true);
scope.newGameHeroCursor=0;
key('l');assert.equal(actions.filter(a=>Object.hasOwn(a,'load')).length,1);
assert.equal(actions.at(-1).nativeNewGameDemo,true);
console.log('UW2 six DATA1 profile -> original harbor pre-scenario frame; no save load, no premature gameplay PASS');
