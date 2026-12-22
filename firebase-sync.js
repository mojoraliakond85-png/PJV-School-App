function waitForSyncHelper() {
  return new Promise((resolve) => {
    if (typeof window.pjvSyncDoc === "function") return resolve(window.pjvSyncDoc);
    const t = setInterval(() => {
      if (typeof window.pjvSyncDoc === "function") {
        clearInterval(t);
        resolve(window.pjvSyncDoc);
      }
    }, 200);
  });
}

const WATCHED_KEYS = new Set([
  "pragya_jatiya_vidyalaya_state_v2",
  "pragya_state_saved_ts_v2",
  "pragya_active_role",
]);

async function syncKeyToFirestore(key, rawValue) {
  if (!WATCHED_KEYS.has(key) || rawValue == null) return;

  const syncDoc = await waitForSyncHelper();
  let parsed = rawValue;
  try {
    parsed = JSON.parse(rawValue);
  } catch (_) {}

  await syncDoc(encodeURIComponent(key), {
    key,
    data: parsed,
    updatedAt: new Date().toISOString(),
  });
}

const originalSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function (key, value) {
  originalSetItem(key, value);
  syncKeyToFirestore(key, value).catch((err) => {
    console.error("Firestore sync failed for", key, err);
  });
};
