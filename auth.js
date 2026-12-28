import { auth } from "./firebase.js";
import { RecaptchaVerifier, signInWithPhoneNumber, onAuthStateChanged }
  from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";

const $ = (id) => document.getElementById(id);
let confirmation, verifier, timer;

const show = (box) => ["phone-box", "otp-box", "home-box"]
  .forEach(id => $(id).hidden = id !== box);
const say = (text) => $("msg").textContent = text;

async function sendOtp() {
  const phone = $("phone").value.trim();
  if (!/^[6-9]\d{9}$/.test(phone)) return say("Enter a valid 10-digit number.");
  $("send").disabled = $("resend").disabled = true;
  say("Sending OTP...");
  try {
    verifier?.clear();
    $("captcha").innerHTML = "<div></div>";
    verifier = new RecaptchaVerifier(auth, $("captcha").firstChild, { size: "invisible" });
    confirmation = await signInWithPhoneNumber(auth, "+91" + phone, verifier);
    show("otp-box");
    say("OTP sent.");
    cooldown();
  } catch (e) {
    say("Could not send OTP: " + e.code);
    $("resend").disabled = false;
  }
  $("send").disabled = false;
}

function cooldown() {
  let left = 30;
  clearInterval(timer);
  $("resend").disabled = true;
  timer = setInterval(() => {
    $("resend").textContent = --left > 0 ? `Resend in ${left}s` : "Resend OTP";
    if (left <= 0) { clearInterval(timer); $("resend").disabled = false; }
  }, 1000);
}

$("send").onclick = sendOtp;
$("resend").onclick = sendOtp;
$("change").onclick = () => { show("phone-box"); say(""); };
$("verify").onclick = async () => {
  $("verify").disabled = true;
  try { await confirmation.confirm($("otp").value.trim()); }
  catch (e) { say("Wrong or expired OTP."); }
  $("verify").disabled = false;
};

onAuthStateChanged(auth, (user) => {
  if (user) location.replace("dashboard.html");
  else show("phone-box");
});