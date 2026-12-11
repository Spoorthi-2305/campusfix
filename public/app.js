const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const each=(a,f)=>a.map(f).join('');
const CATS=['Electrical','Plumbing','Furniture','Lab equipment','Cleanliness','Other'],STATUSES=['Reported','Assigned','In Progress','Resolved'];
const BADGE={Reported:'secondary',Assigned:'info','In Progress':'warning',Resolved:'success'},PRI={High:'danger',Medium:'warning',Low:'secondary'};
let feed=[],token=localStorage.token,user=JSON.parse(localStorage.user||'null'),socket,issues=[],staff=[],stats={byStatus:[],hot:[]},notifs=[],unread=0,filters={};

const toast=(m,t='dark')=>{const e=document.createElement('div');e.className=`toast show align-items-center text-bg-${t} border-0`;e.innerHTML=`<div class="toast-body">${esc(m)}</div>`;$('#toasts').append(e);setTimeout(()=>e.remove(),4000)};
const guard=fn=>async(...a)=>{try{await fn(...a)}catch(e){toast(e.message,'danger')}};
async function api(path,o={}){
  const h=token?{Authorization:'Bearer '+token}:{};
  if(o.body&&!(o.body instanceof FormData)){h['Content-Type']='application/json';o.body=JSON.stringify(o.body)}
  const r=await fetch('/api'+path,{...o,headers:h}),d=await r.json().catch(()=>({}));
  if(r.status===401&&token){logout();throw new Error(d.error)}
  if(!r.ok)throw new Error(d.error||'Something went wrong');
  return d;
}
function logout(){localStorage.clear();token=user=null;socket?.disconnect();landing()}

function landing(){
  $('#app').innerHTML=`<header class="land-nav"><span class="logo"><i class="mark"></i>CampusFix</span><button class="btn btn-success" data-go="login">Sign in</button></header>
  <section class="hero"><div><h1>Spot it. Report it. Watch it get fixed.</h1>
  <p>CampusFix is where students report broken lights, leaking taps and damaged benches, and see who is fixing each one and when.</p>
  <div class="d-flex gap-2 flex-wrap"><button class="btn btn-success btn-lg" data-go="login">Sign in</button><button class="btn btn-outline-light btn-lg" data-go="register">Create student account</button></div></div>
  <div class="ticket" aria-hidden="true"><div class="d-flex justify-content-between gap-2"><strong>#128 Electrical, Lab 3</strong><span class="pill">In Progress</span></div>
  <p class="mb-0 mt-2" style="color:var(--steel);font-size:1rem">The ceiling fan near the back bench has stopped working.</p>
  <ol class="trail"><li class="done">Reported</li><li class="done">Assigned to Electrician</li><li class="now">In Progress</li><li>Resolved</li></ol>
  <div class="note">Electrician: Replacing the capacitor today.</div></div></section><div class="stripe"></div>
  <section class="sec"><h2>From complaint to fixed in four steps</h2><ol class="steps">
  <li><b>Report</b><span>Pick a category, add the location and a photo if you have one.</span></li>
  <li><b>Assign</b><span>The admin sets a priority and picks the right staff member.</span></li>
  <li><b>Fix</b><span>Staff update the status and leave a note at each stage.</span></li>
  <li><b>Follow</b><span>You get an alert in the app, on your phone, and by SMS when it is assigned or resolved.</span></li></ol></section>
  <section class="sec pt-0"><h2>One place for everyone who keeps the campus running</h2><div class="roles">
  <div><b>Students</b><span>Report a problem in under a minute and track every issue you raised.</span></div>
  <div><b>Administrators</b><span>See all open issues, filter by place, and spot the spots that keep breaking.</span></div>
  <div><b>Maintenance staff</b><span>Get a clear list of your own jobs and update them from your phone.</span></div></div></section>
  <footer class="foot">CampusFix, Mini Project (BCS586), ATME College of Engineering, Mysore</footer>`;
  document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>authView(b.dataset.go));
}

function forgotView(token){
  const reset=!!token;
  $('#app').innerHTML=`<div class="auth-wrap"><div class="auth-card"><a href="#" id="home" class="small text-decoration-none">&larr; Back to sign in</a>
  <h2 class="mt-3 mb-1">${reset?'Choose a new password':'Forgot your password?'}</h2>
  <p class="text-muted">${reset?'Enter a new password for your student account.':'Enter your student email and we will send you a link to reset your password.'}</p>
  <form id="f">${reset?'<input class="form-control mb-3" type="password" name="password" placeholder="New password (6+ characters)" minlength="6" required>':'<input class="form-control mb-3" type="email" name="email" placeholder="Email" required>'}
  <button class="btn btn-success w-100">${reset?'Update password':'Send reset link'}</button></form>
  <p class="small text-muted mt-3 mb-0">Staff and administrators: ask the administrator to reset your password.</p></div></div>`;
  $('#home').onclick=e=>{e.preventDefault();history.replaceState(null,'',location.pathname);authView()};
  $('#f').onsubmit=guard(async e=>{e.preventDefault();const body=Object.fromEntries(new FormData(e.target));
    if(reset){await api('/reset',{method:'POST',body:{...body,token}});history.replaceState(null,'',location.pathname);authView();toast('Password updated. Please log in.','success')}
    else{await api('/forgot',{method:'POST',body});e.target.innerHTML='<p class="mb-0">If that email belongs to a student account, a reset link is on its way. It works for 30 minutes.</p>'}});
}

function authView(mode='login'){
  $('#app').innerHTML=`<div class="auth-wrap"><div class="auth-card"><a href="#" id="home" class="small text-decoration-none">&larr; Back to home</a><h2 class="mt-3 mb-1">${mode==='login'?'Welcome back':'Create your account'}</h2>
  <p class="text-muted">${mode==='login'?'Log in to report or track campus issues.':'Students can register here. Staff and admin accounts are issued by the college.'}</p>
  <form id="f">
  ${mode==='register'?'<input class="form-control mb-2" name="name" placeholder="Full name" required><input class="form-control mb-2" name="phone" placeholder="Mobile number (optional, for SMS)">':''}
  <input class="form-control mb-2" type="email" name="email" placeholder="Email" required>
  <input class="form-control mb-3" type="password" name="password" placeholder="Password (6+ characters)" minlength="6" required>
  <button class="btn btn-success w-100">${mode==='login'?'Log in':'Create student account'}</button></form>
  ${mode==='login'?'<p class="small text-center mt-3 mb-0"><a href="#" id="fp">Forgot password?</a></p>':''}<p class="small text-center mt-2 mb-0"><a href="#" id="sw">${mode==='login'?'New student? Create an account':'Have an account? Log in'}</a></p></div></div>`;
  $('#home').onclick=e=>{e.preventDefault();landing()};
  if($('#fp'))$('#fp').onclick=e=>{e.preventDefault();forgotView()};
  $('#sw').onclick=e=>{e.preventDefault();authView(mode==='login'?'register':'login')};
  $('#f').onsubmit=guard(async e=>{e.preventDefault();
    const d=await api('/'+mode,{method:'POST',body:Object.fromEntries(new FormData(e.target))});
    token=d.token;user=d.user;localStorage.token=token;localStorage.user=JSON.stringify(user);start()});
}

function paintBell(){
  const b=$('#badge');if(!b)return;b.textContent=unread;b.classList.toggle('d-none',!unread);
  $('#nlist').innerHTML=each(notifs,n=>`<div class="p-2 border-bottom small ${n.is_read?'text-muted':'fw-semibold bg-light'}">${esc(n.message)}<div class="text-muted fw-normal">${new Date(n.created_at).toLocaleString()}</div></div>`)||'<div class="p-3 small text-muted">No notifications yet</div>';
}
async function loadNotifs(){const [l,c]=await Promise.all([api('/notifications'),api('/notifications/unread-count')]);notifs=l;unread=c.count;paintBell()}

const badge=(t,c)=>`<span class="badge text-bg-${c}">${esc(t)}</span>`;
const thumb=i=>i.image?`<a href="/uploads/${esc(i.image)}" target="_blank"><img src="/uploads/${esc(i.image)}" alt="Issue photo" class="rounded mt-2" style="height:60px"></a>`:'';
const opts=a=>each(a,x=>`<option>${x}</option>`);
const overdue=i=>i.escalation_level>0&&i.status!=='Resolved'?`<div class="mb-1">${badge(i.escalation_level>1?'Escalated: taking longer than expected':'Overdue',i.escalation_level>1?'danger':'warning')}</div>`:'';

const urlB64=s=>{const p='='.repeat((4-s.length%4)%4),b=(s+p).replace(/-/g,'+').replace(/_/g,'/'),r=atob(b);return Uint8Array.from([...r].map(c=>c.charCodeAt(0)))};
async function enablePush(){
  if(!window.isSecureContext||!('serviceWorker' in navigator)||!('PushManager' in window))throw new Error('Push needs HTTPS (or localhost) and a supported browser. On iPhone, add the site to your Home Screen first.');
  const {key}=await api('/push/key');if(!key)throw new Error('Push is not set up on the server yet');
  if(await Notification.requestPermission()!=='granted')throw new Error('Notifications are blocked. Allow them in your browser settings.');
  const reg=await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;
  const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:urlB64(key)});
  await api('/push/subscribe',{method:'POST',body:sub.toJSON()});toast('Phone alerts enabled on this device','success');
}
function shell(){
  $('#app').innerHTML=`<nav class="navbar topbar mb-4"><div class="container"><span class="navbar-brand logo"><i class="mark"></i>CampusFix</span>
  <div class="d-flex align-items-center gap-3"><div class="dropdown"><button class="btn btn-light position-relative" aria-label="Notifications" data-bs-toggle="dropdown" data-bs-auto-close="outside">&#128276;<span id="badge" class="badge bg-danger rounded-pill position-absolute top-0 start-100 translate-middle d-none"></span></button>
  <div class="dropdown-menu dropdown-menu-end p-0" style="width:340px"><div class="d-flex justify-content-between p-2 border-bottom"><strong>Notifications</strong><a href="#" id="readall" class="small">Mark all as read</a></div><div id="nlist" style="max-height:320px;overflow:auto"></div></div></div>
  <div class="dropdown"><button class="btn btn-light" data-bs-toggle="dropdown" data-bs-auto-close="outside">&#9881; Settings</button>
  <div class="dropdown-menu dropdown-menu-end p-3" style="width:300px"><button id="pushbtn" class="btn btn-success btn-sm w-100 mb-3">Enable alerts on this device</button>
  <label class="small" for="ph">Mobile number for SMS (optional)</label><div class="input-group input-group-sm"><input id="ph" class="form-control" placeholder="10-digit number"><button id="phsave" class="btn btn-outline-success">Save</button></div>
  <div class="form-text">SMS is sent when an issue is assigned or resolved.</div><button id="testalert" class="btn btn-outline-success btn-sm w-100 mt-3">Send me a test alert</button><hr class="my-3"><button id="pwopen" class="btn btn-outline-success btn-sm w-100">Change password</button></div></div>
  <span class="small text-muted d-none d-sm-inline">${esc(user.name)} (${user.role})</span><button class="btn btn-outline-secondary btn-sm" id="out">Log out</button></div></div></nav><div class="container pb-5" id="main"></div>
  <div class="modal fade" id="pwm" tabindex="-1"><div class="modal-dialog"><form class="modal-content" id="pwf"><div class="modal-header"><h5 class="modal-title">Change password</h5><button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
  <div class="modal-body"><input class="form-control mb-2" type="password" name="currentPassword" placeholder="Current password" required><input class="form-control" type="password" name="newPassword" placeholder="New password (6+ characters)" minlength="6" required></div>
  <div class="modal-footer"><button class="btn btn-success">Update password</button></div></form></div></div>`;
  $('#out').onclick=logout;
  $('#pwopen').onclick=()=>new bootstrap.Modal($('#pwm')).show();
  $('#testalert').onclick=guard(async()=>{const r=await api('/test-alert',{method:'POST'});
    toast([!r.pushOn?'Push: not set up on the server':r.devices?'Push: sent to '+r.devices+' device(s)':'Push: no device registered, tap Enable alerts on this device first',
      !r.smsOn?'SMS: not set up on the server':!r.hasPhone?'SMS: save your mobile number first':'SMS: sent, check your phone'].join('. '))});
  $('#pwf').onsubmit=guard(async e=>{e.preventDefault();await api('/password',{method:'PATCH',body:Object.fromEntries(new FormData(e.target))});bootstrap.Modal.getInstance($('#pwm')).hide();e.target.reset();toast('Password updated','success')});
  $('#pushbtn').onclick=guard(enablePush);
  $('#phsave').onclick=guard(async()=>{const d=await api('/phone',{method:'PATCH',body:{phone:$('#ph').value}});$('#ph').value=d.phone;toast(d.phone?'Mobile number saved':'Mobile number removed','success')});
  api('/me').then(m=>{$('#ph').value=m.phone}).catch(()=>{});
  $('#readall').onclick=guard(async e=>{e.preventDefault();await api('/notifications/read-all',{method:'PATCH'});notifs.forEach(n=>n.is_read=1);unread=0;paintBell()});
  const M=$('#main');
  if(user.role==='student'){
    M.innerHTML=`<div class="row g-4"><div class="col-lg-4"><div class="card shadow-sm"><div class="card-body"><h5>Report an issue</h5><form id="rf">
    <select class="form-select mb-2" name="category">${opts(CATS)}</select>
    <input class="form-control mb-2" name="location" placeholder="Location, e.g. Block A, Room 203" required><div id="dup" class="d-none alert alert-warning small py-2"></div>
    <textarea class="form-control mb-2" name="description" rows="3" placeholder="What is wrong?" required></textarea>
    <input class="form-control mb-3" type="file" name="image" accept="image/jpeg,image/png,image/webp">
    <button class="btn btn-success w-100">Report issue</button></form></div></div></div>
    <div class="col-lg-8"><ul class="nav nav-pills mb-3"><li class="nav-item"><button class="nav-link active" data-stab="mine">My issues</button></li><li class="nav-item"><button class="nav-link" data-stab="feed">Campus issues</button></li></ul>
    <div id="tab-mine"><div id="list"></div></div>
    <div id="tab-feed" class="d-none"><p class="text-muted small">Check here before you report. If your problem is already listed, tap "I have this problem too" instead of reporting it again.</p>
    <div class="row g-2 mb-3"><div class="col-sm-5"><input id="fsq" class="form-control" placeholder="Search location or description"></div>
    <div class="col-sm-4"><select id="fsc" class="form-select"><option value="">All categories</option>${opts(CATS)}</select></div>
    <div class="col-sm-3"><select id="fss" class="form-select"><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select></div></div>
    <div id="feedlist"></div></div></div></div>`;
    $('#rf').onsubmit=guard(async e=>{e.preventDefault();const f=e.target;
      const d=await api('/issues',{method:'POST',body:new FormData(f)});toast(`Issue #${d.id} reported`,'success');f.reset();$('#dup').classList.add('d-none');await refresh()});
    const showTab=t=>{document.querySelectorAll('[data-stab]').forEach(x=>x.classList.toggle('active',x.dataset.stab===t));$('#tab-mine').classList.toggle('d-none',t!=='mine');$('#tab-feed').classList.toggle('d-none',t!=='feed')};
    document.querySelectorAll('[data-stab]').forEach(b=>b.onclick=()=>showTab(b.dataset.stab));
    ['fsq','fsc','fss'].forEach(id=>$('#'+id).oninput=renderFeed);
    const rf=$('#rf'),box=$('#dup'),hint=()=>{
      const loc=rf.elements.location.value.trim().toLowerCase(),cat=rf.elements.category.value;
      const m=loc.length<3?[]:feed.filter(i=>i.status!=='Resolved'&&(i.location.toLowerCase().includes(loc)||loc.includes(i.location.toLowerCase()))).sort((a,b)=>(b.category===cat)-(a.category===cat)).slice(0,3);
      box.classList.toggle('d-none',!m.length);
      box.innerHTML=m.length?'<strong>Already reported near this location?</strong>'+each(m,i=>`<div class="mt-1">#${i.id} ${esc(i.category)}, ${esc(i.location)}: ${esc(i.description.slice(0,70))}</div>`)+'<a href="#" data-sw="1">See these in Campus issues</a>':''};
    rf.elements.location.oninput=hint;rf.elements.category.onchange=hint;
    box.onclick=e=>{if(e.target.dataset.sw){e.preventDefault();$('#fsq').value=rf.elements.location.value;showTab('feed');renderFeed()}};
  }else if(user.role==='admin'){
    M.innerHTML=`<ul class="nav nav-pills mb-3"><li class="nav-item"><button class="nav-link active" data-tab="issues">Issues</button></li><li class="nav-item"><button class="nav-link" data-tab="staff">Manage staff</button></li></ul>
    <div id="tab-issues"><div class="row g-3 mb-2" id="stats"></div><div class="row g-2 mb-3">
    <div class="col-md-3"><select id="fs" class="form-select"><option value="">All statuses</option>${opts(STATUSES)}</select></div>
    <div class="col-md-3"><select id="fc" class="form-select"><option value="">All categories</option>${opts(CATS)}</select></div>
    <div class="col-md-6"><input id="fq" class="form-control" placeholder="Search location or description"></div></div><div id="list"></div></div>
    <div id="tab-staff" class="d-none"><div class="row g-4"><div class="col-lg-4"><div class="card"><div class="card-body"><h5>Add staff member</h5><form id="sf">
    <input class="form-control mb-2" name="name" placeholder="Full name or role, e.g. Electrician" required>
    <input class="form-control mb-2" type="email" name="email" placeholder="Email" required>
    <select class="form-select mb-2" name="skill">${opts(CATS)}</select>
    <input class="form-control mb-3" name="password" placeholder="Temporary password (6+ characters)" minlength="6" required>
    <button class="btn btn-success w-100">Add staff member</button></form></div></div></div>
    <div class="col-lg-8"><h5>Staff</h5><div id="stafflist"></div></div></div></div>`;
    [['fs','status'],['fc','category'],['fq','q']].forEach(([id,k])=>$('#'+id).oninput=guard(async e=>{filters[k]=e.target.value;if(!e.target.value)delete filters[k];await refresh()}));
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
      document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x===b));
      $('#tab-issues').classList.toggle('d-none',b.dataset.tab!=='issues');$('#tab-staff').classList.toggle('d-none',b.dataset.tab!=='staff')});
    $('#sf').onsubmit=guard(async e=>{e.preventDefault();const f=e.target;await api('/staff',{method:'POST',body:Object.fromEntries(new FormData(f))});toast('Staff member added','success');f.reset();staff=await api('/staff');view()});
  }else M.innerHTML='<h5>My assigned issues</h5><div id="list"></div>';
  M.onclick=guard(async e=>{
    const b=e.target.closest('button[data-act]');if(!b)return;
    const row=b.closest('[data-id]'),id=row.dataset.id,v=n=>row.querySelector(`[name=${n}]`).value;
    if(b.dataset.act==='vote'){await api(`/issues/${id}/vote`,{method:'POST'});return refresh()}
    if(b.dataset.act==='resetpw'){const pw=prompt('New temporary password for '+row.dataset.name+' (6+ characters)');if(!pw)return;await api(`/staff/${id}/password`,{method:'PATCH',body:{password:pw}});return toast('Password reset','success')}
    if(b.dataset.act==='rmstaff'){if(!confirm('Remove '+row.dataset.name+'?'))return;await api(`/staff/${id}`,{method:'DELETE'});staff=await api('/staff');toast('Staff member removed','success');return view()}
    if(b.dataset.act==='assign'){await api(`/issues/${id}/assign`,{method:'PATCH',body:{staffId:v('staff'),priority:v('priority')}});toast('Issue assigned','success')}
    else{await api(`/issues/${id}/status`,{method:'PATCH',body:{status:v('status'),remarks:v('remarks')}});toast('Status updated','success')}
    await refresh();
  });
  paintBell();
}

const card=(i,extra='')=>`<div class="card issue st-${i.status.replace(' ','')} mb-3" data-id="${i.id}"><div class="card-body"><div class="d-flex justify-content-between"><strong>#${i.id} ${esc(i.category)}, ${esc(i.location)}</strong>${badge(i.status,BADGE[i.status])}</div>
<p class="mb-1 mt-2">${esc(i.description)}</p>${overdue(i)}<div class="small text-muted">${i.staff_name?'Handled by '+esc(i.staff_name)+'. ':''}${i.remark&&i.status!=='Reported'?'Latest note: '+esc(i.remark):''}</div>${thumb(i)}${extra}</div></div>`;

function view(){
  const L=$('#list');if(!L)return;
  if(user.role==='student')L.innerHTML=each(issues,i=>card(i))||'<p class="text-muted">You have not reported any issues yet. Use the form to report one.</p>';
  else if(user.role==='staff')L.innerHTML=each(issues,i=>card(i,`<div class="d-flex gap-2 mt-3 flex-wrap"><select name="status" class="form-select w-auto">${each(STATUSES,s=>`<option ${s===i.status?'selected':''}>${s}</option>`)}</select><input name="remarks" class="form-control w-auto flex-grow-1" placeholder="Remarks on the work done"><button data-act="status" class="btn btn-success">Update status</button></div>`))||'<p class="text-muted">No issues are assigned to you.</p>';
  else{
    const n=Object.fromEntries(stats.byStatus.map(x=>[x.status,x.n]));
    $('#stafflist').innerHTML=each(staff,s=>`<div class="card mb-2" data-id="${s.id}" data-name="${esc(s.name)}"><div class="card-body py-2 d-flex justify-content-between align-items-center flex-wrap gap-2"><div><strong>${esc(s.name)}</strong><div class="small text-muted">${esc(s.email)}${s.skill?', '+esc(s.skill):''}</div></div><div class="d-flex gap-2"><button data-act="resetpw" class="btn btn-sm btn-outline-success">Reset password</button><button data-act="rmstaff" class="btn btn-sm btn-outline-danger">Remove</button></div></div></div>`)||'<p class="text-muted">No staff yet. Add one using the form.</p>';
    $('#stats').innerHTML=each(STATUSES,s=>`<div class="col-6 col-md-3"><div class="stat s-${s.replace(' ','')}"><div class="small">${s}</div><div class="num">${n[s]||0}</div></div></div>`)+
      `<div class="col-12 small">${stats.overdue?`<span class="badge text-bg-danger">${stats.overdue} overdue</span> `:''}<span class="text-muted">${stats.sla?`SLA targets: High ${stats.sla.High}h, Medium ${stats.sla.Medium}h, Low ${stats.sla.Low}h.`:''} Overdue issues are escalated automatically.</span></div><div class="col-12 small text-muted">Most reported locations: ${each(stats.hot,(h,k)=>(k?', ':'')+esc(h.location)+' ('+h.n+')')||'none yet'}</div>`;
    L.innerHTML=issues.length?`<div class="table-responsive"><table class="table align-middle bg-white shadow-sm"><thead><tr><th>#</th><th>Issue</th><th>Priority</th><th>Status</th><th>Assign</th></tr></thead><tbody>${each(issues,i=>`<tr data-id="${i.id}"><td>${i.id}</td>
    <td><strong>${esc(i.category)}</strong>, ${esc(i.location)}<div class="small text-muted">${esc(i.description)} (by ${esc(i.student_name)})</div>${i.votes?`<div class="small"><span class="badge text-bg-warning">${i.votes} more affected</span></div>`:''}${thumb(i)}</td>
    <td>${badge(i.priority,PRI[i.priority])}</td><td>${badge(i.status,BADGE[i.status])}${overdue(i)}<div class="small text-muted">${esc(i.staff_name||'')}</div></td>
    <td>${i.status==='Resolved'?'':`<div class="d-flex gap-1 flex-wrap"><select name="staff" class="form-select form-select-sm w-auto">${each(staff,s=>`<option value="${s.id}" ${s.id===i.assigned_to?'selected':''}>${esc(s.name)}</option>`)}</select><select name="priority" class="form-select form-select-sm w-auto">${each(['High','Medium','Low'],p=>`<option ${p===i.priority?'selected':''}>${p}</option>`)}</select><button data-act="assign" class="btn btn-sm btn-success">Assign</button></div>`}</td></tr>`)}</tbody></table></div>`:'<p class="text-muted">No issues match these filters.</p>';
  }
}
function renderFeed(){
  const el=$('#feedlist');if(!el)return;
  const t=$('#fsq').value.toLowerCase(),c=$('#fsc').value,sc=$('#fss').value;
  const l=feed.filter(i=>(!c||i.category===c)&&(sc==='all'||(sc==='open')===(i.status!=='Resolved'))&&(!t||(i.location+' '+i.description).toLowerCase().includes(t)));
  el.innerHTML=each(l,i=>`<div class="card issue st-${i.status.replace(' ','')} mb-3" data-id="${i.id}"><div class="card-body"><div class="d-flex justify-content-between"><strong>#${i.id} ${esc(i.category)}, ${esc(i.location)}</strong>${badge(i.status,BADGE[i.status])}</div>
  <p class="mb-1 mt-2">${esc(i.description)}</p>${thumb(i)}
  <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-2"><span class="small text-muted">${i.votes} ${i.votes==1?'student has':'students have'} confirmed this, reported ${new Date(i.created_at).toLocaleDateString()}</span>
  ${i.mine?'<span class="badge text-bg-light">Your report</span>':i.status==='Resolved'?'':`<button data-act="vote" class="btn btn-sm ${i.voted?'btn-success':'btn-outline-success'}">${i.voted?'You confirmed this':'I have this problem too'}</button>`}</div></div></div>`)||'<p class="text-muted">No matching issues. If your problem is not listed, report it using the form.</p>';
}
async function refresh(){
  issues=await api('/issues'+(user.role==='admin'?'?'+new URLSearchParams(filters):''));
  if(user.role==='admin'){if(!staff.length)staff=await api('/staff');stats=await api('/stats')}
  if(user.role==='student'){feed=await api('/feed');renderFeed()}
  view();
}
function start(){
  socket?.disconnect();socket=io({auth:{token}});
  socket.on('connect',guard(loadNotifs));
  socket.on('notification',n=>{notifs.unshift(n);unread++;paintBell();toast(n.message,'success');guard(refresh)()});
  shell();guard(refresh)();
}
const rt=(location.hash.match(/^#reset=([a-f0-9]{64})$/)||[])[1];
if(rt)forgotView(rt);else token&&user?start():landing();
