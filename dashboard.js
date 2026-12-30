import { auth } from "./firebase.js";
import { onAuthStateChanged, signOut, deleteUser }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDocs,
  collection,
  query,
  where,
  onSnapshot,
  setDoc,
  addDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
  increment
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const EXPIRE_MS = 600000;
const WA = "917093255198", TG = "RidezaSupport";
const CHAT_QUICK = ["I'm on the way", "Reached pickup", "Please come out", "Call me"];

const db = getFirestore(auth.app);
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const local = (k, d) => { try { return JSON.parse(localStorage.getItem("rzr_" + k)) ?? d; } catch { return d; } };
const keep = (k, v) => localStorage.setItem("rzr_" + k, JSON.stringify(v));
const cleanPhone = (v) => {
  const d = String(v ?? "").replace(/\D/g, "").slice(-10);
  return /^[6-9]\d{9}$/.test(d) ? d : "";
};

let user = null, online = false, note = "", date = "";
let here = null, sentAt = 0, statusSentAt = 0, rLatest = 0;
let maxKm = 8, commissionPct = 10;
let contact = {}, contactId = "", sentId = "", sentUpiId = "";
let unsubs = [], stopAlerts = null, stopContact = null;
let stopChat = null, chatRideId = "", chatMsgs = [], chatSeen = 0, chatOpen = false;
let ringTimer = null, ringMuted = false, audioCtx = null;
let renderRaf = 0, lastNavKey = "", docsLoaded = false;
const alerted = new Set();
const data = {
  driver: {}, docs: {}, docFiles: {}, wallet: {}, profile: {}, settings: {},
  bookings: [], ledger: [], notifications: [], messages: [], payReqs: []
};
const riderPhone = () => data.profile.phone || user?.phoneNumber || "";

const DOCS = [
  ["photo", "🧑", "Profile photo", true],
  ["licence", "🪪", "Driving Licence", true],
  ["rc", "🛵", "Vehicle RC", true],
  ["insurance", "📄", "Vehicle Insurance", true],
  ["puc", "🌿", "PUC Certificate", true],
  ["identity", "🆔", "Identity (masked Aadhaar / Voter ID)", true]
];
const RIDER_CANCEL_REASONS = [
  "Customer not answering",
  "Vehicle breakdown / puncture",
  "Pickup is too far / traffic",
  "Wrong pickup location",
  "Other"
];
const ICONS = {
  home: "M3 11l9-8 9 8v10h-6v-6H9v6H3z",
  requests: "M6 16v-5a6 6 0 1112 0v5l2 2H4zM10 21h4",
  earnings: "M4 20V10M12 20V4M20 20v-7",
  wallet: "M3 6h18v13H3zM16 12h5",
  profile: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c1-8 15-8 16 0",
  documents: "M6 3h9l4 4v14H6zM9 13l2 2 4-4",
  safety: "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"
};
const TE = {
  home: "హోమ్", requests: "రైడ్స్", earnings: "సంపాదన", wallet: "వాలెట్", profile: "ప్రొఫైల్",
  documents: "పత్రాలు", safety: "భద్రత", notifications: "నోటిఫికేషన్లు",
  personal: "వ్యక్తిగత వివరాలు", vehicle: "వాహన వివరాలు", verification: "ధృవీకరణ స్థితి",
  rating: "నా రేటింగ్", payments: "చెల్లింపు చరిత్ర", rides: "నా రైడ్స్",
  help: "సహాయం", settings: "సెట్టింగ్స్", language: "భాష",
  privacy: "గోప్యతా విధానం", terms: "నిబంధనలు"
};
const MENU = [
  ["personal", "Personal Information"], ["vehicle", "Vehicle Information"], ["documents", "Documents"],
  ["verification", "Verification Status"], ["rating", "My Rating"], ["earnings", "Earnings"],
  ["wallet", "Wallet"], ["payments", "Payment History"], ["rides", "My Rides"],
  ["help", "Help and Support"], ["safety", "Safety"], ["notifications", "Notifications"],
  ["settings", "Settings"], ["language", "Language"], ["privacy", "Privacy Policy"], ["terms", "Terms and Conditions"]
];

const icon = (n) => `<svg viewBox="0 0 24 24"><path d="${ICONS[n] || ICONS.documents}"/></svg>`;
const isTe = () => local("lang", "en") === "te";
const t = (en, te) => (isTe() ? te : en);
const title = (k) => (isTe() && TE[k]) || (MENU.find(m => m[0] === k)?.[1]) || k[0].toUpperCase() + k.slice(1);
const card = (html, cls = "") => `<div class="card ${cls}">${html}</div>`;
const row = (a, b) => `<div class="row"><span>${a}</span><strong>${b}</strong></div>`;
const empty = (h, p) => `<div class="empty"><h3>${h}</h3><p>${p}</p></div>`;
const button = (text, act, cls = "btn-primary") => `<button class="btn ${cls}" data-act="${act}">${text}</button>`;
const link = (text, href, cls = "btn-light") => `<a class="btn ${cls}" href="${href}">${text}</a>`;
const field = (name, label, value) => `<div class="field"><label>${label}</label><input name="${name}" maxlength="60" value="${esc(value)}"></div>`;
const money = (n) => "₹" + Math.round((Number(n) || 0) * 100) / 100;

const when = (ts) => ts?.toDate ? ts.toDate() : null;
const day = (d) => d ? d.toLocaleDateString("en-CA") : "";
const fmtTime = (ts) => ts?.toDate ? ts.toDate().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";
const completed = () => data.bookings.filter(b => b.status === "Completed");
const share = (b) => (b.fare || 0) - (b.commission || 0);
const pending = () => data.wallet.pending || 0;
const active = () => data.bookings.find(b => !["Completed", "Cancelled"].includes(b.status));
const save = (b, values) => setDoc(doc(db, "bookings", b.id), values, { merge: true });

/* ===== Continuous Ride Alert Ringtone ===== */
function chime() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const now = audioCtx.currentTime;
    [[880, 0], [1174, 0.22]].forEach(([freq, offset]) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.exponentialRampToValueAtTime(0.32, now + offset + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.3);
      o.connect(g);
      g.connect(audioCtx.destination);
      o.start(now + offset);
      o.stop(now + offset + 0.32);
    });
  } catch {}
}

function stopRing() {
  if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
  document.getElementById("rz-ride-alert")?.remove();
}

function startRideAlert(b, km) {
  ringMuted = false;
  if (Notification?.permission === "granted") {
    try { new Notification(`New ${b.vehicle} ride · ₹${b.fare}`, { body: `${km.toFixed(1)} km away · Tap to open` }); } catch {}
  }
  stopRing();
  const box = document.createElement("div");
  box.id = "rz-ride-alert";
  box.style.cssText = "position:fixed;top:12px;left:12px;right:12px;z-index:1500;padding:12px 14px;border-radius:14px;background:#12a063;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:space-between;gap:8px;box-shadow:0 8px 24px rgba(0,0,0,.28)";
  box.innerHTML = `<span id="rz-alert-open" style="flex:1;cursor:pointer">🔔 New ${esc(b.vehicle)} · ${km.toFixed(1)} km · ₹${esc(b.fare)}</span>
    <button id="rz-alert-mute" type="button" style="border:0;border-radius:9px;padding:7px 11px;background:#fff;color:#0e6f45;font-weight:800;font-size:12px">Mute</button>`;
  document.body.appendChild(box);
  box.querySelector("#rz-alert-open").onclick = () => { stopRing(); location.href = "live.html"; };
  box.querySelector("#rz-alert-mute").onclick = (e) => { e.stopPropagation(); ringMuted = true; stopRing(); };
  chime();
  navigator.vibrate?.([350, 120, 350]);
  ringTimer = setInterval(() => {
    if (ringMuted || active() || pending() >= 100) { stopRing(); return; }
    chime();
    navigator.vibrate?.([350, 120, 350]);
  }, 3000);
}

/* Document status across sub-docs (when loaded) + tiny status doc */
function docState(k) {
  const f = data.docFiles[k];
  const leg = data.docs[k];
  if (f?.status === "Approved" || leg === "Approved") return { status: "Approved", reason: "", hasImg: !!f?.data };
  if (f?.status === "Rejected" || leg === "Rejected") return { status: "Rejected", reason: f?.rejectReason || "", hasImg: !!f?.data };
  if (f?.data) return { status: "Submitted", reason: "", hasImg: true };
  if (leg === "Submitted") return { status: "Submitted", reason: "", hasImg: true };
  if (leg && String(leg).startsWith("data:image")) return { status: "Submitted", reason: "", hasImg: true };
  return { status: leg || "Not uploaded", reason: "", hasImg: false };
}

/* Rating calculated from real bookings */
const ratedRides = () => data.bookings.filter(b => Number(b.rating) >= 1 && Number(b.rating) <= 5);
function avgRating() {
  const list = ratedRides();
  if (list.length) return (list.reduce((s, b) => s + Number(b.rating), 0) / list.length).toFixed(1);
  return data.driver.rating ? String(data.driver.rating) : "";
}

function away(p) {
  if (!here || p?.lat == null || p?.lng == null) return Infinity;
  const r = Math.PI / 180;
  const h = Math.sin((p.lat - here.latitude) * r / 2) ** 2 +
    Math.cos(here.latitude * r) * Math.cos(p.lat * r) * Math.sin((p.lng - here.longitude) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function since(days) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return d;
}
function total(from, to) {
  return money(completed().filter(b => {
    const dt = when(b.completedAt);
    return dt && dt >= from && (!to || dt < to);
  }).reduce((sum, b) => sum + share(b), 0));
}
const week = () => since((new Date().getDay() + 6) % 7);
const month = () => since(new Date().getDate() - 1);

/* ===== 7-Day Earnings Bar Chart ===== */
function weekChartHtml() {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = since(i);
    const key = day(d);
    const sum = completed()
      .filter(b => day(when(b.completedAt)) === key)
      .reduce((s, b) => s + share(b), 0);
    days.push({ lbl: d.toLocaleDateString("en-IN", { weekday: "short" }).slice(0, 3), sum: Math.round(sum) });
  }
  const max = Math.max(100, ...days.map(x => x.sum));
  return card(
    `<strong style="display:block;margin-bottom:10px">${t("Last 7 days earnings", "గత 7 రోజుల సంపాదన")}</strong>
     <div style="display:flex;align-items:flex-end;gap:6px;height:130px;padding-top:14px">
       ${days.map(x => {
         const pct = Math.max(x.sum > 0 ? 10 : 3, Math.round((x.sum / max) * 100));
         return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;gap:4px">
           <span style="font-size:10px;font-weight:700;color:#142766">${x.sum > 0 ? "₹" + x.sum : ""}</span>
           <div style="width:100%;max-width:30px;height:${pct}%;background:${x.sum > 0 ? "#1d4ed8" : "#e3e8f4"};border-radius:7px 7px 3px 3px"></div>
           <span style="font-size:10px;color:#66708f">${x.lbl}</span>
         </div>`;
       }).join("")}
     </div>`
  );
}

/* ===== In-App Chat with Customer (bookings/{id}/messages) ===== */
function unreadChatCount() {
  if (!user) return 0;
  return chatMsgs.filter(m => m.senderId !== user.uid && (m.createdAt?.toMillis?.() || 0) > chatSeen).length;
}

function attachChat(rideId) {
  if (rideId === chatRideId) return;
  stopChat?.(); stopChat = null;
  chatRideId = rideId;
  chatMsgs = [];
  chatSeen = Number(localStorage.getItem("rChatSeen_" + rideId) || 0);
  if (!rideId) return;
  stopChat = onSnapshot(collection(db, "bookings", rideId, "messages"), (s) => {
    chatMsgs = s.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.createdAt?.toMillis?.() || Date.now()) - (b.createdAt?.toMillis?.() || Date.now()));
    if (chatOpen) {
      chatSeen = Date.now();
      localStorage.setItem("rChatSeen_" + rideId, String(chatSeen));
      paintChatBox();
    } else {
      scheduleRender();
    }
  }, () => {});
}

function paintChatBox() {
  const el = document.getElementById("rz-rchat-list");
  if (!el) return;
  el.innerHTML = chatMsgs.length
    ? chatMsgs.map(m => {
        const mine = m.senderId === user?.uid;
        return `<div style="max-width:82%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.35;word-break:break-word;align-self:${mine ? "flex-end" : "flex-start"};background:${mine ? "#1d4ed8" : "#e8ecf7"};color:${mine ? "#fff" : "#101936"}">
          ${esc(m.text)}<small style="display:block;font-size:10px;opacity:.7;margin-top:3px">${mine ? "You" : "Customer"} · ${fmtTime(m.createdAt) || "now"}</small>
        </div>`;
      }).join("")
    : `<p style="opacity:.6;text-align:center;margin:auto">No messages yet.</p>`;
  el.scrollTop = el.scrollHeight;
}

function openChatPanel() {
  const b = active();
  if (!b || !["Rider assigned", "Ride started"].includes(b.status)) return;
  attachChat(b.id);
  chatOpen = true;
  chatSeen = Date.now();
  localStorage.setItem("rChatSeen_" + b.id, String(chatSeen));
  document.getElementById("rz-chat-overlay")?.remove();
  const box = document.createElement("div");
  box.id = "rz-chat-overlay";
  box.style.cssText = "position:fixed;inset:0;z-index:2100;background:#f2f5fc;color:#101936;padding:14px;display:flex;flex-direction:column;gap:10px";
  box.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between">
      <button id="rz-rchat-close" type="button" style="border:0;border-radius:12px;padding:10px 14px;background:#fff;color:#1d4ed8;font-weight:700;box-shadow:0 2px 8px #0001">← Back</button>
      <strong>Chat · ${esc(contact.name || "Customer")}</strong>
      <span style="width:60px"></span>
    </div>
    <div id="rz-rchat-list" style="flex:1;overflow-y:auto;background:#fff;border-radius:16px;padding:12px;display:flex;flex-direction:column;gap:8px;box-shadow:0 4px 14px #101e5010"></div>
    <div style="display:flex;flex-wrap:wrap;gap:6px">
      ${CHAT_QUICK.map(q => `<button type="button" data-qchat="${esc(q)}" style="border:1px solid #cbd5f5;background:#fff;color:#142766;border-radius:999px;padding:7px 11px;font-size:12px;font-weight:600">${esc(q)}</button>`).join("")}
    </div>
    <form id="rz-rchat-form" style="display:flex;gap:8px" autocomplete="off">
      <input id="rz-rchat-input" maxlength="300" placeholder="Type a message..." style="flex:1;padding:12px 14px;border-radius:12px;border:1px solid #cbd5f5;font-size:14px">
      <button type="submit" style="border:0;border-radius:12px;padding:0 18px;background:#1d4ed8;color:#fff;font-weight:700">Send</button>
    </form>`;
  document.body.appendChild(box);
  box.querySelector("#rz-rchat-close").onclick = () => { chatOpen = false; box.remove(); scheduleRender(); };
  box.querySelectorAll("[data-qchat]").forEach(btn => {
    btn.onclick = () => sendChatText(btn.dataset.qchat);
  });
  box.querySelector("#rz-rchat-form").onsubmit = async (e) => {
    e.preventDefault();
    const inp = box.querySelector("#rz-rchat-input");
    const txt = inp.value;
    if (!txt.trim()) return;
    inp.value = "";
    await sendChatText(txt);
  };
  paintChatBox();
}

async function sendChatText(text) {
  const b = active();
  const clean = String(text || "").trim().slice(0, 300);
  if (!b || !user || !clean) return;
  try {
    await addDoc(collection(db, "bookings", b.id, "messages"), {
      senderId: user.uid,
      senderRole: "rider",
      text: clean,
      createdAt: serverTimestamp()
    });
  } catch (e) {
    alert("Message failed: " + (e.code || e.message));
  }
}

function blockReason() {
  if (data.driver.suspended) return t("Your account is suspended.", "మీ ఖాతా సస్పెండ్ చేయబడింది.");
  if (!data.driver.approved) return t("Waiting for admin approval.", "అడ్మిన్ ఆమోదం కోసం వేచి ఉంది.");
  if (DOCS.some(([k, , , required]) => required && docState(k).status !== "Approved"))
    return t("All required documents must be approved.", "అన్ని అవసరమైన పత్రాలు ఆమోదించబడాలి.");
  if (pending() >= 100) return t("Pay your pending commission to get new rides.", "కొత్త రైడ్స్ కోసం పెండింగ్ కమిషన్ చెల్లించండి.");
  if (active()) return t("Finish your active ride first.", "ముందుగా మీ ప్రస్తుత రైడ్‌ను పూర్తి చేయండి.");
  return "";
}

function pushOnlineStatus(forceOnline = null) {
  if (!user) return;
  const isOn = forceOnline !== null ? forceOnline : online;
  const payload = {
    online: !!isOn,
    vehicle: data.profile.vehicle || "",
    name: data.profile.name || "Rider",
    updatedAt: serverTimestamp()
  };
  if (here) payload.loc = { lat: here.latitude, lng: here.longitude };
  setDoc(doc(db, "driverStatus", user.uid), payload, { merge: true }).catch(() => {});
}

function allNotes() {
  const fromMsgs = data.messages.map(m => ({ title: "RIDEZA", text: m.text || "", sec: m.createdAt?.seconds || 0 }));
  const fromNotes = data.notifications.map(n => ({ title: n.title || "RIDEZA", text: n.text || "", sec: n.createdAt?.seconds || 0 }));
  const merged = [...fromMsgs, ...fromNotes].sort((a, b) => b.sec - a.sec);
  const seen = new Set();
  return merged.filter(n => {
    const key = n.text + "|" + Math.floor(n.sec / 5);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function paintBellDot() {
  const unread = rLatest > Number(localStorage.getItem("rSeen") || 0);
  document.querySelectorAll('[data-go="notifications"]').forEach(el => {
    const dot = el.querySelector(".rDot");
    if (unread && !dot) {
      el.style.position = "relative";
      const s = document.createElement("span");
      s.className = "rDot";
      const inHeader = el.classList.contains("round");
      s.style.cssText = inHeader
        ? "position:absolute;top:5px;right:5px;width:11px;height:11px;border-radius:50%;background:#ff2d3d;box-shadow:0 0 0 2px #142766"
        : "margin-left:auto;width:10px;height:10px;border-radius:50%;background:#ff2d3d;flex-shrink:0";
      el.appendChild(s);
    } else if (!unread && dot) {
      dot.remove();
    }
  });
}
function updateLatestNote() {
  rLatest = Math.max(0, ...allNotes().map(n => n.sec || 0));
  paintBellDot();
}
function markNotesSeen() {
  localStorage.setItem("rSeen", String(rLatest));
  paintBellDot();
}

const rideCard = (b) => card(
  `<span class="badge">${esc(b.status)}</span>` +
  row("Booking ID", esc(b.id)) + row("Pickup", esc(b.pickup)) + row("Drop", esc(b.drop)) +
  row("Gross fare", money(b.fare || 0)) + row("Commission", money(b.commission || 0)) +
  (b.tip ? row("Customer tip", money(b.tip)) : "") +
  row("Your earning", money(share(b))) + row("Payment", esc(b.payment)) +
  (b.rating ? row("Customer rating", "★".repeat(Number(b.rating)) + " (" + b.rating + "/5)" + (b.ratingNote ? " · " + esc(b.ratingNote) : "")) : "") +
  row("Payout", esc(b.payout || (b.payment === "Cash" ? "Cash with you" : "UPI direct to you"))));

const screens = {
  home() {
    const reason = blockReason();
    const avg = avgRating();
    const tiles = ["requests", "earnings", "wallet", "documents", "safety", "profile"];
    return card(`<div class="split"><div><strong>${online ? t("You're online", "మీరు ఆన్‌లైన్‌లో ఉన్నారు") : t("You're offline", "మీరు ఆఫ్‌లైన్‌లో ఉన్నారు")}</strong>
        <div class="muted">${esc(note || reason || t("Ready to go online", "ఆన్‌లైన్‌లోకి వెళ్లడానికి సిద్ధంగా ఉన్నారు"))}</div></div>
        <button class="switch ${online ? "on" : ""}" data-act="online" aria-label="Online"><i></i></button></div>`) +
      (pending() >= 100 ? card(`<strong>${t("Payment due", "చెల్లించవలసిన కమిషన్")}: ${money(pending())}</strong>${button(t("Pay Now", "ఇప్పుడే చెల్లించండి"), "pay")}`, "warn") : "") +
      `<div class="grid">${[
        [t("Today's earnings", "ఈరోజు సంపాదన"), total(since(0))],
        [t("Today's rides", "ఈరోజు రైడ్స్"), completed().filter(b => day(when(b.completedAt)) === day(new Date())).length],
        [t("This week", "ఈ వారం"), total(week())],
        [t("This month", "ఈ నెల"), total(month())],
        [t("Total rides", "మొత్తం రైడ్స్"), completed().length],
        [t("Pending commission", "పెండింగ్ కమిషన్"), money(pending())],
        [t("Rating", "రేటింగ్"), avg ? "★ " + avg : "—"],
        [t("Status", "స్థితి"), data.driver.approved ? t("Verified", "ధృవీకరించబడింది") : t("Pending", "పెండింగ్")]
      ].map(([a, b]) => card(`<b>${b}</b><span class="muted">${a}</span>`)).join("")}</div>
      <div class="grid">${tiles.map(k => `<button class="card tile" data-go="${k}">${icon(k)}<div><strong>${title(k)}</strong></div></button>`).join("")}</div>`;
  },

  requests() {
    const b = active();
    if (!b) return empty(t("No active ride", "యాక్టివ్ రైడ్ లేదు"), t(`Tap Live requests for new bookings within ${maxKm} km.`, `${maxKm} కి.మీ. లోపల కొత్త బుకింగ్‌ల కోసం Live requests నొక్కండి.`));
    stopRing();
    attachChat(b.id);
    if (contactId !== b.id) {
      stopContact?.();
      contactId = b.id; contact = {};
      stopContact = onSnapshot(doc(db, "bookingContact", b.id), s => { contact = s.data() || {}; scheduleRender(); }, () => {});
    }
    const phone = riderPhone();
    if (!b.driverPhone && phone && sentId !== b.id) {
      sentId = b.id;
      save(b, {
        driverName: data.profile.name || "Rider",
        driverPhone: phone,
        vehicleName: data.profile.brand || b.vehicle,
        vehicleNumber: data.profile.number || "",
        driverUpi: data.profile.upi || ""
      }).catch(e => alert("Could not send your details: " + e.code));
    } else if (b.status === "Rider assigned" && !b.driverUpi && data.profile.upi && sentUpiId !== b.id) {
      sentUpiId = b.id;
      save(b, { driverUpi: data.profile.upi }).catch(() => {});
    }
    const started = b.status === "Ride started";
    const isUpi = b.payment === "UPI";
    const p = started ? b.dropPoint : b.pickupPoint;
    const unread = unreadChatCount();
    return card(`<span class="badge">${esc(b.status)} · ${esc(b.payment || "Cash")}</span>` +
        row(t("Customer", "కస్టమర్"), esc(contact.name || b.passengerName || "Customer")) + row(t("Mobile", "మొబైల్"), esc(contact.phone || "Not given")) +
        row(t("Pickup", "పికప్"), esc(b.pickup)) + row(t("Drop", "గమ్యం"), esc(b.drop)) +
        row(isUpi ? t("Collect via UPI", "UPI ద్వారా తీసుకోండి") : t("Collect cash", "నగదు తీసుకోండి"), money(b.fare))) +
      (!phone ? card("<strong>Add your mobile number</strong><p class='muted'>Open Profile → Personal Information so the customer can call you.</p>", "warn") : "") +
      (isUpi && !data.profile.upi ? card("<strong>Add your UPI ID</strong><p class='muted'>Open Profile → Personal Information to add your UPI ID, or collect cash.</p>", "warn") : "") +
      (isUpi && started ? card("<strong>Verify UPI payment</strong><p class='muted'>Confirm " + money(b.fare) + " arrived in your UPI app / bank SMS before completing the ride.</p>") : "") +
      link(started ? t("Go to drop", "గమ్యానికి వెళ్ళండి") : t("Go to customer", "కస్టమర్ వద్దకు వెళ్ళండి"), "https://www.google.com/maps/dir/?api=1&destination=" + p.lat + "," + p.lng, "btn-primary") +
      (contact.phone ? link(t("Call customer", "కస్టమర్‌కు కాల్"), "tel:+91" + esc(contact.phone)) : "") +
      button(t("Chat with customer", "కస్టమర్‌తో చాట్") + (unread ? ` (${unread} new)` : ""), "openChat", "btn-light") +
      (started
        ? button(t("Complete ride", "రైడ్ పూర్తి చేయండి"), "finishRide")
        : card(`<div class="field"><label>${t("Customer OTP", "కస్టమర్ OTP")}</label><input id="rideOtp" type="tel" maxlength="4" placeholder="4-digit OTP"></div>` +
            button(t("Start ride", "రైడ్ ప్రారంభించండి"), "startRide")) +
          button(t("Cancel ride", "రైడ్ రద్దు చేయండి"), "riderCancel", "btn-light"));
  },

  earnings() {
    const list = completed().filter(b => !date || day(when(b.completedAt)) === date);
    const totalTips = completed().reduce((s, b) => s + (Number(b.tip) || 0), 0);
    return weekChartHtml() +
      card(row(t("Today", "ఈరోజు"), total(since(0))) + row(t("Yesterday", "నిన్న"), total(since(1), since(0))) +
      row(t("This week", "ఈ వారం"), total(week())) + row(t("This month", "ఈ నెల"), total(month())) + row(t("Total", "మొత్తం"), total(new Date(0))) +
      row(t("Tips received", "వచ్చిన టిప్స్"), money(totalTips)) +
      row(t("Cash rides", "నగదు రైడ్స్"), completed().filter(b => b.payment === "Cash").length) +
      row(t("UPI rides", "UPI రైడ్స్"), completed().filter(b => b.payment === "UPI" || b.payment === "Online").length) +
      row(t("Commission %", "కమిషన్ %"), commissionPct + "%") +
      row(t("Commission deducted", "కమిషన్ మొత్తం"), money(completed().reduce((s, b) => s + (b.commission || 0), 0)))) +
      card(`<div class="field"><label>${t("Filter by date", "తేదీ వడపోత")}</label><input type="date" id="date" value="${date}"></div>`) +
      (list.map(rideCard).join("") || empty(t("No rides", "రైడ్స్ లేవు"), t("Completed rides will appear here.", "పూర్తయిన రైడ్స్ ఇక్కడ కనిపిస్తాయి.")));
  },

  wallet() {
    const last = data.ledger.find(x => x.type === "payment");
    const upi = data.settings.upi || "";
    return card(row(t("Pending commission", "పెండింగ్ కమిషన్"), money(pending())) +
      row(t("Total commission", "మొత్తం కమిషన్"), money(data.wallet.generated || 0)) +
      row(t("Total paid", "చెల్లించిన మొత్తం"), money(data.wallet.paid || 0)) +
      row(t("Commission rate", "కమిషన్ శాతం"), commissionPct + "%") +
      row(t("Last payment", "చివరి చెల్లింపు"), last ? day(when(last.createdAt)) : "—")) +
      (pending() >= 100 ? card(`<strong>${t("New rides are blocked until the balance is below ₹100.", "బ్యాలెన్స్ ₹100 కంటే తక్కువయ్యే వరకు కొత్త రైడ్స్ బ్లాక్ చేయబడతాయి.")}</strong>`, "warn") : "") +
      (upi && pending() > 0 ? link(`${t("Pay by UPI", "UPI ద్వారా చెల్లించండి")} (${money(pending())})`, `upi://pay?pa=${encodeURIComponent(upi)}&pn=RIDEZA&am=${pending()}&cu=INR`, "btn-primary") : "") +
      (pending() > 0 ? `<form class="card" data-form="utr">
        <strong>${t("Already paid? Submit UTR for fast approval", "ఇప్పటికే చెల్లించారా? UTR పంపండి")}</strong>
        ${field("amount", t("Amount paid (₹)", "చెల్లించిన మొత్తం (₹)"), String(pending()))}
        ${field("utr", t("UTR / Transaction ID (12 digits)", "UTR / లావాదేవీ ID"), "")}
        <button class="btn btn-primary">${t("Submit Payment Proof", "చెల్లింపు రుజువు పంపండి")}</button>
      </form>` : "") +
      (data.payReqs.length ? card(`<strong>${t("Payment Requests", "చెల్లింపు అభ్యర్థనలు")}</strong>` +
        data.payReqs.map(r => row(`${money(r.amount)} · UTR ${esc(r.utr)}`, esc(r.status))).join("")) : "") +
      button(t("Payment history", "చెల్లింపు చరిత్ర"), "history", "btn-light");
  },

  payments: () => data.ledger.map(x => card(row(esc(x.type), money(x.amount || 0)) + row("Date", day(when(x.createdAt))))).join("")
    || empty("No payments", "Commission entries and payments will appear here."),

  rides: () => data.bookings.map(rideCard).join("") || empty("No rides", "Your rides will appear here."),

  profile: () => card(`<strong>${esc(data.profile.name || "Rider partner")}</strong><p class="muted">${esc(riderPhone() || user.email || "")}</p>
      <span class="badge">${data.driver.approved ? t("Verified", "ధృవీకరించబడింది") : t("Not verified", "ధృవీకరించబడలేదు")}</span>`) +
    `<div class="menu">${MENU.map(([k]) => `<button data-go="${k}">${icon(k)}${title(k)}</button>`).join("")}</div>` +
    button(t("Logout", "లాగౌట్"), "logout", "btn-light") + button(t("Delete Account", "ఖాతా తొలగించండి"), "delete", "btn-light"),

  personal: () => `<form class="card" data-form="profile">${field("name", t("Full name", "పూర్తి పేరు"), data.profile.name)}
    ${field("phone", t("Mobile number (10 digits)", "మొబైల్ నంబర్"), cleanPhone(data.profile.phone || user.phoneNumber))}
    ${field("city", t("Current city", "నగరం"), data.profile.city)}
    ${field("upi", t("UPI ID (for customer payments)", "UPI ID (కస్టమర్ చెల్లింపులకు)"), data.profile.upi)}
    <p class="muted" style="margin:-4px 0 10px">Example: 7093255198@ybl or name@oksbi</p>
    <button class="btn btn-primary">${t("Save", "సేవ్ చేయండి")}</button></form>`,

  vehicle: () => `<form class="card" data-form="profile">
    <div class="field"><label>${t("Category", "వాహనం రకం")}</label><select name="vehicle">${["Bike", "Auto", "Car"].map(v => `<option ${data.profile.vehicle === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>
    ${field("number", t("Registration number", "రిజిస్ట్రేషన్ నంబర్"), data.profile.number)}${field("brand", t("Brand and model", "బ్రాండ్ & మోడల్"), data.profile.brand)}
    ${field("color", t("Colour", "రంగు"), data.profile.color)}<button class="btn btn-primary">${t("Save", "సేవ్ చేయండి")}</button></form>`,

  documents: () => card(`<p class="muted">${t("Upload clear photos of all 6 documents for admin approval.", "అడ్మిన్ ఆమోదం కోసం 6 పత్రాల స్పష్టమైన ఫోటోలు అప్‌లోడ్ చేయండి.")}</p>` +
    DOCS.map(([k, , label]) => {
      const ds = docState(k);
      return row(label, esc(ds.status === "Approved" ? "✓ Approved" : ds.status === "Rejected" ? "✗ Rejected" : ds.status));
    }).join("") +
    button(t("Upload / Update Documents", "పత్రాలు అప్‌లోడ్ చేయండి"), "openDocs", "btn-primary")),

  verification: () => card(row("Admin approval", data.driver.approved ? "Approved" : "Pending") +
    row("Account", data.driver.suspended ? "Suspended" : data.driver.approved ? "Active" : "Not active") +
    DOCS.map(([k, , label]) => {
      const ds = docState(k);
      return row(label, esc(ds.status + (ds.reason ? " (" + ds.reason + ")" : "")));
    }).join("")),

  rating() {
    const list = ratedRides();
    const avg = avgRating();
    return card(row(t("My rating", "నా రేటింగ్"), avg ? `★ ${avg} (${list.length})` : t("No ratings yet", "ఇంకా రేటింగ్‌లు లేవు"))) +
      list.map(b => card(
        `<div class="split"><strong>${"★".repeat(Number(b.rating))}<span style="color:#d5d7e2">${"★".repeat(5 - Number(b.rating))}</span></strong><span class="badge">${b.rating}/5</span></div>` +
        (b.ratingNote ? `<p class="muted" style="margin-top:4px;font-weight:600">${esc(b.ratingNote)}</p>` : "") +
        `<p class="muted" style="margin-top:6px">${esc(b.pickup)} → ${esc(b.drop)} · ${money(b.fare)}${b.tip ? " · Tip " + money(b.tip) : ""}</p>` +
        `<p class="muted">${day(when(b.completedAt || b.createdAt))}</p>`
      )).join("");
  },

  notifications() {
    markNotesSeen();
    const list = allNotes();
    return list.map(n => card(`<strong>${esc(n.title)}</strong><p class="muted">${esc(n.text)}</p>`)).join("")
      || empty("No notifications", "Admin messages and updates will appear here.");
  },

  help: () => link("WhatsApp support", "https://wa.me/" + WA, "btn-primary") +
    link("Telegram support", "https://t.me/" + TG) +
    card("<strong>Ride blocked?</strong><p class='muted'>Check approval, documents and pending commission.</p>") +
    `<form class="card" data-form="support"><div class="field"><label>Report an issue or a customer</label>
    <textarea name="text" rows="5" maxlength="500" required></textarea></div><button class="btn btn-primary">Send report</button></form>`,

  safety() {
    const c = local("contact", {});
    return link("Emergency: call 112", "tel:112", "btn-primary") + button("Share my details", "share", "btn-light") +
      (c.phone ? link("Call " + esc(c.name), "tel:" + esc(c.phone)) +
        link("SMS " + esc(c.name), `sms:${esc(c.phone)}?body=${encodeURIComponent("I need help. Please call me.")}`) : "") +
      `<form class="card" data-form="contact">${field("name", "Emergency contact name", c.name)}
      ${field("phone", "Emergency contact number", c.phone)}<button class="btn btn-primary">Save contact</button></form>` +
      button("Report accident or issue", "support", "btn-light");
  },

  settings: () => button("Language", "language", "btn-light") + button("Clear emergency contact", "clear", "btn-light"),
  language: () => button("English", "en", "btn-light") + button("తెలుగు", "te", "btn-light"),
  privacy: () => card("<strong>Privacy Policy</strong><p class='muted'>We store your Google account ID, name, mobile number, UPI ID, vehicle details, documents, online status/location, and reports in Firebase.</p>"),
  terms: () => card(`<strong>Terms and Conditions</strong><p class='muted'>Riders must be adults with valid licence and vehicle documents. Admin approval is required before taking rides. Commission (${commissionPct}%) is payable on completed rides.</p>`)
};

const current = () => screens[location.hash.slice(1)] ? location.hash.slice(1) : "home";
const go = (k) => location.hash = k;

function scheduleRender() {
  if (renderRaf) return;
  renderRaf = requestAnimationFrame(() => { renderRaf = 0; render(); });
}

function render(force) {
  if (!user) return;
  if (!force && document.activeElement?.matches("#view input, #view textarea, #view select")) return;
  if (blockReason() && online) { online = false; pushOnlineStatus(false); }
  const tab = current();
  $("title").textContent = tab === "home" ? "RIDEZA" : title(tab);
  $("who").textContent = riderPhone() || user.email || "";
  $("view").innerHTML = screens[tab]();
  const navKey = tab + "|" + (isTe() ? "te" : "en");
  if (force || navKey !== lastNavKey) {
    lastNavKey = navKey;
    $("nav").innerHTML = ["home", "requests", "earnings", "wallet", "profile"]
      .map(k => `<button data-go="${k}" class="${k === tab ? "on" : ""}">${icon(k)}${title(k)}</button>`).join("");
  }
  paintBellDot();
}

function toggleOnline() {
  if (online) { online = false; note = ""; pushOnlineStatus(false); return render(); }
  const reason = blockReason();
  if (reason) return alert(reason);
  navigator.geolocation.getCurrentPosition(
    (pos) => { here = pos.coords; online = true; note = t(`Tap Live requests for rides within ${maxKm} km`, `${maxKm} కి.మీ. లోపల రైడ్స్ కోసం Live requests నొక్కండి`); pushOnlineStatus(true); render(); },
    () => alert("Allow location to go online."),
    { timeout: 10000 });
}

async function shareDetails() {
  const b = active();
  const text = `RIDEZA rider ${data.profile.name || ""} ${riderPhone()}` + (b ? `\nPickup: ${b.pickup}\nDrop: ${b.drop}` : "");
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); alert("Copied"); }
  } catch {}
}

async function removeAccount() {
  if (!confirm("Delete your login and profile? This cannot be undone.")) return;
  if (pending() > 0) return alert("Pay your pending commission first.");
  if (Date.now() - new Date(user.metadata.lastSignInTime) > 240000) return alert("For safety, logout, login again, then delete.");
  try {
    await deleteDoc(doc(db, "users", user.uid));
    await deleteUser(user);
    localStorage.removeItem("rzr_contact");
  } catch (e) { alert("Could not delete: " + e.code); }
}

/* ===== Overlay Panel: All 6 Documents (lazy-loaded!) ===== */
async function openDocsPanel() {
  if (!user) return alert("Login first");
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:2000;background:#f3f2fa;color:#1c1b29;padding:16px;overflow:auto";
  const addEl = (tag, text, css, parent = box) => {
    const el = Object.assign(document.createElement(tag), { textContent: text });
    el.style.cssText = css;
    return parent.appendChild(el);
  };
  addEl("button", "← Back", "border:0;border-radius:12px;padding:10px 16px;background:#fff;color:#5b3fd6;font-weight:700")
    .onclick = () => box.remove();
  const head = addEl("div", "", "margin:14px 0;padding:20px;border-radius:20px;color:#fff;background:linear-gradient(135deg,#1c1b29,#5b3fd6)");
  addEl("h2", "My documents (6)", "margin:0 0 6px;color:#fff", head);
  const sub = addEl("p", docsLoaded ? "Upload clear photos. Each document is saved safely for admin review." : "Loading your uploaded photos...", "margin:0;opacity:.85;font-size:13px", head);
  document.body.appendChild(box);

  if (!docsLoaded) {
    try {
      const fSnap = await getDocs(collection(db, "driverDocuments", user.uid, "files"));
      data.docFiles = Object.fromEntries(fSnap.docs.map(d => [d.id, d.data()]));
      docsLoaded = true;
    } catch {}
    sub.textContent = "Upload clear photos. Each document is saved safely for admin review.";
  }

  for (const [key, ico, label] of DOCS) {
    const ds = docState(key);
    const f = data.docFiles[key];
    const approved = ds.status === "Approved";
    const rejected = ds.status === "Rejected";
    const item = addEl("div", "", "background:#fff;border-radius:18px;padding:16px;margin:12px 0;box-shadow:0 4px 14px #5b3fd61a");
    addEl("p", ico + "  " + label, "font-weight:700;font-size:16px;margin:0 0 8px", item);
    const status = addEl("span",
      approved ? "✓ Approved" : rejected ? "✗ Rejected" : ds.status === "Submitted" ? "✓ Submitted" : "Not uploaded",
      "display:inline-block;padding:5px 12px;border-radius:20px;font-size:12px;font-weight:700;background:" +
      (approved ? "#e3f6ec;color:#16a05d" : rejected ? "#fdecef;color:#d93a4a" : "#fff4dc;color:#a86b00"), item);
    if (rejected && ds.reason) {
      addEl("p", "Reason: " + ds.reason, "color:#d93a4a;font-size:13px;font-weight:600;margin:8px 0 0", item);
    }
    if (f?.data && String(f.data).startsWith("data:image")) {
      const img = addEl("img", "", "width:100%;max-height:150px;object-fit:cover;border-radius:12px;margin-top:10px", item);
      img.src = f.data;
    }
    if (approved) continue;

    const pick = addEl("label", "", "display:block;margin-top:12px;padding:14px;text-align:center;border:2px dashed #5b3fd6;border-radius:14px;background:#f7f5ff;color:#5b3fd6;font-weight:700", item);
    const text = addEl("span", ds.hasImg ? "⬆ Change photo" : "⬆ Choose photo", "", pick);
    const input = addEl("input", "", "display:none", pick);
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      if (!input.files[0]) return;
      try {
        status.textContent = "Uploading...";
        const img = await createImageBitmap(input.files[0]);
        const c = document.createElement("canvas"), s = Math.min(1, 750 / Math.max(img.width, img.height));
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL("image/jpeg", 0.55);
        await setDoc(doc(db, "driverDocuments", user.uid, "files", key), {
          data: dataUrl, status: "Submitted", rejectReason: "", updatedAt: serverTimestamp()
        });
        await setDoc(doc(db, "driverDocuments", user.uid), { [key]: "Submitted" }, { merge: true });
        data.docFiles[key] = { data: dataUrl, status: "Submitted", rejectReason: "" };
        status.textContent = "✓ Submitted";
        status.style.background = "#fff4dc";
        status.style.color = "#a86b00";
        text.textContent = "⬆ Change photo";
      } catch (e) { status.textContent = "Upload failed: " + (e.code || e.message); }
    };
  }
}

/* ===== Overlay Panel: Notifications & Commission Pay ===== */
function openNotesPanel() {
  if (!user) return alert("Login first");
  markNotesSeen();
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:2000;background:#f2f5fc;color:#101936;padding:16px;overflow:auto";
  const addEl = (tag, text, css, parent = box) => {
    const el = Object.assign(document.createElement(tag), { textContent: text });
    el.style.cssText = css;
    return parent.appendChild(el);
  };
  addEl("button", "← Back", "border:0;border-radius:12px;padding:10px 16px;background:#fff;color:#1d4ed8;font-weight:700;box-shadow:0 2px 8px #0001")
    .onclick = () => box.remove();
  const head = addEl("div", "", "margin:14px 0;padding:20px;border-radius:20px;color:#fff;background:linear-gradient(135deg,#081030,#1d4ed8)");
  addEl("h2", "Notifications", "margin:0;color:#fff;font-size:22px", head);

  const upi = data.settings.upi;
  const due = pending();
  const payCard = addEl("div", "", "background:#fff;border-radius:18px;padding:16px;margin:10px 0;box-shadow:0 6px 18px #101e5014", box);
  addEl("strong", "Commission due: ₹" + due, "display:block;font-size:16px", payCard);
  if (upi && due > 0) {
    const a = addEl("a", "Pay ₹" + due + " by UPI to " + upi,
      "display:block;margin-top:10px;padding:12px;border-radius:12px;background:#1d4ed8;color:#fff;text-align:center;text-decoration:none;font-weight:700", payCard);
    a.href = "upi://pay?pa=" + encodeURIComponent(upi) + "&pn=RIDEZA&am=" + due + "&cu=INR";
    const w = addEl("button", "Already paid? Submit UTR in Wallet",
      "display:block;width:100%;margin-top:8px;padding:11px;border:0;border-radius:12px;background:#e6ecfb;color:#142766;font-weight:700", payCard);
    w.onclick = () => { box.remove(); go("wallet"); };
  }

  const list = allNotes();
  if (!list.length) {
    addEl("div", "No notifications yet", "background:#fff;border-radius:18px;padding:26px;text-align:center;color:#66708f;margin-top:10px");
  } else {
    list.forEach(n => {
      const c = addEl("div", "", "background:#fff;border-radius:16px;padding:14px 16px;margin:10px 0;box-shadow:0 4px 14px #101e5010");
      addEl("strong", n.title, "display:block;font-size:14px;color:#1d4ed8;margin-bottom:4px", c);
      addEl("p", n.text, "margin:0;font-size:14px;color:#101936", c);
    });
  }
  document.body.appendChild(box);
}

/* ===== Actions ===== */
const actions = {
  online: toggleOnline,
  share: shareDetails,
  openDocs: openDocsPanel,
  openChat: openChatPanel,
  pay: () => go("wallet"),
  history: () => go("payments"),
  support: () => go("help"),
  language: () => go("language"),
  en: () => { keep("lang", "en"); render(true); },
  te: () => { keep("lang", "te"); render(true); },
  clear: () => { keep("contact", {}); alert("Cleared"); },
  logout: () => { stopRing(); pushOnlineStatus(false); signOut(auth); },
  delete: removeAccount,
  startRide: () => save(active(), { status: "Ride started", otp: $("rideOtp").value.trim(), startedAt: serverTimestamp() })
    .catch(() => alert("Wrong OTP. Ask the customer again.")),
  riderCancel() {
    const b = active();
    if (!b || b.status !== "Rider assigned") return;
    const choice = prompt("Reason for cancelling:\n1. Customer not answering\n2. Vehicle breakdown\n3. Pickup too far / traffic\n4. Wrong pickup location\n5. Other\n(Type number or reason)");
    if (!choice) return;
    const idx = Number(choice) - 1;
    const reason = (idx >= 0 && idx < RIDER_CANCEL_REASONS.length) ? RIDER_CANCEL_REASONS[idx] : choice.trim().slice(0, 150);
    if (reason.length < 2) return;
    save(b, { status: "Cancelled", cancelReason: reason, cancelledBy: "rider" })
      .then(() => alert("Ride cancelled"))
      .catch(e => alert("Could not cancel: " + e.code));
  },
  finishRide() {
    const b = active();
    if (!b) return;
    if (here && b.dropPoint?.lat != null && b.dropPoint?.lng != null) {
      const distM = Math.round(away(b.dropPoint) * 1000);
      if (distM > 300) {
        const label = distM >= 1000 ? (distM / 1000).toFixed(1) + " km" : distM + " m";
        if (!confirm(`⚠️ You are about ${label} away from the drop location.\nAre you sure you want to complete this ride now?`)) return;
      }
    }
    const msg = b.payment === "UPI"
      ? "Did you receive ₹" + b.fare + " in your UPI app / bank account?"
      : "Reached the drop and collected cash?";
    if (!confirm(msg)) return;
    const commission = Math.round(b.fare * commissionPct / 100);
    const batch = writeBatch(db);
    batch.set(doc(db, "bookings", b.id),
      { status: "Completed", completedAt: serverTimestamp(), commission }, { merge: true });
    batch.set(doc(db, "driverWallets", user.uid),
      { pending: increment(commission), generated: increment(commission), lastBooking: b.id }, { merge: true });
    batch.commit().catch(e => alert("Could not complete: " + e.code));
  }
};

document.addEventListener("click", (e) => {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  } catch {}
  if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
  const to = e.target.closest("[data-go]");
  if (to) {
    const target = to.dataset.go;
    if (target === "documents") { e.preventDefault(); e.stopImmediatePropagation(); openDocsPanel(); return; }
    if (target === "notifications") { e.preventDefault(); e.stopImmediatePropagation(); openNotesPanel(); return; }
    go(target);
    return;
  }
  const act = e.target.closest("[data-act]");
  if (act && actions[act.dataset.act]) actions[act.dataset.act]();
}, true);

document.addEventListener("change", (e) => {
  if (e.target.id === "date") { date = e.target.value; render(true); }
});

document.addEventListener("submit", async (e) => {
  if (e.target.id === "rz-rchat-form") return;
  e.preventDefault();
  const kind = e.target.dataset.form;
  const values = Object.fromEntries(new FormData(e.target));
  try {
    if (kind === "contact") {
      if (!values.name.trim() || !/^[6-9]\d{9}$/.test(values.phone)) return alert("Enter a name and 10-digit number.");
      keep("contact", values);
    }
    if (kind === "profile") {
      if ("phone" in values) {
        const p10 = cleanPhone(values.phone);
        if (!p10) return alert("Enter a valid 10-digit mobile number.");
        values.phone = "+91" + p10;
      }
      if ("upi" in values) {
        values.upi = values.upi.trim();
        if (values.upi && !/^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(values.upi))
          return alert("Enter a valid UPI ID (example: name@ybl)");
      }
      await setDoc(doc(db, "users", user.uid), values, { merge: true });
    }
    if (kind === "utr") {
      const amount = Number(values.amount);
      const utr = String(values.utr || "").trim();
      if (!(amount > 0)) return alert("Enter a valid amount.");
      if (utr.length < 6 || utr.length > 30) return alert("Enter a valid UTR / Transaction ID.");
      await addDoc(collection(db, "paymentRequests"), {
        driverId: user.uid, amount, utr, status: "Pending", createdAt: serverTimestamp()
      });
      e.target.reset();
      alert("Payment proof sent! Admin will verify and approve soon.");
      render(true);
      return;
    }
    if (kind === "support") await addDoc(collection(db, "supportTickets"), { uid: user.uid, text: values.text.trim(), createdAt: serverTimestamp() });
    alert(kind === "support" ? "Report sent" : "Saved");
    if (kind === "support") e.target.reset();
    document.activeElement.blur();
    render(true);
  } catch (err) { alert("Could not save: " + err.code); }
});

/* ===== New ride alert with continuous ring ===== */
function listenAlerts() {
  if (!user || !data.driver.approved || data.driver.suspended) {
    stopAlerts?.(); stopAlerts = null; stopRing(); return;
  }
  if (stopAlerts) return;
  stopAlerts = onSnapshot(query(collection(db, "bookings"), where("status", "==", "Searching")), (s) => {
    s.docChanges().forEach(c => {
      if (c.type !== "added" || alerted.has(c.doc.id)) return;
      const b = c.doc.data();
      const created = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
      if (Date.now() - created > EXPIRE_MS) return;
      if (pending() >= 100 || active()) return;
      if (!data.profile.vehicle || b.vehicle !== data.profile.vehicle) return;
      const km = away(b.pickupPoint);
      if (km > maxKm) return;

      alerted.add(c.doc.id);
      startRideAlert(b, km);
    });
  }, () => {});
}

function listen() {
  unsubs.forEach(fn => fn());
  unsubs = [];
  const fail = (e) => { note = "Database error: " + e.code; scheduleRender(); };

  unsubs.push(onSnapshot(doc(db, "settings", "app"), s => {
    data.settings = s.data() || {};
    if (Number(data.settings.maxKm) > 0) maxKm = Number(data.settings.maxKm);
    if (data.settings.commissionPct != null && Number(data.settings.commissionPct) >= 0) commissionPct = Number(data.settings.commissionPct);
    scheduleRender();
  }, () => {}));

  [["drivers", "driver"], ["driverDocuments", "docs"], ["driverWallets", "wallet"], ["users", "profile"]]
    .forEach(([name, key]) => {
      unsubs.push(onSnapshot(doc(db, name, user.uid), s => {
        data[key] = s.data() || {};
        if (key === "driver") listenAlerts();
        scheduleRender();
      }, fail));
    });

  [["bookings", "bookings"], ["commissionLedger", "ledger"], ["notifications", "notifications"], ["paymentRequests", "payReqs"]]
    .forEach(([name, key]) => {
      unsubs.push(onSnapshot(query(collection(db, name), where("driverId", "==", user.uid)), s => {
        data[key] = s.docs.map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.seconds || Date.now() / 1000) - (a.createdAt?.seconds || Date.now() / 1000));
        if (key === "notifications") updateLatestNote();
        if (key === "bookings") {
          const act = active();
          if (act) attachChat(act.id);
          else { attachChat(""); document.getElementById("rz-chat-overlay")?.remove(); chatOpen = false; }
        }
        scheduleRender();
      }, fail));
    });

  unsubs.push(onSnapshot(query(collection(db, "messages"), where("to", "in", ["riders", user.uid])), s => {
    data.messages = s.docs.map(d => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    updateLatestNote();
  }, () => {}));
}

if (navigator.geolocation) {
  navigator.geolocation.watchPosition((pos) => {
    here = pos.coords;
    if (online && Date.now() - statusSentAt >= 15000) {
      statusSentAt = Date.now();
      pushOnlineStatus(true);
    }
    const b = active();
    if (!b || !["Rider assigned", "Ride started"].includes(b.status) || Date.now() - sentAt < 10000) return;
    sentAt = Date.now();
    save(b, { riderLoc: { lat: pos.coords.latitude, lng: pos.coords.longitude }, riderAt: serverTimestamp() })
      .catch(() => {});
  }, () => {}, { enableHighAccuracy: true, maximumAge: 10000 });
}

window.addEventListener("pagehide", stopRing);
window.onhashchange = () => { render(true); window.scrollTo(0, 0); };

onAuthStateChanged(auth, (u) => {
  unsubs.forEach(fn => fn()); unsubs = [];
  stopAlerts?.(); stopAlerts = null; stopRing();
  stopContact?.(); stopContact = null; contactId = "";
  stopChat?.(); stopChat = null; chatRideId = ""; chatOpen = false;
  document.getElementById("rz-chat-overlay")?.remove();
  docsLoaded = false; data.docFiles = {};
  if (!u || u.isAnonymous) return location.replace("login.html");
  user = u;
  listen();
  render(true);
});
