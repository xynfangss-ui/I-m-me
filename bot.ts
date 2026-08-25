import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  Interaction,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  TextChannel,
} from "discord.js";
import { eq } from "drizzle-orm";
import { db, dbEnabled } from "@workspace/db";
import { guildSettings, moderationCases } from "@workspace/db/schema";
import { randomUUID } from "node:crypto";
import { logger } from "../lib/logger";

const commands = [
  new SlashCommandBuilder().setName("ticket").setDescription("Create or manage support tickets")
    .addSubcommand((sub) => sub.setName("create").setDescription("Open a private support ticket"))
    .addSubcommand((sub) => sub.setName("close").setDescription("Close the current ticket"))
    .addSubcommand((sub) => sub.setName("setup").setDescription("Configure this server's ticket category and log channel")
      .addChannelOption((option) => option.setName("log_channel").setDescription("Channel for moderation and ticket logs").addChannelTypes(ChannelType.GuildText).setRequired(true))),
  new SlashCommandBuilder().setName("warn").setDescription("Warn a member and record it")
    .addUserOption((option) => option.setName("member").setDescription("Member to warn").setRequired(true))
    .addStringOption((option) => option.setName("reason").setDescription("Reason").setRequired(true)),
  new SlashCommandBuilder().setName("mute").setDescription("Timeout a member")
    .addUserOption((option) => option.setName("member").setDescription("Member to timeout").setRequired(true))
    .addIntegerOption((option) => option.setName("minutes").setDescription("Duration in minutes").setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption((option) => option.setName("reason").setDescription("Reason")),
  new SlashCommandBuilder().setName("kick").setDescription("Kick a member")
    .addUserOption((option) => option.setName("member").setDescription("Member to kick").setRequired(true))
    .addStringOption((option) => option.setName("reason").setDescription("Reason")),
  new SlashCommandBuilder().setName("ban").setDescription("Ban a member")
    .addUserOption((option) => option.setName("member").setDescription("Member to ban").setRequired(true))
    .addStringOption((option) => option.setName("reason").setDescription("Reason")),
  new SlashCommandBuilder().setName("clear").setDescription("Delete recent messages")
    .addIntegerOption((option) => option.setName("amount").setDescription("1-100 messages").setMinValue(1).setMaxValue(100).setRequired(true)),
].map((command) => command.toJSON());

async function getSettings(guildId: string) {
  if (!db) return undefined;
  const [settings] = await db.select().from(guildSettings).where(eq(guildSettings.guildId, guildId)).limit(1);
  return settings;
}

async function logAction(interaction: Interaction, title: string, details: string) {
  if (!interaction.guild) return;
  const settings = await getSettings(interaction.guild.id);
  const logChannelId = process.env.DISCORD_LOG_CHANNEL_ID ?? settings?.logChannelId;
  if (!logChannelId) return;
  const channel = await interaction.guild.channels.fetch(logChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  await channel.send({
    embeds: [new EmbedBuilder().setTitle(title).setDescription(details).setColor(0x7c5cff).setTimestamp()],
  }).catch((error) => logger.warn({ error }, "Unable to send Discord audit log"));
}

async function recordCase(interaction: Interaction, action: string, targetUserId: string, reason?: string) {
  if (!interaction.guild) return;
  if (db) {
    await db.insert(moderationCases).values({
      id: randomUUID(),
      guildId: interaction.guild.id,
      targetUserId,
      moderatorUserId: interaction.user.id,
      action,
      reason: reason ?? null,
    });
  }
  await logAction(interaction, `Moderation: ${action}`, `Target: <@${targetUserId}>\nModerator: <@${interaction.user.id}>\nReason: ${reason ?? "No reason provided"}`);
}

async function handleTicket(interaction: any) {
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === "setup") {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return interaction.reply({ content: "You need Manage Server to configure tickets.", ephemeral: true });
    const logChannel = interaction.options.getChannel("log_channel", true);
    if (db) {
      await db.insert(guildSettings).values({ guildId: interaction.guild.id, logChannelId: logChannel.id }).onConflictDoUpdate({
        target: guildSettings.guildId,
        set: { logChannelId: logChannel.id, updatedAt: new Date() },
      });
    }
    const button = new ButtonBuilder()
      .setCustomId("create_ticket")
      .setLabel("Create Ticket")
      .setStyle(ButtonStyle.Primary);
    await interaction.channel.send({
      embeds: [
        new EmbedBuilder()
          .setTitle("Need help?")
          .setDescription("Press the button below to open a private support ticket with the moderation team.")
          .setColor(0x7c5cff),
      ],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)],
    });
    return interaction.reply({ content: `Ticket and moderation logs will be sent to ${logChannel}.${dbEnabled ? "" : " (Note: no database is configured, so this setting won't be remembered after a restart.)"}`, ephemeral: true });
  }
  if (subcommand === "create") {
    return createTicket(interaction);
  }
  if (subcommand === "close") {
    if (!interaction.channel || interaction.channel.type !== ChannelType.GuildText || !interaction.channel.name.startsWith("ticket-")) return interaction.reply({ content: "This command can only be used inside a ticket channel.", ephemeral: true });
    await logAction(interaction, "Ticket closed", `Channel: #${interaction.channel.name}\nClosed by: <@${interaction.user.id}>`);
    await interaction.reply("This ticket will close in 5 seconds.");
    setTimeout(() => interaction.channel?.delete("Ticket closed").catch(() => undefined), 5000);
  }
}

async function createTicket(interaction: any) {
  await interaction.deferReply({ ephemeral: true });
  const settings = await getSettings(interaction.guild.id);
  const channel = await interaction.guild.channels.create({
    name: `ticket-${interaction.user.username}`.toLowerCase().slice(0, 90),
    type: ChannelType.GuildText,
    parent: settings?.ticketCategoryId ?? undefined,
    permissionOverwrites: [
      { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
      ...(settings?.ticketSupportRoleId ? [{ id: settings.ticketSupportRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }] : []),
    ],
  });
  await channel.send({ content: `<@${interaction.user.id}>`, embeds: [new EmbedBuilder().setTitle("Support ticket opened").setDescription("Please describe your issue. A moderator will be with you shortly.\n\nUse `/ticket close` when resolved.").setColor(0x57d9a3)] });
  await logAction(interaction, "Ticket opened", `Channel: ${channel}\nOpened by: <@${interaction.user.id}>`);
  return interaction.editReply({ content: `Your private ticket is ready: ${channel}` });
}

async function handleModeration(interaction: any) {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) && ["warn", "mute"].includes(interaction.commandName)) return interaction.reply({ content: "You need Moderate Members permission.", ephemeral: true });
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.KickMembers) && interaction.commandName === "kick") return interaction.reply({ content: "You need Kick Members permission.", ephemeral: true });
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers) && interaction.commandName === "ban") return interaction.reply({ content: "You need Ban Members permission.", ephemeral: true });
  const user = interaction.options.getUser("member", true);
  const reason = interaction.options.getString("reason") ?? "No reason provided";
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: "That member is not in this server.", ephemeral: true });
  if (interaction.commandName === "warn") await recordCase(interaction, "warn", user.id, reason);
  if (interaction.commandName === "mute") {
    const minutes = interaction.options.getInteger("minutes", true);
    await member.timeout(minutes * 60_000, reason);
    await recordCase(interaction, "mute", user.id, `${reason} (${minutes} minutes)`);
  }
  if (interaction.commandName === "kick") { await member.kick(reason); await recordCase(interaction, "kick", user.id, reason); }
  if (interaction.commandName === "ban") { await member.ban({ reason }); await recordCase(interaction, "ban", user.id, reason); }
  return interaction.reply({ content: `${interaction.commandName} action recorded for ${user}.`, ephemeral: true });
}

export async function startDiscordBot() {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    logger.warn("DISCORD_BOT_TOKEN is not configured; Discord bot is disabled");
    return;
  }
  if (!dbEnabled) {
    logger.warn("DATABASE_URL is not configured; ticket settings and moderation-case history won't be persisted");
  }
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
  client.once(Events.ClientReady, async (readyClient) => {
    logger.info({ user: readyClient.user.tag }, "Discord bot connected");
    const rest = new REST({ version: "10" }).setToken(token);
    await rest.put(Routes.applicationCommands(readyClient.user.id), { body: commands });
    logger.info("Discord slash commands registered");
  });
  client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.guild) return;
    try {
      if (interaction.isButton() && interaction.customId === "create_ticket") await createTicket(interaction as ButtonInteraction);
      else if (!interaction.isChatInputCommand()) return;
      else if (interaction.commandName === "ticket") await handleTicket(interaction);
      else if (["warn", "mute", "kick", "ban"].includes(interaction.commandName)) await handleModeration(interaction);
      else if (interaction.commandName === "clear") {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) return interaction.reply({ content: "You need Manage Messages permission.", ephemeral: true });
        const amount = interaction.options.getInteger("amount", true);
        await (interaction.channel as TextChannel).bulkDelete(amount, true);
        await interaction.reply({ content: `Deleted ${amount} recent messages.`, ephemeral: true });
      }
    } catch (error) {
      const command = interaction.isChatInputCommand()
        ? interaction.commandName
        : interaction.isButton()
          ? interaction.customId
          : interaction.type;
      logger.error({ error, command }, "Discord interaction failed");
      if (interaction.isRepliable() && !interaction.replied) await interaction.reply({ content: "Something went wrong while running that command.", ephemeral: true });
    }
    return undefined;
  });
  await client.login(token);
}
