const labels=Object.freeze({pending:'대기',approved:'승인',rejected:'반려',expired:'만료'});
export const stateLabel=s=>typeof s==='string'&&Object.hasOwn(labels,s)?labels[s]:'알 수 없음';
const dc=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function timeText(v){if(!v)return '—';const d=new Date(v);return Number.isNaN(d.valueOf())?'—':dc.format(d)}
export function parsePolicy(raw){
 const time=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;
 const {start,cutoff}=raw; if(!time.test(start)||!time.test(cutoff)||start>=cutoff)throw Error('근무 시작은 같은 날의 퇴근 시각보다 빨라야 합니다.');
 const days=raw.weekdays;if(!Array.isArray(days)||!days.length||days.some(k=>!Number.isInteger(k)||k<1||k>7))throw Error('근무 요일을 하나 이상 선택하세요.');
 const max=Number(raw.max_minutes);if(!Number.isSafeInteger(max)||max<1||max>720)throw Error('최대 연장 시간은 1~720분으로 입력하세요.');
 const parts=String(raw.warning_minutes).split(',').map(s=>s.trim());if(!parts.length||parts.some(s=>!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)>120)||!parts.map(Number).includes(0))throw Error('알림 시점은 0~120분, 0을 포함해 입력하세요.');
 return {start,cutoff,weekdays:[...new Set(days)].sort((a,b)=>a-b),max_minutes:max,warning_minutes:[...new Set(parts.map(Number))].sort((a,b)=>b-a),timezone:'Asia/Seoul',enforce:false};
}
export function makeAPI(fetcher,token){
 return async(path,method='GET',body)=>{
  if(!path.startsWith('/')||path.startsWith('//')||path.includes('..')||path.includes('\\'))throw Error('잘못된 요청 경로입니다.');
  const headers={Accept:'application/json'};if(body!==undefined)headers['Content-Type']='application/json';
  const csrf=token();if(method!=='GET'&&csrf)headers['X-CSRF-Token']=csrf;
  let res;try{res=await fetcher('/api/admin'+path,{method,credentials:'same-origin',cache:'no-store',redirect:'error',headers,...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});}catch{throw Error('서버에 연결할 수 없습니다. 연결을 확인하고 새로고침하세요.')}
  if(res.ok){if(res.status===204)return {};try{return await res.json()}catch{throw Error('서버 응답을 읽을 수 없습니다. 새로고침해 주세요.')}}
  let data={};try{data=await res.json()}catch{}
  const defaults={400:'입력값을 확인하세요.',401:'로그인 정보가 올바르지 않거나 세션이 만료되었습니다.',403:'이 작업을 처리할 권한이 없거나 인증 확인이 필요합니다.',404:'신청을 찾을 수 없습니다.',409:'신청 상태가 변경되었습니다. 새로고침해 현재 상태를 확인하세요.',422:'입력값이 정책 범위를 벗어났습니다.',429:'요청이 많습니다. 잠시 후 다시 시도하세요.'};
  const detail=typeof data.message==='string'&&data.message.length<=220?data.message:'';
  throw Object.assign(Error((defaults[res.status]||'서버가 요청을 처리하지 못했습니다.')+(detail?' '+detail:'')),{status:res.status})
 };
}
