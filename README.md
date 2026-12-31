# DEGRE Mods for Sauce4Zwift

Professional widget collection for competitive Zwift racing and streaming.

**Author:** Luca De Gregorio  
**Version:** 3.9.0  
**License:** MIT

---

## Widgets Included

### 🔋 Power Bar
Dynamic power zone visualization with real-time feedback.

- Real-time power display with official zone colors (Z1-Z7)
- Stepped gradient with gap lines between zones
- Vertical or horizontal orientation
- Display W/kg or Watts with configurable scale
- Hide when not racing option
- Customizable zone thresholds and colors

### 🎯 Attack Radar
Detects attacks in your group with audio alerts and detailed attacker stats.

- Configurable detection thresholds: Watts and W/kg (AND/OR logic)
- Single attacker: shows name, power, w/kg, weight, position (ahead/behind)
- Multiple attackers: shows count, average stats, position breakdown
- Separate audio alerts for opponents, teammates, or mixed attacks
- Team race mode to distinguish teammates from opponents
- Active only in final kilometers (configurable distance)
- Preview mode for positioning

### 🏁 Finish Well
Final kilometers countdown with bell, sprint loop, and checkered flag.

- Distance countdown display (meters)
- Bell sound at configurable distance (default 1km)
- Sprint audio loop in final meters
- Checkered flag 🏁 and applause at finish, reset automatically for the next race
- Auto-detection of sprint efforts
- Customizable visibility distance

### 🎵 Player
Music player with NowPlay integration for streaming.

- Plays music from NowPlay playlists
- Album cover display (square layout)
- Play/Pause, Next, Shuffle controls
- Volume control with slider
- Track info and progress bar (optional)
- Copyright banner for streaming compliance
- Autoplay option

### 📻 Radio
NowPlay web radio inside Sauce, in sync with everyone listening on the website and on Discord.

- Fits any window shape: long bar, 16:9 card, square, tall; cover, station, title and artist always readable
- One button: click to switch the radio on/off; hover it for the volume slider, or use the mouse wheel anywhere on the widget
- Tap the station name to change station; cover and title stay updated even when the radio is off
- Stations (Zwift Time, All Songs, Luca's Favorite, Abyss Bloom, Pop)
- Thumbs up/down on the track on air
- Song requests: pick a track of the station, it plays right after the current one
- Autoplay when the widget opens or when an event starts
- Goes quiet by itself while you speak to the chat with Chat Translate
- New: Song to the chat. Writes "Listening to: Title" in the Zwift chat when the song changes. Off by default; needs Sauce's Game Connection. It stays quiet with the radio off or at zero volume, in the last 3 km of an event, for 30 seconds after you write and while you speak to the chat
- Royalty-free music by Luca DEGRE, safe for streaming

### 💬 Chat Translate
The Zwift chat, translated into your language.

📖 **Setup guide** (keys, Game Connection, Speak to the chat, Song to the chat): [CHAT-TRANSLATE-GUIDE.md](CHAT-TRANSLATE-GUIDE.md) · 🇮🇹 [Guida in italiano](GUIDA-CHAT-TRANSLATE-IT.md)

- Every message translated as it arrives; messages already in your language are left untouched
- Free Google translator, no setup; or your own Gemini key for a better grasp of Zwift slang
- Optional read-aloud of the translated messages (your team only, or everyone), with a male or female voice by the rider's gender
- Always-visible speaker button in the corner: one click mutes the voice (no Gemini requests while muted), one click turns it back on
- New (beta): Gemini AI voices. With your Gemini key every rider gets a natural voice of their own, always the same one. A free key allows only a few requests per minute and per day: fine for a quiet chat, not for a burst of greetings. Near the limit, or if Gemini fails, the computer voices take over until Gemini is available again; messages from the same rider waiting in line are read together. With a paid key a race costs a few cents
- New: Google Cloud voices. Every rider gets a voice of their own, always the same, with a large free allowance every month (Chirp 3 HD 1 million characters, WaveNet 4 million) and no per-minute or per-day limits. Needs a Google Cloud key with the Text-to-Speech API enabled
- New: Speak to the chat. Press a key, speak in your own language and the message goes to the Zwift chat translated into the language you chose, using the whole length Zwift allows. You have 3 seconds to cancel before it is sent. Say "Gemini, ..." to ask for something else (another language, a short joke). While you speak the read-aloud pauses and the DEGRE Radio and Player go quiet. Needs Sauce's Game Connection (Sauce's main settings, General tab), a Gemini key and a global Sauce hotkey set to "Trigger Lap"
- Messages missed when Sauce stops passing them on (e.g. a second race in a row) are recovered automatically
- Adjustable text size, follows the newest message automatically
- Settings explanations behind a small "i" button next to each option
- Private messages are not shown: Sauce cannot see them

### 📜 Ticker
Customizable scrolling text overlay.

- Scrolling marquee text
- Configurable speed and direction
- Custom text, font size, and colors
- Visibility cycling options
- Perfect for sponsor messages or stream info

---

## Installation

1. Download the latest release ZIP
2. Extract to your SauceMods folder:
   - **Windows:** `C:\Users\<YourName>\Documents\SauceMods\`
   - **macOS/Linux:** `~/Documents/SauceMods/`
3. Restart Sauce for Zwift
4. Enable widgets from the Sauce menu

---

## Requirements

- Sauce for Zwift v1.0.0 or later
- Player and Radio stream from www.lucadegre.it (internet connection required)
- Chat Translate sends the chat messages to Google Translate (or to Gemini, if you choose it) to translate them; with Google Cloud voices the text to read goes to Google Cloud Text-to-Speech; with Speak to the chat your recorded voice goes to Gemini

---

## Links

- **Video:** [Chat Translate with Gemini voices and Radio in a race](https://www.youtube.com/watch?v=husbP8Msg2k)
- **GitHub:** [github.com/lucadegre/degre-mods](https://github.com/lucadegre/degre-mods)
- **Author:** [lucadegre.it](https://lucadegre.it)

---

## License

MIT License - see [LICENSE](LICENSE) file.
