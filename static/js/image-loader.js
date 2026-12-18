(() => {
    const blobCache = new Map();       // url -> blobUrl
    const inflightCache = new Map();   // url -> Promise<string|null>
    let activeRequests = 0;
    const queue = [];

    function runWithLimit(task, maxConcurrent = 6) {
        return new Promise((resolve, reject) => {
            const exec = () => {
                activeRequests++;
                Promise.resolve()
                    .then(task)
                    .then(
                        val => {
                            activeRequests--;
                            drain();
                            resolve(val);
                        },
                        err => {
                            activeRequests--;
                            drain();
                            reject(err);
                        }
                    );
            };

            const drain = () => {
                while (activeRequests < maxConcurrent && queue.length > 0) {
                    const next = queue.shift();
                    next();
                }
            };

            if (activeRequests < maxConcurrent) {
                exec();
            } else {
                queue.push(exec);
            }
        });
    }

    async function fetchAsBlobUrl(url, { signal, retries = 1 } = {}) {
        if (!url) return null;
        if (blobCache.has(url)) return blobCache.get(url);
        if (inflightCache.has(url)) return inflightCache.get(url);

        const promise = runWithLimit(async () => {
            let attempt = 0;
            while (true) {
                try {
                    const res = await fetch(url, {
                        credentials: 'same-origin',
                        signal
                    });
                    if (!res.ok) {
                        throw new Error(`HTTP ${res.status} al cargar imagen`);
                    }
                    const blob = await res.blob();
                    if (!blob || blob.size === 0) {
                        throw new Error('Blob de imagen vacío');
                    }
                    const objectUrl = URL.createObjectURL(blob);
                    blobCache.set(url, objectUrl);
                    return objectUrl;
                } catch (err) {
                    if (err?.name === 'AbortError') return null;
                    if (attempt >= retries) {
                        console.warn('[EduImageLoader] Fallo:', url, err);
                        return null;
                    }
                    attempt++;
                    await new Promise(r => setTimeout(r, 200 * attempt));
                }
            }
        });

        inflightCache.set(url, promise);
        try {
            return await promise;
        } finally {
            inflightCache.delete(url);
        }
    }

    async function loadIntoImage(imgEl, url, { placeholderEl, onError, signal } = {}) {
        if (!imgEl) return;

        if (!url) {
            imgEl.style.display = 'none';
            if (placeholderEl) placeholderEl.style.display = 'flex';
            if (typeof onError === 'function') onError();
            return;
        }

        const blobUrl = await fetchAsBlobUrl(url, { signal });
        if (signal?.aborted) return;

        if (blobUrl) {
            imgEl.src = blobUrl;
            imgEl.style.display = 'block';
            if (placeholderEl) placeholderEl.style.display = 'none';
        } else {
            imgEl.removeAttribute('src');
            imgEl.style.display = 'none';
            if (placeholderEl) placeholderEl.style.display = 'flex';
            if (typeof onError === 'function') onError();
        }
    }
    
    async function loadIntoCanvas(canvasEl, url, { placeholderEl, onError, signal } = {}) {
        if (!canvasEl) return;

        if (!url) {
            canvasEl.style.display = 'none';
            if (placeholderEl) placeholderEl.style.display = 'flex';
            if (typeof onError === 'function') onError();
            return;
        }

        const blobUrl = await fetchAsBlobUrl(url, { signal });
        if (signal?.aborted) return;

        if (!blobUrl) {
            canvasEl.style.display = 'none';
            if (placeholderEl) placeholderEl.style.display = 'flex';
            if (typeof onError === 'function') onError();
            return;
        }

        try {
            const res = await fetch(blobUrl, { signal });
            const blob = await res.blob();
            const bitmap = await createImageBitmap(blob);

            const ctx = canvasEl.getContext('2d');
            canvasEl.width = bitmap.width;
            canvasEl.height = bitmap.height;
            ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
            ctx.drawImage(bitmap, 0, 0);
            bitmap.close();

            canvasEl.style.display = 'block';
            if (placeholderEl) placeholderEl.style.display = 'none';
        } catch (err) {
            if (err?.name === 'AbortError') return;
            console.warn('[EduImageLoader] Error pintando en canvas:', err);
            canvasEl.style.display = 'none';
            if (placeholderEl) placeholderEl.style.display = 'flex';
            if (typeof onError === 'function') onError();
        }
    }

    function clearCache() {
        for (const blobUrl of blobCache.values()) {
            URL.revokeObjectURL(blobUrl);
        }
        blobCache.clear();
        inflightCache.clear();
    }

    window.EduImageLoader = {
        fetchAsBlobUrl,
        loadIntoImage,
        loadIntoCanvas,
        clearCache
    };
})();
