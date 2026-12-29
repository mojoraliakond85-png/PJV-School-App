import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getFirestore, doc, setDoc, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBLL6ExKIVx_3aEzsyzhag6MQp6BuTuEoM",
  authDomain: "pjv-school-app.firebaseapp.com",
  projectId: "pjv-school-app",
  storageBucket: "pjv-school-app.firebasestorage.app",
  messagingSenderId: "284305872023",
  appId: "1:284305872023:web:768307dc5ddb06e33fc5d2",
  measurementId: "G-YXC3N2YS1B"
};

const app = initializeApp(firebaseConfig);
window.pjvDb = getFirestore(app);

window.pjvSyncDoc = async (docId, payload) => {
  if (!docId || !payload || typeof payload !== "object" || Array.isArray(payload)) {
    return;
  }
  await setDoc(doc(window.pjvDb, "pjv_school_sync", docId), payload, { merge: true });
};

window.pjvReadDoc = async (docId) => {
  if (!docId) return null;
  const snap = await getDoc(doc(window.pjvDb, "pjv_school_sync", docId));
  return snap.exists() ? snap.data() : null;
};

window.pjvListenDoc = (docId, callback) => {
  if (!docId || typeof callback !== "function") return () => {};
  return onSnapshot(doc(window.pjvDb, "pjv_school_sync", docId), (snap) => {
    if (snap.exists()) {
      callback(snap.data());
    }
  });
};
