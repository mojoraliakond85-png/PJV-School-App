import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getFirestore, doc, setDoc } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
const firebaseConfig = {
  apiKey: "AIzaSyBLL6ExKIVx_3aEzsvzhag6WQpGBuTuEoM",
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
  await setDoc(doc(window.pjvDb, "pjv_school_sync", docId), payload, { merge: true });
};
