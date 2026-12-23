# Derja bot

A Discord bot that translates Tunisian Arabic, in Arabic script, in Arabizi (`3aychek`, `7`, `9`) or mixed with French.

It answers in two ways:

- **Any message** in the chosen channels gets a translation and a fitting emoji reaction.
- **`/meaning <word>`** explains one word.

## How it decides what a word means

1. **Glossary first.** `glossary.json` is hand-written, instant and free. If the word is there, that answer is final.
2. **Then the web.** Otherwise it searches with Tavily and passes the results to a language model as context.
3. **Then doubt.** The model is told to say when it is not confident, and the reply names its source: glossary, web and AI, or AI alone.

The same glossary is given to the translator, so a term keeps its local meaning instead of a Standard Arabic one.

## Run it

Needs Node.js 18 or later.

```bash
npm install
npm run deploy   # once, registers /meaning
npm start
```

| Variable | |
|---|---|
| `DISCORD_TOKEN`, `DISCORD_CLIENT_ID` | required |
| `OPENROUTER_API_KEY` | required |
| `OPENROUTER_MODEL` | optional |
| `TAVILY_API_KEY` | optional, without it step 2 is skipped |
| `TARGET_LANGUAGE` | default `English` |
| `TRANSLATE_CHANNEL_IDS` | comma-separated; empty means every channel |
| `MIN_LENGTH` | default `2` |

To host it, run it as a background worker. It opens no port.
