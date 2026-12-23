(() => {
  const orig = window.pushStateToFirestore;
  if (typeof orig !== 'function' || window.__pjvGuarded) return;
  window.__pjvGuarded = true;
  let busy = false, lastSig = '', lastAt = 0;
  window.pushStateToFirestore = async (...args) => {
    if (busy) return;
    const sig = JSON.stringify({
      t: Array.isArray(window.teachers) ? window.teachers.length : 0,
      s: Array.isArray(window.students) ? window.students.length : 0,
      l: window.locks || null
    });
    const now = Date.now();
    if (sig === lastSig && now - lastAt < 30000) return;
    busy = true; lastSig = sig; lastAt = now;
    try { return await orig(...args); } finally { busy = false; }
  };
})();