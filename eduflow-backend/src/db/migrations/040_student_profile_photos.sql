-- 040_student_profile_photos.sql: Persist student & user profile portraits for login sessions & CV attendance matching

ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS section VARCHAR(40) DEFAULT 'CSE-6A';
ALTER TABLE demo_students ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE demo_students ADD COLUMN IF NOT EXISTS section VARCHAR(40) DEFAULT 'CSE-6A';
ALTER TABLE demo_students ADD COLUMN IF NOT EXISTS dpdp_consent BOOLEAN NOT NULL DEFAULT TRUE;
