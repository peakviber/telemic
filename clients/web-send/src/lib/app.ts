import {
  buildPairingFragment,
  mergeReceiverTarget,
  parsePairingUrl,
  truncateUtf8,
  type ReceiverTarget,
} from "./protocol";
import {
  detectLocale,
  LOCALES,
  type LocaleCode,
} from "./i18n";
import {
  defaultDeviceName,
  getOrCreateDeviceId,
  getSavedLanguage,
  getStoredDeviceName,
  isIosSafari,
  loadAudioSettings,
  loadSavedReceiver,
  saveAudioSettings,
  saveDeviceName,
  saveLanguage,
  saveReceiver,
  type AudioSettings,
} from "./storage";
import { createQrScanner } from "./qr-scanner";
import { createSenderSession, type SenderState } from "./sender-session";

interface TextState {
  key: string | null;
  args: unknown[];
  level: string;
}

type ActiveSession = ReturnType<typeof createSenderSession>;

const CLIENT_VERSION = "1.0.0";

function element<T extends HTMLElement>(id: string): T {
  const result = document.getElementById(id);
  if (!result) throw new Error(`Missing element: ${id}`);
  return result as T;
}

export function startApp(): void {
  const pairCard = element<HTMLElement>("pairCard");
  const receiverCard = element<HTMLElement>("receiverCard");
  const receiverName = element<HTMLElement>("receiverName");
  const stateBadge = element<HTMLElement>("stateBadge");
  const startStopButton = element<HTMLButtonElement>("startStopBtn");
  const meter = element<HTMLElement>("level");
  const meterTrack = element<HTMLElement>("level").parentElement as HTMLElement;
  const statusLine = element<HTMLElement>("statusLine");
  const networkHint = element<HTMLElement>("localNetworkHint");
  const unsupportedBanner = element<HTMLElement>("unsupportedBanner");
  const unsupportedDetail = element<HTMLElement>("unsupportedDetail");
  const iosBanner = element<HTMLElement>("iosBanner");
  const cancelPairButton = element<HTMLButtonElement>("cancelPairBtn");
  const pairForm = element<HTMLFormElement>("pairForm");
  const pairLink = element<HTMLInputElement>("pairLink");
  const pairError = element<HTMLElement>("pairError");
  const scannerError = element<HTMLElement>("scannerError");
  const pairQrButton = element<HTMLButtonElement>("scanQrBtn");
  const scannerBox = element<HTMLElement>("scannerBox");
  const qrVideo = element<HTMLVideoElement>("qrVideo");
  const scannerStatus = element<HTMLElement>("scannerStatus");
  const stopScanButton = element<HTMLButtonElement>("stopScanBtn");
  const languageAnchor = element<HTMLElement>("languageAnchor");
  const languageToggle = element<HTMLButtonElement>("languageToggle");
  const languageMenu = element<HTMLElement>("languageMenu");
  const languageItems = Array.from(
    languageMenu.querySelectorAll<HTMLButtonElement>("[data-locale]"),
  );
  const receiverMenuAnchor = element<HTMLElement>("receiverMenuAnchor");
  const receiverMenuToggle = element<HTMLButtonElement>("receiverMenuToggle");
  const receiverMenu = element<HTMLElement>("receiverMenu");
  const settingsDialog = element<HTMLDialogElement>("settingsDialog");
  const settingsToggle = element<HTMLButtonElement>("settingsToggle");
  const settingsClose = element<HTMLButtonElement>("settingsClose");
  const settingsNoise = element<HTMLInputElement>("noiseSuppression");
  const settingsAutoGain = element<HTMLInputElement>("autoGain");
  const settingsLowLatency = element<HTMLInputElement>("lowLatency");
  const aboutReceiverAddress = element<HTMLElement>("aboutReceiverAddress");
  const aboutClientVersion = element<HTMLElement>("aboutClientVersion");
  const deviceRow = element<HTMLElement>("deviceRow");
  const deviceNameDisplay = element<HTMLElement>("deviceNameDisplay");
  const deviceNameText = element<HTMLElement>("deviceNameText");
  const editDeviceNameButton = element<HTMLButtonElement>("editDeviceNameBtn");
  const deviceNameForm = element<HTMLFormElement>("deviceNameForm");
  const deviceNameInput = element<HTMLInputElement>("deviceNameInput");
  const deviceAppliesNote = element<HTMLElement>("deviceAppliesNote");
  const switchReceiverButton = element<HTMLButtonElement>("switchReceiverBtn");
  const forgetReceiverButton = element<HTMLButtonElement>("forgetReceiverBtn");

  let language: LocaleCode = detectLocale(
    getSavedLanguage(),
    navigator.languages.length > 0 ? navigator.languages : [navigator.language],
  );
  const deviceId = getOrCreateDeviceId();
  let target: ReceiverTarget | null = loadSavedReceiver();
  let settings: AudioSettings = loadAudioSettings();
  let deviceName = getStoredDeviceName() || defaultDeviceName();
  let activeSession: ActiveSession | null = null;
  let showPairCard = false;
  let currentState: SenderState = "idle";
  let status: TextState = { key: null, args: [], level: "" };
  let pairingError: string | null = null;
  let reconnectHintVisible = false;
  let localNetworkHintVisible = false;
  let editingDeviceName = false;
  let nameChangedDuringSession = false;
  let awaitingNameApply = false;
  let deviceNameAtSessionStart = deviceName;
  let latencyMs: number | null = null;
  let lossPercent: number | null = null;
  let savedDeviceNameBeforeEdit = deviceName;

  function translate(key: string, ...args: unknown[]): string {
    const messages = LOCALES[language].messages as Record<string, unknown>;
    const value = messages[key];
    if (typeof value === "function") {
      return (value as (...values: unknown[]) => string)(...args);
    }
    return typeof value === "string" ? value : key;
  }

  const scanner = createQrScanner(
    {
      button: pairQrButton,
      box: scannerBox,
      video: qrVideo,
      status: scannerStatus,
      error: scannerError,
    },
    translate,
    (value) => {
      const parsed = parsePairingUrl(value);
      if (parsed) applyParsedReceiver(parsed, true);
    },
  );

  function receiverDisplayName(): string {
    return target?.name || target?.addr || translate("unnamedReceiver");
  }

  function missingFeatures(): string[] {
    const missing: string[] = [];
    if (!window.isSecureContext) missing.push(translate("missingHttps"));
    if (!("WebTransport" in window)) missing.push(translate("missingWebTransport"));
    if (!("AudioEncoder" in window)) missing.push(translate("missingWebCodecs"));
    if (!navigator.mediaDevices?.getUserMedia) missing.push(translate("missingMic"));
    return missing;
  }

  function renderLanguageMenu(): void {
    languageToggle.setAttribute("aria-label", translate("languageMenu"));
    for (const item of languageItems) {
      const locale = item.dataset.locale;
      const selected = locale === language;
      item.setAttribute("aria-checked", String(selected));
      item.tabIndex = selected ? 0 : -1;
      if (locale === "en" || locale === "zh") {
        item.textContent = LOCALES[locale].nativeName;
      }
    }
  }

  function renderText(): void {
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    for (const node of document.querySelectorAll<HTMLElement>("[data-i18n]")) {
      const key = node.dataset.i18n;
      if (key) node.textContent = translate(key);
    }
    for (const node of document.querySelectorAll<HTMLElement>("[data-i18n-aria]")) {
      const key = node.dataset.i18nAria;
      if (key) node.setAttribute("aria-label", translate(key));
    }
    pairLink.placeholder = translate("pairLinkPlaceholder");
    renderLanguageMenu();
    scanner.refresh();
    if (pairingError) pairError.textContent = translate(pairingError);
    renderUnsupported();
    renderStatusLine();
    renderReceiver();
  }

  function renderUnsupported(): void {
    const missing = missingFeatures();
    const unsupported = missing.length > 0;
    unsupportedBanner.classList.toggle("hidden", !unsupported);
    if (unsupported) {
      unsupportedDetail.textContent = translate("unsupportedBody", missing.join(", "));
    }
    iosBanner.classList.toggle("hidden", !isIosSafari());
    startStopButton.disabled = unsupported;
  }

  function renderStatusLine(): void {
    if (
      currentState === "active" &&
      status.level !== "error" &&
      status.level !== "warning" &&
      (latencyMs !== null || lossPercent !== null)
    ) {
      statusLine.textContent = translate("latencyLoss", latencyMs, lossPercent);
      statusLine.className = "status-line success";
      statusLine.classList.remove("hidden");
      return;
    }
    statusLine.textContent = status.key ? translate(status.key, ...status.args) : "";
    statusLine.className = `status-line ${status.level}`.trim();
    statusLine.classList.toggle("hidden", statusLine.textContent.length === 0);
  }

  function renderNetworkHints(): void {
    const hints: string[] = [];
    if (localNetworkHintVisible) hints.push(translate("localNetworkHint"));
    if (reconnectHintVisible) hints.push(translate("rescanHint"));
    networkHint.textContent = hints.join(" ");
    networkHint.classList.toggle("hidden", hints.length === 0);
  }

  function renderDeviceName(): void {
    deviceNameText.textContent = deviceName;
    deviceRow.classList.toggle("is-editing", editingDeviceName);
    deviceNameDisplay.classList.toggle("hidden", editingDeviceName);
    deviceNameForm.classList.toggle("hidden", !editingDeviceName);
    deviceAppliesNote.classList.toggle(
      "hidden",
      !activeSession || !nameChangedDuringSession,
    );
  }

  function renderReceiver(): void {
    const showingPair = !target || showPairCard;
    pairCard.classList.toggle("hidden", !showingPair);
    receiverCard.classList.toggle("hidden", showingPair);
    receiverCard.classList.toggle("is-running", activeSession !== null);
    deviceRow.classList.toggle("hidden", showingPair);
    cancelPairButton.classList.toggle("hidden", !target);
    if (target) {
      receiverName.textContent = receiverDisplayName();
    aboutReceiverAddress.textContent = target.addr;
    } else {
      aboutReceiverAddress.textContent = "—";
    }
    aboutClientVersion.textContent = CLIENT_VERSION;

    const stateLabels: Record<SenderState, string> = {
      idle: "ready",
      connecting: "connecting",
      pending: "waitingApproval",
      active: "live",
      standby: "standby",
      reconnecting: "reconnecting",
      denied: "denied",
      expired: "expired",
      error: "ready",
    };
    stateBadge.textContent = translate(stateLabels[currentState]);
    stateBadge.className = `status-pill ${currentState}`;
    startStopButton.textContent = translate(activeSession ? "stop" : "start");
    startStopButton.classList.toggle("is-stop", activeSession !== null);
    startStopButton.setAttribute("aria-pressed", String(activeSession !== null));
    meterTrack.setAttribute("aria-valuenow", String(Math.round(Number(meter.dataset.level || "0") * 100)));
    renderStatusLine();
    renderNetworkHints();
    renderDeviceName();
    settingsNoise.checked = settings.ns;
    settingsAutoGain.checked = settings.agc;
    settingsLowLatency.checked = settings.frameMs === 10;
  }

  function renderPairingError(): void {
    pairError.textContent = pairingError ? translate(pairingError) : "";
    pairError.classList.toggle("hidden", pairingError === null);
  }

  function renderAll(): void {
    renderText();
    renderPairingError();
  }

  function setStatus(key: string | null, args: unknown[] = [], level = ""): void {
    status = { key, args, level };
    renderStatusLine();
  }

  function setPairingError(key: string | null): void {
    pairingError = key;
    renderPairingError();
  }

  function applyParsedReceiver(
    parsed: NonNullable<ReturnType<typeof parsePairingUrl>>,
    updateHash: boolean,
  ): void {
    scanner.stop();
    target = mergeReceiverTarget(target, parsed);
    saveReceiver(target);
    showPairCard = false;
    setPairingError(null);
    pairLink.value = "";
    reconnectHintVisible = false;
    localNetworkHintVisible = false;
    currentState = "idle";
    status = { key: null, args: [], level: "" };
    latencyMs = null;
    lossPercent = null;
    if (updateHash) {
      history.replaceState(null, "", buildPairingFragment(target));
    }
    renderAll();
  }

  async function switchReceiver(): Promise<void> {
    closeReceiverMenu();
    if (activeSession) await activeSession.stop();
    activeSession = null;
    showPairCard = true;
    currentState = "idle";
    status = { key: null, args: [], level: "" };
    setPairingError(null);
    renderAll();
  }

  async function forgetReceiver(): Promise<void> {
    closeReceiverMenu();
    if (activeSession) await activeSession.stop();
    activeSession = null;
    target = null;
    saveReceiver(null);
    showPairCard = true;
    currentState = "idle";
    status = { key: null, args: [], level: "" };
    setPairingError(null);
    if (location.hash) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    renderAll();
  }

  async function toggleMicrophone(): Promise<void> {
    if (activeSession) {
      await activeSession.stop();
      return;
    }
    if (!target) return;
    scanner.stop();
    latencyMs = null;
    lossPercent = null;
    nameChangedDuringSession = false;
    awaitingNameApply = false;
    deviceNameAtSessionStart = deviceName;
    const session = createSenderSession({
      target,
      deviceId,
      deviceName: truncateUtf8(deviceName.trim() || defaultDeviceName()),
      settings,
      onState(nextState) {
        currentState = nextState;
        if (nextState === "connecting" || nextState === "reconnecting") {
          latencyMs = null;
          lossPercent = null;
        }
        if (
          nameChangedDuringSession &&
          (nextState === "connecting" || nextState === "reconnecting")
        ) {
          awaitingNameApply = true;
        }
        if (nextState === "active" && awaitingNameApply) {
          nameChangedDuringSession = false;
          awaitingNameApply = false;
          deviceNameAtSessionStart = deviceName;
        }
        renderReceiver();
      },
      onStatus(key, args = [], level = "") {
        setStatus(key, args, level);
      },
      onTargetChanged(nextTarget) {
        target = nextTarget;
        saveReceiver(target);
        renderReceiver();
      },
      onLevel(level) {
        meter.style.width = `${Math.max(0, Math.min(1, level)) * 100}%`;
        meter.dataset.level = String(level);
        meterTrack.setAttribute("aria-valuenow", String(Math.round(level * 100)));
      },
      onLatency(latency) {
        latencyMs = latency;
        renderStatusLine();
      },
      onLoss(packets, concealed) {
        const total = packets + concealed;
        lossPercent = total > 0 ? (concealed / total) * 100 : null;
        renderStatusLine();
      },
      onReconnectHint(show) {
        reconnectHintVisible = show;
        renderNetworkHints();
      },
      onLocalNetworkHint(show) {
        localNetworkHintVisible = show;
        renderNetworkHints();
      },
      onExpired() {
        showPairCard = true;
        setPairingError("pairingExpired");
        setStatus("pairingExpired", [], "error");
        saveReceiver(target);
        renderAll();
      },
      onStopped() {
        activeSession = null;
        renderReceiver();
      },
    });
    activeSession = session;
    renderReceiver();
    try {
      await session.start();
    } catch {
      renderReceiver();
    }
  }

  function setAudioSettings(next: AudioSettings): void {
    settings = next;
    saveAudioSettings(settings);
    if (activeSession) {
      void activeSession.updateSettings(settings).catch((error: unknown) => {
        setStatus("statusMicError", [error instanceof Error ? error.message : String(error)], "error");
      });
    }
    renderReceiver();
  }

  function openDeviceNameEditor(): void {
    savedDeviceNameBeforeEdit = deviceName;
    editingDeviceName = true;
    deviceNameInput.value = deviceName;
    renderDeviceName();
    deviceNameInput.focus();
    deviceNameInput.select();
  }

  function finishDeviceNameEdit(save: boolean): void {
    if (!editingDeviceName) return;
    editingDeviceName = false;
    if (save) {
      deviceName = truncateUtf8(deviceNameInput.value.trim() || defaultDeviceName());
      saveDeviceName(deviceName);
      if (activeSession) {
        activeSession.setDeviceName(deviceName);
        nameChangedDuringSession = deviceName !== deviceNameAtSessionStart;
      } else {
        nameChangedDuringSession = false;
      }
    } else {
      deviceName = savedDeviceNameBeforeEdit;
    }
    renderDeviceName();
  }

  function setLanguageMenu(open: boolean, focusSelected = false): void {
    languageMenu.classList.toggle("hidden", !open);
    languageToggle.setAttribute("aria-expanded", String(open));
    if (open && focusSelected) {
      const selected = languageItems.find((item) => item.dataset.locale === language);
      selected?.focus();
    }
  }

  function setReceiverMenu(open: boolean, focusFirst = false): void {
    receiverMenu.classList.toggle("hidden", !open);
    receiverMenuToggle.setAttribute("aria-expanded", String(open));
    if (open && focusFirst) switchReceiverButton.focus();
  }

  function closeReceiverMenu(): void {
    setReceiverMenu(false);
  }

  function focusMenuItem(
    items: HTMLButtonElement[],
    current: HTMLButtonElement,
    offset: number,
  ): void {
    const index = items.indexOf(current);
    const nextIndex = (index + offset + items.length) % items.length;
    items[nextIndex]?.focus();
  }

  languageToggle.addEventListener("click", () => {
    setLanguageMenu(languageMenu.classList.contains("hidden"), true);
  });
  languageToggle.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setLanguageMenu(true, true);
    }
  });
  languageMenu.addEventListener("click", (event: MouseEvent) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-locale]");
    const selected = button?.dataset.locale;
    if (selected === "en" || selected === "zh") {
      language = selected;
      saveLanguage(language);
      setLanguageMenu(false);
      renderAll();
    }
  });
  languageMenu.addEventListener("keydown", (event: KeyboardEvent) => {
    const current = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-locale]");
    if (event.key === "Escape") {
      event.preventDefault();
      setLanguageMenu(false);
      languageToggle.focus();
    } else if (current && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      focusMenuItem(languageItems, current, event.key === "ArrowDown" ? 1 : -1);
    } else if (current && event.key === "Home") {
      event.preventDefault();
      languageItems[0]?.focus();
    } else if (current && event.key === "End") {
      event.preventDefault();
      languageItems.at(-1)?.focus();
    } else if (event.key === "Tab") {
      setLanguageMenu(false);
    }
  });

  receiverMenuToggle.addEventListener("click", () => {
    setReceiverMenu(receiverMenu.classList.contains("hidden"), true);
  });
  receiverMenuToggle.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setReceiverMenu(true, true);
    }
  });
  receiverMenu.addEventListener("keydown", (event: KeyboardEvent) => {
    const items = [switchReceiverButton, forgetReceiverButton];
    const current = (event.target as HTMLElement).closest<HTMLButtonElement>('[role="menuitem"]');
    if (event.key === "Escape") {
      event.preventDefault();
      closeReceiverMenu();
      receiverMenuToggle.focus();
    } else if (current && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      focusMenuItem(items, current, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Home") {
      event.preventDefault();
      switchReceiverButton.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      forgetReceiverButton.focus();
    } else if (event.key === "Tab") {
      closeReceiverMenu();
    }
  });

  document.addEventListener("pointerdown", (event: PointerEvent) => {
    const node = event.target;
    if (node instanceof Node && !languageAnchor.contains(node)) setLanguageMenu(false);
    if (node instanceof Node && !receiverMenuAnchor.contains(node)) closeReceiverMenu();
  });
  document.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (!languageMenu.classList.contains("hidden")) {
        setLanguageMenu(false);
        languageToggle.focus();
      }
      closeReceiverMenu();
    }
  });

  settingsToggle.addEventListener("click", () => {
    setLanguageMenu(false);
    closeReceiverMenu();
    settingsDialog.showModal();
  });
  settingsClose.addEventListener("click", () => settingsDialog.close());
  settingsDialog.addEventListener("click", (event: MouseEvent) => {
    if (event.target === settingsDialog) settingsDialog.close();
  });

  startStopButton.addEventListener("click", () => void toggleMicrophone());
  pairForm.addEventListener("submit", (event: SubmitEvent) => {
    event.preventDefault();
    const parsed = parsePairingUrl(pairLink.value);
    if (parsed) {
      applyParsedReceiver(parsed, true);
    } else {
      setPairingError("pairInvalid");
    }
  });
  pairLink.addEventListener("input", () => setPairingError(null));
  pairQrButton.addEventListener("click", () => void scanner.start());
  stopScanButton.addEventListener("click", scanner.stop);
  cancelPairButton.addEventListener("click", () => {
    scanner.stop();
    showPairCard = false;
    setPairingError(null);
    scanner.setError(null);
    renderAll();
  });
  switchReceiverButton.addEventListener("click", () => void switchReceiver());
  forgetReceiverButton.addEventListener("click", () => void forgetReceiver());
  editDeviceNameButton.addEventListener("click", openDeviceNameEditor);
  deviceNameForm.addEventListener("submit", (event: SubmitEvent) => {
    event.preventDefault();
    finishDeviceNameEdit(true);
  });
  deviceNameInput.addEventListener("blur", () => finishDeviceNameEdit(true));
  deviceNameInput.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      finishDeviceNameEdit(false);
      editDeviceNameButton.focus();
    }
    if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      finishDeviceNameEdit(true);
      editDeviceNameButton.focus();
    }
  });

  settingsNoise.addEventListener("change", () => {
    setAudioSettings({ ...settings, ns: settingsNoise.checked });
  });
  settingsAutoGain.addEventListener("change", () => {
    setAudioSettings({ ...settings, agc: settingsAutoGain.checked });
  });
  settingsLowLatency.addEventListener("change", () => {
    setAudioSettings({ ...settings, frameMs: settingsLowLatency.checked ? 10 : 20 });
  });

  window.addEventListener("hashchange", () => {
    const parsed = parsePairingUrl(location.hash);
    if (!parsed) return;
    if (activeSession) {
      void activeSession.stop().then(() => {
        const latest = parsePairingUrl(location.hash);
        if (latest) applyParsedReceiver(latest, false);
      });
    } else {
      applyParsedReceiver(parsed, false);
    }
  });
  window.addEventListener("pagehide", () => {
    scanner.stop();
    if (activeSession) void activeSession.stop();
  });

  const hashTarget = parsePairingUrl(location.hash);
  if (hashTarget) applyParsedReceiver(hashTarget, false);
  else if (target) showPairCard = false;
  else showPairCard = true;
  if (deviceName) saveDeviceName(deviceName);
  renderAll();
  renderUnsupported();
}
