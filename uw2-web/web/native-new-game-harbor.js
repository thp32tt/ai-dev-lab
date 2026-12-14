// One original interaction, not a save session or an automatic prologue.
// Evidence: Korean MAIN 1718bbbb… (file offsets below). No game text,
// portraits or script payloads are bundled. Fetch only this protagonist's
// original records when the player actually tries to enter the harbor.
import {prepareVerifiedOriginalWebFile} from './native-original-file.js';
import {sha256Hex} from './native-sha256.js';
import {canStandAt,PortWalkingRuntime} from './town.js';
import {parseMenuTable,parseOffsetTextTable} from './binary.js';
import {isVerifiedNewGameStage,openingDockCounts,KOREAN_MESSAGES_SHA256} from './native-new-game-source.js';
import {prepareNativeTownBuildingExit,commitNativeTownBuildingExit} from './native-town-building-exit.js';

const files={
 'MENU.DAT':[2579,'32042e809e09399c7a433517e2bf70980af40734f5ab1fc0a2ac632a1ccc9461'],
 'KAO.LZW':[465890,'ffd3fb6660f92fef089861aa42bc7c2a4a50370cb27017f3cd2149361580ef87'],
 'SNR0.DAT':[11224,'d3f536b93775b4613c0bf1912e6a6f4afa7ba78e3f415d51bacddc815438e543'],
 'SNR1.DAT':[15413,'708dca98fde24cb03bf36d4adc87c057e0e82eb071568dcd7aaad9b9a1cbbe00'],
 'SNR1.MES':[65350,'8bc8d7a71e75624eb2f59f4e5bcf9a2634df376822dd1cab2673cb8c60412bfd'],
 'SNR2.DAT':[12425,'1785bdf5f820d43fbbd6e58cb496334a6d0c91e480a2976ded111de9cee623c4'],
 'SNR2.MES':[41183,'1883f6ec71f8209e3e7ea61aaf0c0d2fea7836b3769c63d93fd00f004726dd27'],
 'SNR3.DAT':[8249,'7e87471104a7f620499dd62993a55c63fcfd9003d909a12103b089d54a76d166'],
 'SNR3.MES':[27060,'d577e931d4eb86f00b3468193a0f00cb7c45e7abd7588e809eef171ce8c51485'],
 'SNR4.DAT':[3934,'ed7d73ae2fe9d7fe16886e7ffadd2e8a68a9eb56c1c182e60a0b8f5cb1805ee0'],
 'SNR4.MES':[12229,'c1aa22e1897b2491c66b6c2e0479514589a0b5c4c61bd044707ff1bce0579154'],
 'SNR5.DAT':[5394,'4ebd0b87e7b97748240c7a9dc7cbc6712b24343caffcc03041c76e7313fde5ae'],
 'SNR5.MES':[18940,'4c76c9434b01bc470fd6562825afdbb6faa18fe320e05ae8536dd3d618bed7db'],
 'SNR6.DAT':[11670,'ffe745f6014b2a1c63a3b03df5775312c348d56e1cd3dfee23b9b66dd0c623db'],
 'SNR6.MES':[46510,'b95fc929123dd66c0249fd688ca7ad05e20cd94f6ea5ed230b0cf87d60dcf668'],
 'PORTCHIP.LZW':[124719,'e3c5253c12dc24d3e3d8fa8294d4160a116601ba67ebb4190e49c64cd37cc95b'],
 'PORTMAP.LZW':[138223,'ed3161c45b038fbc715840e9798bc4a2d3c5615d036b27c8048e93c8c6b7c25d'],
 'CHIP_NO.DAT':[100,'0f76440952571894b10b07780a6a21426c2ebc0d1911dfb4ac823e22b0b1a516'],
 'GRAPH.DAT':[441794,'b4a6e84343a62b2df39f20f5d3cd97c9b33165d147c4087ed1828a3abe0eb049']
};
const matches=async (name,buf)=>buf instanceof ArrayBuffer&&
 buf.byteLength===files[name][0]&&await sha256Hex(new Uint8Array(buf))===files[name][1];
export const verifyOpeningPortraits=buf=>matches('KAO.LZW',buf);
export const verifyOpeningGraph=buf=>matches('GRAPH.DAT',buf);
export async function verifyOpeningTerrain(chips,map,banks){
 return await matches('PORTCHIP.LZW',chips)&&await matches('PORTMAP.LZW',map)&&
  await matches('CHIP_NO.DAT',banks);
}

function check(ok){
 if(!ok)throw new Error('Korean opening scenario source mismatch');
}
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);

// 2080A→20810 always checks the resulting tile (20448→B321), even
// when the original B96A move cannot proceed. BA41..BBDA: a blocked
// north step can slide along either side. Admit ONLY an immobile player
// on the actual ZA #3 door, with neither possible detour or NPC contact.
export function openingHarborAtRest(stage,{portDoors,portAssets}={}){
 const s=stage?.session,p=s?.portState,id=s?.port,doors=portDoors?.[id];
 if(stage?.ready!==true||stage.phase!=='before-scenario'||stage.originalNewGameReady!==false||
    !p||!Number.isInteger(id)||id<0||id>=100||!Number.isInteger(s.heroId)||
    s.heroId<0||s.heroId>=6||s.scenario!==s.heroId+1||!Array.isArray(s.townActors)||
    !Array.isArray(doors)||doors.length!==12||!portAssets?.maps?.[id]||
    !portAssets.walkBounds?.[portAssets.chipNo?.[id]])return false;
 const {mapX:x,mapY:y,viewX,viewY,playerX,playerY}=p;
 if(![x,y,viewX,viewY,playerX,playerY].every(Number.isInteger)||x<1||x>93||y<1||y>94||
    playerX<0||playerX>22||playerY<1||playerY>22||x!==viewX+playerX||y!==viewY+playerY||
    doors.findIndex(d=>d?.present&&d.x===x&&d.y===y)!==3||doors[3].id!==3)return false;
 const free=(a,b)=>canStandAt(portAssets,id,a,b);
 return free(x,y)&&!free(x,y-1)&&!free(x-1,y)&&!free(x+1,y)&&
  !s.townActors.some(a=>a.active&&Math.abs(x-a.x)<=1&&Math.abs(y-1-a.y)<=1);
}

// 375B8..376A8: BE32 chapter at (4 + chapter)*4, BE16 section
// relative to that chapter. CEA/CEB and C60/C61 are all zero at start.
// 38073 / 381B4 use first-match order, including port and door wildcards.
// No file offset doubles as a script displacement.
export function parseOpeningDoor(data,port,shared){
 check(data instanceof Uint8Array&&data.length>=28&&Number.isInteger(port)&&port>=0&&port<100);
 const v=view(data),chapter=v.getUint32(16),next=v.getUint32(20);
 check(chapter>=28&&chapter%4===0&&chapter+6<=next&&next<=data.length&&
  v.getUint32(chapter-4)===0xffffffff);
 const start=chapter+v.getUint16(chapter),end=chapter+v.getUint16(chapter+2);
 check(start>=chapter+6&&(start-chapter)%2===0&&start<end&&end<=next&&
  v.getUint16(start-2)===0xffff);
 const section=data.slice(start,end),word=view(section);
 let offset=null,limit=section.length,first=limit,done=false,previous=-1;
 for(let i=0;i+4<=first;i+=4){
  const key=section[i],door=section[i+1];
  if(key===255){done=true;break;}
  const dest=word.getUint16(i+2);
  check(dest>=i+8&&dest<section.length&&dest>=previous);
  previous=dest;
  first=Math.min(first,dest);
  if(offset===null&&(key===port||key===0xa3&&port<(shared?130:100))&&
     (door===3||door===255))offset=dest;
  if(offset!==null&&dest>offset)limit=Math.min(limit,dest);
 }
 check(done&&offset!==null&&offset>=first&&limit>offset);
 return {section,offset,limit};
}

// MAIN 20539..20556 evaluates the shared SNR0 first. In its pinned
// opening harbor branch (+0..+125), flag 16 can only become true if
// max(fame) reaches the positive rank threshold. All six starts have
// rank and fame zero. Do not generalize this proof to an existing save.
// Verify the actual flag test and its target: F2 returns without blocking.
// No common message is reached; don't download SNR0.MES or fake a result.
export function initialCommonDoorReturns({section,offset,limit},session){
 const at=offset+126;
 if(session.scenarioSeed?.rank!==0||session.tradeFame!==0||
    session.adventureFame!==0||session.pirateFame!==0||
    at+4>limit||section[at]!==0xad||section[at+1]!==16)return false;
 const target=view(section).getUint16(at+2);
 return target>=at+4&&target<limit&&section[target]===0xf2;
}

// Stop on an unknown record rather than scanning for a dialogue.
function followOpeningFlags({section,offset,limit},flags){
 check(Number.isSafeInteger(flags)&&flags>=0&&flags<=0xffffffff);
 const v=view(section);
 let i=offset;
 // 37B04..37C11: follow the matching bit or take a section-relative
 // branch. Opening tests are forward only. No guessed event order.
 while(i<limit&&(section[i]===0xac||section[i]===0xad)){
  check(i+4<=limit&&section[i+1]<32);
  const target=v.getUint16(i+2);
  check(target>=i+4&&target<limit);
  i=((flags>>>section[i+1])&1)===(section[i]&1)?i+4:target;
 }
 return i;
}

export function firstDoorWait(branch,flags){
 const {section,limit}=branch,v=view(section);
 let i=followOpeningFlags(branch,flags);
 // 378AC..37945: 16-bit local assignment. Slot 63 is CE8. Remember
 // the pending value, but do not write it into a live session or save.
 let pendingMarker=null;
 if(i<limit&&section[i]===0x0c){
  check(i+4<=limit&&section[i+1]===63);
  pendingMarker=v.getUint16(i+2);i+=4;
 }
 // 37CE1 / 37D11 / 37D09: select window 0, show indexed message, wait.
 check(i+6<=limit&&section[i]===0xc0&&section[i+1]===0&&
  section[i+2]===0xc8&&section[i+5]===0xc7);
 return Object.freeze({messageId:v.getUint16(i+3),waitOffset:i+5,pendingMarker});
}

// 372D3..3733B: SNRn.MES is BE32, not MESSAGE.DAT's BE16 table.
// 37456 / 374C5 refer to the two separate 13-byte name fields.
export function readOpeningMessage(data,id,seed){
 check(data instanceof Uint8Array&&data.length>=6&&Number.isInteger(id)&&id>=0);
 const v=view(data),table=v.getUint32(0);
 check(table%4===0&&id<table/4&&table<data.length);
 let line;
 for(let i=0;i<table;i+=4){
  const start=v.getUint32(i),end=i+4<table?v.getUint32(i+4):data.length;
  check(end>start+1&&end<=data.length&&end-start<=256&&data[end-1]===0);
  if(i===id*4)line=new TextDecoder('euc-kr',{fatal:true}).decode(data.subarray(start,end-1));
 }
 check(line&&!/[\x00-\x09\x0b-\x1f\x7f\ufffd]/u.test(line)&&!/\$(?![ns])/.test(line));
 return line.replace(/\$[ns]/g,key=>{
  const value=key==='$n'?seed.firstName:seed.lastName;
  check(typeof value==='string'&&value.length>0);
  return value;
 });
}

export async function readVerifiedOpeningHarbor(stage,options){
 check(options?.assetsVerified===true&&openingHarborAtRest(stage,options));
 const s=stage.session,seed=s.scenarioSeed;
 check(seed?.enabled===true&&seed.chapter===0&&seed.section===0&&
       seed.sharedChapter===0&&seed.sharedSection===0);
 const fetchSource=async name=>{
  const [size,expectedSha256]=files[name],buf=await options.loadBuffer(name);
  check(buf instanceof ArrayBuffer&&buf.byteLength===size);
  return (await prepareVerifiedOriginalWebFile(new Uint8Array(buf),
    {maxBytes:size,expectedSha256})).copyBytes();
 };
 const stem='SNR'+s.scenario;
 const [shared,story,mes]=await Promise.all([
  fetchSource('SNR0.DAT'),fetchSource(stem+'.DAT'),fetchSource(stem+'.MES')
 ]);
 check(initialCommonDoorReturns(parseOpeningDoor(shared,s.port,true),s));
 const branch=parseOpeningDoor(story,s.port,false);
 const event=firstDoorWait(branch,seed.flags);
 const text=readOpeningMessage(mes,event.messageId,seed);
 const page=Object.freeze({...event,text,door:3,phase:'harbor-first-wait',
  page:1,windowId:0,portrait:null,flags:seed.flags});
 readers.set(page,{stage,branch,mes,portAssets:options.portAssets,portDoors:options.portDoors});
 return page;
}

// The retained original sources are private, tied to the exact staging
// object, and released with the last displayed page. Never put the
// scripts, text or a mutable stream offset in a checkpoint or DOM event.
const readers=new WeakMap(),verifiedReturns=new WeakMap();
const windows=Object.freeze([
 Object.freeze({x:240,y:8,w:240,h:128,textX:256,textY:16}),
 null,
 Object.freeze({x:160,y:176,w:312,h:144,textX:248,textY:192,portraitX:176,portraitY:192})
]);
export function openingHarborWindow(id){
 // 3675E, 36787, 367F5: BBBA + 24*id, horizontal units of eight.
 check(id===0||id===2);
 return windows[id];
}

export function nextHarborRecord(branch,waitOffset,flags,heroId){
 const {section,offset,limit}=branch;
 check(section instanceof Uint8Array&&Number.isInteger(waitOffset)&&
  Number.isInteger(heroId)&&heroId>=0&&heroId<6&&
  waitOffset>=offset&&waitOffset<limit&&limit<=section.length&&section[waitOffset]===0xc7);
 const v=view(section);
 let i=followOpeningFlags({...branch,offset:waitOffset+1},flags);
 check(i<limit);
 if(section[i]===0xc0){
  check(i+2<limit);
  const windowId=section[i+1];
  openingHarborWindow(windowId);
  i+=2;
  let portrait=null;
  // 37D77 → 369A6 → CF7D: the picture index is a BE16 operand,
  // NOT the page number. Only the proven self-portrait path is allowed.
  if(windowId===2){
   check(i+3<=limit&&section[i]===0xcc);
   portrait=v.getUint16(i+1);
   check(portrait===heroId);
   i+=3;
  }
  check(i+4<=limit&&section[i]===0xc8&&section[i+3]===0xc7);
  return Object.freeze({phase:'harbor-next-wait',windowId,portrait,
   messageId:v.getUint16(i+1),waitOffset:i+3,flags});
 }
 // 37D9B→369E0, 36A4E / 36B83: direct domain 2 + 4 is the
 // bank word (123E), NOT cash (123A). Accept only this binding, its
 // signed BE16 store (378AC..37945), bit 0 set and F8/F2 together.
 const changes={};
 if(section[i]===0xdc){
  check(heroId===4&&i+14<=limit&&section[i+1]===0&&section[i+2]===2&&
   section[i+3]===0&&section[i+4]===4&&section[i+5]===0x1c&&section[i+6]===0&&
   section[i+9]===0x2c&&section[i+10]===0&&section[i+11]===1);
  changes.bankWord=v.getInt16(i+7);
  i+=9;
 }
 // 3791A..37945: project only the verified local bit update. Do not
 // publish this candidate until its following return is also verified.
 if(section[i]===0x2c){
  check(i+5<=limit&&section[i+1]<32&&section[i+2]<=1&&section[i+3]===0xf8);
  const mask=1<<section[i+1];
  flags=(section[i+2]?flags|mask:flags&~mask)>>>0;
  i+=3;
 }
 // 37ED1 clears the result; F8 is NOT a stop. 37CDC ends the
 // interaction. Only result 0 can bypass the normal building handler.
 const skipService=section[i]===0xf8;
 if(skipService)i++;
 check(i<limit&&section[i]===0xf2);
 return Object.freeze({phase:skipService?'harbor-return':'harbor-service',stopOffset:i,flags,...changes});
}

export function advanceVerifiedOpeningHarbor(stage,page){
 const source=readers.get(page);
 check(source&&source.stage===stage);
 const p=stage.session,step=nextHarborRecord(source.branch,page.waitOffset,page.flags,p.heroId);
 const base={...step,door:3,pendingMarker:page.pendingMarker};
 if(step.phase!=='harbor-next-wait'){
  const result=Object.freeze({...base,page:page.page});
  verifiedReturns.set(result,{stage,portAssets:source.portAssets,portDoors:source.portDoors});
  return result;
 }
 const text=readOpeningMessage(source.mes,step.messageId,p.scenarioSeed);
 const next=Object.freeze({...base,text,page:page.page+1});
 readers.set(next,source);
 return next;
}

// MAIN 2052B increases the local Y once before the scripts. After an
// F8 skip, 20639..2063F redraws that position without another step.
// Do not advance a clock or an existing saved-game session here.
export function openingReturnPosition(stage,assets){
 const s=stage.session,p=s.portState;
 check(stage.phase==='before-scenario'&&p.playerY>=0&&p.playerY<22&&
       p.viewY+p.playerY===p.mapY&&p.viewX+p.playerX===p.mapX&&
       canStandAt(assets,s.port,p.mapX,p.mapY+1));
 return Object.freeze({...p,playerY:p.playerY+1,mapY:p.mapY+1});
}

const verifiedMenus=new WeakSet(),dockSources=new WeakMap();
export async function readVerifiedHarborMenu(buf,messageBuf){
 if(!(buf instanceof ArrayBuffer)||buf.byteLength!==files['MENU.DAT'][0])return null;
 const copy=buf.slice(0);
 if(!await matches('MENU.DAT',copy))return null;
 const menus=parseMenuTable(copy),menu=menus[9];
 if(menu.width!==6||menu.count!==3||menu.options.length!==3)return null;
 const rows=Object.freeze(menu.options);
 verifiedMenus.add(rows);
 // A missing or changed message table must never turn a row number into
 // an invented service. The verified parent menu can still be cancelled.
 const dock=menus[8];
 if(dock.width===6&&dock.count===3&&dock.options.length===3&&
    messageBuf instanceof ArrayBuffer&&messageBuf.byteLength===45384){
  const messages=messageBuf.slice(0);
  if(await sha256Hex(new Uint8Array(messages))===KOREAN_MESSAGES_SHA256){
   const table=parseOffsetTextTable(messages);
   dockSources.set(rows,Object.freeze({options:Object.freeze(dock.options),
    title:table[0x45e].text,empty:table[0x115].text,capacity:table[0x116].text,
    none:table[0x11b].text,back:table[0x38].text}));
  }
 }
 return rows;
}

// 205B0..205B3, 2061D table entry 3 → 2D44B. Admit only the verified
// daytime branch. No night roll or extra crew question is synthesized.
// At 17ED3 the hero is considered separately if not listed aboard.
// Candidates with +43 >= 30 do not reach 2D563. The first roster is empty.
export function openingServiceEligible(session,event){
 const seed=session?.scenarioSeed,f=seed?.harbor,t=session?.dateTime?.timeTick;
 return (session?.heroId===0||session?.heroId===1)&&session.scenario===session.heroId+1&&
  Number.isInteger(session.port)&&session.port>=0&&session.port<100&&
  Number.isInteger(t)&&t>18&&t<54&&session.fleet?.count===0&&
  f?.emptyRoster===true&&(f.heroAboard===true||f.heroAboard===false&&f.condition>=30)&&
  seed.sharedChapter===0&&Number.isInteger(seed.sharedFlags)&&(seed.sharedFlags&3)===0&&
  seed.flags===0&&event?.flags===0&&event.door===3&&event.phase==='harbor-service'&&
  event.pendingMarker===1&&f.capital===true&&f.activeShips===0;
}

export function prepareOpeningService(stage,event,options){
 const proof=verifiedReturns.get(event);
 check(proof&&proof.stage===stage&&isVerifiedNewGameStage(stage)&&verifiedMenus.has(options)&&
   openingServiceEligible(stage.session,event)&&openingHarborAtRest(stage,proof));
 // 2D653..2D6E4: MENU #9. Shared CEE low bits are clear and CE8=1
 // suppresses the extra greeting. 201A6 clears the capital restriction;
 // 17D74 → 2D6FE masks rows 0 and 1 since there are no active ships.
 const service=Object.freeze({...event,phase:'harbor-menu',options,disabledMask:3});
 verifiedReturns.set(service,proof);
 verifiedReturns.delete(event);
 return service;
}

// 2D703..2D70F → 19093 / 18980: (60*8,104), six bytes per row,
// 16px top inset, 24px pitch, eight-pixel margins around each hit box.
export const openingMenuBox=Object.freeze({x:480,y:104,w:80,h:96,textX:496,textY:120,rowH:24});
export const openingDockMenuBox=Object.freeze({...openingMenuBox,y:64,textY:80});
export function openingMenuRow(point,b=openingMenuBox){
 const {x,y}=point??{};
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<b.x+8||x>=b.x+b.w-8||y<b.textY)return null;
 const offset=y-b.textY;
 return offset<3*b.rowH&&offset%b.rowH<16?Math.floor(offset/b.rowH):null;
}

// E14F starts at column 32, limit 56. 9E43..9E62 tests AFTER printing
// a single- or double-column glyph. 9D0C ignores LF at the left margin.
export function openingDockLines(text){
 const lines=[];
 let line='',columns=0;
 for(const ch of text){
  if(ch!=='\n'){
   line+=ch;
   columns+=ch.charCodeAt(0)<128?1:2;
  }
  if(line&&(ch==='\n'||columns>24)){
   lines.push(line);line='';columns=0;
  }
 }
 if(line)lines.push(line);
 check(lines.length>0&&lines.length<=5);
 return Object.freeze(lines);
}

// B6AC[2] → 2D1D2. MENU 8 has no inherited mask (19125). On an
// empty fleet its first and last handlers return immediately (2CDFD,
// 2D07E), while B694[1] → 2CF44 → 2D064 waits for acknowledgement.
// AD99 accepts Enter, Esc or 0; the wait itself does NOT exit the dock.
export function openingDockNext(phase,action){
 if(phase==='harbor-menu'&&action===2)return 'harbor-dock';
 if(phase==='harbor-dock-wait'&&action==='confirm')return 'harbor-dock';
 if(phase==='harbor-dock'){
  if(action===0||action===2)return 'harbor-dock';
  if(action===1)return 'harbor-dock-wait';
  if(action==='cancel')return 'harbor-menu';
 }
 throw new Error('Unsupported opening dock input');
}

export function advanceOpeningDock(stage,event,action){
 const proof=verifiedReturns.get(event);
 check(proof&&proof.stage===stage&&isVerifiedNewGameStage(stage)&&openingHarborAtRest(stage,proof));
 const service=event.phase==='harbor-menu'?event:proof.service;
 const source=dockSources.get(service?.options),harbor=stage.session.scenarioSeed.harbor;
 const counts=openingDockCounts(harbor);
 // No mutation or reordering at 251BE is possible in this empty branch.
 // Do not extend it to imported saves, reserved slots or a later fleet.
 check(source&&service.disabledMask===3&&harbor.activeShips===0&&
       counts?.stored===0&&counts.free===30&&counts.capacity===5);
 const phase=openingDockNext(event.phase,action);
 let next;
 if(phase==='harbor-menu'){
  // 2D291..2D2AD returns zero to 2D741 and rebuilds the parent menu.
  next={...service,messageId:0x38,lines:openingDockLines(source.back)};
 }else{
  const wait=phase==='harbor-dock-wait';
  const text=wait?source.none:source.empty+source.capacity.replace('%d',String(counts.capacity));
  next={...service,phase,options:source.options,disabledMask:0,title:source.title,
   stored:counts.stored,capacity:counts.capacity,messageId:wait?0x11b:0x115,
   lines:openingDockLines(text)};
 }
 Object.freeze(next);
 verifiedReturns.set(next,{...proof,service});
 verifiedReturns.delete(event);
 return next;
}

// MAIN 20500..2050A → A184: one 15-bit draw modulo 3 plus 2.
// The browser supplies entropy; it does not replay a historical random stream.
export function sampleOpeningVisitTicks(rng=Math.random){
 const draw=rng();
 check(Number.isFinite(draw)&&draw>=0&&draw<1);
 return 2+Math.floor(draw*32768)%3;
}

// The 2056C..20582 F8 route bypasses service; an actual menu cancel
// (1907C..1908D → 2D719, 2D73D → 20632) rejoins it. Only after
// 20639..2064D does the outer loop add the visit ticks (1FFBE). Prepare
// *one new* in-memory owner: no save slot, no old checkpoint, no departure.
export function prepareOpeningWalk(stage,event,{portAssets,portDoors,visitTicks}={}){
 const proof=verifiedReturns.get(event);
 check(proof&&proof.stage===stage&&isVerifiedNewGameStage(stage)&&
  proof.portAssets===portAssets&&proof.portDoors===portDoors&&
  openingHarborAtRest(stage,{portAssets,portDoors})&&event.door===3);
 const initial=stage.session,seed=initial.scenarioSeed;
 check(initial.heroId<2
  ?event.phase==='harbor-menu'&&event.pendingMarker===1&&verifiedMenus.has(event.options)
  :event.phase==='harbor-return'&&event.pendingMarker===null);
 check(seed.flags===0&&initial.fleet.count===0&&
  (initial.heroId===4)===Object.hasOwn(event,'bankWord'));
 const session={...initial,scenarioSeed:{...seed,flags:event.flags}};
 if(Object.hasOwn(event,'bankWord'))
  session.bankBalance=100*event.bankWord+seed.bankRemainder;
 const expected=openingReturnPosition(stage,portAssets);
 const runtime=new PortWalkingRuntime(session,portAssets,portDoors);
 runtime.insideBuilding=runtime.doors[3];
 runtime.stepParity=1;
 const exit=prepareNativeTownBuildingExit({session,runtime,assets:portAssets,kind:'visit',ticks:visitTicks});
 check(exit.allowed&&Object.keys(expected).every(k=>expected[k]===exit.updates.portState[k])&&
       commitNativeTownBuildingExit(exit));
 verifiedReturns.delete(event);
 return {session,runtime,visitTicks,inputs:[]};
}
