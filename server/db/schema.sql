CREATE SCHEMA IF NOT EXISTS easylearn;

CREATE TABLE IF NOT EXISTS easylearn.documents (
    collection text NOT NULL,
    id text NOT NULL,
    data jsonb NOT NULL,
    PRIMARY KEY (collection, id),
    CHECK (jsonb_typeof(data) = 'object' AND data->>'_id' = id)
);

-- Express is the only client. Keep application data out of Supabase's public API.
REVOKE ALL ON SCHEMA easylearn FROM PUBLIC;
REVOKE ALL ON TABLE easylearn.documents FROM PUBLIC;
ALTER TABLE easylearn.documents ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS easylearn_username
    ON easylearn.documents ((data->>'username')) WHERE collection = 'users';
CREATE UNIQUE INDEX IF NOT EXISTS easylearn_class_code
    ON easylearn.documents ((data->>'classCode')) WHERE collection = 'teacherclasses';
CREATE UNIQUE INDEX IF NOT EXISTS easylearn_setting
    ON easylearn.documents ((data->>'settingId')) WHERE collection = 'gamesettings';
CREATE UNIQUE INDEX IF NOT EXISTS easylearn_school_name
    ON easylearn.documents ((data->>'normalizedName')) WHERE collection = 'schools';
CREATE UNIQUE INDEX IF NOT EXISTS easylearn_school_abbr
    ON easylearn.documents ((data->>'normalizedAbbreviation')) WHERE collection = 'schools';
CREATE UNIQUE INDEX IF NOT EXISTS easylearn_school_member
    ON easylearn.documents ((data->>'school'), (data->>'user')) WHERE collection = 'schoolmembers';
CREATE INDEX IF NOT EXISTS easylearn_otp_expiration
    ON easylearn.documents ((data->>'expiresAt')) WHERE collection = 'passwordresetotps';
