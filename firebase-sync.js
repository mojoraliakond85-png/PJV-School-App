const MATCHED_KEYS = [
  "pragya_jatiya_vidyalaya_state_v2",
  "pragya_state_saved_ts_v2",
  "pragya_active_role"
];

const MAX_DOC_BYTES = 850000;
const SYNC_COOLDOWN_MS = 5000;
const STATE_KEY = "pragya_jatiya_vidyalaya_state_v2";
const TS_KEY = "pragya_state_saved_ts_v2";
const ROLE_KEY = "pragya_active_role";
const TOMB_KEY = "pragya_deleted_payment_ids_v2";
const RENDER_SIG_KEY = "pjv_last_rendered_sig_v2";
const RELOAD_GUARD_KEY = "pjv_hydrated_reload_once_v2";

const originalGetItem = localStorage.getItem.bind(localStorage);
const originalSetItem = localStorage.setItem.bind(localStorage);
let syncTimer = null;
let isSyncing = false;
let isHydrating = false;
let lastSyncHash = "";
let lastSyncAt = 0;
let initialLoadDone = false;
let pendingSyncRetryTimer = null;

function simpleHash(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

// [CHANGE 1] সিগনেচারে receiptNo ও পেমেন্ট সংখ্যা যুক্ত করা হয়েছে
function buildDataSignature(savedTs, stateObj) {
  const pays = Array.isArray(stateObj?.payments) ? stateObj.payments : [];
  const paySig = pays
    .map((p) => `${p?.id || ""}:${p?.receiptNo || ""}:${p?.amountPaid ?? ""}:${p?.updatedAt ?? ""}`)
    .sort()
    .join("|");
  const tombSig = Array.isArray(stateObj?.deletedPaymentIds)
    ? stateObj.deletedPaymentIds.map(String).sort().join(",")
    : "";
  return `${String(savedTs || "")}#${pays.length}#${simpleHash(paySig)}#${simpleHash(tombSig)}`;
}

function readLocalTombstoneIds() {
  try {
    const raw = originalGetItem(TOMB_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function writeLocalTombstoneIds(ids) {
  const unique = Array.from(new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean)));
  try {
    originalSetItem(TOMB_KEY, JSON.stringify(unique));
  } catch (_) {}
  return unique;
}

function chunkArrayByBytes(items, maxBytes) {
  const chunks = [];
  let current = [];
  let currentBytes = 2;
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

function mergeByKey(localArr = [], remoteArr = [], keys = ["id"], excludedIds = null) {
  const map = new Map();
  const getKey = (item) => {
    if (!item || typeof item !== "object") return null;
    for (const k of keys) {
      if (item[k] !== undefined && item[k] !== null && String(item[k]).trim() !== "") {
        return `${k}:${String(item[k])}`;
      }
    }
    return `hash:${simpleHash(JSON.stringify(item))}`;
  };

  for (const item of Array.isArray(remoteArr) ? remoteArr : []) {
    if (excludedIds && item && item.id !== undefined && excludedIds.has(String(item.id))) continue;
    const key = getKey(item);
    if (key) map.set(key, item);
  }
  for (const item of Array.isArray(localArr) ? localArr : []) {
    if (excludedIds && item && item.id !== undefined && excludedIds.has(String(item.id))) continue;
    const key = getKey(item);
    if (!key) continue;
    const prev = map.get(key);
    const prevTs = Number(prev?.updatedAt || prev?.savedTs || 0);
    const nextTs = Number(item?.updatedAt || item?.savedTs || 0);
    if (!prev || nextTs >= prevTs) {
      map.set(key, { ...prev, ...item });
    }
  }
  return Array.from(map.values());
}

function mergeStates(localState = {}, remoteState = {}) {
  const deletedPaymentIds = new Set([
    ...readLocalTombstoneIds(),
    ...(Array.isArray(localState.deletedPaymentIds) ? localState.deletedPaymentIds : []),
    ...(Array.isArray(remoteState.deletedPaymentIds) ? remoteState.deletedPaymentIds : [])
  ].map((id) => String(id)).filter(Boolean));

  const mergedPayments = mergeByKey(
    localState.payments,
    remoteState.payments,
    ["id"],
    deletedPaymentIds
  );

  const deletedList = Array.from(deletedPaymentIds);
  writeLocalTombstoneIds(deletedList);

  return {
    ...remoteState,
    ...localState,
    students: mergeByKey(localState.students, remoteState.students, ["id", "studentId", "roll"]),
    teachers: mergeByKey(localState.teachers, remoteState.teachers, ["id", "teacherId"]),
    payments: mergedPayments,
    deletedPaymentIds: deletedList,
    auditLogs: mergeByKey(localState.auditLogs, remoteState.auditLogs, ["id", "timestamp"])
  };
}

async function safeWriteDoc(docId, payload) {
  if (typeof window.pjvSyncDoc !== "function") return false;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    console.warn("[PJV Sync] Invalid payload skipped:", docId);
    return false;
  }
  await window.pjvSyncDoc(docId, payload);
  return true;
}

async function writeChunkedArray(prefix, arr, ts, role, stamp) {
  if (!Array.isArray(arr)) return;
  const chunks = chunkArrayByBytes(arr, MAX_DOC_BYTES);
  await safeWriteDoc(`${prefix}_meta`, {
    count: arr.length,
    chunkCount: chunks.length,
    savedTs: ts,
    activeRole: role,
    updatedAt: stamp
  });
  for (let i = 0; i < chunks.length; i++) {
    await safeWriteDoc(`${prefix}_part_${i}`, {
      partIndex: i,
      totalParts: chunks.length,
      items: chunks[i],
      savedTs: ts,
      updatedAt: stamp
    });
  }
}

async function readChunkedArray(prefix) {
  if (typeof window.pjvReadDoc !== "function") return null;
  const meta = await window.pjvReadDoc(`${prefix}_meta`);
  if (!meta || !Number.isFinite(meta.chunkCount) || meta.chunkCount <= 0) return null;
  const all = [];
  for (let i = 0; i < meta.chunkCount; i++) {
    const part = await window.pjvReadDoc(`${prefix}_part_${i}`);
    if (part && Array.isArray(part.items)) {
      all.push(...part.items);
    }
  }
  return all;
}

async function pullAndHydrateFromFirestore(source = "hydrate") {
  if (isHydrating || typeof window.pjvReadDoc !== "function") return false;
  isHydrating = true;
  try {
    const rootDoc = await window.pjvReadDoc("state_v2");
    if (!rootDoc || typeof rootDoc !== "object") return false;

    const remoteStudents = await readChunkedArray("state_students");
    const remoteTeachers = await readChunkedArray("state_teachers");

    const remoteState = {
      ...(rootDoc.state && typeof rootDoc.state === "object" ? rootDoc.state : {}),
      ...(Array.isArray(remoteStudents) ? { students: remoteStudents } : {}),
      ...(Array.isArray(remoteTeachers) ? { teachers: remoteTeachers } : {})
    };

    let localState = {};
    try {
      localState = JSON.parse(originalGetItem(STATE_KEY) || "{}") || {};
    } catch {
      localState = {};
    }

    const mergedState = mergeStates(localState, remoteState);
    const mergedRaw = JSON.stringify(mergedState);
    const remoteTs = String(rootDoc.savedTs || rootDoc.updatedAt || Date.now());
    const signature = buildDataSignature(remoteTs, mergedState);

    originalSetItem(STATE_KEY, mergedRaw);
    originalSetItem(TS_KEY, remoteTs);
    if (rootDoc.activeRole) {
      originalSetItem(ROLE_KEY, String(rootDoc.activeRole));
    }

    window.dispatchEvent(
      new CustomEvent("pjv:state-hydrated", {
        detail: { source, savedTs: remoteTs, signature, state: mergedState }
      })
    );

    // [CHANGE 2] অ্যাপে কোনো live hydration hook থাকলে কল করা হবে
    if (typeof window.pjvOnStateHydrated === "function") {
      try {
        window.pjvOnStateHydrated(mergedState, { source, savedTs: remoteTs, signature });
      } catch (_) {}
    }

    console.log("[PJV Sync] Hydrated from Firestore:", source, remoteTs);
    return true;
  } catch (err) {
    window.__lastSyncError = err;
    console.error("[PJV Sync] Hydrate failed:", err);
    return false;
  } finally {
    isHydrating = false;
  }
}

async function pushStateToFirestore(reason = "change", force = false) {
  if (isSyncing || isHydrating) return;
  if (typeof window.pjvSyncDoc !== "function") {
    console.warn("[PJV Sync] pjvSyncDoc ready নয়:", reason);
    if (!pendingSyncRetryTimer) {
      pendingSyncRetryTimer = setTimeout(() => {
        pendingSyncRetryTimer = null;
        pushStateToFirestore(reason, force);
      }, 2000);
    }
    return;
  }

  const rawState = originalGetItem(STATE_KEY);
  if (!rawState) return;

  let stateObj = {};
  try {
    stateObj = JSON.parse(rawState) || {};
  } catch {
    return;
  }
  if (!stateObj || typeof stateObj !== "object") return;

  const tombIds = writeLocalTombstoneIds([
    ...readLocalTombstoneIds(),
    ...(Array.isArray(stateObj.deletedPaymentIds) ? stateObj.deletedPaymentIds : [])
  ]);
  const tombSet = new Set(tombIds);
  stateObj.deletedPaymentIds = tombIds;
  if (Array.isArray(stateObj.payments)) {
    stateObj.payments = stateObj.payments.filter((p) => !(p && p.id !== undefined && tombSet.has(String(p.id))));
  }

  const nowTs = String(Date.now());
  const prevTs = originalGetItem(TS_KEY);
  const ts =
    reason === "change" ||
    reason.startsWith("setItem:") ||
    reason.startsWith("storage:") ||
    force ||
    !prevTs
      ? nowTs
      : prevTs;
  try {
    originalSetItem(TS_KEY, ts);
  } catch (_) {}
  const role = originalGetItem(ROLE_KEY) || "unknown";
  const { teachers, students, ...corestate } = stateObj;

  const payloadSignature = JSON.stringify({
    ts,
    corestate,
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
    const ok = await safeWriteDoc("state_v2", {
      state: corestate,
      savedTs: ts,
      activeRole: role,
      reason,
      contentHash: nextHash,
      updatedAt: now
    });
    if (!ok) return;

    await writeChunkedArray("state_teachers", Array.isArray(teachers) ? teachers : [], ts, role, now);
    await writeChunkedArray("state_students", Array.isArray(students) ? students : [], ts, role, now);

    lastSyncHash = nextHash;
    lastSyncAt = Date.now();
    window.__lastSyncError = null;
    console.log("[PJV Sync] Split sync সম্পন্ন:", reason, ts);
  } catch (err) {
    window.__lastSyncError = err;
    console.error("[PJV Sync] Split sync ব্যর্থ:", err);
  } finally {
    isSyncing = false;
  }
}

window.pushStateToFirestore = pushStateToFirestore;
window.pullAndHydrateFromFirestore = pullAndHydrateFromFirestore;
window.mergeByKey = mergeByKey;
window.mergeStates = mergeStates;

function scheduleSync(reason) {
  if (isSyncing || isHydrating) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    pushStateToFirestore(reason, false);
  }, 1500);
}

localStorage.setItem = function (key, value) {
  const prev = originalGetItem(key);
  originalSetItem(key, value);
  if (!isHydrating && MATCHED_KEYS.includes(key) && prev !== value) {
    scheduleSync("setItem:" + key);
  }
};

window.addEventListener("storage", (e) => {
  if (!isHydrating && e.key && MATCHED_KEYS.includes(e.key) && e.oldValue !== e.newValue) {
    scheduleSync("storage:" + e.key);
  }
});

window.addEventListener("load", async () => {
  if (initialLoadDone) return;
  initialLoadDone = true;

  const hydrated = await pullAndHydrateFromFirestore("initial_load");
  if (!hydrated) {
    setTimeout(() => pushStateToFirestore("initial_load", false), 3000);
  }

  if (typeof window.pjvListenDoc === "function") {
    window.pjvListenDoc("state_v2", () => {
      pullAndHydrateFromFirestore("realtime_listener");
    });
  }
});

// [CHANGE 3] আগের pjv:state-hydrated ব্লকটি মুছে এটি বসান
window.addEventListener("pjv:state-hydrated", function (e) {
  if (window.__pjvBlockReload) return;
  const detail = (e && e.detail) || {};
  const source = detail.source || "";
  const sig = String(detail.signature || "");
  if (!sig) return;

  const prevSig = sessionStorage.getItem(RENDER_SIG_KEY);
  sessionStorage.setItem(RENDER_SIG_KEY, sig);

  if (source === "initial_load") {
    sessionStorage.removeItem(RELOAD_GUARD_KEY);
    return;
  }

  if (source === "realtime_listener" && prevSig && prevSig !== sig) {
    const guardedSig = sessionStorage.getItem(RELOAD_GUARD_KEY);
    if (guardedSig !== sig && window.__pjvReloadedForSig !== sig) {
      sessionStorage.setItem(RELOAD_GUARD_KEY, sig);
      window.__pjvReloadedForSig = sig;
      location.reload();
    }
  }
});
