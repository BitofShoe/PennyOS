// A window closed to the tray does not know it is hidden, so its page would keep
// drawing at full speed for nobody. The app announces it, and from then on frames come
// from a slow timer: enough to keep her voice and the small window in step.
(() => {
  const SLOW_MS = 100;
  const nextFrame = window.requestAnimationFrame.bind(window);
  const cancelFrame = window.cancelAnimationFrame.bind(window);
  const timers = new Map();
  let hidden = false;
  let last = 0;
  window.requestAnimationFrame = (callback) => {
    if (!hidden) return nextFrame(callback);
    const id = --last; // real frames count up from 1, so these never clash
    timers.set(id, window.setTimeout(() => {
      timers.delete(id);
      callback(performance.now());
    }, SLOW_MS));
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (!timers.has(id)) { cancelFrame(id); return; }
    window.clearTimeout(timers.get(id));
    timers.delete(id);
  };
  window.addEventListener('penny:window', (event) => { hidden = event.detail?.visible === false; });
})();
