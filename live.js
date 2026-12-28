import { auth } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, collection, query, where, onSnapshot, doc, getDoc, runTransaction, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const db = getFirestore(auth.app);
const view = document.getElementById("view");
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const row = (a, b) => `<div class="row"><span>${a}</span><strong>${b}</strong></div>`;
let list = [], here, vehicle, user;
const rejected = new Set();

const away = (p) => {
  if (!here) return null;
  const r = Math.PI / 180;
  const h = Math.sin((p.lat - here.latitude) * r / 2) ** 2 +
    Math.cos(here.latitude * r) * Math.cos(p.lat * r) * Math.sin((p.lng - here.longitude) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const left = (b) => Math.ceil(600 - (Date.now() - (b.createdAt?.toMillis() || Date.now())) / 1000);

function render() {
  const open = list.filter(b => !rejected.has(b.id) && b.vehicle === vehicle && left(b) > 0
    && (!here || away(b.pickupPoint) <= 8));
  view.innerHTML = open.map(b => `<div class="card">
    ${row("Vehicle", esc(b.vehicle))}${row("Pickup", esc(b.pickup))}${row("Drop", esc(b.drop))}
    ${row("To pickup", here ? away(b.pickupPoint).toFixed(1) + " km" : "Location off")}${row("Trip", esc(b.km) + " km")}
    ${row("Fare", "₹" + esc(b.fare))}${row("Payment", esc(b.payment))}${row("Expires in", left(b) + "s")}
    <button class="btn btn-primary" data-accept="${b.id}">ACCEPT RIDE</button>
    <button class="btn btn-light" data-reject="${b.id}">REJECT RIDE</button></div>`).join("")
    || `<div class="empty"><h3>Waiting for requests</h3><p>${esc(vehicle)}: ${list.length} searching, ${list.filter(b => b.vehicle === vehicle && left(b) > 0).length} new. ${window.dbError || ""}</p></div>`;
}

async function accept(id) {
  try {
    await runTransaction(db, async (t) => {
      const ref = doc(db, "bookings", id);
      const found = await t.get(ref);
      if (found.data()?.status !== "Searching") throw new Error("Already taken");
      t.update(ref, { status: "Rider assigned", driverId: user.uid, acceptedAt: serverTimestamp() });
    });
    location.href = "dashboard.html#requests";
  } catch (e) { alert("Could not accept. It may be taken or expired."); }
}

view.onclick = (e) => {
  if (e.target.dataset.accept) { e.target.disabled = true; accept(e.target.dataset.accept); }
  if (e.target.dataset.reject) { rejected.add(e.target.dataset.reject); render(); }
};

onAuthStateChanged(auth, async (u) => {
  if (!u) return location.replace("login.html");
  user = u;
  vehicle = (await getDoc(doc(db, "users", u.uid))).data()?.vehicle;
  if (!vehicle) return view.textContent = "First save your vehicle in Profile → Vehicle Information.";
  navigator.geolocation.watchPosition(p => { here = p.coords; render(); },
    () => view.textContent = "Allow location to see requests.");
  onSnapshot(query(collection(db, "bookings"), where("status", "==", "Searching")), (s) => {
    list = s.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (e) => { window.dbError = "Error: " + e.code; render(); });
  setInterval(render, 1000);
});