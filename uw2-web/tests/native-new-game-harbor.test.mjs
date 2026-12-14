import assert from 'node:assert/strict';
import fs from 'node:fs';
const app=fs.readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
assert.ok(app.includes('readVerifiedOpeningHarbor('),
 'New-game Up at a blocked harbor must read the original door scenario, not silently ignore it');
const {openingHarborAtRest,parseOpeningDoor,readOpeningMessage,firstDoorWait,
 initialCommonDoorReturns,readVerifiedOpeningHarbor,verifyOpeningTerrain}
 =await import('../web/native-new-game-harbor.js');

// Entirely synthetic fields and strings; no excerpts from game files.
function book(entries,tail=64){
 const chapter=32,base=chapter+6,stop=base+tail;
 const data=new Uint8Array(stop+18),w=new DataView(data.buffer);
 w.setUint32(16,chapter);w.setUint32(20,stop+3);w.setUint32(28,0xffffffff);
 w.setUint16(chapter,6);w.setUint16(chapter+2,6+tail);w.setUint16(chapter+4,65535);
 entries.forEach(([port,door,offset],i)=>{
  const p=base+4*i;data[p]=port;data[p+1]=door;w.setUint16(p+2,offset);
 });
 data[base+4*entries.length]=255;
 return {data,w,base,put:(offset,values)=>data.set(values,base+offset)};
}
function messages(strings){
 const chunks=strings.map(t=>new TextEncoder().encode(t+'\0'));
 let start=chunks.length*4;
 const data=new Uint8Array(start+chunks.reduce((n,c)=>n+c.length,0)),v=new DataView(data.buffer);
 chunks.forEach((c,i)=>{v.setUint32(i*4,start);data.set(c,start);start+=c.length;});
 return data;
}
const map=new Uint8Array(96*96),port=14,x=35,y=40;
const assets={maps:Array(100),chipNo:new Uint8Array(100),walkBounds:[[0,1,2,3]]};
assets.maps[port]=map;
const doors=Array(100);
doors[port]=Array.from({length:12},(_,id)=>({id,x:id===3?x:8+id,y,present:true}));
const seed={enabled:true,chapter:0,section:0,sharedChapter:0,sharedSection:0,
 flags:0,rank:0,firstName:'Alex',lastName:'Example'};
const session={heroId:1,scenario:2,port,portState:{mapX:x,mapY:y,viewX:23,viewY:27,playerX:12,playerY:13},
 townActors:[],tradeFame:0,pirateFame:0,adventureFame:0,scenarioSeed:seed};
const stage={ready:true,originalNewGameReady:false,phase:'before-scenario',session};
const setup={portDoors:doors,portAssets:assets};
assert.equal(openingHarborAtRest(stage,setup),false,'open up must not pretend to enter a door');
map[y*96+x]=2;map[(y+1)*96+x-1]=2;map[(y+1)*96+x+2]=1;
assert.equal(openingHarborAtRest(stage,setup),true);
for(const i of [y*96+x,(y+1)*96+x-1,(y+1)*96+x+2]){
 const old=map[i];map[i]=0;assert.equal(openingHarborAtRest(stage,setup),false);map[i]=old;
}
for(const change of [{port:15},{heroId:4},{scenario:5},
 {townActors:[{active:true,x:x+1,y:y-2}]},{portState:{...session.portState,playerX:11}}]){
 assert.equal(openingHarborAtRest({...stage,session:{...session,...change}},setup),false);
}
const first=book([[23,3,20],[port,3,24],[port,255,56]]),{data,base,put}=first;
put(24,[0xad,0,0,30]); // flag 0 set? no -> skip case
put(30,[0xac,1,0,46]); // flag 1 clear -> use the first wait
put(34,[0x0c,63,0,1]);
put(38,[0xc0,0,0xc8,0,1,0xc7]);put(46,[0xc0,0,0xc8,0,2,0xc7]);
const blockBefore=data.slice();
const branch=parseOpeningDoor(data,port,false);
assert.equal(branch.offset,24);
assert.equal(firstDoorWait(branch,0).messageId,1);
assert.equal(firstDoorWait(branch,2).messageId,2);
assert.throws(()=>firstDoorWait(branch,1),'unknown path must stop');
assert.equal(parseOpeningDoor(book([[port,255,12],[port,3,16]]).data,port,false).offset,12);
assert.equal(parseOpeningDoor(book([[163,255,12]]).data,port,true).offset,12);
assert.throws(()=>parseOpeningDoor(book([[16,3,12]]).data,port,false));
for(const [where,value] of [[19,255],[33,70],[35,99],[base+7,5],[base+11,100]]){
 const bad=data.slice();bad[where]=value;assert.throws(()=>parseOpeningDoor(bad,port,false));
}
for(const [where,value] of [[27,24],[27,67],[35,62],[39,2],[43,0],[40,0xcb]]){
 const bad=data.slice();bad[base+where]=value;
 assert.throws(()=>firstDoorWait(parseOpeningDoor(bad,port,false),0));
}
assert.deepEqual(data,blockBefore);
const mes=messages(['skip','$n and $s\nend','other']);
assert.equal(readOpeningMessage(mes,1,seed),'Alex and Example\nend');
for(const id of [-1,3,1.1,'1'])assert.throws(()=>readOpeningMessage(mes,id,seed));
for(const text of ['$r11','\x01A','\0',''])assert.throws(()=>readOpeningMessage(messages([text]),0,seed));
for(const [at,v] of [[3,2],[7,3],[11,0],[mes.length-1,99]]){
 const bad=mes.slice();bad[at]=v;assert.throws(()=>readOpeningMessage(bad,2,seed));
}
const shared=book([[163,255,8]],210);
shared.put(8+126,[0xad,16,0,195]);shared.put(195,[0xf2]);
const common=parseOpeningDoor(shared.data,port,true);
assert.equal(initialCommonDoorReturns(common,session),true);
for(const change of [{tradeFame:1000},{scenarioSeed:{...seed,rank:8}}]){
 assert.equal(initialCommonDoorReturns(common,{...session,...change}),false);
}
shared.put(195,[0xf8]);
assert.equal(initialCommonDoorReturns(parseOpeningDoor(shared.data,port,true),session),false);
assert.equal(await verifyOpeningTerrain(new ArrayBuffer(10),new ArrayBuffer(8),new ArrayBuffer(24)),false);
const requested=[];
const loadBuffer=async name=>{requested.push(name);return new ArrayBuffer(40);};
await assert.rejects(readVerifiedOpeningHarbor(stage,{...setup,loadBuffer,assetsVerified:false}));
assert.deepEqual(requested,[]);
await assert.rejects(readVerifiedOpeningHarbor(stage,{...setup,loadBuffer,assetsVerified:true}),/SHA-256|mismatch/);
assert.deepEqual(requested.sort(),['SNR0.DAT','SNR2.DAT','SNR2.MES']);
console.log('UW2 blocked harbor → conditional shared return → original scenario name substitution at first wait PASS');

// C7 is an input boundary. A new record must be read from that point,
// not from a consecutive message number, an arbitrary scan or another hero.
const {nextHarborRecord,openingHarborWindow,advanceVerifiedOpeningHarbor}=
 await import('../web/native-new-game-harbor.js');
assert.equal(typeof nextHarborRecord,'function','real C7 input must advance the source scenario');
assert.deepEqual(openingHarborWindow(2),
 {x:160,y:176,w:312,h:144,textX:248,textY:192,portraitX:176,portraitY:192});
assert.ok(Object.isFrozen(openingHarborWindow(0)));
assert.throws(()=>openingHarborWindow(1));
const record=(tail,flags=0,hero=4)=>{
 const section=Uint8Array.of(0,0,0,0,0xc7,...tail);
 return nextHarborRecord({section,offset:4,limit:section.length},4,flags,hero);
};
const same=record([0xc0,0,0xc8,1,1,0xc7]);
assert.equal(same.messageId,257);
assert.equal(same.windowId,0);
assert.equal(same.portrait,null);
assert.equal(same.waitOffset,10);
const own=record([0xc0,2,0xcc,0,4,0xc8,0,2,0xc7]);
assert.equal(own.messageId,2);
assert.equal(own.windowId,2);
assert.equal(own.portrait,4);
assert.equal(own.waitOffset,13);
const skip=[0xad,1,0,10,0xf2,0xad,2,0,15,0xf2,0xf8,0xf2];
assert.equal(record(skip).phase,'harbor-return');
assert.equal(record(skip).stopOffset,16);
assert.equal(record(skip,2).phase,'harbor-service');
assert.equal(record(skip,4).phase,'harbor-service');
assert.equal(record([0x2c,5,1,0xf8,0xf2],8).flags,40);
assert.equal(record([0x2c,5,0,0xf8,0xf2],40).flags,8);
// Synthetic 16-bit bank change, not the actual scenario amount.
const bank=[0xdc,0,2,0,4,0x1c,0,0xff,0xeb,0x2c,0,1,0xf8,0xf2];
assert.equal(record(bank).phase,'harbor-return');
assert.equal(record(bank).bankWord,-21);
assert.equal(record(bank).flags,1);
assert.equal(record(bank).stopOffset,18);
assert.throws(()=>record(bank,0,3));
assert.equal(Object.hasOwn(record(skip),'bankWord'),false);
for(const [at,value] of [[1,2],[2,1],[3,1],[4,0],[5,0xc],[6,1],[9,0x1c],[10,2],[11,0],[12,0xf2],[13,0x00]]){
 const bad=bank.slice();bad[at]=value;assert.throws(()=>record(bad));
}
for(let n=1;n<bank.length;n++)assert.throws(()=>record(bank.slice(0,n)));
const {prepareOpeningWalk,sampleOpeningVisitTicks}=await import('../web/native-new-game-harbor.js');
assert.throws(()=>prepareOpeningWalk(stage,record(bank),{...setup,visitTicks:2}),'synthetic return cannot release control');
for(const [sample,ticks] of [[0,2],[1,3],[2,4],[3,2],[32767,3]])
 assert.equal(sampleOpeningVisitTicks(()=>sample/32768),ticks);
for(const sample of [NaN,-1,1,2,undefined])assert.throws(()=>sampleOpeningVisitTicks(()=>sample));
for(const tail of [
 [0xc0,2,0xcc,0,5,0xc8,0,2,0xc7],[0xc0,2,0xc8,0,2,0xc7],
 [0xc0,0,0xc8,0,1],[0xc0,0,0xc8,0,1,0xf2],
 [0xc0,1,0xc8,0,1,0xc7],[0xf8],[0xf8,0xc7],[0xad,1,0,5],
 [0x2c,1,2,0xf8,0xf2],[0x2c,32,0,0xf8,0xf2],[0x2c,1,1,0xf2],[0xee,0,0xf2]
])assert.throws(()=>record(tail));
assert.throws(()=>nextHarborRecord(branch,44,0,1));
assert.throws(()=>advanceVerifiedOpeningHarbor(stage,{...own}));
console.log('UW2 exact C7 window/portrait, dual flag F8, F2-only service, guarded signed bank amount PASS');

const {openingServiceEligible,readVerifiedHarborMenu,prepareOpeningService,openingMenuRow}=
 await import('../web/native-new-game-harbor.js');
assert.equal(typeof openingServiceEligible,'function','F2 must inspect the standard harbor handler');
const gate={heroId:0,scenario:1,port:9,fleet:{count:0},dateTime:{timeTick:24},
 scenarioSeed:{sharedChapter:0,sharedFlags:0,flags:0,harbor:{
 emptyRoster:true,heroAboard:true,condition:0,capital:true,activeShips:0}}};
const finish={phase:'harbor-service',flags:0,door:3,pendingMarker:1};
assert.equal(openingServiceEligible(gate,finish),true);
const testGate=(values={},tick=24)=>openingServiceEligible({...gate,dateTime:{timeTick:tick},
 scenarioSeed:{...gate.scenarioSeed,harbor:{...gate.scenarioSeed.harbor,...values}}},finish);
assert.equal(testGate({heroAboard:false,condition:30}),true);
for(const args of [{emptyRoster:false},{heroAboard:false,condition:29},{capital:false},{activeShips:1}])
 assert.equal(testGate(args),false);
for(const t of [18,54,NaN,22.1])assert.equal(testGate({},t),false);
for(const t of [19,53])assert.equal(testGate({},t),true);
for(const change of [{pendingMarker:null},{pendingMarker:0},{door:5},{phase:'harbor-return'},{flags:1}])
 assert.equal(openingServiceEligible(gate,{...finish,...change}),false);
for(const change of [{sharedFlags:1},{sharedFlags:2},{sharedChapter:1},{flags:1}])
 assert.equal(openingServiceEligible({...gate,scenarioSeed:{...gate.scenarioSeed,...change}},finish),false);
assert.equal(openingServiceEligible({...gate,heroId:2,scenario:3},finish),false);
assert.equal(await readVerifiedHarborMenu(new ArrayBuffer(2579)),null);
assert.throws(()=>prepareOpeningService(stage,finish,['A','B','C']));
for(let i=0;i<3;i++){
 const y=120+i*24;
 assert.equal(openingMenuRow({x:488,y}),i);
 assert.equal(openingMenuRow({x:551,y:y+15}),i);
 for(const point of [{x:487,y},{x:552,y},{x:499,y:y+16},{x:499,y:y-1}])
  assert.equal(openingMenuRow(point),null);
}
assert.equal(openingMenuRow(null),null);
console.log('UW2 isolated standard F2 mask, exception gates and exact menu row boundaries PASS');

assert.ok(app.includes('saveOpeningCheckpoint(')&&app.includes('loadOpeningCheckpoint('),
 'new-game saves must not go through the DOS-slot transaction');
const {openingCheckpointKey,recordOpeningMove,readOpeningRoute,
 saveOpeningCheckpoint,loadOpeningCheckpoint}=await import('../web/native-new-game-checkpoint.js');
const {PortWalkingRuntime:Walking}=await import('../web/town.js');
const keys=Array.from({length:6},(_,i)=>openingCheckpointKey(i));
assert.equal(new Set(keys).size,6);
assert(keys.every(k=>k.startsWith('uw2-web-opening-walk-v1-')));
for(const id of [6,-1,'0',false,0.5,null])assert.throws(()=>openingCheckpointKey(id));
const replayOwner=()=>{
 const s=structuredClone(session);
 s.townActors=[{slot:0,x:60,y:60,type:1,active:true}];
 s.portState.playerY++;s.portState.mapY++;
 return {session:s,runtime:new Walking(s,assets,doors),visitTicks:3,inputs:[]};
};
const walking=replayOwner();
assert.equal(recordOpeningMove(walking,'up'),false,'door is not playable yet');
assert.deepEqual(walking.inputs,[]);
assert.equal(recordOpeningMove(walking,'north'),false);
assert.equal(recordOpeningMove(walking,'down',()=>1),false);
assert.equal(walking.session.portState.mapY,y+1);
assert.equal(recordOpeningMove(walking,'down',()=>0.2),true);
assert.equal(walking.session.townActors[0].x,61);
assert.equal(recordOpeningMove(walking,'up',()=>0.2),true);
assert.equal(walking.session.townActors[0].x,62);
assert.equal(walking.inputs.length,2);
assert(walking.inputs.every(t=>typeof t==='string'&&t.length===3));
assert.equal(walking.session.portState.mapY,y+1);
const payload={version:1,heroId:1,visitTicks:3,inputs:walking.inputs};
const serialized=changes=>JSON.stringify({...payload,seal:'0'.repeat(64),...changes});
assert.deepEqual(readOpeningRoute(serialized(),1).route,payload);
assert.throws(()=>readOpeningRoute(serialized(),0));
for(const raw of ['',null,'[]','{',' '.repeat(200000),serialized()+' ',serialized({money:99}),
 serialized({version:0}),serialized({heroId:'1'}),serialized({visitTicks:5}),
 serialized({inputs:[{}]}),serialized({inputs:['Q']}),serialized({inputs:['0'+'.'.repeat(99)]}),
 serialized({inputs:Array(8193).fill('0')}),serialized({seal:'0'})])
 assert.throws(()=>readOpeningRoute(raw,1));
const prior=new Map([['uw2-web-native-checkpoint-choice-v1','sea'],['another','unchanged']]);
let writes=0;
const storage={getItem:key=>prior.get(key)??null,setItem(){writes++;}};
await assert.rejects(loadOpeningCheckpoint({storage,heroId:1}));
await assert.rejects(saveOpeningCheckpoint({storage,heroId:1,walk:walking}));
prior.set(keys[1],serialized());
await assert.rejects(loadOpeningCheckpoint({storage,heroId:1}));
assert.equal(writes,0,'no synthetic, malformed or unverified world can be committed');
assert.equal(prior.get('uw2-web-native-checkpoint-choice-v1'),'sea');
console.log('UW2 separate source-replayed new-game checkpoints: movement journal and refusal cases PASS');

const {advanceOpeningDock,openingDockNext,openingDockMenuBox,openingDockLines}=
 await import('../web/native-new-game-harbor.js');
assert.equal(typeof advanceOpeningDock,'function','row three must open the verified ship storage office');
assert.throws(()=>advanceOpeningDock(stage,{...finish,phase:'harbor-menu'},2));
assert.equal(openingDockNext('harbor-menu',2),'harbor-dock');
for(const i of [0,2])assert.equal(openingDockNext('harbor-dock',i),'harbor-dock');
assert.equal(openingDockNext('harbor-dock',1),'harbor-dock-wait');
assert.equal(openingDockNext('harbor-dock-wait','confirm'),'harbor-dock');
assert.equal(openingDockNext('harbor-dock','cancel'),'harbor-menu');
for(const args of [['harbor-menu',0],['harbor-menu',1],['harbor-service',2],['harbor-dock','1'],
 ['harbor-dock',3],['harbor-dock',-1],['harbor-dock','confirm'],['harbor-dock-wait',1],
 ['harbor-dock-wait','cancel']])assert.throws(()=>openingDockNext(...args));
assert.deepEqual(openingDockMenuBox,{x:480,y:64,w:80,h:96,textX:496,textY:80,rowH:24});
for(let i=0;i<3;i++){
 const y=80+24*i;
 for(const point of [{x:488,y},{x:551,y:y+15}])assert.equal(openingMenuRow(point,openingDockMenuBox),i);
 for(const point of [{x:487,y},{x:552,y},{x:500,y:y+16},{x:500,y:y-1}])
  assert.equal(openingMenuRow(point,openingDockMenuBox),null);
}
const wide='가'.repeat(12)+'나';
assert.deepEqual(openingDockLines(wide+'!\n'+'x'.repeat(25)+'\nZ'),[wide,'!','x'.repeat(25),'Z']);
assert.deepEqual(openingDockLines('ab\ncd'),['ab','cd']);
console.log('UW2 empty opening dock: MENU 9 → 8, all three rows, wait, return and hit boxes PASS');
