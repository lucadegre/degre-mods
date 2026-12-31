# DEGRE Chat Translate: come attivare tutte le funzioni

DEGRE Chat Translate è un widget di Sauce for Zwift che ti mostra la chat di Zwift tradotta nella tua lingua e, se vuoi, te la legge ad alta voce, con una voce diversa per ogni ciclista. In più puoi scrivere in chat parlando nella tua lingua: il messaggio parte già tradotto, senza staccare le mani dal manubrio.

La traduzione e la lettura con le voci del computer funzionano subito. Per il resto:

## 1. Chiave Gemini (traduzione "intelligente" e dettatura)

- Vai su [Google AI Studio](https://aistudio.google.com/apikey), premi **Create API key** e copia la chiave.
- Nelle impostazioni della Chat (ingranaggio) incollala in **Gemini key** e premi **Test key**.
- Per la traduzione scegli **Smart (Gemini)**.
- C'è un piano gratuito, con limiti al minuto e al giorno.

## 2. Chiave Google Cloud (una voce diversa per ogni ciclista)

- È una chiave diversa dalla prima. Apri la [console Google Cloud](https://console.cloud.google.com/), scegli il progetto e attiva la fatturazione (**Billing**).
- Attiva la [Cloud Text-to-Speech API](https://console.cloud.google.com/apis/library/texttospeech.googleapis.com).
- In **APIs & Services → Credentials** crea una **API key** e limitala a quella sola API.
- Nella Chat scegli **Voices → Google Cloud voices**, incolla la chiave in **Google Cloud key** e premi **Try the voices**.
- Ogni mese sono gratis 1 milione di caratteri con le voci Chirp 3 HD o 4 milioni con le WaveNet. Oltre la soglia Google addebita in automatico ([prezzi](https://cloud.google.com/text-to-speech/pricing)).

## 3. Parlare nella chat (serve la chiave Gemini)

- Impostazioni di Sauce → **General**: attiva **Game Connection** e segui le istruzioni.
- Impostazioni di Sauce → **Hotkeys**: scegli un tasto, azione **Trigger Lap**, spunta **Global**. Quel tasto non arriverà più a Zwift.
- Nella Chat attiva **Speak to the chat** e scegli la lingua in **Send in**.
- In gara: premi il tasto, parla e fermati. Il messaggio tradotto appare per 3 secondi, poi parte. Per annullarlo, ripremi il tasto. Mentre parli, Radio e Player DEGRE tacciono.
- Inizia con "Gemini, …" per chiedere altro, per esempio "Gemini, traduci in tedesco: grazie del traino!".

## 4. Il brano della Radio in chat

- Con la Game Connection attiva, nelle impostazioni della Radio spunta **Song to the chat**: a ogni cambio di brano in chat compare "Listening to: Titolo 🎵".

## Privacy

Le chiavi restano sul tuo computer. I testi da tradurre o leggere e la voce dettata vanno a Google.

Guida completa in inglese: [Chat Translate Guide](CHAT-TRANSLATE-GUIDE.md)
