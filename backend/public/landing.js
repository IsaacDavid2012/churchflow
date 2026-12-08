document.addEventListener('DOMContentLoaded', () => {
  const html = document.documentElement;
  const themeBtn = document.getElementById('theme-toggle');

  try {
    const saved = localStorage.getItem('churchflow_landing_theme');
    if (saved === 'dark') {
      html.classList.add('dark');
    }
  } catch (_) {}

  if (themeBtn) {
    const syncLabel = () => {
      themeBtn.textContent = html.classList.contains('dark') ? 'Light' : 'Dark';
    };
    syncLabel();
    themeBtn.addEventListener('click', () => {
      html.classList.toggle('dark');
      try {
        localStorage.setItem('churchflow_landing_theme', html.classList.contains('dark') ? 'dark' : 'light');
      } catch (_) {}
      syncLabel();
    });
  }

  const tabButtons = document.querySelectorAll('[data-tab-target]');
  const tabPanels = document.querySelectorAll('[data-tab-panel]');
  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-tab-target');
      tabButtons.forEach((b) => b.classList.remove('active'));
      tabPanels.forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const panel = document.querySelector(`[data-tab-panel="${target}"]`);
      if (panel) panel.classList.add('active');
    });
  });
});
