import { REST, Routes, SlashCommandBuilder } from 'discord.js';
import 'dotenv/config';

const commands = [
  new SlashCommandBuilder()
    .setName('meaning')
    .setDescription('Look up the English meaning of a Tunisian Derja word or phrase')
    .addStringOption((option) =>
      option
        .setName('word')
        .setDescription('The word or phrase to look up (Arabic script or Arabizi both work)')
        .setRequired(true),
    ),
].map((c) => c.toJSON());

const rest = new REST().setToken(process.env.DISCORD_TOKEN);

async function main() {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const guildId = process.env.DISCORD_GUILD_ID; // optional: registers instantly for one server

  if (!clientId) {
    throw new Error('DISCORD_CLIENT_ID is not set in .env');
  }

  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);

  console.log(
    guildId
      ? `Registering commands for guild ${guildId} (instant)...`
      : 'Registering global commands (can take up to 1 hour to propagate)...',
  );

  await rest.put(route, { body: commands });
  console.log('Done.');
}

main().catch((err) => {
  console.error('Failed to register commands:', err);
  process.exit(1);
});