window.listenBadge((state) => {
  document.getElementById('status').textContent =
    state === 'starting' ? 'Starting…' : state === 'working' ? 'Working…' : 'Listening…';
});
