// Interactive macOS desktop shell: menu bar clock, language dropdown, mobile drawer,
// draggable/focusable windows, copy button, and live Telemic Receive popover
// (auto-demo + optional local Web Audio microphone level meter).

const DESKTOP_BREAKPOINT = 960;

export function initDesktop(): void {
  initClock();
  initLanguageMenu();
  initMobileDrawer();
  initCopyButtons();
  initPopover();
  initWindows();
}

function initClock(): void {
  const clockEl = document.getElementById("menubarClock");
  if (!clockEl) return;
  const locale = document.documentElement.dataset.locale === "zh" ? "zh-CN" : "en-US";

  const render = () => {
    const now = new Date();
    const weekday = now.toLocaleDateString(locale, { weekday: "short" });
    const time = now.toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
      hour12: locale === "en-US",
    });
    clockEl.textContent = `${weekday} ${time}`;
  };
  render();
  window.setInterval(render, 30_000);
}

function initLanguageMenu(): void {
  const wrap = document.getElementById("langMenuWrap");
  const btn = document.getElementById("langMenuBtn");
  const menu = document.getElementById("langMenu");
  if (!wrap || !btn || !menu) return;

  const setOpen = (open: boolean) => {
    menu.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", String(open));
  };

  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(menu.classList.contains("hidden"));
  });

  document.addEventListener("click", (event) => {
    if (!wrap.contains(event.target as Node)) setOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });
}

function initMobileDrawer(): void {
  const btn = document.getElementById("mobileMenuBtn");
  const drawer = document.getElementById("mobileNavDrawer");
  if (!btn || !drawer) return;

  const setOpen = (open: boolean) => {
    drawer.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", String(open));
  };

  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(drawer.classList.contains("hidden"));
  });

  for (const link of drawer.querySelectorAll<HTMLElement>("[data-mobile-close]")) {
    link.addEventListener("click", () => setOpen(false));
  }

  document.addEventListener("click", (event) => {
    if (!drawer.contains(event.target as Node) && !btn.contains(event.target as Node)) {
      setOpen(false);
    }
  });
}

function initCopyButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(".copy-btn")) {
    button.addEventListener("click", async () => {
      const value = button.dataset.copy ?? "";
      try {
        await navigator.clipboard.writeText(value);
      } catch {
        return;
      }
      const label = button.querySelector("span");
      const copyIcon = button.querySelector(".copy-icon");
      const checkIcon = button.querySelector(".check-icon");
      if (label) label.textContent = button.dataset.copiedLabel ?? "Copied";
      copyIcon?.classList.add("hidden");
      checkIcon?.classList.remove("hidden");
      window.setTimeout(() => {
        if (label) label.textContent = button.dataset.copyLabel ?? "Copy";
        copyIcon?.classList.remove("hidden");
        checkIcon?.classList.add("hidden");
      }, 1500);
    });
  }
}

function initPopover(): void {
  const popover = document.getElementById("telemicPopover");
  const toggleBtn = document.getElementById("menubarPopoverBtn");
  if (!popover || !toggleBtn) return;

  const setOpen = (open: boolean) => {
    popover.classList.toggle("is-closed", !open);
    toggleBtn.setAttribute("aria-expanded", String(open));
    toggleBtn.classList.toggle("is-active", open);
  };

  // Sync initial button highlight
  toggleBtn.classList.toggle("is-active", !popover.classList.contains("is-closed"));

  toggleBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(popover.classList.contains("is-closed"));
  });

  // Segmented Receive / Send tabs
  const receivePanel = document.getElementById("ppReceivePanel");
  const sendPanel = document.getElementById("ppSendPanel");
  const segButtons = Array.from(popover.querySelectorAll<HTMLButtonElement>("[data-pp-mode]"));
  for (const seg of segButtons) {
    seg.addEventListener("click", () => {
      const mode = seg.dataset.ppMode;
      for (const b of segButtons) {
        const active = b === seg;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      }
      receivePanel?.classList.toggle("hidden", mode !== "receive");
      sendPanel?.classList.toggle("hidden", mode !== "send");
    });
  }

  // Expandable QR code
  const qrBtn = document.getElementById("ppQrBtn");
  const qrBtnText = document.getElementById("ppQrBtnText");
  const qrBox = document.getElementById("ppQrBox");
  if (qrBtn && qrBox && qrBtnText) {
    qrBtn.addEventListener("click", () => {
      const nextOpen = qrBox.classList.contains("hidden");
      qrBox.classList.toggle("hidden", !nextOpen);
      qrBtn.setAttribute("aria-expanded", String(nextOpen));
      qrBtnText.textContent = nextOpen
        ? (popover.dataset.qrHide ?? "Hide QR code")
        : (popover.dataset.qrShow ?? "Show QR code");
    });
  }

  // Live level meter (auto-demo + optional local microphone via Web Audio API)
  const meterFill = document.getElementById("ppMeterFill");
  const meterDb = document.getElementById("ppMeterDb");
  const bsPreviewMeter = document.getElementById("bsPreviewMeter");
  const micBtn = document.getElementById("ppMicBtn");
  const micBtnText = document.getElementById("ppMicBtnText");
  const micIconOn = document.getElementById("ppMicIconOn");
  const micIconOff = document.getElementById("ppMicIconOff");
  const micHint = document.getElementById("ppMicHint");
  const senderName = document.getElementById("ppSenderName");
  const senderMeta = document.getElementById("ppSenderMeta");
  const statusText = document.getElementById("ppStatusText");
  const menubarDot = document.getElementById("menubarLiveDot");

  let audioCtx: AudioContext | null = null;
  let mediaStream: MediaStream | null = null;
  let analyser: AnalyserNode | null = null;
  let timeDomain: Uint8Array<ArrayBuffer> | null = null;
  let rafId = 0;
  let phase = 0;

  const setMeter = (level: number) => {
    const clamped = Math.max(0.04, Math.min(1, level));
    const pct = `${Math.round(clamped * 100)}%`;
    if (meterFill) meterFill.style.width = pct;
    if (bsPreviewMeter) bsPreviewMeter.style.width = pct;
    if (meterDb) {
      const db = Math.round(20 * Math.log10(Math.max(0.003, clamped)));
      meterDb.textContent = `${db} dB`;
    }
    if (menubarDot) {
      menubarDot.style.opacity = String(0.55 + clamped * 0.45);
    }
  };

  const stopLocalMic = () => {
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = null;
    }
    if (audioCtx) {
      void audioCtx.close();
      audioCtx = null;
    }
    analyser = null;
    timeDomain = null;
    if (micBtn) {
      micBtn.setAttribute("aria-pressed", "false");
      micBtn.classList.remove("is-recording");
    }
    if (micBtnText) micBtnText.textContent = popover.dataset.tryMic ?? "Try with your mic";
    micIconOn?.classList.remove("hidden");
    micIconOff?.classList.add("hidden");
    if (senderName) senderName.textContent = popover.dataset.senderDemo ?? "iPhone 16 Pro · Safari";
    if (senderMeta) senderMeta.textContent = popover.dataset.metaDemo ?? "";
    if (statusText) statusText.textContent = popover.dataset.statusLive ?? "Live";
  };

  const startLocalMic = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      if (micHint) micHint.textContent = popover.dataset.micDenied ?? "Microphone unavailable.";
      return;
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      timeDomain = new Uint8Array(new ArrayBuffer(analyser.fftSize));

      if (micBtn) {
        micBtn.setAttribute("aria-pressed", "true");
        micBtn.classList.add("is-recording");
      }
      if (micBtnText) micBtnText.textContent = popover.dataset.stopMic ?? "Stop mic test";
      micIconOn?.classList.add("hidden");
      micIconOff?.classList.remove("hidden");
      if (senderName) senderName.textContent = popover.dataset.senderMic ?? "This Browser · Local Mic";
      if (senderMeta) senderMeta.textContent = popover.dataset.metaMic ?? "";
      if (statusText) statusText.textContent = popover.dataset.statusMic ?? "Your Mic · Live";
    } catch {
      stopLocalMic();
      if (micHint) micHint.textContent = popover.dataset.micDenied ?? "Mic permission denied.";
    }
  };

  micBtn?.addEventListener("click", () => {
    if (mediaStream) stopLocalMic();
    else void startLocalMic();
  });

  window.addEventListener("pagehide", stopLocalMic);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tick = () => {
    if (analyser && timeDomain) {
      analyser.getByteTimeDomainData(timeDomain);
      let sum = 0;
      for (let i = 0; i < timeDomain.length; i += 1) {
        const v = (timeDomain[i]! - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / timeDomain.length);
      setMeter(Math.min(1, rms * 4.2));
    } else if (!reducedMotion) {
      phase += 0.045;
      // Speech-like envelope cadence
      const wave =
        0.26 +
        0.24 * Math.sin(phase) * Math.sin(phase * 0.37) +
        0.18 * Math.abs(Math.sin(phase * 1.9));
      setMeter(wave);
    } else {
      setMeter(0.42);
    }
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);
  window.addEventListener("pagehide", () => window.cancelAnimationFrame(rafId));
}

function initWindows(): void {
  if (document.documentElement.dataset.desktopHome !== "true") return;

  const windows = Array.from(document.querySelectorAll<HTMLElement>(".os-window"));
  if (windows.length === 0) return;

  let topZ = 20;

  const isDesktop = () => window.innerWidth >= DESKTOP_BREAKPOINT;

  const syncDock = () => {
    for (const win of windows) {
      const id = win.dataset.window;
      if (!id) continue;
      const dockBtn = document.querySelector<HTMLElement>(`[data-dock-for="${id}"]`);
      dockBtn?.classList.toggle("is-open", win.classList.contains("is-open"));
    }
  };

  const focusWindow = (win: HTMLElement) => {
    topZ += 1;
    win.style.zIndex = String(topZ);
    for (const other of windows) {
      other.classList.toggle("is-focused", other === win);
    }
  };

  const openWindow = (id: string) => {
    const win = windows.find((w) => w.dataset.window === id);
    if (!win) return;

    if (!isDesktop()) {
      win.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    win.classList.add("is-open");
    focusWindow(win);
    syncDock();
  };

  const closeWindow = (id: string) => {
    const win = windows.find((w) => w.dataset.window === id);
    if (!win || !isDesktop()) return;
    win.classList.remove("is-open", "is-focused", "is-expanded");
    syncDock();
  };

  // Triggers from menu bar, desktop icons, dock, and in-window buttons
  for (const trigger of document.querySelectorAll<HTMLElement>("[data-open-window]")) {
    trigger.addEventListener("click", (event) => {
      const targetId = trigger.dataset.openWindow;
      if (!targetId) return;
      event.preventDefault();
      openWindow(targetId);
    });
  }

  for (const closeBtn of document.querySelectorAll<HTMLElement>("[data-close-window]")) {
    closeBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const targetId = closeBtn.dataset.closeWindow;
      if (targetId) closeWindow(targetId);
    });
  }

  for (const expandBtn of document.querySelectorAll<HTMLElement>("[data-toggle-expand]")) {
    expandBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      const targetId = expandBtn.dataset.toggleExpand;
      const win = windows.find((w) => w.dataset.window === targetId);
      if (!win || !isDesktop()) return;
      win.classList.toggle("is-expanded");
      focusWindow(win);
    });
  }

  // Click anywhere on a window to bring it to front, drag by title bar
  for (const win of windows) {
    win.addEventListener("pointerdown", () => {
      if (isDesktop()) focusWindow(win);
    });

    const handle = win.querySelector<HTMLElement>("[data-drag-handle]");
    if (!handle) continue;

    handle.addEventListener("pointerdown", (event) => {
      if (!isDesktop() || win.classList.contains("is-expanded")) return;
      if ((event.target as HTMLElement).closest("button, a")) return;

      event.preventDefault();
      focusWindow(win);

      const rect = win.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const origLeft = rect.left;
      const origTop = rect.top;

      // Switch to explicit left/top positioning on first drag
      win.style.left = `${origLeft}px`;
      win.style.top = `${origTop}px`;
      win.style.right = "auto";
      win.style.transform = "none";

      handle.setPointerCapture(event.pointerId);

      const onMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        const nextLeft = Math.max(-rect.width + 120, Math.min(window.innerWidth - 120, origLeft + dx));
        const nextTop = Math.max(36, Math.min(window.innerHeight - 64, origTop + dy));
        win.style.left = `${nextLeft}px`;
        win.style.top = `${nextTop}px`;
      };

      const onUp = () => {
        handle.releasePointerCapture(event.pointerId);
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
      };

      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });
  }

  // Support hash deep-links like /#setup, /#faq, /#compare
  const hashMap: Record<string, string> = {
    "#setup": "setup",
    "#faq": "faq",
    "#compare": "compare",
    "#browser": "browser-send",
    "#rdp": "rdp",
  };
  const initialHash = hashMap[window.location.hash];
  if (initialHash) openWindow(initialHash);

  syncDock();
}
