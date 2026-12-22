const WATCHED_KEYS = [
  "pragya_jatiya_vidyalaya_state_v2",
  "pragya_state_saved_ts_v2",
  "pragya_active_role"
];

let syncTimer = null;

async function pushStateToFirestore(reason = "change") {
  if (typeof window.pjvSyncDoc !== "function") {
    console.warn("[PJV Sync] pjvSyncDoc ready নয়:", reason);
    return;
  }

  const rawState = localStorage.getItem("pragya_jatiya_vidyalaya_state_v2");
  const ts = localStorage.getItem("pragya_state_saved_ts_v2") || String(Date.now());
  const role = localStorage.getItem("pragya_active_role") || "unknown";

  let parsedState = null;
  if (rawState) {
    try {
      parsedState = JSON.parse(rawState);
    } catch {
      parsedState = rawState;
    }
  }

  try {
    await window.pjvSyncDoc("state_v2", {
      state: parsedState,
      savedTs: ts,
      activeRole: role,
      reason,
      updatedAt: Date.now()
    });
    console.log("[PJV Sync] Firestore-এ সিঙ্ক হয়েছে:", reason, ts);
  } catch (err) {
    console.error("[PJV Sync] সিঙ্ক ব্যর্থ:", err);
  }
}

function scheduleSync(reason) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => pushStateToFirestore(reason), 400);
}

// একই ট্যাবে localStorage.setItem ধরার হুক
const originalSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function (key, value) {
  originalSetItem(key, value);
  if (WATCHED_KEYS.includes(key)) {
    scheduleSync("setItem:" + key);
  }
};

// অন্য ট্যাব/উইন্ডো থেকে পরিবর্তন ধরার লিসেনার
window.addEventListener("storage", (e) => {
  if (e.key && WATCHED_KEYS.includes(e.key)) {
    scheduleSync("storage:" + e.key);
  }
});

// পেজ লোড হলে একবার প্রাথমিক সিঙ্ক
window.addEventListener("load", () => {
  setTimeout(() => pushStateToFirestore("initial_load"), 1000);
});
