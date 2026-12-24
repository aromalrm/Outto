/** Private Supabase Storage bucket for voice notes senders record. Paths: <draft id>/<timestamp>.<ext> */
export const VOICE_BUCKET = "voice-notes";
/** About a minute of compressed audio is well under this. */
export const VOICE_MAX_BYTES = 4 * 1024 * 1024;
