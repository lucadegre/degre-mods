# DEGRE Chat Translate and Radio: setup guide (3.9.0)

This guide explains what is new in DEGRE 3.9.0 and how to set it up, step by step.
Everything is optional: Chat Translate works out of the box, and each extra
needs only the steps of its own section.

## 1. What's new in 3.9.0

- **Speak to the chat** (Chat Translate): press a key, speak in your own language,
  and the message goes to the Zwift chat translated into the language you chose.
  While you speak, the DEGRE Radio and the DEGRE Player go quiet and the chat
  stops reading aloud.
- **Google Cloud voices** (Chat Translate): every rider is read with a voice of
  their own, always the same one, with a large number of free characters every month.
- **Song to the chat** (Radio): the song on air is written in the Zwift chat when it changes.
- **Cleaner settings**: explanations now sit behind a small **i** button next to each option.

## 2. What works right away, and what needs setting up

| Feature | What you need |
|---|---|
| Chat translated into your language | Nothing |
| Messages read aloud with this computer's voices | Nothing |
| Smarter translation (understands Zwift slang) | A Gemini key (section 3) |
| Google Cloud voices | A Google Cloud key (section 4) |
| Speak to the chat | A Gemini key, Sauce's Game Connection, a hotkey (sections 3, 5, 6) |
| Song to the chat | Sauce's Game Connection (sections 5, 7) |

**The Gemini key and the Google Cloud key are two different keys.** The Gemini key
comes from Google AI Studio and is used to understand and translate. The voices
use Google Cloud Text-to-Speech, which normally does not accept a Gemini key
(it answers with error 401). You can create both in the same Google project.

## 3. Gemini key

Used for: the "Smart (Gemini)" translator and Speak to the chat.

1. Open [Google AI Studio → API keys](https://aistudio.google.com/apikey) and sign in with your Google account.
2. Click **Create API key**, then copy it.
3. In Chat Translate, open the settings (gear icon), paste it in **Gemini key** and press **Test key**.

The key stays on your computer: the mod sends it only to Google.

**Free or paid?** Google offers a free tier. Its limits (requests per minute and per day)
are set per project and shown in [AI Studio → Rate limits](https://aistudio.google.com/rate-limit);
daily limits reset at midnight Pacific time. On the free tier Google may use what you send
to improve its products; on a paid account it does not. Current prices are on
Google's [pricing page](https://ai.google.dev/gemini-api/docs/pricing).
You can see what you actually spend in AI Studio, under Billing.

## 4. Google Cloud key (voices)

Used for: **Voices → Google Cloud voices** in the Read aloud section.

**What it costs.** From Google's [Text-to-Speech pricing page](https://cloud.google.com/text-to-speech/pricing):
the first 1 million characters each month are free with **Chirp 3 HD** voices
(the most natural), the first 4 million with **WaveNet** voices. Above that, Chirp 3 HD
costs US$30 and WaveNet US$4 per 1 million characters. Google requires billing to be
enabled on the project, and charges automatically only above the free characters.
Check that page for the current figures.

**Setup, once:**

1. Open the [Google Cloud console](https://console.cloud.google.com/) and pick the project
   at the top of the page (the one of your Gemini key is fine; look under the **All** tab).
2. Make sure the project has billing enabled (menu **Billing**).
3. Open [Cloud Text-to-Speech API](https://console.cloud.google.com/apis/library/texttospeech.googleapis.com)
   and click **Enable**.
4. Go to **APIs & Services → Credentials → Create credentials → API key**.
5. Edit the new key: under **API restrictions** choose **Restrict key** and tick only
   **Cloud Text-to-Speech API**. Save and copy the key.
6. In Chat Translate settings: **Voices** = Google Cloud voices, choose Chirp 3 HD or WaveNet,
   paste the key in **Google Cloud key**, then press **Try the voices**.

If a Google Cloud voice fails, the chat says why and uses the computer's voices for a few
minutes, so you never lose messages.

## 5. Sauce's Game Connection

Sauce normally watches the race with its own viewer account, so it can read the chat but
not write in it. With **Game Connection** on, Sauce takes the place of the Zwift Companion
app and can write in the chat with your name. Speak to the chat and Song to the chat
need it.

1. Open Sauce's main settings, **General** tab.
2. Turn on **Game Connection** and follow Sauce's instructions.

Chat Translate and Radio show in their settings whether the connection is on.

## 6. Speak to the chat

**Set the key, once.** A mod can't listen to the keyboard while Zwift is in front,
so we use one of Sauce's global hotkeys:

1. Sauce main settings → **Hotkeys**.
2. Choose a key (for example Page Down, or a button of a Bluetooth remote),
   set the action to **Trigger Lap** and tick **Global**.

Note: that key now goes to Sauce and no longer reaches Zwift or other programs.
Each press also marks a lap in Sauce's own lap data.

**Turn it on.** Chat Translate settings → **Speak to the chat**: tick it, choose the
language to send in (**Send in**) and, if you want, a **Max length**
(Zwift cuts messages at about 510 characters).

**Use it, in the ride:**

1. Press the key: a beep, and the bar at the bottom shows "Listening…".
2. Speak in your language. Stop talking (or press the key again) to finish.
3. The translated message appears for **3 seconds**: press the key to cancel it.
4. A short high beep: the message is in the chat.

**Commands.** Start with the word "Gemini" to ask for something else, for example:
- "Gemini, translate into German: great pull, thanks!"
- "Gemini, tell a short joke about cyclists."

## 7. Song to the chat (Radio)

Radio settings → tick **Song to the chat**. When the song changes, the chat gets
"Listening to: Title 🎵". It stays quiet when the radio is stopped or at zero volume,
in the last 3 km of an event, for 30 seconds after you write, and while you speak to
the chat. The same song is never sent twice in a row. If Game Connection is off, the
settings show an orange warning.

## 8. Common problems

- **"Speak to chat needs Sauce's game connection"**: turn it on (section 5).
- **Nothing happens when I press the key**: check the hotkey is set to **Trigger Lap**
  with **Global** ticked, and that Chat Translate is open with Speak to the chat on.
- **"Microphone blocked"**: allow the microphone for Sauce in Windows / macOS privacy settings.
- **Google Cloud voices, error 401**: you pasted a key that can't be used for
  Text-to-Speech (usually the AI Studio key). Create a key as in section 4.
- **"Text-to-Speech API is not enabled"** or **"needs billing"**: steps 2 and 3 of section 4.
- **Gemini "limit reached"**: you hit the free tier limit; the chat goes on with the free
  translator and the computer voices until the limit resets.

## 9. Privacy: what is sent where

- Chat messages to translate go to Google Translate, or to Gemini if you chose it.
- With Google Cloud voices, the text to read goes to Google Cloud Text-to-Speech.
- With Speak to the chat, your recorded voice goes to Gemini to be written and translated.
- Your keys are stored only on your computer. Chat Translate sends nothing to DEGRE servers.
