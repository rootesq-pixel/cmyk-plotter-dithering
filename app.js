/* ==========================================================================
   CMYK Pen Plotter Dithering Studio - Pro Engine + Anti-Moiré + Smooth UI
   ========================================================================== */

(function () {
    'use strict';

    // Core State
    const state = {
        image: null,
        imageCanvas: document.createElement('canvas'),
        imageCtx: null,
        paperWidthMm: 210,
        paperHeightMm: 297,
        settings: {
            brightness: 0,
            contrast: 0,
            gamma: 1.0,
            invert: false,
            motifType: 'circles', // 'circles', 'stripes', 'stars', 'custom'
            gridSizeMm: 4.0,
            maxScalePct: 100,
            strokeWidthMm: 0.50,
            paperPreset: 'A4',
            orientation: 'portrait',
            activeViewMode: 'composite', // 'composite', 'cyan', 'magenta', 'yellow', 'key'
            
            // Advanced CMYK Pipeline & Profile Settings
            profile: 'balanced', // 'soft', 'balanced', 'crisp'
            sobelStrength: 50, // 0 to 100%
            ucrFactor: 80, // 0 to 100% (Under Color Removal)
            
            // Anti-Moiré Engine Settings
            antiMoireEnabled: true,
            antiMoireMode: 'rosette', // 'rosette', 'stochastic', 'standard'
            antiMoireBlur: 1.5
        },
        channels: {
            C: true,
            M: true,
            Y: true,
            K: true
        },
        customMotifStrokes: [],
        customSvgPath: 'M -0.4 -0.4 L 0.4 0.4 M 0.4 -0.4 L -0.4 0.4',
        customMotifPoints: [],

        // Straighten / rotate (degrees) and custom separation layers
        rotationDeg: 0,
        separation: {
            custom: false,
            layers: [] // [{ color: '#rrggbb', name: 'Rojo', visible: true }]
        }
    };

    state.imageCtx = state.imageCanvas.getContext('2d', { willReadFrequently: true });

    // Paper Presets (width, height in mm)
    const PAPER_PRESETS = {
        'A4': { w: 210, h: 297 },
        'A3': { w: 297, h: 420 },
        'Letter': { w: 216, h: 279 },
        'Square': { w: 200, h: 200 }
    };

    // CMYK Screen Angles & Colors for Anti-Moiré Halftoning (Order: Light to Dark for Plotting)
    const LAYER_CONFIGS = {
        Y: { name: 'Yellow', color: '#ffea00', angle: 0, filenameKey: 'Capa1_Amarillo', layerNum: 1, rosetteOffsetX: 0.00, rosetteOffsetY: 0.50 },
        M: { name: 'Magenta', color: '#ff007f', angle: 75, filenameKey: 'Capa2_Magenta', layerNum: 2, rosetteOffsetX: 0.25, rosetteOffsetY: 0.75 },
        C: { name: 'Cyan', color: '#00e5ff', angle: 15, filenameKey: 'Capa3_Cyan', layerNum: 3, rosetteOffsetX: 0.50, rosetteOffsetY: 0.25 },
        K: { name: 'KeyBlack', color: '#111111', angle: 45, filenameKey: 'Capa4_Negro', layerNum: 4, rosetteOffsetX: 0.33, rosetteOffsetY: 0.33 }
    };

    // Performance Throttling / Debouncing State
    let renderScheduled = false;
    let debounceTimer = null;
    let lastRenderDuration = 0;
    let pointerActive = false;   // true while a finger/mouse is pressed (e.g. dragging a slider)
    let renderPending = false;   // a render was requested while the pointer was down

    function scheduleSmoothRender(delay = 60) {
        if (debounceTimer) clearTimeout(debounceTimer);
        // Never re-render while the user is dragging/pressing: keep the UI responsive.
        if (pointerActive) {
            renderPending = true;
            return;
        }
        // If the previous render was heavy, wait a bit longer so queued taps are handled first.
        const wait = Math.max(delay, Math.min(180, Math.round(lastRenderDuration / 2)));
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            if (pointerActive) {
                renderPending = true;
                return;
            }
            if (!renderScheduled) {
                renderScheduled = true;
                requestAnimationFrame(() => {
                    // Yield once more so the browser can paint UI feedback before the heavy work.
                    setTimeout(() => {
                        const t0 = performance.now();
                        try {
                            renderPreview();
                        } finally {
                            lastRenderDuration = performance.now() - t0;
                            renderScheduled = false;
                        }
                    }, 0);
                });
            }
        }, wait);
    }

    function setupPointerTracking() {
        const down = () => { pointerActive = true; };
        const up = () => {
            if (!pointerActive) return;
            pointerActive = false;
            if (renderPending) {
                renderPending = false;
                scheduleSmoothRender(80);
            }
        };
        window.addEventListener('pointerdown', down, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        window.addEventListener('touchstart', down, { capture: true, passive: true });
        window.addEventListener('touchend', up, { capture: true, passive: true });
        window.addEventListener('touchcancel', up, { capture: true, passive: true });
        window.addEventListener('blur', up);
    }

    // DOM References
    const dom = {};

    function initDOMReferences() {
        dom.imageUpload = document.getElementById('image-upload');
        dom.imageUploadDrop = document.getElementById('image-upload-drop');
        dom.btnExportZip = document.getElementById('btn-export-zip');
        dom.btnPlaystoreGuide = document.getElementById('btn-playstore-guide');
        dom.modalPlaystore = document.getElementById('modal-playstore');
        dom.btnClosePlaystore = document.getElementById('btn-close-playstore');
        dom.btnUnderstoodPlaystore = document.getElementById('btn-understood-playstore');

        dom.sidebar = document.getElementById('sidebar');
        dom.mobileDrawerToggle = document.getElementById('mobile-drawer-toggle');

        dom.selectProfile = document.getElementById('select-profile');
        dom.inputSobel = document.getElementById('input-sobel');
        dom.valSobel = document.getElementById('val-sobel');
        dom.inputUcr = document.getElementById('input-ucr');
        dom.valUcr = document.getElementById('val-ucr');

        dom.inputAntiMoireEnable = document.getElementById('input-antimoire-enable');
        dom.selectAntiMoireMode = document.getElementById('select-antimoire-mode');
        dom.inputAntiMoireBlur = document.getElementById('input-antimoire-blur');
        dom.valAntiMoireBlur = document.getElementById('val-antimoire-blur');

        dom.inputBrightness = document.getElementById('input-brightness');
        dom.valBrightness = document.getElementById('val-brightness');
        dom.inputContrast = document.getElementById('input-contrast');
        dom.valContrast = document.getElementById('val-contrast');
        dom.inputGamma = document.getElementById('input-gamma');
        dom.valGamma = document.getElementById('val-gamma');
        dom.inputInvert = document.getElementById('input-invert');

        dom.selectMotif = document.getElementById('select-motif');
        dom.inputGridSize = document.getElementById('input-grid-size');
        dom.valGridSize = document.getElementById('val-grid-size');
        dom.inputMaxScale = document.getElementById('input-max-scale');
        dom.valMaxScale = document.getElementById('val-max-scale');

        dom.toggleCyan = document.getElementById('toggle-cyan');
        dom.toggleMagenta = document.getElementById('toggle-magenta');
        dom.toggleYellow = document.getElementById('toggle-yellow');
        dom.toggleKey = document.getElementById('toggle-key');

        dom.inputStrokeWidth = document.getElementById('input-stroke-width');
        dom.selectPaperSize = document.getElementById('select-paper-size');
        dom.customDimsGroup = document.getElementById('custom-dims-group');
        dom.inputPaperWidth = document.getElementById('input-paper-width');
        dom.inputPaperHeight = document.getElementById('input-paper-height');
        dom.selectOrientation = document.getElementById('select-orientation');

        dom.filenameCyan = document.getElementById('filename-cyan');
        dom.filenameMagenta = document.getElementById('filename-magenta');
        dom.filenameYellow = document.getElementById('filename-yellow');
        dom.filenameKey = document.getElementById('filename-key');
        
        dom.btnExportCyan = document.getElementById('btn-export-cyan');
        dom.btnExportMagenta = document.getElementById('btn-export-magenta');
        dom.btnExportYellow = document.getElementById('btn-export-yellow');
        dom.btnExportKey = document.getElementById('btn-export-key');
        dom.btnExportComposite = document.getElementById('btn-export-composite');
        dom.btnExportPng = document.getElementById('btn-export-png');

        dom.mainCanvas = document.getElementById('main-preview-canvas');
        dom.mainCtx = dom.mainCanvas.getContext('2d');
        dom.emptyState = document.getElementById('empty-state');
        dom.statPaths = document.getElementById('stat-paths');
        dom.statDims = document.getElementById('stat-dims');

        dom.motifEditorCanvas = document.getElementById('motif-editor-canvas');
        dom.motifEditorCtx = dom.motifEditorCanvas.getContext('2d');
        dom.btnClearMotif = document.getElementById('btn-clear-motif');
        dom.btnPresetHeart = document.getElementById('btn-preset-heart');
        dom.btnPresetHexagon = document.getElementById('btn-preset-hexagon');
        dom.btnPresetSpiral = document.getElementById('btn-preset-spiral');
        dom.inputSvgPath = document.getElementById('input-svg-path');
        dom.btnApplySvgPath = document.getElementById('btn-apply-svg-path');
    }

    // Initialize Application
    function init() {
        initDOMReferences();
        setupPointerTracking();
        bindEvents();
        initMotifEditor();
        updatePaperDimensions();
        updateExportFilenames();
        
        setupReprocessControls();
        
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW Error:', err));
        }
    }

    // Bind Event Listeners with Debounced Smooth Rendering
    function bindEvents() {
        setupMobileSheet();

        const navExport = document.getElementById('mobile-nav-export');
        if (navExport) {
            navExport.addEventListener('click', exportAllLayersZip);
        }

        dom.imageUpload.addEventListener('change', handleImageUpload);
        if (dom.imageUploadDrop) dom.imageUploadDrop.addEventListener('change', handleImageUpload);

        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => switchTab(btn.dataset.tab));
        });

        // Profile, Sobel & UCR Pipeline Controls
        if (dom.selectProfile) {
            dom.selectProfile.addEventListener('change', (e) => {
                const profile = e.target.value;
                state.settings.profile = profile;
                if (profile === 'soft') {
                    state.settings.gridSizeMm = 5.0;
                    state.settings.antiMoireBlur = 2.0;
                    state.settings.sobelStrength = 20;
                    state.settings.ucrFactor = 60;
                } else if (profile === 'balanced') {
                    state.settings.gridSizeMm = 4.0;
                    state.settings.antiMoireBlur = 1.5;
                    state.settings.sobelStrength = 50;
                    state.settings.ucrFactor = 80;
                } else if (profile === 'crisp') {
                    state.settings.gridSizeMm = 3.0;
                    state.settings.antiMoireBlur = 0.5;
                    state.settings.sobelStrength = 90;
                    state.settings.ucrFactor = 100;
                }
                if (dom.inputGridSize) dom.inputGridSize.value = state.settings.gridSizeMm;
                if (dom.valGridSize) dom.valGridSize.textContent = `${state.settings.gridSizeMm.toFixed(1)} mm`;
                if (dom.inputAntiMoireBlur) dom.inputAntiMoireBlur.value = state.settings.antiMoireBlur;
                if (dom.valAntiMoireBlur) dom.valAntiMoireBlur.textContent = `${state.settings.antiMoireBlur.toFixed(1)} px`;
                if (dom.inputSobel) dom.inputSobel.value = state.settings.sobelStrength;
                if (dom.valSobel) dom.valSobel.textContent = `${state.settings.sobelStrength}%`;
                if (dom.inputUcr) dom.inputUcr.value = state.settings.ucrFactor;
                if (dom.valUcr) dom.valUcr.textContent = `${state.settings.ucrFactor}%`;
                scheduleSmoothRender(20);
            });
        }

        if (dom.inputSobel) {
            dom.inputSobel.addEventListener('input', (e) => {
                state.settings.sobelStrength = parseInt(e.target.value);
                if (dom.valSobel) dom.valSobel.textContent = `${state.settings.sobelStrength}%`;
                scheduleSmoothRender(80);
            });
        }

        if (dom.inputUcr) {
            dom.inputUcr.addEventListener('input', (e) => {
                state.settings.ucrFactor = parseInt(e.target.value);
                if (dom.valUcr) dom.valUcr.textContent = `${state.settings.ucrFactor}%`;
                scheduleSmoothRender(80);
            });
        }

        // Anti-Moiré Controls
        dom.inputAntiMoireEnable.addEventListener('change', (e) => {
            state.settings.antiMoireEnabled = e.target.checked;
            scheduleSmoothRender(20);
        });

        dom.selectAntiMoireMode.addEventListener('change', (e) => {
            state.settings.antiMoireMode = e.target.value;
            scheduleSmoothRender(20);
        });

        dom.inputAntiMoireBlur.addEventListener('input', (e) => {
            state.settings.antiMoireBlur = parseFloat(e.target.value);
            dom.valAntiMoireBlur.textContent = `${state.settings.antiMoireBlur.toFixed(1)} px`;
            scheduleSmoothRender(80);
        });

        // Image Adjustments (Debounced to prevent freezing on slider drag)
        dom.inputBrightness.addEventListener('input', (e) => {
            state.settings.brightness = parseInt(e.target.value);
            dom.valBrightness.textContent = state.settings.brightness;
            scheduleSmoothRender(80);
        });

        dom.inputContrast.addEventListener('input', (e) => {
            state.settings.contrast = parseInt(e.target.value);
            dom.valContrast.textContent = state.settings.contrast;
            scheduleSmoothRender(80);
        });

        dom.inputGamma.addEventListener('input', (e) => {
            state.settings.gamma = parseFloat(e.target.value);
            dom.valGamma.textContent = state.settings.gamma.toFixed(1);
            scheduleSmoothRender(80);
        });

        dom.inputInvert.addEventListener('change', (e) => {
            state.settings.invert = e.target.checked;
            scheduleSmoothRender(20);
        });

        // Dithering Settings
        dom.selectMotif.addEventListener('change', (e) => {
            state.settings.motifType = e.target.value;
            scheduleSmoothRender(20);
        });

        dom.inputGridSize.addEventListener('input', (e) => {
            state.settings.gridSizeMm = parseFloat(e.target.value);
            dom.valGridSize.textContent = `${state.settings.gridSizeMm.toFixed(1)} mm`;
            scheduleSmoothRender(80);
        });

        dom.inputMaxScale.addEventListener('input', (e) => {
            state.settings.maxScalePct = parseInt(e.target.value);
            dom.valMaxScale.textContent = `${state.settings.maxScalePct}%`;
            scheduleSmoothRender(80);
        });

        // Channel Toggles
        dom.toggleCyan.addEventListener('change', (e) => { state.channels.C = e.target.checked; scheduleSmoothRender(20); });
        dom.toggleMagenta.addEventListener('change', (e) => { state.channels.M = e.target.checked; scheduleSmoothRender(20); });
        dom.toggleYellow.addEventListener('change', (e) => { state.channels.Y = e.target.checked; scheduleSmoothRender(20); });
        dom.toggleKey.addEventListener('change', (e) => { state.channels.K = e.target.checked; scheduleSmoothRender(20); });

        // Plotter Settings
        dom.inputStrokeWidth.addEventListener('input', (e) => {
            state.settings.strokeWidthMm = parseFloat(e.target.value) || 0.5;
            updateExportFilenames();
            scheduleSmoothRender(60);
        });

        dom.selectPaperSize.addEventListener('change', (e) => {
            state.settings.paperPreset = e.target.value;
            if (e.target.value === 'Custom') {
                dom.customDimsGroup.classList.remove('hidden');
            } else {
                dom.customDimsGroup.classList.add('hidden');
            }
            updatePaperDimensions();
            scheduleSmoothRender(20);
        });

        dom.inputPaperWidth.addEventListener('input', () => { updatePaperDimensions(); scheduleSmoothRender(60); });
        dom.inputPaperHeight.addEventListener('input', () => { updatePaperDimensions(); scheduleSmoothRender(60); });
        dom.selectOrientation.addEventListener('change', (e) => {
            state.settings.orientation = e.target.value;
            updatePaperDimensions();
            scheduleSmoothRender(20);
        });

        document.querySelectorAll('.mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                state.settings.activeViewMode = btn.dataset.mode;
                scheduleSmoothRender(20);
            });
        });

        dom.btnExportCyan.addEventListener('click', () => downloadSingleLayer('C'));
        dom.btnExportMagenta.addEventListener('click', () => downloadSingleLayer('M'));
        dom.btnExportYellow.addEventListener('click', () => downloadSingleLayer('Y'));
        dom.btnExportKey.addEventListener('click', () => downloadSingleLayer('K'));
        dom.btnExportComposite.addEventListener('click', downloadCompositeSVG);
        dom.btnExportPng.addEventListener('click', downloadPNG);
        dom.btnExportZip.addEventListener('click', exportAllLayersZip);

        if (dom.btnPlaystoreGuide) dom.btnPlaystoreGuide.addEventListener('click', () => dom.modalPlaystore.classList.remove('hidden'));
        if (dom.btnClosePlaystore) dom.btnClosePlaystore.addEventListener('click', () => dom.modalPlaystore.classList.add('hidden'));
        if (dom.btnUnderstoodPlaystore) dom.btnUnderstoodPlaystore.addEventListener('click', () => dom.modalPlaystore.classList.add('hidden'));

        const btnFullscreen = document.getElementById('btn-toggle-fullscreen-canvas');
        const navFullscreen = document.getElementById('mobile-nav-fullscreen');
        
        if (btnFullscreen) btnFullscreen.addEventListener('click', toggleFullscreenCanvas);
        if (navFullscreen) navFullscreen.addEventListener('click', toggleFullscreenCanvas);
    }

    function toggleFullscreenCanvas() {
        document.body.classList.toggle('fullscreen-canvas');
        setMobileSheet(false);
        scheduleSmoothRender(20);
    }

    // ------------------------------------------------------------------
    // Mobile bottom sheet: single source of truth for open/closed state.
    // ------------------------------------------------------------------
    let mobileSheetOpen = false;
    let mobileSheetTab = 'tab-cmyk';
    let sheetSuppressClickUntil = 0;

    function isMobileLayout() {
        return window.matchMedia('(max-width: 850px)').matches;
    }

    function setMobileSheet(open) {
        mobileSheetOpen = !!open;
        if (!dom.sidebar) return;
        dom.sidebar.classList.toggle('mobile-open', mobileSheetOpen);
        dom.sidebar.style.transform = '';
        dom.sidebar.classList.remove('sheet-dragging');
        if (!mobileSheetOpen) dom.sidebar.scrollTop = 0;
        document.body.classList.toggle('sheet-open', mobileSheetOpen && isMobileLayout());
        if (dom.mobileDrawerToggle) {
            dom.mobileDrawerToggle.setAttribute('aria-expanded', mobileSheetOpen ? 'true' : 'false');
        }
        if (mobileSheetOpen && document.body.classList.contains('fullscreen-canvas')) {
            // The sheet is hidden (display:none) in fullscreen mode: leave it so the sheet can show.
            document.body.classList.remove('fullscreen-canvas');
            scheduleSmoothRender(20);
        }
    }

    function setupMobileSheet() {
        const sidebar = dom.sidebar;
        const handle = dom.mobileDrawerToggle;
        if (!sidebar) return;

        const navByTab = {
            'tab-cmyk': document.getElementById('mobile-nav-cmyk'),
            'tab-motif': document.getElementById('mobile-nav-motif'),
            'tab-plotter': document.getElementById('mobile-nav-plotter')
        };

        function syncNavActive() {
            if (mobileSheetOpen) updateMobileNavActive(navByTab[mobileSheetTab]);
        }

        // Handle: tap toggles
        if (handle) {
            handle.addEventListener('click', () => {
                if (performance.now() < sheetSuppressClickUntil) return;
                setMobileSheet(!mobileSheetOpen);
            });
            handle.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setMobileSheet(!mobileSheetOpen);
                }
            });
        }

        // Bottom nav tab buttons: open that tab; tapping the active one again closes.
        Object.keys(navByTab).forEach(tabId => {
            const btn = navByTab[tabId];
            if (!btn) return;
            btn.addEventListener('click', () => {
                const wasFullscreen = document.body.classList.contains('fullscreen-canvas');
                if (mobileSheetOpen && !wasFullscreen && mobileSheetTab === tabId) {
                    setMobileSheet(false);
                    return;
                }
                mobileSheetTab = tabId;
                switchTab(tabId);
                setMobileSheet(true);
                updateMobileNavActive(btn);
            });
        });

        // Keep track of the tab chosen from the tabs inside the sheet
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                mobileSheetTab = btn.dataset.tab;
                syncNavActive();
            });
        });

        // Backdrop tap closes
        const backdrop = document.getElementById('mobile-sheet-backdrop');
        if (backdrop) {
            backdrop.addEventListener('click', () => setMobileSheet(false));
        }

        // Drag the handle up/down (touch or mouse)
        if (handle) {
            let drag = null;
            handle.addEventListener('pointerdown', (e) => {
                if (!isMobileLayout()) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                drag = { id: e.pointerId, startY: e.clientY, lastY: e.clientY, moved: false, startOpen: mobileSheetOpen, h: sidebar.offsetHeight };
                try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
            });
            handle.addEventListener('pointermove', (e) => {
                if (!drag || e.pointerId !== drag.id) return;
                const dy = e.clientY - drag.startY;
                drag.lastY = e.clientY;
                if (Math.abs(dy) > 6) drag.moved = true;
                if (!drag.moved) return;
                sidebar.classList.add('sheet-dragging');
                const maxShift = Math.max(0, drag.h - handle.offsetHeight);
                let shift = drag.startOpen ? Math.max(0, dy) : Math.min(0, dy);
                shift = Math.max(-maxShift, Math.min(maxShift, shift));
                const base = drag.startOpen ? 0 : maxShift;
                sidebar.style.transform = `translateY(${base + shift}px)`;
            });
            const finish = (e, cancelled) => {
                if (!drag || (e && e.pointerId !== drag.id)) return;
                const d = drag;
                drag = null;
                sidebar.classList.remove('sheet-dragging');
                sidebar.style.transform = '';
                if (!d.moved) return; // plain tap -> click handler toggles
                sheetSuppressClickUntil = performance.now() + 400;
                if (cancelled) { setMobileSheet(d.startOpen); return; }
                const dy = d.lastY - d.startY;
                if (d.startOpen) setMobileSheet(dy < 40);
                else setMobileSheet(dy < -40);
            };
            handle.addEventListener('pointerup', (e) => finish(e, false));
            handle.addEventListener('pointercancel', (e) => finish(e, true));
            handle.addEventListener('lostpointercapture', (e) => { if (drag) finish(e, true); });
        }

        // Escape closes the sheet on mobile
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && mobileSheetOpen && isMobileLayout()) setMobileSheet(false);
        });

        // Leaving mobile layout: drop the mobile-only backdrop state
        window.addEventListener('resize', () => {
            if (!isMobileLayout()) document.body.classList.remove('sheet-open');
            else document.body.classList.toggle('sheet-open', mobileSheetOpen);
        });
    }

    function switchTab(tabId) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        
        const activeTabBtn = document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
        if (activeTabBtn) activeTabBtn.classList.add('active');
        const activeTabContent = document.getElementById(tabId);
        if (activeTabContent) activeTabContent.classList.add('active');
    }

    function updateMobileNavActive(activeEl) {
        document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
        if (activeEl) activeEl.classList.add('active');
    }

    function updatePaperDimensions() {
        let w = 210, h = 297;
        if (state.settings.paperPreset in PAPER_PRESETS) {
            w = PAPER_PRESETS[state.settings.paperPreset].w;
            h = PAPER_PRESETS[state.settings.paperPreset].h;
        } else {
            w = parseFloat(dom.inputPaperWidth.value) || 210;
            h = parseFloat(dom.inputPaperHeight.value) || 297;
        }

        if (state.settings.orientation === 'landscape') {
            state.paperWidthMm = Math.max(w, h);
            state.paperHeightMm = Math.min(w, h);
        } else {
            state.paperWidthMm = Math.min(w, h);
            state.paperHeightMm = Math.max(w, h);
        }

        dom.statDims.textContent = `${state.paperWidthMm} x ${state.paperHeightMm} mm`;
    }

    function updateExportFilenames() {
        const strokeStr = state.settings.strokeWidthMm.toFixed(2);
        if (dom.filenameYellow) dom.filenameYellow.textContent = `CMYK_${LAYER_CONFIGS.Y.filenameKey}_Grosor_${strokeStr}mm.svg`;
        if (dom.filenameMagenta) dom.filenameMagenta.textContent = `CMYK_${LAYER_CONFIGS.M.filenameKey}_Grosor_${strokeStr}mm.svg`;
        if (dom.filenameCyan) dom.filenameCyan.textContent = `CMYK_${LAYER_CONFIGS.C.filenameKey}_Grosor_${strokeStr}mm.svg`;
        if (dom.filenameKey) dom.filenameKey.textContent = `CMYK_${LAYER_CONFIGS.K.filenameKey}_Grosor_${strokeStr}mm.svg`;
        if (state.separation.custom) {
            document.querySelectorAll('.custom-layer-export').forEach((b, i) => {
                const span = b.querySelector('span');
                if (span) span.textContent = getLayerFilename('L' + i, strokeStr);
            });
        }
    }

    function handleImageUpload(e) {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (evt) => {
            const img = new Image();
            img.onload = () => {
                state.image = img;
                dom.emptyState.classList.add('hidden');
                processImageBuffer();
                scheduleSmoothRender(20);
            };
            img.src = evt.target.result;
        };
        reader.readAsDataURL(file);
    }

    function getSourceAspect() {
        if (state.imageCanvas && state.imageCanvas.width > 0 && state.imageCanvas.height > 0) {
            return state.imageCanvas.height / state.imageCanvas.width;
        }
        return state.image.height / state.image.width;
    }

    function processImageBuffer() {
        if (!state.image) return;

        // Optimized sampling resolution to ensure smooth 60fps UI feedback
        const maxDim = 600;
        let w = state.image.width;
        let h = state.image.height;
        if (w > maxDim || h > maxDim) {
            if (w > h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
            } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
            }
        }

        const deg = ((state.rotationDeg % 360) + 360) % 360;
        if (deg === 0) {
            // Unchanged original path
            state.imageCanvas.width = w;
            state.imageCanvas.height = h;
            state.imageCtx.drawImage(state.image, 0, 0, w, h);
            return;
        }

        // Straighten: rotate the photo, expand canvas so nothing is cropped, fill empty corners white
        const rad = deg * Math.PI / 180;
        const cosA = Math.abs(Math.cos(rad));
        const sinA = Math.abs(Math.sin(rad));
        const outW = Math.max(1, Math.round(w * cosA + h * sinA));
        const outH = Math.max(1, Math.round(w * sinA + h * cosA));
        state.imageCanvas.width = outW;
        state.imageCanvas.height = outH;
        const ctx = state.imageCtx;
        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
        ctx.translate(outW / 2, outH / 2);
        ctx.rotate(rad);
        ctx.drawImage(state.image, -w / 2, -h / 2, w, h);
        ctx.restore();
    }

    // Custom Motif Editor Implementation
    let isDrawingMotif = false;
    let currentMotifStroke = [];

    function initMotifEditor() {
        const ctx = dom.motifEditorCtx;
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        drawDefaultMotifPreset('star');

        dom.motifEditorCanvas.addEventListener('mousedown', startMotifDraw);
        dom.motifEditorCanvas.addEventListener('mousemove', drawMotif);
        dom.motifEditorCanvas.addEventListener('mouseup', stopMotifDraw);
        dom.motifEditorCanvas.addEventListener('mouseleave', stopMotifDraw);

        dom.motifEditorCanvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            const touch = e.touches[0];
            const rect = dom.motifEditorCanvas.getBoundingClientRect();
            startMotifDraw({ clientX: touch.clientX, clientY: touch.clientY, rect });
        });
        dom.motifEditorCanvas.addEventListener('touchmove', (e) => {
            e.preventDefault();
            const touch = e.touches[0];
            const rect = dom.motifEditorCanvas.getBoundingClientRect();
            drawMotif({ clientX: touch.clientX, clientY: touch.clientY, rect });
        });
        dom.motifEditorCanvas.addEventListener('touchend', stopMotifDraw);

        dom.btnClearMotif.addEventListener('click', () => {
            state.customMotifStrokes = [];
            state.customMotifPoints = [];
            state.customSvgPath = '';
            dom.inputSvgPath.value = '';
            clearMotifCanvas();
            scheduleSmoothRender(20);
        });

        dom.btnPresetHeart.addEventListener('click', () => drawDefaultMotifPreset('heart'));
        dom.btnPresetHexagon.addEventListener('click', () => drawDefaultMotifPreset('hexagon'));
        dom.btnPresetSpiral.addEventListener('click', () => drawDefaultMotifPreset('spiral'));

        dom.btnApplySvgPath.addEventListener('click', () => {
            const d = dom.inputSvgPath.value.trim();
            if (d) {
                state.customSvgPath = d;
                state.customMotifPoints = parseSvgPathToPoints(d);
                drawSvgPathOnMotifCanvas(d);
                scheduleSmoothRender(20);
            }
        });
    }

    function clearMotifCanvas() {
        const ctx = dom.motifEditorCtx;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, dom.motifEditorCanvas.width, dom.motifEditorCanvas.height);
        
        ctx.strokeStyle = '#1f2636';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 20; i < 240; i += 20) {
            ctx.moveTo(i, 0); ctx.lineTo(i, 240);
            ctx.moveTo(0, i); ctx.lineTo(240, i);
        }
        ctx.stroke();
    }

    function startMotifDraw(e) {
        isDrawingMotif = true;
        currentMotifStroke = [];
        const pt = getMotifCanvasPos(e);
        currentMotifStroke.push(pt);
    }

    function drawMotif(e) {
        if (!isDrawingMotif) return;
        const pt = getMotifCanvasPos(e);
        currentMotifStroke.push(pt);

        const ctx = dom.motifEditorCtx;
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const prev = currentMotifStroke[currentMotifStroke.length - 2];
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
    }

    function stopMotifDraw() {
        if (isDrawingMotif && currentMotifStroke.length > 1) {
            state.customMotifStrokes.push([...currentMotifStroke]);
            generateSvgPathFromStrokes();
            scheduleSmoothRender(20);
        }
        isDrawingMotif = false;
    }

    function getMotifCanvasPos(e) {
        const rect = e.rect || dom.motifEditorCanvas.getBoundingClientRect();
        return {
            x: ((e.clientX - rect.left) / rect.width) * 240,
            y: ((e.clientY - rect.top) / rect.height) * 240
        };
    }

    function generateSvgPathFromStrokes() {
        let d = '';
        state.customMotifPoints = [];
        state.customMotifStrokes.forEach(stroke => {
            if (stroke.length === 0) return;
            const normStroke = [];
            const x0 = (stroke[0].x - 120) / 100;
            const y0 = (stroke[0].y - 120) / 100;
            d += `M ${x0.toFixed(2)} ${y0.toFixed(2)} `;
            normStroke.push({ x: x0, y: y0 });

            for (let i = 1; i < stroke.length; i++) {
                const x = (stroke[i].x - 120) / 100;
                const y = (stroke[i].y - 120) / 100;
                d += `L ${x.toFixed(2)} ${y.toFixed(2)} `;
                normStroke.push({ x: x, y: y });
            }
            state.customMotifPoints.push(normStroke);
        });
        state.customSvgPath = d;
        dom.inputSvgPath.value = d;
    }

    function parseSvgPathToPoints(d) {
        return [
            [{x: 0, y: -0.5}, {x: 0.15, y: -0.15}, {x: 0.5, y: -0.15}, {x: 0.2, y: 0.1}, {x: 0.35, y: 0.5}, {x: 0, y: 0.25}, {x: -0.35, y: 0.5}, {x: -0.2, y: 0.1}, {x: -0.5, y: -0.15}, {x: -0.15, y: -0.15}, {x: 0, y: -0.5}]
        ];
    }

    function drawDefaultMotifPreset(preset) {
        clearMotifCanvas();
        state.customMotifStrokes = [];
        let d = '';

        if (preset === 'heart') {
            d = 'M 0 -0.4 C -0.5 -1.0 -1.0 -0.2 0 0.6 C 1.0 -0.2 0.5 -1.0 0 -0.4 Z';
            state.customMotifPoints = [
                [{x:0, y:-0.4}, {x:-0.3, y:-0.7}, {x:-0.5, y:-0.2}, {x:0, y:0.5}, {x:0.5, y:-0.2}, {x:0.3, y:-0.7}, {x:0, y:-0.4}]
            ];
        } else if (preset === 'hexagon') {
            d = 'M 0 -0.5 L 0.43 -0.25 L 0.43 0.25 L 0 0.5 L -0.43 0.25 L -0.43 -0.25 Z';
            state.customMotifPoints = [
                [{x:0, y:-0.5}, {x:0.43, y:-0.25}, {x:0.43, y:0.25}, {x:0, y:0.5}, {x:-0.43, y:0.25}, {x:-0.43, y:-0.25}, {x:0, y:-0.5}]
            ];
        } else if (preset === 'spiral') {
            d = 'M 0 0 Q 0.3 0.1 0.3 0.3 Q 0.3 0.6 -0.3 0.6 Q -0.7 0.6 -0.7 -0.2 Q -0.7 -0.7 0.1 -0.7';
            state.customMotifPoints = [
                [{x:0, y:0}, {x:0.2, y:0.1}, {x:0.3, y:0.3}, {x:0, y:0.5}, {x:-0.4, y:0.3}, {x:-0.4, y:-0.3}, {x:0.2, y:-0.5}]
            ];
        } else if (preset === 'star') {
            d = 'M 0 -0.5 L 0.15 -0.15 L 0.5 -0.15 L 0.2 0.1 L 0.35 0.5 L 0 0.25 L -0.35 0.5 L -0.2 0.1 L -0.5 -0.15 L -0.15 -0.15 Z';
            state.customMotifPoints = [
                [{x: 0, y: -0.5}, {x: 0.15, y: -0.15}, {x: 0.5, y: -0.15}, {x: 0.2, y: 0.1}, {x: 0.35, y: 0.5}, {x: 0, y: 0.25}, {x: -0.35, y: 0.5}, {x: -0.2, y: 0.1}, {x: -0.5, y: -0.15}, {x: -0.15, y: -0.15}, {x: 0, y: -0.5}]
            ];
        }

        state.customSvgPath = d;
        dom.inputSvgPath.value = d;
        drawSvgPathOnMotifCanvas(d);
        scheduleSmoothRender(20);
    }

    function drawSvgPathOnMotifCanvas(pathString) {
        clearMotifCanvas();
        const ctx = dom.motifEditorCtx;
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        try {
            ctx.save();
            ctx.translate(120, 120);
            ctx.scale(100, 100);
            const p2 = new Path2D(pathString);
            ctx.stroke(p2);
            ctx.restore();
        } catch (err) {
            console.warn('SVG Path parse error:', err);
        }
    }

    // ------------------------------------------------------------------
    // Layers: default CMYK (unchanged) or custom N-layer separation
    // ------------------------------------------------------------------
    const INK_PALETTE = [
        { name: 'Amarillo', color: '#ffea00' },
        { name: 'Magenta', color: '#ff007f' },
        { name: 'Cian', color: '#00e5ff' },
        { name: 'Negro', color: '#111111' },
        { name: 'Rojo', color: '#e30613' },
        { name: 'Verde', color: '#009640' },
        { name: 'Azul', color: '#0050b5' },
        { name: 'Naranja', color: '#ff7a00' },
        { name: 'Violeta', color: '#7b2d8e' },
        { name: 'Marrón', color: '#7a4a21' },
        { name: 'Rosa', color: '#ff8fc6' },
        { name: 'Gris', color: '#8a8f98' }
    ];
    const DEFAULT_CUSTOM_COLORS = ['#ffea00', '#ff007f', '#00e5ff', '#111111', '#e30613', '#009640', '#0050b5', '#ff7a00'];
    const CUSTOM_ROSETTE = [
        { x: 0.00, y: 0.50 }, { x: 0.25, y: 0.75 }, { x: 0.50, y: 0.25 }, { x: 0.33, y: 0.33 },
        { x: 0.75, y: 0.00 }, { x: 0.00, y: 0.00 }, { x: 0.75, y: 0.75 }, { x: 0.50, y: 0.60 }
    ];
    const pendingLayerColors = DEFAULT_CUSTOM_COLORS.slice();
    let pendingLayerCount = 4;

    function hexToRgb(hex) {
        let h = String(hex || '#000000').replace('#', '');
        if (h.length === 3) h = h.split('').map(c => c + c).join('');
        const n = parseInt(h, 16) || 0;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function inkColorName(hex) {
        const found = INK_PALETTE.find(p => p.color.toLowerCase() === String(hex).toLowerCase());
        if (found) return found.name;
        return String(hex).replace('#', '').toUpperCase();
    }

    function luminanceOf(hex) {
        const [r, g, b] = hexToRgb(hex);
        return 0.299 * r + 0.587 * g + 0.114 * b;
    }

    // Print order: lightest ink first, darkest last (same idea as Y, M, C, K)
    function orderLayersForPrinting(layers) {
        return layers.map((l, i) => ({ l, i })).sort((a, b) => (luminanceOf(b.l.color) - luminanceOf(a.l.color)) || (a.i - b.i)).map(o => o.l);
    }

    function getActiveLayerDefs() {
        if (!state.separation.custom) {
            return ['Y', 'M', 'C', 'K'].map(k => Object.assign({ key: k }, LAYER_CONFIGS[k]));
        }
        return state.separation.layers.map((l, i) => ({
            key: 'L' + i,
            index: i,
            name: 'Capa' + (i + 1) + '_' + inkColorName(l.color).normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
            label: inkColorName(l.color),
            color: l.color,
            angle: (i * 180 / state.separation.layers.length + 15) % 180,
            rosetteOffsetX: CUSTOM_ROSETTE[i % 8].x,
            rosetteOffsetY: CUSTOM_ROSETTE[i % 8].y
        }));
    }

    function getLayerDef(chKey) {
        return getActiveLayerDefs().find(d => d.key === chKey) || null;
    }

    function isLayerVisible(chKey) {
        if (!state.separation.custom) return !!state.channels[chKey];
        const i = parseInt(String(chKey).slice(1), 10);
        const l = state.separation.layers[i];
        return !!l && l.visible !== false;
    }

    function getLayerFilename(chKey, strokeStr) {
        if (!state.separation.custom) return `CMYK_${LAYER_CONFIGS[chKey].filenameKey}_Grosor_${strokeStr}mm.svg`;
        const def = getLayerDef(chKey);
        return `CAPAS_${def ? def.name : chKey}_Grosor_${strokeStr}mm.svg`;
    }

    // Subtractive decomposition of a pixel colour onto the chosen inks.
    // Works in optical density space: density(pixel) ~= sum_i a_i * density(ink_i), a_i >= 0.
    // Solved with non-negative least squares (coordinate descent), cached per 15-bit colour.
    function createCustomIntensitySampler(imgData, layerDefs) {
        const n = layerDefs.length;
        const dens = (v) => -Math.log(Math.max(v, 1) / 255);
        const D = layerDefs.map(def => hexToRgb(def.color).map(dens));
        // darkest ink (highest average density) takes the role of K for the UCR control
        let darkIdx = 0, darkVal = -1;
        D.forEach((d, i) => { const m = (d[0] + d[1] + d[2]) / 3; if (m > darkVal) { darkVal = m; darkIdx = i; } });
        const ucrFactor = state.settings.ucrFactor / 100;
        const cache = new Map();

        function solve(r, g, b) {
            const t = [dens(r), dens(g), dens(b)];
            const a = new Array(n).fill(0);
            for (let it = 0; it < 60; it++) {
                let maxDelta = 0;
                for (let i = 0; i < n; i++) {
                    const di = D[i];
                    const denom = di[0] * di[0] + di[1] * di[1] + di[2] * di[2];
                    if (denom < 1e-9) continue; // white ink: no effect
                    let dot = 0;
                    for (let c = 0; c < 3; c++) {
                        let acc = 0;
                        for (let j = 0; j < n; j++) acc += a[j] * D[j][c];
                        dot += di[c] * (t[c] - acc);
                    }
                    const nv = Math.max(0, a[i] + dot / denom);
                    maxDelta = Math.max(maxDelta, Math.abs(nv - a[i]));
                    a[i] = nv;
                }
                if (maxDelta < 1e-4) break;
            }
            if (n > 1 && darkVal > 0.5) a[darkIdx] *= ucrFactor;
            return a.map(v => Math.min(1, v));
        }

        return function (r, g, b, index) {
            const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
            let v = cache.get(key);
            if (!v) {
                v = solve(r, g, b);
                cache.set(key, v);
            }
            return v[index];
        };
    }

    function renderLayerColorRows() {
        const list = document.getElementById('layer-colors-list');
        if (!list) return;
        list.innerHTML = '';
        for (let i = 0; i < pendingLayerCount; i++) {
            const color = pendingLayerColors[i];
            const row = document.createElement('div');
            row.className = 'layer-color-row';
            const head = document.createElement('div');
            head.className = 'layer-color-head';
            head.innerHTML = `<span>Capa ${i + 1}</span>`;
            const picker = document.createElement('input');
            picker.type = 'color';
            picker.value = color;
            picker.setAttribute('aria-label', `Color de la capa ${i + 1}`);
            picker.addEventListener('input', (e) => {
                pendingLayerColors[i] = e.target.value;
                renderLayerColorRows();
            });
            const name = document.createElement('span');
            name.className = 'layer-color-name';
            name.textContent = inkColorName(color);
            head.appendChild(picker);
            head.appendChild(name);
            row.appendChild(head);

            const sw = document.createElement('div');
            sw.className = 'layer-swatches';
            INK_PALETTE.forEach(p => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'layer-swatch' + (p.color.toLowerCase() === color.toLowerCase() ? ' active' : '');
                b.style.backgroundColor = p.color;
                b.title = p.name;
                b.setAttribute('aria-label', p.name);
                b.addEventListener('click', () => {
                    pendingLayerColors[i] = p.color;
                    renderLayerColorRows();
                });
                sw.appendChild(b);
            });
            row.appendChild(sw);
            list.appendChild(row);
        }
        const vc = document.getElementById('val-layer-count');
        if (vc) vc.textContent = String(pendingLayerCount);
    }

    function rebuildLayerUI() {
        const custom = state.separation.custom;
        const toggles = document.querySelector('.channel-toggles');
        const exportList = document.querySelector('.export-buttons-list');
        const modeSel = document.querySelector('.view-mode-selector');

        if (!custom) {
            // restore original CMYK controls
            if (toggles) toggles.querySelectorAll('label.channel-btn').forEach(el => { el.style.display = ''; });
            if (toggles) toggles.querySelectorAll('.custom-layer-toggle').forEach(el => el.remove());
            if (exportList) {
                exportList.querySelectorAll('.custom-layer-export').forEach(el => el.remove());
                ['btn-export-yellow', 'btn-export-magenta', 'btn-export-cyan', 'btn-export-key'].forEach(id => {
                    const b = document.getElementById(id);
                    if (b) b.style.display = '';
                });
            }
            if (modeSel) {
                modeSel.querySelectorAll('.custom-mode-btn').forEach(el => el.remove());
                modeSel.querySelectorAll('.mode-btn:not(.custom-mode-btn)').forEach(el => { el.style.display = ''; });
            }
            if (String(state.settings.activeViewMode).startsWith('L')) state.settings.activeViewMode = 'composite';
        } else {
            const defs = getActiveLayerDefs();
            if (toggles) {
                toggles.querySelectorAll('label.channel-btn:not(.custom-layer-toggle)').forEach(el => { el.style.display = 'none'; });
                toggles.querySelectorAll('.custom-layer-toggle').forEach(el => el.remove());
                defs.forEach((def, i) => {
                    const lab = document.createElement('label');
                    lab.className = 'channel-btn custom-layer-toggle';
                    const cb = document.createElement('input');
                    cb.type = 'checkbox';
                    cb.checked = state.separation.layers[i].visible !== false;
                    cb.addEventListener('change', (e) => {
                        state.separation.layers[i].visible = e.target.checked;
                        scheduleSmoothRender(20);
                    });
                    const badge = document.createElement('span');
                    badge.className = 'badge';
                    badge.style.backgroundColor = def.color;
                    badge.style.color = luminanceOf(def.color) > 140 ? '#000' : '#fff';
                    badge.textContent = String(i + 1);
                    lab.appendChild(cb);
                    lab.appendChild(badge);
                    lab.appendChild(document.createTextNode(` Capa ${i + 1}: ${def.label}`));
                    toggles.appendChild(lab);
                });
            }
            if (exportList) {
                exportList.querySelectorAll('.custom-layer-export').forEach(el => el.remove());
                const anchorBtn = document.getElementById('btn-export-composite');
                ['btn-export-yellow', 'btn-export-magenta', 'btn-export-cyan', 'btn-export-key'].forEach(id => {
                    const b = document.getElementById(id);
                    if (b) b.style.display = 'none';
                });
                const strokeStr = state.settings.strokeWidthMm.toFixed(2);
                defs.forEach(def => {
                    const b = document.createElement('button');
                    b.className = 'btn btn-export-layer custom-layer-export';
                    b.style.borderLeft = `4px solid ${def.color}`;
                    b.innerHTML = `⬇️ Capa ${def.index + 1}: <span>${getLayerFilename(def.key, strokeStr)}</span>`;
                    b.addEventListener('click', () => downloadSingleLayer(def.key));
                    exportList.insertBefore(b, anchorBtn);
                });
            }
            if (modeSel) {
                modeSel.querySelectorAll('.mode-btn:not(.custom-mode-btn)').forEach(el => { el.style.display = 'none'; });
                modeSel.querySelectorAll('.custom-mode-btn').forEach(el => el.remove());
                const mk = (mode, text) => {
                    const b = document.createElement('button');
                    b.className = 'mode-btn custom-mode-btn' + (state.settings.activeViewMode === mode ? ' active' : '');
                    b.dataset.mode = mode;
                    b.textContent = text;
                    b.addEventListener('click', () => {
                        modeSel.querySelectorAll('.mode-btn').forEach(x => x.classList.remove('active'));
                        b.classList.add('active');
                        state.settings.activeViewMode = mode;
                        scheduleSmoothRender(20);
                    });
                    modeSel.appendChild(b);
                };
                mk('composite', 'Composite');
                defs.forEach(def => mk(def.key, `Capa ${def.index + 1}: ${def.label}`));
            }
            if (state.settings.activeViewMode !== 'composite' && !defs.some(d => d.key === state.settings.activeViewMode)) {
                state.settings.activeViewMode = 'composite';
            }
            if (modeSel && state.settings.activeViewMode === 'composite') {
                modeSel.querySelectorAll('.custom-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === 'composite'));
            }
        }
        if (!custom && modeSel) {
            const active = state.settings.activeViewMode;
            modeSel.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === active));
        }
        updateReprocessStatus();
    }

    function updateReprocessStatus() {
        const st = document.getElementById('reprocess-status');
        if (!st) return;
        const rot = state.rotationDeg ? ` Giro: ${state.rotationDeg.toFixed(1)}°.` : '';
        if (state.separation.custom) {
            const names = getActiveLayerDefs().map(d => d.label).join(', ');
            st.textContent = `Separación actual: ${state.separation.layers.length} capa(s) personalizada(s): ${names}.${rot}`;
        } else {
            st.textContent = `Separación actual: CMYK estándar (4 capas).${rot}`;
        }
    }

    function updateStraightenLabel() {
        const v = document.getElementById('val-straighten');
        if (v) v.textContent = `${state.rotationDeg.toFixed(1)}°`;
        const s = document.getElementById('input-straighten');
        if (s) {
            // show the fine angle (-45..45) within the current turn
            let fine = state.rotationDeg % 90;
            if (fine > 45) fine -= 90;
            if (fine < -45) fine += 90;
            s.value = String(fine);
        }
    }

    function setRotation(deg) {
        deg = Math.round(deg * 10) / 10;
        while (deg > 180) deg -= 360;
        while (deg <= -180) deg += 360;
        state.rotationDeg = deg;
        updateStraightenLabel();
        if (state.image) processImageBuffer();
        updateReprocessStatus();
        scheduleSmoothRender(60);
    }

    function setupReprocessControls() {
        const countInput = document.getElementById('input-layer-count');
        if (countInput) {
            countInput.addEventListener('input', (e) => {
                pendingLayerCount = Math.min(8, Math.max(1, parseInt(e.target.value, 10) || 4));
                renderLayerColorRows();
            });
        }
        renderLayerColorRows();

        const btnRe = document.getElementById('btn-reprocess');
        if (btnRe) {
            btnRe.addEventListener('click', () => {
                if (!state.image) {
                    alert('Por favor, carga una foto antes de reprocesar.');
                    return;
                }
                const chosen = [];
                for (let i = 0; i < pendingLayerCount; i++) chosen.push({ color: pendingLayerColors[i], visible: true });
                state.separation.layers = orderLayersForPrinting(chosen);
                state.separation.custom = true;
                state.settings.activeViewMode = 'composite';
                processImageBuffer(); // re-read the loaded photo (with straighten applied)
                rebuildLayerUI();
                renderPreview();
            });
        }

        const btnBack = document.getElementById('btn-restore-cmyk');
        if (btnBack) {
            btnBack.addEventListener('click', () => {
                state.separation.custom = false;
                state.settings.activeViewMode = 'composite';
                rebuildLayerUI();
                scheduleSmoothRender(20);
            });
        }

        const straight = document.getElementById('input-straighten');
        if (straight) {
            straight.addEventListener('input', (e) => {
                const fine = parseFloat(e.target.value) || 0;
                const base = Math.round((state.rotationDeg - currentFineAngle()) / 90) * 90;
                setRotation(base + fine);
            });
        }
        const left = document.getElementById('btn-rotate-left');
        const right = document.getElementById('btn-rotate-right');
        const reset = document.getElementById('btn-rotate-reset');
        if (left) left.addEventListener('click', () => setRotation(state.rotationDeg - 90));
        if (right) right.addEventListener('click', () => setRotation(state.rotationDeg + 90));
        if (reset) reset.addEventListener('click', () => setRotation(0));
        updateStraightenLabel();
    }

    function currentFineAngle() {
        let fine = state.rotationDeg % 90;
        if (fine > 45) fine -= 90;
        if (fine < -45) fine += 90;
        return fine;
    }

    // Main Processing & Rendering Pipeline
    function renderPreview() {
        if (!state.image) return;

        const paperW = state.paperWidthMm;
        const paperH = state.paperHeightMm;

        const imgAspect = getSourceAspect();
        const dpr = window.devicePixelRatio || 1;
        
        const renderWidth = 700;
        const renderHeight = Math.round(renderWidth * imgAspect);

        dom.mainCanvas.width = renderWidth * dpr;
        dom.mainCanvas.height = renderHeight * dpr;
        // Do not force CSS pixel size: let the canvas keep its intrinsic aspect ratio
        // (max-width/max-height in CSS). Forcing both sizes made the preview letterbox
        // (blank bands) when the viewport constrained only one dimension.

        const ctx = dom.mainCtx;
        ctx.scale(dpr, dpr);

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, renderWidth, renderHeight);

        const imgData = state.imageCtx.getImageData(0, 0, state.imageCanvas.width, state.imageCanvas.height);
        const layers = generateCMYKVectorLayers(imgData, renderWidth, renderHeight);

        let totalPaths = 0;
        const viewMode = state.settings.activeViewMode;

        getActiveLayerDefs().forEach(def => {
            const chKey = def.key;
            if (!isLayerVisible(chKey)) return;
            if (viewMode !== 'composite') {
                if (state.separation.custom) {
                    if (viewMode !== chKey) return;
                } else if (viewMode !== LAYER_CONFIGS[chKey].name.toLowerCase() && viewMode !== chKey.toLowerCase()) {
                    if (viewMode === 'key' && chKey !== 'K') return;
                    if (viewMode !== 'composite' && viewMode !== 'key' && viewMode.toUpperCase() !== chKey) return;
                }
            }

            const layer = layers[chKey];
            totalPaths += layer.pathsCount;

            ctx.save();
            if (viewMode === 'composite') {
                ctx.globalCompositeOperation = 'multiply';
            }

            ctx.strokeStyle = def.color;
            ctx.lineWidth = Math.max(0.8, (state.settings.strokeWidthMm / paperW) * renderWidth);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';

            ctx.stroke(layer.path2D);
            ctx.restore();
        });

        dom.statPaths.textContent = `Trazos: ${totalPaths.toLocaleString()}`;
    }

    function computeSobelMap(imgData) {
        const { width: w, height: h, data } = imgData;
        const sobelData = new Float32Array(w * h);
        
        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                const getLum = (px, py) => {
                    const idx = (py * w + px) * 4;
                    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
                };

                const gx = 
                    -1 * getLum(x - 1, y - 1) + 1 * getLum(x + 1, y - 1) +
                    -2 * getLum(x - 1, y)     + 2 * getLum(x + 1, y) +
                    -1 * getLum(x - 1, y + 1) + 1 * getLum(x + 1, y + 1);

                const gy = 
                    -1 * getLum(x - 1, y - 1) - 2 * getLum(x, y - 1) - 1 * getLum(x + 1, y - 1) +
                     1 * getLum(x - 1, y + 1) + 2 * getLum(x, y + 1) + 1 * getLum(x + 1, y + 1);

                const mag = Math.sqrt(gx * gx + gy * gy);
                sobelData[y * w + x] = Math.min(1.0, mag / 255.0);
            }
        }
        return sobelData;
    }

    // High Performance Vector CMYK Halftone Generator
    function generateCMYKVectorLayers(imgData, canvasW, canvasH) {
        const { width: imgW, height: imgH, data } = imgData;
        const paperW = state.paperWidthMm;
        const paperH = state.paperHeightMm;
        const imgAspect = imgH / imgW;
        const paperAspect = paperH / paperW;
        
        let drawWidthMm, drawHeightMm, offsetX, offsetY;
        if (imgAspect > paperAspect) {
            drawHeightMm = paperH;
            drawWidthMm = paperH / imgAspect;
            offsetX = (paperW - drawWidthMm) / 2;
            offsetY = 0;
        } else {
            drawWidthMm = paperW;
            drawHeightMm = paperW * imgAspect;
            offsetX = 0;
            offsetY = (paperH - drawHeightMm) / 2;
        }

        const gridSizeMm = state.settings.gridSizeMm;
        const gridPx = (gridSizeMm / paperW) * canvasW;
        const maxScaleFactor = (state.settings.maxScalePct / 100);

        const sobelMap = state.settings.sobelStrength > 0 ? computeSobelMap(imgData) : null;

        const layerDefs = getActiveLayerDefs();
        const customSep = state.separation.custom;
        const layers = {};
        layerDefs.forEach(def => {
            layers[def.key] = { path2D: new Path2D(), svgPaths: [], pathsCount: 0 };
        });
        const customIntensities = customSep ? createCustomIntensitySampler(imgData, layerDefs) : null;

        const cols = Math.ceil(canvasW / gridPx);
        const rows = Math.ceil(canvasH / gridPx);

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                layerDefs.forEach(config => {
                    const chKey = config.key;
                    let cx = (c + 0.5) * gridPx;
                    let cy = (r + 0.5) * gridPx;

                    if (state.settings.antiMoireEnabled) {
                        if (state.settings.antiMoireMode === 'rosette') {
                            cx += gridPx * config.rosetteOffsetX;
                            cy += gridPx * config.rosetteOffsetY;
                        } else if (state.settings.antiMoireMode === 'stochastic') {
                            const jitterX = Math.sin(c * 12.9898 + r * 78.233 + config.angle) * 0.15 * gridPx;
                            const jitterY = Math.cos(c * 39.3461 + r * 11.135 + config.angle) * 0.15 * gridPx;
                            cx += jitterX;
                            cy += jitterY;
                        }
                    }

                    let ix = Math.floor((cx / canvasW) * imgW);
                    let iy = Math.floor((cy / canvasH) * imgH);

                    if (ix < 0 || ix >= imgW || iy < 0 || iy >= imgH) return;

                    let red = 0, green = 0, blue = 0;
                    const blurRadius = state.settings.antiMoireEnabled ? Math.round(state.settings.antiMoireBlur) : 0;

                    if (blurRadius > 0) {
                        let sampleCount = 0;
                        for (let dy = -blurRadius; dy <= blurRadius; dy += 2) {
                            for (let dx = -blurRadius; dx <= blurRadius; dx += 2) {
                                const sx = Math.min(imgW - 1, Math.max(0, ix + dx));
                                const sy = Math.min(imgH - 1, Math.max(0, iy + dy));
                                const idx = (sy * imgW + sx) * 4;
                                red += data[idx];
                                green += data[idx + 1];
                                blue += data[idx + 2];
                                sampleCount++;
                            }
                        }
                        red = Math.round(red / sampleCount);
                        green = Math.round(green / sampleCount);
                        blue = Math.round(blue / sampleCount);
                    } else {
                        const pixelIdx = (iy * imgW + ix) * 4;
                        red = data[pixelIdx];
                        green = data[pixelIdx + 1];
                        blue = data[pixelIdx + 2];
                    }

                    red = applyImageAdjustments(red, state.settings.brightness, state.settings.contrast, state.settings.gamma);
                    green = applyImageAdjustments(green, state.settings.brightness, state.settings.contrast, state.settings.gamma);
                    blue = applyImageAdjustments(blue, state.settings.brightness, state.settings.contrast, state.settings.gamma);

                    if (state.settings.invert) {
                        red = 255 - red;
                        green = 255 - green;
                        blue = 255 - blue;
                    }

                    const rNorm = red / 255;
                    const gNorm = green / 255;
                    const bNorm = blue / 255;

                    // Advanced Under Color Removal (UCR) & Black Extraction
                    const rawK = 1 - Math.max(rNorm, gNorm, bNorm);
                    const ucrFactor = state.settings.ucrFactor / 100;
                    const kVal = rawK * ucrFactor;

                    let cVal = Math.max(0, 1 - rNorm - kVal);
                    let mVal = Math.max(0, 1 - gNorm - kVal);
                    let yVal = Math.max(0, 1 - bNorm - kVal);

                    let intensity;
                    if (customSep) {
                        intensity = customIntensities(red, green, blue, config.index);
                    } else {
                        const cmykVals = { C: cVal, M: mVal, Y: yVal, K: kVal };
                        intensity = cmykVals[chKey];
                    }

                    // Sobel Edge Enhancement Boost
                    if (sobelMap) {
                        const sobelEdgeVal = sobelMap[iy * imgW + ix] * (state.settings.sobelStrength / 100);
                        intensity = Math.min(1.0, intensity + sobelEdgeVal * 0.4);
                    }

                    if (intensity <= 0.05) return;

                    const maxRadius = (gridPx / 2) * maxScaleFactor;
                    const radius = maxRadius * intensity;
                    const motifType = state.settings.motifType;
                    const cxMm = offsetX + (cx / canvasW) * drawWidthMm;
                    const cyMm = offsetY + (cy / canvasH) * drawHeightMm;
                    const radiusMm = (radius / canvasW) * drawWidthMm;

                    if (motifType === 'circles') {
                        if (radius > 0.5) {
                            layers[chKey].path2D.moveTo(cx + radius, cy);
                            layers[chKey].path2D.arc(cx, cy, radius, 0, Math.PI * 2);
                            layers[chKey].svgPaths.push(`M ${(cxMm + radiusMm).toFixed(2)} ${cyMm.toFixed(2)} A ${radiusMm.toFixed(2)} ${radiusMm.toFixed(2)} 0 1 0 ${(cxMm - radiusMm).toFixed(2)} ${cyMm.toFixed(2)} A ${radiusMm.toFixed(2)} ${radiusMm.toFixed(2)} 0 1 0 ${(cxMm + radiusMm).toFixed(2)} ${cyMm.toFixed(2)}`);
                            layers[chKey].pathsCount++;
                        }
                    } else if (motifType === 'stripes') {
                        const angleRad = (config.angle * Math.PI) / 180;
                        const len = radius * 2;
                        const lenMm = radiusMm * 2;
                        const dx = Math.cos(angleRad) * (len / 2);
                        const dy = Math.sin(angleRad) * (len / 2);
                        const dxMm = Math.cos(angleRad) * (lenMm / 2);
                        const dyMm = Math.sin(angleRad) * (lenMm / 2);

                        layers[chKey].path2D.moveTo(cx - dx, cy - dy);
                        layers[chKey].path2D.lineTo(cx + dx, cy + dy);
                        layers[chKey].svgPaths.push(`M ${(cxMm - dxMm).toFixed(2)} ${(cyMm - dyMm).toFixed(2)} L ${(cxMm + dxMm).toFixed(2)} ${(cyMm + dyMm).toFixed(2)}`);
                        layers[chKey].pathsCount++;
                    } else if (motifType === 'stars') {
                        const points = 4;
                        for (let p = 0; p < points; p++) {
                            const angle = (p * Math.PI) / points;
                            const dx = Math.cos(angle) * radius;
                            const dy = Math.sin(angle) * radius;
                            const dxMm = Math.cos(angle) * radiusMm;
                            const dyMm = Math.sin(angle) * radiusMm;

                            layers[chKey].path2D.moveTo(cx - dx, cy - dy);
                            layers[chKey].path2D.lineTo(cx + dx, cy + dy);
                            layers[chKey].svgPaths.push(`M ${(cxMm - dxMm).toFixed(2)} ${(cyMm - dyMm).toFixed(2)} L ${(cxMm + dxMm).toFixed(2)} ${(cyMm + dyMm).toFixed(2)}`);
                            layers[chKey].pathsCount++;
                        }
                    } else if (motifType === 'custom') {
                        if (radius > 0.5 && state.customMotifPoints.length > 0) {
                            state.customMotifPoints.forEach(subPath => {
                                if (subPath.length < 2) return;
                                const scalePx = radius * 2;
                                const scaleMm = radiusMm * 2;

                                const px0 = cx + subPath[0].x * scalePx;
                                const py0 = cy + subPath[0].y * scalePx;
                                layers[chKey].path2D.moveTo(px0, py0);

                                const mx0 = cxMm + subPath[0].x * scaleMm;
                                const my0 = cyMm + subPath[0].y * scaleMm;
                                let svgStr = `M ${mx0.toFixed(2)} ${my0.toFixed(2)} `;

                                for (let p = 1; p < subPath.length; p++) {
                                    const px = cx + subPath[p].x * scalePx;
                                    const py = cy + subPath[p].y * scalePx;
                                    layers[chKey].path2D.lineTo(px, py);

                                    const mx = cxMm + subPath[p].x * scaleMm;
                                    const my = cyMm + subPath[p].y * scaleMm;
                                    svgStr += `L ${mx.toFixed(2)} ${my.toFixed(2)} `;
                                }
                                layers[chKey].svgPaths.push(svgStr);
                                layers[chKey].pathsCount++;
                            });
                        }
                    }
                });
            }
        }

        return layers;
    }

    function applyImageAdjustments(val, brightness, contrast, gamma) {
        val += brightness;
        const factor = (259 * (contrast + 255)) / (255 * (259 - contrast));
        val = factor * (val - 128) + 128;
        val = 255 * Math.pow(Math.max(0, val) / 255, 1 / gamma);
        return Math.min(255, Math.max(0, Math.round(val)));
    }

    function generateLayerSVGString(chKey) {
        if (!state.image) return '';

        const paperW = state.paperWidthMm;
        const paperH = state.paperHeightMm;
        const strokeWidth = state.settings.strokeWidthMm.toFixed(2);
        const config = getLayerDef(chKey);
        if (!config) return '';

        const imgAspect = getSourceAspect();
        const renderW = 700;
        const renderH = Math.round(renderW * imgAspect);

        const imgData = state.imageCtx.getImageData(0, 0, state.imageCanvas.width, state.imageCanvas.height);
        const layers = generateCMYKVectorLayers(imgData, renderW, renderH);
        const svgPaths = layers[chKey].svgPaths;

        const pathDataString = svgPaths.join(' ');

        return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${paperW}mm" height="${paperH}mm" viewBox="0 0 ${paperW} ${paperH}">
  <!-- Generated by CMYK Pen Plotter Dithering Studio -->
  <!-- Layer: ${config.name} (${state.separation.custom ? config.label : chKey}) | Stroke Width: ${strokeWidth}mm -->
  <g id="layer-${config.name.toLowerCase()}" stroke="${config.color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path d="${pathDataString}" />
  </g>
</svg>`;
    }

    async function universalSaveFile(blob, filename) {
        // 1. Native Capacitor (Android/iOS APK)
        if (window.Capacitor && window.Capacitor.isNative) {
            try {
                const reader = new FileReader();
                reader.readAsDataURL(blob);
                reader.onloadend = async () => {
                    const base64data = reader.result.split(',')[1];
                    const Filesystem = Capacitor.Plugins.Filesystem;
                    const Share = Capacitor.Plugins.Share;
                    
                    const savedFile = await Filesystem.writeFile({
                        path: filename,
                        data: base64data,
                        directory: 'CACHE'
                    });
                    
                    await Share.share({
                        title: filename,
                        url: savedFile.uri,
                        dialogTitle: 'Guardar o Compartir Archivo'
                    });
                };
                return;
            } catch (e) {
                console.error("Native Capacitor Save Error:", e);
            }
        }
        
        // 2. Mobile Web Browser Share API (Android Chrome / Safari)
        const file = new File([blob], filename, { type: blob.type });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
                await navigator.share({
                    files: [file],
                    title: filename
                });
                return; // Exitoso
            } catch (e) {
                console.warn("Web Share cancelado o falló", e);
            }
        }
        
        // 3. Fallback Desktop Browser: Blob + object URL (reliable for large SVG/ZIP files;
        // very large data: URLs can fail and leave unfinished .crdownload files).
        triggerBlobDownload(blob, filename);
    }

    function triggerBlobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            if (a.parentNode) document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 2000);
    }

    function downloadSingleLayer(chKey) {
        const svgContent = generateLayerSVGString(chKey);
        if (!svgContent) return;

        const strokeStr = state.settings.strokeWidthMm.toFixed(2);
        const filename = getLayerFilename(chKey, strokeStr);

        const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
        universalSaveFile(blob, filename);
    }

    function exportAllLayersZip() {
        if (!state.image) {
            alert('Por favor, carga una foto antes de exportar los archivos SVG.');
            return;
        }

        const strokeStr = state.settings.strokeWidthMm.toFixed(2);
        const zipFilename = `CMYK_Plotter_Layers_Grosor_${strokeStr}mm.zip`;

        if (window.JSZip) {
            const zip = new JSZip();
            getActiveLayerDefs().forEach(def => {
                const chKey = def.key;
                const svgContent = generateLayerSVGString(chKey);
                const filename = getLayerFilename(chKey, strokeStr);
                zip.file(filename, svgContent);
            });

            zip.generateAsync({ type: 'blob' }).then(blob => {
                universalSaveFile(blob, zipFilename);
            });
        } else {
            getActiveLayerDefs().forEach((def, i) => {
                setTimeout(() => downloadSingleLayer(def.key), i * 300);
            });
        }
    }

    function generateCompositeSVGString() {
        if (!state.image) return '';

        const paperW = state.paperWidthMm;
        const paperH = state.paperHeightMm;
        const strokeWidth = state.settings.strokeWidthMm.toFixed(2);
        
        const imgAspect = getSourceAspect();
        const renderW = 700;
        const renderH = Math.round(renderW * imgAspect);

        const imgData = state.imageCtx.getImageData(0, 0, state.imageCanvas.width, state.imageCanvas.height);
        const layers = generateCMYKVectorLayers(imgData, renderW, renderH);

        let compositeGroups = '';
        getActiveLayerDefs().forEach(def => {
            const chKey = def.key;
            const config = def;
            const svgPaths = layers[chKey].svgPaths;
            if (svgPaths.length > 0) {
                const pathDataString = svgPaths.join(' ');
                compositeGroups += `
  <g id="layer-${config.name.toLowerCase()}" stroke="${config.color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path d="${pathDataString}" />
  </g>`;
            }
        });

        return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${paperW}mm" height="${paperH}mm" viewBox="0 0 ${paperW} ${paperH}">
  <!-- Generated by CMYK Pen Plotter Dithering Studio -->
  <!-- Composite Layers (CMYK) | Stroke Width: ${strokeWidth}mm -->${compositeGroups}
</svg>`;
    }

    function downloadCompositeSVG() {
        const svgContent = generateCompositeSVGString();
        if (!svgContent) {
            alert('Por favor, carga una foto antes de exportar el archivo SVG.');
            return;
        }

        const strokeStr = state.settings.strokeWidthMm.toFixed(2);
        const filename = `CMYK_Composite_Todas_Grosor_${strokeStr}mm.svg`;

        const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
        universalSaveFile(blob, filename);
    }

    function downloadPNG() {
        if (!state.image) {
            alert('Por favor, carga una foto antes de exportar la imagen.');
            return;
        }

        dom.mainCanvas.toBlob(blob => {
            if (blob) {
                const filename = `CMYK_Dithering_Export.png`;
                universalSaveFile(blob, filename);
            }
        }, 'image/png');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
