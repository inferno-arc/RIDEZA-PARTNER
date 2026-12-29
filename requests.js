import { auth } from "./firebase.js";
import { onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

const view = document.getElementById("view");
let timer;

const row = (a, b) => `<div class="row"><span>${a}</span><strong>${b}</strong></div>`;

function empty(message = "No ride requests yet") {
  clearInterval(timer);
  view.innerHTML = `<div class="empty"><h3>${message}</h3><p>Live requests are not connected.</p></div>
    <button class="btn btn-primary" id="preview">Preview request card</button>`;
  document.getElementById("preview").onclick = card;
}

function card() {
  let left = 20;
  view.innerHTML = `<div class="card"><span class="badge">LAYOUT PREVIEW</span>
    ${["Booking ID", "Vehicle", "Pickup", "Drop", "Distance to pickup", "Trip distance", "Estimated fare", "Payment", "Customer rating"].map(k => row(k, "—")).join("")}
    ${row("Expires in", '<span id="count">20s</span>')}</div>
    <button class="btn btn-primary" id="accept">ACCEPT RIDE</button>
    <button class="btn btn-light" id="reject">REJECT RIDE</button>`;

  document.getElementById("accept").onclick = () => empty("Accept needs the backend");
  document.getElementById("reject").onclick = () => empty("Preview rejected");
  timer = setInterval(() => {
    document.getElementById("count").textContent = --left + "s";
    if (left <= 0) empty("Preview expired");
  }, 1000);
}

onAuthStateChanged(auth, (user) => user ? empty() : location.replace("login.html"));