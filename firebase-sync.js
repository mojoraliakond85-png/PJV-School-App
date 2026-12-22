import { doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.5.1/firebase-firestore.js";

function waitForDb() {
  return new Promise((resolve) => {
    if (window.pjvDb) return resolve(window.pjvDb);
    const t = setInterval(() => {
      if (window.pjvDb) {
        clearInterval(t);
        resolve(window.pjvDb);
      }
    }, 200);
  });
}

async function syncKeyToFirestore(key, rawValue) {
  if (!key || rawValue == null) return;
  if (key.includes("sw_version") || key.startsWith("firebase:")) return;

  const db = await waitForDb();
  let parsed = rawValue;
  try {
    parsed = JSON.parse(rawValue);
  } catch (_) {}

  await setDoc(
    doc(db, "pjv_school_sync", encodeURIComponent(key)),
    {
      key,
      data: parsed,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

const originalSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function (key, value) {
  originalSetItem(key, value);
  syncKeyToFirestore(key, value).catch((err) => {
    console.error("Firestore sync failed for", key, err);
  });
};