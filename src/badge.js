window.listenBadge((state) => {
  const labels = {
    starting: 'Starting…',
    listening: 'Listening…',
    locked: 'Hands-free…',
    working: 'Transcribing…',
    inserted: 'Inserted ✓',
  };
  document.body.dataset.state = state;
  document.getElementById('status').textContent = labels[state] || 'Listening…';
});
