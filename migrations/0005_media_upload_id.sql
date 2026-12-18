-- Photos and videos now live in S3-compatible object storage (DreamObjects) instead of a
-- PHP script on a web host. Each file is sent there as a multipart upload; this is the id
-- the storage gave that upload, kept until the file is complete so the upload can resume.
ALTER TABLE session_media ADD COLUMN upload_id TEXT CHECK (upload_id IS NULL OR length(upload_id) <= 1024);
