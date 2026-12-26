# Gurtify

A web music player with lock screen controls, Spotify album import and Discord status.

## Run it

**Computer (needed for Discord status):** install [Node.js](https://nodejs.org), download this repo, then:

    node server.js

Open http://127.0.0.1:3000.

**Phone, controlling Discord on your computer:** run `node server.js --lan` and open the address it prints (same Wi-Fi). Anyone on that Wi-Fi can reach it, so use it at home only.

**Phone, anywhere (no Discord status):** on GitHub go to Settings > Pages, choose branch `main` and folder `/docs`. Open the link, then use "Add to Home Screen".

Each address keeps its own library and settings.

## Discord setup

1. Keep the Discord **desktop** app open.
2. At https://discord.com/developers/applications create an application and copy its Application ID.
3. In Gurtify > Settings, paste the ID, tick "Show what I'm listening to" and type your text.

## Where the music comes from

- [Audius](https://audius.co): free streaming, mostly independent artists.
- Your own audio files (Library > Add audio files).

Spotify import copies album and song **names**, not audio. A song plays if you have the file or Audius has a match by the same artist.
