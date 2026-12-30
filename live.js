import { auth } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  query,
  where,
  onSnapshot,
  doc,
  setDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const EXPIRE_SEC = 600;

const db = getFirestore(auth.app);
const view = document.getElementById("view");
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const row = (a, b) => `<div class="row"><span>${a}</span><strong>${b}</strong></div>`;

let maxKm = 8;
let user = null;
let profile = {};
let driver = {};
let wallet = {};
let hasActiveRide = false;
let list = [];
let here = null;
let gpsError = "";
let dbError = "";
let statusSentAt = 0;
let stopSearching = null;
let lastKey = "";
let ringTimer = null;
let ringMuted = false;
let audioCtx = null;

const rejected = new Set();
const notified = new Set();

function away(p) {
  if (!here || p?.lat == null || p?.lng == null) return Infinity;
  const r = Math.PI / 180;
  const h = Math.sin((p.lat - here.latitude) * r / 2) ** 2 +
    Math.cos(here.latitude * r) * Math.cos(p.lat * r) * Math.sin((p.lng - here.longitude) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function left(b) {
  const created = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
  return Math.max(0, Math.ceil(EXPIRE_SEC - Math.max(0, Date.now() - created) / 1000));
}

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
  document.getElementById("rz-ring-bar")?.remove();
}

function syncRingBar(count) {
  let bar = document.getElementById("rz-ring-bar");
  if (!count) { stopRing(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "rz-ring-bar";
    bar.style.cssText = "position:fixed;top:12px;left:12px;right:12px;z-index:999;padding:12px 14px;border-radius:14px;background:#12a063;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:space-between;gap:10px;box-shadow:0 8px 24px rgba(0,0,0,.28)";
    document.body.appendChild(bar);
  }
  bar.innerHTML = `<span>🔔 ${count} new ride${count > 1 ? "s" : ""} nearby</span>
    <button id="rz-mute-btn" type="button" style="border:0;border-radius:10px;padding:7px 12px;background:#fff;color:#0e6f45;font-weight:800;font-size:12px;cursor:pointer">${ringMuted ? "Unmute" : "Mute ring"}</button>`;
  bar.querySelector("#rz-mute-btn").onclick = () => {
    ringMuted = !ringMuted;
    if (!ringMuted) { chime(); navigator.vibrate?.([350, 120, 350]); }
    syncRingBar(count);
  };
}

function ensureRing(open) {
  if (!open.length) {
    ringMuted = false;
    stopRing();
    return;
  }
  syncRingBar(open.length);
  if (!ringTimer) {
    if (!ringMuted) { chime(); navigator.vibrate?.([350, 120, 350]); }
    ringTimer = setInterval(() => {
      if (!ringMuted) {
        chime();
        navigator.vibrate?.([350, 120, 350]);
      }
    }, 3000);
  }
}

function notifyRide(b, km) {
  if (notified.has(b.id)) return;
  notified.add(b.id);
  ringMuted = false;
  if (Notification?.permission === "granted") {
    try {
      new Notification(`New ${b.vehicle} ride · ₹${b.fare}`, {
        body: `${km.toFixed(1)} km away · ${b.pickup}`
      });
    } catch {}
  }
}

function pushStatus() {
  if (!user || !driver.approved || driver.suspended || !here) return;
  if (Date.now() - statusSentAt < 15000) return;
  statusSentAt = Date.now();
  setDoc(doc(db, "driverStatus", user.uid), {
    online: true,
    loc: { lat: here.latitude, lng: here.longitude },
    vehicle: profile.vehicle || "",
    name: profile.name || "Rider",
    updatedAt: serverTimestamp()
  }, { merge: true }).catch(() => {});
}

function blockMessage() {
  if (driver.suspended) return ["Account suspended", "Contact RIDEZA support to reactivate your account."];
  if (!driver.approved) return ["Waiting for admin approval", "Ask the admin to approve your account in the Admin Panel before viewing rides."];
  if ((wallet.pending || 0) >= 100) return ["Commission payment due", `Your pending commission is ₹${wallet.pending}. Pay it so it drops below ₹100 to accept rides.`];
  if (!profile.vehicle) return ["Vehicle not saved", "Open Profile → Vehicle Information and save Bike, Auto, or Car."];
  if (hasActiveRide) return ["Active ride in progress", "Finish your current ride in My Requests before accepting a new one."];
  if (!here) return ["Location (GPS) required", gpsError || `Allow location access so we can show rides within ${maxKm} km.`];
  return null;
}

function render(force = false) {
  if (!user) return;
  const blocked = blockMessage();
  if (blocked) {
    stopRing();
    const key = "B:" + blocked[0] + "|" + blocked[1];
    if (!force && key === lastKey) return;
    lastKey = key;
    view.innerHTML = `<div class="empty"><h3>${esc(blocked[0])}</h3><p>${esc(blocked[1])}</p></div>`;
    return;
  }

  const vehicle = profile.vehicle;
  const fresh = list.filter(b => !rejected.has(b.id) && left(b) > 0);
  const sameVehicle = fresh.filter(b => b.vehicle === vehicle);
  const open = sameVehicle
    .filter(b => away(b.pickupPoint) <= maxKm)
    .sort((a, b) => away(a.pickupPoint) - away(b.pickupPoint));

  open.forEach(b => notifyRide(b, away(b.pickupPoint)));
  ensureRing(open);

  const key = open.length
    ? "O:" + open.map(b => b.id + ":" + away(b.pickupPoint).toFixed(1) + ":" + b.fare + ":" + (b.payment || "")).join("|")
    : "E:" + vehicle + ":" + fresh.length + ":" + sameVehicle.length + ":" + maxKm + ":" + dbError;

  if (!force && key === lastKey) return;
  lastKey = key;

  if (!open.length) {
    view.innerHTML = `<div class="empty">
      <h3>Waiting for ${esc(vehicle)} rides (within ${maxKm} km)</h3>
      <p>${fresh.length} searching total · ${sameVehicle.length} ${esc(vehicle)} · 0 within ${maxKm} km.
      ${dbError ? "<br><b>" + esc(dbError) + "</b>" : ""}</p>
    </div>`;
    return;
  }

  view.innerHTML = open.map(b => {
    const km = away(b.pickupPoint);
    return `<div class="card">
      <span class="badge">${esc(b.payment || "Cash")} · ${km.toFixed(1)} km away</span>
      ${row("Vehicle", esc(b.vehicle))}
      ${b.passengerName ? row("Passenger", esc(b.passengerName)) : ""}
      ${row("Pickup", esc(b.pickup))}
      ${row("Drop", esc(b.drop))}
      ${row("To pickup", km.toFixed(1) + " km")}
      ${row("Trip distance", esc(b.km) + " km")}
      ${row("Fare", "₹" + esc(b.fare))}
      ${row("Expires in", `<span data-left="${esc(b.id)}">${left(b)}s</span>`)}
      <button class="btn btn-primary" data-accept="${esc(b.id)}">ACCEPT RIDE</button>
      <button class="btn btn-light" data-reject="${esc(b.id)}">REJECT RIDE</button>
    </div>`;
  }).join("");
}

function tickCountdowns() {
  let expired = false;
  document.querySelectorAll("[data-left]").forEach(el => {
    const b = list.find(x => x.id === el.dataset.left);
    if (!b) return;
    const s = left(b);
    el.textContent = s + "s";
    if (s <= 0) expired = true;
  });
  if (expired) render(true);
}

function listenSearching() {
  if (!driver.approved || driver.suspended) {
    stopSearching?.();
    stopSearching = null;
    list = [];
    render();
    return;
  }
  if (stopSearching) return;
  stopSearching = onSnapshot(
    query(collection(db, "bookings"), where("status", "==", "Searching")),
    (s) => {
      dbError = "";
      list = s.docs.map(d => ({ id: d.id, ...d.data() }));
      render();
    },
    (e) => {
      dbError = "Error: " + e.code;
      render();
    }
  );
}

async function accept(id) {
  const blocked = blockMessage();
  if (blocked) return alert(blocked[1]);
  stopRing();
  try {
    await runTransaction(db, async (t) => {
      const ref = doc(db, "bookings", id);
      const found = await t.get(ref);
      const b = found.data();
      if (!b || b.status !== "Searching") throw new Error("Ride already taken or cancelled.");
      if (away(b.pickupPoint) > maxKm) throw new Error(`Ride is more than ${maxKm} km away.`);
      if (left(b) <= 0) throw new Error("Ride request expired.");
      t.update(ref, { status: "Rider assigned", driverId: user.uid, acceptedAt: serverTimestamp() });
    });
    location.href = "dashboard.html#requests";
  } catch (e) {
    alert("Could not accept: " + (e.message || e.code));
    render(true);
  }
}

view.addEventListener("click", (e) => {
  const acc = e.target.closest("[data-accept]");
  if (acc) { acc.disabled = true; accept(acc.dataset.accept); return; }
  const rej = e.target.closest("[data-reject]");
  if (rej) { rejected.add(rej.dataset.reject); render(true); }
});

document.addEventListener("click", () => {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  } catch {}
  if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
}, { once: true });

window.addEventListener("pagehide", stopRing);

onAuthStateChanged(auth, (u) => {
  if (!u || u.isAnonymous) return location.replace("login.html");
  user = u;

  onSnapshot(doc(db, "settings", "app"), (s) => {
    const k = Number(s.data()?.maxKm);
    if (k > 0) maxKm = k;
    render();
  }, () => {});
  onSnapshot(doc(db, "users", u.uid), (s) => { profile = s.data() || {}; render(); });
  onSnapshot(doc(db, "drivers", u.uid), (s) => { driver = s.data() || {}; listenSearching(); pushStatus(); render(); });
  onSnapshot(doc(db, "driverWallets", u.uid), (s) => { wallet = s.data() || {}; render(); });
  onSnapshot(query(collection(db, "bookings"), where("driverId", "==", u.uid)), (s) => {
    hasActiveRide = s.docs.some(d => !["Completed", "Cancelled"].includes(d.data().status));
    render();
  });

  if (!navigator.geolocation) {
    gpsError = "GPS is not supported on this device.";
    render();
  } else {
    navigator.geolocation.watchPosition(
      (p) => { here = p.coords; gpsError = ""; pushStatus(); render(); },
      () => { gpsError = `Allow location access to see rides within ${maxKm} km.`; render(); },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );
  }

  setInterval(tickCountdowns, 1000);
});
