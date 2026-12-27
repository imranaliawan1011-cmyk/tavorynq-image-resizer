/**
 * Tavorynq Image Resizer — script.js
 * Vanilla JavaScript, HTML Canvas API, zero external dependencies.
 * Images are processed locally inside the user's browser.
 */
(function () {
  'use strict';

  // ==========================================================================
  // 1. Element references
  // ==========================================================================
  function $(id) { return document.getElementById(id); }

  var fileInput       = $('fileInput');
  var dropZone        = $('dropZone');
  var statusMessage   = $('statusMessage');
  var workspace       = $('workspace');
  var processingEl    = $('processing');

  var originalPreview = $('originalPreview');
  var originalDims    = $('originalDims');
  var originalSize    = $('originalSize');
  var originalFormat  = $('originalFormat');

  var widthInput      = $('widthInput');
  var heightInput     = $('heightInput');
  var aspectLock      = $('aspectLock');
  var presetsWrap     = $('presets');
  var formatSelect    = $('formatSelect');
  var webpOption      = $('webpOption');
  var qualityField    = $('qualityField');
  var qualityRange    = $('qualityRange');
  var qualityValue    = $('qualityValue');

  var resetBtn        = $('resetBtn');
  var clearBtn        = $('clearBtn');
  var downloadBtn     = $('downloadBtn');

  var resizedPreview  = $('resizedPreview');
  var resizedDims     = $('resizedDims');
  var resizedSize     = $('resizedSize');
  var resizedFormat   = $('resizedFormat');

  // Footer year
  var yearEl = $('year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  // ==========================================================================
  // 2. Constants
  // ==========================================================================
  var ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  var MAX_DIMENSION  = 16384;            // safe per-side limit
  var MAX_PIXELS     = 100000000;        // ~100 megapixels safe area
  var MIN_DIMENSION  = 1;
  var MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB soft limit
  var DEBOUNCE_MS    = 180;              // wait before re-rendering

  // ==========================================================================
  // 3. State
  // ==========================================================================
  var state = {
    file: null,
    image: null,
    originalURL: null,
    originalWidth: 0,
    originalHeight: 0,
    ratio: 1,
    resizedBlob: null,
    resizedURL: null,
    lastResizeWidth: 0,
    lastResizeHeight: 0,
    resizeTimer: null,
    generation: 0,
    dragCounter: 0,
    lastDialogTime: 0
  };

  // ==========================================================================
  // 4. Utilities
  // ==========================================================================
  function formatBytes(bytes) {
    if (!isFinite(bytes) || bytes <= 0) return '0 B';
    var k = 1024;
    var sizes = ['B', 'KB', 'MB', 'GB'];
    var i = Math.floor(Math.log(bytes) / Math.log(k));
    if (i >= sizes.length) i = sizes.length - 1;
    var val = bytes / Math.pow(k, i);
    return (i === 0 ? val : val.toFixed(val >= 10 ? 0 : 1)) + ' ' + sizes[i];
  }

  function formatLabel(mime) {
    if (mime === 'image/jpeg' || mime === 'image/jpg') return 'JPG / JPEG';
    if (mime === 'image/png')  return 'PNG';
    if (mime === 'image/webp') return 'WebP';
    return mime || 'Unknown';
  }

  function extensionFor(mime) {
    if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
    if (mime === 'image/png')  return 'png';
    if (mime === 'image/webp') return 'webp';
    return 'img';
  }

  function showStatus(message, type) {
    statusMessage.textContent = message;
    statusMessage.classList.remove('status--error', 'status--success');
    if (type === 'error')   statusMessage.classList.add('status--error');
    if (type === 'success') statusMessage.classList.add('status--success');
    statusMessage.hidden = false;
  }

  function hideStatus() {
    statusMessage.hidden = true;
    statusMessage.textContent = '';
    statusMessage.classList.remove('status--error', 'status--success');
  }

  function setProcessing(isProcessing) {
    processingEl.hidden = !isProcessing;
  }

  function revokeURL(url) {
    if (url) {
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    }
  }

  // ==========================================================================
  // 5. Feature detection
  // ==========================================================================
  function supportsWebPEncode() {
    try {
      var c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      return c.toDataURL('image/webp').indexOf('data:image/webp') === 0;
    } catch (e) {
      return false;
    }
  }

  // ==========================================================================
  // 6. File validation
  // ==========================================================================
  function validateFile(file) {
    if (!file) {
      return 'No file selected.';
    }
    if (ACCEPTED_TYPES.indexOf(file.type) === -1) {
      return 'Unsupported file format. Please choose a JPG, PNG, or WebP image.';
    }
    if (file.size === 0) {
      return 'The selected file is empty.';
    }
    if (file.size > MAX_FILE_BYTES) {
      return 'This file is larger than 50 MB. Please choose a smaller image.';
    }
    return null;
  }

  // ==========================================================================
  // 7. Image load
  // ==========================================================================
  function handleFile(file) {
    var error = validateFile(file);
    if (error) {
      showStatus(error, 'error');
      return;
    }

    hideStatus();

    // Cancel pending work
    if (state.resizeTimer) {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = null;
    }
    state.generation++;

    clearPreviousImage();

    state.file = file;
    state.originalURL = URL.createObjectURL(file);

    var img = new Image();
    img.onload = function () {
      state.image = img;
      state.originalWidth  = img.naturalWidth;
      state.originalHeight = img.naturalHeight;
      state.ratio = img.naturalWidth / img.naturalHeight;

      // Guard for extremely large originals
      var totalPixels = img.naturalWidth * img.naturalHeight;
      if (totalPixels > MAX_PIXELS) {
        showStatus(
          'This image is very large (' + img.naturalWidth + ' \u00D7 ' + img.naturalHeight +
          '). Resizing may be slow or fail. Try a smaller image if issues occur.',
          'error'
        );
      }

      originalPreview.src = state.originalURL;
      originalDims.textContent   = img.naturalWidth + ' \u00D7 ' + img.naturalHeight + ' px';
      originalSize.textContent   = formatBytes(file.size);
      originalFormat.textContent = formatLabel(file.type);

      // Default resize dimensions = original
      widthInput.value  = img.naturalWidth;
      heightInput.value = img.naturalHeight;

      // Default output format
      if (ACCEPTED_TYPES.indexOf(file.type) !== -1) {
        if (file.type === 'image/webp' && !supportsWebPEncode()) {
          formatSelect.value = 'image/jpeg';
          showStatus('This browser cannot export WebP. Output format set to JPG.', 'info');
        } else {
          formatSelect.value = file.type;
        }
      } else {
        formatSelect.value = 'image/jpeg';
      }

      updateQualityVisibility();
      clearPresetActive();

      workspace.hidden = false;
      downloadBtn.disabled = true;

      scheduleResize();
    };
    img.onerror = function () {
      showStatus('Could not load this image. The file may be corrupted or not a valid image.', 'error');
      revokeURL(state.originalURL);
      state.originalURL = null;
      state.file = null;
    };
    img.src = state.originalURL;
  }

  function clearPreviousImage() {
    revokeURL(state.originalURL);
    revokeURL(state.resizedURL);
    state.originalURL = null;
    state.resizedURL  = null;
    state.file = null;
    state.image = null;
    state.resizedBlob = null;
    state.originalWidth = 0;
    state.originalHeight = 0;
    state.ratio = 1;
    state.lastResizeWidth = 0;
    state.lastResizeHeight = 0;

    originalPreview.src = '';
    resizedPreview.src  = '';
    originalDims.textContent  = '\u2014';
    originalSize.textContent  = '\u2014';
    originalFormat.textContent = '\u2014';
    resizedDims.textContent   = '\u2014';
    resizedSize.textContent   = '\u2014';
    resizedFormat.textContent = '\u2014';
    widthInput.value  = '';
    heightInput.value = '';
    downloadBtn.disabled = true;

    // Reset controls to defaults
    aspectLock.checked = true;
    qualityRange.value = '90';
    qualityValue.textContent = '90%';
    formatSelect.value = 'image/jpeg';
    updateQualityVisibility();
    clearPresetActive();
  }

  // ==========================================================================
  // 8. Resize controls
  // ==========================================================================
  function onWidthInput() {
    var w = parseInt(widthInput.value, 10);
    if (!isFinite(w) || w < MIN_DIMENSION) return;
    if (aspectLock.checked && state.ratio > 0) {
      var h = Math.round(w / state.ratio);
      if (h >= MIN_DIMENSION) heightInput.value = h;
    }
    clearPresetActive();
    scheduleResize();
  }

  function onHeightInput() {
    var h = parseInt(heightInput.value, 10);
    if (!isFinite(h) || h < MIN_DIMENSION) return;
    if (aspectLock.checked && state.ratio > 0) {
      var w = Math.round(h * state.ratio);
      if (w >= MIN_DIMENSION) widthInput.value = w;
    }
    clearPresetActive();
    scheduleResize();
  }

  function onAspectLockChange() {
    if (aspectLock.checked && state.ratio > 0) {
      var w = parseInt(widthInput.value, 10);
      if (isFinite(w) && w >= MIN_DIMENSION) {
        var h = Math.round(w / state.ratio);
        if (h >= MIN_DIMENSION) heightInput.value = h;
      }
    }
    scheduleResize();
  }

  function onPresetClick(e) {
    var btn = null;
    if (e.target && e.target.closest) {
      btn = e.target.closest('.preset');
    } else {
      // Fallback for very old browsers
      var node = e.target;
      while (node && node !== presetsWrap) {
        if (node.classList && node.classList.contains('preset')) {
          btn = node;
          break;
        }
        node = node.parentNode;
      }
    }
    if (!btn) return;

    var w = parseInt(btn.getAttribute('data-width'), 10);
    var h = parseInt(btn.getAttribute('data-height'), 10);
    if (!isFinite(w) || !isFinite(h)) return;

    widthInput.value  = w;
    heightInput.value = h;

    clearPresetActive();
    btn.classList.add('is-active');

    scheduleResize();
  }

  function clearPresetActive() {
    if (!presetsWrap) return;
    var active = presetsWrap.querySelectorAll('.preset.is-active');
    for (var i = 0; i < active.length; i++) {
      active[i].classList.remove('is-active');
    }
  }

  function updateQualityVisibility() {
    var fmt = formatSelect.value;
    var usesQuality = (fmt === 'image/jpeg' || fmt === 'image/webp');
    qualityField.hidden = !usesQuality;
  }

  function onFormatChange() {
    updateQualityVisibility();
    scheduleResize();
  }

  function onQualityInput() {
    qualityValue.textContent = qualityRange.value + '%';
    scheduleResize();
  }

  // ==========================================================================
  // 9. Resize scheduling
  // ==========================================================================
  function scheduleResize() {
    if (!state.image) return;
    downloadBtn.disabled = true;  // disable until fresh blob is ready
    if (state.resizeTimer) {
      clearTimeout(state.resizeTimer);
    }
    state.resizeTimer = setTimeout(function () {
      state.resizeTimer = null;
      performResize();
    }, DEBOUNCE_MS);
  }

  // ==========================================================================
  // 10. Core resize (Canvas API)
  // ==========================================================================
  function performResize() {
    if (!state.image) return;

    var w = parseInt(widthInput.value, 10);
    var h = parseInt(heightInput.value, 10);

    if (!isFinite(w) || !isFinite(h) || w < MIN_DIMENSION || h < MIN_DIMENSION) {
      resizedDims.textContent   = '\u2014';
      resizedSize.textContent   = '\u2014';
      resizedFormat.textContent = '\u2014';
      if (state.resizedURL) {
        revokeURL(state.resizedURL);
        state.resizedURL = null;
      }
      state.resizedBlob = null;
      resizedPreview.src = '';
      downloadBtn.disabled = true;
      return;
    }

    // Sanity checks
    if (w > MAX_DIMENSION || h > MAX_DIMENSION) {
      showStatus('Dimensions too large. Maximum supported per side is ' + MAX_DIMENSION + ' px.', 'error');
      downloadBtn.disabled = true;
      return;
    }
    if (w * h > MAX_PIXELS) {
      showStatus('Total pixels too large. Please use smaller dimensions.', 'error');
      downloadBtn.disabled = true;
      return;
    }

    var format = formatSelect.value;
    if (format === 'image/webp' && !supportsWebPEncode()) {
      format = 'image/jpeg';
      formatSelect.value = 'image/jpeg';
      updateQualityVisibility();
      showStatus('WebP encoding is not supported in this browser. Falling back to JPG.', 'info');
    }

    var quality = parseInt(qualityRange.value, 10) / 100;
    if (!isFinite(quality) || quality <= 0 || quality > 1) quality = 0.9;

    setProcessing(true);

    var gen = state.generation;

    // Small delay so the spinner can paint before heavy canvas work
    setTimeout(function () {
      if (gen !== state.generation) return;   // stale request
      if (!state.image) { setProcessing(false); return; }

      try {
        var canvas = document.createElement('canvas');
        canvas.width  = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        if (!ctx) {
          setProcessing(false);
          showStatus('Your browser does not support the HTML Canvas API needed for resizing.', 'error');
          downloadBtn.disabled = true;
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // White background for JPEG (transparency becomes black otherwise)
        if (format === 'image/jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
        }

        ctx.drawImage(state.image, 0, 0, w, h);

        canvas.toBlob(function (blob) {
          if (gen !== state.generation) { setProcessing(false); return; }
          setProcessing(false);

          if (!blob) {
            showStatus('Could not generate the resized image. Try different dimensions or format.', 'error');
            downloadBtn.disabled = true;
            return;
          }

          if (state.resizedURL) {
            revokeURL(state.resizedURL);
            state.resizedURL = null;
          }

          state.resizedBlob = blob;
          state.resizedURL = URL.createObjectURL(blob);
          state.lastResizeWidth  = w;
          state.lastResizeHeight = h;

          resizedPreview.src = state.resizedURL;
          resizedDims.textContent   = w + ' \u00D7 ' + h + ' px';
          resizedSize.textContent   = formatBytes(blob.size);
          resizedFormat.textContent = formatLabel(format);

          downloadBtn.disabled = false;
          hideStatus();
        }, format, quality);
      } catch (err) {
        setProcessing(false);
        showStatus(
          'Resizing failed: ' + (err && err.message ? err.message : 'unknown error') + '.',
          'error'
        );
        downloadBtn.disabled = true;
      }
    }, 50);
  }

  // ==========================================================================
  // 11. Download
  // ==========================================================================
  function onDownload() {
    if (!state.resizedBlob || !state.file) return;

    var w = state.lastResizeWidth  || widthInput.value;
    var h = state.lastResizeHeight || heightInput.value;
    var mime = formatSelect.value;
    var ext  = extensionFor(mime);

    // Build a meaningful filename
    var baseName = state.file.name.replace(/\.[^.]+$/, '');
    baseName = baseName.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
    if (!baseName) baseName = 'image';
    var filename = baseName + '_' + w + 'x' + h + '.' + ext;

    // Create temporary download URL
    var url = URL.createObjectURL(state.resizedBlob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();

    // Clean up temporary URL and anchor
    setTimeout(function () {
      try { document.body.removeChild(a); } catch (e) { /* ignore */ }
      revokeURL(url);
    }, 1500);

    showStatus('Download started: ' + filename, 'success');
  }

  // ==========================================================================
  // 12. Reset / Clear
  // ==========================================================================
  function onReset() {
    if (!state.image) return;

    widthInput.value  = state.originalWidth;
    heightInput.value = state.originalHeight;

    if (state.file && ACCEPTED_TYPES.indexOf(state.file.type) !== -1) {
      if (state.file.type === 'image/webp' && !supportsWebPEncode()) {
        formatSelect.value = 'image/jpeg';
      } else {
        formatSelect.value = state.file.type;
      }
    } else {
      formatSelect.value = 'image/jpeg';
    }
    updateQualityVisibility();

    qualityRange.value = '90';
    qualityValue.textContent = '90%';
    aspectLock.checked = true;

    clearPresetActive();
    hideStatus();
    scheduleResize();
  }

  function onClearAll() {
    if (state.resizeTimer) {
      clearTimeout(state.resizeTimer);
      state.resizeTimer = null;
    }
    state.generation++;
    clearPreviousImage();
    workspace.hidden = true;
    hideStatus();
    fileInput.value = '';
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); }
    catch (e) { window.scrollTo(0, 0); }
  }

  // ==========================================================================
  // 13. Drag & drop
  // ==========================================================================
  function onDragEnter(e) {
    e.preventDefault();
    e.stopPropagation();
    state.dragCounter++;
    dropZone.classList.add('is-dragging');
  }

  function onDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.add('is-dragging');
  }

  function onDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    state.dragCounter--;
    if (state.dragCounter <= 0) {
      state.dragCounter = 0;
      dropZone.classList.remove('is-dragging');
    }
  }

  function onDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    state.dragCounter = 0;
    dropZone.classList.remove('is-dragging');

    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length > 0) {
      handleFile(files[0]);
    }
  }

  // ==========================================================================
  // 14. Open file dialog (debounced)
  // ==========================================================================
  function openFileDialog() {
    var now = Date.now();
    if (now - state.lastDialogTime < 200) return;
    state.lastDialogTime = now;
    fileInput.click();
  }

  function onDropZoneClick(e) {
    // Ignore clicks that originated from the hidden file input itself.
    // Without this guard, calling fileInput.click() would bubble back here
    // and cause an infinite loop.
    if (e.target === fileInput) return;
    e.preventDefault();
    e.stopPropagation();
    openFileDialog();
  }

  function onDropZoneKeydown(e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      openFileDialog();
    }
  }

  function onFileInputChange() {
    var files = fileInput.files;
    if (files && files.length > 0) {
      handleFile(files[0]);
    }
    // Reset so the same file can be selected again
    fileInput.value = '';
  }

  // ==========================================================================
  // 15. Setup
  // ==========================================================================
  function init() {
    // WebP encoding availability
    if (!supportsWebPEncode() && webpOption) {
      webpOption.disabled = true;
      webpOption.textContent = 'WebP (not supported in this browser)';
    }

    // Upload events
    dropZone.addEventListener('dragenter', onDragEnter);
    dropZone.addEventListener('dragover',  onDragOver);
    dropZone.addEventListener('dragleave', onDragLeave);
    dropZone.addEventListener('drop',      onDrop);
    dropZone.addEventListener('click',     onDropZoneClick);
    dropZone.addEventListener('keydown',   onDropZoneKeydown);
    fileInput.addEventListener('change',   onFileInputChange);

    // Resize controls
    widthInput.addEventListener('input', onWidthInput);
    heightInput.addEventListener('input', onHeightInput);
    aspectLock.addEventListener('change', onAspectLockChange);

    if (presetsWrap) {
      presetsWrap.addEventListener('click', onPresetClick);
    }

    formatSelect.addEventListener('change', onFormatChange);
    qualityRange.addEventListener('input', onQualityInput);

    // Actions
    resetBtn.addEventListener('click', onReset);
    clearBtn.addEventListener('click', onClearAll);
    downloadBtn.addEventListener('click', onDownload);

    // Prevent the browser from navigating away if files are dropped outside the zone
    window.addEventListener('dragover', function (e) {
      if (e.target !== dropZone && !dropZone.contains(e.target)) {
        e.preventDefault();
      }
    });
    window.addEventListener('drop', function (e) {
      if (e.target !== dropZone && !dropZone.contains(e.target)) {
        e.preventDefault();
      }
    });

    // Initial UI state
    qualityValue.textContent = qualityRange.value + '%';
    updateQualityVisibility();

    // Cleanup when leaving the page
    window.addEventListener('beforeunload', function () {
      revokeURL(state.originalURL);
      revokeURL(state.resizedURL);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
