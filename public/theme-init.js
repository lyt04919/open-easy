(function () {
  try {
    var mode = localStorage.getItem('open-easy-theme-mode') || 'system';
    var isDark =
      mode === 'dark' ||
      (mode !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
    }
  } catch (_) {}
})();
