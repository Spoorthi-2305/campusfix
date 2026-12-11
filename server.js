require('dotenv').config();
const express=require('express'),http=require('http'),fs=require('fs');
const mysql=require('mysql2/promise'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),multer=require('multer');
const {Server}=require('socket.io');
const webpush=require('web-push'),crypto=require('crypto');
const app=express(),server=http.createServer(app),io=new Server(server);
const db=mysql.createPool({allowPublicKeyRetrieval:true,host:process.env.DB_HOST||'localhost',port:+process.env.DB_PORT||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASS||'',database:process.env.DB_NAME||'campusfix'});
const SECRET=process.env.JWT_SECRET||'change-me';
const STATUSES=['Reported','Assigned','In Progress','Resolved'],PRIORITIES=['Low','Medium','High'];
const EXT={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp'};
const UPLOADS=process.env.UPLOAD_DIR||'uploads';fs.mkdirSync(UPLOADS,{recursive:true});
const upload=multer({storage:multer.diskStorage({destination:UPLOADS,filename:(q,f,cb)=>cb(null,Date.now()+'-'+Math.floor(Math.random()*1e6)+EXT[f.mimetype])}),limits:{fileSize:5e6},fileFilter:(q,f,cb)=>cb(null,!!EXT[f.mimetype])});
app.set('trust proxy',1);app.use(express.json());app.use(express.static('public'));app.use('/uploads',express.static(UPLOADS));

const wrap=fn=>(q,s)=>fn(q,s).catch(e=>{console.error(e);s.status(500).json({error:'Server error'})});
const auth=(...roles)=>(q,s,next)=>{
  try{q.user=jwt.verify((q.headers.authorization||'').slice(7),SECRET)}catch{return s.status(401).json({error:'Please log in again'})}
  if(roles.length&&!roles.includes(q.user.role))return s.status(403).json({error:'Not allowed'});next()};
const sign=u=>jwt.sign({id:u.id,role:u.role,name:u.name},SECRET,{expiresIn:'8h'});

// ---- Phone alerts: Web Push + SMS (Twilio) ----
const PUSH=process.env.VAPID_PUBLIC&&process.env.VAPID_PRIVATE;
if(PUSH)webpush.setVapidDetails('mailto:'+(process.env.VAPID_EMAIL||'admin@campusfix.com'),process.env.VAPID_PUBLIC,process.env.VAPID_PRIVATE);
const SMS_ON=process.env.TWILIO_SID&&process.env.TWILIO_TOKEN&&process.env.TWILIO_FROM;
const SMS_TYPES=['ISSUE_ASSIGNED','ISSUE_RESOLVED','ISSUE_ESCALATED'];   // SMS only for important events
const normPhone=p=>{const d=String(p||'').replace(/[^\d+]/g,'');if(/^\d{10}$/.test(d))return '+91'+d;if(/^91\d{10}$/.test(d))return '+'+d;return /^\+\d{8,15}$/.test(d)?d:null};
async function sendSms(to,body){
  const {TWILIO_SID:sid,TWILIO_TOKEN:tok,TWILIO_FROM:from}=process.env;
  const r=await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,{method:'POST',headers:{Authorization:'Basic '+Buffer.from(sid+':'+tok).toString('base64')},body:new URLSearchParams({To:to,From:from,Body:body})});
  if(!r.ok)console.error('SMS failed:',await r.text());
}
async function pushAndSms(userId,type,message,issueId){
  if(PUSH){
    const [subs]=await db.execute('SELECT * FROM push_subscriptions WHERE user_id=?',[userId]);
    await Promise.all(subs.map(x=>webpush.sendNotification({endpoint:x.endpoint,keys:{p256dh:x.p256dh,auth:x.auth}},JSON.stringify({title:'CampusFix',body:message,issueId})).catch(async e=>{if(e.statusCode===404||e.statusCode===410)await db.execute('DELETE FROM push_subscriptions WHERE id=?',[x.id])})));
  }
  if(SMS_ON&&SMS_TYPES.includes(type)){
    const [[u]]=await db.execute('SELECT phone FROM users WHERE id=?',[userId]);
    if(u&&u.phone)await sendSms(u.phone,'CampusFix: '+message);
  }
}

async function notify(userId,issueId,type,message){
  const [r]=await db.execute('INSERT INTO notifications(user_id,issue_id,type,message) VALUES(?,?,?,?)',[userId,issueId,type,message]);
  io.to('user:'+userId).emit('notification',{id:r.insertId,issue_id:issueId,type,message,is_read:0,created_at:new Date()});
  pushAndSms(userId,type,message,issueId).catch(e=>console.error('Phone alert failed:',e.message));
}
async function notifyAdmins(issueId,type,message){
  const [a]=await db.execute("SELECT id FROM users WHERE role='admin'");
  await Promise.all(a.map(x=>notify(x.id,issueId,type,message)));
}
const log=(id,status,remarks,by)=>db.execute('INSERT INTO issue_history(issue_id,status,remarks,changed_by) VALUES(?,?,?,?)',[id,status,remarks||null,by]);

app.post('/api/register',wrap(async(q,s)=>{
  const name=(q.body.name||'').trim(),email=(q.body.email||'').trim().toLowerCase(),pw=q.body.password||'';
  if(!name||!/^\S+@\S+\.\S+$/.test(email)||pw.length<6)return s.status(400).json({error:'Enter your name, a valid email and a password of 6+ characters'});
  const [ex]=await db.execute('SELECT id FROM users WHERE email=?',[email]);
  if(ex.length)return s.status(409).json({error:'This email is already registered'});
  const phone=normPhone(q.body.phone);if(q.body.phone&&!phone)return s.status(400).json({error:'Enter a valid mobile number'});
  const [r]=await db.execute("INSERT INTO users(name,email,password,role,phone) VALUES(?,?,?,'student',?)",[name,email,await bcrypt.hash(pw,10),phone]);
  const u={id:r.insertId,role:'student',name};s.json({token:sign(u),user:u});
}));
app.post('/api/login',wrap(async(q,s)=>{
  const [[u]]=await db.execute('SELECT * FROM users WHERE email=?',[(q.body.email||'').trim().toLowerCase()]);
  if(!u||!(await bcrypt.compare(q.body.password||'',u.password)))return s.status(401).json({error:'Invalid email or password'});
  s.json({token:sign(u),user:{id:u.id,role:u.role,name:u.name}});
}));

app.post('/api/test-alert',auth(),wrap(async(q,s)=>{
  const [[d]]=await db.execute('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?',[q.user.id]);
  const [[u]]=await db.execute('SELECT phone FROM users WHERE id=?',[q.user.id]);
  await notify(q.user.id,null,'TEST','Test alert: CampusFix notifications are working');
  if(SMS_ON&&u&&u.phone)await sendSms(u.phone,'CampusFix: test message. SMS alerts are working.');
  s.json({pushOn:!!PUSH,devices:d.n,smsOn:!!SMS_ON,hasPhone:!!(u&&u.phone)});
}));

// ---- Forgot password (students) ----
async function sendMail(to,subject,html){
  const key=process.env.BREVO_API_KEY;
  if(!key||!process.env.MAIL_FROM){console.log(`[Email not configured] To: ${to}\n${subject}\n${html.replace(/<[^>]+>/g,' ')}`);return}
  const r=await fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':key,'content-type':'application/json',accept:'application/json'},
    body:JSON.stringify({sender:{name:'CampusFix',email:process.env.MAIL_FROM},to:[{email:to}],subject,htmlContent:html})});
  if(!r.ok)console.error('Email failed:',await r.text());
}
const resetHits=new Map();
const tooMany=ip=>{const now=Date.now(),a=(resetHits.get(ip)||[]).filter(t=>now-t<36e5);a.push(now);resetHits.set(ip,a);return a.length>5};
const sha=t=>crypto.createHash('sha256').update(String(t||'')).digest('hex');
app.post('/api/forgot',wrap(async(q,s)=>{
  if(tooMany(q.ip))return s.status(429).json({error:'Too many requests. Please try again in an hour.'});
  const email=(q.body.email||'').trim().toLowerCase();
  const [[u]]=await db.execute("SELECT id,name,email FROM users WHERE email=? AND role='student'",[email]);
  if(u){
    const token=crypto.randomBytes(32).toString('hex');
    await db.execute('DELETE FROM password_resets WHERE user_id=?',[u.id]);
    await db.execute('INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 30 MINUTE))',[u.id,sha(token)]);
    const link=(process.env.APP_URL||'http://localhost:'+(process.env.PORT||3000))+'/#reset='+token;
    await sendMail(u.email,'Reset your CampusFix password',`<p>Hi ${u.name.replace(/[<>&"]/g,'')},</p><p>Click the link below to choose a new password. It works for 30 minutes.</p><p><a href="${link}">Reset my password</a></p><p>If you did not ask for this, you can ignore this email.</p>`);
  }
  s.json({ok:true});   // same answer whether or not the email exists
}));
app.post('/api/reset',wrap(async(q,s)=>{
  const {token,password}=q.body;
  if((password||'').length<6)return s.status(400).json({error:'Password must be 6+ characters'});
  const [[r]]=await db.execute('SELECT user_id FROM password_resets WHERE token_hash=? AND expires_at>NOW()',[sha(token)]);
  if(!r)return s.status(400).json({error:'This reset link is invalid or has expired. Please request a new one.'});
  await db.execute('UPDATE users SET password=? WHERE id=?',[await bcrypt.hash(password,10),r.user_id]);
  await db.execute('DELETE FROM password_resets WHERE user_id=?',[r.user_id]);
  s.json({ok:true});
}));

app.post('/api/issues',auth('student'),upload.single('image'),wrap(async(q,s)=>{
  const {category,location,description}=q.body;
  if(!category||!location||!description)return s.status(400).json({error:'Category, location and description are required'});
  const [r]=await db.execute('INSERT INTO issues(student_id,category,location,description,image) VALUES(?,?,?,?,?)',[q.user.id,category,location.trim(),description.trim(),q.file?q.file.filename:null]);
  await log(r.insertId,'Reported','Issue reported',q.user.id);
  await notifyAdmins(r.insertId,'ISSUE_CREATED',`New issue #${r.insertId}: ${category}, ${location.trim()}`);
  s.status(201).json({id:r.insertId});
}));

app.get('/api/issues',auth(),wrap(async(q,s)=>{
  const w=[],p=[],{status,category,q:term}=q.query;
  if(q.user.role==='student'){w.push('i.student_id=?');p.push(q.user.id)}
  if(q.user.role==='staff'){w.push('i.assigned_to=?');p.push(q.user.id)}
  if(status){w.push('i.status=?');p.push(status)}
  if(category){w.push('i.category=?');p.push(category)}
  if(term){w.push('(i.location LIKE ? OR i.description LIKE ?)');p.push(`%${term}%`,`%${term}%`)}
  const [rows]=await db.execute(`SELECT i.*,st.name student_name,sf.name staff_name,
    (SELECT remarks FROM issue_history h WHERE h.issue_id=i.id ORDER BY h.id DESC LIMIT 1) remark,(SELECT COUNT(*) FROM issue_votes v WHERE v.issue_id=i.id) votes
    FROM issues i JOIN users st ON st.id=i.student_id LEFT JOIN users sf ON sf.id=i.assigned_to
    ${w.length?'WHERE '+w.join(' AND '):''}
    ORDER BY i.status='Resolved',FIELD(i.priority,'High','Medium','Low'),i.created_at DESC`,p);
  s.json(rows);
}));

// Campus-wide feed for students: no reporter names, so students can check for duplicates before reporting
app.get('/api/feed',auth('student'),wrap(async(q,s)=>{
  const [rows]=await db.execute(`SELECT i.id,i.category,i.location,i.description,i.image,i.status,i.created_at,
    (SELECT COUNT(*) FROM issue_votes v WHERE v.issue_id=i.id) votes,
    EXISTS(SELECT 1 FROM issue_votes v WHERE v.issue_id=i.id AND v.user_id=?) voted,
    (i.student_id=?) mine FROM issues i ORDER BY i.status='Resolved',votes DESC,i.created_at DESC LIMIT 200`,[q.user.id,q.user.id]);
  s.json(rows);
}));
app.post('/api/issues/:id/vote',auth('student'),wrap(async(q,s)=>{
  const [[i]]=await db.execute('SELECT student_id FROM issues WHERE id=?',[q.params.id]);
  if(!i)return s.status(404).json({error:'Issue not found'});
  if(i.student_id===q.user.id)return s.status(400).json({error:'You reported this issue yourself'});
  const [d]=await db.execute('DELETE FROM issue_votes WHERE issue_id=? AND user_id=?',[q.params.id,q.user.id]);
  if(!d.affectedRows)await db.execute('INSERT INTO issue_votes(issue_id,user_id) VALUES(?,?)',[q.params.id,q.user.id]);
  s.json({voted:!d.affectedRows});
}));
app.patch('/api/issues/:id/assign',auth('admin'),wrap(async(q,s)=>{
  const {staffId,priority}=q.body;
  if(!PRIORITIES.includes(priority))return s.status(400).json({error:'Invalid priority'});
  const [[st]]=await db.execute("SELECT name FROM users WHERE id=? AND role='staff'",[staffId]);
  const [[i]]=await db.execute('SELECT * FROM issues WHERE id=?',[q.params.id]);
  if(!st||!i)return s.status(404).json({error:'Issue or staff member not found'});
  await db.execute("UPDATE issues SET assigned_to=?,priority=?,status='Assigned' WHERE id=?",[staffId,priority,i.id]);
  await log(i.id,'Assigned','Assigned to '+st.name,q.user.id);
  await notify(staffId,i.id,'ISSUE_ASSIGNED',`Issue #${i.id} assigned to you (${priority} priority)`);
  await notify(i.student_id,i.id,'ISSUE_ASSIGNED',`Issue #${i.id} was assigned to ${st.name}`);
  s.json({ok:true});
}));

app.patch('/api/issues/:id/status',auth('staff','admin'),wrap(async(q,s)=>{
  const {status,remarks}=q.body;
  if(!STATUSES.includes(status))return s.status(400).json({error:'Invalid status'});
  const [[i]]=await db.execute('SELECT * FROM issues WHERE id=?',[q.params.id]);
  if(!i||(q.user.role==='staff'&&i.assigned_to!==q.user.id))return s.status(404).json({error:'Issue not found'});
  await db.execute('UPDATE issues SET status=? WHERE id=?',[status,i.id]);
  await log(i.id,status,remarks,q.user.id);
  await notify(i.student_id,i.id,status==='Resolved'?'ISSUE_RESOLVED':'STATUS_CHANGED',`Issue #${i.id} is now ${status}`);
  if(q.user.role==='staff')await notifyAdmins(i.id,'STATUS_CHANGED',`${q.user.name} set issue #${i.id} to ${status}`);
  s.json({ok:true});
}));

app.get('/api/staff',auth('admin'),wrap(async(q,s)=>{const [r]=await db.execute("SELECT id,name,email,skill FROM users WHERE role='staff' ORDER BY name");s.json(r)}));
app.post('/api/staff',auth('admin'),wrap(async(q,s)=>{
  const name=(q.body.name||'').trim(),email=(q.body.email||'').trim().toLowerCase(),pw=q.body.password||'',skill=(q.body.skill||'').trim()||null;
  if(!name||!/^\S+@\S+\.\S+$/.test(email)||pw.length<6)return s.status(400).json({error:'Enter a name, a valid email and a temporary password of 6+ characters'});
  const [ex]=await db.execute('SELECT id FROM users WHERE email=?',[email]);
  if(ex.length)return s.status(409).json({error:'This email is already registered'});
  const [r]=await db.execute("INSERT INTO users(name,email,password,role,skill) VALUES(?,?,?,'staff',?)",[name,email,await bcrypt.hash(pw,10),skill]);
  s.status(201).json({id:r.insertId});
}));
app.patch('/api/staff/:id/password',auth('admin'),wrap(async(q,s)=>{
  const pw=q.body.password||'';if(pw.length<6)return s.status(400).json({error:'Password must be 6+ characters'});
  const [r]=await db.execute("UPDATE users SET password=? WHERE id=? AND role='staff'",[await bcrypt.hash(pw,10),q.params.id]);
  r.affectedRows?s.json({ok:true}):s.status(404).json({error:'Staff member not found'});
}));
app.delete('/api/staff/:id',auth('admin'),wrap(async(q,s)=>{
  const [[u]]=await db.execute("SELECT id FROM users WHERE id=? AND role='staff'",[q.params.id]);
  if(!u)return s.status(404).json({error:'Staff member not found'});
  const [[c]]=await db.execute('SELECT COUNT(*) n FROM issues WHERE assigned_to=?',[u.id]);
  if(c.n)return s.status(409).json({error:'This staff member has issues on record, so they cannot be removed'});
  await db.execute('DELETE FROM notifications WHERE user_id=?',[u.id]);
  await db.execute('DELETE FROM push_subscriptions WHERE user_id=?',[u.id]);
  await db.execute('DELETE FROM users WHERE id=?',[u.id]);s.json({ok:true});
}));
app.patch('/api/password',auth(),wrap(async(q,s)=>{
  const {currentPassword,newPassword}=q.body;
  if((newPassword||'').length<6)return s.status(400).json({error:'New password must be 6+ characters'});
  const [[u]]=await db.execute('SELECT password FROM users WHERE id=?',[q.user.id]);
  if(!u||!(await bcrypt.compare(currentPassword||'',u.password)))return s.status(400).json({error:'Current password is incorrect'});
  await db.execute('UPDATE users SET password=? WHERE id=?',[await bcrypt.hash(newPassword,10),q.user.id]);s.json({ok:true});
}));
app.get('/api/stats',auth('admin'),wrap(async(q,s)=>{
  const [byStatus]=await db.execute('SELECT status,COUNT(*) n FROM issues GROUP BY status');
  const [hot]=await db.execute('SELECT location,COUNT(*) n FROM issues GROUP BY location ORDER BY n DESC LIMIT 5');
  const [[o]]=await db.execute("SELECT COUNT(*) n FROM issues WHERE escalation_level>0 AND status<>'Resolved'");
  s.json({byStatus,hot,overdue:o.n,sla:SLA});
}));

app.get('/api/notifications',auth(),wrap(async(q,s)=>{const [r]=await db.execute('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 30',[q.user.id]);s.json(r)}));
app.get('/api/notifications/unread-count',auth(),wrap(async(q,s)=>{const [[r]]=await db.execute('SELECT COUNT(*) count FROM notifications WHERE user_id=? AND is_read=0',[q.user.id]);s.json(r)}));
app.patch('/api/notifications/read-all',auth(),wrap(async(q,s)=>{await db.execute('UPDATE notifications SET is_read=1 WHERE user_id=?',[q.user.id]);s.json({ok:true})}));

app.get('/api/me',auth(),wrap(async(q,s)=>{const [[u]]=await db.execute('SELECT phone FROM users WHERE id=?',[q.user.id]);s.json({phone:(u&&u.phone)||'',smsOn:!!SMS_ON,pushOn:!!PUSH})}));
app.patch('/api/phone',auth(),wrap(async(q,s)=>{const raw=(q.body.phone||'').trim(),phone=normPhone(raw);if(raw&&!phone)return s.status(400).json({error:'Enter a valid mobile number'});await db.execute('UPDATE users SET phone=? WHERE id=?',[phone,q.user.id]);s.json({phone:phone||''})}));
app.get('/api/push/key',auth(),(q,s)=>s.json({key:PUSH?process.env.VAPID_PUBLIC:null}));
app.post('/api/push/subscribe',auth(),wrap(async(q,s)=>{const {endpoint,keys}=q.body;if(!endpoint||!keys||!keys.p256dh||!keys.auth)return s.status(400).json({error:'Invalid subscription'});
  await db.execute('INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE user_id=VALUES(user_id),p256dh=VALUES(p256dh),auth=VALUES(auth)',[q.user.id,endpoint,keys.p256dh,keys.auth]);s.json({ok:true})}));

io.use((sk,next)=>{try{sk.user=jwt.verify(sk.handshake.auth.token,SECRET);next()}catch{next(new Error('Unauthorized'))}});
io.on('connection',sk=>sk.join('user:'+sk.user.id));
const PORT=process.env.PORT||3000;

// Creates missing tables and default admin/staff accounts on first start (needed for hosted databases)
// ---- SLA auto-escalation ----
const SLA={High:+process.env.SLA_HIGH_HOURS||24,Medium:+process.env.SLA_MEDIUM_HOURS||72,Low:+process.env.SLA_LOW_HOURS||168};
async function escalate(){
  const [rows]=await db.query("SELECT id,priority,assigned_to,escalation_level,TIMESTAMPDIFF(MINUTE,created_at,NOW()) mins FROM issues WHERE status<>'Resolved' AND escalation_level<2");
  for(const i of rows){
    const h=SLA[i.priority],level=i.mins>=2*h*60?2:i.mins>=h*60?1:0;
    if(level<=i.escalation_level)continue;
    if(level===1){
      const msg=`Issue #${i.id} is overdue (target for ${i.priority} priority is ${h}h)`;
      await notifyAdmins(i.id,'ISSUE_OVERDUE',msg);
      if(i.assigned_to)await notify(i.assigned_to,i.id,'ISSUE_OVERDUE','Reminder: '+msg);
      await log(i.id,'Overdue',`Not resolved within ${h}h`,0);
    }else{
      const msg=`Issue #${i.id} is still unresolved after ${2*h}h. Priority raised to High`;
      await db.execute("UPDATE issues SET priority='High' WHERE id=?",[i.id]);
      await notifyAdmins(i.id,'ISSUE_ESCALATED',msg);
      if(i.assigned_to)await notify(i.assigned_to,i.id,'ISSUE_ESCALATED','Urgent: '+msg);
      await log(i.id,'Escalated','Priority raised to High after repeated SLA breach',0);
    }
    await db.execute('UPDATE issues SET escalation_level=?,escalated_at=NOW() WHERE id=?',[level,i.id]);
  }
}

async function initDb(){
  const stmts=fs.readFileSync(__dirname+'/schema.sql','utf8').split(';').map(x=>x.trim()).filter(x=>x&&!/^(CREATE DATABASE|USE)\b/i.test(x));
  for(const st of stmts)await db.query(st);
  for(const c of ['ALTER TABLE issues ADD COLUMN escalation_level TINYINT NOT NULL DEFAULT 0','ALTER TABLE issues ADD COLUMN escalated_at TIMESTAMP NULL'])
    try{await db.query(c)}catch(e){if(e.code!=='ER_DUP_FIELDNAME')throw e}
  await db.query("UPDATE users SET name='Electrician' WHERE email='electrician@campusfix.com' AND name LIKE 'Ramesh%'");
  await db.query("UPDATE users SET name='Plumber' WHERE email='plumber@campusfix.com' AND name LIKE 'Suresh%'");
  const [[a]]=await db.query("SELECT COUNT(*) n FROM users WHERE role='admin'");
  if(!a.n){
    const pw=await bcrypt.hash(process.env.ADMIN_PASSWORD||'Admin@123',10);
    for(const [n,e,r,sk] of [['Admin','admin@campusfix.com','admin',null],['Electrician','electrician@campusfix.com','staff','Electrical'],['Plumber','plumber@campusfix.com','staff','Plumbing']])
      await db.execute('INSERT IGNORE INTO users(name,email,password,role,skill) VALUES(?,?,?,?,?)',[n,e,pw,r,sk]);
    console.log('Created default admin and staff accounts');
  }
}
initDb().then(()=>{server.listen(PORT,()=>console.log('CampusFix running on port '+PORT));const run=()=>escalate().catch(e=>console.error('Escalation check failed:',e.message));run();setInterval(run,60*1000)}).catch(e=>{console.error('Database setup failed:',e.message);process.exit(1)});
