export function initDesktop(): void {
  initClock();
  initLanguageMenu();
  initMobileDrawer();
  initCopyButtons();
  initPopover();
  initWindows();
}

function initClock(): void {
  const el = document.getElementById("menubarClock");
  if (!el) return;
  const lang = document.documentElement.lang || "en";
  const fmt = new Intl.DateTimeFormat(lang, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const update = () => {
    el.textContent = fmt.format(new Date());
  };
  update();
  window.setInterval(update, 15_000);
}

function initLanguageMenu(): void {
  const trigger = document.getElementById("langMenuBtn");
  const menu = document.getElementById("langMenu");
  if (!trigger || !menu) return;

  const setOpen = (open: boolean) => {
    menu.classList.toggle("hidden", !open);
    trigger.setAttribute("aria-expanded", String(open));
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(menu.classList.contains("hidden"));
  });

  document.addEventListener("click", (e) => {
    if (!menu.contains(e.target as Node) && e.target !== trigger) {
      setOpen(false);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setOpen(false);
  });
}

function initMobileDrawer(): void {
  const trigger = document.getElementById("mobileMenuBtn");
  const drawer = document.getElementById("mobileNavDrawer");
  if (!trigger || !drawer) return;

  const setOpen = (open: boolean) => {
    drawer.classList.toggle("hidden", !open);
    trigger.setAttribute("aria-expanded", String(open));
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(drawer.classList.contains("hidden"));
  });

  drawer.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", () => setOpen(false));
  });

  document.addEventListener("click", (e) => {
    if (!drawer.contains(e.target as Node) && e.target !== trigger) {
      setOpen(false);
    }
  });
}

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function initCopyButtons(): void {
  document.querySelectorAll<HTMLButtonElement>(".copy-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const value = btn.dataset.copy ?? "";
      if (!value) return;
      const ok = await copyToClipboard(value);
      if (!ok) return;
      const labelEl = btn.querySelector("span");
      const copied = btn.dataset.copiedLabel ?? "Copied";
      const copy = btn.dataset.copyLabel ?? "Copy";
      btn.classList.add("is-copied");
      if (labelEl) labelEl.textContent = copied;
      window.setTimeout(() => {
        btn.classList.remove("is-copied");
        if (labelEl) labelEl.textContent = copy;
      }, 1800);
    });
  });
}

function initPopover(): void {
  const popover = document.getElementById("telemicPopover");
  const toggleBtn = document.getElementById("menubarPopoverBtn");
  if (!popover || !toggleBtn) return;

  const roleIconReceive = document.getElementById("ppRoleIconReceive");
  const roleIconSend = document.getElementById("ppRoleIconSend");
  const headerTitle = document.getElementById("ppHeaderTitle");
  const headerSubtitle = document.getElementById("ppHeaderSubtitle");
  const receiveToggleBtn = document.getElementById("ppReceiveToggleBtn");
  const receivePanel = document.getElementById("ppReceivePanel");
  const sendPanel = document.getElementById("ppSendPanel");
  const micNote = document.getElementById("ppMicNote");
  const qrBtn = document.getElementById("ppQrBtn");
  const qrBox = document.getElementById("ppQrBox");
  const copyLinkBtn = document.getElementById("ppCopyLinkBtn");
  const copyLinkText = document.getElementById("ppCopyLinkText");
  const netBtn = document.getElementById("ppNetBtn");
  const moreBtn = document.getElementById("ppMoreBtn");
  const moreMenu = document.getElementById("ppMoreMenu");
  const modeButtons = popover.querySelectorAll<HTMLButtonElement>("[data-pp-mode]");
  const peerRows = popover.querySelectorAll<HTMLElement>(".pp-peer-row[data-peer]");
  const muteButtons = popover.querySelectorAll<HTMLButtonElement>("[data-mute-peer]");

  const ds = popover.dataset;
  let mode: "receive" | "send" = "receive";
  let receiving = true;
  let selectedPeer: "iphone" | "browser" | "mac" = "iphone";
  let mutedPeers = new Set<string>();
  let usingTailnet = true;

  let micActive = false;
  let audioCtx: AudioContext | null = null;
  let mediaStream: MediaStream | null = null;
  let analyser: AnalyserNode | null = null;
  let timeDomain: Uint8Array<ArrayBuffer> | null = null;
  let rafId = 0;

  const syncHeader = () => {
    if (mode === "send") {
      roleIconReceive?.classList.add("hidden");
      roleIconSend?.classList.remove("hidden");
      if (headerTitle) headerTitle.textContent = ds.sendHeader ?? "Send microphone";
      if (headerSubtitle) headerSubtitle.textContent = ds.sendSubtitle ?? "";
      receiveToggleBtn?.classList.add("hidden");
    } else {
      roleIconReceive?.classList.remove("hidden");
      roleIconSend?.classList.add("hidden");
      receiveToggleBtn?.classList.remove("hidden");
      if (headerTitle) {
        headerTitle.textContent = receiving
          ? (ds.receivingFrom ?? "Receiving")
          : (ds.receivingStopped ?? "Not receiving");
      }
      if (headerSubtitle) {
        headerSubtitle.textContent = receiving
          ? (ds.receivingSubtitle ?? "Telemic virtual mic")
          : (ds.stoppedSubtitle ?? "");
      }
      if (receiveToggleBtn) {
        receiveToggleBtn.textContent = receiving
          ? (ds.stopReceiving ?? "Stop")
          : (ds.startReceiving ?? "Start");
      }
    }
  };

  const stopMic = () => {
    micActive = false;
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    timeDomain = null;
  };

  const syncPeersUI = () => {
    peerRows.forEach((row) => {
      const id = row.dataset.peer ?? "";
      const isSelected = receiving && id === selectedPeer;
      row.classList.toggle("is-selected", isSelected);
      row.setAttribute("aria-checked", String(isSelected));
      const fill = row.querySelector<HTMLElement>(".pp-meter-fill");
      if (fill && !isSelected) {
        fill.style.width = "0%";
      }
    });
    if (micNote) {
      micNote.classList.toggle("hidden", !(receiving && selectedPeer === "browser" && micActive));
    }
  };

  const selectPeer = async (peer: "iphone" | "browser" | "mac") => {
    if (!receiving) {
      receiving = true;
      syncHeader();
    }
    if (peer !== "browser") {
      stopMic();
      selectedPeer = peer;
      syncPeersUI();
      return;
    }

    // Clicked "This browser" — request local mic so user can drive the real meter
    if (micActive && selectedPeer === "browser") return;
    selectedPeer = "browser";
    syncPeersUI();

    if (!navigator.mediaDevices?.getUserMedia) {
      if (micNote) {
        micNote.textContent = ds.micDenied ?? "";
        micNote.classList.remove("hidden");
      }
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
      micActive = true;
      if (micNote) {
        micNote.textContent = ds.micLiveNote ?? "";
        micNote.classList.remove("hidden");
      }
    } catch {
      stopMic();
      if (micNote) {
        micNote.textContent = ds.micDenied ?? "";
        micNote.classList.remove("hidden");
      }
    }
  };

  const setOpen = (open: boolean, fromUserClick = false) => {
    popover.classList.toggle("is-closed", !open);
    popover.toggleAttribute("inert", !open);
    toggleBtn.setAttribute("aria-expanded", String(open));
    toggleBtn.classList.toggle("is-active", open);
    if (!open) {
      stopMic();
      if (selectedPeer === "browser") {
        selectedPeer = "iphone";
        syncPeersUI();
      }
      moreMenu?.classList.add("hidden");
      moreBtn?.setAttribute("aria-expanded", "false");
    } else if (fromUserClick && window.innerWidth < 960) {
      popover.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  // Initialize inert state cleanly
  popover.toggleAttribute("inert", popover.classList.contains("is-closed"));

  toggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !popover.classList.contains("is-closed");
    setOpen(!isOpen, true);
  });

  receiveToggleBtn?.addEventListener("click", () => {
    receiving = !receiving;
    if (!receiving) {
      stopMic();
      if (selectedPeer === "browser") selectedPeer = "iphone";
    }
    syncHeader();
    syncPeersUI();
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.ppMode === "send" ? "send" : "receive";
      if (next === mode) return;
      mode = next;
      if (mode === "send") {
        stopMic();
        if (selectedPeer === "browser") selectedPeer = "iphone";
      }
      modeButtons.forEach((b) => {
        const active = b.dataset.ppMode === mode;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      receivePanel?.classList.toggle("hidden", mode !== "receive");
      sendPanel?.classList.toggle("hidden", mode !== "send");
      syncHeader();
      syncPeersUI();
    });
  });

  peerRows.forEach((row) => {
    const peer = row.dataset.peer as "iphone" | "browser" | "mac" | undefined;
    if (!peer) return;
    row.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest(".pp-mute-btn")) return;
      void selectPeer(peer);
    });
    row.addEventListener("keydown", (e) => {
      if ((e.target as HTMLElement).closest(".pp-mute-btn")) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        void selectPeer(peer);
      }
    });
  });

  muteButtons.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const peer = btn.dataset.mutePeer ?? "";
      if (!peer) return;
      if (mutedPeers.has(peer)) {
        mutedPeers.delete(peer);
      } else {
        mutedPeers.add(peer);
      }
      const isMuted = mutedPeers.has(peer);
      btn.classList.toggle("is-muted", isMuted);
      btn.querySelector(".pp-vol-on")?.classList.toggle("hidden", isMuted);
      btn.querySelector(".pp-vol-off")?.classList.toggle("hidden", !isMuted);
    });
  });

  qrBtn?.addEventListener("click", () => {
    if (!qrBox) return;
    const willShow = qrBox.classList.contains("hidden");
    qrBox.classList.toggle("hidden", !willShow);
    qrBtn.setAttribute("aria-expanded", String(willShow));
    qrBtn.classList.toggle("is-active", willShow);
    const label = willShow ? (ds.hideQr ?? "Hide QR code") : (ds.showQr ?? "Show QR code");
    qrBtn.setAttribute("aria-label", label);
    qrBtn.setAttribute("title", label);
  });

  copyLinkBtn?.addEventListener("click", async () => {
    const link = ds.sendUrl ?? "https://send.telemic.app";
    const ok = await copyToClipboard(link);
    if (!ok) return;
    if (copyLinkText) {
      copyLinkText.textContent = ds.linkCopied ?? "Link copied";
      window.setTimeout(() => {
        copyLinkText.textContent = ds.copyLink ?? "Copy Link";
      }, 1600);
    }
  });

  netBtn?.addEventListener("click", () => {
    usingTailnet = !usingTailnet;
    netBtn.textContent = usingTailnet
      ? (ds.networkTailnet ?? "Tailnet · 100.64.0.12")
      : (ds.networkLan ?? "LAN · 192.168.1.42");
  });

  moreBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!moreMenu) return;
    const open = moreMenu.classList.contains("hidden");
    moreMenu.classList.toggle("hidden", !open);
    moreBtn.setAttribute("aria-expanded", String(open));
  });

  document.addEventListener("click", (e) => {
    if (moreMenu && !moreMenu.contains(e.target as Node) && e.target !== moreBtn) {
      moreMenu.classList.add("hidden");
      moreBtn?.setAttribute("aria-expanded", "false");
    }
  });

  // Live level meter loop
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let phase = 0;

  const setMeterForPeer = (peer: string, level: number) => {
    const fill = popover.querySelector<HTMLElement>(`[data-meter-for="${peer}"]`);
    if (!fill) return;
    const clamped = Math.max(0, Math.min(1, level));
    fill.style.width = `${Math.round(clamped * 100)}%`;
  };

  const tick = () => {
    if (mode === "receive" && receiving) {
      if (mutedPeers.has(selectedPeer)) {
        setMeterForPeer(selectedPeer, 0);
      } else if (selectedPeer === "browser" && micActive && analyser && timeDomain) {
        analyser.getByteTimeDomainData(timeDomain);
        let sum = 0;
        for (let i = 0; i < timeDomain.length; i += 1) {
          const v = (timeDomain[i]! - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / timeDomain.length);
        setMeterForPeer("browser", Math.min(1, rms * 4.4));
      } else if (reducedMotion) {
        setMeterForPeer(selectedPeer, 0.36);
      } else {
        phase += 0.085;
        const base = selectedPeer === "mac" ? 0.22 : 0.28;
        const wave =
          base +
          0.26 * Math.sin(phase) * Math.sin(phase * 0.37) +
          0.18 * Math.abs(Math.sin(phase * 1.9));
        setMeterForPeer(selectedPeer, wave);
      }
    }
    rafId = window.requestAnimationFrame(tick);
  };

  const startLoop = () => {
    if (!rafId) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const stopLoop = () => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  startLoop();
  window.addEventListener("pagehide", () => {
    stopMic();
    stopLoop();
  });
  window.addEventListener("pageshow", () => {
    startLoop();
  });
}

function initWindows(): void {
  const layer = document.getElementById("windowsLayer");
  if (!layer) return;

  const windows = new Map<string, HTMLElement>();
  layer.querySelectorAll<HTMLElement>(".os-window[data-window]").forEach((win) => {
    const id = win.dataset.window;
    if (id) windows.set(id, win);
  });

  let topZ = 30;

  const syncDockAndMenu = () => {
    windows.forEach((win, id) => {
      const open = win.classList.contains("is-open");
      const focused = win.classList.contains("is-focused");
      document.querySelectorAll<HTMLElement>(`[data-dock-for="${id}"]`).forEach((el) => {
        el.classList.toggle("is-open", open);
        el.classList.toggle("is-focused", open && focused);
      });
      document.querySelectorAll<HTMLElement>(`.mb-item[data-open-window="${id}"]`).forEach((el) => {
        el.classList.toggle("is-active", open && focused);
      });
    });
  };

  const focusWindow = (id: string) => {
    const target = windows.get(id);
    if (!target) return;
    topZ += 1;
    windows.forEach((w) => w.classList.remove("is-focused"));
    target.classList.add("is-open", "is-focused");
    target.style.zIndex = String(topZ);
    syncDockAndMenu();
  };

  const openWindow = (id: string) => {
    const target = windows.get(id);
    if (!target) return;
    if (window.innerWidth < 960) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    focusWindow(id);
  };

  const closeWindow = (id: string) => {
    const target = windows.get(id);
    if (!target) return;
    target.classList.remove("is-open", "is-focused", "is-expanded");
    let nextFocus: string | null = null;
    let bestZ = -1;
    windows.forEach((w, wid) => {
      if (w.classList.contains("is-open")) {
        const z = Number(w.style.zIndex || 20);
        if (z > bestZ) {
          bestZ = z;
          nextFocus = wid;
        }
      }
    });
    if (nextFocus) focusWindow(nextFocus);
    else syncDockAndMenu();
  };

  document.querySelectorAll<HTMLElement>("[data-open-window]").forEach((el) => {
    el.addEventListener("click", () => {
      const id = el.dataset.openWindow;
      if (id) openWindow(id);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-close-window]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = el.dataset.closeWindow;
      if (id) closeWindow(id);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-expand]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = el.dataset.toggleExpand;
      const win = id ? windows.get(id) : undefined;
      if (!win) return;
      focusWindow(id!);
      win.classList.toggle("is-expanded");
    });
  });

  windows.forEach((win, id) => {
    win.addEventListener("mousedown", () => {
      if (window.innerWidth >= 960) focusWindow(id);
    });

    // Bring covered window to front when keyboard focus enters it
    win.addEventListener("focusin", () => {
      if (window.innerWidth >= 960 && win.classList.contains("is-open")) {
        focusWindow(id);
      }
    });

    const handle = win.querySelector<HTMLElement>("[data-drag-handle]");
    if (!handle) return;

    handle.addEventListener("pointerdown", (e) => {
      if (window.innerWidth < 960) return;
      if ((e.target as HTMLElement).closest("button, a")) return;
      if (win.classList.contains("is-expanded")) return;

      focusWindow(id);
      const rect = win.getBoundingClientRect();
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;

      win.style.left = `${rect.left}px`;
      win.style.top = `${rect.top}px`;
      win.style.right = "auto";
      win.classList.add("is-dragging");
      handle.setPointerCapture(e.pointerId);

      const onMove = (ev: PointerEvent) => {
        const minTop = 36;
        const maxTop = Math.max(minTop, window.innerHeight - 90);
        const minLeft = -rect.width + 140;
        const maxLeft = window.innerWidth - 140;
        const nextLeft = Math.min(maxLeft, Math.max(minLeft, ev.clientX - offsetX));
        const nextTop = Math.min(maxTop, Math.max(minTop, ev.clientY - offsetY));
        win.style.left = `${nextLeft}px`;
        win.style.top = `${nextTop}px`;
      };

      const onUp = () => {
        win.classList.remove("is-dragging");
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onUp);
        handle.removeEventListener("pointercancel", onUp);
      };

      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onUp);
      handle.addEventListener("pointercancel", onUp);
    });
  });

  // Support deep links like #setup, #faq, #win-faq, #win-setup, etc.
  const hashMap: Record<string, string> = {
    "#overview": "overview",
    "#win-overview": "overview",
    "#browser": "browser-send",
    "#browser-send": "browser-send",
    "#win-browser-send": "browser-send",
    "#setup": "setup",
    "#win-setup": "setup",
    "#rdp": "rdp",
    "#win-rdp": "rdp",
    "#compare": "compare",
    "#win-compare": "compare",
    "#faq": "faq",
    "#win-faq": "faq",
  };
  const applyHash = () => {
    const id = hashMap[window.location.hash];
    if (id) openWindow(id);
  };
  applyHash();
  window.addEventListener("hashchange", applyHash);

  syncDockAndMenu();
}
