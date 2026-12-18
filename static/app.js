let catalogoGlobal = {}, bibliotecasData = [], currentLibraryId = null;
let currentItemId = null, currentMediaSourceId = null, currentContenedor = null, currentAudioIndex = null;
let useWebGPU = false, gpuDevice, gpuContext, pipeline, sampler, isPlaying = false, reportInterval = null;

let currentSeriesId = null;
let currentSeriesEpisodes = [];
let currentEpisodeId = null;


let renderLoopActive = false;

// Motor de subtítulos WebGPU

let subtitleCanvas;
let subtitleCtx;
let subtitleTexture;
let subtitleTrack = null;
let subtitleTextureWidth = 0;
let subtitleTextureHeight = 0;

// Temporizador de controles

let controlsHideTimer = null;
const CONTROLS_TIMEOUT = 3000;

const videoEl = document.getElementById('edu-video');
const videoContainer = document.getElementById('video-container');
const controlsEl = document.getElementById('custom-controls');
const seekBar = document.getElementById('seek-bar');
const volumeBar = document.getElementById('volume-bar');

/* =========================================
   CONTROLES DEL REPRODUCTOR
========================================= */

function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '00:00';

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    const mm = String(minutes).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');

    if (hours > 0) {
        return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
    }

    return `${mm}:${ss}`;
}

function updatePlayButton() {
    const icon = document.getElementById('play-icon');
    const centerIcon = document.getElementById('center-play-icon');

    if (!videoEl.paused && !videoEl.ended) {
        icon.innerHTML = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';
        centerIcon.innerHTML = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';

        document.getElementById('btn-play').setAttribute('aria-label', 'Pausar');
        document.getElementById('btn-center-play').setAttribute('aria-label', 'Pausar');
    } else {
        icon.innerHTML = '<path d="M8 5v14l11-7z"/>';
        centerIcon.innerHTML = '<path d="M8 5v14l11-7z"/>';

        document.getElementById('btn-play').setAttribute('aria-label', 'Reproducir');
        document.getElementById('btn-center-play').setAttribute('aria-label', 'Reproducir');
    }
}

function updateTimeDisplay() {
    const duration = videoEl.duration || 0;
    const current = videoEl.currentTime || 0;

    document.getElementById('time-display').textContent =
        `${formatTime(current)} / ${formatTime(duration)}`;

    const progress = duration > 0 ? (current / duration) * 100 : 0;

    seekBar.value = progress;
    seekBar.style.setProperty('--progress', `${progress}%`);
}

function updateVolumeButton() {
    const icon = document.getElementById('volume-icon');

    if (videoEl.muted || videoEl.volume === 0) {
        icon.innerHTML = `
            <path d="M11 5 6 9H2v6h4l5 4z"/>
            <path d="m17 9 5 6m0-6-5 6"/>
        `;
        document.getElementById('btn-mute').setAttribute('aria-label', 'Activar sonido');
        document.getElementById('btn-mute').title = 'Activar sonido';
    } else if (videoEl.volume < 0.5) {
        icon.innerHTML = `
            <path d="M11 5 6 9H2v6h4l5 4z"/>
            <path d="M15.5 8.5a5 5 0 0 1 0 7"/>
        `;
        document.getElementById('btn-mute').setAttribute('aria-label', 'Silenciar');
        document.getElementById('btn-mute').title = 'Silenciar';
    } else {
        icon.innerHTML = `
            <path d="M11 5 6 9H2v6h4l5 4z"/>
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
        `;
        document.getElementById('btn-mute').setAttribute('aria-label', 'Silenciar');
        document.getElementById('btn-mute').title = 'Silenciar';
    }

    volumeBar.value = videoEl.muted ? 0 : videoEl.volume;
}

function showPlayerControls(force = false) {
    clearTimeout(controlsHideTimer);

    videoContainer.classList.remove('ui-hidden');

    if (force || videoEl.paused || videoEl.ended) return;

    controlsHideTimer = setTimeout(() => {
        if (!videoEl.paused && !videoEl.ended) {
            videoContainer.classList.add('ui-hidden');
        }
    }, CONTROLS_TIMEOUT);
}

function hidePlayerControls() {
    clearTimeout(controlsHideTimer);

    if (!videoEl.paused && !videoEl.ended) {
        videoContainer.classList.add('ui-hidden');
    }
}

function togglePlayback() {
    if (videoEl.paused) {
        videoEl.play().catch(error => console.warn('No se pudo reproducir:', error));
    } else {
        videoEl.pause();
    }
}

function skipVideo(seconds) {
    if (!Number.isFinite(videoEl.duration)) return;

    videoEl.currentTime = Math.max(
        0,
        Math.min(videoEl.duration, videoEl.currentTime + seconds)
    );

    showPlayerControls();
}

function toggleMute() {
    videoEl.muted = !videoEl.muted;
    updateVolumeButton();
}

function toggleFullscreen() {
    const container = document.querySelector('.player-shell') || videoContainer;

    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        if (container.requestFullscreen) {
            container.requestFullscreen().catch(error => console.warn(error));
        } else if (container.webkitRequestFullscreen) {
            container.webkitRequestFullscreen();
        }
    } else {
        if (document.exitFullscreen) {
            document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
            document.webkitExitFullscreen();
        }
    }
}

function updateFullscreenButton() {
    const icon = document.getElementById('fullscreen-icon');
    const fullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);

    if (fullscreen) {
        icon.innerHTML = `
            <path d="M8 3v5H3M3 3l6 6"/>
            <path d="M16 3v5h5m0-5-6 6"/>
            <path d="M8 21v-5H3m0 5 6-6"/>
            <path d="M16 21v-5h5m0 5-6-6"/>
        `;
    } else {
        icon.innerHTML = `
            <path d="M4 8V4h4M4 4l5 5"/>
            <path d="M20 8V4h-4m4 0-5 5"/>
            <path d="M4 16v4h4m-4 0 5-5"/>
            <path d="M20 16v4h-4m4 0-5-5"/>
        `;
    }
}

// Eventos de los controles

document.getElementById('btn-play').addEventListener('click', togglePlayback);
document.getElementById('btn-center-play').addEventListener('click', togglePlayback);
document.getElementById('btn-back-10').addEventListener('click', () => skipVideo(-10));
document.getElementById('btn-forward-10').addEventListener('click', () => skipVideo(10));
document.getElementById('btn-mute').addEventListener('click', toggleMute);
document.getElementById('btn-fs').addEventListener('click', toggleFullscreen);

seekBar.addEventListener('input', () => {
    if (!Number.isFinite(videoEl.duration)) return;

    const progress = Number(seekBar.value);
    videoEl.currentTime = (progress / 100) * videoEl.duration;
    seekBar.style.setProperty('--progress', `${progress}%`);
    showPlayerControls();
});

volumeBar.addEventListener('input', () => {
    videoEl.volume = Number(volumeBar.value);
    videoEl.muted = videoEl.volume === 0;
    updateVolumeButton();
    showPlayerControls();
});

videoEl.addEventListener('play', () => {
    if (wpSuppressSync) return;
    isPlaying = true;
    videoContainer.classList.remove('is-paused');
    wpSyncPlayingState(videoEl);
    updatePlayButton();
    showPlayerControls();
});

videoEl.addEventListener('pause', () => {
    if (wpSuppressSync) return;
    isPlaying = false;
    videoContainer.classList.add('is-paused');
    wpSyncPlayingState(videoEl);
    updatePlayButton();
    showPlayerControls(true);
});

videoEl.addEventListener('ended', () => {
    isPlaying = false;
    videoContainer.classList.add('is-paused');
    wpSyncPlayingState(videoEl);
    updatePlayButton();
    showPlayerControls(true);

    const button = document.getElementById('btn-show-episodes');

    if (currentSeriesId && currentSeriesEpisodes.length > 0) {
        button.classList.remove('hidden');
    } else {
        button.classList.add('hidden');
    }
});

videoEl.addEventListener('timeupdate', updateTimeDisplay);
videoEl.addEventListener('loadedmetadata', updateTimeDisplay);
videoEl.addEventListener('durationchange', updateTimeDisplay);
videoEl.addEventListener('volumechange', updateVolumeButton);

document.addEventListener('fullscreenchange', updateFullscreenButton);
document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

// Actividad del usuario: ratón, táctil y teclado

videoContainer.addEventListener('pointermove', () => {
    showPlayerControls();
});

videoContainer.addEventListener('pointerdown', () => {
    showPlayerControls();
});

videoContainer.addEventListener('touchstart', () => {
    showPlayerControls();
}, { passive: true });

videoContainer.addEventListener('click', event => {
    if (
        event.target === videoEl ||
        event.target === document.getElementById('gpu-canvas')
    ) {
        showPlayerControls();
    }
});

document.addEventListener('keydown', event => {
    const modal = document.getElementById('player-modal');
    if (!modal) return;
    const isOpen = modal.classList.contains('open') || getComputedStyle(modal).display !== 'none';
    if (!isOpen || videoContainer.classList.contains('hidden')) return;

    const target = event.target;
    const tag = target.tagName;

    if (
        tag === 'INPUT' ||
        tag === 'SELECT' ||
        tag === 'TEXTAREA' ||
        target.isContentEditable
    ) {
        return;
    }

    if (event.code === 'Space' || event.code === 'KeyK') {
        event.preventDefault();
        togglePlayback();
        showPlayerControls();
    } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        skipVideo(-10);
    } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        skipVideo(10);
    } else if (event.code === 'ArrowUp') {
        event.preventDefault();
        videoEl.volume = Math.min(1, videoEl.volume + 0.05);
        videoEl.muted = false;
        updateVolumeButton();
        showPlayerControls();
    } else if (event.code === 'ArrowDown') {
        event.preventDefault();
        videoEl.volume = Math.max(0, videoEl.volume - 0.05);
        updateVolumeButton();
        showPlayerControls();
    }
});

/* =========================================
   WEBGPU
========================================= */

function startRenderLoop() {
    if (!useWebGPU || renderLoopActive) return;

    renderLoopActive = true;
    const video = document.getElementById('edu-video');

    video.requestVideoFrameCallback(renderLoop);
}

async function initWebGPU() {
    if (!navigator.gpu) return false;

    try {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) return false;

        gpuDevice = await adapter.requestDevice();

        const canvas = document.getElementById('gpu-canvas');
        gpuContext = canvas.getContext('webgpu');

        const format = navigator.gpu.getPreferredCanvasFormat();

        gpuContext.configure({
            device: gpuDevice,
            format,
            alphaMode: 'premultiplied',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST
        });

        subtitleCanvas = document.createElement('canvas');
        subtitleCtx = subtitleCanvas.getContext('2d');

        const shaderModule = gpuDevice.createShaderModule({
            code: `
                struct VertexOutput {
                    @builtin(position) position: vec4f,
                    @location(0) uv: vec2f
                }

                @vertex
                fn vs_main(
                    @builtin(vertex_index) vertexIndex: u32
                ) -> VertexOutput {

                    var pos = array<vec2f, 6>(
                        vec2f(-1.0, -1.0),
                        vec2f(1.0, -1.0),
                        vec2f(-1.0, 1.0),
                        vec2f(-1.0, 1.0),
                        vec2f(1.0, -1.0),
                        vec2f(1.0, 1.0)
                    );

                    var uv = array<vec2f, 6>(
                        vec2f(0.0, 1.0),
                        vec2f(1.0, 1.0),
                        vec2f(0.0, 0.0),
                        vec2f(0.0, 0.0),
                        vec2f(1.0, 1.0),
                        vec2f(1.0, 0.0)
                    );

                    var output: VertexOutput;
                    output.position = vec4f(pos[vertexIndex], 0.0, 1.0);
                    output.uv = uv[vertexIndex];

                    return output;
                }

                @group(0) @binding(0)
                var mySampler: sampler;

                @group(0) @binding(1)
                var myTexture: texture_external;

                @group(0) @binding(2)
                var subtitleTexture: texture_2d<f32>;

                @fragment
                fn fs_main(in: VertexOutput) -> @location(0) vec4f {

                    let videoColor = textureSampleBaseClampToEdge(
                        myTexture,
                        mySampler,
                        in.uv
                    );

                    let subColor = textureSample(
                        subtitleTexture,
                        mySampler,
                        in.uv
                    );

                    let finalColor =
                        subColor.rgb +
                        videoColor.rgb * (1.0 - subColor.a);

                    return vec4f(finalColor, 1.0);
                }
            `
        });

        pipeline = gpuDevice.createRenderPipeline({
            layout: 'auto',
            vertex: {
                module: shaderModule,
                entryPoint: 'vs_main'
            },
            fragment: {
                module: shaderModule,
                entryPoint: 'fs_main',
                targets: [{ format }]
            }
        });

        sampler = gpuDevice.createSampler({
            magFilter: 'linear',
            minFilter: 'linear'
        });

        return true;

    } catch (e) {
        console.error('Error inicializando WebGPU:', e);
        return false;
    }
}

function prepararTexturaSubtitulos(width, height) {
    if (
        subtitleTexture &&
        subtitleTextureWidth === width &&
        subtitleTextureHeight === height
    ) return;

    if (subtitleTexture) subtitleTexture.destroy();

    subtitleTextureWidth = width;
    subtitleTextureHeight = height;

    subtitleCanvas.width = width;
    subtitleCanvas.height = height;

    subtitleTexture = gpuDevice.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage:
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.RENDER_ATTACHMENT
    });

    subtitleCtx.clearRect(0, 0, width, height);
    actualizarTexturaSubtitulos();
}

function actualizarTexturaSubtitulos() {
    if (!subtitleTexture) return;

    gpuDevice.queue.copyExternalImageToTexture(
        { source: subtitleCanvas },
        {
            texture: subtitleTexture,
            premultipliedAlpha: true
        },
        [subtitleTextureWidth, subtitleTextureHeight]
    );
}

function renderizarSubtitulos(textTrack) {
    if (!subtitleCtx || !subtitleCanvas) return;

    const width = subtitleCanvas.width;
    const height = subtitleCanvas.height;

    subtitleCtx.clearRect(0, 0, width, height);

    if (textTrack && textTrack.activeCues) {
        const cues = Array.from(textTrack.activeCues);

        subtitleCtx.font = `600 ${Math.max(22, width * 0.032)}px Arial`;
        subtitleCtx.textAlign = 'center';
        subtitleCtx.textBaseline = 'middle';
        subtitleCtx.fillStyle = '#ffffff';
        subtitleCtx.strokeStyle = '#000000';
        subtitleCtx.lineWidth = Math.max(3, width * 0.004);
        subtitleCtx.lineJoin = 'round';
        subtitleCtx.shadowColor = '#000000';
        subtitleCtx.shadowBlur = 4;
        subtitleCtx.shadowOffsetX = 1;
        subtitleCtx.shadowOffsetY = 2;

        const lineHeight = Math.max(30, width * 0.042);
        const maxWidth = width * 0.90;
        const lines = [];

        for (const cue of cues) {
            const cleanText = cue.text
                .replace(/<[^>]*>/g, '')
                .replace(/&nbsp;/gi, ' ')
                .replace(/&amp;/gi, '&')
                .replace(/&lt;/gi, '<')
                .replace(/&gt;/gi, '>');

            for (const paragraph of cleanText.split('\n')) {
                const words = paragraph.split(/\s+/);
                let currentLine = '';

                for (const word of words) {
                    const testLine = currentLine
                        ? `${currentLine} ${word}`
                        : word;

                    if (
                        subtitleCtx.measureText(testLine).width > maxWidth &&
                        currentLine
                    ) {
                        lines.push(currentLine);
                        currentLine = word;
                    } else {
                        currentLine = testLine;
                    }
                }

                if (currentLine) lines.push(currentLine);
            }
        }

        const bottomMargin = height * 0.09;
        const totalHeight = lines.length * lineHeight;
        let y = height - bottomMargin - totalHeight / 2;

        for (const line of lines) {
            subtitleCtx.strokeText(line, width / 2, y, maxWidth);
            subtitleCtx.fillText(line, width / 2, y, maxWidth);
            y += lineHeight;
        }
    }

    actualizarTexturaSubtitulos();
}

function configurarSubtitulos(track) {
    subtitleTrack = track.track;
    subtitleTrack.mode = 'hidden';

    subtitleTrack.oncuechange = () => {
        renderizarSubtitulos(subtitleTrack);
    };

    renderizarSubtitulos(subtitleTrack);
}

function drawFrame() {
    if (!useWebGPU) return;

    const video = document.getElementById('edu-video');

    if (
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        video.videoWidth === 0 ||
        video.videoHeight === 0 ||
        video.paused ||
        video.ended
    ) {
        return;
    }

    try {
        const canvas = document.getElementById('gpu-canvas');

        if (
            canvas.width !== video.videoWidth ||
            canvas.height !== video.videoHeight
        ) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
        }

        const texture = gpuDevice.importExternalTexture({
            source: video
        });

        prepararTexturaSubtitulos(video.videoWidth, video.videoHeight);

        const bindGroup = gpuDevice.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: sampler },
                { binding: 1, resource: texture },
                { binding: 2, resource: subtitleTexture.createView() }
            ]
        });

        const commandEncoder = gpuDevice.createCommandEncoder();
        const textureView = gpuContext.getCurrentTexture().createView();

        const renderPass = commandEncoder.beginRenderPass({
            colorAttachments: [{
                view: textureView,
                clearValue: { r: 0, g: 0, b: 0, a: 1 },
                loadOp: 'clear',
                storeOp: 'store'
            }]
        });

        renderPass.setPipeline(pipeline);
        renderPass.setBindGroup(0, bindGroup);
        renderPass.draw(6);
        renderPass.end();

        gpuDevice.queue.submit([
            commandEncoder.finish()
        ]);

    } catch (e) {
        if (e.name === 'OperationError') {
            console.warn('Fotograma WebGPU todavía no disponible. Se reintentará.');
            return;
        }

        console.error('Error renderizando WebGPU:', e);
        fallbackToNative();
    }
}

function renderLoop() {
    if (!useWebGPU) {
        renderLoopActive = false;
        return;
    }

    const video = document.getElementById('edu-video');

    if (video.paused || video.ended) {
        renderLoopActive = false;
        return;
    }

    drawFrame();

    if (useWebGPU && !video.paused && !video.ended) {
        video.requestVideoFrameCallback(renderLoop);
    } else {
        renderLoopActive = false;
    }
}

/* =========================================
   FALLBACK NATIVO
========================================= */

function fallbackToNative() {
    useWebGPU = false;
    renderLoopActive = false;

    const video = document.getElementById('edu-video');
    const canvas = document.getElementById('gpu-canvas');

    canvas.classList.add('hidden');

    video.classList.remove('hidden', 'webgpu-active');
    video.style.display = 'block';
    video.style.opacity = '1';
    video.style.pointerEvents = 'auto';

    // Los controles personalizados se usan también en modo nativo.
    video.controls = false;

    document.getElementById('custom-controls').classList.remove('hidden');

    if (subtitleTrack) {
        subtitleTrack.mode = 'showing';
    }

    document.getElementById('hw-text').innerText = 'Reproductor nativo';
    document.getElementById('hw-badge').style.background = 'rgba(71,85,105,.85)';

    showPlayerControls(true);

    console.log('Fallback a reproductor nativo activado');
}

/* =========================================
   API Y CATÁLOGO
========================================= */

async function apiFetch(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        credentials: "same-origin"
    });

    if (response.status === 401) {
        window.location.href = "/login";
        throw new Error("Sesión caducada");
    }

    return response;
}

async function loadData() {
    try {
        const response = await apiFetch('/api/catalogo');
        const data = await response.json();

        bibliotecasData = data.asignaturas;
        showLibraries();
        if (window.EduUI && typeof window.EduUI.onCatalogLoaded === 'function') {
            window.EduUI.onCatalogLoaded();
        }

    } catch (error) {
        console.error(error);

        document.getElementById('content-grid').innerHTML =
            '<p style="color:#fca5a5;grid-column:1/-1;text-align:center;padding:32px;" class="glass-panel">Error de conexión con el servidor académico.</p>';
    }
}

function showLibraries(clearHist = true) {
    if (clearHist) navHistory = [];
    currentFolderId = null;
    currentLibraryId = null;

    document.getElementById('view-title').innerHTML = `
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"></path>
        </svg>
        Departamentos Académicos
    `;

    document.getElementById('btn-back').classList.add('hidden');
    const lobbyEl = document.getElementById('wp-lobby-banner');
    if (lobbyEl) lobbyEl.classList.remove('hidden');
    wpRefrescarSalasLobby();

    const grid = document.getElementById('content-grid');
    grid.className = 'material-grid';
    grid.innerHTML = '';

    const departments = [
        {
            icon: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/></svg>',
            color: '#38bdf8'
        },
        {
            icon: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-12"/><path d="M7 6H5a2 2 0 0 0-2 2v1a2 2 0 0 0 2 2h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2H3"/><path d="M17 6h4M19 6v12"/></svg>',
            color: '#a78bfa'
        },
        {
            icon: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v7l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/><path d="M8 16h8"/></svg>',
            color: '#34d399'
        },
        {
            icon: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M3 18V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v13"/><path d="M3 18a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3"/><path d="M7 7h10M7 11h10"/></svg>',
            color: '#fbbf24'
        }
    ];

    bibliotecasData.forEach((asig, index) => {
        const design = departments[index % departments.length];
        const card = document.createElement('div');

        card.className = 'department-card';
        card.style.setProperty('--card-color', design.color);
        card.onclick = () => showLibraryContent(asig.id_asignatura);

        card.innerHTML = `
            <div>
                <div class="department-icon">${design.icon}</div>
                <h3>${asig.nombre}</h3>
            </div>
            <div class="department-meta">
                <span>${asig.materiales?.length || 0} materiales</span>
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/>
                </svg>
            </div>
        `;

        grid.appendChild(card);
    });
}

function showLibraryContent(libId, pushHist = true) {
    if (pushHist) navHistory.push({ type: 'libraries' });
    currentFolderId = null;
    currentLibraryId = libId;

    const asig = bibliotecasData.find(a => a.id_asignatura === libId);
    if (!asig) return;

    document.getElementById('view-title').innerText = asig.nombre;
    document.getElementById('btn-back').classList.remove('hidden');
    const lobbyEl = document.getElementById('wp-lobby-banner');
    if (lobbyEl) lobbyEl.classList.add('hidden');

    const grid = document.getElementById('content-grid');
    grid.className = 'material-grid';
    grid.innerHTML = '';

    catalogoGlobal = {};

    asig.materiales.forEach(mat => {
        catalogoGlobal[mat.id] = mat;

        const card = document.createElement('div');
        card.className = 'material-card';
        card.onclick = () => openMaterial(mat.id);

        let iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h8"/></svg>';
        
        if (mat.es_carpeta) {
            iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        } else if (mat.es_reproducible) {
            iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
        }

        card.innerHTML = `
            <div class="material-poster">
                <canvas style="display:none;width:100%;height:100%;object-fit:cover;"></canvas>
                <div class="material-poster-placeholder" style="display:flex">${iconSvg}</div>
                <div class="material-overlay"></div>
            </div>
            <div class="material-info">
                <span class="material-type">${mat.tipo}</span>
                <h3>${mat.nombre}</h3>
                <p>${mat.duracion_min ? '◷ ' + mat.duracion_min + ' min' : (mat.es_carpeta ? 'Carpeta navegable' : 'Material académico')}</p>
            </div>
        `;

        grid.appendChild(card);

        const canvasEl = card.querySelector('.material-poster canvas');
        const placeholderEl = card.querySelector('.material-poster-placeholder');

        if (window.EduImageLoader && window.EduImageLoader.loadIntoCanvas) {
            window.EduImageLoader.loadIntoCanvas(canvasEl, mat.imagen, { placeholderEl });
        } else if (mat.imagen) {
            const img = new Image();
            img.onload = () => {
                canvasEl.width = img.naturalWidth;
                canvasEl.height = img.naturalHeight;
                canvasEl.getContext('2d').drawImage(img, 0, 0);
                canvasEl.style.display = 'block';
                placeholderEl.style.display = 'none';
            };
            img.src = mat.imagen;
        }
    });
}

function toggleTemporada(id) {
    const el = document.getElementById(id);
    const icon = document.getElementById('icon-' + id);

    if (el.classList.contains('hidden')) {
        el.classList.remove('hidden');
        icon.style.transform = 'rotate(180deg)';
    } else {
        el.classList.add('hidden');
        icon.style.transform = 'rotate(0deg)';
    }
}

async function openMaterial(id) {
    const mat = catalogoGlobal[id];
    if (!mat) return;

    // 1. NUEVO: Si es una carpeta, abrir su contenido y salir
    if (mat.es_carpeta) {
        await abrirCarpeta(id, mat.nombre);
        return;
    }
    
    document.getElementById('modal-title').innerText = mat.nombre;

    const videoContainer = document.getElementById('video-container');
    const downloadBtn = document.getElementById('download-btn');
    const trackSelectors = document.getElementById('track-selectors');

    if (!mat.es_reproducible) {
        if (mat.tipo_original === "Series" || mat.tipo_original === "Season") {
            currentSeriesId = id;
            currentSeriesEpisodes = [];
            currentEpisodeId = null;
            videoContainer.classList.add('hidden');
            trackSelectors.classList.add('hidden');
            downloadBtn.classList.add('hidden');

            document.getElementById('modal-desc').innerText = "Cargando unidades temáticas...";
            document.getElementById('player-modal').style.display = 'flex';

            try {
                const resp = await apiFetch(`/api/episodios/${id}`);
                const data = await resp.json();
                currentSeriesEpisodes = data.episodios_absolutos || [];

                let html = `
                    <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;">
                        <button id="order-seasons-btn"
                            onclick="setEpisodeOrder('seasons')"
                            style="padding:9px 15px;border-radius:8px;border:1px solid var(--purple);background:rgba(139,92,246,.18);color:#c4b5fd;font-size:12px;font-weight:600;cursor:pointer;">
                            Por temporadas
                        </button>
                        <button id="order-absolute-btn"
                            onclick="setEpisodeOrder('absolute')"
                            style="padding:9px 15px;border-radius:8px;border:1px solid var(--border);background:rgba(17,26,43,.5);color:var(--muted);font-size:12px;font-weight:600;cursor:pointer;">
                            Orden absoluto
                        </button>
                    </div>
                
                    <p id="episode-order-description"
                       style="margin-bottom:12px;font-weight:600;color:var(--cyan);font-size:14px;">
                       Episodios organizados por temporadas:
                    </p>
                
                    <div id="episodes-by-season"
                         class="scroll-y-custom"
                         style="max-height:60vh;overflow-y:auto;padding-right:8px;">
                `;
                

                if (!data.temporadas || data.temporadas.length === 0) {
                    html += `
                        <p style="text-align:center;color:var(--muted);padding:16px;background:rgba(8,13,25,.3);border-radius:12px;">
                            No se encontraron lecciones.
                        </p>
                    `;
                } else {
                    data.temporadas.forEach(temp => {
                        html += `
                            <div style="border:1px solid var(--border);border-radius:12px;background:rgba(8,13,25,.4);overflow:hidden;margin-bottom:12px;">
                                <button onclick="toggleTemporada('temp-${temp.numero}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;padding:14px;background:rgba(30,41,59,.5);border:none;color:#e2e8f0;font-weight:600;cursor:pointer;text-align:left;font-size:14px;">
                                    <span>
                                        ${temp.nombre}
                                        <span style="font-size:11px;color:var(--cyan);margin-left:8px;font-weight:400;">
                                            (${temp.episodios.length} lecciones)
                                        </span>
                                    </span>
                                    <svg id="icon-temp-${temp.numero}" class="w-5 h-5" style="color:var(--cyan);transition:transform .2s;" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"></path>
                                    </svg>
                                </button>

                                <div id="temp-${temp.numero}" class="hidden" style="border-top:1px solid var(--border);">
                                    ${temp.episodios.map(ep => {
                                        catalogoGlobal[ep.id] = ep;

                                        return `
                                            <div class="episode-row" onclick="playEpisode('${ep.id}')">
                                                <div style="width:28px;height:28px;background:rgba(139,92,246,.2);color:var(--purple);border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;flex-shrink:0;">▶</div>
                                                <div style="flex:1;min-width:0;">
                                                    <p style="margin:0;font-size:13px;font-weight:500;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${ep.nombre}</p>
                                                    <p style="margin:3px 0 0;font-size:11px;color:var(--muted);">${ep.tipo} • ${ep.duracion_min} min</p>
                                                </div>
                                            </div>
                                        `;
                                    }).join('')}
                                </div>
                            </div>
                        `;
                    });
                }

                html += '</div>';

                html += `
                    <div id="episodes-absolute" class="hidden scroll-y-custom"
                         style="max-height:60vh;overflow-y:auto;padding-right:8px;">
                        ${(data.episodios_absolutos || []).map(ep => {
                            catalogoGlobal[ep.id] = ep;
                
                            return `
                                <div class="episode-row"
                                     onclick="playEpisode('${ep.id}')">
                                    <div style="width:34px;height:34px;background:rgba(6,182,212,.13);color:var(--cyan);border-radius:9px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;flex-shrink:0;">
                                        ${ep.numero_absoluto}
                                    </div>
                                    <div style="flex:1;min-width:0;">
                                        <p style="margin:0;font-size:13px;font-weight:500;color:#f1f5f9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                                            ${ep.nombre}
                                        </p>
                                        <p style="margin:3px 0 0;font-size:11px;color:var(--muted);">
                                            Episodio absoluto ${ep.numero_absoluto} • ${ep.duracion_min} min
                                        </p>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                `;
                
                document.getElementById('modal-desc').innerHTML = html;

            } catch (e) {
                document.getElementById('modal-desc').innerHTML =
                    '<p style="color:#fca5a5;background:rgba(239,68,68,.1);padding:16px;border-radius:12px;border:1px solid rgba(239,68,68,.3);">Error al cargar las unidades.</p>';
            }

            return;

        } else {
            videoContainer.classList.add('hidden');
            trackSelectors.classList.add('hidden');
            downloadBtn.classList.add('hidden');

            document.getElementById('modal-desc').innerText = mat.descripcion;
            document.getElementById('player-modal').style.display = 'flex';
        }

        return;
    }

    playEpisode(id);
}

let navHistory = [];
let currentFolderId = null;

function renderMaterialCardsGrid(items, tituloTexto) {
    document.getElementById('view-title').innerText = tituloTexto;
    document.getElementById('btn-back').classList.remove('hidden');

    const grid = document.getElementById('content-grid');
    grid.className = 'material-grid';
    grid.innerHTML = '';

    catalogoGlobal = {};

    if (!items || items.length === 0) {
        grid.innerHTML = '<p style="color:var(--muted);grid-column:1/-1;text-align:center;padding:32px;" class="glass-panel">Esta carpeta está vacía.</p>';
        return;
    }

    items.forEach(mat => {
        catalogoGlobal[mat.id] = mat;

        const card = document.createElement('div');
        card.className = 'material-card';
        card.onclick = () => openMaterial(mat.id);

        let iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h8"/></svg>';
        if (mat.es_carpeta) {
            iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        } else if (mat.es_reproducible) {
            iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
        }

        card.innerHTML = `
            <div class="material-poster">
                <canvas style="display:none;width:100%;height:100%;object-fit:cover;"></canvas>
                <div class="material-poster-placeholder" style="display:flex">${iconSvg}</div>
                <div class="material-overlay"></div>
            </div>
            <div class="material-info">
                <span class="material-type">${mat.tipo}</span>
                <h3>${mat.nombre}</h3>
                <p>${mat.duracion_min ? '◷ ' + mat.duracion_min + ' min' : (mat.es_carpeta ? 'Carpeta navegable' : 'Material académico')}</p>
            </div>
        `;

        grid.appendChild(card);

        const canvasEl = card.querySelector('.material-poster canvas');
        const placeholderEl = card.querySelector('.material-poster-placeholder');

        if (window.EduImageLoader && window.EduImageLoader.loadIntoCanvas) {
            window.EduImageLoader.loadIntoCanvas(canvasEl, mat.imagen, { placeholderEl });
        } else if (mat.imagen) {
            const img = new Image();
            img.onload = () => {
                canvasEl.width = img.naturalWidth;
                canvasEl.height = img.naturalHeight;
                canvasEl.getContext('2d').drawImage(img, 0, 0);
                canvasEl.style.display = 'block';
                placeholderEl.style.display = 'none';
            };
            img.src = mat.imagen;
        }
    });
}

function goBackNavigation() {
    if (navHistory.length > 0) {
        const prev = navHistory.pop();
        if (prev.type === 'libraries') {
            showLibraries(false);
        } else if (prev.type === 'library') {
            showLibraryContent(prev.id, false);
        } else if (prev.type === 'folder') {
            abrirCarpeta(prev.id, prev.nombre, false);
        }
        return;
    }
    showLibraries(false);
}

async function abrirCarpeta(folderId, folderNombre, pushHist = true) {
    try {
        const resp = await apiFetch(`/api/carpeta/${folderId}`);
        const data = await resp.json();
        const items = data.contenido || [];

        // Punto 4: Si la carpeta (no biblioteca) tiene un solo elemento, entrar directamente
        if (items.length === 1) {
            const unico = items[0];
            catalogoGlobal[unico.id] = unico;
            await openMaterial(unico.id);
            return;
        }

        if (pushHist) {
            if (currentFolderId) {
                navHistory.push({ type: 'folder', id: currentFolderId, nombre: document.getElementById('view-title').innerText });
            } else if (currentLibraryId) {
                navHistory.push({ type: 'library', id: currentLibraryId });
            }
        }

        currentFolderId = folderId;
        renderMaterialCardsGrid(items, folderNombre);
    } catch (e) {
        document.getElementById('content-grid').innerHTML =
            '<p style="color:#fca5a5;grid-column:1/-1;text-align:center;padding:32px;" class="glass-panel">Error al cargar el contenido de la carpeta.</p>';
    }
}

function playEpisode(id) {
    const mat = catalogoGlobal[id];
    if (!mat) return;

    currentItemId = id;
    currentEpisodeId = id;

    document.getElementById('btn-show-episodes').classList.add('hidden');
    const backSeriesBtn = document.getElementById('btn-back-to-series');
    if (backSeriesBtn) {
        if (currentSeriesId) backSeriesBtn.classList.remove('hidden');
        else backSeriesBtn.classList.add('hidden');
    }

    document.getElementById('modal-title').innerText = mat.nombre;
    //document.getElementById('video-container').classList.remove('hidden');
    document.getElementById('download-btn').classList.remove('hidden');
    
    const esAudio = mat.tipo === "Audio Académico" || mat.tipo === "Colección Musical";
    
    if (esAudio) {
        // Mostrar reproductor de audio
        document.getElementById('video-container').classList.add('hidden');
        document.getElementById('audio-container').classList.remove('hidden');
        document.getElementById('track-selectors').classList.add('hidden');
        
        const v = mat.versiones[0] || { media_source_id: id, contenedor: 'mp3', nombre_version: 'Única' };
        const streamUrl = `/api/stream/${id}/${v.media_source_id}/${v.contenedor}`;
        
        const audio = document.getElementById('edu-audio');
        audio.src = streamUrl;
        audio.load();
        audio.play().catch(e => console.log("Autoplay bloqueado:", e));
        
        document.getElementById('download-btn').href = `/api/descargar/${id}/${v.media_source_id}`;
        document.getElementById('modal-desc').innerText = catalogoGlobal[id].descripcion;
        document.getElementById('player-modal').style.display = 'flex';
        
        startReporting(id);
        return;
    }
    
    document.getElementById('video-container').classList.remove('hidden');
    document.getElementById('audio-container').classList.add('hidden');
    
    if (mat.versiones && mat.versiones.length > 1) {
        let versionesHTML = `
            <p style="margin-bottom:12px;font-weight:600;color:var(--cyan);font-size:14px;">
                Selecciona la versión del material:
            </p>
            <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px;">
        `;

        mat.versiones.forEach((v, idx) => {
            const esNativo = v.contenedor === 'mp4' || v.contenedor === 'webm';

            versionesHTML += `
                <button onclick="seleccionarVersion('${id}','${v.media_source_id}','${v.contenedor}','${v.nombre_version}')" style="width:100%;text-align:left;padding:10px 14px;border-radius:8px;border:1px solid ${esNativo ? 'rgba(52,211,153,.4)' : 'var(--border)'};background:${esNativo ? 'rgba(52,211,153,.1)' : 'rgba(17,26,43,.5)'};color:${esNativo ? '#6ee7b7' : '#cbd5e1'};cursor:pointer;display:flex;justify-content:space-between;align-items:center;transition:background .2s;">
                    <span style="font-size:13px;font-weight:500;">${v.nombre_version}</span>
                    <span style="font-size:11px;">${esNativo ? '✅ Web' : '⚠️ Descarga'}</span>
                </button>
            `;

            if (idx === 0) {
                document.getElementById('download-btn').href =
                    `/api/descargar/${id}/${v.media_source_id}`;
            }
        });

        document.getElementById('modal-desc').innerHTML =
            versionesHTML + `</div><p style="line-height:1.8;">${mat.descripcion}</p>`;

        document.getElementById('player-modal').style.display = 'flex';
        return;
    }

    const v = mat.versiones[0] || {
        media_source_id: id,
        contenedor: 'mp4',
        nombre_version: 'Única'
    };

    iniciarReproduccion(id, v.media_source_id, v.contenedor, v.nombre_version);
}

/* =========================================
   INICIO DE REPRODUCCIÓN
========================================= */

function iniciarReproduccion(itemId, mediaSourceId, contenedor, versionNombre, audioIndex = null) {
    currentMediaSourceId = mediaSourceId;
    currentContenedor = contenedor;
    currentAudioIndex = audioIndex;
    configurarVersionSelector(itemId, mediaSourceId);

    document.getElementById('download-btn').href =
        `/api/descargar/${itemId}/${mediaSourceId}`;

    const video = document.getElementById('edu-video');
    const canvas = document.getElementById('gpu-canvas');
    const savedTime = video.currentTime || 0;

    clearTimeout(controlsHideTimer);
    video.pause();
    video.src = "";
    video.innerHTML = '';

    video.classList.remove('hidden', 'webgpu-active');
    video.style.display = 'block';
    video.style.opacity = '1';
    video.style.pointerEvents = 'auto';
    video.controls = false;

    canvas.classList.add('hidden');

    // Activar los controles personalizados para ambos motores.
    document.getElementById('custom-controls').classList.remove('hidden');
    videoContainer.classList.remove('ui-hidden', 'is-paused');

    document.getElementById('hw-badge').classList.remove('hidden');
    document.getElementById('hw-text').innerText = 'Preparando reproductor';
    document.getElementById('hw-badge').style.background = 'rgba(71,85,105,.85)';

    showPlayerControls(true);
    updatePlayButton();

    configurarSelectores(itemId, mediaSourceId);

    let streamUrl = `/api/stream/${itemId}/${mediaSourceId}/${contenedor}`;

    if (audioIndex) {
        streamUrl += `?audio_index=${audioIndex}`;
    }

    video.src = streamUrl;

    document.getElementById('modal-desc').innerText =
        catalogoGlobal[itemId].descripcion;

    document.getElementById('player-modal').style.display = 'flex';

    if (useWebGPU) {
        video.onplaying = null;
        video.onseeked = null;

        video.onplaying = () => {
            if (!useWebGPU) return;

            try {
                if (!video.requestVideoFrameCallback) {
                    fallbackToNative();
                    return;
                }

                video.classList.add('webgpu-active');
                video.style.display = 'block';
                video.style.opacity = '0';

                canvas.style.display = 'block';
                canvas.classList.remove('hidden');

                document.getElementById('custom-controls').classList.remove('hidden');

                document.getElementById('hw-text').innerText = 'WebGPU Activo';
                document.getElementById('hw-badge').style.background = 'rgba(6,182,212,.82)';

                showPlayerControls(true);

                if (useWebGPU) {
                    startRenderLoop();
                }

            } catch (e) {
                console.error('Error activando WebGPU:', e);
                fallbackToNative();
            }
        };

        video.onseeked = () => {
            if (useWebGPU) drawFrame();
        };

    } else {
        fallbackToNative();
    }

    video.load();

    video.addEventListener('loadedmetadata', () => {
        if (!window.__wpApplyingSeek && savedTime > 0 && savedTime < video.duration) {
            video.currentTime = savedTime;
        }

        video.play().catch(e => console.log("Autoplay:", e));
        startReporting(itemId);
        updateTimeDisplay();
    }, { once: true });
}

/* =========================================
   SELECTORES DE PISTAS
========================================= */

function configurarSelectores(itemId, mediaSourceId) {
    const mat = catalogoGlobal[itemId];
    const version=(mat.versiones||[]).find(v=>v.media_source_id===mediaSourceId);

    const trackSelectors = document.getElementById('track-selectors');
    const audioSelect = document.getElementById('audio-select');
    const subtitleSelect = document.getElementById('subtitle-select');

    audioSelect.innerHTML = '<option value="default">Predeterminada</option>';
    subtitleSelect.innerHTML = '<option value="none">Desactivados</option>';

    if (version) {
        trackSelectors.classList.remove('hidden');

        version.audio_streams.forEach(audio => {
            const option = document.createElement('option');

            option.value = audio.index;
            option.textContent =
                `${audio.titulo} (${audio.idioma.toUpperCase()}) - ${audio.codec}`;

            if (
                currentAudioIndex &&
                String(audio.index) === String(currentAudioIndex)
            ) {
                option.selected = true;
            }

            audioSelect.appendChild(option);
        });

        version.subtitle_streams.forEach(sub => {
            const option = document.createElement('option');

            option.value = sub.index;
            option.textContent =
                `${sub.titulo} (${sub.idioma.toUpperCase()}) ${sub.es_forzado ? '[Forzado]' : ''}`;

            subtitleSelect.appendChild(option);
        });

        audioSelect.onchange = () =>
            cambiarPistaAudio(itemId, mediaSourceId, currentContenedor, audioSelect.value);

        subtitleSelect.onchange = () =>
            cambiarPistaSubtitulo(itemId, mediaSourceId, subtitleSelect.value);

    } else {
        trackSelectors.classList.add('hidden');
    }
}

function cambiarPistaSubtitulo(itemId, mediaSourceId, subIndex) {
    const video = document.getElementById('edu-video');

    video.querySelectorAll('track').forEach(t => t.remove());
    subtitleTrack = null;

    if (subtitleCtx && subtitleCanvas.width) {
        subtitleCtx.clearRect(
            0,
            0,
            subtitleCanvas.width,
            subtitleCanvas.height
        );

        actualizarTexturaSubtitulos();
    }

    if (subIndex === 'none') return;

    const track = document.createElement('track');

    track.kind = 'subtitles';
    track.srclang = 'es';
    track.label = 'Subtítulos seleccionados';
    track.src = `/api/subtitulo/${itemId}/${mediaSourceId}/${subIndex}`;

    track.addEventListener('load', () => {
        if (useWebGPU) {
            configurarSubtitulos(track);
        } else {
            track.track.mode = 'showing';
        }
    }, { once: true });

    video.appendChild(track);
    track.track.mode = useWebGPU ? 'hidden' : 'showing';
}

function cambiarPistaAudio(itemId, mediaSourceId, contenedor, audioIndex) {
    currentAudioIndex = (audioIndex === 'default') ? null : audioIndex;

    iniciarReproduccion(
        itemId,
        mediaSourceId,
        contenedor,
        "Recargando stream...",
        currentAudioIndex
    );
}

/* =========================================
   INFORMES DE REPRODUCCIÓN
========================================= */

function startReporting(itemId) {
    if (reportInterval) clearInterval(reportInterval);

    const video = document.getElementById('edu-video');
    const mat = catalogoGlobal[itemId];

    const version = mat.versiones.find(
        v => v.media_source_id === currentMediaSourceId
    );

    const payloadBase = {
        ItemId: itemId,
        PlaySessionId: "edusafe-session-" + Date.now(),
        MediaSourceId: currentMediaSourceId,
        CanSeek: true,
        PositionTicks: 0
    };

    apiFetch('/api/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            ...payloadBase,
            Event: 'start'
        })
    });

    reportInterval = setInterval(() => {
        if (!video.paused && !video.ended) {
            const ticks = Math.floor(video.currentTime * 10000000);

            apiFetch('/api/report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...payloadBase,
                    Event: 'timeupdate',
                    PositionTicks: ticks
                })
            });
        }
    }, 10000);

    video.onpause = () => {
        apiFetch('/api/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...payloadBase,
                Event: 'pause',
                PositionTicks: Math.floor(video.currentTime * 10000000)
            })
        });
    };

    video.onplay = () => {
        apiFetch('/api/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...payloadBase,
                Event: 'unpause',
                PositionTicks: Math.floor(video.currentTime * 10000000)
            })
        });
    };
}

/* =========================================
   CERRAR REPRODUCTOR
========================================= */

function closeModal() {
    if (typeof wpRoomId !== 'undefined' && wpRoomId) { window.wpModalCerradoPorUsuario = true; }
    const video = document.getElementById('edu-video');
    const audio = document.getElementById('edu-audio');

    clearTimeout(controlsHideTimer);

    if (reportInterval) {
        clearInterval(reportInterval);
        reportInterval = null;

        apiFetch('/api/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                Event: 'stop',
                ItemId: currentItemId,
                PositionTicks: Math.floor(video.currentTime * 10000000)
            })
        });
    }

    video.pause();
    video.src = "";
    audio.pause();
    audio.src = "";
    video.onplaying = null;
    video.onseeked = null;

    videoContainer.classList.remove('ui-hidden', 'is-paused');

    if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
    }

    document.getElementById('player-modal').style.display = 'none';
}

/* =========================================
   DISEÑO DEL REPRODUCTOR: CHAT Y CABECERA
   ========================================= */

function updatePlayerLayoutControls() {
    const shell = document.querySelector('.player-shell');
    const body = document.querySelector('.player-body');
    const panel = document.getElementById('wp-player-chat');

    if (!shell || !body || !panel) return;

    const chatAvailable = !panel.classList.contains('hidden');
    const chatOpen = chatAvailable && !shell.classList.contains('chat-collapsed');
    const headerCollapsed = shell.classList.contains('header-collapsed');

    // El espacio lateral solo existe cuando el chat está realmente visible.
    body.classList.toggle('chat-open', chatOpen);

    document.querySelectorAll('[data-player-action="toggle-chat"]').forEach(button => {
        const label = button.querySelector('.player-toggle-label');
        button.disabled = !chatAvailable;
        button.setAttribute('aria-pressed', String(chatOpen));
        button.setAttribute(
            'aria-label',
            chatAvailable
                ? (chatOpen ? 'Ocultar el panel de chat' : 'Mostrar el panel de chat')
                : 'Chat de Watch Party no disponible'
        );
        button.title = chatAvailable
            ? (chatOpen ? 'Ocultar el panel de chat' : 'Mostrar el panel de chat')
            : 'El chat solo está disponible durante una Watch Party';
        if (label) label.textContent = chatAvailable
            ? (chatOpen ? 'Ocultar chat' : 'Mostrar chat')
            : 'Chat';
    });

    document.querySelectorAll('[data-player-action="toggle-header"]').forEach(button => {
        const label = button.querySelector('.player-toggle-label');
        const isRestore = button.dataset.playerHeaderMode === 'restore';
        button.setAttribute('aria-pressed', String(headerCollapsed));
        button.setAttribute('aria-label', headerCollapsed ? 'Mostrar la barra superior' : 'Ocultar la barra superior');
        button.title = headerCollapsed ? 'Mostrar la barra superior' : 'Ocultar la barra superior';
        if (label) {
            label.textContent = isRestore
                ? 'Mostrar barra'
                : (headerCollapsed ? 'Mostrar barra' : 'Ocultar barra');
        }
    });
}

function togglePlayerChat() {
    const shell = document.querySelector('.player-shell');
    const panel = document.getElementById('wp-player-chat');
    if (!shell || !panel || panel.classList.contains('hidden')) return;

    const chatOpen = !shell.classList.contains('chat-collapsed');
    shell.classList.toggle('chat-collapsed', chatOpen);
    updatePlayerLayoutControls();
}

function togglePlayerHeader() {
    const shell = document.querySelector('.player-shell');
    if (!shell) return;
    shell.classList.toggle('header-collapsed');
    updatePlayerLayoutControls();
}

document.addEventListener('click', event => {
    const control = event.target.closest('[data-player-action]');
    if (!control) return;

    const action = control.dataset.playerAction;
    if (action === 'toggle-chat') togglePlayerChat();
    else if (action === 'toggle-header') togglePlayerHeader();
    else if (action === 'close') closeModal();
});

const wpPlayerChatPanel = document.getElementById('wp-player-chat');
if (wpPlayerChatPanel && window.MutationObserver) {
    new MutationObserver(updatePlayerLayoutControls).observe(
        wpPlayerChatPanel,
        { attributes: true, attributeFilter: ['class'] }
    );
}
updatePlayerLayoutControls();

// Inicialización

initWebGPU().then(supported => {
    useWebGPU = supported;
    console.log(
        supported
            ? 'WebGPU disponible.'
            : 'WebGPU no disponible. Se utilizará el reproductor nativo.'
    );
});

async function loadUserInitial() {
    try {
        const response = await apiFetch('/api/me');
        if (!response.ok) throw new Error('No se pudo obtener el usuario');

        const data = await response.json();
        const username = (data.username || 'Usuario').trim();
        wpCurrentUserId = data.user_id || null;

        const avatar = document.getElementById('user-avatar');
        avatar.textContent = username
            ? Array.from(username)[0].toLocaleUpperCase('es')
            : '?';

        avatar.title = username;
    } catch (error) {
        console.error('Error obteniendo el usuario:', error);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    loadData();
    loadUserInitial();
});

function seleccionarVersion(itemId, mediaSourceId, contenedor, nombreVersion) {
    document.getElementById('download-btn').href =
        `/api/descargar/${itemId}/${mediaSourceId}`;

    iniciarReproduccion(
        itemId,
        mediaSourceId,
        contenedor,
        nombreVersion
    );
}

function setEpisodeOrder(mode) {
    const seasons = document.getElementById('episodes-by-season');
    const absolute = document.getElementById('episodes-absolute');
    const seasonsBtn = document.getElementById('order-seasons-btn');
    const absoluteBtn = document.getElementById('order-absolute-btn');
    const description = document.getElementById('episode-order-description');

    if (!seasons || !absolute) return;

    const activeStyle = `
        border:1px solid var(--purple);
        background:rgba(139,92,246,.18);
        color:#c4b5fd;
    `;

    const inactiveStyle = `
        border:1px solid var(--border);
        background:rgba(17,26,43,.5);
        color:var(--muted);
    `;

    if (mode === 'absolute') {
        seasons.classList.add('hidden');
        absolute.classList.remove('hidden');

        absoluteBtn.style.cssText += activeStyle;
        seasonsBtn.style.cssText += inactiveStyle;

        description.textContent = 'Todos los episodios en orden absoluto:';
    } else {
        absolute.classList.add('hidden');
        seasons.classList.remove('hidden');

        seasonsBtn.style.cssText += activeStyle;
        absoluteBtn.style.cssText += inactiveStyle;

        description.textContent = 'Episodios organizados por temporadas:';
    }
}
function configurarVersionSelector(itemId, mediaSourceId) {
    const selectorContainer = document.getElementById('version-selector');
    const selector = document.getElementById('version-select');
    const mat = catalogoGlobal[itemId];

    selector.innerHTML = '';

    const versiones = mat?.versiones || [];

    if (versiones.length <= 1) {
        selectorContainer.classList.add('hidden');
        return;
    }

    versiones.forEach(version => {
        const option = document.createElement('option');
        option.value = version.media_source_id;
        option.textContent = version.nombre_version;
        option.selected = version.media_source_id === mediaSourceId;
        selector.appendChild(option);
    });

    selectorContainer.classList.remove('hidden');

    selector.onchange = () => {
        const version = versiones.find(
            v => v.media_source_id === selector.value
        );

        if (!version) return;

        iniciarReproduccion(
            itemId,
            version.media_source_id,
            version.contenedor,
            version.nombre_version
        );
    };
}
function mostrarEpisodiosSerie() {
    if (!currentSeriesEpisodes.length) return;

    const episodios = [...currentSeriesEpisodes];

    // Colocar primero el episodio que acaba de terminar.
    episodios.sort((a, b) => {
        if (a.id === currentEpisodeId) return -1;
        if (b.id === currentEpisodeId) return 1;

        return a.numero_absoluto - b.numero_absoluto;
    });

    let html = `
        <p style="margin-bottom:14px;font-weight:600;color:var(--cyan);font-size:14px;">
            Episodios de la serie
        </p>
        <div class="scroll-y-custom" style="max-height:60vh;overflow-y:auto;padding-right:8px;">
    `;

    episodios.forEach(ep => {
        const actual = ep.id === currentEpisodeId;

        html += `
            <div class="episode-row"
                 onclick="playEpisode('${ep.id}')"
                 style="${actual ? 'background:rgba(6,182,212,.12);border-left:3px solid var(--cyan);' : ''}">
                <div style="width:34px;height:34px;background:${actual ? 'rgba(6,182,212,.2)' : 'rgba(139,92,246,.2)'};color:${actual ? 'var(--cyan)' : 'var(--purple)'};border-radius:9px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;flex-shrink:0;">
                    ${ep.numero_absoluto}
                </div>
                <div style="flex:1;min-width:0;">
                    <p style="margin:0;font-size:13px;font-weight:600;color:#f1f5f9;">
                        ${ep.nombre}
                        ${actual ? '<span style="color:var(--cyan);font-size:10px;"> · RECIÉN VISTO</span>' : ''}
                    </p>
                    <p style="margin:3px 0 0;font-size:11px;color:var(--muted);">
                        Episodio absoluto ${ep.numero_absoluto} · ${ep.duracion_min} min
                    </p>
                </div>
            </div>
        `;
    });

    html += '</div>';

    document.getElementById('modal-desc').innerHTML = html;
    document.getElementById('btn-show-episodes').classList.add('hidden');

    document.getElementById('modal-desc').scrollIntoView({
        behavior: 'smooth',
        block: 'nearest'
    });
}

function volverAEpisodios() {
    const video = document.getElementById('edu-video');
    const audio = document.getElementById('edu-audio');

    clearTimeout(controlsHideTimer);

    if (reportInterval) {
        clearInterval(reportInterval);
        reportInterval = null;

        if (currentItemId) {
            apiFetch('/api/report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    Event: 'stop',
                    ItemId: currentItemId,
                    PositionTicks: Math.floor((video.currentTime || 0) * 10000000)
                })
            }).catch(() => {});
        }
    }

    video.pause();
    video.src = "";
    audio.pause();
    audio.src = "";
    video.onplaying = null;
    video.onseeked = null;

    document.getElementById('video-container').classList.add('hidden');
    document.getElementById('audio-container').classList.add('hidden');
    document.getElementById('track-selectors').classList.add('hidden');
    document.getElementById('version-selector').classList.add('hidden');
    document.getElementById('download-btn').classList.add('hidden');
    document.getElementById('btn-back-to-series').classList.add('hidden');

    if (currentSeriesId && currentSeriesEpisodes.length > 0) {
        mostrarEpisodiosSerie();
    }
}













/* =========================================
   WATCH PARTY CLIENTE (TAMANO ORIGINAL + CUENTA ATRAS + TOAST)
========================================= */
let wpRoomId = null;
let wpHostUser = null;
let wpPollTimer = null;
let wpLobbyTimer = null;
let wpCountdownTimer = null;
let wpToastTimer = null;
let wpSuppressSync = false;
let wpLastMsgCount = 0;
let wpLastMessageId = null;
let wpLastMsgSignature = "";
let wpLastRoomsSignature = "";
let wpLastActionId = null;
let wpLastSeekSeq = 0;
let wpCurrentUsername = null;
let wpCurrentUserId = null;
let wpControlMode = 'host';
let wpLoadedRoomItemId = null;
let wpLastSeenRoomMediaId = null;
let wpCountdownStartedForMedia = null;
window.__wpApplyingSeek = false;
window.wpModalCerradoPorUsuario = false;

function wpMostrarToast(texto) {
    const el = document.getElementById("wp-action-toast");
    if (!el || !texto) return;
    el.textContent = texto;
    el.classList.remove("hidden");
    if (wpToastTimer) clearTimeout(wpToastTimer);
    wpToastTimer = setTimeout(() => {
        el.classList.add("hidden");
    }, 3500);
}

function wpFormatearSeg(seg) {
    const s = Math.max(0, Math.floor(Number(seg || 0)));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
}

async function wpGetUsername() {
    if (wpCurrentUsername) return wpCurrentUsername;
    try {
        const r = await apiFetch('/api/me');
        if (r.ok) {
            const d = await r.json();
            wpCurrentUsername = d.username || null;
        }
    } catch (_) {}
    return wpCurrentUsername;
}

function wpSoyCreador() {
    return Boolean(wpRoomId && wpHostUser && wpCurrentUsername && wpHostUser === wpCurrentUsername);
}

function _wpCurrentMediaPayload() {
    if (!currentItemId) return null;
    const mat = catalogoGlobal[currentItemId] || {};
    return {
        item_id: currentItemId,
        media_source_id: currentMediaSourceId || currentItemId,
        contenedor: currentContenedor || "mp4",
        audio_index: currentAudioIndex || null,
        nombre: mat.nombre || document.getElementById("modal-title")?.innerText || "Material",
    };
}

async function wpEnviarAccion(action, extra = {}) {
    if (!wpRoomId || wpSuppressSync) return;
    try {
        const resp = await apiFetch(`/api/watchparty/${wpRoomId}/accion`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, ...extra }),
        });
        if (resp.ok) {
            const data = await resp.json();
            if (data.seek_seq) wpLastSeekSeq = data.seek_seq;
            if (data.last_action && data.last_action.user === wpCurrentUsername && action !== 'chat') {
                // La acción que acabamos de enviar ya está aplicada localmente.
                wpLastActionId = data.last_action.id;
            }
        }
    } catch (e) {
        console.warn("Error enviando acción Watch Party:", e);
    }
}

function wpIniciarCuentaAtras(segundos = 5, alTerminar = null, textoEstado = "Cargando vídeo en pausa para todos...") {
    if (wpCountdownTimer) {
        clearInterval(wpCountdownTimer);
        wpCountdownTimer = null;
    }
    const overlay = document.getElementById("wp-countdown-overlay");
    const numEl = document.getElementById("wp-countdown-number");
    const txtEl = document.getElementById("wp-countdown-text");
    const video = document.getElementById("edu-video");

    if (video && !video.paused) {
        wpSuppressSync = true;
        video.pause();
        setTimeout(() => { wpSuppressSync = false; }, 350);
    }

    let restante = segundos;
    if (overlay) overlay.classList.remove("hidden");
    if (numEl) numEl.textContent = String(restante);
    if (txtEl) txtEl.textContent = textoEstado;

    wpCountdownTimer = setInterval(() => {
        restante -= 1;
        if (restante > 0) {
            if (numEl) numEl.textContent = String(restante);
        } else {
            clearInterval(wpCountdownTimer);
            wpCountdownTimer = null;
            if (overlay) overlay.classList.add("hidden");
            if (typeof alTerminar === "function") alTerminar();
        }
    }, 1000);
}

async function wpRefrescarSalasLobby() {
    const listEl = document.getElementById("wp-active-rooms-list");
    const countEl = document.getElementById("wp-lobby-count");
    if (!listEl) return;

    await wpGetUsername();

    try {
        const resp = await apiFetch("/api/watchparty/salas");
        if (!resp.ok) return;
        const data = await resp.json();
        const salas = data.salas || [];

        const sig = JSON.stringify(salas.map(s => [s.room_id, s.host_user, s.media?.item_id, s.media?.nombre, s.is_playing, (s.participants || []).length]));
        if (sig === wpLastRoomsSignature) return;
        wpLastRoomsSignature = sig;

        if (countEl) {
            countEl.textContent = salas.length === 0
                ? "No hay salas creadas ahora mismo"
                : `${salas.length} sala(s) activa(s)`;
        }

        if (salas.length === 0) {
            listEl.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:6px 2px;">Crea una sala o abre un material y pulsa <strong>+ Crear sala</strong> para elegir qué se ve.</div>`;
            return;
        }

        listEl.innerHTML = salas.map(s => {
            const titulo = s.media?.nombre || "Sala de espera (eligiendo contenido...)";
            const estadoTxt = s.media?.item_id ? (s.is_playing ? "▶ Reproduciendo" : "⏸ En pausa") : "⏳ En espera";
            const esMia = wpCurrentUsername && s.host_user === wpCurrentUsername;
            const borrarBtn = esMia
                ? `<button type="button" onclick="wpBorrarSala('${s.room_id}')" style="padding:7px 10px;border-radius:8px;border:1px solid rgba(248,113,113,.35);background:rgba(239,68,68,.14);color:#fca5a5;font-size:12px;font-weight:600;cursor:pointer;flex-shrink:0;">Borrar</button>`
                : "";
            return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:rgba(8,13,25,.55);">
                    <div style="min-width:0;">
                        <div style="font-size:13px;font-weight:600;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${titulo}</div>
                        <div style="font-size:11px;color:var(--muted);margin-top:2px;">
                            Creador: <strong style="color:var(--cyan);">${s.host_user}</strong> · ${estadoTxt} · Código: <code>${s.room_id}</code>
                        </div>
                    </div>
                    <div style="display:flex;gap:6px;flex-shrink:0;">
                        <button type="button" onclick="wpUnirseSala('${s.room_id}')" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(103,232,249,.4);background:rgba(6,182,212,.16);color:var(--cyan);font-size:12px;font-weight:600;cursor:pointer;">Unirse</button>
                        ${borrarBtn}
                    </div>
                </div>
            `;
        }).join("");
    } catch (e) {
        console.warn("Error cargando salas de Watch Party:", e);
    }
}

async function wpBorrarSala(roomId) {
    if (!roomId) return;
    try {
        const resp = await apiFetch(`/api/watchparty/${roomId}`, { method: "DELETE" });
        if (resp.ok) {
            if (wpRoomId === roomId) wpSalirSala();
            wpLastRoomsSignature = "";
            await wpRefrescarSalasLobby();
        }
    } catch (e) {
        console.warn("Error borrando sala:", e);
    }
}

async function wpCrearSalaDesdeLobby() {
    await wpCrearSala();
    wpLastRoomsSignature = "";
    wpRefrescarSalasLobby();
}

function wpUnirseDesdeLobby() {
    const inp = document.getElementById("wp-lobby-code-input");
    const code = (inp ? inp.value : "").trim();
    if (!code) return;
    wpUnirseSala(code);
}

async function wpCrearSala() {
    await wpGetUsername();
    try {
        const video = document.getElementById("edu-video");
        const media = _wpCurrentMediaPayload();
        const resp = await apiFetch("/api/watchparty/crear", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                media,
                position_sec: video ? (video.currentTime || 0) : 0,
                is_playing: false,
                control_mode: window.EduUI?.settings?.watchpartyControl || 'host',
            }),
        });
        if (!resp.ok) return;
        const data = await resp.json();
        wpActivarSalaUI(data.room_id, data.host_user);
        wpAplicarEstadoSala(data);
    } catch (e) {
        console.error("Error creando sala Watch Party:", e);
    }
}

async function wpUnirseSala(codigoManual) {
    await wpGetUsername();
    const code = (codigoManual || "").trim().toUpperCase();
    if (!code) return;
    wpLoadedRoomItemId = null;
    wpCountdownStartedForMedia = null;
    wpLastSeekSeq = 0;
    window.wpModalCerradoPorUsuario = false;
    wpActivarSalaUI(code, null);
    await wpSincronizarAhora();
}

function wpSalirSala() {
    const roomIdToLeave = wpRoomId;
    if (roomIdToLeave) {
        fetch(`/api/watchparty/${roomIdToLeave}/salir`, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: "{}",
        }).catch(() => {});
    }
    wpRoomId = null;
    wpHostUser = null;
    wpLoadedRoomItemId = null;
    wpLastSeenRoomMediaId = null;
    wpCountdownStartedForMedia = null;
    wpLastActionId = null;
    wpLastSeekSeq = 0;
    wpLastMsgCount = 0;
    wpLastMessageId = null;
    wpLastMsgSignature = "";
    wpControlMode = 'host';
    window.wpModalCerradoPorUsuario = false;
    if (wpPollTimer) {
        clearInterval(wpPollTimer);
        wpPollTimer = null;
    }
    if (wpCountdownTimer) {
        clearInterval(wpCountdownTimer);
        wpCountdownTimer = null;
    }
    const overlay = document.getElementById("wp-countdown-overlay");
    if (overlay) overlay.classList.add("hidden");
    const chatBox = document.getElementById("wp-player-chat");
    if (chatBox) chatBox.classList.add("hidden");
    const waitRoom = document.getElementById("wp-waiting-room");
    if (waitRoom) waitRoom.classList.add("hidden");
    wpLastRoomsSignature = "";
    wpRefrescarSalasLobby();
}

function wpActivarSalaUI(roomId, hostUser) {
    wpRoomId = roomId;
    if (hostUser) wpHostUser = hostUser;

    const codeSpan = document.getElementById("wp-chat-room-code");
    if (codeSpan) codeSpan.textContent = roomId;
    const waitCode = document.getElementById("wp-wait-code");
    if (waitCode) waitCode.textContent = roomId;

    if (wpPollTimer) clearInterval(wpPollTimer);
    wpPollTimer = setInterval(wpSincronizarAhora, 2000);
}

function wpRenderChatSiHayCambios(messages) {
    if (!Array.isArray(messages)) return;
    const lastId = messages.length ? messages[messages.length - 1].id : null;
    const sig = `${messages.length}|${lastId ?? ""}`;
    if (sig === wpLastMsgSignature) return;
    const previousSignature = wpLastMsgSignature;
    wpLastMsgSignature = sig;
    wpLastMsgCount = messages.length;
    wpLastMessageId = lastId;

    const chatEl = document.getElementById("wp-chat-messages");
    const waitChatEl = document.getElementById("wp-wait-chat-messages");

    const render = (container) => {
        if (!container) return;
        container.replaceChildren();
        messages.forEach(message => {
            const row = document.createElement("div");
            const kind = message.kind || "text";
            const classes = ["chat-message"];
            if (kind === "ia") classes.push("ia-reply");
            else if (kind === "ia-ask") classes.push("ia-ask");
            else if (message.user === wpCurrentUsername) classes.push("mine");
            row.className = classes.join(" ");

            const avatar = document.createElement("div");
            avatar.className = "avatar";
            if (kind === "ia") {
                avatar.textContent = "🤖";
                avatar.style.background = "linear-gradient(145deg,#22d3ee,#0891b2)";
            } else {
                const firstChar = (message.user || "?").trim().charAt(0) || "?";
                avatar.textContent = firstChar.toLocaleUpperCase("es");
            }

            const body = document.createElement("div");
            body.className = "chat-message-body";

            const meta = document.createElement("div");
            meta.className = "chat-message-meta";
            const user = document.createElement("strong");
            user.textContent = message.user || "Usuario";
            const time = document.createElement("time");
            time.textContent = new Date(Number(message.ts || 0) * 1000)
                .toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
            meta.append(user, time);

            const text = document.createElement("p");
            text.className = "chat-message-text";
            text.textContent = message.text || "";

            body.append(meta, text);
            row.append(avatar, body);
            container.appendChild(row);
        });
        container.scrollTop = container.scrollHeight;
    };

    render(chatEl);
    render(waitChatEl);

    if (previousSignature && messages.length) {
        const latest = messages[messages.length - 1];
        if (
            latest.user !== wpCurrentUsername &&
            latest.kind !== "reaction" &&
            latest.kind !== "ia" &&
            latest.kind !== "ia-ask"
        ) {
            window.EduUI?.playNotificationSound?.("message");
            wpMostrarToast(`${latest.user}: ${latest.text}`);
            if (
                window.EduUI?.settings?.desktop &&
                "Notification" in window &&
                Notification.permission === "granted"
            ) {
                window.EduUI?.showDeviceNotification?.(`${latest.user} · Watch Party`, {
                    body: latest.text,
                    tag: `edusafe-wp-${latest.id}`,
                    data: { url: "/?view=watchparty" },
                });
            }
        }
    }
}

function wpProcesarAccionRemota(lastAction, video) {
    if (!lastAction || !lastAction.id || lastAction.id === wpLastActionId) return;
    wpLastActionId = lastAction.id;

    const actor = lastAction.user || "Alguien";
    const posStr = wpFormatearSeg(lastAction.position_sec);

    if (lastAction.type === "pause") {
        wpMostrarToast(`⏸ ${actor} paró la reproducción (${posStr})`);
        if (video && !video.paused && actor !== wpCurrentUsername) {
            wpSuppressSync = true;
            video.pause();
            setTimeout(() => { wpSuppressSync = false; }, 350);
        }
    } else if (lastAction.type === "play") {
        wpMostrarToast(`▶ ${actor} reanudó la reproducción (${posStr})`);
        if (video && video.paused && !wpCountdownTimer && actor !== wpCurrentUsername) {
            wpSuppressSync = true;
            video.play().catch(() => {});
            setTimeout(() => { wpSuppressSync = false; }, 350);
        }
    } else if (lastAction.type === "adelantó" || lastAction.type === "atrasó" || lastAction.type === "seek") {
        const verb = lastAction.type === "seek" ? "movió la reproducción" : lastAction.type;
        wpMostrarToast(`⏩ ${actor} ${verb} hasta ${posStr}`);
        if (video) {
            wpSuppressSync = true;
            window.__wpApplyingSeek = true;
            const shouldResume = lastAction.resume !== false;
            try { video.currentTime = Math.max(0, Number(lastAction.position_sec || 0)); } catch (_) {}
            wpIniciarCuentaAtras(2, () => {
                window.__wpApplyingSeek = false;
                wpSuppressSync = false;
                if (shouldResume) video.play().catch(() => {});
            }, `Movido a ${posStr} · Ajustando para todos...`);
        }
    } else if (lastAction.type === "reaction") {
        wpMostrarToast(`${lastAction.emoji || "✨"} ${actor} reaccionó (${lastAction.label || "Reacción"})`);
    } else if (lastAction.type === "media") {
        wpMostrarToast(`🎬 ${actor} puso "${lastAction.title || "un vídeo"}"`);
    }
}

function wpAplicarEstadoSala(state) {
    if (!state || !wpRoomId) return;
    wpHostUser = state.host_user || wpHostUser;
    wpControlMode = state.control_mode || 'host';

    const waitHost = document.getElementById("wp-wait-host");
    if (waitHost) waitHost.textContent = wpHostUser || "-";
    const waitParts = document.getElementById("wp-wait-participants");
    if (waitParts) {
        waitParts.textContent = (state.participants && state.participants.length)
            ? state.participants.join(", ")
            : "-";
    }

    const presence = document.getElementById("wp-participant-list");
    if (presence) {
        const participants = Array.isArray(state.participant_details) ? state.participant_details : [];
        presence.replaceChildren();
        participants.forEach(participant => {
            const avatar = document.createElement('span');
            avatar.className = `presence-avatar${participant.is_host ? ' host' : ''}`;
            avatar.textContent = Array.from(participant.user || '?')[0]?.toUpperCase() || '?';
            avatar.title = participant.is_host ? `${participant.user} · anfitrión` : participant.user;
            presence.appendChild(avatar);
        });
    }

    const syncStatus = document.getElementById("wp-sync-status");
    if (syncStatus) {
        syncStatus.classList.remove('hidden');
        syncStatus.lastChild.textContent = state.is_playing ? ' En directo' : ' Sincronizado';
    }

    wpRenderChatSiHayCambios(state.messages);

    const media = state.media;
    const video = document.getElementById("edu-video");
    const waitRoom = document.getElementById("wp-waiting-room");
    const chatBox = document.getElementById("wp-player-chat");

    if (!media || !media.item_id) {
        wpLoadedRoomItemId = null;
        if (chatBox) chatBox.classList.add("hidden");
        if (waitRoom) waitRoom.classList.remove("hidden");
        const sub = document.getElementById("wp-waiting-subtitle");
        if (sub) {
            sub.textContent = wpSoyCreador()
                ? "Eres el creador: abre o elige un vídeo para empezar."
                : `Esperando a que ${state.host_user} elija qué ver...`;
        }
        return;
    }

    if (waitRoom) waitRoom.classList.add("hidden");
    if (!video) return;

    const roomMediaId = media.item_id;
    if (wpLastSeenRoomMediaId && wpLastSeenRoomMediaId !== roomMediaId) {
        window.wpModalCerradoPorUsuario = false;
        wpLoadedRoomItemId = null;
        wpCountdownStartedForMedia = null;
    }
    wpLastSeenRoomMediaId = roomMediaId;

    if (wpLoadedRoomItemId !== roomMediaId) {
        wpLoadedRoomItemId = roomMediaId;
        wpSuppressSync = true;
        window.__wpApplyingSeek = true;

        if (!catalogoGlobal[roomMediaId]) {
            catalogoGlobal[roomMediaId] = {
                id: roomMediaId,
                nombre: media.nombre || "Material",
                descripcion: "Sesión sincronizada de Watch Party.",
                versiones: [{
                    media_source_id: media.media_source_id || roomMediaId,
                    contenedor: media.contenedor || "mp4",
                    nombre_version: "Watch Party",
                    audio_streams: [],
                    subtitle_streams: [],
                }],
            };
        }

        if (!window.wpModalCerradoPorUsuario) {
            document.getElementById("player-modal").style.display = "flex";
            document.getElementById("modal-title").innerText = media.nombre || "Watch Party";
            document.getElementById("video-container").classList.remove("hidden");
            if (chatBox) chatBox.classList.remove("hidden");
        }

        if (!wpSoyCreador()) {
            iniciarReproduccion(
                roomMediaId,
                media.media_source_id || roomMediaId,
                media.contenedor || "mp4",
                media.nombre || "Watch Party",
                media.audio_index || null
            );
        }

        video.pause();
        if (wpCountdownStartedForMedia !== roomMediaId) {
            wpCountdownStartedForMedia = roomMediaId;
            wpIniciarCuentaAtras(5, () => {
                window.__wpApplyingSeek = false;
                wpSuppressSync = false;
                video.play().catch(() => {});
            }, "Cargando vídeo en pausa para todos...");
        }
        return;
    }

    const modalEl = document.getElementById("player-modal");
    const modalOpen = Boolean(
        modalEl && (modalEl.classList.contains("open") || getComputedStyle(modalEl).display !== "none")
    );
    const videoVisible = !document.getElementById("video-container")?.classList.contains("hidden");
    if (chatBox) {
        if (modalOpen && videoVisible && !window.wpModalCerradoPorUsuario) {
            chatBox.classList.remove("hidden");
        } else {
            chatBox.classList.add("hidden");
        }
    }

    if (state.seek_seq && state.seek_seq !== wpLastSeekSeq) {
        wpLastSeekSeq = state.seek_seq;
        wpProcesarAccionRemota(state.last_action, video);
        return;
    }

    if (state.last_action && state.last_action.id !== wpLastActionId) {
        wpProcesarAccionRemota(state.last_action, video);
    }

    // Corrección suave de deriva: evita saltos bruscos por latencias pequeñas.
    const autoSync = window.EduUI?.settings?.autoSync !== false;
    if (
        autoSync && state.is_playing && video && !video.paused &&
        !wpSuppressSync && !wpCountdownTimer && !window.__wpApplyingSeek &&
        Number.isFinite(state.position_sec)
    ) {
        const drift = video.currentTime - Number(state.position_sec);
        if (Math.abs(drift) > 2.4 && Math.abs(drift) < 12) {
            wpSuppressSync = true;
            try { video.currentTime = Number(state.position_sec); } catch (_) {}
            setTimeout(() => { wpSuppressSync = false; }, 300);
        }
    }
}

async function wpSincronizarAhora() {
    if (!wpRoomId) return;
    try {
        const resp = await apiFetch(`/api/watchparty/${wpRoomId}/estado`);
        if (resp.status === 404) {
            window.EduUI?.showToast?.('Sala no encontrada', 'Comprueba el código e inténtalo de nuevo.', '!');
            wpSalirSala();
            return;
        }
        if (!resp.ok) return;
        const data = await resp.json();
        wpAplicarEstadoSala(data);
    } catch (e) {
        console.warn("Error sincronizando Watch Party:", e);
    }
}

function wpSyncPlayingState(videoEl) {
    const shell = videoEl?.closest(".player-shell") || document.querySelector(".player-shell");
    if (!shell || !videoEl) return;
    const playing = !videoEl.paused && !videoEl.ended;
    shell.classList.toggle("is-playing", playing);
}

async function wpEnviarReaccion(emoji, label) {
    if (!wpRoomId) return;
    await wpEnviarAccion("reaction", { emoji, label });
    await wpSincronizarAhora();
}

async function wpEnviarChat() {
    const input = document.getElementById("wp-chat-input");
    if (!input || !wpRoomId) return;
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";

    const esIA = /^@\s*(ia|IA)\b/i.test(texto);

    if (esIA) {
        try {
            const resp = await apiFetch(
                `/api/watchparty/${encodeURIComponent(wpRoomId)}/ia`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: texto }),
                }
            );
            if (resp.status === 429) {
                wpMostrarToast("⚠️ Demasiadas preguntas a la IA. Espera unos segundos.");
                return;
            }
            if (!resp.ok) {
                wpMostrarToast("⚠️ No se pudo contactar con la IA.");
                return;
            }
            const data = await resp.json();
            if (data && data.error) {
                wpMostrarToast("⚠️ La IA respondió con un error.");
            }
            await wpSincronizarAhora();
        } catch (e) {
            console.warn("Error llamando a la IA:", e);
            wpMostrarToast("⚠️ No se pudo contactar con la IA");
        }
        return;
    }

    await wpEnviarAccion("chat", { text: texto });
    await wpSincronizarAhora();
}

async function wpEnviarChatEspera() {
    const input = document.getElementById("wp-wait-chat-input");
    if (!input || !wpRoomId) return;
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";
    await wpEnviarAccion("chat", { text: texto });
    await wpSincronizarAhora();
}

const _origCloseModalWP = typeof closeModal === "function" ? closeModal : null;
if (_origCloseModalWP) {
    closeModal = function() {
        if (wpRoomId) window.wpModalCerradoPorUsuario = true;
        _origCloseModalWP();
    };
}

const _origOpenMaterialWP = typeof openMaterial === "function" ? openMaterial : null;
if (_origOpenMaterialWP) {
    openMaterial = async function(itemId) {
        window.wpModalCerradoPorUsuario = false;
        return await _origOpenMaterialWP(itemId);
    };
}

videoEl.addEventListener("pause", () => {
    if (wpRoomId && !wpSuppressSync && !videoEl.ended && !wpCountdownTimer && (wpControlMode === 'participants' || wpSoyCreador())) {
        wpEnviarAccion("pause", { position_sec: videoEl.currentTime || 0 });
    }
});

videoEl.addEventListener("play", () => {
    if (!wpRoomId || wpSuppressSync || wpCountdownTimer || (wpControlMode !== 'participants' && !wpSoyCreador())) return;
    wpEnviarAccion("play", { position_sec: videoEl.currentTime || 0 });
});

videoEl.addEventListener("seeked", () => {
    if (!wpRoomId || wpSuppressSync || window.__wpApplyingSeek || wpCountdownTimer || (wpControlMode !== 'participants' && !wpSoyCreador())) return;
    wpEnviarAccion("seek", { position_sec: videoEl.currentTime || 0 });
});

const _origIniciarReproduccionWP = iniciarReproduccion;
iniciarReproduccion = function(itemId, mediaSourceId, contenedor, versionNombre, audioIndex = null) {
    _origIniciarReproduccionWP(itemId, mediaSourceId, contenedor, versionNombre, audioIndex);
    if (wpRoomId && !wpSuppressSync && wpSoyCreador()) {
        wpLoadedRoomItemId = itemId;
        wpLastSeenRoomMediaId = itemId;
        wpCountdownStartedForMedia = null;
        const mat = catalogoGlobal[itemId] || {};
        wpEnviarAccion("set_media", {
            media: {
                item_id: itemId,
                media_source_id: mediaSourceId,
                contenedor: contenedor,
                audio_index: audioIndex || null,
                nombre: mat.nombre || versionNombre || "Material",
            },
            position_sec: 0,
            is_playing: false,
        });
    }
};



if (wpLobbyTimer) clearInterval(wpLobbyTimer);
wpLobbyTimer = setInterval(wpRefrescarSalasLobby, 5000);
/* =========================================
   CHAT GENERAL DE LA COMUNIDAD (con IA)
   ========================================= */
let communityLastMsgSignature = "";
let communityPollTimer = null;

async function enviarChatComunidad() {
    const input = document.getElementById("community-chat-input");
    if (!input) return;
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";

    const esIA = /^@\s*(ia|IA)\b/i.test(texto);

    if (esIA) {
        try {
            const resp = await apiFetch("/api/chat/ia", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: texto }),
            });
            if (resp.status === 429) {
                wpMostrarToast("⚠️ Demasiadas preguntas a la IA. Espera unos segundos.");
                return;
            }
            if (!resp.ok) {
                wpMostrarToast("⚠️ No se pudo contactar con la IA.");
                return;
            }
            const data = await resp.json();
            if (data && data.error) {
                wpMostrarToast("⚠️ La IA respondió con un error.");
            }
            await sincronizarChatComunidad();
        } catch (e) {
            console.warn("Error llamando a la IA en chat general:", e);
            wpMostrarToast("⚠️ No se pudo contactar con la IA");
        }
        return;
    }

    try {
        await apiFetch("/api/chat/mensajes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: texto }),
        });
        await sincronizarChatComunidad();
    } catch (e) {
        console.warn("Error enviando mensaje:", e);
    }
}

async function sincronizarChatComunidad() {
    try {
        const resp = await apiFetch("/api/chat/mensajes");
        if (!resp.ok) return;
        const data = await resp.json();
        renderizarChatComunidad(data.messages || []);
        actualizarEstadoChatComunidad(data.participants || []);
    } catch (e) {
        console.warn("Error sincronizando chat general:", e);
    }
}

function renderizarChatComunidad(messages) {
    const container = document.getElementById("community-chat-messages");
    if (!container) return;

    const lastId = messages.length ? messages[messages.length - 1].id : null;
    const sig = `${messages.length}|${lastId ?? ""}`;
    if (sig === communityLastMsgSignature) return;
    const previousSignature = communityLastMsgSignature;
    communityLastMsgSignature = sig;

    container.replaceChildren();
    messages.forEach(message => {
        const row = document.createElement("div");
        const kind = message.kind || "text";
        const classes = ["chat-message"];
        if (kind === "ia") classes.push("ia-reply");
        else if (kind === "ia-ask") classes.push("ia-ask");
        else if (message.user === wpCurrentUsername) classes.push("mine");
        row.className = classes.join(" ");

        const avatar = document.createElement("div");
        avatar.className = "avatar";
        if (kind === "ia") {
            avatar.textContent = "🤖";
            avatar.style.background = "linear-gradient(145deg,#22d3ee,#0891b2)";
        } else {
            const firstChar = (message.user || "?").trim().charAt(0) || "?";
            avatar.textContent = firstChar.toLocaleUpperCase("es");
        }

        const body = document.createElement("div");
        body.className = "chat-message-body";

        const meta = document.createElement("div");
        meta.className = "chat-message-meta";
        const user = document.createElement("strong");
        user.textContent = message.user || "Usuario";
        const time = document.createElement("time");
        time.textContent = new Date(Number(message.ts || 0) * 1000)
            .toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
        meta.append(user, time);

        const text = document.createElement("p");
        text.className = "chat-message-text";
        text.textContent = message.text || "";

        body.append(meta, text);
        row.append(avatar, body);
        container.appendChild(row);
    });
    container.scrollTop = container.scrollHeight;

    // Notificación de mensaje nuevo (solo si ya había firma previa)
    if (previousSignature && messages.length) {
        const latest = messages[messages.length - 1];
        if (
            latest.user !== wpCurrentUsername &&
            latest.kind !== "ia" &&
            latest.kind !== "ia-ask"
        ) {
            window.EduUI?.playNotificationSound?.("message");
            if (
                window.EduUI?.settings?.desktop &&
                "Notification" in window &&
                Notification.permission === "granted"
            ) {
                window.EduUI?.showDeviceNotification?.(`${latest.user} · Comunidad`, {
                    body: latest.text,
                    tag: `edusafe-comm-${latest.id}`,
                    data: { url: "/?view=chat" },
                });
            }
        }
    }
}

function actualizarEstadoChatComunidad(participants) {
    const statusEl = document.getElementById('chat-connection-status');
    const labelEl = document.getElementById('chat-online-label');
    if (!statusEl) return;
    const count = Array.isArray(participants) ? participants.length : 0;
    statusEl.classList.remove('hidden');
    statusEl.classList.add('active');

    let textNodeEl = statusEl.querySelector('.status-text');
    if (!textNodeEl) {
        textNodeEl = document.createElement('span');
        textNodeEl.className = 'status-text';
        statusEl.appendChild(textNodeEl);
    }
    textNodeEl.textContent = count === 0 ? ' En línea' : ` ${count} en línea`;

    if (labelEl) {
        labelEl.textContent = count === 0
            ? 'Conversación de la comunidad'
            : `${count} participante${count === 1 ? '' : 's'} activo${count === 1 ? '' : 's'}`;
    }
}

// Arranque del polling del chat de comunidad
function iniciarPollingChatComunidad() {
    if (communityPollTimer) clearInterval(communityPollTimer);
    sincronizarChatComunidad();
    communityPollTimer = setInterval(sincronizarChatComunidad, 4000);
}

// Conectar al cargar la vista de chat
document.addEventListener("DOMContentLoaded", () => {
    iniciarPollingChatComunidad();
});
