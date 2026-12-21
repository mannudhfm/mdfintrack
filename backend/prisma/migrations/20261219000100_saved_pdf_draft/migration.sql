CREATE TABLE saved_pdf_draft (
    workspace_id uuid PRIMARY KEY REFERENCES workspace(id) ON DELETE CASCADE,
    id uuid NOT NULL UNIQUE,
    file_bytes bytea NOT NULL CHECK (octet_length(file_bytes) BETWEEN 29 AND 4194332),
    digest bytea NOT NULL CHECK (octet_length(digest) = 32),
    review_bytes bytea NOT NULL CHECK (octet_length(review_bytes) BETWEEN 29 AND 1048604),
    version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
    request_id uuid,
    selected_count integer NOT NULL DEFAULT 0 CHECK (selected_count BETWEEN 0 AND 2000),
    saved_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at > saved_at)
);
CREATE INDEX saved_pdf_draft_expiry_idx ON saved_pdf_draft (expires_at);

DO $grant$
DECLARE
    runtime_role text := CASE current_database()
        WHEN 'mdfintrack_dev' THEN 'mdfintrack_dev_app'
        WHEN 'mdfintrack_test' THEN 'mdfintrack_test_app'
        WHEN 'neondb' THEN 'runtime_user'
    END;
BEGIN
    IF runtime_role IS NOT NULL AND to_regrole(runtime_role) IS NOT NULL THEN
        EXECUTE format(
            'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.saved_pdf_draft TO %I',
            runtime_role
        );
    END IF;
END
$grant$;
