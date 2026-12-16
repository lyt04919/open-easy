import { ref, onUnmounted } from 'vue';

export function useTheme(toastFn) {
  const isDark = ref(false);
  const themeMode = ref('system'); // 'light' | 'dark' | 'system'
  let mediaQuery = null;
  let mediaListener = null;

  function computeIsDark(mode) {
    if (mode === 'dark') return true;
    if (mode === 'light') return false;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function applyTheme(dark) {
    isDark.value = dark;
    if (dark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    if (window.electronAPI?.setTheme) {
      window.electronAPI.setTheme(dark ? 'dark' : 'light');
    }
  }

  function handleThemeModeChange(mode) {
    themeMode.value = mode;
    localStorage.setItem('open-easy-theme-mode', mode);
    applyTheme(computeIsDark(mode));
  }

  function initTheme() {
    const savedMode = localStorage.getItem('open-easy-theme-mode');
    if (savedMode) {
      themeMode.value = savedMode;
    }
    applyTheme(computeIsDark(themeMode.value));

    if (window.matchMedia) {
      mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      mediaListener = (e) => {
        if (themeMode.value === 'system') {
          applyTheme(e.matches);
        }
      };
      mediaQuery.addEventListener('change', mediaListener);
    }
  }

  function toggleTheme() {
    const nextDark = !isDark.value;
    themeMode.value = nextDark ? 'dark' : 'light';
    localStorage.setItem('open-easy-theme-mode', themeMode.value);
    if (window.electronAPI?.updateSettings) {
      window.electronAPI.updateSettings({ themeMode: themeMode.value }).catch(() => {});
    }
    applyTheme(nextDark);
    if (typeof toastFn === 'function') {
      toastFn(nextDark ? '🌙' : '☀️', `已切换至${nextDark ? '深色空间' : '暖色明亮'}主题`);
    }
  }

  onUnmounted(() => {
    if (mediaQuery && mediaListener) {
      mediaQuery.removeEventListener('change', mediaListener);
    }
  });

  return {
    isDark,
    themeMode,
    computeIsDark,
    applyTheme,
    handleThemeModeChange,
    initTheme,
    toggleTheme
  };
}
