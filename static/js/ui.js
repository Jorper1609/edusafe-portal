/* EduSafe Forum — interfaz, comunidad y preferencias */
(() => {
    "use strict";

    const SETTINGS_KEY = "edusafe.preferences.v3";
    const CHAT_POLL_MS = 2500;
    const ROOM_POLL_MS = 8000;

    const defaults = {
        theme: "dark",
        accent: "violet",
        density: "comfortable",
        sound: true,
        desktop: false,
        motion: true,
        autoSync: true,
        compactWatchparty: false,
        status: true,
        watchpartyControl: "host",
    };

    let settings = { ...defaults };
    let currentView = "dashboard";
    let currentUser = { username: "Usuario", user_id: "" };
    let chatSequence = 0;
    let chatMessages = [];
    let chatTimer = null;
    let roomTimer = null;
    let unread = 0;
    let audioContext = null;
    let chatDrawerOpen = false;

    const byId = (id) => document.getElementById(id);

    function readSettings() {
        try {
            const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
            settings = { ...defaults, ...saved };
        } catch (_) {
            settings = { ...defaults };
        }
    }

    function saveSettings() {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }

    function applySettings() {
        window.EduUI = {
            ...(window.EduUI || {}),
            settings,
            showView,
            showToast,
            playNotificationSound,
            showDeviceNotification,
        };
        document.documentElement.dataset.theme = settings.theme;
        document.body.dataset.accent = settings.accent;
        document.body.dataset.density = settings.density;
        document.body.dataset.motion = settings.motion ? "on" : "off";
        document.body.dataset.watchpartyCompact = String(settings.compactWatchparty);
        document.body.dataset.showStatus = String(settings.status);

        document.querySelectorAll("[data-theme-choice]").forEach((button) => {
            button.classList.toggle("active", button.dataset.themeChoice === settings.theme);
        });
        document.querySelectorAll("[data-accent-choice]").forEach((button) => {
            button.classList.toggle("active", button.dataset.accentChoice === settings.accent);
        });

        const density = byId("density-select");
        if (density) density.value = settings.density;
        const sound = byId("setting-sound");
        const desktop = byId("setting-desktop");
        const motion = byId("setting-motion");
        const autoSync = byId("setting-auto-sync");
        const compact = byId("setting-compact-watchparty");
        const status = byId("setting-status");
        if (sound) sound.checked = settings.sound;
        if (desktop) desktop.checked = settings.desktop;
        if (motion) motion.checked = settings.motion;
        if (autoSync) autoSync.checked = settings.autoSync;
        if (compact) compact.checked = settings.compactWatchparty;
        if (status) status.checked = settings.status;
        const watchpartyControl = byId("watchparty-control-select");
        if (watchpartyControl) watchpartyControl.value = settings.watchpartyControl;

        const themeMeta = document.querySelector('meta[name="theme-color"]');
        if (themeMeta) {
            const resolved = settings.theme === "light" ||
                (settings.theme === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
            themeMeta.content = resolved ? "#f4f5f8" : "#090b10";
        }
    }

    function updateSetting(key, value) {
        settings[key] = value;
        saveSettings();
        applySettings();
    }

    const viewMeta = {
        dashboard: ["Tu espacio", "Inicio"],
        library: ["Contenido", "Biblioteca"],
        watchparty: ["Social", "Watch Party"],
        chat: ["Comunidad", "Mensajes"],
        settings: ["Preferencias", "Ajustes"],
    };

    function showView(view, options = {}) {
        if (!viewMeta[view]) view = "dashboard";
        currentView = view;

        document.querySelectorAll("[data-view-panel]").forEach((panel) => {
            panel.classList.toggle("active", panel.dataset.viewPanel === view);
        });
        document.querySelectorAll(".nav-item[data-view]").forEach((button) => {
            button.classList.toggle("active", button.dataset.view === view);
        });

        const [kicker, title] = viewMeta[view];
        if (byId("page-kicker")) byId("page-kicker").textContent = kicker;
        if (byId("page-title")) byId("page-title").textContent = title;
        document.title = `EduSafe Forum — ${title}`;

        if (view === "library" && options.refresh !== false) {
            try { showLibraries(false); } catch (_) {}
        }
        if (view === "watchparty") {
            byId("wp-lobby-banner")?.classList.remove("hidden");
            try { wpRefrescarSalasLobby(); } catch (_) {}
        }
        if (view === "chat") {
            resetUnread();
            loadCommunityChat(true);
        }

        closeMobileMenu();
        window.scrollTo({ top: 0, behavior: settings.motion ? "smooth" : "auto" });
    }

    function openMobileMenu() {
        byId("sidebar")?.classList.add("open");
        byId("mobile-scrim")?.classList.add("open");
    }

    function closeMobileMenu() {
        byId("sidebar")?.classList.remove("open");
        byId("mobile-scrim")?.classList.remove("open");
    }

    function toggleChatDrawer(force) {
        chatDrawerOpen = typeof force === "boolean" ? force : !chatDrawerOpen;
        const drawer = byId("chat-drawer");
        if (!drawer) return;
        drawer.classList.toggle("open", chatDrawerOpen);
        drawer.setAttribute("aria-hidden", String(!chatDrawerOpen));
        if (chatDrawerOpen) {
            resetUnread();
            loadCommunityChat(true);
            setTimeout(() => byId("drawer-chat-input")?.focus(), 250);
        }
    }

    function resetUnread() {
        unread = 0;
        updateChatBadges();
    }

    function updateChatBadges() {
        const nav = byId("nav-chat-badge");
        const top = byId("top-chat-badge");
        [nav, top].forEach((badge) => {
            if (!badge) return;
            badge.textContent = unread > 99 ? "99+" : String(unread);
            badge.classList.toggle("hidden", unread <= 0);
        });
    }

    function showToast(title, body = "", icon = "✦") {
        const stack = byId("toast-stack");
        if (!stack) return;
        const toast = document.createElement("div");
        toast.className = "toast";
        const iconEl = document.createElement("div");
        iconEl.className = "toast-icon";
        iconEl.textContent = icon;
        const copy = document.createElement("div");
        copy.className = "toast-copy";
        const strong = document.createElement("strong");
        strong.textContent = title;
        const span = document.createElement("span");
        span.textContent = body;
        copy.append(strong, span);
        toast.append(iconEl, copy);
        stack.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(8px)";
            setTimeout(() => toast.remove(), 250);
        }, 4200);
    }

    function ensureAudioContext() {
        if (!settings.sound) return null;
        try {
            if (!audioContext) {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) return null;
                audioContext = new AudioCtx();
            }
            if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
            return audioContext;
        } catch (_) {
            return null;
        }
    }

    function playNotificationSound(kind = "message") {
        if (!settings.sound) return;
        const ctx = ensureAudioContext();
        if (!ctx) return;
        const now = ctx.currentTime;
        const notes = kind === "message" ? [660, 880] : [520, 780];

        notes.forEach((frequency, index) => {
            const oscillator = ctx.createOscillator();
            const gain = ctx.createGain();
            oscillator.type = "sine";
            oscillator.frequency.setValueAtTime(frequency, now + index * 0.09);
            gain.gain.setValueAtTime(0, now + index * 0.09);
            gain.gain.linearRampToValueAtTime(0.055, now + index * 0.09 + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.09 + 0.16);
            oscillator.connect(gain).connect(ctx.destination);
            oscillator.start(now + index * 0.09);
            oscillator.stop(now + index * 0.09 + 0.18);
        });
    }

    async function requestDesktopNotifications() {
        if (!("Notification" in window)) {
            showToast("No disponible", "Este navegador no admite notificaciones del sistema.", "!");
            return;
        }
        try {
            const permission = await Notification.requestPermission();
            if (permission === "granted") {
                updateSetting("desktop", true);
                showToast("Notificaciones activadas", "Recibirás avisos en este dispositivo.", "✓");
                new Notification("EduSafe Forum", {
                    body: "Las notificaciones están activas. Te avisaremos cuando haya novedades.",
                    icon: "/static/favicon.ico",
                    tag: "edusafe-test",
                });
            } else {
                updateSetting("desktop", false);
                showToast("Permiso no concedido", "Puedes activarlo más tarde desde los ajustes del navegador.", "!");
            }
        } catch (_) {
            updateSetting("desktop", false);
            showToast("No se pudo activar", "Revisa los permisos de notificaciones del navegador.", "!");
        }
    }

    async function showDeviceNotification(title, options = {}) {
        if (!("Notification" in window) || Notification.permission !== "granted") return;
        const payload = {
            body: options.body || "",
            icon: options.icon || "/static/favicon.ico",
            tag: options.tag || "edusafe-notification",
            silent: options.silent !== false,
            data: options.data || {},
        };
        try {
            if ("serviceWorker" in navigator) {
                const registration = await navigator.serviceWorker.ready;
                await registration.showNotification(title, payload);
                return;
            }
            new Notification(title, payload);
        } catch (_) {
            try { new Notification(title, payload); } catch (__) {}
        }
    }

    function notifyIncoming(message) {
        const isMine = message.user_id && currentUser.user_id && message.user_id === currentUser.user_id;
        if (isMine) return;

        const relevant = document.hidden || currentView !== "chat" || (chatDrawerOpen && currentView !== "chat");
        if (!relevant) return;

        unread += 1;
        updateChatBadges();
        playNotificationSound("message");

        if (settings.desktop && "Notification" in window && Notification.permission === "granted") {
            try {
                showDeviceNotification(`${message.user} · EduSafe`, {
                    body: message.text.length > 140 ? `${message.text.slice(0, 137)}…` : message.text,
                    tag: `edusafe-chat-${message.id}`,
                    data: { url: "/?view=chat" },
                });
            } catch (_) {
                // Algunos navegadores requieren un service worker para este camino.
            }
        }
    }

    function formatMessageTime(timestamp) {
        const date = new Date(Number(timestamp) * 1000);
        return new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" }).format(date);
    }

    function messageNode(message, mine = false) {
        const row = document.createElement("div");
        row.className = `chat-message${mine ? " mine" : ""}`;
        const avatar = document.createElement("div");
        avatar.className = "avatar";
        avatar.textContent = Array.from(message.user || "?")[0]?.toUpperCase() || "?";
        const body = document.createElement("div");
        body.className = "chat-message-body";
        const meta = document.createElement("div");
        meta.className = "chat-message-meta";
        const strong = document.createElement("strong");
        strong.textContent = message.user || "Usuario";
        const time = document.createElement("time");
        time.textContent = formatMessageTime(message.ts);
        meta.append(strong, time);
        const text = document.createElement("p");
        text.className = "chat-message-text";
        text.textContent = message.text || "";
        body.append(meta, text);
        row.append(avatar, body);
        return row;
    }

    function renderCommunityMessages() {
        const targets = [byId("community-chat-messages"), byId("drawer-chat-messages")];
        targets.forEach((container) => {
            if (!container) return;
            const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 90;
            container.replaceChildren();
            if (!chatMessages.length) {
                const empty = document.createElement("div");
                empty.className = "empty-state";
                empty.textContent = "Todavía no hay mensajes. Inicia la conversación.";
                container.appendChild(empty);
                return;
            }
            chatMessages.forEach((message) => {
                const mine = Boolean(currentUser.user_id && message.user_id === currentUser.user_id);
                container.appendChild(messageNode(message, mine));
            });
            if (wasNearBottom || currentView === "chat") container.scrollTop = container.scrollHeight;
        });
    }

    async function loadCommunityChat(force = false) {
        const status = byId("chat-connection-status");
        try {
            const after = force ? 0 : chatSequence;
            const response = await fetch(`/api/chat/mensajes?after=${after}&limit=80`, {
                credentials: "same-origin",
                headers: { Accept: "application/json" },
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            const incoming = Array.isArray(data.messages) ? data.messages : [];
            const serverSequence = Number(data.sequence);
            chatSequence = Number.isFinite(serverSequence) ? serverSequence : chatSequence;

            if (incoming.length) {
                chatMessages = force ? incoming : [...chatMessages, ...incoming].slice(-250);
                renderCommunityMessages();
                if (!force) incoming.forEach(notifyIncoming);
            } else if (force) {
                renderCommunityMessages();
            }
            if (status) {
                status.textContent = "En línea";
                status.classList.add("active");
            }
            const online = Array.isArray(data.participants) ? data.participants.length : 0;
            const onlineLabel = byId("chat-online-label");
            if (onlineLabel) onlineLabel.textContent = online ? `${online} persona(s) en línea` : "Conversación de la comunidad";
            if (byId("stat-community")) byId("stat-community").textContent = String(chatMessages.length);
        } catch (error) {
            if (status) {
                status.textContent = "Sin conexión";
                status.classList.remove("active");
            }
            console.warn("No se pudo actualizar la sala común:", error);
        }
    }

    async function sendCommunityMessage(inputId) {
        const input = byId(inputId);
        if (!input) return;
        const text = input.value.trim();
        if (!text) return;
        input.value = "";
        try {
            const response = await fetch("/api/chat/mensajes", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text }),
            });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            await loadCommunityChat();
        } catch (error) {
            input.value = text;
            showToast("No se pudo enviar", "Revisa tu conexión e inténtalo de nuevo.", "!");
            console.warn(error);
        }
    }

    async function loadCurrentUser() {
        try {
            const response = await fetch("/api/me", { credentials: "same-origin" });
            if (!response.ok) return;
            const data = await response.json();
            currentUser = {
                username: data.username || "Usuario",
                user_id: data.user_id || "",
            };
            const initial = Array.from(currentUser.username)[0]?.toUpperCase() || "?";
            ["user-avatar", "sidebar-user-avatar"].forEach((id) => {
                const element = byId(id);
                if (!element) return;
                element.textContent = initial;
                element.title = currentUser.username;
            });
            const name = byId("sidebar-user-name");
            if (name) name.textContent = currentUser.username;
        } catch (_) {}
    }

    function materialIcon(type) {
        const icons = {
            video: '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="m10 9 5 3-5 3V9Z" fill="currentColor"/></svg>',
            folder: '<svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" stroke="currentColor" stroke-width="1.8"/></svg>',
            file: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 2h8l4 4v16H6V2Z" stroke="currentColor" stroke-width="1.8"/><path d="M14 2v5h5M9 12h6m-6 4h6" stroke="currentColor" stroke-width="1.6"/></svg>',
        };
        if (type === "carpeta") return icons.folder;
        if (type === "reproducible") return icons.video;
        return icons.file;
    }

    function renderDashboard() {
        const subjects = Array.isArray(bibliotecasData) ? bibliotecasData : [];
        const materials = subjects.flatMap((subject) => (subject.materiales || []).map((material) => ({ ...material, subjectId: subject.id_asignatura })));
        if (byId("stat-departments")) byId("stat-departments").textContent = String(subjects.length || 0);
        if (byId("stat-materials")) byId("stat-materials").textContent = String(materials.length || 0);

        const recent = byId("dashboard-recent");
        if (recent) {
            recent.replaceChildren();
            if (!materials.length) {
                const empty = document.createElement("div");
                empty.className = "empty-state";
                empty.textContent = "El catálogo se cargará automáticamente.";
                recent.appendChild(empty);
            } else {
                materials.slice(0, 6).forEach((material) => {
                    const item = document.createElement("article");
                    item.className = "recent-item";
                    item.tabIndex = 0;
                    const type = document.createElement("span");
                    type.textContent = material.tipo || "Material";
                    const title = document.createElement("strong");
                    title.textContent = material.nombre || "Material";
                    const meta = document.createElement("small");
                    meta.textContent = material.duracion_min ? `${material.duracion_min} min` : "Carpeta navegable";
                    item.append(type, title, meta);
                    const open = () => {
                        showView("library");
                        showLibraryContent(material.subjectId, false);
                        setTimeout(() => openMaterial(material.id), 120);
                    };
                    item.addEventListener("click", open);
                    item.addEventListener("keydown", (event) => {
                        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
                    });
                    recent.appendChild(item);
                });
            }
        }
        window.EduUI = { ...(window.EduUI || {}), onCatalogLoaded: renderDashboard };
    }

    async function refreshRoomOverview() {
        try {
            const response = await fetch("/api/watchparty/salas", { credentials: "same-origin" });
            if (!response.ok) return;
            const data = await response.json();
            const rooms = Array.isArray(data.salas) ? data.salas : [];
            if (byId("stat-rooms")) byId("stat-rooms").textContent = String(rooms.length);
            if (byId("stat-community")) byId("stat-community").textContent = String(chatMessages.length);
            if (byId("nav-watchparty-count")) byId("nav-watchparty-count").textContent = String(rooms.length);

            const dashboard = byId("dashboard-rooms");
            if (dashboard) {
                dashboard.replaceChildren();
                if (!rooms.length) {
                    const empty = document.createElement("div");
                    empty.className = "empty-state";
                    empty.textContent = "No hay salas activas. Crea la primera.";
                    dashboard.appendChild(empty);
                } else {
                    rooms.slice(0, 4).forEach((room) => {
                        const row = document.createElement("div");
                        row.className = "mini-room";
                        const dot = document.createElement("span");
                        dot.className = "mini-room-dot";
                        const copy = document.createElement("div");
                        copy.className = "mini-room-copy";
                        const title = document.createElement("strong");
                        title.textContent = room.media?.nombre || "Sala de espera";
                        const meta = document.createElement("span");
                        meta.textContent = `${room.host_user} · ${(room.participants || []).length} persona(s)`;
                        copy.append(title, meta);
                        const join = document.createElement("button");
                        join.type = "button";
                        join.textContent = "Unirse";
                        join.addEventListener("click", () => wpUnirseSala(room.room_id));
                        row.append(dot, copy, join);
                        dashboard.appendChild(row);
                    });
                }
            }

            const heroTitle = byId("hero-room-title");
            const heroMeta = byId("hero-room-meta");
            if (heroTitle && heroMeta) {
                heroTitle.textContent = rooms[0]?.media?.nombre || "Una sala para compartir";
                heroMeta.textContent = rooms[0]
                    ? `${rooms[0].host_user} · ${(rooms[0].participants || []).length} participante(s)`
                    : "Sin sesiones activas";
            }
        } catch (_) {}
    }

    // Sustituye el listado original por tarjetas coherentes con el nuevo diseño.
    wpRefrescarSalasLobby = async function wpRefrescarSalasLobbyModerno() {
        const list = byId("wp-active-rooms-list");
        if (!list) return;
        try {
            const response = await fetch("/api/watchparty/salas", { credentials: "same-origin" });
            if (!response.ok) return;
            const data = await response.json();
            const rooms = Array.isArray(data.salas) ? data.salas : [];
            const count = byId("wp-lobby-count");
            if (count) {
                count.textContent = rooms.length ? `${rooms.length} sala(s) disponible(s)` : "No hay salas activas";
                count.classList.toggle("active", rooms.length > 0);
            }
            list.replaceChildren();
            if (!rooms.length) {
                const empty = document.createElement("div");
                empty.className = "empty-state";
                empty.textContent = "No hay salas ahora mismo. Abre un material y crea una para compartirlo.";
                list.appendChild(empty);
                refreshRoomOverview();
                return;
            }
            rooms.forEach((room) => {
                const card = document.createElement("article");
                card.className = "room-card";
                const top = document.createElement("div");
                top.className = "room-card-top";
                const code = document.createElement("span");
                code.className = "room-code";
                code.textContent = room.room_id;
                const state = document.createElement("span");
                state.className = `room-state${room.is_playing ? " playing" : ""}`;
                state.textContent = room.is_playing ? "Reproduciendo" : room.media?.item_id ? "En pausa" : "En espera";
                top.append(code, state);
                const title = document.createElement("h3");
                title.textContent = room.media?.nombre || "Sala de espera · eligiendo contenido";
                const description = document.createElement("p");
                const count = (room.participants || []).length;
                description.textContent = `${count} participante${count === 1 ? "" : "s"} · código ${room.room_id}`;
                const footer = document.createElement("div");
                footer.className = "room-card-footer";
                const host = document.createElement("div");
                host.className = "room-host";
                const hostAvatar = document.createElement("b");
                hostAvatar.textContent = Array.from(room.host_user || "?")[0]?.toUpperCase() || "?";
                const hostName = document.createElement("span");
                hostName.textContent = `Anfitrión: ${room.host_user}`;
                host.append(hostAvatar, hostName);
                const actions = document.createElement("div");
                actions.className = "room-actions";
                const join = document.createElement("button");
                join.type = "button";
                join.className = "join-room";
                join.textContent = "Unirse";
                join.addEventListener("click", () => wpUnirseSala(room.room_id));
                actions.appendChild(join);
                if (currentUser.username && room.host_user === currentUser.username) {
                    const remove = document.createElement("button");
                    remove.type = "button";
                    remove.className = "delete-room";
                    remove.textContent = "Cerrar";
                    remove.addEventListener("click", () => wpBorrarSala(room.room_id));
                    actions.appendChild(remove);
                }
                footer.append(host, actions);
                card.append(top, title, description, footer);
                list.appendChild(card);
            });
            refreshRoomOverview();
        } catch (error) {
            console.warn("No se pudieron cargar las salas:", error);
        }
    };

    function performSearch(query) {
        const needle = query.trim().toLocaleLowerCase("es");
        if (!needle) return;
        const subjects = Array.isArray(bibliotecasData) ? bibliotecasData : [];
        const results = subjects.flatMap((subject) =>
            (subject.materiales || []).map((material) => ({ ...material, subjectId: subject.id_asignatura }))
        ).filter((material) => `${material.nombre} ${material.tipo} ${material.descripcion || ""}`.toLocaleLowerCase("es").includes(needle));

        showView("library");
        const grid = byId("content-grid");
        if (!grid) return;
        grid.replaceChildren();
        const title = byId("view-title");
        if (title) title.textContent = `Resultados para “${query.trim()}”`;
        const subtitle = byId("library-subtitle");
        if (subtitle) subtitle.textContent = `${results.length} resultado(s) encontrado(s)`;

        if (!results.length) {
            const empty = document.createElement("div");
            empty.className = "empty-state";
            empty.textContent = "No encontramos materiales con ese término.";
            grid.appendChild(empty);
            return;
        }
        results.forEach((material) => {
            const card = document.createElement("article");
            card.className = "material-card";
            card.tabIndex = 0;
            const poster = document.createElement("div");
            poster.className = "material-poster";
            const placeholder = document.createElement("div");
            placeholder.className = "material-poster-placeholder";
            placeholder.style.display = "flex";
            placeholder.innerHTML = materialIcon(material.es_carpeta ? "carpeta" : material.es_reproducible ? "video" : "file");
            poster.appendChild(placeholder);
            const info = document.createElement("div");
            info.className = "material-info";
            const type = document.createElement("span");
            type.className = "material-type";
            type.textContent = material.tipo || "Material";
            const name = document.createElement("h3");
            name.textContent = material.nombre || "Material";
            const meta = document.createElement("p");
            meta.textContent = material.duracion_min ? `${material.duracion_min} min` : "Material académico";
            info.append(type, name, meta);
            card.append(poster, info);
            const open = () => {
                showLibraryContent(material.subjectId, false);
                setTimeout(() => openMaterial(material.id), 100);
            };
            card.addEventListener("click", open);
            card.addEventListener("keydown", (event) => { if (event.key === "Enter") open(); });
            grid.appendChild(card);
        });
    }

    function bindEvents() {
        // Prepara el audio con la primera interacción para que los avisos
        // posteriores puedan sonar aunque la pestaña esté en segundo plano.
        document.addEventListener("pointerdown", () => ensureAudioContext(), { once: true });
        document.addEventListener("keydown", () => ensureAudioContext(), { once: true });

        document.addEventListener("click", (event) => {
            const viewButton = event.target.closest("[data-view]");
            if (viewButton) {
                event.preventDefault();
                showView(viewButton.dataset.view);
            }
        });

        byId("mobile-menu")?.addEventListener("click", openMobileMenu);
        byId("sidebar-close")?.addEventListener("click", closeMobileMenu);
        byId("mobile-scrim")?.addEventListener("click", closeMobileMenu);
        byId("open-chat-button")?.addEventListener("click", () => toggleChatDrawer(true));
        byId("close-chat-drawer")?.addEventListener("click", () => toggleChatDrawer(false));
        byId("open-settings-button")?.addEventListener("click", () => showView("settings"));

        document.querySelectorAll("[data-theme-choice]").forEach((button) => {
            button.addEventListener("click", () => updateSetting("theme", button.dataset.themeChoice));
        });
        document.querySelectorAll("[data-accent-choice]").forEach((button) => {
            button.addEventListener("click", () => updateSetting("accent", button.dataset.accentChoice));
        });

        const toggles = [
            ["setting-sound", "sound"],
            ["setting-desktop", "desktop"],
            ["setting-motion", "motion"],
            ["setting-auto-sync", "autoSync"],
            ["setting-compact-watchparty", "compactWatchparty"],
            ["setting-status", "status"],
        ];
        toggles.forEach(([id, key]) => {
            byId(id)?.addEventListener("change", (event) => {
                updateSetting(key, event.target.checked);
                if (key === "sound" && event.target.checked) ensureAudioContext();
                if (key === "desktop" && event.target.checked && "Notification" in window && Notification.permission === "default") {
                    requestDesktopNotifications();
                }
            });
        });

        byId("density-select")?.addEventListener("change", (event) => updateSetting("density", event.target.value));
        byId("watchparty-control-select")?.addEventListener("change", (event) => updateSetting("watchpartyControl", event.target.value));
        byId("notification-permission-button")?.addEventListener("click", requestDesktopNotifications);
        byId("sound-test-button")?.addEventListener("click", () => {
            ensureAudioContext();
            playNotificationSound("message");
            showToast("Así suena", "Notificación de mensaje reproducida.", "♪");
        });
        byId("reset-settings")?.addEventListener("click", () => {
            settings = { ...defaults };
            saveSettings();
            applySettings();
            showToast("Preferencias restablecidas", "La experiencia vuelve a sus valores originales.", "↺");
        });

        byId("community-chat-send")?.addEventListener("click", () => sendCommunityMessage("community-chat-input"));
        byId("drawer-chat-send")?.addEventListener("click", () => sendCommunityMessage("drawer-chat-input"));
        ["community-chat-input", "drawer-chat-input"].forEach((id) => {
            byId(id)?.addEventListener("keydown", (event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    sendCommunityMessage(id);
                }
            });
        });

        byId("global-search")?.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                performSearch(event.currentTarget.value);
            }
        });
        document.addEventListener("keydown", (event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                byId("global-search")?.focus();
            }
            if (event.key === "Escape") {
                toggleChatDrawer(false);
                closeMobileMenu();
            }
        });
    }

    function startPolling() {
        clearInterval(chatTimer);
        clearInterval(roomTimer);
        loadCommunityChat(true);
        refreshRoomOverview();
        chatTimer = setInterval(() => loadCommunityChat(false), CHAT_POLL_MS);
        roomTimer = setInterval(refreshRoomOverview, ROOM_POLL_MS);
    }

    async function init() {
        readSettings();
        applySettings();
        bindEvents();
        await loadCurrentUser();
        renderDashboard();
        showView("dashboard");
        const requestedView = new URLSearchParams(window.location.search).get("view");
        if (requestedView && viewMeta[requestedView]) showView(requestedView);
        startPolling();

        if ("serviceWorker" in navigator) {
            navigator.serviceWorker.register("/static/sw.js").catch(() => {});
        }

        // El catálogo puede terminar de cargarse después del DOMContentLoaded.
        setTimeout(renderDashboard, 800);
        setTimeout(renderDashboard, 2200);
    }

    document.addEventListener("DOMContentLoaded", init);
})();
