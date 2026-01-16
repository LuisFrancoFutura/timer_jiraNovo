// content_scripts/jira_content_timer.js
// Versão v2.0: Completa, Auto-Start e Proteção de Contexto
(function() {
    'use strict';

    let onPageTimerInterval = null;
    let autoStartTimerId = null; 
    let restartPhaseTimerId = null;

    const GLOBAL_THEME_STORAGE_KEY = 'jiraGlobalTimerTheme';
    const TEMPLATE_STORAGE_KEY_CS = 'jiraTimerTemplates';
    const CITY_FIELD_SELECTOR = 'div[data-testid="issue.views.field.single-line-text.read-view.customfield_11994"]';

    // --- Proteção de Comunicação ---
    function safeSendMessage(message, callback) {
        try {
            if (!chrome.runtime?.id) {
                throw new Error("Contexto da extensão inválido");
            }
            chrome.runtime.sendMessage(message, (response) => {
                if (chrome.runtime.lastError) {
                    console.warn("JIRA TIMER: Erro de comunicação (Extension context invalidated).", chrome.runtime.lastError.message);
                    showErrorModal("A extensão foi atualizada. Recarregue a página (F5) para reconectar.");
                    disableInterface();
                    return;
                }
                if (callback) callback(response);
            });
        } catch (e) {
            console.warn("JIRA TIMER: Perda de conexão.", e);
            showErrorModal("A extensão foi atualizada. Recarregue a página (F5) para reconectar.");
            disableInterface();
        }
    }

    function disableInterface() {
        const btn = document.getElementById('jira-ext-timer-action-button');
        if (btn) {
            btn.disabled = true;
            btn.textContent = "Recarregue a Pág.";
            btn.style.backgroundColor = "#999";
        }
    }

    // --- Funções Utilitárias ---
    function getIssueKeyFromURL() {
        let match = window.location.pathname.match(/\/issues\/([A-Z0-9]+-[0-9]+)/);
        if (match && match[1]) return match[1];
        match = window.location.pathname.match(/\/browse\/([A-Z0-9]+-[0-9]+)/);
        if (match && match[1]) return match[1];
        return null;
    }

    function getIssueTitle() {
        const selectors = [
            'h1[id="summary-val"]',
            '[data-test-id="issue.views.issue-base.foundation.summary.heading"]',
            '[data-testid="issue.views.issue-base.foundation.summary.heading"]',
            '#summary-val',
            '[role="presentation"] h1',
            () => {
                const titleMatch = document.title.match(/^\[([A-Z0-9]+-[0-9]+)\]\s*(.*?)\s+-\s+/);
                return titleMatch && titleMatch[2] ? titleMatch[2].trim() : null;
            }
        ];
        for (const selector of selectors) {
            try {
                let title = null;
                if (typeof selector === 'function') title = selector();
                else {
                    const element = document.querySelector(selector);
                    if (element && element.textContent) title = element.textContent.trim();
                }
                if (title) return title;
            } catch (e) { /* ignore */ }
        }
        return 'Título Desconhecido';
    }

    function getCityName() {
        try {
            const cityElement = document.querySelector(CITY_FIELD_SELECTOR);
            if (cityElement && cityElement.textContent && cityElement.textContent.trim()) {
                return cityElement.textContent.trim();
            }
        } catch (e) {}
        return null;
    }

    function getDurationFromInputs() {
        const hoursInput = document.getElementById('jira-ext-timer-hours');
        const minutesInput = document.getElementById('jira-ext-timer-minutes');
        const secondsInput = document.getElementById('jira-ext-timer-seconds');
        let hours = parseInt(hoursInput?.value || '0', 10) || 0;
        let minutes = parseInt(minutesInput?.value || '0', 10) || 0;
        let seconds = parseInt(secondsInput?.value || '0', 10) || 0;
        
        hours = Math.max(0, Math.min(23, hours));
        minutes = Math.max(0, Math.min(59, minutes));
        seconds = Math.max(0, Math.min(59, seconds));
        
        if (hoursInput) hoursInput.value = hours.toString();
        if (minutesInput) minutesInput.value = minutes.toString();
        if (secondsInput) secondsInput.value = seconds.toString();
        
        return (hours * 3600) + (minutes * 60) + seconds;
    }

    function setDurationToInputs(totalSeconds) {
        const hoursInput = document.getElementById('jira-ext-timer-hours');
        const minutesInput = document.getElementById('jira-ext-timer-minutes');
        const secondsInput = document.getElementById('jira-ext-timer-seconds');
        if (!hoursInput || !minutesInput || !secondsInput) return;
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const secondsRemainder = totalSeconds % 60;
        hoursInput.value = hours.toString();
        minutesInput.value = minutes.toString();
        secondsInput.value = secondsRemainder.toString();
    }

    function formatSecondsToReadableString(totalSeconds) {
        if (isNaN(totalSeconds) || totalSeconds < 0) return "Inválido";
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        let parts = [];
        if (hours > 0) parts.push(`${hours}h`);
        if (minutes > 0) parts.push(`${minutes}m`);
        if (seconds > 0 || (hours === 0 && minutes === 0)) parts.push(`${seconds}s`);
        return parts.join(' ') || "0s";
    }

    function formatTime(milliseconds, showSign = false) {
        const sign = milliseconds < 0 ? "-" : (showSign ? "+" : "");
        milliseconds = Math.abs(milliseconds);
        let totalSeconds = Math.floor(milliseconds / 1000);
        let hours = Math.floor(totalSeconds / 3600);
        totalSeconds %= 3600;
        let minutes = Math.floor(totalSeconds / 60);
        let secondsRemainder = totalSeconds % 60;
        return `${sign}${hours > 0 ? String(hours).padStart(2, '0') + ':' : ''}${String(minutes).padStart(2, '0')}:${String(secondsRemainder).padStart(2, '0')}`;
    }

    function applyCurrentThemeToPagePanel(theme) {
        const panel = document.getElementById('jira-ext-timer-panel');
        if (panel) {
            panel.classList.toggle('dark-theme', theme === 'dark');
        }
    }

    // --- Criação e Inserção do Painel ---
    function createTimerPanel(issueKey, insertionPoint) {
        if (!issueKey || !insertionPoint) return;

        let panel = document.getElementById('jira-ext-timer-panel');
        if (panel) panel.remove();

        panel = document.createElement('div');
        panel.id = 'jira-ext-timer-panel';
        panel.className = 'jira-ext-timer-module';
        panel.innerHTML = `
            <div class="jira-ext-timer-input-group">
                <input type="text" id="jira-ext-timer-hours" value="0" min="0" max="23" class="jira-ext-timer-input-field" inputmode="numeric" pattern="[0-9]*" title="Horas">
                <span class="jira-ext-timer-separator">h</span>
                <input type="text" id="jira-ext-timer-minutes" value="30" min="0" max="59" class="jira-ext-timer-input-field" inputmode="numeric" pattern="[0-9]*" title="Minutos">
                <span class="jira-ext-timer-separator">m</span>
                <input type="text" id="jira-ext-timer-seconds" value="0" min="0" max="59" class="jira-ext-timer-input-field" inputmode="numeric" pattern="[0-9]*" title="Segundos">
                <span class="jira-ext-timer-separator">s</span>
            </div>
            <button id="jira-ext-timer-action-button" class="jira-ext-timer-action-button start">Iniciar</button>
            <div class="jira-ext-display-and-template-wrapper">
                 <div id="jira-ext-timer-display" class="jira-ext-timer-display-text">Timer parado</div>
                 <select id="jira-ext-template-dropdown" class="jira-ext-template-dropdown-select" style="display: none;" title="Aplicar template de duração"><option value="">Aplicar template...</option></select>
            </div>
        `;

        insertionPoint.insertBefore(panel, insertionPoint.firstChild);
        loadAndApplyTheme();
        loadAndPopulateTemplates(panel);

        const actionButton = document.getElementById('jira-ext-timer-action-button');
        if (actionButton) {
            actionButton.addEventListener('click', (e) => {
                cancelPendingAutoStart();
                handleActionButtonClick();
            });
        }

        requestTimerState(issueKey);
    }

    function loadAndApplyTheme() {
        chrome.storage.local.get(GLOBAL_THEME_STORAGE_KEY, (data) => {
            if (chrome.runtime.lastError) return;
            applyCurrentThemeToPagePanel(data[GLOBAL_THEME_STORAGE_KEY] || 'light');
        });
    }

    function loadAndPopulateTemplates(panel) {
        const dropdown = panel.querySelector('#jira-ext-template-dropdown');
        if (!dropdown) return;

        chrome.storage.local.get(TEMPLATE_STORAGE_KEY_CS, (data) => {
            if (chrome.runtime.lastError) return;
            const templates = data[TEMPLATE_STORAGE_KEY_CS] || {};
            const templateNames = Object.keys(templates);

            if (templateNames.length > 0) {
                dropdown.style.display = ''; 
                while (dropdown.options.length > 1) dropdown.remove(1);
                templateNames.sort((a, b) => a.localeCompare(b)).forEach(name => {
                    const durationSeconds = templates[name];
                    const option = document.createElement('option');
                    option.value = durationSeconds;
                    option.textContent = `${name} (${formatSecondsToReadableString(durationSeconds)})`;
                    dropdown.appendChild(option);
                });
                dropdown.removeEventListener('change', handleTemplateSelection);
                dropdown.addEventListener('change', handleTemplateSelection);
            } else {
                dropdown.style.display = 'none';
            }
        });
    }

    function handleTemplateSelection(event) {
        const selectedDuration = parseInt(event.target.value, 10);
        if (!isNaN(selectedDuration) && selectedDuration > 0) {
            const hoursInput = document.getElementById('jira-ext-timer-hours');
            if (hoursInput && !hoursInput.disabled) {
                setDurationToInputs(selectedDuration);
            }
        }
        event.target.value = '';
    }

    function requestTimerState(issueKey) {
        safeSendMessage({ action: 'getTimerState', issueKey: issueKey }, (response) => {
            if (response && response.success) {
                updateTimerUI(response.timerData, issueKey);
            } else {
                resetTimerUI();
            }
        });
    }

    // --- Lógica Principal de Iniciar/Parar ---
    function handleActionButtonClick() {
        const currentIssueKey = getIssueKeyFromURL();
        if (!currentIssueKey) {
            showErrorModal("Erro: Não foi possível identificar o ticket nesta página.");
            return;
        }

        const actionButton = document.getElementById('jira-ext-timer-action-button');
        if (!actionButton) return;

        const isCurrentlyRunning = actionButton.classList.contains('stop');
        actionButton.disabled = true;

        // Failsafe para destravar botão se background não responder
        const failsafeTimeout = setTimeout(() => {
            const btn = document.getElementById('jira-ext-timer-action-button');
            if (btn && btn.disabled) {
                btn.disabled = false;
            }
        }, 5000);

        if (isCurrentlyRunning) {
            safeSendMessage({ action: 'stopTimer', issueKey: currentIssueKey }, (response) => {
                clearTimeout(failsafeTimeout);
                const currentBtn = document.getElementById('jira-ext-timer-action-button');
                if (currentBtn) currentBtn.disabled = false;

                if (!response || !response.success) {
                    showErrorModal(`Erro ao parar. Tente recarregar.`);
                    requestTimerState(currentIssueKey);
                }
            });
        } else {
            const durationSeconds = getDurationFromInputs();
            if (durationSeconds <= 0) {
                clearTimeout(failsafeTimeout);
                showErrorModal("Duração inválida. Configure pelo menos 1 segundo.");
                const currentBtn = document.getElementById('jira-ext-timer-action-button');
                if (currentBtn) currentBtn.disabled = false;
                return;
            }
            const title = getIssueTitle();
            const cityName = getCityName();
            safeSendMessage({
                action: 'startTimer', issueKey: currentIssueKey, issueTitle: title,
                cityName: cityName, durationSeconds: durationSeconds, pageUrl: window.location.href
            }, (response) => {
                clearTimeout(failsafeTimeout);
                const currentBtn = document.getElementById('jira-ext-timer-action-button');
                if (currentBtn) currentBtn.disabled = false;

                if (!response || !response.success) {
                    showErrorModal(`Erro ao iniciar. Tente recarregar.`);
                    resetTimerUI();
                }
            });
        }
    }

    // --- Controle de Auto-Start ---
    function cancelPendingAutoStart() {
        if (autoStartTimerId) {
            clearTimeout(autoStartTimerId);
            autoStartTimerId = null;
        }
        if (restartPhaseTimerId) {
            clearTimeout(restartPhaseTimerId);
            restartPhaseTimerId = null;
        }
    }

    function triggerAutoStart() {
        cancelPendingAutoStart();
        autoStartTimerId = setTimeout(() => {
            const actionButton = document.getElementById('jira-ext-timer-action-button');
            if (!actionButton || actionButton.disabled) return;

            if (actionButton.classList.contains('start')) {
                handleActionButtonClick();
            } 
            else if (actionButton.classList.contains('stop')) {
                handleActionButtonClick(); // Stop
                restartPhaseTimerId = setTimeout(() => {
                    const btnAfterStop = document.getElementById('jira-ext-timer-action-button');
                    if (btnAfterStop && btnAfterStop.classList.contains('start')) {
                        handleActionButtonClick(); // Start
                    }
                }, 1000); 
            }
        }, 1500);
    }

    function setupAutoStartListener() {
        document.addEventListener('click', (e) => {
            const target = e.target;
            if (target.closest('#jira-ext-timer-panel')) return;
            
            const btn = target.closest('button') || target.closest('[role="button"]') || (target.tagName === 'INPUT' && target.type === 'submit' ? target : null);
            if (!btn) return;

            const rawText = btn.innerText || btn.textContent || "";
            const cleanText = rawText.trim().toLowerCase();

            const validCommands = ['salvar', 'save', 'enviar', 'send', 'publicar', 'publish'];
            const isSaveText = validCommands.some(cmd => cleanText === cmd || cleanText.includes(cmd));
            const isSubmitType = btn.type === 'submit';

            if (!isSaveText && !isSubmitType) return;
            if (cleanText.includes('cancelar') || cleanText.includes('cancel')) return;

            const isInsideCommentArea = target.closest('.ak-editor-content-area') ||
                                        target.closest('div[data-testid*="comment"]') ||
                                        target.closest('div[id*="comment"]') ||
                                        target.closest('form');

            if (isInsideCommentArea) {
                triggerAutoStart();
            }
        }, true);

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                const activeElement = document.activeElement;
                if (activeElement) {
                    const isInsideEditor = activeElement.closest('.ak-editor-content-area') || 
                                           activeElement.closest('div[contenteditable="true"]') ||
                                           activeElement.closest('textarea') ||
                                           activeElement.closest('div[data-testid*="comment"]');
                    
                    if (isInsideEditor) {
                        triggerAutoStart();
                    }
                }
            }
        }, true);
    }

    // --- UI e Mensagens ---
    function updateTimerUI(timerData, issueKey) {
        const displayEl = document.getElementById('jira-ext-timer-display');
        const actionButton = document.getElementById('jira-ext-timer-action-button');
        const hoursInput = document.getElementById('jira-ext-timer-hours');
        const minutesInput = document.getElementById('jira-ext-timer-minutes');
        const secondsInput = document.getElementById('jira-ext-timer-seconds');
        const templateDropdown = document.getElementById('jira-ext-template-dropdown');

        if (onPageTimerInterval) {
            clearInterval(onPageTimerInterval);
            onPageTimerInterval = null;
        }

        if (!displayEl || !actionButton || !hoursInput) return;

        let buttonText = 'Iniciar';
        let buttonClass = 'start';
        let displayHTML = 'Timer parado';
        let inputsDisabled = false;

        if (timerData) {
            if (timerData.status === 'running' && timerData.endTime) {
                buttonText = 'Parar';
                buttonClass = 'stop';
                inputsDisabled = true;
                setDurationToInputs(timerData.originalDurationSeconds || 0);

                const updateRunning = () => {
                    const timeLeft = timerData.endTime - Date.now();
                    if (timeLeft > 0) {
                        displayEl.innerHTML = `Tempo restante: ${formatTime(timeLeft)}`;
                    } else {
                        displayEl.innerHTML = `<span class="timer-expired-notification">TEMPO ESGOTADO!</span>`;
                        if (onPageTimerInterval) clearInterval(onPageTimerInterval);
                        onPageTimerInterval = null;
                    }
                };
                updateRunning();
                onPageTimerInterval = setInterval(updateRunning, 1000);

            } else if (timerData.status === 'expired' && timerData.endTime) {
                buttonText = 'Iniciar';
                buttonClass = 'start';
                inputsDisabled = false;
                setDurationToInputs(timerData.originalDurationSeconds || 0);

                const updateExpired = () => {
                    const timeExceeded = Date.now() - timerData.endTime;
                    displayEl.innerHTML = `<span class="timer-expired-notification">TEMPO ESGOTADO!</span>
                                         <span class="timer-exceeded-info">Excedido há: ${formatTime(timeExceeded)}</span>`;
                };
                updateExpired();
                onPageTimerInterval = setInterval(updateExpired, 1000);

            } else if (timerData.status === 'stopped') {
                buttonText = 'Iniciar';
                buttonClass = 'start';
                displayHTML = 'Timer parado.';
                inputsDisabled = false;
                setDurationToInputs(timerData.originalDurationSeconds || 0);
            }
        } else {
             resetTimerUI();
             return;
        }

        actionButton.textContent = buttonText;
        actionButton.className = `jira-ext-timer-action-button ${buttonClass}`;
        actionButton.disabled = false;
        displayEl.innerHTML = displayHTML;
        hoursInput.disabled = inputsDisabled;
        minutesInput.disabled = inputsDisabled;
        secondsInput.disabled = inputsDisabled;
        templateDropdown.disabled = inputsDisabled;
        if (!inputsDisabled) templateDropdown.value = '';
    }

    function resetTimerUI() {
        const displayEl = document.getElementById('jira-ext-timer-display');
        const actionButton = document.getElementById('jira-ext-timer-action-button');
        const hoursInput = document.getElementById('jira-ext-timer-hours');
        const minutesInput = document.getElementById('jira-ext-timer-minutes');
        const secondsInput = document.getElementById('jira-ext-timer-seconds');
        const templateDropdown = document.getElementById('jira-ext-template-dropdown');

        if (onPageTimerInterval) {
            clearInterval(onPageTimerInterval);
            onPageTimerInterval = null;
        }

        if (displayEl) displayEl.innerHTML = 'Timer parado';
        if (actionButton) {
            actionButton.textContent = 'Iniciar';
            actionButton.className = 'jira-ext-timer-action-button start';
            actionButton.disabled = false;
        }
        if (hoursInput) {
            hoursInput.disabled = false;
            if (hoursInput.value === '0' && minutesInput.value === '0' && secondsInput.value === '0') {
                setDurationToInputs(30 * 60);
            }
        }
        if (minutesInput) minutesInput.disabled = false;
        if (secondsInput) secondsInput.disabled = false;
        if (templateDropdown) {
             templateDropdown.disabled = false;
             templateDropdown.value = '';
        }
    }

    function showErrorModal(message) {
        let modal = document.getElementById('jiraExtErrorModal');
        if (modal) modal.remove();

        modal = document.createElement('div');
        modal.id = 'jiraExtErrorModal';
        modal.innerHTML = `
            <div style="position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.6); display:flex; justify-content:center; align-items:center; z-index:2147483647; font-family: sans-serif;">
                <div style="background: var(--timer-bg-color, #fff); color: var(--timer-text-color, #000); padding: 25px; border-radius: 5px; box-shadow: 0 4px 15px rgba(0,0,0,0.2); max-width: 300px; text-align: center;">
                    <p style="margin: 0 0 15px 0; font-size: 14px; line-height: 1.4;">${message}</p>
                    <button id="jiraExtErrorOkButton" style="padding: 8px 15px; background: var(--timer-button-start-bg, #0052CC); color: var(--timer-button-text, #fff); border: none; border-radius: 3px; cursor: pointer; font-size: 14px;">OK</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
        document.getElementById('jiraExtErrorOkButton').addEventListener('click', () => modal.remove(), { once: true });
    }

    // --- Listeners de Mensagem ---
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        const currentKey = getIssueKeyFromURL();
        if (!currentKey || request.issueKey !== currentKey) return true;

        if (request.action === 'updateTimerDisplay' || request.action === 'timerExpiredNotificationDone') {
            updateTimerUI(request.timerData, request.issueKey);
            sendResponse({ status: `CS UI updated` });
        }
        return true;
    });

    chrome.storage.onChanged.addListener((changes, namespace) => {
        if (namespace === 'local') {
            if (changes[GLOBAL_THEME_STORAGE_KEY]) {
                applyCurrentThemeToPagePanel(changes[GLOBAL_THEME_STORAGE_KEY].newValue || 'light');
            }
            if (changes[TEMPLATE_STORAGE_KEY_CS]) {
                const panel = document.getElementById('jira-ext-timer-panel');
                if (panel) loadAndPopulateTemplates(panel);
            }
        }
    });

    // --- Inicialização ---
    function removePanelIfExists() {
        const panel = document.getElementById('jira-ext-timer-panel');
        if (panel) panel.remove();
    }

    function attemptToInjectPanel() {
        const issueKey = getIssueKeyFromURL();
        const panelExists = document.getElementById('jira-ext-timer-panel');

        if (!issueKey) {
            removePanelIfExists();
            return;
        }

        if (panelExists) return;

        const insertionPoint = document.querySelector('div[data-testid="issue.activity.comment"]');
        if (insertionPoint) {
            createTimerPanel(issueKey, insertionPoint);
        }
    }

    let lastUrl = location.href;
    const observer = new MutationObserver((mutations) => {
        attemptToInjectPanel();
        if (location.href !== lastUrl) {
            lastUrl = location.href;
            removePanelIfExists();
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    setupAutoStartListener();
    setTimeout(attemptToInjectPanel, 2000); 

})();