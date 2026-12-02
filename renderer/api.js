// 화면 ↔ 백엔드(Tauri) 연결
(function () {
  const T = window.__TAURI__;
  const inv = (cmd, args, opts) => T.core.invoke(cmd, args, opts);
  window.api = {
    getRoots: () => inv('get_roots'),
    listDir: (dir, opts) => inv('list_dir', { dir, imagesOnly: !!(opts && opts.imagesOnly), dirsOnly: !!(opts && opts.dirsOnly) }),
    listRecursive: (dir) => inv('list_recursive', { dir }),
    pickFolder: () => inv('pick_folder'),
    parentDir: (p) => inv('parent_dir', { p }),
    saveFile: (data, name, filterName, ext) => inv('save_file', data, {
      headers: { 'x-name': encodeURIComponent(name), 'x-filter': encodeURIComponent(filterName), 'x-ext': ext }
    }),
    readFile: async (p) => new Uint8Array(await inv('read_file', { path: p })),
    openPath: (p) => inv('open_path', { p }),
    showInFolder: (p) => inv('show_in_folder', { p }),
    openDefaultApps: () => inv('open_default_apps'),
    getLaunchPath: () => inv('get_launch_path'),
    appVersion: () => inv('app_version'),
    checkUpdate: () => inv('check_update'),
    installUpdate: () => inv('install_update'),
    onUpdateProgress: (cb) => T.event.listen('update-progress', (e) => cb(e.payload[0], e.payload[1])),
    exif: (p) => inv('exif_info', { path: p }),
    bitDepth: (p) => inv('image_depth', { path: p }),
    exrLayers: (p) => inv('exr_layers', { path: p }),
    exrLayerImage: (p, layer, channel, exposure) => inv('exr_layer_image', { path: p, layer, channel: channel || null, exposure }),
    exrForget: () => inv('exr_forget'),
    seqFrame: (p, layer, channel, exposure, maxW) => inv('seq_frame', { path: p, layer: layer ?? null, channel: channel || null, exposure: exposure || 0, maxW: maxW || 0 }),
    pickFolderFor: (start) => inv('pick_folder_for', { start: start || null }),
    resizeImages: (paths, opts) => inv('resize_images', { paths, opts }),
    watermarkImages: (paths, opts) => inv('watermark_images', { paths, opts }),
    onWatermarkProgress: (cb) => T.event.listen('watermark-progress', (e) => cb(e.payload[0], e.payload[1])),
    pickOpenFile: (filter, exts) => inv('pick_open_file', { filter, exts }),
    renameFiles: (pairs) => inv('rename_files', { pairs }),
    transferFiles: (paths, dest, mode, conflict) => inv('transfer_files', { paths, dest, mode, conflict }),
    onTransferProgress: (cb) => T.event.listen('transfer-progress', (e) => cb(e.payload[0], e.payload[1])),
    startDrag: (paths) => inv('start_drag_files', { paths }),
    // 창 옮기기 (뷰어에서 이미지를 끌 때)
    isMaximized: () => T.window.getCurrentWindow().isMaximized(),
    startWindowMove: () => T.window.getCurrentWindow().startDragging(),
    openBoard: (paths, file) => inv('open_board', { paths: paths || [], file: file || null }),
    onResizeProgress: (cb) => T.event.listen('resize-progress', (e) => cb(e.payload[0], e.payload[1])),
    imgUrl: (p) => T.core.convertFileSrc(p, 'localimg'),
    thumbUrl: (p) => T.core.convertFileSrc(p, 'thumb'),
    onOpenFile: (cb) => T.event.listen('open-file', (e) => cb(e.payload)),
    onDrop: (onDrop, onHover) => {
      T.event.listen('tauri://drag-drop', (e) => { onHover(false); onDrop((e.payload && e.payload.paths) || []); });
      T.event.listen('tauri://drag-enter', () => onHover(true));
      T.event.listen('tauri://drag-leave', () => onHover(false));
    },
    isWindows: /Windows/i.test(navigator.userAgent)
  };
})();
