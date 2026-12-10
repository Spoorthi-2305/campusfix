require('dotenv').config();
const mysql=require('mysql2/promise'),bcrypt=require('bcryptjs');
(async()=>{
  const db=await mysql.createConnection({host:process.env.DB_HOST||'localhost',user:process.env.DB_USER||'root',password:process.env.DB_PASS||'',database:'campusfix'});
  const pw=await bcrypt.hash('Admin@123',10);
  const users=[['Admin','admin@campusfix.com','admin',null],['Electrician','electrician@campusfix.com','staff','Electrical'],['Plumber','plumber@campusfix.com','staff','Plumbing']];
  for(const [n,e,r,s] of users)await db.execute('INSERT IGNORE INTO users(name,email,password,role,skill) VALUES(?,?,?,?,?)',[n,e,pw,r,s]);
  console.log('Seeded admin and staff. Password for all: Admin@123');process.exit();
})();
