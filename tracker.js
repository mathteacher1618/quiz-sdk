(function () {
  const SDK_VERSION = '20261219-1'; // 每次更新 tracker-core.js 後修改此版本號
  const SDK_BASE = 'https://mathteacher1618.github.io/quiz-sdk';

  const queue = [];
  window.__QuizTrackerQueue = queue;
  window.__QuizTrackerBase = SDK_BASE;

  // 在核心檔載入完成前，先以佇列暫存所有呼叫，避免競態錯誤
  window.QuizTracker = {
    init: function () { queue.push({ method: 'init', args: Array.from(arguments) }); },
    start: function () { queue.push({ method: 'start', args: Array.from(arguments), ts: Date.now() }); },
    record: function () { queue.push({ method: 'record', args: Array.from(arguments), ts: Date.now() }); },
    finish: function () { queue.push({ method: 'finish', args: Array.from(arguments), ts: Date.now() }); }
  };

  try {
    const s = document.createElement('script');
    s.src = `${SDK_BASE}/tracker-core.js?v=${encodeURIComponent(SDK_VERSION)}`;
    s.async = true;
    s.onerror = function () {
      console.warn('[QuizTracker] 核心模組載入失敗，測驗將以離線模式繼續運作。');
    };
    document.head.appendChild(s);
  } catch (e) {
    console.warn('[QuizTracker] Loader init error:', e);
  }
})();
