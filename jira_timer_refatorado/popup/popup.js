// popup/popup.js
// Versão v2.2: Estrutura Linear (Correção de ReferenceError)
'use strict';

// --- Variáveis Globais ---
const GLOBAL_THEME_STORAGE_KEY = 'jiraGlobalTimerTheme';
const TEMPLATE_STORAGE_KEY = 'jiraTimerTemplates';
let activeTimerIntervals = {};

// --- 1. DEFINIÇÃO DE FUNÇÕES (Tudo aqui em cima para evitar erros) ---

function formatTime(milliseconds) {
    if (typeof milliseconds !== 'number') return "00:00:00";
    milliseconds = Math.abs(milliseconds);
    let totalSeconds = Math.floor(milliseconds / 1000);
    let hours = Math.floor(totalSeconds / 3600);
    totalSeconds %= 3600;
    let minutes = Math.floor(totalSeconds / 60);
    let seconds = totalSeconds % 60;
    const h = hours > 0 ? String(hours).padStart(2, '0') + ':' : '';
    return `${h}${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatDurationForDisplay(totalSeconds) {
    if (isNaN(totalSeconds) || totalSeconds < 0) return "0s";
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    let parts = [];
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    if (s > 0 || (h === 0 && m === 0)) parts.push(`${s}s`);
    return parts.join(' ');
}

function applyTheme(theme) {
    if (document.body) {
        document.body.classList.toggle('dark-theme', theme === 'dark');
        const btn = document.getElementById('popup-theme-toggle');
        if (btn) btn.textContent = theme === 'light' ? '🌙' : '☀️';
    }
}

// Esta é a função que estava dando erro. Agora ela está definida antes de ser usada.
function toggleAndStorePopupTheme() {
    try {
        if (!chrome.storage || !chrome.storage.local) return;
        chrome.storage.local.get(GLOBAL_THEME_STORAGE_KEY, (data) => {
            if (chrome.runtime.lastError) return;
            const currentTheme = data[GLOBAL_THEME_STORAGE_KEY] || 'light';
            const newTheme = currentTheme === 'light' ? 'dark' : 'light';
            chrome.storage.local.set({ [GLOBAL_THEME_STORAGE_KEY]: newTheme });
            applyTheme(newTheme);
        });
    } catch (e) { console.error("Erro no tema:", e); }
}

function showStatus(msg, isError) {
    let el = document.getElementById('js-status-msg');
    if (!el) {
        el = document.createElement('div');
        el.id = 'js-status-msg';
        el.style.textAlign = 'center'; el.style.marginTop = '10px'; el.style.fontWeight = 'bold';
        const container = document.querySelector('.template-form') || document.body;
        if (container) container.appendChild(el);
    }
    if (el) {
        el.textContent = msg;
        el.style.color = isError ? '#DE350B' : '#00875A';
        setTimeout(() => { if (el) el.textContent = ''; }, 3000);
    }
}

function clearTimerIntervals() {
    Object.values(activeTimerIntervals).forEach(clearInterval);
    activeTimerIntervals = {};
}

function handleStopTimer(key) {
    if (chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ action: 'stopTimer', issueKey: key });
    }
}

function handleClearTimer(key) {
    if (chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ action: 'clearTimerData', issueKey: key });
    }
}

function updateTimerDisplay(timer) {
    const el = document.getElementById(`disp-${timer.issueKey}`);
    if (!el) return;

    if (activeTimerIntervals[timer.issueKey]) clearInterval(activeTimerIntervals[timer.issueKey]);

    if (timer.status === 'running') {
        const tick = () => {
            const left = timer.endTime - Date.now();
            if (left > 0) el.innerText = `Restante: ${formatTime(left)}`;
            else loadTimers();
        };
        tick();
        activeTimerIntervals[timer.issueKey] = setInterval(tick, 1000);
    } else if (timer.status === 'expired') {
        const tick = () => {
            el.innerHTML = `<span style="color:var(--popup-item-expired-text); font-weight:bold;">Excedido: ${formatTime(Date.now() - timer.endTime)}</span>`;
        };
        tick();
        activeTimerIntervals[timer.issueKey] = setInterval(tick, 1000);
    } else {
        el.innerText = 'Parado';
    }
}

function renderTimers(timersData) {
    const list = document.getElementById('timers-list');
    const emptyMsg = document.getElementById('no-timers-message');
    
    if (!list) return;

    list.innerHTML = '';
    clearTimerIntervals();

    const timers = Object.values(timersData || {}).filter(t => t.status === 'running' || t.status === 'expired');

    if (timers.length === 0) {
        if (emptyMsg) emptyMsg.style.display = 'block';
        list.style.display = 'none';
        return;
    }
    
    if (emptyMsg) emptyMsg.style.display = 'none';
    list.style.display = 'block';
    
    timers.sort((a, b) => (a.endTime || 0) - (b.endTime || 0));

    timers.forEach(timer => {
        const li = document.createElement('li');
        li.className = `timer-item ${timer.status}`;
        
        let title = timer.issueTitle || 'Sem título';
        if (title.length > 30) title = title.substring(0, 28) + '...';

        li.innerHTML = `
            <div class="timer-info">
                <div><strong>${timer.issueKey}</strong> ${timer.cityName ? `(${timer.cityName})` : ''}</div>
                <div style="font-size:12px; color:#666;">${title}</div>
                <div id="disp-${timer.issueKey}" style="font-weight:bold; margin-top:4px;">...</div>
            </div>
            <div class="timer-actions">
                <button class="action-button open-btn" data-url="${timer.pageUrl}">Abrir</button>
                ${timer.status === 'running' ? `<button class="action-button stop-btn" data-key="${timer.issueKey}">Parar</button>` : ''}
                ${timer.status !== 'running' ? `<button class="action-button clear-btn" data-key="${timer.issueKey}">Limpar</button>` : ''}
            </div>
        `;
        list.appendChild(li);
        updateTimerDisplay(timer);
    });

    list.querySelectorAll('.open-btn').forEach(b => b.onclick = () => chrome.tabs.create({ url: b.dataset.url, active: true }));
    list.querySelectorAll('.stop-btn').forEach(b => b.onclick = () => handleStopTimer(b.dataset.key));
    list.querySelectorAll('.clear-btn').forEach(b => b.onclick = () => handleClearTimer(b.dataset.key));
}

function loadTimers() {
    try {
        if (chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage({ action: 'getAllTimers' }, (res) => {
                // Verificação de segurança para evitar erro de contexto
                if (!chrome.runtime.lastError && res) {
                    renderTimers(res.timers);
                }
            });
        }
    } catch (e) { console.error("Erro comunicação BG:", e); }
}

function renderTemplates(data) {
    const list = document.getElementById('templates-list-popup');
    const emptyMsg = document.getElementById('no-templates-message-tpl-popup');
    if (!list) return;

    list.innerHTML = '';
    const names = Object.keys(data || {}).sort();

    if (names.length === 0) {
        if (emptyMsg) emptyMsg.style.display = 'block';
        list.style.display = 'none';
        return;
    }
    
    if (emptyMsg) emptyMsg.style.display = 'none';
    list.style.display = 'block';

    names.forEach(name => {
        const li = document.createElement('li');
        li.className = 'template-item';
        li.innerHTML = `
            <span>${name} (${formatDurationForDisplay(data[name])})</span>
            <button class="action-button del-tpl-btn" data-name="${name}" style="background:#DE350B; color:white; border:none; cursor:pointer;">Excluir</button>
        `;
        list.appendChild(li);
    });

    list.querySelectorAll('.del-tpl-btn').forEach(b => {
        b.onclick = () => handleDeleteTemplate(b.dataset.name);
    });
}

function handleDeleteTemplate(name) {
    if (!chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(TEMPLATE_STORAGE_KEY, (d) => {
        const t = d[TEMPLATE_STORAGE_KEY] || {};
        delete t[name];
        chrome.storage.local.set({ [TEMPLATE_STORAGE_KEY]: t }, loadTemplates);
    });
}

function loadTemplates() {
    try {
        if (!chrome.storage || !chrome.storage.local) return;
        chrome.storage.local.get(TEMPLATE_STORAGE_KEY, (d) => renderTemplates(d[TEMPLATE_STORAGE_KEY]));
    } catch(e) { console.error("Erro ao carregar templates:", e); }
}

function saveTemplate() {
    const nameEl = document.getElementById('template-name');
    const hEl = document.getElementById('template-hours');
    const mEl = document.getElementById('template-minutes');
    const sEl = document.getElementById('template-seconds');
    const btn = document.getElementById('save-template-button');

    const name = nameEl.value.trim();
    const total = (parseInt(hEl.value)||0)*3600 + (parseInt(mEl.value)||0)*60 + (parseInt(sEl.value)||0);

    if (!name) return showStatus("Nome obrigatório", true);
    if (total <= 0) return showStatus("Tempo inválido", true);

    btn.disabled = true;
    btn.textContent = "...";

    chrome.storage.local.get(TEMPLATE_STORAGE_KEY, (d) => {
        const t = d[TEMPLATE_STORAGE_KEY] || {};
        t[name] = total;
        chrome.storage.local.set({ [TEMPLATE_STORAGE_KEY]: t }, () => {
            btn.disabled = false;
            btn.textContent = "Salvar Template";
            showStatus("Salvo!", false);
            nameEl.value = '';
            loadTemplates();
        });
    });
}

function showTimersView() {
    const vt = document.getElementById('timers-view');
    const vtp = document.getElementById('templates-view');
    if(vt && vtp) { 
        vt.style.display = 'block'; 
        vtp.style.display = 'none'; 
        loadTimers(); 
    }
}

function showTemplatesView() {
    const vt = document.getElementById('timers-view');
    const vtp = document.getElementById('templates-view');
    if(vt && vtp) { 
        vt.style.display = 'none'; 
        vtp.style.display = 'block'; 
        loadTemplates(); 
    }
}

// --- 2. INICIALIZAÇÃO (Agora que todas as funções existem) ---

document.addEventListener('DOMContentLoaded', () => {
    try {
        // Validação da API
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.runtime) {
            console.error("API do Chrome não detectada.");
            return;
        }

        // Carrega tema inicial
        chrome.storage.local.get(GLOBAL_THEME_STORAGE_KEY, (d) => {
            if (!chrome.runtime.lastError) applyTheme(d[GLOBAL_THEME_STORAGE_KEY]);
        });

        // Vincula Eventos (Listeners)
        const bind = (id, fn) => { 
            const el = document.getElementById(id); 
            if(el) el.addEventListener('click', fn); 
        };

        bind('popup-theme-toggle', toggleAndStorePopupTheme); // Agora essa função existe!
        bind('go-to-templates-button', showTemplatesView);
        bind('back-to-timers-button', showTimersView);
        bind('refresh-button', loadTimers);
        bind('save-template-button', saveTemplate);

        // Carrega tela inicial
        showTimersView();

    } catch (e) {
        console.error("Erro fatal na inicialização do Popup:", e);
    }
});

// Listener de mensagens do Background
if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((req) => {
        if (req.action === 'timersUpdated') {
            const view = document.getElementById('timers-view');
            if (view && view.style.display !== 'none') loadTimers();
        }
    });
}

// Listener de Storage
if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') {
            if (changes[GLOBAL_THEME_STORAGE_KEY]) applyTheme(changes[GLOBAL_THEME_STORAGE_KEY].newValue);
            if (changes[TEMPLATE_STORAGE_KEY]) {
                 const tplView = document.getElementById('templates-view');
                 if (tplView && tplView.style.display !== 'none') loadTemplates();
            }
        }
    });
}

// Limpeza
window.addEventListener('unload', clearTimerIntervals);