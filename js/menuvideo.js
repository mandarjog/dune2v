// Plays the looping title-screen video over its still (index.html, css/menu.css).
// The still stays alone when motion is reduced or playback fails; the video rests while the menu is hidden.
(function (global) {
  const D = (global.Dune2 = global.Dune2 || {});
  const LIVE = 'tm-playing';

  function attach(menu, video, win) {
    const calm = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    const src = video.getAttribute('data-src');
    let failed = !src, loaded = false;

    const shown = () => !menu.classList.contains('hidden');
    const wanted = () => !failed && !calm.matches && shown();

    function fail() {
      failed = true;
      video.classList.remove(LIVE);
      video.pause();
    }

    function sync() {
      if (!wanted()) {
        if (!video.paused) video.pause();
        if (failed || calm.matches) video.classList.remove(LIVE);
        return;
      }
      if (!loaded) {
        loaded = true;
        video.muted = true;
        video.defaultMuted = true;
        video.src = src;
      }
      if (!video.paused) return;
      let p;
      try { p = video.play(); } catch (e) { fail(); return; }
      if (p && p.catch) p.catch((e) => {
        // Hiding the menu before playback starts aborts the request; that is no failure.
        if (e && e.name === 'AbortError') return;
        fail();
      });
    }

    video.addEventListener('playing', () => {
      if (wanted()) video.classList.add(LIVE);
      else video.pause();
    });
    video.addEventListener('error', fail);
    if (calm.addEventListener) calm.addEventListener('change', sync);
    new win.MutationObserver(sync).observe(menu, { attributes: true, attributeFilter: ['class'] });
    sync();
    return { sync, failed: () => failed };
  }

  D.MenuVideo = { attach, current: null };
  const doc = global.document;
  if (doc && doc.getElementById) {
    const menu = doc.getElementById('menu-modal'), video = doc.getElementById('menu-video');
    if (menu && video) D.MenuVideo.current = attach(menu, video, global);
  }
})(typeof window !== 'undefined' ? window : globalThis);
