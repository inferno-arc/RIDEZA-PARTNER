import { auth } from "./firebase.js";
import { onAuthStateChanged, signOut, deleteUser }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, doc, collection, query, where, onSnapshot, setDoc, addDoc, deleteDoc, serverTimestamp, writeBatch as walletBatch, increment as add }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const db = getFirestore(auth.app);
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const local = (k, d) => { try { return JSON.parse(localStorage.getItem("rzr_" + k)) ?? d; } catch { return d; } };
const keep = (k, v) => localStorage.setItem("rzr_" + k, JSON.stringify(v));
const cleanPhone = (v) => {
  const d = String(v ?? "").replace(/\D/g, "").slice(-10);
  return /^[6-9]\d{9}$/.test(d) ? d : "";
};

let user, online = false, note = "", date = "";
const data = { driver: {}, docs: {}, wallet: {}, profile: {}, bookings: [], ledger: [], notifications: [] };
const picked = {};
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
const money = (n) => "₹" + Math.round(n * 100) / 100;

const when = (t) => t?.toDate ? t.toDate() : null;
const day = (d) => d ? d.toLocaleDateString("en-CA") : "";
const completed = () => data.bookings.filter(b => b.status === "Completed");
const share = (b) => (b.fare || 0) - (b.commission || 0);
const pending = () => data.wallet.pending || 0;
const docStatus = (k) => data.docs[k] || "Not uploaded";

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
const active = () => data.bookings.find(b => !["Completed", "Cancelled"].includes(b.status));

function blockReason() {
  if (data.driver.suspended) return "Your account is suspended.";
  if (!data.driver.approved) return "Waiting for admin approval.";
  if (DOCS.some(([k, , required]) => required && docStatus(k) !== "Approved")) return "All required documents must be approved.";
  if (pending() >= 100) return "Pay your pending commission to get new rides.";
  if (active()) return "Finish your active ride first.";
  return "";
}

const rideCard = (b) => card(
  `<span class="badge">${esc(b.status)}</span>` +
  row("Booking ID", esc(b.id)) + row("Pickup", esc(b.pickup)) + row("Drop", esc(b.drop)) +
  row("Gross fare", money(b.fare || 0)) + row("Commission", money(b.commission || 0)) +
  row("Your earning", money(share(b))) + row("Payment", esc(b.payment)) +
  row("Payout", esc(b.payout || (b.payment === "Cash" ? "Cash with you" : "UPI direct to you"))));

const screens = {
  home() {
    const reason = blockReason();
    const tiles = ["requests", "earnings", "wallet", "documents", "safety", "profile"];
    return card(`<div class="split"><div><strong>${online ? "You're online" : "You're offline"}</strong>
        <div class="muted">${esc(note || reason || "Ready to go online")}</div></div>
        <button class="switch ${online ? "on" : ""}" data-act="online" aria-label="Online"><i></i></button></div>`) +
      (pending() >= 100 ? card(`<strong>Payment due: ${money(pending())}</strong>${button("Pay Now", "pay")}`, "warn") : "") +
      `<div class="grid">${[
        ["Today's earnings", total(since(0))], ["Today's rides", completed().filter(b => day(when(b.completedAt)) === day(new Date())).length],
        ["This week", total(week())], ["This month", total(month())],
        ["Total rides", completed().length], ["Pending commission", money(pending())],
        ["Rating", data.driver.rating || "—"], ["Status", data.driver.approved ? "Verified" : "Pending"]
      ].map(([a, b]) => card(`<b>${b}</b><span class="muted">${a}</span>`)).join("")}</div>
      <div class="grid">${tiles.map(k => `<button class="card tile" data-go="${k}">${icon(k)}<div><strong>${title(k)}</strong></div></button>`).join("")}</div>`;
  },

  requests() {
    const b = active();
    if (!b) return empty("No ride requests", "Accepted rides appear here. Tap Live requests for new bookings.");
    const maps = (p, name) => "https://www.google.com/maps/dir/?api=1&destination=" +
      (p ? p.lat + "," + p.lng : encodeURIComponent(name));
    return card(`<span class="badge">${esc(b.status)}</span>` +
      row("Booking ID", esc(b.id)) + row("Customer", esc(b.customerName || "—")) +
      row("Pickup", esc(b.pickup)) + row("Drop", esc(b.drop)) + row("Payment", esc(b.payment))) +
      link("Navigate to pickup", maps(b.pickupPoint, b.pickup), "btn-primary") +
      link("Navigate to drop", maps(b.dropPoint, b.drop)) +
      (b.customerPhone ? link("Call customer", "tel:" + esc(b.customerPhone)) : "") +
      button("Share ride details", "share", "btn-light") + button("Report customer", "support", "btn-light");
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

  documents: () => card(`<p class="muted">Use only a <b>masked</b> Aadhaar (first 8 digits hidden). JPG, PNG or PDF up to 5 MB. Files are only previewed here. Secure upload is not set up yet, so nothing is sent or saved.</p>`) +
    DOCS.map(([k, name]) => card(`<div class="split"><strong>${name}</strong><span class="badge">${esc(docStatus(k))}</span></div>
      ${picked[k] ? `<p class="muted">Selected: ${esc(picked[k].name)} (not uploaded)</p>` + (picked[k].url ? `<img class="thumb" src="${picked[k].url}" alt="">` : "") : ""}
      <label class="btn btn-light">${picked[k] ? "Change file" : "Choose file"}<input type="file" data-doc="${k}" accept="image/jpeg,image/png,application/pdf" hidden></label>`)).join(""),

  verification: () => card(row("Admin approval", data.driver.approved ? "Approved" : "Pending") +
    row("Account", data.driver.suspended ? "Suspended" : data.driver.approved ? "Active" : "Not active") +
    DOCS.map(([k, name]) => row(name, esc(docStatus(k)))).join("")),

  rating: () => card(row("My rating", data.driver.rating || "No ratings yet")),

  notifications: () => data.notifications.map(n => card(`<strong>${esc(n.title)}</strong><p class="muted">${esc(n.text)}</p>`)).join("")
    || empty("No notifications", "Push notifications are not set up yet."),

  help: () => card("<strong>Ride blocked?</strong><p class='muted'>Check approval, documents and pending commission.</p>") +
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
}

function toggleOnline() {
  if (online) { online = false; note = ""; return render(); }
  const reason = blockReason();
  if (reason) return alert(reason);
  navigator.geolocation.getCurrentPosition(
    () => { online = true; note = "Tap Live requests to see new bookings"; render(); },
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

const actions = {
  online: toggleOnline,
  share: shareDetails,
  pay: () => alert("Tap the bell icon at the top to see your commission due and UPI link."),
  history: () => go("payments"),
  support: () => go("help"),
  language: () => go("language"),
  en: () => { keep("lang", "en"); render(); },
  te: () => { keep("lang", "te"); render(); },
  clear: () => { keep("contact", {}); alert("Cleared"); },
  logout: () => signOut(auth),
  delete: removeAccount
};

document.addEventListener("click", (e) => {
  const to = e.target.closest("[data-go]");
  if (to) return go(to.dataset.go);
  const act = e.target.closest("[data-act]");
  if (act) actions[act.dataset.act]();
});

document.addEventListener("change", (e) => {
  if (e.target.id === "date") { date = e.target.value; return render(true); }
  const key = e.target.dataset.doc;
  const file = e.target.files?.[0];
  if (!key || !file) return;
  if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type) || file.size > 5 * 1024 * 1024)
    return alert("Choose a JPG, PNG or PDF under 5 MB.");
  picked[key] = { name: file.name, url: file.type.startsWith("image") ? URL.createObjectURL(file) : "" };
  render(true);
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

function listen() {
  const fail = (e) => { note = "Database error: " + e.code; render(); };
  [["drivers", "driver"], ["driverDocuments", "docs"], ["driverWallets", "wallet"], ["users", "profile"]]
    .forEach(([name, key]) => onSnapshot(doc(db, name, user.uid), s => { data[key] = s.data() || {}; render(); }, fail));
  [["bookings", "bookings"], ["commissionLedger", "ledger"], ["notifications", "notifications"]]
    .forEach(([name, key]) => onSnapshot(query(collection(db, name), where("driverId", "==", user.uid)), s => {
      data[key] = s.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      render();
    }, fail));
}

window.onhashchange = () => { render(true); window.scrollTo(0, 0); };

onAuthStateChanged(auth, (u) => {
  if (!u || u.isAnonymous) return location.replace("login.html");
  user = u;
  listen();
  render();
});

/* ===== Active ride: customer details, OTP, UPI, complete ===== */
let contact = {}, contactId = "", sentId = "", sentUpiId = "";
const save = (b, values) => setDoc(doc(db, "bookings", b.id), values, { merge: true });

screens.requests = () => {
  const b = active();
  if (!b) return empty("No active ride", "Tap Live requests for new bookings.");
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
      : card(`<div class="field"><label>Customer OTP</label><input id="rideOtp" type="tel" maxlength="4"></div>` + button("Start ride", "startRide")));
};

actions.startRide = () => save(active(), { status: "Ride started", otp: $("rideOtp").value.trim(), startedAt: serverTimestamp() })
  .catch(() => alert("Wrong OTP. Ask the customer again."));

actions.finishRide = () => {
  const b = active();
  if (!b) return;
  const msg = b.payment === "UPI"
    ? "Did you receive ₹" + b.fare + " in your UPI app / bank account?"
    : "Reached the drop and collected cash?";
  if (!confirm(msg)) return;
  const commission = Math.round(b.fare * 0.1);
  const batch = walletBatch(db);
  batch.set(doc(db, "bookings", b.id),
    { status: "Completed", completedAt: serverTimestamp(), commission }, { merge: true });
  batch.set(doc(db, "driverWallets", user.uid),
    { pending: add(commission), generated: add(commission), lastBooking: b.id }, { merge: true });
  batch.commit().catch(e => alert("Could not complete: " + e.code));
};

/* ===== Send rider location to the customer ===== */
let sentAt = 0;
navigator.geolocation.watchPosition((pos) => {
  const b = active();
  if (!b || !["Rider assigned", "Ride started"].includes(b.status) || Date.now() - sentAt < 10000) return;
  sentAt = Date.now();
  save(b, { riderLoc: { lat: pos.coords.latitude, lng: pos.coords.longitude }, riderAt: serverTimestamp() })
    .catch(() => {});
}, () => {}, { enableHighAccuracy: true });

/* ===== WhatsApp and Telegram support ===== */
const WA = "917093255198", TG = "RidezaSupport";
const oldHelp = screens.help;
screens.help = () => link("WhatsApp support", "https://wa.me/" + WA, "btn-primary") +
  link("Telegram support", "https://t.me/" + TG) + oldHelp();

/* ===== New ride alert ===== */
let stopAlerts;
onAuthStateChanged(auth, (u) => {
  stopAlerts?.();
  if (!u) return;
  const q = query(collection(db, "bookings"), where("status", "==", "Searching"));
  stopAlerts = onSnapshot(q, (s) => s.docChanges().forEach(c => {
    const b = c.doc.data();
    if (c.type !== "added" || Date.now() - (b.createdAt?.toMillis() ?? 0) > 600000) return;
    navigator.vibrate?.([400, 150, 400]);
    const box = document.createElement("div");
    box.textContent = "🔔 New " + b.vehicle + " ride · ₹" + b.fare + ". Open Live requests.";
    box.style.cssText = "position:fixed;top:10px;left:10px;right:10px;z-index:999;padding:16px;border-radius:12px;background:#12a870;color:#fff";
    box.onclick = () => box.remove();
    document.body.appendChild(box);
  }), () => {});
});

/* ===== Admin connect (rider) ===== */
import { getAuth as rzAuth } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore as rzDb, doc as rzDoc, getDoc as rzGet, setDoc as rzSet, getDocs as rzList,
  collection as rzCol, query as rzQuery, where as rzWhere } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

async function rzPanel(type) {
  const user = rzAuth().currentUser;
  if (!user) return alert("Login first");
  const db = rzDb(), box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:2000;background:#fff;color:#111;padding:20px;overflow:auto";
  const addEl = (tag, text) => box.appendChild(Object.assign(document.createElement(tag), { textContent: text }));
  addEl("button", "Back").onclick = () => box.remove();
  addEl("h2", type === "docs" ? "Documents" : "Notifications");
  document.body.appendChild(box);
  try {
    if (type === "docs") {
      for (const [key, label] of [["photo", "Your photo"], ["licence", "Driving licence"], ["rc", "Vehicle RC"]]) {
        addEl("p", label);
        const input = addEl("input", "");
        input.type = "file";
        input.accept = "image/*";
        input.onchange = async () => {
          try {
            const img = await createImageBitmap(input.files[0]);
            const c = document.createElement("canvas"), s = Math.min(1, 900 / Math.max(img.width, img.height));
            c.width = img.width * s; c.height = img.height * s;
            c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
            await rzSet(rzDoc(db, "driverDocuments", user.uid), { [key]: c.toDataURL("image/jpeg", 0.6) }, { merge: true });
            alert(label + " uploaded");
          } catch (e) { alert("Upload failed: " + (e.code || e.message)); }
        };
      }
      return;
    }
    const upi = (await rzGet(rzDoc(db, "settings", "app"))).data()?.upi;
    const due = (await rzGet(rzDoc(db, "driverWallets", user.uid))).data()?.pending || 0;
    addEl("p", "Commission due: ₹" + due);
    if (upi && due > 0) addEl("a", "Pay by UPI to " + upi).href =
      "upi://pay?pa=" + encodeURIComponent(upi) + "&pn=RIDEZA&am=" + due + "&cu=INR";
    const s = await rzList(rzQuery(rzCol(db, "messages"), rzWhere("to", "in", ["riders", user.uid])));
    s.docs.map(d => d.data()).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
      .forEach(m => addEl("p", m.text));
    if (s.empty) addEl("p", "No notifications yet");
  } catch (e) { addEl("p", "Error: " + e.code); }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button,a,[role=button]");
  let type = b && [...b.attributes].some(a => /notif|bell/i.test(a.value)) ? "notes" : "";
  for (let el = e.target, i = 0; el && i < 4 && !type; el = el.parentElement, i++) {
    if (el.textContent.trim().toLowerCase() === "documents") type = "docs";
  }
  if (!type) return;
  e.preventDefault(); e.stopImmediatePropagation();
  rzPanel(type);
}, true);

/* ===== Documents theme ===== */
const rzOld = rzPanel;
rzPanel = async function (type) {
  if (type !== "docs") return rzOld(type);
  const user = rzAuth().currentUser;
  if (!user) return alert("Login first");
  const db = rzDb(), box = document.createElement("div");
  box.style.cssText = "position:fixed;inset:0;z-index:2000;background:#f3f2fa;color:#1c1b29;padding:16px;overflow:auto";
  const addEl = (tag, text, css, parent = box) => {
    const el = Object.assign(document.createElement(tag), { textContent: text });
    el.style.cssText = css;
    return parent.appendChild(el);
  };

  addEl("button", "← Back", "border:0;border-radius:12px;padding:10px 16px;background:#fff;color:#5b3fd6;font-weight:700")
    .onclick = () => box.remove();
  const head = addEl("div", "", "margin:14px 0;padding:22px;border-radius:20px;color:#fff;background:linear-gradient(135deg,#1c1b29,#5b3fd6)");
  addEl("h2", "My documents", "margin:0 0 6px", head);
  addEl("p", "Upload clear photos for admin approval", "margin:0;opacity:.8", head);

  for (const [key, icon, label] of [["photo", "🧑", "Your photo"], ["licence", "🪪", "Driving licence"], ["rc", "🛵", "Vehicle RC"]]) {
    const item = addEl("div", "", "background:#fff;border-radius:18px;padding:16px;margin:12px 0;box-shadow:0 4px 14px #5b3fd61a");
    addEl("p", icon + "  " + label, "font-weight:700;font-size:17px;margin:0 0 10px", item);
    const saved = data.docs[key];
    const approved = saved === "Approved";
    const status = addEl("span", approved ? "✓ Approved" : saved ? "Submitted" : "Not uploaded",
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
        const c = document.createElement("canvas"), s = Math.min(1, 900 / Math.max(img.width, img.height));
        c.width = img.width * s; c.height = img.height * s;
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        await rzSet(rzDoc(db, "driverDocuments", user.uid), { [key]: c.toDataURL("image/jpeg", 0.6) }, { merge: true });
        status.textContent = "✓ Submitted";
        text.textContent = "⬆ Change photo";
      } catch (e) { status.textContent = "Upload failed: " + (e.code || e.message); }
    };
  }
  document.body.appendChild(box);
};