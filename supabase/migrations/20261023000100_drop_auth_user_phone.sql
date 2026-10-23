-- D197: the API no longer reads Supabase Auth's phone evidence; Twilio Verify's approval of the challenge is the evidence.
DROP FUNCTION IF EXISTS app.auth_user_phone(uuid);
