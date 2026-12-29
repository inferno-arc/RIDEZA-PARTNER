import { auth } from "./firebase.js";
import { onAuthStateChanged, signOut, deleteUser }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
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

const MAX_KM = 8;
const EXPIRE_MS = 600000;
const WA = "917093255198", TG = "RidezaSupport";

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
let here = null, sentAt = 0, rLatest = 0;
let contact = {}, contactId = "", sentId = "", sentUpiId = "";
let unsubs = [], stopAlerts = null;
const alerted = new Set();
const picked = {};
const data = { driver: {}, docs: {}, wallet: {}, profile: {}, bookings: [], ledger: [], notifications: [], messages: [] };
const riderPhone = () => data.profile.phone || user?.phoneNumber || "";

const DOCS = [
  ["photo", "Profile photo", true],
  ["licence", "Driving Licence", true],
  ["rc", "Vehicle RC", true],
  ["insurance", "Vehicle Insurance", true],
  ["puc", "PUC Certificate", true],
  ["identity", "Identity (masked Aadhaar or Voter ID)", true],
  ["permit", "Permit (if legally required)", false]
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
const TE = { home: "హోమ్", requests: "రైడ్స్", earnings: "సంపాదన", wallet: "వాలెట్", profile: "ప్రొఫైల్", documents: "పత్రాలు", safety: "భద్రత", notifications: "నోటిఫికేషన్లు" };
const MENU = [
  ["personal", "Personal Information"], ["vehicle", "Vehicle Information"], ["documents", "Documents"],
  ["verification", "Verification Status"], ["rating", "My Rating"], ["earnings", "Earnings"],
  ["wallet", "Wallet"], ["payments", "Payment History"], ["rides", "My Rides"],
  ["help", "Help and Support"], ["safety", "Safety"], ["notifications", "Notifications"],
  ["settings", "Settings"], ["language", "Language"], ["privacy", "Privacy Policy"], ["terms", "Terms and Conditions"]
];

const icon = (n) => `<svg viewBox="0 0 24 24"><path d="${ICONS[n] || ICONS.documents}"/></svg>`;
const title = (k) => (local("lang", "en") === "te" && TE[k]) || (MENU.find(m => m[0] === k)?.[1]) || k[0].toUpperCase() + k.slice(1);
const card = (html, cls = "") => `<div class="card ${cls}">${html}</div>`;
const row = (a, b) => `<div class="row"><span>${a}</span><strong>${b}</strong></div>`;
const empty = (h, p) => `<div class="empty"><h3>${h}</h3><p>${p}</p></div>`;
const button = (text, act, cls = "btn-primary") => `<button class="btn ${cls}" data-act="${act}">${text}</button>`;
const link = (text, href, cls = "btn-light") => `<a class="btn ${cls}" href="${href}">${text}</a>`;
const field = (name, label, value) => `<div class="field"><label>${label}</label><input name="${name}" maxlength="60" value="${esc(value)}"></div>`;
const money = (n) => "₹" + Math.round((Number(n) || 0) * 100) / 100;

const when = (t) => t?.toDate ? t.toDate() : null;
const day = (d) => d ? d.toLocaleDateString("en-CA") : "";
const completed = () => data.bookings.filter(b => b.status === "Completed");
const share = (b) => (b.fare || 0) - (b.commission || 0);
const pending = () => data.wallet.pending || 0;
const docStatus = (k) => data.docs[k] || "Not uploaded";
const active = () => data.bookings.find(b => !["Completed", "Cancelled"].includes(b.status));
const save = (b, values) => setDoc(doc(db, "bookings", b.id), values, { merge: true });

/* ===== Rating calculated from real bookings ===== */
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
    const t = when(b.completedAt);
    return t && t >= from && (!to || t < to);
  }).reduce((sum, b) => sum + share(b), 0));
}
const week = () => since((new Date().getDay() + 6) % 7);
const month = () => since(new Date().getDate() - 1);

function blockReason() {
  if (data.driver.suspended) return "Your account is suspended.";
  if (!data.driver.approved) return "Waiting for admin approval.";
  if (DOCS.some(([k, , required]) => required && docStatus(k) !== "Approved")) return "All required documents must be approved.";
  if (pending() >= 100) return "Pay your pending commission to get new rides.";
  if (active()) return "Finish your active ride first.";
  return "";
}

/* ===== Notification red dot (messages + notifications) ===== */
function allNotes() {
  const fromMsgs = data.messages.map(m => ({ title: "RIDEZA", text: m.text || "", sec: m.createdAt?.seconds || 0 }));
  const fromNotes = data.notifications.map(n => ({ title: n.title || "RIDEZA", text: n.text || "", sec: n.createdAt?.seconds || 0 }));
  const merged = [...fromMsgs, ...fromNotes].sort((a, b) => b.sec - a.sec);
  // Deduplicate entries written to both collections at the same time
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
  row("Your earning", money(share(b))) + row("Payment", esc(b.payment)) +
  (b.rating ? row("Customer rating", "★".repeat(Number(b.rating)) + " (" + b.rating + "/5)") : "") +
  row("Payout", esc(b.payout || (b.payment === "Cash" ? "Cash with you" : "UPI direct to you"))));

const screens = {
  home() {
    const reason = blockReason();
    const avg = avgRating();
    const tiles = ["requests", "earnings", "wallet", "documents", "safety", "profile"];
    return card(`<div class="split"><div><strong>${online ? "You're online" : "You're offline"}</strong>
        <div class="muted">${esc(note || reason || "Ready to go online")}</div></div>
        <button class="switch ${online ? "on" : ""}" data-act="online" aria-label="Online"><i></i></button></div>`) +
      (pending() >= 100 ? card(`<strong>Payment due: ${money(pending())}</strong>${button("Pay Now", "pay")}`, "warn") : "") +
      `<div class="grid">${[
        ["Today's earnings", total(since(0))],
        ["Today's rides", completed().filter(b => day(when(b.completedAt)) === day(new Date())).length],
        ["This week", total(week())],
        ["This month", total(month())],
        ["Total rides", completed().length],
        ["Pending commission", money(pending())],
        ["Rating", avg ? "★ " + avg : "—"],
        ["Status", data.driver.approved ? "Verified" : "Pending"]
      ].map(([a, b]) => card(`<b>${b}</b><span class="muted">${a}</span>`)).join("")}</div>
      <div class="grid">${tiles.map(k => `<button class="card tile" data-go="${k}">${icon(k)}<div><strong>${title(k)}</strong></div></button>`).join("")}</div>`;
  },

  requests() {
    const b = active();
    if (!b) return empty("No active ride", "Tap Live requests for new bookings within 8 km.");
    if (contactId !== b.id) {
      contactId = b.id; contact = {};
      onSnapshot(doc(db, "bookingContact", b.id), s => { contact = s.data() || {}; render(); }, () => {});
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
    return card(`<span class="badge">${esc(b.status)} · ${esc(b.payment || "Cash")}</span>` +
        row("Customer", esc(contact.name || "Customer")) + row("Mobile", esc(contact.phone || "Not given")) +
        row("Pickup", esc(b.pickup)) + row("Drop", esc(b.drop)) +
        row(isUpi ? "Collect via UPI" : "Collect cash", money(b.fare))) +
      (!phone ? card("<strong>Add your mobile number</strong><p class='muted'>Open Profile → Personal Information so the customer can call you.</p>", "warn") : "") +
      (isUpi && !data.profile.upi ? card("<strong>Add your UPI ID</strong><p class='muted'>Open Profile → Personal Information to add your UPI ID, or collect cash.</p>", "warn") : "") +
      (isUpi && started ? card("<strong>Verify UPI payment</strong><p class='muted'>Confirm " + money(b.fare) + " arrived in your UPI app / bank SMS before completing the ride.</p>") : "") +
      link(started ? "Go to drop" : "Go to customer", "https://www.google.com/maps/dir/?api=1&destination=" + p.lat + "," + p.lng, "btn-primary") +
      (contact.phone ? link("Call customer", "tel:+91" + esc(contact.phone)) : "") +
      (started ? button("Complete ride", "finishRide")
        : card(`<div class="field"><label>Customer OTP</label><input id="rideOtp" type="tel" maxlength="4" placeholder="4-digit OTP"></div>` + button("Start ride", "startRide")));
  },

  earnings() {
    const list = completed().filter(b => !date || day(when(b.completedAt)) === date);
    return card(row("Today", total(since(0))) + row("Yesterday", total(since(1), since(0))) +
      row("This week", total(week())) + row("This month", total(month())) + row("Total", total(new Date(0))) +
      row("Cash rides", completed().filter(b => b.payment === "Cash").length) +
      row("UPI rides", completed().filter(b => b.payment === "UPI" || b.payment === "Online").length) +
      row("Commission deducted", money(completed().reduce((s, b) => s + (b.commission || 0), 0))) +
      row("Settlements received", money(data.wallet.settled || 0))) +
      card(`<div class="field"><label>Filter by date</label><input type="date" id="date" value="${date}"></div>`) +
      (list.map(rideCard).join("") || empty("No rides", "Completed rides will appear here."));
  },

  wallet() {
    const last = data.ledger.find(x => x.type === "payment");
    return card(row("Pending commission", money(pending())) + row("Total commission", money(data.wallet.generated || 0)) +
      row("Total paid", money(data.wallet.paid || 0)) + row("Last payment", last ? day(when(last.createdAt)) : "—")) +
      (pending() >= 100 ? card("<strong>New rides are blocked until the balance is below ₹100.</strong>", "warn") : "") +
      button("Pay Now", "pay") + button("Payment history", "history", "btn-light");
  },

  payments: () => data.ledger.map(x => card(row(esc(x.type), money(x.amount || 0)) + row("Date", day(when(x.createdAt))))).join("")
    || empty("No payments", "Commission entries and payments will appear here."),

  rides: () => data.bookings.map(rideCard).join("") || empty("No rides", "Your rides will appear here."),

  profile: () => card(`<strong>${esc(data.profile.name || "Rider partner")}</strong><p class="muted">${esc(riderPhone() || user.email || "")}</p>
      <span class="badge">${data.driver.approved ? "Verified" : "Not verified"}</span>`) +
    `<div class="menu">${MENU.map(([k]) => `<button data-go="${k}">${icon(k)}${title(k)}</button>`).join("")}</div>` +
    button("Logout", "logout", "btn-light") + button("Delete Account", "delete", "btn-light"),

  personal: () => `<form class="card" data-form="profile">${field("name", "Full name", data.profile.name)}
    ${field("phone", "Mobile number (10 digits)", cleanPhone(data.profile.phone || user.phoneNumber))}
    ${field("city", "Current city", data.profile.city)}
    ${field("upi", "UPI ID (for customer payments)", data.profile.upi)}
    <p class="muted" style="margin:-4px 0 10px">Example: 7093255198@ybl or name@oksbi</p>
    <button class="btn btn-primary">Save</button></form>`,

  vehicle: () => `<form class="card" data-form="profile">
    <div class="field"><label>Category</label><select name="vehicle">${["Bike", "Auto", "Car"].map(v => `<option ${data.profile.vehicle === v ? "selected" : ""}>${v}</option>`).join("")}</select></div>
    ${field("number", "Registration number", data.profile.number)}${field("brand", "Brand and model", data.profile.brand)}
    ${field("color", "Colour", data.profile.color)}<button class="btn btn-primary">Save</button></form>`,

  documents: () => card(`<p class="muted">Upload clear photos of your photo, driving licence, and vehicle RC for admin approval.</p>` +
    DOCS.slice(0, 3).map(([k, name]) => row(name, esc(docStatus(k) === "Approved" ? "✓ Approved" : docStatus(k).startsWith("data:image") ? "Submitted" : docStatus(k)))).join("") +
    button("Upload / Change Documents", "openDocs", "btn-primary")),

  verification: () => card(row("Admin approval", data.driver.approved ? "Approved" : "Pending") +
    row("Account", data.driver.suspended ? "Suspended" : data.driver.approved ? "Active" : "Not active") +
    DOCS.map(([k, name]) => row(name, esc(docStatus(k).startsWith("data:image") ? "Submitted" : docStatus(k)))).join("")),

  rating() {
    const list = ratedRides();
    const avg = avgRating();
    return card(row("My rating", avg ? `★ ${avg} (${list.length} rating${list.length === 1 ? "" : "s"})` : "No ratings yet")) +
      list.map(b => card(
        `<div class="split"><strong>${"★".repeat(Number(b.rating))}<span style="color:#d5d7e2">${"★".repeat(5 - Number(b.rating))}</span></strong><span class="badge">${b.rating}/5</span></div>` +
        `<p class="muted" style="margin-top:6px">${esc(b.pickup)} → ${esc(b.drop)} · ${money(b.fare)}</p>` +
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

  language: () => button("English", "en", "btn-light") + button("తెలుగు (menu titles)", "te", "btn-light"),

  privacy: () => card("<strong>Privacy Policy</strong><p class='muted'>We store your Google account ID, name, mobile number, UPI ID, vehicle details, documents, and reports in Firebase. Your emergency contact stays on this phone. Location is used only when you go online or during an active ride.</p>"),

  terms: () => card("<strong>Terms and Conditions</strong><p class='muted'>Riders must be adults with a valid licence and vehicle documents. Admin approval is required before taking rides. Commission (10%) is payable on completed rides.</p>")
};

const current = () => screens[location.hash.slice(1)] ? location.hash.slice(1) : "home";
const go = (k) => location.hash = k;

function render(force) {
  if (!user) return;
  if (!force && document.activeElement?.matches("#view input, #view textarea, #view select")) return;
  if (blockReason()) online = false;
  const tab = current();
  $("title").textContent = tab === "home" ? "RIDEZA" : title(tab);
  $("who").textContent = riderPhone() || user.email || "";
  $("view").innerHTML = screens[tab]();
  $("nav").innerHTML = ["home", "requests", "earnings", "wallet", "profile"]
    .map(k => `<button data-go="${k}" class="${k === tab ? "on" : ""}">${icon(k)}${title(k)}</button>`).join("");
  paintBellDot();
}

function toggleOnline() {
  if (online) { online = false; note = ""; return render(); }
  const reason = blockReason();
  if (reason) return alert(reason);
  navigator.geolocation.getCurrentPosition(
    (pos) => { here = pos.coords; online = true; note = "Tap Live requests to see rides within 8 km"; render(); },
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

/* ===== Overlay Panels: Documents & Notifications (with UPI Pay) ===== */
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
  const head = addEl("div", "", "margin:14px 0;padding:22px;border-radius:20px;color:#fff;background:linear-gradient(135deg,#1c1b29,#5b3fd6)");
  addEl("h2", "My documents", "margin:0 0 6px;color:#fff", head);
  addEl("p", "Upload clear photos for admin approval", "margin:0;opacity:.85", head);

  for (const [key, ico, label] of [["photo", "🧑", "Your photo"], ["licence", "🪪", "Driving licence"], ["rc", "🛵", "Vehicle RC"]]) {
    const item = addEl("div", "", "background:#fff;border-radius:18px;padding:16px;margin:12px 0;box-shadow:0 4px 14px #5b3fd61a");
    addEl("p", ico + "  " + label, "font-weight:700;font-size:17px;margin:0 0 10px", item);
    const saved = data.docs[key];
    const approved = saved === "Approved";
    const status = addEl("span", approved ? "✓ Approved" : saved && String(saved).startsWith("data:image") ? "Submitted" : saved || "Not uploaded",
      "display:inline-block;padding:5px 12px;border-radius:20px;font-size:13px;font-weight:700;background:" +
      (approved ? "#e3f6ec;color:#16a05d" : "#fff4dc;color:#a86b00"), item);
    if (approved) continue;

    const pick = addEl("label", "", "display:block;margin-top:12px;padding:16px;text-align:center;border:2px dashed #5b3fd6;border-radius:14px;background:#f7f5ff;color:#5b3fd6;font-weight:700", item);
    const text = addEl("span", saved ? "⬆ Change photo" : "⬆ Choose photo", "", pick);
    const input = addEl("input", "", "display:none", pick);
    input.type = "file";
    input.accept = "image/*";
    input.onchange = async () => {
      if (!input.files[0]) return;
      try {
        status.textContent = "Uploading...";
        const img = await createImageBitmap(input.files[0]);
        const c = document.createElement("canvas"), s = Math.min(1, 700 / Math.max(img.width, img.height));
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        await setDoc(doc(db, "driverDocuments", user.uid), { [key]: c.toDataURL("image/jpeg", 0.5) }, { merge: true });
        status.textContent = "✓ Submitted";
        text.textContent = "⬆ Change photo";
      } catch (e) { status.textContent = "Upload failed: " + (e.code || e.message); }
    };
  }
  document.body.appendChild(box);
}

async function openNotesPanel() {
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

  try {
    const upi = (await getDoc(doc(db, "settings", "app"))).data()?.upi;
    const due = (await getDoc(doc(db, "driverWallets", user.uid))).data()?.pending || 0;
    const payCard = addEl("div", "", "background:#fff;border-radius:18px;padding:16px;margin:10px 0;box-shadow:0 6px 18px #101e5014", box);
    addEl("strong", "Commission due: ₹" + due, "display:block;font-size:16px", payCard);
    if (upi && due > 0) {
      const a = addEl("a", "Pay ₹" + due + " by UPI to " + upi,
        "display:block;margin-top:10px;padding:12px;border-radius:12px;background:#1d4ed8;color:#fff;text-align:center;text-decoration:none;font-weight:700", payCard);
      a.href = "upi://pay?pa=" + encodeURIComponent(upi) + "&pn=RIDEZA&am=" + due + "&cu=INR";
    }
  } catch (e) {
    addEl("p", "Could not load commission info: " + (e.code || e.message), "color:#d63c48;font-size:13px");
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
  pay: openNotesPanel,
  history: () => go("payments"),
  support: () => go("help"),
  language: () => go("language"),
  en: () => { keep("lang", "en"); render(); },
  te: () => { keep("lang", "te"); render(); },
  clear: () => { keep("contact", {}); alert("Cleared"); },
  logout: () => signOut(auth),
  delete: removeAccount,
  startRide: () => save(active(), { status: "Ride started", otp: $("rideOtp").value.trim(), startedAt: serverTimestamp() })
    .catch(() => alert("Wrong OTP. Ask the customer again.")),
  finishRide() {
    const b = active();
    if (!b) return;
    const msg = b.payment === "UPI"
      ? "Did you receive ₹" + b.fare + " in your UPI app / bank account?"
      : "Reached the drop and collected cash?";
    if (!confirm(msg)) return;
    const commission = Math.round(b.fare * 0.1);
    const batch = writeBatch(db);
    batch.set(doc(db, "bookings", b.id),
      { status: "Completed", completedAt: serverTimestamp(), commission }, { merge: true });
    batch.set(doc(db, "driverWallets", user.uid),
      { pending: increment(commission), generated: increment(commission), lastBooking: b.id }, { merge: true });
    batch.commit().catch(e => alert("Could not complete: " + e.code));
  }
};

document.addEventListener("click", (e) => {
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
    if (kind === "support") await addDoc(collection(db, "supportTickets"), { uid: user.uid, text: values.text.trim(), createdAt: serverTimestamp() });
    alert(kind === "support" ? "Report sent" : "Saved");
    if (kind === "support") e.target.reset();
    document.activeElement.blur();
    render(true);
  } catch (err) { alert("Could not save: " + err.code); }
});

/* ===== New ride alert (matching vehicle + within 8 km + approved + due < ₹100) ===== */
function listenAlerts() {
  if (!user || !data.driver.approved || data.driver.suspended) {
    stopAlerts?.();
    stopAlerts = null;
    return;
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
      if (km > MAX_KM) return;

      alerted.add(c.doc.id);
      navigator.vibrate?.([400, 150, 400]);
      if (Notification?.permission === "granted") {
        try {
          new Notification(`New ${b.vehicle} ride · ₹${b.fare}`, { body: `${km.toFixed(1)} km away · Tap to open` });
        } catch {}
      }
      document.getElementById("rz-ride-alert")?.remove();
      const box = document.createElement("div");
      box.id = "rz-ride-alert";
      box.textContent = `🔔 New ${b.vehicle} ride · ${km.toFixed(1)} km away · ₹${b.fare} — Tap to view`;
      box.style.cssText = "position:fixed;top:12px;left:12px;right:12px;z-index:1500;padding:15px;border-radius:14px;background:#12a063;color:#fff;font-weight:700;text-align:center;box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer";
      box.onclick = () => { location.href = "live.html"; };
      document.body.appendChild(box);
      setTimeout(() => box.remove(), 8000);
    });
  }, () => {});
}

function listen() {
  unsubs.forEach(fn => fn());
  unsubs = [];
  const fail = (e) => { note = "Database error: " + e.code; render(); };

  [["drivers", "driver"], ["driverDocuments", "docs"], ["driverWallets", "wallet"], ["users", "profile"]]
    .forEach(([name, key]) => {
      unsubs.push(onSnapshot(doc(db, name, user.uid), s => {
        data[key] = s.data() || {};
        if (key === "driver") listenAlerts();
        render();
      }, fail));
    });

  [["bookings", "bookings"], ["commissionLedger", "ledger"], ["notifications", "notifications"]]
    .forEach(([name, key]) => {
      unsubs.push(onSnapshot(query(collection(db, name), where("driverId", "==", user.uid)), s => {
        data[key] = s.docs.map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.createdAt?.seconds || Date.now() / 1000) - (a.createdAt?.seconds || Date.now() / 1000));
        if (key === "notifications") updateLatestNote();
        render();
      }, fail));
    });

  unsubs.push(onSnapshot(query(collection(db, "messages"), where("to", "in", ["riders", user.uid])), s => {
    data.messages = s.docs.map(d => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    updateLatestNote();
  }, () => {}));
}

/* ===== Track GPS (for 8 km alerts + sending rider location during active ride) ===== */
if (navigator.geolocation) {
  navigator.geolocation.watchPosition((pos) => {
    here = pos.coords;
    const b = active();
    if (!b || !["Rider assigned", "Ride started"].includes(b.status) || Date.now() - sentAt < 10000) return;
    sentAt = Date.now();
    save(b, { riderLoc: { lat: pos.coords.latitude, lng: pos.coords.longitude }, riderAt: serverTimestamp() })
      .catch(() => {});
  }, () => {}, { enableHighAccuracy: true, maximumAge: 10000 });
}

window.onhashchange = () => { render(true); window.scrollTo(0, 0); };

onAuthStateChanged(auth, (u) => {
  unsubs.forEach(fn => fn()); unsubs = [];
  stopAlerts?.(); stopAlerts = null;
  if (!u || u.isAnonymous) return location.replace("login.html");
  user = u;
  listen();
  render();
});
