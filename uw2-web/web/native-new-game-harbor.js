// One original interaction, not a save session or an automatic prologue.
// Evidence: Korean MAIN 1718bbbb… (file offsets below). No game text,
// portraits or script payloads are bundled. Fetch only this protagonist's
// original records when the player actually tries to enter the harbor.
import {prepareVerifiedOriginalWebFile} from './native-original-file.js';
import {sha256Hex} from './native-sha256.js';
import {canStandAt} from './town.js';

const files={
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

// Only the side-effect-free path to the FIRST wait is supported. Stop
// on an unknown record rather than skipping one or scanning for dialogue.
export function firstDoorWait({section,offset,limit},flags){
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
 const event=firstDoorWait(parseOpeningDoor(story,s.port,false),seed.flags);
 const text=readOpeningMessage(mes,event.messageId,seed);
 return Object.freeze({...event,text,door:3,phase:'harbor-first-wait'});
}
