const TelegramBot = require('node-telegram-bot-api');
const { Pool } = require('pg');
const crypto = require("crypto");

const token = process.env.BOT_TOKEN;
const bot = new TelegramBot(token, {
  polling: {
    params: {
      allowed_updates: ["message", "callback_query", "chat_member"]
    }
  }
});

// ==========================
// ERROR HANDLER
// ==========================
bot.on("polling_error", (err) => console.error("Polling error:", err.message));
process.on("unhandledRejection", (err) => console.error("Unhandled rejection:", err.message));
process.on("uncaughtException", (err) => console.error("Uncaught exception:", err.message));

// ==========================
// DATABASE CONNECTION
// ==========================
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const botUsername = "seducteasemedia_bot";
const OWNER_ID = 1388479642;

// CHANNEL WAJIB JOIN
const CHANNEL_USERNAME = "@seducteasech";

// GROUP WAJIB JOIN (grup privat pakai Chat ID)
const GROUP_ID = -1004337666009;

// GROUP VIP (grup privat pakai Chat ID)
const VIP_GROUP_ID = -1004424287067;

// LINK INVITE GRUP
const GROUP_INVITE_LINK = "https://t.me/+YbuW46Lf8zg3ZGFl";

// Caption yang otomatis muncul di konten
const CONTENT_CAPTION = `<b>❗INI HANYA PREVIEW❗</b>
Full durasi &amp; konten selengkapnya ada di grup VIP.

💎 <b>JOIN VIP SEDUCTEASE — PROMO AKHIR TAHUN</b>
💸 <s>50K</s> ➔ <b>ONLY 25K</b>

✅ Akses 10.000+ konten (All Kategori, tanpa dipisah)
✅ Tinggal play langsung di grup, update 24/7
✅ Sekali bayar, akses selamanya

📩 <b>PC:</b> @mieayampangsit18
⭐️ <b>Testi:</b> @testivipseductease`;

// ==========================
// STATE
// ==========================
const pendingUploads = {};
const vipLinkLimits = {};

// ==========================
// HELPER: KIRIM TEKS PANJANG
// ==========================
async function sendLongMessage(chatId, header, entries) {
  let text = header;

  for (const entry of entries) {
    if (text.length + entry.length > 3500) {
      await bot.sendMessage(chatId, text);
      text = "";
      await new Promise(resolve => setTimeout(resolve, 350));
    }
    text += entry;
  }

  if (text.trim().length > 0) {
    await bot.sendMessage(chatId, text);
  }
}

// ==========================
// GENERATE RANDOM CODE
// ==========================
function generateCode() {
  return crypto.randomBytes(24).toString("base64")
    .replace(/\+/g, "A")
    .replace(/\//g, "B")
    .replace(/=/g, "");
}

// ==========================
// CREATE TABLE
// ==========================
(async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS videos (
        id SERIAL PRIMARY KEY,
        kode TEXT UNIQUE,
        file_id TEXT,
        judul TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS media_items (
        id SERIAL PRIMARY KEY,
        video_id INTEGER REFERENCES videos(id) ON DELETE CASCADE,
        file_id TEXT NOT NULL,
        type TEXT NOT NULL,
        urutan INTEGER DEFAULT 0
      );
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS admins (
        id BIGINT PRIMARY KEY
      );
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS vip_links (
        invite_link TEXT PRIMARY KEY,
        member_limit INTEGER NOT NULL,
        joined_users TEXT DEFAULT '[]'
      );
    `);

    await pool.query(
      "INSERT INTO admins (id) VALUES ($1) ON CONFLICT DO NOTHING",
      [OWNER_ID]
    );

    // Muat ulang link VIP aktif dari database
    const savedLinks = await pool.query("SELECT invite_link, member_limit, joined_users FROM vip_links");
    savedLinks.rows.forEach(r => {
      vipLinkLimits[r.invite_link] = {
        limit: r.member_limit,
        joined: new Set(JSON.parse(r.joined_users || "[]"))
      };
    });

    console.log("✅ Database ready");
  } catch (err) {
    console.error("❌ Database init error:", err.message);
  }
})();

// ==========================
// CEK ADMIN
// ==========================
async function isAdmin(userId) {
  const result = await pool.query(
    "SELECT id FROM admins WHERE id=$1",
    [userId]
  );

  return result.rows.length > 0;
}

// ==========================
// CEK JOIN CHANNEL & GROUP
// ==========================
async function checkMembership(userId) {
  try {
    const channel = await bot.getChatMember(CHANNEL_USERNAME, userId);
    const group = await bot.getChatMember(GROUP_ID, userId);

    const allowed = ["member", "administrator", "creator"];

    if (!allowed.includes(channel.status)) return false;
    if (!allowed.includes(group.status)) return false;

    return true;
  } catch {
    return false;
  }
}

// ==========================
// KIRIM SEMUA MEDIA UNTUK 1 KODE
// ==========================
async function sendContent(chatId, kode) {
  const post = await pool.query(
    "SELECT id, file_id FROM videos WHERE kode=$1",
    [kode]
  );

  if (post.rows.length === 0) return false;

  const row = post.rows[0];

  const mediaRes = await pool.query(
    "SELECT file_id, type FROM media_items WHERE video_id=$1 ORDER BY urutan ASC, id ASC",
    [row.id]
  );

  let items = mediaRes.rows;

  if (items.length === 0 && row.file_id) {
    items = [{ file_id: row.file_id, type: "video" }];
  }

  if (items.length === 0) return false;

  const capOpts = { caption: CONTENT_CAPTION, parse_mode: "HTML" };

  for (let i = 0; i < items.length; i += 10) {
    const chunk = items.slice(i, i + 10);
    const withCaption = i === 0;

    if (chunk.length === 1) {
      const m = chunk[0];
      const opts = withCaption
        ? { protect_content: true, ...capOpts }
        : { protect_content: true };

      if (m.type === "photo")
        await bot.sendPhoto(chatId, m.file_id, opts);
      else
        await bot.sendVideo(chatId, m.file_id, opts);
    } else {
      await bot.sendMediaGroup(
        chatId,
        chunk.map((m, idx) => {
          const item = { type: m.type, media: m.file_id };
          if (withCaption && idx === 0) {
            item.caption = CONTENT_CAPTION;
            item.parse_mode = "HTML";
          }
          return item;
        }),
        { protect_content: true }
      );
    }
  }

  return true;
}

// ==========================
// GENERATE LINK VIP LIMITED-USE (/vip_1, /vip_5, dst)
// ==========================
bot.onText(/^\/vip_(\d+)$/, async (msg, match) => {
  try {
    const admin = await isAdmin(msg.chat.id);
    if (!admin)
      return bot.sendMessage(msg.chat.id, "❌ Hanya admin.");

    const limit = parseInt(match[1], 10);

    if (limit < 1 || limit > 99999) {
      return bot.sendMessage(msg.chat.id, "⚠️ Jumlah kuota harus antara 1 sampai 99.999.");
    }

    const nowWIB = new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });

    const linkName = `VIP ${limit} slot (${nowWIB})`.slice(0, 32);

    const invite = await bot.createChatInviteLink(VIP_GROUP_ID, {
      name: linkName,
      member_limit: limit
    });

    vipLinkLimits[invite.invite_link] = {
      limit,
      joined: new Set()
    };

    await pool.query(
      "INSERT INTO vip_links (invite_link, member_limit, joined_users) VALUES ($1, $2, '[]') ON CONFLICT DO NOTHING",
      [invite.invite_link, limit]
    );

    await bot.sendMessage(
      msg.chat.id,
`🎟 <b>LINK UNDANGAN GRUP VIP</b>

🔗 ${invite.invite_link}

👥 <b>Kuota:</b> ${limit} orang
🔒 <b>Status:</b> Otomatis dicabut permanen setelah ${limit} orang masuk`,
      {
        parse_mode: "HTML",
        disable_web_page_preview: true
      }
    );
  } catch (err) {
    console.error("Error /vip_:", err.response?.body || err.message);
    bot.sendMessage(
      msg.chat.id,
      `⚠️ Gagal membuat link VIP: ${err.response?.body?.description || err.message}\n\nPastikan bot sudah menjadi Admin di grup VIP dengan izin "Invite Users via Link" aktif.`
    );
  }
});

// ==========================
// REVOKE LINK VIP MANUAL (/revokevip https://t.me/+...)
// ==========================
bot.onText(/^\/revokevip\s+(https:\/\/t\.me\/\+\S+)$/, async (msg, match) => {
  try {
    const admin = await isAdmin(msg.chat.id);
    if (!admin)
      return bot.sendMessage(msg.chat.id, "❌ Hanya admin.");

    const targetLink = match[1].trim();

    await bot.revokeChatInviteLink(VIP_GROUP_ID, targetLink);
    delete vipLinkLimits[targetLink];
    await pool.query("DELETE FROM vip_links WHERE invite_link=$1", [targetLink]);

    bot.sendMessage(msg.chat.id, `✅ Tautan berhasil dicabut:\n${targetLink}`, {
      disable_web_page_preview: true
    });
  } catch (err) {
    bot.sendMessage(
      msg.chat.id,
      `⚠️ Gagal mencabut tautan: ${err.response?.body?.description || err.message}`
    );
  }
});

// ==========================
// PANTAU USER MASUK VIA LINK VIP & REVOKE OTOMATIS
// ==========================
bot.on("chat_member", async (update) => {
  try {
    if (update.chat.id !== VIP_GROUP_ID) return;

    const oldStatus = update.old_chat_member?.status;
    const newStatus = update.new_chat_member?.status;
    const rawInviteLink = update.invite_link?.invite_link;

    const wasOut = ["left", "kicked"].includes(oldStatus);
    const isNowIn = ["member", "restricted"].includes(newStatus);

    if (!wasOut || !isNowIn || !rawInviteLink) return;

    // Telegram menyensor ujung invite_link di update dengan "..." -> ambil prefix sebelum "..."
    const cleanPrefix = rawInviteLink.replace(/\.\.\.$/, "");
    const matchedFullLink = Object.keys(vipLinkLimits).find(fullLink =>
      fullLink === rawInviteLink || fullLink.startsWith(cleanPrefix)
    );

    if (!matchedFullLink) return;

    const tracker = vipLinkLimits[matchedFullLink];
    tracker.joined.add(update.new_chat_member.user.id);

    await pool.query(
      "UPDATE vip_links SET joined_users=$1 WHERE invite_link=$2",
      [JSON.stringify([...tracker.joined]), matchedFullLink]
    );

    if (tracker.joined.size >= tracker.limit) {
      await bot.revokeChatInviteLink(VIP_GROUP_ID, matchedFullLink);
      delete vipLinkLimits[matchedFullLink];
      await pool.query("DELETE FROM vip_links WHERE invite_link=$1", [matchedFullLink]);

      bot.sendMessage(
        OWNER_ID,
        `🔒 Link VIP kuota <b>${tracker.limit} orang</b> sudah terpakai penuh (${tracker.joined.size}/${tracker.limit}) dan otomatis dicabut permanen.`,
        { parse_mode: "HTML" }
      ).catch(() => {});
    }
  } catch (err) {
    console.error("Error revoke VIP link:", err.response?.body || err.message);
  }
});

// ==========================
// ADD ADMIN
// ==========================
bot.onText(/\/addadmin (\d+)/, async (msg, match) => {
  try {
    if (msg.chat.id !== OWNER_ID)
      return bot.sendMessage(msg.chat.id, "❌ Hanya owner.");

    const id = match[1];

    await pool.query(
      "INSERT INTO admins (id) VALUES ($1) ON CONFLICT DO NOTHING",
      [id]
    );

    bot.sendMessage(msg.chat.id, "✅ Admin ditambahkan");
  } catch (err) {
    console.error("Error /addadmin:", err.message);
    bot.sendMessage(msg.chat.id, `⚠️ Gagal menambah admin: ${err.message}`);
  }
});

// ==========================
// LIST ADMIN
// ==========================
bot.onText(/\/listadmin/, async msg => {
  try {
    if (msg.chat.id !== OWNER_ID)
      return bot.sendMessage(msg.chat.id, "❌ Hanya owner.");

    const res = await pool.query("SELECT id FROM admins");

    const entries = res.rows.map((r, i) =>
      r.id == OWNER_ID ? `${i + 1}. ${r.id} (OWNER)\n` : `${i + 1}. ${r.id}\n`
    );

    await sendLongMessage(msg.chat.id, "📋 Daftar Admin\n\n", entries);
  } catch (err) {
    console.error("Error /listadmin:", err.message);
    bot.sendMessage(msg.chat.id, `⚠️ Gagal memuat daftar admin: ${err.message}`);
  }
});

// ==========================
// REMOVE ADMIN
// ==========================
bot.onText(/\/removeadmin (\d+)/, async (msg, match) => {
  try {
    if (msg.chat.id !== OWNER_ID)
      return bot.sendMessage(msg.chat.id, "❌ Hanya owner.");

    const id = parseInt(match[1]);

    if (id === OWNER_ID)
      return bot.sendMessage(msg.chat.id, "❌ Owner tidak bisa dihapus.");

    await pool.query(
      "DELETE FROM admins WHERE id=$1",
      [id]
    );

    bot.sendMessage(msg.chat.id, "✅ Admin dihapus");
  } catch (err) {
    console.error("Error /removeadmin:", err.message);
    bot.sendMessage(msg.chat.id, `⚠️ Gagal menghapus admin: ${err.message}`);
  }
});

// ==========================
// MY ID
// ==========================
bot.onText(/\/myid/, msg => {
  bot.sendMessage(msg.chat.id, `🆔 ID kamu: ${msg.chat.id}`);
});

// ==========================
// LIST VIDEO
// ==========================
bot.onText(/\/listvideo/, async msg => {
  try {
    const admin = await isAdmin(msg.chat.id);

    if (!admin)
      return bot.sendMessage(msg.chat.id, "❌ Hanya admin.");

    const res = await pool.query(`
      SELECT v.id, v.judul, v.kode,
             COUNT(m.id) AS jumlah
      FROM videos v
      LEFT JOIN media_items m ON m.video_id = v.id
      GROUP BY v.id
      ORDER BY v.created_at DESC
    `);

    if (res.rows.length === 0)
      return bot.sendMessage(msg.chat.id, "📭 Belum ada konten.");

    const entries = res.rows.map((r, i) => {
      const jumlah = parseInt(r.jumlah) || 1;
      return `${i + 1}. ${r.judul} (${r.id}) — ${jumlah} media\n🔗 https://t.me/${botUsername}?start=${r.kode}\n\n`;
    });

    await sendLongMessage(
      msg.chat.id,
      `📋 Daftar Konten (Total: ${res.rows.length})\n\n`,
      entries
    );
  } catch (err) {
    console.error("Error /listvideo:", err.message);
    bot.sendMessage(msg.chat.id, `⚠️ Gagal memuat daftar: ${err.message}`);
  }
});

// ==========================
// HAPUS VIDEO
// ==========================
bot.onText(/\/hapus_(\d+)/, async (msg, match) => {
  try {
    const admin = await isAdmin(msg.chat.id);

    if (!admin)
      return bot.sendMessage(msg.chat.id, "❌ Hanya admin.");

    const id = parseInt(match[1]);

    const res = await pool.query(
      "SELECT judul FROM videos WHERE id=$1",
      [id]
    );

    if (res.rows.length === 0)
      return bot.sendMessage(msg.chat.id, "❌ Konten tidak ditemukan.");

    const judul = res.rows[0].judul;

    await pool.query("DELETE FROM videos WHERE id=$1", [id]);

    bot.sendMessage(msg.chat.id, `✅ Konten "${judul}" berhasil dihapus.`);
  } catch (err) {
    console.error("Error /hapus:", err.message);
    bot.sendMessage(msg.chat.id, `⚠️ Gagal menghapus konten: ${err.message}`);
  }
});

// ==========================
// BATAL UPLOAD
// ==========================
bot.onText(/\/batal/, async msg => {
  try {
    const admin = await isAdmin(msg.chat.id);
    if (!admin) return;

    const state = pendingUploads[msg.chat.id];

    if (!state)
      return bot.sendMessage(msg.chat.id, "⚠️ Tidak ada proses upload yang aktif.");

    clearTimeout(state.timer);
    delete pendingUploads[msg.chat.id];

    bot.sendMessage(msg.chat.id, "✅ Upload dibatalkan.");
  } catch (err) {
    console.error("Error /batal:", err.message);
  }
});

// ==========================
// ADMIN UPLOAD MEDIA
// ==========================
bot.on("message", async msg => {
  try {
    const isPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const isVideo = !!msg.video;

    if (!isPhoto && !isVideo) return;

    const chatId = msg.chat.id;

    const admin = await isAdmin(chatId);
    if (!admin) return;

    if (!pendingUploads[chatId])
      pendingUploads[chatId] = { items: [], timer: null };

    const state = pendingUploads[chatId];

    if (isPhoto) {
      state.items.push({
        file_id: msg.photo[msg.photo.length - 1].file_id,
        type: "photo",
        message_id: msg.message_id
      });
    } else {
      state.items.push({
        file_id: msg.video.file_id,
        type: "video",
        message_id: msg.message_id
      });
    }

    clearTimeout(state.timer);

    state.timer = setTimeout(() => {
      if (!pendingUploads[chatId]) return;

      const total = state.items.length;
      const foto = state.items.filter(i => i.type === "photo").length;
      const video = total - foto;

      bot.sendMessage(chatId,
`📥 ${total} media diterima (${foto} foto, ${video} video)

➕ Kirim media lagi kalau mau ditambah
📝 Atau ketik judul untuk menyelesaikan & membuat link

(ketik /batal untuk membatalkan)`
      );
    }, 1500);
  } catch (err) {
    console.error("Error upload media:", err.message);
  }
});

// ==========================
// TERIMA JUDUL DARI ADMIN
// ==========================
bot.on("message", async msg => {
  try {
    const chatId = msg.chat.id;

    const state = pendingUploads[chatId];

    if (!state || state.items.length === 0) return;
    if (!msg.text) return;
    if (msg.text.startsWith("/")) return;

    const admin = await isAdmin(chatId);
    if (!admin) return;

    const judul = msg.text.trim();
    const kode = generateCode();

    const items = [...state.items].sort((a, b) => a.message_id - b.message_id);

    clearTimeout(state.timer);
    delete pendingUploads[chatId];

    const ins = await pool.query(
      "INSERT INTO videos (kode, judul) VALUES ($1, $2) RETURNING id",
      [kode, judul]
    );

    const videoId = ins.rows[0].id;

    for (let i = 0; i < items.length; i++) {
      await pool.query(
        "INSERT INTO media_items (video_id, file_id, type, urutan) VALUES ($1, $2, $3, $4)",
        [videoId, items[i].file_id, items[i].type, i]
      );
    }

    const link = `https://t.me/${botUsername}?start=${kode}`;

    const template = `${judul}

${link}

SELENGKAPNYA DI GRUP VlP
10.000+ KONTEN UPDATE 24/7

💸𝟓𝟎𝐊 ➔ 𝐎𝐍𝐋𝐘 𝟐𝟓𝐊💸
(ᴘʀᴏᴍᴏ ᴋʜᴜsᴜs ᴀᴋʜɪʀ ᴛᴀʜᴜɴ)

pc @mieayampangsit18
testi @testivipseductease`;

    bot.sendMessage(chatId, template);
  } catch (err) {
    console.error("Error simpan konten:", err.message);
    bot.sendMessage(msg.chat.id, `⚠️ Gagal menyimpan konten: ${err.message}`);
  }
});

// ==========================
// START WITH LINK
// ==========================
bot.onText(/\/start (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const kode = match[1];

  const joined = await checkMembership(chatId);

  if (!joined) {
    return bot.sendMessage(
      chatId,
`🔒 <b>AKSES TERKUNCI!</b>

Untuk membuka dan menonton konten eksklusif ini, kamu wajib bergabung ke <b>Channel</b> &amp; <b>Grup</b> kami terlebih dahulu 👇

<i>Setelah join keduanya, klik tombol verifikasi di bawah!</i>`,
      {
        parse_mode: "HTML",
        message_effect_id: "5104841245755180586",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "📢 Join Channel",
                url: `https://t.me/${CHANNEL_USERNAME.replace("@", "")}`
              },
              {
                text: "👥 Join Grup",
                url: GROUP_INVITE_LINK
              }
            ],
            [
              {
                text: "✅ Saya Sudah Join",
                callback_data: `ck_${kode}`
              }
            ]
          ]
        }
      }
    );
  }

  try {
    const ok = await sendContent(chatId, kode);
    if (!ok) bot.sendMessage(chatId, "❌ Konten tidak ditemukan");
  } catch (err) {
    console.error("sendContent error:", err.message);
    bot.sendMessage(chatId, "⚠️ Gagal mengirim konten, coba lagi nanti.");
  }
});

// ==========================
// CEK ULANG JOIN
// ==========================
bot.on("callback_query", async query => {
  const chatId = query.message.chat.id;
  const data = query.data;

  if (!data.startsWith("ck_")) return;

  const kode = data.slice("ck_".length);

  const joined = await checkMembership(chatId);

  if (!joined) {
    return bot.answerCallbackQuery(query.id, {
      text: "❌ Kamu belum join",
      show_alert: true
    });
  }

  try {
    const ok = await sendContent(chatId, kode);

    if (!ok) {
      return bot.answerCallbackQuery(query.id, {
        text: "❌ Konten tidak ditemukan",
        show_alert: true
      });
    }
  } catch (err) {
    console.error("sendContent error:", err.message);
    return bot.answerCallbackQuery(query.id, {
      text: "⚠️ Gagal mengirim konten",
      show_alert: true
    });
  }

  bot.answerCallbackQuery(query.id);
});

// ==========================
// START BIASA
// ==========================
bot.onText(/\/start$/, async msg => {
  try {
    const admin = await isAdmin(msg.chat.id);

    if (admin) {
      return bot.sendMessage(msg.chat.id,
`📤 Panduan Admin

Kirim foto/video (boleh banyak sekaligus) → ketik judul → link langsung muncul

📋 Command:
/vip_(jumlah) — buat link grup VIP terbatas, contoh: /vip_1 atau /vip_5
/revokevip (link) — cabut link VIP secara manual
/listvideo — lihat semua konten
/hapus_(id) — hapus konten, contoh: /hapus_1
/batal — batalkan upload
/listadmin — daftar admin
/addadmin (id) — tambah admin
/removeadmin (id) — hapus admin
/myid — lihat ID kamu`
      );
    }

    const joined = await checkMembership(msg.chat.id);

    if (joined) {
      return bot.sendMessage(msg.chat.id,
        "✅ Kamu sudah join! Klik link dari channel kami untuk menonton konten.",
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "Ke Channel",
                  url: `https://t.me/${CHANNEL_USERNAME.replace("@", "")}`
                }
              ]
            ]
          }
        }
      );
    }

    bot.sendMessage(
      msg.chat.id,
`👋 <b>Halo!</b>

Untuk mendapatkan dan menonton konten eksklusif, silakan bergabung ke <b>Channel</b> &amp; <b>Grup</b> kami terlebih dahulu ya 👇`,
      {
        parse_mode: "HTML",
        message_effect_id: "5046509860389126442",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "📢 Join Channel",
                url: `https://t.me/${CHANNEL_USERNAME.replace("@", "")}`
              },
              {
                text: "👥 Join Grup",
                url: GROUP_INVITE_LINK
              }
            ]
          ]
        }
      }
    );
  } catch (err) {
    console.error("Error /start:", err.message);
  }
});
