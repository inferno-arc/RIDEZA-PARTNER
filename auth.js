import { auth } from "./firebase.js";
import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc }
from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const db = getFirestore(auth.app);
const $ = (id) => document.getElementById(id);
const show = (box) => ["login-box", "phone-box", "loading-box"].forEach(id => $(id).hidden = id !== box);
const say = (text) => $("msg").textContent = text;
const cleanPhone = (v) => {
  const d = String(v ?? "").replace(/\D/g, "").slice(-10);
  return /^[6-9]\d{9}$/.test(d) ? d : "";
};

function friendlyError(e) {
  const map = {
    "auth/popup-closed-by-user": "Sign-in cancelled. Tap again to continue.",
    "auth/cancelled-popup-request": "Sign-in cancelled. Tap again to continue.",
    "auth/popup-blocked": "Popup blocked. Trying redirect...",
    "auth/unauthorized-domain": "Add this domain in Firebase Console → Authentication → Authorized domains.",
    "auth/network-request-failed": "No internet connection. Try again."
  };
  return map[e.code] || ("Error: " + (e.code || e.message));
}

$("google").onclick = async () => {
  $("google").disabled = true;
  say("");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
      try { return await signInWithRedirect(auth, provider); }
      catch (err) { say(friendlyError(err)); }
    } else {
      say(friendlyError(e));
    }
    $("google").disabled = false;
  }
};

$("save").onclick = async () => {
  const u = auth.currentUser;
  if (!u) return show("login-box");
  const name = $("name").value.trim();
  const phone = cleanPhone($("phone").value.trim());
  if (name.length < 2) return say("Enter your full name.");
  if (!phone) return say("Enter a valid 10-digit mobile number.");
  $("save").disabled = true;
  $("save").textContent = "Saving...";
  say("");
  try {
    await setDoc(doc(db, "users", u.uid), { name, phone: "+91" + phone }, { merge: true });
    location.replace("dashboard.html");
  } catch (e) {
    say("Could not save: " + (e.code || e.message));
    $("save").disabled = false;
    $("save").textContent = "Save & Continue";
  }
};

$("logout").onclick = () => signOut(auth);

getRedirectResult(auth).catch((e) => say(friendlyError(e)));

onAuthStateChanged(auth, async (u) => {
  if (!u || u.isAnonymous) {
    $("google").disabled = false;
    show("login-box");
    return;
  }
  show("loading-box");
  say("");
  let name = u.displayName || "";
  let phone = cleanPhone(u.phoneNumber);
  try {
    const snap = await getDoc(doc(db, "users", u.uid));
    if (snap.exists()) {
      const d = snap.data();
      name = d.name || name;
      phone = cleanPhone(d.phone) || phone;
    }
  } catch (e) {
    say("Could not load profile: " + (e.code || e.message));
  }
  if (name.length >= 2 && phone) {
    location.replace("dashboard.html");
    return;
  }
  $("name").value = name;
  $("phone").value = phone;
  show("phone-box");
});