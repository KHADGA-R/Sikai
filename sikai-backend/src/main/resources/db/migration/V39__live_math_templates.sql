ALTER TABLE live_activity_run ADD COLUMN template_id VARCHAR(36);
ALTER TABLE live_activity_run ALTER COLUMN assignment_id DROP NOT NULL;
ALTER TABLE activity_attempt ALTER COLUMN assignment_id DROP NOT NULL;
ALTER TABLE live_activity_run ADD CONSTRAINT live_activity_source_check
 CHECK ((assignment_id IS NULL AND template_id IS NOT NULL) OR (assignment_id IS NOT NULL AND template_id IS NULL));
