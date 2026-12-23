import { Client, GatewayIntentBits, EmbedBuilder } from 'discord.js';
import { readFileSync } from 'fs';
import 'dotenv/config';

const TARGET_LANGUAGE = process.env.TARGET_LANGUAGE || 'English';
const TRANSLATE_CHANNEL_IDS = (process.env.TRANSLATE_CHANNEL_IDS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const MIN_LENGTH = parseInt(process.env.MIN_LENGTH || '2', 10);
const COMMAND_PREFIXES = ['!', '/', '.'];

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-4.5';
const TAVILY_API_KEY = process.env.TAVILY_API_KEY;

function loadGlossary() {
  try {
    const raw = readFileSync(new URL('./glossary.json', import.meta.url), 'utf-8');
    return JSON.parse(raw);
  } catch (e) {
    console.warn('No glossary.json found or failed to parse it — continuing without a glossary.');
    return {};
  }
}

const GLOSSARY = loadGlossary();
const GLOSSARY_BLOCK = Object.entries(GLOSSARY)
  .map(([term, meaning]) => `- ${term}: ${meaning}`)
  .join('\n');

// Case/spacing-insensitive lookup against the glossary keys.
function findInGlossary(word) {
  const normalized = word.trim().toLowerCase();
  const match = Object.keys(GLOSSARY).find((key) => key.toLowerCase() === normalized);
  return match ? { term: match, meaning: GLOSSARY[match] } : null;
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once('ready', () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName !== 'meaning') return;

  const word = interaction.options.getString('word', true);
  await interaction.deferReply();

  try {
    const result = await lookupMeaning(word);
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`📖 ${result.term}`)
      .setDescription(result.explanation)
      .setFooter({ text: result.source });

    if (result.links?.length) {
      embed.addFields({
        name: 'Sources',
        value: result.links.slice(0, 3).map((l) => `[${l.title}](${l.url})`).join('\n'),
      });
    }

    await interaction.editReply({ embeds: [embed] });
  } catch (err) {
    console.error('Meaning lookup error:', err);
    await interaction.editReply(`Sorry, I couldn't look that up right now.`);
  }
});

client.on('messageCreate', async (message) => {
  try {
    if (message.author.bot) return;
    if (!message.content || message.content.trim().length < MIN_LENGTH) return;
    if (COMMAND_PREFIXES.some((p) => message.content.startsWith(p))) return;
    if (
      TRANSLATE_CHANNEL_IDS.length &&
      !TRANSLATE_CHANNEL_IDS.includes(message.channelId)
    )
      return;

    const result = await translate(message.content, TARGET_LANGUAGE);
    if (!result || result.alreadyTarget) return;

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setAuthor({
        name: message.member?.displayName || message.author.displayName || message.author.username,
        iconURL: message.author.displayAvatarURL(),
      })
      .setDescription(`${result.emoji ? result.emoji + ' ' : ''}${result.translation}`)
      .setFooter({ text: `${result.sourceLanguage} → ${TARGET_LANGUAGE}` });

    await message.reply({ embeds: [embed], allowedMentions: { repliedUser: false } });

    if (result.emoji) {
      try {
        await message.react(result.emoji);
      } catch (e) {
        // Not every string the model returns is a valid reactable emoji — ignore silently.
      }
    }
  } catch (err) {
    console.error('Translation error:', err);
  }
});

async function translate(text, targetLanguage) {
  const glossarySection = GLOSSARY_BLOCK
    ? `\n\nHere is a glossary of Tunisian Derja terms and their intended meanings — use these exact meanings whenever these terms (or close spelling variants) appear, instead of a literal or Standard Arabic reading:\n${GLOSSARY_BLOCK}`
    : '';

  const systemPrompt = `You are a translation engine embedded in a Discord bot for a Tunisian community. Messages are usually written in Tunisian Arabic (Derja), which may appear in Arabic script, in Arabizi (Latin letters with digits standing in for sounds, e.g. 3=ع, 7=ح, 9=ق, 5=خ), or mixed with French words (common code-switching in Tunisia). Treat Derja as the expected default even for short or slang messages, rather than assuming Modern Standard Arabic. Detect the actual language/dialect used and translate it to ${targetLanguage}, preserving tone, slang, and intent rather than translating overly literally.${glossarySection}\n\nAlso pick ONE single emoji that best matches the mood, tone, or topic of the translated message (e.g. joy, sarcasm, anger, love, a question, food, sports, etc). Pick something genuinely fitting, not a generic default — reserve 🙂 for cases with truly no discernible tone.\n\nRespond with ONLY valid JSON, no markdown fences, no commentary, in this exact shape: {"sourceLanguage": "<detected language/dialect name in English, e.g. 'Tunisian Arabic (Derja)', 'French', 'Standard Arabic'>", "alreadyTarget": <true|false, true if the message is already in ${targetLanguage}>, "translation": "<translation, or the original text if alreadyTarget is true>", "emoji": "<single emoji matching the mood/topic>"}`;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      max_tokens: 1024,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: text },
      ],
    }),
  });

  if (!res.ok) {
    console.error('OpenRouter API error:', res.status, await res.text());
    return null;
  }

  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content?.trim() || '';
  const cleaned = raw.replace(/^```json\s*|```$/g, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch (e) {
    console.error('Failed to parse LLM response as JSON:', raw);
    return null;
  }
}

async function tavilySearch(query) {
  if (!TAVILY_API_KEY) {
    console.warn('No TAVILY_API_KEY set — skipping web search.');
    return [];
  }

  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TAVILY_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      search_depth: 'basic',
      max_results: 5,
    }),
  });

  if (!res.ok) {
    console.error('Tavily API error:', res.status, await res.text());
    return [];
  }

  const data = await res.json();
  return (data.results || []).map((r) => ({
    title: r.title,
    url: r.url,
    content: r.content,
  }));
}

async function lookupMeaning(word) {
  // 1. Glossary is free, instant, and curated — always check it first.
  const glossaryHit = findInGlossary(word);
  if (glossaryHit) {
    return {
      term: glossaryHit.term,
      explanation: glossaryHit.meaning,
      source: 'From the server glossary',
      links: [],
    };
  }

  // 2. Not in the glossary — search the web for context, then let the LLM explain it.
  const searchResults = await tavilySearch(`"${word}" Tunisian Arabic Derja meaning`);

  const contextBlock = searchResults.length
    ? searchResults
        .map((r, i) => `[${i + 1}] ${r.title}\n${r.content}`)
        .join('\n\n')
    : '';

  const systemPrompt = `You explain Tunisian Arabic (Derja) words and phrases to an English-speaking Discord audience. Derja may be written in Arabic script, Arabizi (Latin letters with digits, e.g. 3=ع, 7=ح, 9=ق, 5=خ), or mixed with French.

${GLOSSARY_BLOCK ? `Known glossary terms for reference (the requested word is not one of these):\n${GLOSSARY_BLOCK}\n\n` : ''}${contextBlock ? `Web search results that may be relevant (they may be noisy or partly irrelevant — use judgment, and it's fine to ignore results that don't actually help):\n${contextBlock}\n\n` : 'No web search results were available.\n\n'}Explain the word/phrase given by the user in 1-3 short sentences: its core meaning, tone/register (e.g. casual, rude, affectionate), and a short example of use if helpful. If you are not confident of the meaning, say so plainly rather than guessing. Respond with plain text only, no markdown headers, under 80 words.`;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      max_tokens: 300,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: word },
      ],
    }),
  });

  if (!res.ok) {
    console.error('OpenRouter API error:', res.status, await res.text());
    throw new Error('LLM lookup failed');
  }

  const data = await res.json();
  const explanation = data.choices?.[0]?.message?.content?.trim() || 'No explanation available.';

  return {
    term: word,
    explanation,
    source: searchResults.length ? 'From web search + AI' : 'From AI (no web results found)',
    links: searchResults,
  };
}

client.login(process.env.DISCORD_TOKEN);
