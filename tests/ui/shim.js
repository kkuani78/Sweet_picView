window.__TAURI__ = {
  core: {
    invoke: async (cmd, args, opts) => {
      if (cmd === 'save_file' || cmd === 'save_to_path') {
        const r = await fetch('/api/' + cmd, { method: 'POST', body: args, headers: opts.headers });
        return r.json();
      }
      const r = await fetch('/api/' + cmd, { method: 'POST', body: JSON.stringify(args || {}) });
      if (cmd === 'read_file') return r.arrayBuffer();
      return r.json();
    },
    convertFileSrc: (p) => 'http://127.0.0.1:8765/img/' + encodeURIComponent(p)
  },
  event: { listen: async () => () => {} },
  webviewWindow: { getCurrentWebviewWindow: () => ({ onDragDropEvent: async (cb) => { window.__dropCb = cb; return () => {}; } }) },
  window: { getCurrentWindow: () => ({ label: window.__label || 'main', close: async () => { window.__closed = true; },
    setTitle: async (t) => { window.__title = t; }, setAlwaysOnTop: async (v) => { window.__onTop = v; },
    isMaximized: async () => !!window.__maxed, startDragging: async () => { window.__winDrag = (window.__winDrag||0) + 1; },
    minimize: async () => {}, toggleMaximize: async () => {}, destroy: async () => { window.__destroyed = true; },
    onCloseRequested: async () => () => {} }) }
};
