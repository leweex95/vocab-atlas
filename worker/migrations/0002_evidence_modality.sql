ALTER TABLE evidence ADD COLUMN modality TEXT CHECK (modality IN ('speech', 'text'));
