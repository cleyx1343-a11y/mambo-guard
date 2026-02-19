import fs from "fs";
import {
  Client,
  GatewayIntentBits,
  AuditLogEvent,
  EmbedBuilder,
  PermissionsBitField
} from "discord.js";
import config from "./config.json" assert { type: "json" };

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration
  ]
});

//////////////////////////////
// FILE MEMORY SYSTEM
//////////////////////////////

const loadJSON = (file, fallback = {}) => {
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
  return JSON.parse(fs.readFileSync(file));
};

const saveJSON = (file, data) => {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};

let whitelist = loadJSON("whitelist.json");
let guilds = loadJSON("guilds.json");

//////////////////////////////
// UTILITIES
//////////////////////////////

const logEmbed = (title, desc, color = 0xff0000) =>
  new EmbedBuilder()
    .setTitle(title)
    .setDescription(desc)
    .setColor(color)
    .setTimestamp();

const isWhitelisted = (id) => whitelist[id];

const punish = async (guild, executorId, reason) => {
  try {
    if (isWhitelisted(executorId)) return;

    const member = await guild.members.fetch(executorId).catch(() => null);
    if (!member) return;

    await member.ban({ reason: `GUARD: ${reason}` }).catch(() => {});
  } catch {}
};

const logToGuild = async (guild, embed) => {
  const logChannelId = guilds[guild.id]?.logChannel;
  if (!logChannelId) return;

  const channel = guild.channels.cache.get(logChannelId);
  if (channel) channel.send({ embeds: [embed] }).catch(() => {});
};

//////////////////////////////
// READY
//////////////////////////////

client.once("ready", () => {
  console.log(`🛡️ OP GUARD ONLINE AS ${client.user.tag}`);
});

//////////////////////////////
// COMMANDS
//////////////////////////////

client.on("messageCreate", async (msg) => {
  if (!msg.guild) return;
  if (!msg.member.permissions.has(PermissionsBitField.Flags.Administrator)) return;

  const args = msg.content.split(" ");
  const cmd = args.shift()?.toLowerCase();

  if (cmd === "!whitelist") {
    const action = args[0];
    const id = args[1];

    if (action === "add" && id) {
      whitelist[id] = true;
      saveJSON("whitelist.json", whitelist);
      msg.reply({ embeds: [logEmbed("Whitelist Added", `ID: ${id}`, 0x00ff00)] });
    }

    if (action === "remove" && id) {
      delete whitelist[id];
      saveJSON("whitelist.json", whitelist);
      msg.reply({ embeds: [logEmbed("Whitelist Removed", `ID: ${id}`)] });
    }
  }

  if (cmd === "!setlog" && msg.mentions.channels.first()) {
    const channel = msg.mentions.channels.first();
    guilds[msg.guild.id] = { logChannel: channel.id };
    saveJSON("guilds.json", guilds);
    msg.reply("Log channel set.");
  }
});

//////////////////////////////
// ROLE UPDATE PROTECTION
//////////////////////////////

client.on("guildMemberUpdate", async (oldMember, newMember) => {
  const addedRoles = newMember.roles.cache.filter(r => !oldMember.roles.cache.has(r.id));
  const removedRoles = oldMember.roles.cache.filter(r => !newMember.roles.cache.has(r.id));

  if (!addedRoles.size && !removedRoles.size) return;

  const logs = await newMember.guild.fetchAuditLogs({
    limit: 1,
    type: AuditLogEvent.MemberRoleUpdate
  });

  const entry = logs.entries.first();
  if (!entry) return;

  const executor = entry.executor;
  if (!executor) return;
  if (isWhitelisted(executor.id)) return;

  for (const role of addedRoles.values()) {
    if (role.permissions.has(PermissionsBitField.Flags.Administrator)) {
      await newMember.roles.remove(role).catch(() => {});
      await punish(newMember.guild, executor.id, "Gave Administrator role");
      await logToGuild(newMember.guild,
        logEmbed("🚨 Admin Role Given",
          `${executor.tag} gave admin to ${newMember.user.tag} and was banned.`)
      );
    }
  }
});

//////////////////////////////
// ROLE CREATE PROTECTION
//////////////////////////////

client.on("roleCreate", async (role) => {
  if (!role.permissions.has(PermissionsBitField.Flags.Administrator)) return;

  const logs = await role.guild.fetchAuditLogs({
    limit: 1,
    type: AuditLogEvent.RoleCreate
  });

  const entry = logs.entries.first();
  if (!entry) return;

  const executor = entry.executor;
  if (isWhitelisted(executor.id)) return;

  await role.delete().catch(() => {});
  await punish(role.guild, executor.id, "Created Admin role");

  await logToGuild(role.guild,
    logEmbed("🚨 Admin Role Created",
      `${executor.tag} created admin role and was banned.`)
  );
});

//////////////////////////////
// ROLE DELETE PROTECTION
//////////////////////////////

client.on("roleDelete", async (role) => {
  if (!role.permissions.has(PermissionsBitField.Flags.Administrator)) return;

  const logs = await role.guild.fetchAuditLogs({
    limit: 1,
    type: AuditLogEvent.RoleDelete
  });

  const entry = logs.entries.first();
  if (!entry) return;

  const executor = entry.executor;
  if (isWhitelisted(executor.id)) return;

  await punish(role.guild, executor.id, "Deleted Admin role");

  await logToGuild(role.guild,
    logEmbed("🚨 Admin Role Deleted",
      `${executor.tag} deleted admin role and was banned.`)
  );
});

//////////////////////////////
// ROLE UPDATE (ADMIN ADDED)
//////////////////////////////

client.on("roleUpdate", async (oldRole, newRole) => {
  if (
    !oldRole.permissions.has(PermissionsBitField.Flags.Administrator) &&
    newRole.permissions.has(PermissionsBitField.Flags.Administrator)
  ) {
    const logs = await newRole.guild.fetchAuditLogs({
      limit: 1,
      type: AuditLogEvent.RoleUpdate
    });

    const entry = logs.entries.first();
    if (!entry) return;

    const executor = entry.executor;
    if (isWhitelisted(executor.id)) return;

    await newRole.delete().catch(() => {});
    await punish(newRole.guild, executor.id, "Modified role to Admin");

    await logToGuild(newRole.guild,
      logEmbed("🚨 Role Elevated to Admin",
        `${executor.tag} modified role to admin and was banned.`)
    );
  }
});

//////////////////////////////

client.login(config.token);
