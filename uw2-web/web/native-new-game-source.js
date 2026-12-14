// Korean MAIN 1718bbbb… loads DATA1.LZW[15] at DS:0C30 (raw
// 1BEAA..1BECF). The whole 32,573-byte block also matches the initial
// data at MAIN raw 3B5E0. This source is NOT an empty KOUKAI save page.
// All offsets below are relative to this decompressed, immutable template.
import {decodeCString,parseKoreanPortTable,SAVE} from './binary.js';
import {prepareVerifiedOriginalWebFile} from './native-original-file.js';
import {validNativeCheckpointClock} from './native-checkpoint-integrity.js';
import {canStandAt} from './town.js';
import {originalSeaCameraOrigin} from './native-original-sea-camera.js';

const SIZE=32573, at=address=>address-0x0c30;
export const KOREAN_SEED_SHA256='18be9b40b22e9d3ced17437482b024a6fc61c5d6effbf757c409a58b353512d3';
export const KOREAN_DOORS_SHA256='6760ebc1cdb7356b3f6a66c67fed1a3e29eb3e357a9958ff698b4598774ad92a';
export const KOREAN_MESSAGES_SHA256='7003f3224195b791ff226999bd55c01e5ee95398aaedfbf1fa8f2ac8edcb6a2d';

// Keep derived dock counts outside the serialized first-walk state. Adding
// fields to that state would invalidate existing version-1 replay seals.
const dockCounts=new WeakMap();
export const openingDockCounts=harbor=>dockCounts.get(harbor);
function readDockCounts(b,port){
 // MAIN 2CCFC..2CDCD: AF4E redirects slots 10..39 away from the active
 // fleet. AF2E uses a separate 30-byte record for the mooring port.
 let stored=0,free=0;
 for(let i=10;i<40;i++){
  const status=b[at(0x5666)+9*i+8]&0x30;
  if(status===0x10){
   if(b[at(0x5210)+30*i+27]===(port|0x80))stored++;
  }else if(status!==0x20)free++;
 }
 return Object.freeze({stored,free,capacity:Math.min(5,stored+free)});
}

const verifiedProfiles=new WeakSet(),verifiedStages=new WeakSet();
export const isVerifiedNewGameStage=stage=>verifiedStages.has(stage);

export async function readVerifiedNewGameProfiles(block){
 const source=await prepareVerifiedOriginalWebFile(block,{
  expectedSha256:KOREAN_SEED_SHA256,maxBytes:SIZE
 });
 const profiles=parseNativeNewGameProfiles(source.copyBytes());
 verifiedProfiles.add(profiles);
 return profiles;
}

function requireSource(valid){
 if(!valid)throw new Error('Korean new-game source record mismatch');
}
function freezeRecord(record){
 if(record&&typeof record==='object'&&!Object.isFrozen(record)){
  for(const child of Object.values(record))freezeRecord(child);
  Object.freeze(record);
 }
 return record;
}

// Structural parser for source-layout tests. Browser admission always calls
// readVerifiedNewGameProfiles, never accepts another file's claimed hash.
export function parseNativeNewGameProfiles(block){
 requireSource(block instanceof Uint8Array&&block.length===SIZE);
 const b=Uint8Array.from(block),v=new DataView(b.buffer);
 const word=i=>v.getUint16(i,true);
 const text=(i,n)=>{
  const s=decodeCString(b,i,n).trim();
  requireSource(s&&!/[\u0000-\u001f\u007f\ufffd]/u.test(s));
  return s;
 };
 const timeTick=b[9],dateTime={
  year:1501+b[6],month:1+b[7],day:1+b[8],timeTick,
  hour:Math.floor(timeTick/3),minute:timeTick%3*20
 };
 requireSource(validNativeCheckpointClock(dateTime)&&b[10]===255&&b[11]===255);
 // The economic table has the same layout as a slot payload, but here
 // there is NO 0x97-byte slot directory, memo, owner index or save page.
 const catalog=parseKoreanPortTable(b.buffer,-SAVE.SLOT_DATA_BASE);
 return freezeRecord(Array.from({length:6},(_,heroId)=>{
  // 1AF96..1AFAB, AEEE, AF1E: the FULL +2C byte indexes a 133-byte
  // fleet. +26 is on that fleet, not the hero's experience field.
  const person=at(0x1242+heroId*50),fleetId=b[person+0x2c];
  const fleet=at(0x2db2+fleetId*133);
  requireSource(fleet+133<=at(0x5210)&&b[person+26]===heroId);
  const port=b[fleet+0x26],harbor=at(0x5f54+20*port);
  requireSource(port<100);
  const nation=b[harbor+19]&7,allegiance=b[person+49]&15;
  const camera=originalSeaCameraOrigin(word(fleet),word(fleet+2));
  requireSource(camera&&word(harbor)<2160&&word(harbor+2)<1080);
  // AF4E: all ten ship-instance selectors are empty BEFORE the event.
  // A non-empty fleet would require a different initialization route.
  for(let i=0;i<10;i++)requireSource(b[fleet+43+i*9+7]===255);
  // DE25..DE7E can replace the normal townspeople in a hostile port.
  // None of the six original starts take that branch.
  requireSource(nation>=6||!(b[at(0x1106)+32*nation+0x12+allegiance]&0x10));
  const ability=at(0x11e6+heroId*14);
  const firstName=text(person,13),lastName=text(person+13,13);
  // Only the unmodified first two standard harbor visits use this proof.
  // 17ED3 inspects the separate ten captain fields and the 30-person list;
  // 17D74 counts active fleet *status* bits, not merely assigned ship IDs.
  const any=(count,test)=>Array.from({length:count},(_,i)=>i).some(test);
  const harborProof=heroId<2?{
   emptyRoster:b.subarray(at(0x2d57),at(0x2d57)+30).every(id=>id===255),
   heroAboard:any(10,i=>b[at(0x5210)+30*i+27]===heroId),
   condition:b[person+43],
   capital:any(6,i=>b[at(0x1106)+32*i+10]===port),
   activeShips:Array.from({length:10},(_,i)=>b[fleet+43+9*i+8]&0x30)
     .filter(bits=>bits===0x10).length
  }:null;
  if(harborProof)dockCounts.set(harborProof,readDockCounts(b,port));
  return {
   heroId,heroName:firstName+' '+lastName,
   // Opening SNR gates use independent shared and personal selectors.
   // Keep both original name fields for the scenario formatter.
   scenarioSeed:{firstName,lastName,enabled:!!(b[0]&0x40),rank:b[ability+13],
    chapter:b[at(0xc60)],section:b[at(0xc61)],flags:v.getUint32(at(0xc62),true),
    sharedChapter:b[at(0xcea)],sharedSection:b[at(0xceb)],
    bankRemainder:b[at(0x1240)],sharedFlags:b[at(0xcee)],harbor:harborProof},
   age:b[person+42],abilities:Array.from(b.subarray(person+28,person+35)),
   introductionId:50+heroId, // 1B14F..1B15C, DS:AB9A[0..5]
   scenario:heroId+1, // 37574..37594 and 1B52A: SNRn.DAT/MES, EVENTn.DAT
   port,portName:text(harbor+4,15),portMeta:catalog[port].meta,
   portWorld:{x:word(harbor),y:word(harbor+2),nation},
   portFlags:b[harbor+19]|0x50, // 1B64D..1B65A
   fleetId,fleetFlags:b[fleet+41]|1, // 1B632..1B636
   fleetWorld:{x:word(fleet),y:word(fleet+2)},camera,
   fleet:{count:0,totalCrew:0,ships:[]},
   dateTime,dayFlags:b[at(0xc3c)],money:v.getUint32(at(0x123a),true),
   // 1C6E9 / 2DC63: signed hundreds and an independent remainder.
   bankBalance:v.getInt16(at(0x123e),true)*100+b[at(0x1240)],
   tradeFame:word(ability),pirateFame:word(ability+2),adventureFame:word(ability+4)
  };
 }));
}

const hold=Object.freeze({ready:false,reason:'NEW_GAME_SOURCE_TOWN_UNAVAILABLE'});
const clamp=v=>Math.min(72,Math.max(0,v));
const coordinate=n=>Number.isSafeInteger(n)&&n>=0&&n<=94;
export function stageNativeNewGamePort(profiles,heroId,{portAssets,portDoors}={}){
 if(!Number.isSafeInteger(heroId)||heroId<0||heroId>=6||
    !Array.isArray(profiles)||profiles.length!==6)return hold;
 const profile=profiles[heroId];
 if(!profile||profile.heroId!==heroId)return hold;
 const doors=portDoors?.[profile.port];
 if(!Array.isArray(doors)||doors.length!==12||
    ![0,1,2,3,4].every(i=>doors[i]?.id===i&&doors[i].present&&
      coordinate(doors[i].x)&&coordinate(doors[i].y)))return hold;
 // 1BF05, DEB6..DF48: C3B=FF. Read ZA_DAT record 3 itself,
 // NOT the ordinary post-building exit (+1) or a guessed map center.
 const {x:mapX,y:mapY}=doors[3],viewX=clamp(mapX-12),viewY=clamp(mapY-13);
 if(!portAssets?.maps?.[profile.port]||!portAssets.chipNo||!portAssets.walkBounds||
    !canStandAt(portAssets,profile.port,mapX,mapY))return hold;
 const portState={viewX,viewY,playerX:mapX-viewX,playerY:mapY-viewY,mapX,mapY};
 // DD97..DE25: four pairs; skip door 3, special handling for shipyard.
 const townActors=[];
 for(const [slot,id] of [0,1,2,4].entries()){
  const {x,y}=doors[id],shipyard=slot===2;
  if(!shipyard&&(x<2||x>92||y>93))return hold;
  townActors[slot]={slot,x:shipyard?x:x-2,y:shipyard?y:y+1,
   type:2,active:true,walker:true};
  townActors[slot+4]={slot:slot+4,x:shipyard?255:x+2,y:shipyard?255:y+1,
   type:slot,active:!shipyard,walker:false};
 }
 // This is the initial town paint, not permission to skip the unresolved
 // SNR prologue, spend money, move, or overwrite an active web checkpoint.
 const stage=freezeRecord({ready:true,phase:'before-scenario',originalNewGameReady:false,
  session:{...profile,portState,townActors}});
 if(verifiedProfiles.has(profiles))verifiedStages.add(stage);
 return stage;
}
