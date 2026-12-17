window.listenBadge((state) => {
  document.getElementById('status').textContent = state === 'working' ? 'Working…' : 'Listening…';
});
