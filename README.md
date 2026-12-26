# Danish Podcast Learner

A web app for learning Danish by listening. It turns Danish podcast episodes into a player with a timed transcript, Persian translation and a click-to-look-up dictionary.

I built it because I am learning Danish myself.

## What it does

- Transcribes an episode with OpenAI Whisper, with timestamps
- Translates the transcript from Danish to Persian, shown right-to-left
- Looks up a word in its context, with an example sentence
- Reads words aloud with a Danish voice
- Saves words to a personal vocabulary page
- Caches transcripts, translations and lookups, so the same request is not paid for twice

## Stack

Node.js, Express, OpenAI API (Whisper and GPT), Cheerio, plain HTML, CSS and JavaScript

## Run it

```bash
npm install
echo "OPENAI_API_KEY=your-key" > .env
npm start
```

Then open http://localhost:3000.

## How it is organised

| Path | Purpose |
|---|---|
| `server.js` | Express server and API routes |
| `src/whisperService.js` | Audio download and transcription |
| `src/translationService.js` | Danish to Persian translation |
| `src/dictionaryService.js` | Word lookup and saved words |
| `src/ttsService.js` | Pronunciation audio |
| `src/scraper.js` | Reads the public episode list |
| `public/` | Episode list, player and vocabulary pages |

## Limits

- It is a personal learning project with one shared word list and no user accounts.
- There are no automated tests yet.
- The episodes belong to [Dansk i ørerne](https://danskioererne.dk). This project is not affiliated with them.
