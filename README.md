# CampusFix
Node.js + Express + MySQL + Socket.IO, with a Bootstrap front end.

## Run
1. `npm install`
2. Copy `.env.example` to `.env` and fill in your MySQL password and a JWT secret.
3. Create the tables: `mysql -u root -p < schema.sql`
4. Create the admin and staff accounts: `npm run seed` (password for all: `Admin@123`)
5. `npm start`, then open http://localhost:3000

Logins: admin@campusfix.com, electrician@campusfix.com, plumber@campusfix.com. Students register themselves.

## Demo
Open one browser as a student and another as admin. Report an issue and the admin's bell updates instantly. Assign it, then log in as the staff member and update the status.

## Phone alerts (Web Push + SMS)
1. Existing database: run `migration.sql` once in MySQL Workbench (new installs already get it from `schema.sql`).
2. `npm install`, then `npx web-push generate-vapid-keys` and paste the two keys into `.env` as VAPID_PUBLIC and VAPID_PRIVATE.
3. For SMS, add TWILIO_SID, TWILIO_TOKEN and TWILIO_FROM to `.env` (Node 18+ required). Twilio trial accounts only reach verified numbers.
4. Phones need HTTPS for push: run `ngrok http 3000` and open the https link on the phone. Each user taps "Phone alerts > Enable alerts on this device" once.
