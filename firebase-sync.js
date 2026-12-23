const WATCHED_KEYS = [
  "pragya_jatiya_vidyalaya_state_v2",
  "pragya_state_saved_ts_v2",
  "pragya_active_role"
];

const MAX_DOC_BYTES = 850000; // Firestore 1,048,576 bytes সীমার নিচে নিরাপদ বাফার
const SYNC_COOLDOWN_MS = 30000; // ডেটা না বদলালে ৩০ সেকেন্ডে পুনরায় পুশ নয়

let syncTimer = null;
let isSyncing = false;
let lastSyncHash = "";
let lastSyncAt = 0;
let initialLoadDone = false;

function simpleHash(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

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

async function writeChunkedArray(prefix, arr, ts, role, stamp) {
  if (!Array.isArray(arr)) return;
  const chunks = chunkArrayByBytes(arr, MAX_DOC_BYTES);
  await window.pjvSyncDoc(`${prefix}_meta`, {
    count: arr.length,
    chunkCount: chunks.length,
    savedTs: ts,
    activeRole: role,
    updatedAt: stamp
  });

  for (let i = 0; i < chunks.length; i++) {
    await window.pjvSyncDoc(`${prefix}_part_${i}`, {
      partIndex: i,
      totalParts: chunks.length,
      items: chunks[i],
      savedTs: ts,
      updatedAt: stamp
    });
  }
}

async function pushStateToFirestore(reason = "change", force = false) {
  if (isSyncing) return;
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
  const payloadSignature = JSON.stringify({
    coreState,
    teachers: Array.isArray(teachers) ? teachers : [],
    students: Array.isArray(students) ? students : []
  });
  const nextHash = simpleHash(payloadSignature);
  const now = Date.now();

  if (!force && nextHash === lastSyncHash && now - lastSyncAt < SYNC_COOLDOWN_MS) {
    return;
  }

  isSyncing = true;
  try {
    await window.pjvSyncDoc("state_v2", {
      state: coreState,
      savedTs: ts,
      activeRole: role,
      reason,
      contentHash: nextHash,
      updatedAt: now
    });

    await writeChunkedArray("state_teachers", teachers, ts, role, now);
    await writeChunkedArray("state_students", students, ts, role, now);

    lastSyncHash = nextHash;
    lastSyncAt = Date.now();
    console.log("[PJV Sync] Split sync সম্পন্ন:", reason, ts);
  } catch (err) {
    console.error("[PJV Sync] Split sync ব্যর্থ:", err);
  } finally {
    isSyncing = false;
  }
}

window.pushStateToFirestore = pushStateToFirestore;

function scheduleSync(reason) {
  if (isSyncing) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    pushStateToFirestore(reason, false);
  }, 1500);
}

const originalSetItem = localStorage.setItem.bind(localStorage);
localStorage.setItem = function (key, value) {
  const prev = localStorage.getItem(key);
  originalSetItem(key, value);
  if (WATCHED_KEYS.includes(key) && prev !== value) {
    scheduleSync("setItem:" + key);
  }
};

window.addEventListener("storage", (e) => {
  if (e.key && WATCHED_KEYS.includes(e.key) && e.oldValue !== e.newValue) {
    scheduleSync("storage:" + e.key);
  }
});

window.addEventListener("load", () => {
  if (initialLoadDone) return;
  initialLoadDone = true;
  setTimeout(() => pushStateToFirestore("initial_load", false), 2000);
});
