-- Run once on an existing campusfix database
USE campusfix;
ALTER TABLE users ADD COLUMN phone VARCHAR(20) NULL;
CREATE TABLE IF NOT EXISTS push_subscriptions(
  id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL, endpoint VARCHAR(500) NOT NULL UNIQUE,
  p256dh VARCHAR(200) NOT NULL, auth VARCHAR(100) NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id));
