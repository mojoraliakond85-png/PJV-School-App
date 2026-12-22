const WATCHED_KEYS = [
  "pragya_jatiya_vidyalaya_state_v2",
  "pragya_state_saved_ts_v2",
  "pragya_active_role"
];

const MAX_DOC_BYTES = 850000; // Firestore 1,048,576 bytes সীমার নিচে নিরাপদ বাফার
let syncTimer = null;

function chunkArrayByBytes(items, maxBytes) {
  const chunks = [];
  let current = [];
  let currentBytes = 2; // "[]"

  for (const item of items) {
    const itemBytes = JSON.stringify(item).length + 1;
    if (current.length > 0 && currentBytes + itemBytes > maxBytes) {
      chunks.push(current);
      current = [item];
      currentBytes = 2 + itemBytes;
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

async function writeChunkedArray(prefix, arr, ts, role) {
  if (!Array.isArray(arr)) return;
  const chunks = chunkArrayByBytes(arr, MAX_DOC_BYTES);
  await window.pjvSyncDoc(`${prefix}_meta`, {
    count: arr.length,
    chunkCount: chunks.length,
    savedTs: ts,
    activeRole: role,
    updatedAt: Date.now()
  });

  for (let i = 0; i < chunks.length; i++) {
    await window.pjvSyncDoc(`${prefix}_part_${i}`, {
      partIndex: i,
      totalParts: chunks.length,
      items: chunks[i],
      savedTs: ts,
      updatedAt: Date.now()
    });
  }
}

async function pushStateToFirestore(reason = "change") {
  if (typeof window.pjvSyncDoc !== "function") {
    console.warn("[PJV Sync] pjvSyncDoc ready নয়:", reason);
    return;
  }

  const rawState = localStorage.getItem("pragya_jatiya_vidyalaya_state_v2");
  const ts = localStorage.getItem("pragya_state_saved_ts_v2") || String(Date.now());
  const role = localStorage.getItem("pragya_active_role") || "unknown";

  let stateObj = {};
  if (rawState) {
    try {
      stateObj = JSON.parse(rawState) || {};
    } catch {
      stateObj = {};
    }
  }

  const { teachers, students, ...coreState } = stateObj;

  try {
    // ১. বাকি সব ডেটা state_v2-এ (সাইজ বড় হলে আলাদা ফিল্ড ছাটাই/হ্যান্ডেল করা সহজ)
    await window.pjvSyncDoc("state_v2", {
      state: coreState,
      savedTs: ts,
      activeRole: role,
      reason,
      updatedAt: Date.now()
    });

    // ২. teachers ও students আলাদা ভাগে সিঙ্ক
    await writeChunkedArray("state_teachers", teachers, ts, role);
    await writeChunkedArray("state_students", students, ts, role);

    console.log("[PJV Sync] Split sync সম্পন্ন:", reason, ts);
  } catch (err) {
    console.error("[PJV Sync] Split sync ব্যর্থ:", err);
  }
}

function scheduleSync(reason) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => pushStateToFirestore(reason), 500);
}

const originalSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function (key, value) {
  originalSetItem(key, value);
  if (WATCHED_KEYS.includes(key)) {
    scheduleSync("setItem:" + key);
  }
};

window.addEventListener("storage", (e) => {
  if (e.key && WATCHED_KEYS.includes(e.key)) {
    scheduleSync("storage:" + e.key);
  }
});

window.addEventListener("load", () => {
  setTimeout(() => pushStateToFirestore("initial_load"), 1200);
});
