import {stateLabel,timeText,parsePolicy,makeAPI} from './ui-core.mjs';
const $=id=>document.getElementById(id),all=selector=>[...document.querySelectorAll(selector)],make=(name,text,cls)=>{const e=document.createElement(name);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
let session=null,view='requests',serial=0,armed=null,busy=false;
const request=makeAPI(fetch.bind(window),()=>session?.csrf),dialog=$('decision-dialog');
function notice(msg='',error=false){$('notice').classList.toggle('error',Boolean(error));$('notice').textContent=msg;}
function empty(tbody,n,msg){const row=make('tr'),td=make('td',msg,'empty');td.colSpan=n;row.append(td);tbody.replaceChildren(row);}
function reset(){
 serial++;session=null;armed=null;busy=false;if(dialog.open)dialog.close();$('auth').hidden=false;$('app').hidden=true;$('identity').hidden=true;
 $('account').textContent='';$('req-list').replaceChildren();$('audit-list').replaceChildren();$('result-count').textContent='';
 $('decision-summary').textContent='';$('decision-reason').textContent='';$('decision-error').textContent='';$('note').value='';
 $('exception-form').reset();$('exc-fields').disabled=true;$('exception-list').replaceChildren();excChange();$('policy-form').reset();$('policy-fields').disabled=true;$('password').value='';$('username').value='';$('username').focus();
}
function showError(e){if(e.status===401&&session)reset();notice(e.message,true);}
function enter(me){if(!me||!me.csrf||!['admin','manager'].includes(me.role))throw Error('관리자 계정 정보를 확인하지 못했습니다.');
 session=me;$('auth').hidden=true;$('app').hidden=false;$('identity').hidden=false;
 $('account').textContent=[me.username,me.role==='admin'?'관리자':'승인자',me.department].filter(Boolean).join(' · ');
 all('.admin-only').forEach(b=>b.hidden=me.role!=='admin');$('status-filter').value='pending';return switchTo('requests');}
function switchTo(next){if(!session||next!=='requests'&&session.role!=='admin')return;
 view=next;all('[data-view]').forEach(b=>b.dataset.view===next?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));
 for(const n of ['requests','policy','exceptions','audit'])$(n+'-view').hidden=n!==next;notice();return load();}
function cell(row,v,cls){const t=make('td',v,cls);row.append(t);return t;}
function drawRequests(items){
 const list=$('req-list');list.replaceChildren();$('result-count').textContent=(items.length===500?'최근 500건':items.length+'건');
 if(!items.length){empty(list,6,'이 상태의 신청이 없습니다.');return;}
 for(const r of items){
  const tr=make('tr'),person=cell(tr,r.employee_name||'—');person.append(make('span',r.department||'—','secondary'));
  const wd=cell(tr,r.work_date||'—');wd.append(make('span','접수 '+timeText(r.requested_at),'secondary'));
  const until=cell(tr,String(r.minutes??'—')+'분');until.append(make('span',timeText(r.approved_until||r.requested_until),'secondary'));
  cell(tr,r.reason||'—','why');const badge=cell(tr);badge.append(make('span',stateLabel(r.status),'pill '+(['pending','rejected','approved','expired'].includes(r.status)?r.status:'')));
  const action=cell(tr);
  if(r.status==='pending'){const btns=make('div',null,'btns');for(const [d,label] of [['approve','승인'],['reject','반려']]){const b=make('button',label,d==='reject'?'reject':'soft');b.type='button';b.setAttribute('aria-label',(r.employee_name||'직원')+' 신청 '+label);b.addEventListener('click',()=>review(r,d));btns.append(b);}action.append(btns);}
  else {action.append(make('span',r.decided_by||'—'));if(r.decision_note)action.append(make('span',r.decision_note,'secondary memo'));}
  list.append(tr);
 }
}
function renderPolicy(p){$('start').value=p.start;$('cutoff').value=p.cutoff;$('minutes').value=p.max_minutes;$('warnings').value=p.warning_minutes.join(', ');all('#weekday-inputs input').forEach(i=>i.checked=p.weekdays.includes(+i.value));$('policy-fields').disabled=false;}
const actionNames={approved:'연장 승인',rejected:'연장 반려',policy_updated:'근무 정책 변경',exception_created:'예외일 등록',exception_deleted:'예외일 삭제',user_created:'관리 계정 등록',device_registered:'단말 등록',device_revoked:'단말 해제',requested:'연장 신청',expired:'연장 신청 만료'};
function drawAudit(items){
 const el=$('audit-list');el.replaceChildren();if(!items.length){empty(el,5,'표시할 처리 기록이 없습니다.');return;}
 for(const x of items){const tr=make('tr');for(const val of [timeText(x.at),(x.actor==='system'&&x.action==='expired'?'시스템':x.actor==='local-admin'&&['user_created','device_registered','device_revoked'].includes(x.action)?'서버 관리자':x.actor),(Object.hasOwn(actionNames,x.action)?actionNames[x.action]:x.action),(x.action==='policy_updated'&&x.target==='policy'?'근무 정책':x.target),x.department])cell(tr,val||'—');el.append(tr);}
}
async function load(){
 if(!session)return;const n=++serial,k=view;
 if(k==='requests'){empty($('req-list'),6,'불러오는 중…');$('result-count').textContent='';}
 if(k==='exceptions'){$('exc-fields').disabled=true;empty($('exception-list'),5,'불러오는 중…');}if(k==='audit')empty($('audit-list'),5,'불러오는 중…');if(k==='policy')$('policy-fields').disabled=true;
 try{
  const data=await request(k==='requests'?'/requests?status='+encodeURIComponent($('status-filter').value):'/'+k);
  if(serial!==n||!session)return;
  if(k==='requests')drawRequests(data.items);else if(k==='exceptions'){drawExceptions(data.items);$('exc-fields').disabled=false;}else if(k==='audit')drawAudit(data.items);else renderPolicy(data);
 }catch(e){if(n!==serial)return;if(k==='exceptions')empty($('exception-list'),5,'예외일을 불러오지 못했습니다.');if(k==='requests')empty($('req-list'),6,'신청을 불러오지 못했습니다.');if(k==='audit')empty($('audit-list'),5,'기록을 불러오지 못했습니다.');showError(e);}
}
function excChange(){
 const group=$('exc-scope').value==='all',off=$('exc-type').value==='off';
 $('exc-person').hidden=group;$('exc-employee').disabled=group;$('exc-employee').required=!group;$('exc-time-box').hidden=off;$('exc-time').disabled=off;
}
for(const k of ['exc-type','exc-scope'])$(k).addEventListener('change',excChange);
function drawExceptions(items){const el=$('exception-list');el.replaceChildren();if(!items.length){empty(el,5,'등록된 예외일이 없습니다.');return;}
 for(const x of items){const row=make('tr');for(const v of [x.work_date,x.employee_id||'전사',x.workday?'근무일':'휴무일',x.workday?x.cutoff||'기본 퇴근 시각':'해당 없음'])cell(row,v);
 const box=cell(row),b=make('button','삭제','reject');b.type='button';b.setAttribute('aria-label',x.work_date+' '+(x.employee_id||'전사')+' 예외일 삭제');b.addEventListener('click',async()=>{if(session?.role!=='admin'||!window.confirm(x.work_date+' / '+(x.employee_id||'전사')+' 예외일을 삭제하고 기본 일정으로 되돌릴까요?'))return;b.disabled=true;
 try{await request('/exceptions/'+encodeURIComponent(x.id),'DELETE');notice('예외일을 삭제했습니다.');if(view==='exceptions')await load();}catch(e){showError(e);b.disabled=false;}});box.append(b);el.append(row);}
}
$('exception-form').addEventListener('submit',async e=>{e.preventDefault();if(session?.role!=='admin')return;
 const employee=$('exc-scope').value==='employee',workday=$('exc-type').value==='work';
 const body={work_date:$('exc-date').value,employee_id:employee?$('exc-employee').value.trim():null,workday,cutoff:workday?$('exc-time').value||null:null};
 if(employee&&!body.employee_id){notice('등록된 직원 ID를 입력하세요.',true);return;}
 if(!window.confirm(body.work_date+' / '+(body.employee_id||'전사')+'에 '+(workday?'근무일':'휴무일')+'을 등록할까요?'))return;
 $('exc-fields').disabled=true;try{await request('/exceptions','POST',body);$('exception-form').reset();excChange();notice('예외일을 등록했습니다.');if(view==='exceptions')await load();}
 catch(e){$('exc-fields').disabled=false;if(e.status===409)notice('같은 대상과 날짜에 이미 예외일이 등록되었습니다.',true);else showError(e);}
});
function review(r,d){if(!session||busy)return;armed={r,d};const label=d==='approve'?'승인':'반려';
 $('decision-title').textContent='연장 신청 '+label;$('decision-summary').textContent=(r.employee_name||'직원')+' · '+r.work_date+' · '+r.minutes+'분 연장 / 종료 예정 '+timeText(r.requested_until);
 $('decision-reason').textContent=r.reason||'사유 없음';$('decision-error').textContent='';$('note').value='';$('decision-ok').textContent=label+' 확정';dialog.showModal();$('decision-cancel').focus();}
dialog.addEventListener('close',()=>{armed=null;$('note').value='';});dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault()});
$('decision-cancel').addEventListener('click',()=>{if(!busy)dialog.close()});
$('decision-form').addEventListener('submit',async e=>{
 e.preventDefault();if(!armed||busy)return;const {r,d}=armed;busy=true;$('decision-ok').disabled=true;$('decision-cancel').disabled=true;
 try{await request('/requests/'+encodeURIComponent(String(r.id))+'/decision','POST',{decision:d,note:$('note').value.trim()});dialog.close();notice(d==='approve'?'연장 신청을 승인했습니다.':'연장 신청을 반려했습니다.');await load();}
 catch(err){if([401,403,404,409].includes(err.status)){dialog.close();showError(err);if(session)await load();}else $('decision-error').textContent=err.message;}
 finally{busy=false;$('decision-ok').disabled=false;$('decision-cancel').disabled=false;}
});
$('login-form').addEventListener('submit',async e=>{e.preventDefault();const b=e.currentTarget.querySelector('button');b.disabled=true;notice();try{const data=await request('/login','POST',{username:$('username').value.trim(),password:$('password').value});$('password').value='';await enter(data);}catch(err){$('password').value='';showError(err);$('password').focus();}finally{b.disabled=false;}});
$('logout').addEventListener('click',async()=>{const b=$('logout');b.disabled=true;try{await request('/logout','POST',{});reset();notice('로그아웃했습니다.');}catch(err){showError(err);}finally{b.disabled=false;}});
$('policy-form').addEventListener('submit',async e=>{e.preventDefault();if(session?.role!=='admin')return;try{
 const body=parsePolicy({start:$('start').value,cutoff:$('cutoff').value,weekdays:all('#weekday-inputs input:checked').map(i=>+i.value),max_minutes:$('minutes').value,warning_minutes:$('warnings').value});
 $('policy-fields').disabled=true;await request('/policy','PUT',body);notice('근무 정책을 저장했습니다.');if(view==='policy')await load();
 }catch(err){if(session?.role==='admin'&&view==='policy')$('policy-fields').disabled=false;showError(err);}});
for(const [i,d] of [...'월화수목금토일'].entries()){const label=make('label'),cb=make('input');cb.type='checkbox';cb.value=String(i+1);cb.setAttribute('aria-label',d+'요일');label.append(cb,document.createTextNode(d));$('weekday-inputs').append(label);}
all('[data-view]').forEach(b=>b.addEventListener('click',()=>switchTo(b.dataset.view)));
for(const [id,event] of [['refresh','click'],['audit-refresh','click'],['status-filter','change']])$(id).addEventListener(event,()=>{notice();load();});
(async()=>{try{await enter(await request('/me'));}catch(e){reset();if(e.status!==401)showError(e);}})();
