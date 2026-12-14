// Independent first-port checkpoints. Persist only inputs, the chosen
// protagonist, the one visit draw and a digest; never a save-slot index,
// portrait, script, name, position, wallet, fleet or mutable world object.
import {stageNativeNewGamePort,isVerifiedNewGameStage} from './native-new-game-source.js';
import {readVerifiedOpeningHarbor,advanceVerifiedOpeningHarbor,
 prepareOpeningService,prepareOpeningWalk} from './native-new-game-harbor.js';
import {prepareNativeTownMovement,commitNativeTownMovement} from './native-town-movement.js';
import {sha256Hex} from './native-sha256.js';

const directions=['up','right','down','left'];
// Every decision in PortWalkingRuntime.advanceActors is floor(draw*N),
// with N=10,4,3. Their 60 equal subdivisions reproduce all three choices.
const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwx';
const limit=8192;
const requireValid=ok=>{if(!ok)throw new Error('Invalid first-port checkpoint');};
export function openingCheckpointKey(heroId){
 requireValid(Number.isInteger(heroId)&&heroId>=0&&heroId<6);
 return 'uw2-web-opening-walk-v1-'+heroId;
}

export function recordOpeningMove(walk,direction,rng=Math.random){
 const index=directions.indexOf(direction);
 if(index<0||!walk?.runtime||!walk.session?.scenarioSeed||walk.session.index!==undefined||
   walk.session.raw!==undefined)return false;
 const {runtime,session}=walk;
 let entry=String(index);
 const sample=()=>{
  const n=rng();
  requireValid(Number.isFinite(n)&&n>=0&&n<1&&entry.length<=16);
  const bin=Math.floor(n*60);
  entry+=alphabet[bin];
  return (bin+0.5)/60;
 };
 const step=prepareNativeTownMovement({session,runtime,assets:runtime.portAssets,direction,rng:sample});
 // Do not journal or enter a door, dialogue or unverified action.
 if(!step.allowed||step.fields.insideBuilding||step.fields.talk||step.fields.dialogueActor||
    step.movement.unverifiedMessage||!commitNativeTownMovement(step))return false;
 if(walk.inputs?.length<limit)walk.inputs.push(entry);
 else walk.inputs=null; // Walking may continue. Never save a truncated route.
 return true;
}

function routeFor(heroId,visitTicks,inputs){
 openingCheckpointKey(heroId);
 requireValid(Number.isInteger(visitTicks)&&visitTicks>=2&&visitTicks<=4&&
   Array.isArray(inputs)&&inputs.length<=limit&&inputs.every(t=>typeof t==='string'&&
    t.length<=17&&/^[0-3][0-9A-Za-x]*$/.test(t)));
 return {version:1,heroId,visitTicks,inputs:inputs.slice()};
}
export function readOpeningRoute(raw,heroId){
 requireValid(typeof raw==='string'&&raw.length<=170000);
 const data=JSON.parse(raw);
 requireValid(data?.heroId===heroId&&typeof data.seal==='string'&&/^[0-9a-f]{64}$/.test(data.seal));
 const route=routeFor(heroId,data.visitTicks,data.inputs);
 requireValid(raw===JSON.stringify({...route,seal:data.seal}));
 return {route,seal:data.seal};
}

function witness(walk){
 requireValid(walk?.runtime?.slot===walk?.session&&walk?.session?.scenarioSeed&&
   walk.runtime.insideBuilding===null&&!walk.runtime.talk&&!walk.runtime.dialogueActor);
 return JSON.stringify([walk.session,walk.runtime.snapshot()]);
}
async function replay(route,sources){
 const {profiles,menu,portAssets,portDoors}=sources;
 const stage=stageNativeNewGamePort(profiles,route.heroId,{portAssets,portDoors});
 requireValid(isVerifiedNewGameStage(stage));
 let event=await readVerifiedOpeningHarbor(stage,sources);
 // Follow the actual pinned story. Only uninterrupted opening C7s and
 // the verified normal-service cancellation or F8 return are supported.
 let pages=0;
 while(event.phase==='harbor-first-wait'||event.phase==='harbor-next-wait'){
  requireValid(++pages<=9);
  event=advanceVerifiedOpeningHarbor(stage,event);
 }
 if(event.phase==='harbor-service')event=prepareOpeningService(stage,event,menu);
 const walk=prepareOpeningWalk(stage,event,{portAssets,portDoors,visitTicks:route.visitTicks});
 for(let i=0;i<route.inputs.length;i++){
  const entry=route.inputs[i];
  let p=1;
  const rng=()=>{
   const bin=alphabet.indexOf(entry[p++]);
   requireValid(bin>=0);
   return (bin+0.5)/60;
  };
  requireValid(recordOpeningMove(walk,directions[Number(entry[0])],rng)&&
   p===entry.length&&walk.inputs[i]===entry);
  if(i%128===127)await new Promise(resolve=>setTimeout(resolve,0));
 }
 const state=witness(walk);
 const seal=await sha256Hex(new TextEncoder().encode(JSON.stringify([route,state])));
 return {stage,event,walk,state,seal};
}

export async function saveOpeningCheckpoint({storage,heroId,walk,sources,current=()=>true}){
 const key=openingCheckpointKey(heroId),previous=storage.getItem(key);
 const before=witness(walk);
 requireValid(walk.session.heroId===heroId&&current());
 const route=routeFor(heroId,walk.visitTicks,walk.inputs);
 // Check both the snapshot and the live owner again after asynchronous
 // reads. One atomic write, no pointer changes and no legacy slot fallback.
 const {state,seal}=await replay(route,sources);
 requireValid(state===before&&witness(walk)===before&&walk.visitTicks===route.visitTicks&&
  JSON.stringify(walk.inputs)===JSON.stringify(route.inputs)&&current()&&storage.getItem(key)===previous);
 storage.setItem(key,JSON.stringify({...route,seal}));
}

export async function loadOpeningCheckpoint({storage,heroId,sources,current=()=>true}){
 const key=openingCheckpointKey(heroId),raw=storage.getItem(key);
 const {route,seal}=readOpeningRoute(raw,heroId);
 requireValid(current());
 const restored=await replay(route,sources);
 requireValid(restored.seal===seal&&current()&&storage.getItem(key)===raw);
 return {stage:restored.stage,event:restored.event,walk:restored.walk};
}
