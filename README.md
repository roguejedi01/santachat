# SantAI

A password-protected family Christmas chat prop. Kids talk to Santa. A hidden operator types every reply.

- Kid chat: `/`
- Operator desk: `/santa`

## Passwords and settings (environment variables)

- `KID_PASSWORD`: family password for the kid page (falls back to the built-in default if unset).
- `SANTA_PASSWORD`: password for the operator desk (falls back to the built-in default if unset).
- `COMPANY_NAME`: optional, the "by …" name (default Naughtropic).
- `ELEVENLABS_API_KEY`: optional. When set, Santa's replies are spoken on the kid device in the ElevenLabs voice below. Without it, the kid device uses the browser's built-in voice.
- `ELEVENLABS_VOICE_ID`: optional, default `uDsPstFWFBUXjIBimV7s` (Mr. Claus - The Classic Jolly Santa).
- `ELEVENLABS_MODEL`: optional, default `eleven_multilingual_v2`.

## Voice

- In voice mode the kid can hold (or tap) the "Tap to talk" button to record a voice message. It appears as "🎤 Voice message" on the kid screen and as a player on the operator desk, where new clips play automatically once sound is enabled.
- Santa's replies are spoken aloud on the kid device while voice mode is on, or whenever the operator turns on "Speak replies aloud". The "Santa is speaking" animation runs while the reply plays.
- Voice clips are kept in memory only (last 20 per chat) and are lost when the server restarts.

No npm packages are required. Node.js LTS is enough:

    npm start
