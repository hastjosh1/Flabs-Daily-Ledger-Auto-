import { useState, useEffect, useMemo, useRef } from "react";
import * as XLSX from "xlsx";
import {
  Upload,
  Users,
  Plus,
  Trash2,
  Banknote,
  Smartphone,
  Wallet,
  History,
  Save,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  Check,
  CalendarDays,
  FileSpreadsheet,
  Stethoscope,
  RotateCcw,
  ArrowDownUp,
  X,
  FolderOpen,
  Footprints,
  Printer,
  Download,
  FileUp,
  Moon,
  Sun,
  Search,
} from "lucide-react";

/* ---------------------------------------------------------------------- */
/*  Helpers                                                                */
/* ---------------------------------------------------------------------- */

const ONLINE = "__ONLINE__";
// Sentinel for "the sheet says paid, but the money was never actually
// received" — KD marks these red as a reminder to fix the status in Flabs;
// the amount is excluded from every collected/cash total.
const DUE = "__DUE__";

const receiverLabel = (r) =>
  r === ONLINE ? "Online" : r === DUE ? "Due" : r && r.trim() ? r : "—";

// ---- receiver colours ----
// Each staff member gets a stable colour from their name (hash → palette).
// Green and red are deliberately NOT in the palette: green is reserved for
// Online, red for Due.
const STAFF_PALETTE = [
  "#8B5CF6", "#F97316", "#0EA5E9", "#EC4899", "#A16207", "#14B8A6",
  "#D946EF", "#4F6BED", "#9333EA", "#EA9A0C", "#0891B2", "#7C6FE8",
];
const ONLINE_COLOR = "#16A34A"; // vivid green
const DUE_COLOR = "#DC2626"; // vivid red
function staffColor(name) {
  const s = String(name || "").trim().toLowerCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return STAFF_PALETTE[h % STAFF_PALETTE.length];
}
function receiverColor(r) {
  if (r === ONLINE) return ONLINE_COLOR;
  if (r === DUE) return DUE_COLOR;
  if (r && r.trim() && r !== "Unassigned") return staffColor(r);
  return null;
}
const tint = (hex) => hex + "2E"; // ~18% alpha background wash (visible on white)

// Mac: Option+letter types a different character, so shortcuts match physical
// keys (e.code) instead of e.key; hints show ⌥/⌘ there.
const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform || "");
const ALT_LABEL = IS_MAC ? "⌥" : "Alt";
const CTRL_LABEL = IS_MAC ? "⌘" : "Ctrl";

const inr = (n) =>
  "\u20B9" +
  (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

const uid = (() => {
  let n = 0;
  return (prefix = "id") => `${prefix}_${Date.now().toString(36)}_${(n++).toString(36)}`;
})();

// "05-07-2026" -> { iso: "2026-07-05" }
function parseSheetDate(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) {
    const [, dd, mm, yyyy] = m;
    return { iso: `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}` };
  }
  const m2 = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m2) {
    const [, yyyy, mm, dd] = m2;
    return { iso: `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}` };
  }
  return { iso: new Date().toISOString().slice(0, 10) };
}

function isoToDisplay(iso) {
  if (!iso) return "";
  const [yyyy, mm, dd] = iso.split("-");
  return `${dd}-${mm}-${yyyy}`;
}

/* ---------------------------------------------------------------------- */
/*  Flabs integration (standalone HTML only)                              */
/* ---------------------------------------------------------------------- */
// Two ways this ledger gets a Flabs sheet, both dormant in the claude.ai
// artifact (window.__FLABS_TODAY__ never exists there, fetch to localhost
// just fails silently):
//
// 1. Cached, on open: flabs-fetch/fetch-today.js (run via "Get Today Sheet.cmd")
//    writes `today-sheet.js` next to DailyLedger.html; the HTML shell loads it
//    before the app bundle, setting
//      window.__FLABS_TODAY__ = { date, fileName, fetchedAt, b64 }   (b64 = xlsx)
//    Auto-imported on startup only if `date` is today (see the effect below).
//
// 2. Live, on demand: Alt+L (or the Refresh/Load Flabs buttons) call
//    fetchFlabsLive(), which hits flabs-fetch/server.js on localhost — a tiny
//    HTTP wrapper around the same fetch that runs a fresh Playwright pull and
//    returns the new sheet directly, no page reload needed. Falls back to the
//    cached sheet above if the server isn't running.

function getFlabsToday() {
  try {
    const t = typeof window !== "undefined" ? window.__FLABS_TODAY__ : null;
    if (!t || !t.b64 || !t.date) return null;
    return t;
  } catch (e) {
    return null;
  }
}

// Wrap the embedded base64 xlsx as a File-like object so it can go through the
// exact same handleFile() path as a manually chosen file (incl. merge logic).
function flabsSheetAsFile(t) {
  const bin = atob(t.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return {
    name: t.fileName || `flabs-${t.date}.xlsx`,
    arrayBuffer: async () => bytes.buffer,
  };
}

// Local (not UTC) today — toISOString() would report yesterday before 5:30 AM IST.
function localTodayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Base URL of the local flabs-fetch server. Two run modes:
//   • Served BY that server (open http://<pc>:8787/ in a browser) — talk to the
//     same origin, so it also works from another device on the LAN.
//   • Opened as a plain file:// page — fall back to localhost:8787.
function flabsServerBase() {
  try {
    if (typeof location !== "undefined" && /^https?:$/.test(location.protocol)) {
      return location.origin;
    }
  } catch (e) {}
  return "http://127.0.0.1:8787";
}

// Ask the local flabs-fetch server (server.js, started alongside the fetch
// tool) to pull a brand-new sheet right now. Returns null if the server isn't
// running or the fetch failed — callers fall back to the last-cached sheet.
async function fetchFlabsLive() {
  try {
    const res = await fetch(flabsServerBase() + "/fetch-today");
    const data = await res.json();
    if (!res.ok || data.error || !data.b64) return null;
    return data;
  } catch (e) {
    return null; // server not running, or request failed
  }
}

/* ---------------------------------------------------------------------- */
/*  Storage layer                                                         */
/* ---------------------------------------------------------------------- */

const K_STAFF = "ledger:staff-list";
const K_INDEX = "ledger:saved-index";
const K_RECORD = (iso) => `ledger:record:${iso}`;
const K_DUEREG = "ledger:due-register"; // persistent across days
const K_LASTBAK = "ledger:last-auto-backup";
const K_THEME = "ledger:theme"; // "light" | "dark"

async function storageGet(key, fallback) {
  try {
    const res = await window.storage.get(key, false);
    if (!res || res.value === undefined || res.value === null) return fallback;
    return JSON.parse(res.value);
  } catch (e) {
    return fallback;
  }
}
async function storageSet(key, value) {
  try {
    await window.storage.set(key, JSON.stringify(value), false);
    return true;
  } catch (e) {
    return false;
  }
}
async function storageDelete(key) {
  try {
    await window.storage.delete(key, false);
    return true;
  } catch (e) {
    return false;
  }
}

/* ---------------------------------------------------------------------- */
/*  Root component                                                        */
/* ---------------------------------------------------------------------- */

export default function App() {
  const [ready, setReady] = useState(false);
  const [step, setStep] = useState("import"); // import | summary | history
  const [staffList, setStaffList] = useState([]);
  const [newStaffName, setNewStaffName] = useState("");

  const [billDateIso, setBillDateIso] = useState("");
  const [rows, setRows] = useState([]);
  // rowId -> { receiver: "" | staffName | ONLINE, visitPerson: "", visitAmount: "" }
  const [assignments, setAssignments] = useState({});
  const [dueCollections, setDueCollections] = useState([]);
  const [expenses, setExpenses] = useState([]);

  const [savedIndex, setSavedIndex] = useState([]);
  const [dueRegister, setDueRegister] = useState([]); // pending dues across days
  const [theme, setTheme] = useState("light");
  const [editingSavedDate, setEditingSavedDate] = useState(null);
  const [toast, setToast] = useState(null);
  const [lastSavedAt, setLastSavedAt] = useState(null); // ms epoch of last save (auto or manual)
  const [fileName, setFileName] = useState("");
  const fileInputRef = useRef(null);
  const importFileRef = useRef(null);

  useEffect(() => {
    (async () => {
      const staff = await storageGet(K_STAFF, []);
      const index = await storageGet(K_INDEX, []);
      const reg = await storageGet(K_DUEREG, []);
      const savedTheme = await storageGet(K_THEME, "light");
      setStaffList(staff);
      setSavedIndex(index);
      setDueRegister(reg);
      setTheme(savedTheme === "dark" ? "dark" : "light");
      setReady(true);
    })();
  }, []);

  // ---- auto-load today's fetched Flabs sheet (standalone HTML only) ----
  // Only auto-loads when the embedded sheet is actually dated today; a stale
  // file (yesterday's fetch) is never loaded silently — Alt+L still offers it.
  const flabsSheet = useMemo(getFlabsToday, []);
  const flabsAutoLoaded = useRef(false);
  useEffect(() => {
    if (!ready || flabsAutoLoaded.current || !flabsSheet) return;
    if (flabsSheet.date !== localTodayIso()) return;
    flabsAutoLoaded.current = true;
    handleFile(flabsSheetAsFile(flabsSheet));
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- theme ----
  // The page body outside #root is styled by the HTML shell (cream) — keep it
  // in sync with the app theme so dark mode has no light frame around it.
  useEffect(() => {
    try {
      const bg = theme === "dark" ? "#141716" : "#EDE8DC";
      document.body.style.background = bg;
      // the shell styles <html> too — it paints the page canvas, so a light
      // strip shows above the app in dark mode unless it's synced as well
      document.documentElement.style.background = bg;
    } catch (e) {}
  }, [theme]);
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    storageSet(K_THEME, next);
  }

  // ---- weekly auto-backup (standalone HTML only) ----
  // If 7+ days since the last auto-backup, POST the full backup JSON to the
  // local fetch server, which writes it into the "backups" folder next to
  // DailyLedger.html. If the server isn't running we just remind and retry
  // on the next open — the manual Export in History always works.
  const autoBackupRan = useRef(false);
  useEffect(() => {
    if (!ready || autoBackupRan.current) return;
    autoBackupRan.current = true;
    (async () => {
      const last = await storageGet(K_LASTBAK, null);
      if (last && Date.now() - new Date(last).getTime() < 7 * 24 * 3600 * 1000) return;
      // Let the "Loaded N patients" toast show first — backup is background,
      // not time-critical, so it waits a few seconds before its own toast.
      await new Promise((r) => setTimeout(r, 4000));
      try {
        const records = {};
        for (const e of savedIndex) {
          const r = await storageGet(K_RECORD(e.dateIso), null);
          if (r) records[e.dateIso] = r;
        }
        const payload = {
          app: "daily-ledger",
          version: 3,
          exportedAt: new Date().toISOString(),
          staffList,
          savedIndex,
          dueRegister,
          records,
        };
        const res = await fetch(flabsServerBase() + "/backup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error("server " + res.status);
        const info = await res.json();
        await storageSet(K_LASTBAK, new Date().toISOString());
        showToast(`Weekly auto-backup saved to backups\\${info.file}.`, "ok");
      } catch (e) {
        if (savedIndex.length > 0) {
          showToast(
            "Weekly backup is due but the helper isn't running — run Get Today Sheet.cmd, or use Export backup in History.",
            "warn"
          );
        }
      }
    })();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Alt+L: pull a brand-new sheet from the live fetch server (server.js)
  // and merge it in right away; falls back to the last-cached sheet (from
  // Get Today Sheet.cmd) if the server isn't running.
  const flabsFetchingRef = useRef(false);
  async function refreshFromFlabs() {
    if (flabsFetchingRef.current) return;
    flabsFetchingRef.current = true;
    showToast("Fetching latest sheet from Flabs…", "ok");
    try {
      const live = await fetchFlabsLive();
      if (live) {
        handleFile(flabsSheetAsFile(live));
      } else if (flabsSheet) {
        handleFile(flabsSheetAsFile(flabsSheet));
        showToast(
          `Live fetch server isn't running — loaded the last sheet fetched (${flabsSheet.fetchedAt || flabsSheet.date}). Run server.js for a fresh pull.`,
          "warn"
        );
      } else {
        showToast('No sheet available. Run "Get Today Sheet.cmd" or start server.js first.', "warn");
      }
    } finally {
      flabsFetchingRef.current = false;
    }
  }

  // ---- live auto-import: the always-on server polls Flabs on its own and
  // pushes a Server-Sent Event whenever a NEW patient appears. We subscribe
  // once and merge each pushed sheet in automatically (no Alt+L), then fire a
  // desktop notification. The handler is kept in a ref so the long-lived
  // EventSource always sees the current rows/assignments (no stale closure).
  const liveImportRef = useRef(() => {});
  liveImportRef.current = (payload, names) => {
    try {
      handleFile(flabsSheetAsFile(payload));
    } catch (e) {}
    notifyNewPatients(names || []);
  };
  useEffect(() => {
    if (!ready || typeof window === "undefined" || typeof EventSource === "undefined") return;
    // ask for notification permission once (toast is the always-on fallback)
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    } catch (e) {}
    let es;
    try {
      es = new EventSource(flabsServerBase() + "/events");
    } catch (e) {
      return;
    }
    es.addEventListener("new-patients", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data && data.payload && data.payload.b64) {
          liveImportRef.current(data.payload, data.names || []);
        }
      } catch (e) {}
    });
    // EventSource auto-reconnects on error; nothing to do but swallow it.
    es.onerror = () => {};
    return () => {
      try {
        es.close();
      } catch (e) {}
    };
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  function notifyNewPatients(names) {
    const list = (names || []).filter(Boolean);
    const label =
      list.length === 0
        ? "New patient added"
        : `${list.length} new patient${list.length > 1 ? "s" : ""} added`;
    const body =
      list.slice(0, 5).join(", ") + (list.length > 5 ? ` +${list.length - 5} more` : "");
    showToast(body ? `${label}: ${body}` : label, "ok");
    // Native Android notification when running inside the Daily Ledger app
    // (window.AndroidBridge is injected by the WebView wrapper). Works even
    // when the web Notification API isn't available in the WebView.
    try {
      if (typeof window !== "undefined" && window.AndroidBridge && window.AndroidBridge.onNewPatients) {
        window.AndroidBridge.onNewPatients(label, body || "Merged into today's ledger.");
        return;
      }
    } catch (e) {}
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(label, { body: body || "Merged into today's ledger." });
      }
    } catch (e) {}
  }

  // ---- auto-save: once a day is open, silently persist the record a few
  // seconds after the last edit (assignment, due collection, expense, or a
  // freshly auto-imported patient) so work is never lost between manual saves.
  const autoSaveTimer = useRef(null);
  useEffect(() => {
    if (!ready || !billDateIso || rows.length === 0) return;
    clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => {
      handleSave({ silent: true });
    }, 2500);
    return () => clearTimeout(autoSaveTimer.current);
  }, [ready, billDateIso, rows, assignments, dueCollections, expenses]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- global keyboard shortcuts (keyboard-first workflow) ----
  const keyCtx = useRef({});
  keyCtx.current = {
    step,
    hasData: rows.length > 0,
    goImport: () => setStep("import"),
    goSummary: () => rows.length > 0 && setStep("summary"),
    goHistory: () => setStep("history"),
    goDues: () => setStep("dues"),
    toggleTheme,
    save: () => rows.length > 0 && handleSave(),
    addDue: () => step === "summary" && addDueCollection(),
    addExp: () => step === "summary" && addExpense(),
    addPatient: () => step === "import" && rows.length > 0 && addManualPatient(),
    loadFlabs: refreshFromFlabs,
  };
  useEffect(() => {
    const onKey = (e) => {
      const c = keyCtx.current;
      const mod = e.ctrlKey || e.metaKey;
      // match physical keys (e.code) — on Mac, Option+letter changes e.key
      // (Option+P → "π") but e.code stays "KeyP", so shortcuts work there too.
      if (mod && !e.altKey && e.code === "KeyS") {
        e.preventDefault();
        c.save();
        return;
      }
      if (e.altKey && !mod) {
        if (e.code === "Digit1") { e.preventDefault(); c.goImport(); }
        else if (e.code === "Digit2") { e.preventDefault(); c.goSummary(); }
        else if (e.code === "Digit3") { e.preventDefault(); c.goHistory(); }
        else if (e.code === "Digit4") { e.preventDefault(); c.goDues(); }
        else if (e.code === "KeyT") { e.preventDefault(); c.toggleTheme(); }
        else if (e.code === "KeyD") { e.preventDefault(); c.addDue(); }
        else if (e.code === "KeyX") { e.preventDefault(); c.addExp(); }
        else if (e.code === "KeyP") { e.preventDefault(); c.addPatient(); }
        else if (e.code === "KeyL") { e.preventDefault(); c.loadFlabs(); }
        else if (e.key === "Enter") {
          e.preventDefault();
          if (c.step === "import" && c.hasData) c.goSummary();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function showToast(msg, kind = "ok") {
    setToast({ msg, kind, key: uid("t") });
    window.clearTimeout(showToast._t);
    showToast._t = window.setTimeout(() => setToast(null), 3200);
  }

  /* ---------------- staff management ---------------- */

  async function addStaff(name) {
    const clean = String(name || "").trim();
    if (!clean) {
      showToast("Type a name first, then press Add.", "warn");
      return;
    }
    if (staffList.some((s) => s.toLowerCase() === clean.toLowerCase())) {
      showToast("That person is already on the team list.", "warn");
      return;
    }
    const next = [...staffList, clean];
    setStaffList(next);
    setNewStaffName("");
    await storageSet(K_STAFF, next);
    showToast(`Added ${clean} to the team.`, "ok");
  }

  async function removeStaff(name) {
    const next = staffList.filter((s) => s !== name);
    setStaffList(next);
    await storageSet(K_STAFF, next);
  }

  /* ---------------- file import ---------------- */

  function resetDay() {
    setRows([]);
    setAssignments({});
    setDueCollections([]);
    setExpenses([]);
    setBillDateIso("");
    setEditingSavedDate(null);
    setFileName("");
    setStep("import");
  }

  async function handleFile(file) {
    if (!file) return;
    try {
      setFileName(file.name);
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
      if (!raw.length) {
        showToast("That file looks empty.", "warn");
        return;
      }
      const headerRow = raw[0].map((h) => String(h).trim().toLowerCase());
      const findCol = (names) => headerRow.findIndex((h) => names.includes(h));
      const col = {
        date: findCol(["bill date", "date"]),
        patient: findCol(["patient info", "patient", "patient name"]),
        tests: findCol(["tests/packages", "tests", "packages"]),
        doctor: findCol(["referral doctor", "doctor", "ref doctor", "ref. doctor"]),
        amount: findCol(["amount"]),
        discount: findCol(["discount"]),
        paid: findCol(["paid"]),
        due: findCol(["due"]),
        net: findCol(["net amount", "netamount"]),
        commission: findCol(["ref. doctor(commission)", "commission", "doctor commission"]),
      };

      const num = (v) => {
        const n = Number(String(v).replace(/,/g, ""));
        return Number.isFinite(n) ? n : 0;
      };

      const dataLines = raw.slice(1).filter((r) => {
        const patient = col.patient >= 0 ? String(r[col.patient] || "").trim() : "";
        const dateCell = col.date >= 0 ? String(r[col.date] || "").trim().toLowerCase() : "";
        return patient !== "" && dateCell !== "total";
      });

      const parsed = dataLines.map((r, i) => ({
        id: uid("row"),
        date: col.date >= 0 ? String(r[col.date] || "").trim() : "",
        patient: col.patient >= 0 ? String(r[col.patient] || "").trim() : `Patient ${i + 1}`,
        tests: col.tests >= 0 ? String(r[col.tests] || "").trim() : "",
        doctor: col.doctor >= 0 ? String(r[col.doctor] || "").trim() : "",
        amount: col.amount >= 0 ? num(r[col.amount]) : 0,
        discount: col.discount >= 0 ? num(r[col.discount]) : 0,
        paid: col.paid >= 0 ? num(r[col.paid]) : 0,
        due: col.due >= 0 ? num(r[col.due]) : 0,
        net: col.net >= 0 ? num(r[col.net]) : 0,
        commission: col.commission >= 0 ? num(r[col.commission]) : 0,
      }));

      if (!parsed.length) {
        showToast("No patient rows were found in this file.", "warn");
        return;
      }

      // ---- merge with existing day (re-import after new patients) ----
      const isMerge = rows.length > 0;
      const rowKey = (r) =>
        `${String(r.patient).trim().toLowerCase()}|${Number(r.net) || 0}|${Number(r.paid) || 0}|${Number(r.due) || 0}`;
      const existingQueues = new Map();
      if (isMerge) {
        rows.forEach((r) => {
          if (r.manual) return;
          const k = rowKey(r);
          if (!existingQueues.has(k)) existingQueues.set(k, []);
          existingQueues.get(k).push(r);
        });
      }

      let newCount = 0;
      const mergedImported = parsed.map((p) => {
        const q = existingQueues.get(rowKey(p));
        if (q && q.length) {
          const old = q.shift();
          return { ...p, id: old.id }; // keep id => keeps assignment
        }
        newCount += 1;
        return p;
      });
      const manualRows = isMerge ? rows.filter((r) => r.manual) : [];
      const finalRows = [...mergedImported, ...manualRows];

      const nextAssign = {};
      finalRows.forEach((r) => {
        nextAssign[r.id] =
          assignments[r.id] || { receiver: "", visitPerson: "", visitAmount: "", splitOnline: "" };
      });

      setRows(finalRows);
      setAssignments(nextAssign);
      setBillDateIso((cur) => cur || parseSheetDate(parsed[0].date).iso);
      if (!isMerge) {
        setBillDateIso(parseSheetDate(parsed[0].date).iso);
        setDueCollections([]);
        setExpenses([]);
        setEditingSavedDate(null);
      }
      showToast(
        isMerge
          ? `Updated from ${file.name} — ${newCount} new patient(s) added, existing assignments kept.`
          : `Loaded ${parsed.length} patients from ${file.name}.`,
        "ok"
      );
      // keyboard-first: jump focus straight into the first receiver dropdown
      setTimeout(() => {
        const el = document.querySelector(".ldg-table select");
        if (el) el.focus();
      }, 120);
    } catch (e) {
      showToast("Couldn't read that file. Is it a valid .xlsx / .csv export?", "warn");
    }
  }

  function setAssignField(rowId, field, value) {
    setAssignments((prev) => {
      const cur = prev[rowId] || { receiver: "", visitPerson: "", visitAmount: "", splitOnline: "" };
      const next = { ...cur, [field]: value };
      // clear visit info if switching away from Online
      if (field === "receiver" && value !== ONLINE) {
        next.visitPerson = "";
        next.visitAmount = "";
      }
      // split-online only applies to a staff receiver (cash person)
      if (field === "receiver" && (value === ONLINE || value === DUE || !value)) {
        next.splitOnline = "";
      }
      return { ...prev, [rowId]: next };
    });
  }

  /* ---------------- manual patients (late arrivals) ---------------- */

  function updateRow(id, field, value) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  }

  function addManualPatient() {
    const id = uid("row");
    setRows((prev) => [
      ...prev,
      {
        id,
        manual: true,
        date: "",
        patient: "",
        tests: "",
        doctor: "",
        amount: 0,
        discount: 0,
        paid: "",
        due: "",
        net: "",
        commission: 0,
      },
    ]);
    setAssignments((prev) => ({
      ...prev,
      [id]: { receiver: "", visitPerson: "", visitAmount: "", splitOnline: "" },
    }));
    setTimeout(() => {
      const els = document.querySelectorAll("[data-manual-name]");
      if (els.length) els[els.length - 1].focus();
    }, 80);
  }

  function removeRow(id) {
    setRows((prev) => prev.filter((r) => r.id !== id));
    setAssignments((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  /* ---------------- due collections & expenses ---------------- */

  function addDueCollection() {
    setDueCollections((prev) => [
      ...prev,
      { id: uid("due"), amount: "", receiver: "", visitPerson: "", visitAmount: "", note: "" },
    ]);
    setTimeout(() => {
      const inputs = document.querySelectorAll("[data-due-note]");
      if (inputs.length) inputs[inputs.length - 1].focus();
    }, 80);
  }
  function updateDueCollection(id, field, value) {
    setDueCollections((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        const next = { ...d, [field]: value };
        if (field === "receiver" && value !== ONLINE) {
          next.visitPerson = "";
          next.visitAmount = "";
        }
        return next;
      })
    );
  }
  function removeDueCollection(id) {
    // if this entry was pulled from the due register, put it back to pending
    const d = dueCollections.find((x) => x.id === id);
    if (d && d.regId) {
      persistDueRegister(
        dueRegister.map((e) =>
          e.id === d.regId ? { ...e, cleared: false, clearedAt: undefined, clearedOn: undefined } : e
        )
      );
    }
    setDueCollections((prev) => prev.filter((x) => x.id !== id));
  }

  /* ---------------- due register (pending dues across days) ---------------- */

  async function persistDueRegister(next) {
    setDueRegister(next);
    await storageSet(K_DUEREG, next);
  }

  function addToDueRegister(entry) {
    const dup = dueRegister.some(
      (e) =>
        !e.cleared &&
        e.patient.toLowerCase() === entry.patient.toLowerCase() &&
        e.fromDateIso === entry.fromDateIso
    );
    if (dup) {
      showToast(`${entry.patient} is already in the due register.`, "warn");
      return;
    }
    persistDueRegister([
      ...dueRegister,
      { id: uid("reg"), addedAt: new Date().toISOString(), cleared: false, ...entry },
    ]);
    showToast(`${entry.patient} (${inr(entry.amount)}) added to the due register.`, "ok");
  }

  function removeFromDueRegister(id) {
    persistDueRegister(dueRegister.filter((e) => e.id !== id));
  }

  // Pull a pending register entry into today's due collections. The amount
  // stays editable there — sometimes a discount is agreed afterwards.
  function collectFromRegister(entry) {
    if (!billDateIso) {
      showToast("Load today's sheet first — collections are recorded in the open day.", "warn");
      return;
    }
    setDueCollections((prev) => [
      ...prev,
      {
        id: uid("due"),
        amount: String(entry.amount),
        receiver: "",
        visitPerson: "",
        visitAmount: "",
        note: `${entry.patient} (due from ${isoToDisplay(entry.fromDateIso)})`,
        regId: entry.id,
      },
    ]);
    persistDueRegister(
      dueRegister.map((e) =>
        e.id === entry.id
          ? { ...e, cleared: true, clearedAt: new Date().toISOString(), clearedOn: billDateIso }
          : e
      )
    );
    setStep("summary");
    showToast(`Collecting ${entry.patient}'s due — pick who received it (amount editable).`, "ok");
  }

  function addExpense() {
    setExpenses((prev) => [
      ...prev,
      { id: uid("exp"), amount: "", receiver: staffList[0] || "", note: "" },
    ]);
    setTimeout(() => {
      const inputs = document.querySelectorAll("[data-exp-note]");
      if (inputs.length) inputs[inputs.length - 1].focus();
    }, 80);
  }
  function updateExpense(id, field, value) {
    setExpenses((prev) => prev.map((d) => (d.id === id ? { ...d, [field]: value } : d)));
  }
  function removeExpense(id) {
    setExpenses((prev) => prev.filter((d) => d.id !== id));
  }

  /* ---------------- derived totals ---------------- */

  const totals = useMemo(() => {
    const person = {};
    const ensure = (name) => {
      const key = name && name.trim() ? name : "Unassigned";
      if (!person[key]) {
        person[key] = { name: key, cashFromBills: 0, cashFromDue: 0, expenses: 0, visitPayout: 0 };
      }
      return person[key];
    };

    let netBilled = 0;
    let paidFromBills = 0;
    let dueOutstanding = 0;
    let unassignedPaidCount = 0;
    let unassignedPaidAmount = 0;

    let onlineFromBills = 0;
    let onlineFromDue = 0;
    let onlineVisitTotal = 0;
    let splitOnlineTotal = 0;
    let markedDueCount = 0;
    let markedDueAmount = 0;
    const onlineVisits = []; // { person, amount, source }

    rows.forEach((r) => {
      const rNet = Number(r.net) || 0;
      const rPaid = Number(r.paid) || 0;
      const rDue = Number(r.due) || 0;
      const a = assignments[r.id] || {};
      netBilled += rNet;
      dueOutstanding += rDue;
      // Marked DUE: the sheet says paid, but the money was never received —
      // exclude it from every collected total and count it as due instead.
      if (rPaid > 0 && a.receiver === DUE) {
        markedDueCount += 1;
        markedDueAmount += rPaid;
        dueOutstanding += rPaid;
        return;
      }
      paidFromBills += rPaid;
      if (rPaid > 0) {
        if (!a.receiver) {
          unassignedPaidCount += 1;
          unassignedPaidAmount += rPaid;
          ensure("").cashFromBills += rPaid;
        } else if (a.receiver === ONLINE) {
          const vAmt = a.visitPerson ? Number(a.visitAmount) || 0 : 0;
          onlineFromBills += rPaid; // lab payment portion
          if (vAmt > 0) {
            onlineVisitTotal += vAmt; // visit charged on top, also received online
            ensure(a.visitPerson).visitPayout += vAmt;
            onlineVisits.push({ person: a.visitPerson, amount: vAmt, source: r.patient });
          }
        } else {
          // Staff receiver — part of the payment may have come online (UPI)
          // while the rest was handed over as cash (split payment).
          const split = Math.min(Math.max(Number(a.splitOnline) || 0, 0), rPaid);
          if (split > 0) {
            onlineFromBills += split;
            splitOnlineTotal += split;
          }
          ensure(a.receiver).cashFromBills += rPaid - split;
        }
      }
    });

    let dueCollectedTotal = 0;
    dueCollections.forEach((d) => {
      const amt = Number(d.amount) || 0;
      if (amt <= 0) return;
      dueCollectedTotal += amt;
      if (d.receiver === ONLINE) {
        onlineFromDue += amt; // lab payment portion
        const vAmt = d.visitPerson ? Number(d.visitAmount) || 0 : 0;
        if (vAmt > 0) {
          onlineVisitTotal += vAmt;
          ensure(d.visitPerson).visitPayout += vAmt;
          onlineVisits.push({ person: d.visitPerson, amount: vAmt, source: d.note || "Due collection" });
        }
      } else {
        ensure(d.receiver).cashFromDue += amt;
      }
    });

    let expensesTotal = 0;
    expenses.forEach((e) => {
      const amt = Number(e.amount) || 0;
      if (amt <= 0) return;
      expensesTotal += amt;
      ensure(e.receiver).expenses += amt;
    });

    const receiverRows = Object.values(person)
      .map((b) => ({
        ...b,
        totalCash: b.cashFromBills + b.cashFromDue,
        netCashInHand: b.cashFromBills + b.cashFromDue - b.expenses - b.visitPayout,
      }))
      .sort((a, b) =>
        a.name === "Unassigned" ? 1 : b.name === "Unassigned" ? -1 : a.name.localeCompare(b.name)
      );

    const cashCollectedTotal = receiverRows.reduce((s, r) => s + r.totalCash, 0);
    const onlineCollectedTotal = onlineFromBills + onlineFromDue + onlineVisitTotal;
    const visitPayoutTotal = receiverRows.reduce((s, r) => s + r.visitPayout, 0);
    const netCashToDeposit = cashCollectedTotal - expensesTotal - visitPayoutTotal;

    return {
      netBilled,
      paidFromBills,
      dueOutstanding,
      dueCollectedTotal,
      cashCollectedTotal,
      onlineCollectedTotal,
      onlineFromBills,
      onlineFromDue,
      onlineVisitTotal,
      onlineVisits,
      visitPayoutTotal,
      expensesTotal,
      netCashToDeposit,
      unassignedPaidCount,
      unassignedPaidAmount,
      splitOnlineTotal,
      markedDueCount,
      markedDueAmount,
      receiverRows,
    };
  }, [rows, assignments, dueCollections, expenses]);

  /* ---------------- save / load ---------------- */

  async function handleSave(opts = {}) {
    const silent = opts === true || opts.silent === true;
    if (!billDateIso) {
      if (!silent) showToast("Set a date for this day's accounting first.", "warn");
      return;
    }
    const record = {
      dateIso: billDateIso,
      savedAt: new Date().toISOString(),
      fileName,
      rows,
      assignments,
      dueCollections,
      expenses,
      totals,
    };
    const ok = await storageSet(K_RECORD(billDateIso), record);
    if (!ok) {
      if (!silent) showToast("Saving failed — please try again.", "warn");
      return;
    }
    const nextIndex = [
      ...savedIndex.filter((e) => e.dateIso !== billDateIso),
      {
        dateIso: billDateIso,
        savedAt: record.savedAt,
        netCashToDeposit: totals.netCashToDeposit,
        onlineCollectedTotal: totals.onlineCollectedTotal,
        patientCount: rows.length,
      },
    ].sort((a, b) => (a.dateIso < b.dateIso ? 1 : -1));
    setSavedIndex(nextIndex);
    await storageSet(K_INDEX, nextIndex);
    setEditingSavedDate(billDateIso);

    // ---- sync this day's dues into the due register (auto entries) ----
    // Every row still owing money (due > 0, or marked DUE) becomes a pending
    // register entry for this date. Re-saving the same day re-syncs: uncleared
    // auto entries for this date are rebuilt, so amounts stay current and rows
    // whose due got cleared in Flabs drop out. Manual entries and already-
    // collected (cleared) entries are never touched.
    const dayDues = [];
    rows.forEach((r) => {
      const a = assignments[r.id] || {};
      const rPaid = Number(r.paid) || 0;
      const rDue = Number(r.due) || 0;
      const amt = rDue + (a.receiver === DUE ? rPaid : 0);
      const name = String(r.patient || "").trim();
      if (amt > 0 && name) dayDues.push({ patient: name, doctor: r.doctor || "", amount: amt });
    });
    const keep = dueRegister.filter((e) => !(e.auto && e.fromDateIso === billDateIso && !e.cleared));
    let added = 0;
    dayDues.forEach((d) => {
      const exists = keep.some(
        (e) => e.fromDateIso === billDateIso && e.patient.toLowerCase() === d.patient.toLowerCase()
      );
      if (exists) return; // manual entry or already collected — leave it alone
      keep.push({
        id: uid("reg"),
        addedAt: new Date().toISOString(),
        cleared: false,
        auto: true,
        fromDateIso: billDateIso,
        ...d,
      });
      added += 1;
    });
    await persistDueRegister(keep);

    setLastSavedAt(Date.now());
    if (!silent) {
      showToast(
        `Saved the accounting for ${isoToDisplay(billDateIso)}.${
          added > 0 ? ` ${added} due patient${added > 1 ? "s" : ""} added to the due list.` : ""
        }`,
        "ok"
      );
    }
  }

  async function openSavedRecord(dateIso) {
    const record = await storageGet(K_RECORD(dateIso), null);
    if (!record) {
      showToast("Couldn't find that saved record.", "warn");
      return;
    }
    // normalize records saved by older versions (mode: cash/online)
    const normAssign = {};
    Object.entries(record.assignments || {}).forEach(([k, a]) => {
      if (a && a.mode === "online" && a.receiver !== ONLINE) {
        normAssign[k] = { receiver: ONLINE, visitPerson: "", visitAmount: "", splitOnline: "" };
      } else {
        normAssign[k] = {
          receiver: a?.receiver || "",
          visitPerson: a?.visitPerson || "",
          visitAmount: a?.visitAmount || "",
          splitOnline: a?.splitOnline || "",
        };
      }
    });
    const normDues = (record.dueCollections || []).map((d) => ({
      id: d.id || uid("due"),
      amount: d.amount ?? "",
      receiver: d.mode === "online" ? ONLINE : d.receiver || "",
      visitPerson: d.visitPerson || "",
      visitAmount: d.visitAmount || "",
      note: d.note || "",
    }));

    setRows(record.rows || []);
    setAssignments(normAssign);
    setDueCollections(normDues);
    setExpenses(record.expenses || []);
    setBillDateIso(record.dateIso);
    setFileName(record.fileName || "");
    setEditingSavedDate(record.dateIso);
    setStep("summary");
  }

  async function deleteSavedRecord(dateIso) {
    await storageDelete(K_RECORD(dateIso));
    const next = savedIndex.filter((e) => e.dateIso !== dateIso);
    setSavedIndex(next);
    await storageSet(K_INDEX, next);
    showToast(`Deleted the saved record for ${isoToDisplay(dateIso)}.`, "ok");
  }

  /* ---------------- backup export / import ---------------- */

  async function exportBackup() {
    const records = {};
    for (const e of savedIndex) {
      const r = await storageGet(K_RECORD(e.dateIso), null);
      if (r) records[e.dateIso] = r;
    }
    const payload = {
      app: "daily-ledger",
      version: 3, // v3 adds dueRegister
      exportedAt: new Date().toISOString(),
      staffList,
      savedIndex,
      dueRegister,
      records,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `daily-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast(`Backup downloaded — ${savedIndex.length} saved day(s) + team list.`, "ok");
  }

  async function importBackup(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (data.app !== "daily-ledger" || !Array.isArray(data.savedIndex)) {
        showToast("That doesn't look like a Daily Ledger backup file.", "warn");
        return;
      }
      // merge team list (case-insensitive, keeps existing)
      const mergedStaff = [...staffList];
      (data.staffList || []).forEach((s) => {
        if (!mergedStaff.some((x) => x.toLowerCase() === String(s).toLowerCase())) {
          mergedStaff.push(String(s));
        }
      });
      // write all records from the backup (backup wins on same date)
      const records = data.records || {};
      let written = 0;
      for (const [dateIso, rec] of Object.entries(records)) {
        const ok = await storageSet(K_RECORD(dateIso), rec);
        if (ok) written += 1;
      }
      const importedDates = new Set(Object.keys(records));
      const mergedIndex = [
        ...data.savedIndex.filter((e) => importedDates.has(e.dateIso)),
        ...savedIndex.filter((e) => !importedDates.has(e.dateIso)),
      ].sort((a, b) => (a.dateIso < b.dateIso ? 1 : -1));

      // v3 backups carry the due register — merge by id (backup wins)
      if (Array.isArray(data.dueRegister)) {
        const byId = new Map(dueRegister.map((e) => [e.id, e]));
        data.dueRegister.forEach((e) => e && e.id && byId.set(e.id, e));
        const mergedReg = [...byId.values()];
        setDueRegister(mergedReg);
        await storageSet(K_DUEREG, mergedReg);
      }

      setStaffList(mergedStaff);
      setSavedIndex(mergedIndex);
      await storageSet(K_STAFF, mergedStaff);
      await storageSet(K_INDEX, mergedIndex);
      showToast(`Backup restored — ${written} day(s) imported.`, "ok");
    } catch (e) {
      showToast("Couldn't read that backup file.", "warn");
    } finally {
      if (importFileRef.current) importFileRef.current.value = "";
    }
  }

  function printReport() {
    window.print();
  }

  /* ---------------------------------------------------------------------- */

  if (!ready) {
    return (
      <div className="ldg-root ldg-loading">
        <Style />
        <div className="ldg-spinner" />
        <p>Opening the ledger…</p>
      </div>
    );
  }

  return (
    <div className={`ldg-root ${theme === "dark" ? "is-dark" : ""}`}>
      <Style />
      <div className="ldg-screens">
        <TopBar
          step={step}
          setStep={setStep}
          billDateIso={billDateIso}
          hasData={rows.length > 0}
          editingSavedDate={editingSavedDate}
          onReset={resetDay}
          pendingDues={dueRegister.filter((e) => !e.cleared).length}
          theme={theme}
          onToggleTheme={toggleTheme}
        />

        {step === "import" && (
          <ImportScreen
            rows={rows}
            assignments={assignments}
            setAssignField={setAssignField}
            staffList={staffList}
            newStaffName={newStaffName}
            setNewStaffName={setNewStaffName}
            addStaff={addStaff}
            removeStaff={removeStaff}
            onFile={handleFile}
            fileInputRef={fileInputRef}
            fileName={fileName}
            billDateIso={billDateIso}
            setBillDateIso={setBillDateIso}
            onReverse={() => setRows((r) => [...r].reverse())}
            updateRow={updateRow}
            addManualPatient={addManualPatient}
            removeRow={removeRow}
            onContinue={() => setStep("summary")}
            flabsSheet={flabsSheet}
            onLoadFlabs={refreshFromFlabs}
            dueRegister={dueRegister}
            onAddToRegister={addToDueRegister}
          />
        )}

        {step === "summary" && (
          <SummaryScreen
            billDateIso={billDateIso}
            totals={totals}
            staffList={staffList}
            dueCollections={dueCollections}
            addDueCollection={addDueCollection}
            updateDueCollection={updateDueCollection}
            removeDueCollection={removeDueCollection}
            expenses={expenses}
            addExpense={addExpense}
            updateExpense={updateExpense}
            removeExpense={removeExpense}
            dueRegister={dueRegister}
            onCollectFromRegister={collectFromRegister}
            onRemoveFromRegister={removeFromDueRegister}
            onBack={() => setStep("import")}
            onSave={handleSave}
            onPrint={printReport}
            editingSavedDate={editingSavedDate}
            lastSavedAt={lastSavedAt}
          />
        )}

        {step === "dues" && (
          <DuesScreen
            dueRegister={dueRegister}
            onCollect={collectFromRegister}
            onRemove={removeFromDueRegister}
            onAddManual={addToDueRegister}
            billDateIso={billDateIso}
          />
        )}

        {step === "history" && (
          <HistoryScreen
            savedIndex={savedIndex}
            onOpen={openSavedRecord}
            onDelete={deleteSavedRecord}
            onStartNew={resetDay}
            onExport={exportBackup}
            onImport={importBackup}
            importFileRef={importFileRef}
          />
        )}

        {toast && (
          <div className={`ldg-toast ldg-toast--${toast.kind}`} key={toast.key}>
            {toast.kind === "warn" ? <AlertTriangle size={16} /> : <Check size={16} />}
            <span>{toast.msg}</span>
          </div>
        )}

        <footer className="ldg-keys">
          <span><kbd>Tab</kbd>/<kbd>Shift+Tab</kbd> move</span>
          <span>type a letter in dropdowns to pick a name</span>
          <span><kbd>{ALT_LABEL}+1/2/3/4</kbd> screens</span>
          <span><kbd>{ALT_LABEL}+Enter</kbd> reconcile</span>
          <span><kbd>{ALT_LABEL}+P</kbd> add patient</span>
          <span><kbd>{ALT_LABEL}+L</kbd> refresh &amp; merge from Flabs</span>
          <span><kbd>{ALT_LABEL}+D</kbd> add due</span>
          <span><kbd>{ALT_LABEL}+X</kbd> add expense</span>
          <span><kbd>{ALT_LABEL}+T</kbd> theme</span>
          <span><kbd>Enter</kbd> in amount → next row</span>
          <span><kbd>{CTRL_LABEL}+S</kbd> save</span>
          <span><kbd>{CTRL_LABEL}+P</kbd> PDF</span>
        </footer>
      </div>

      {rows.length > 0 && (
        <PrintReport
          billDateIso={billDateIso}
          rows={rows}
          assignments={assignments}
          dueCollections={dueCollections}
          expenses={expenses}
          totals={totals}
        />
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/*  Top bar                                                                */
/* ---------------------------------------------------------------------- */

function TopBar({
  step,
  setStep,
  billDateIso,
  hasData,
  editingSavedDate,
  onReset,
  pendingDues,
  theme,
  onToggleTheme,
}) {
  return (
    <header className="ldg-topbar">
      <div className="ldg-brand">
        <span className="ldg-brand-mark">LB</span>
        <div className="ldg-brand-text">
          <h1>Daily Ledger</h1>
          <p>Lab billing &amp; cash reconciliation</p>
        </div>
      </div>

      <nav className="ldg-nav">
        <button
          className={`ldg-navbtn ${step === "import" ? "is-active" : ""}`}
          onClick={() => setStep("import")}
        >
          <FileSpreadsheet size={15} /> Import
        </button>
        <button
          className={`ldg-navbtn ${step === "summary" ? "is-active" : ""}`}
          onClick={() => hasData && setStep("summary")}
          disabled={!hasData}
        >
          <Wallet size={15} /> Reconcile
        </button>
        <button
          className={`ldg-navbtn ${step === "dues" ? "is-active" : ""}`}
          onClick={() => setStep("dues")}
        >
          <Banknote size={15} /> Dues
          {pendingDues > 0 && <span className="ldg-nav-badge">{pendingDues}</span>}
        </button>
        <button
          className={`ldg-navbtn ${step === "history" ? "is-active" : ""}`}
          onClick={() => setStep("history")}
        >
          <History size={15} /> History
        </button>
      </nav>

      <div className="ldg-topbar-right">
        {billDateIso && (
          <span className="ldg-date-chip">
            <CalendarDays size={13} /> {isoToDisplay(billDateIso)}
            {editingSavedDate === billDateIso && <em>saved</em>}
          </span>
        )}
        <button
          className="ldg-ghostbtn ldg-theme-btn"
          onClick={onToggleTheme}
          title={`Switch to ${theme === "dark" ? "light" : "dark"} theme (${ALT_LABEL}+T)`}
        >
          {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
        </button>
        {hasData && (
          <button className="ldg-ghostbtn" onClick={onReset} title="Clear and start a new day">
            <RotateCcw size={14} /> New day
          </button>
        )}
      </div>
    </header>
  );
}

/* ---------------------------------------------------------------------- */
/*  Team card                                                              */
/* ---------------------------------------------------------------------- */

function TeamCard({ staffList, newStaffName, setNewStaffName, addStaff, removeStaff }) {
  return (
    <section className="ldg-card">
      <div className="ldg-card-head">
        <h3>
          <Users size={16} /> Team who receive payments
        </h3>
        <span className="ldg-muted">Online counts as its own receiver automatically</span>
      </div>
      <div className="ldg-staff-row">
        {staffList.map((s) => (
          <span className="ldg-staff-chip" key={s}>
            {s}
            <button onClick={() => removeStaff(s)} title={`Remove ${s}`}>
              <X size={12} />
            </button>
          </span>
        ))}
        <div className="ldg-staff-add">
          <input
            placeholder="Add team member name"
            value={newStaffName}
            onChange={(e) => setNewStaffName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addStaff(newStaffName);
            }}
          />
          <button type="button" onClick={() => addStaff(newStaffName)}>
            <Plus size={14} /> Add
          </button>
        </div>
      </div>
      {staffList.length === 0 && (
        <p className="ldg-hint">
          <AlertTriangle size={13} /> Add at least one name so you can assign who received each payment.
        </p>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------- */
/*  Receiver select (staff + Online)                                       */
/* ---------------------------------------------------------------------- */

/* Letter-key quick pick: pressing a letter cycles through options starting with it */
function typeToPick(e, options, currentValue, apply) {
  if (e.key.length !== 1 || !/[a-z]/i.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const matches = options.filter((o) => o.label.toLowerCase().startsWith(k));
  if (!matches.length) return;
  e.preventDefault();
  const idx = matches.findIndex((m) => m.value === currentValue);
  const next = matches[(idx + 1) % matches.length];
  apply(next.value);
}

function ReceiverSelect({ value, onChange, staffList, allowOnline = true, allowDue = false }) {
  const options = [
    ...staffList.map((s) => ({ label: s, value: s })),
    ...(allowOnline ? [{ label: "Online", value: ONLINE }] : []),
    ...(allowDue ? [{ label: "Due — not actually paid", value: DUE }] : []),
  ];
  const col = receiverColor(value);
  return (
    <select
      value={value || ""}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => typeToPick(e, options, value, onChange)}
      className={
        !value ? "is-empty" : value === ONLINE ? "is-online" : value === DUE ? "is-due" : "is-staff"
      }
      style={col ? { borderColor: col, background: tint(col), color: col, fontWeight: 600 } : undefined}
    >
      <option value="">Choose…</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function VisitFields({ visitPerson, visitAmount, staffList, onPerson, onAmount }) {
  const options = staffList.map((s) => ({ label: s, value: s }));
  return (
    <div className="ldg-visit-fields">
      <span className="ldg-visit-label">
        <Footprints size={12} /> Visit by
      </span>
      <select
        value={visitPerson || ""}
        onChange={(e) => onPerson(e.target.value)}
        onKeyDown={(e) => typeToPick(e, options, visitPerson, onPerson)}
      >
        <option value="">No visit</option>
        {staffList.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <input
        type="number"
        className="mono num-input"
        placeholder="+ \u20B9"
        title="Visit charge, added on top of the lab payment"
        value={visitAmount}
        onChange={(e) => onAmount(e.target.value)}
        disabled={!visitPerson}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/*  Import screen                                                         */
/* ---------------------------------------------------------------------- */

function ImportScreen({
  rows,
  assignments,
  setAssignField,
  staffList,
  newStaffName,
  setNewStaffName,
  addStaff,
  removeStaff,
  onFile,
  fileInputRef,
  fileName,
  billDateIso,
  setBillDateIso,
  onReverse,
  updateRow,
  addManualPatient,
  removeRow,
  onContinue,
  flabsSheet,
  onLoadFlabs,
  dueRegister,
  onAddToRegister,
}) {
  const [dragOver, setDragOver] = useState(false);

  const paidRows = rows.filter((r) => r.paid > 0);
  const unassigned = paidRows.filter((r) => !(assignments[r.id] && assignments[r.id].receiver));
  const inRegister = (r) =>
    dueRegister.some(
      (e) =>
        !e.cleared &&
        e.patient.toLowerCase() === String(r.patient || "").toLowerCase() &&
        e.fromDateIso === billDateIso
    );

  return (
    <main className="ldg-main">
      <TeamCard
        staffList={staffList}
        newStaffName={newStaffName}
        setNewStaffName={setNewStaffName}
        addStaff={addStaff}
        removeStaff={removeStaff}
      />

      {rows.length === 0 ? (
        <section
          className={`ldg-dropzone ${dragOver ? "is-drag" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files && e.dataTransfer.files[0];
            if (f) onFile(f);
          }}
        >
          <Upload size={30} />
          <h2>Bring in today's billing sheet</h2>
          <p>
            Drop the exported .xlsx / .csv here, or choose a file. Columns like Patient Info,
            Doctor, Paid and Due are picked up automatically.
          </p>
          <button className="ldg-primarybtn" onClick={() => fileInputRef.current?.click()}>
            Choose file
          </button>
          <button className="ldg-ghostbtn" onClick={onLoadFlabs}>
            <Download size={14} />{" "}
            {flabsSheet
              ? `Load Flabs sheet from ${isoToDisplay(flabsSheet.date)} (Alt+L)`
              : "Fetch latest from Flabs (Alt+L)"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            style={{ display: "none" }}
            onChange={(e) => onFile(e.target.files && e.target.files[0])}
          />
        </section>
      ) : (
        <>
          <section className="ldg-card ldg-toolbar-card">
            <div className="ldg-toolbar-left">
              <FileSpreadsheet size={16} />
              <span>{fileName || "Imported sheet"}</span>
              <span className="ldg-pill">{rows.length} patients</span>
            </div>
            <div className="ldg-toolbar-right">
              <label className="ldg-datefield">
                Accounting date
                <input
                  type="date"
                  value={billDateIso}
                  onChange={(e) => setBillDateIso(e.target.value)}
                />
              </label>
              <button
                className="ldg-ghostbtn"
                onClick={onLoadFlabs}
                title={
                  flabsSheet
                    ? `Last cached: ${isoToDisplay(flabsSheet.date)}${flabsSheet.fetchedAt ? `, fetched ${flabsSheet.fetchedAt}` : ""}. Click to fetch fresh & merge.`
                    : "Fetch a fresh sheet from Flabs and merge it in"
                }
              >
                <Download size={14} /> Refresh from Flabs (Alt+L)
              </button>
              <button className="ldg-ghostbtn" onClick={() => fileInputRef.current?.click()}>
                <Upload size={14} /> Replace file
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                style={{ display: "none" }}
                onChange={(e) => onFile(e.target.files && e.target.files[0])}
              />
            </div>
          </section>

          {unassigned.length > 0 && (
            <div className="ldg-banner ldg-banner--warn">
              <AlertTriangle size={15} />
              {unassigned.length} payment{unassigned.length > 1 ? "s" : ""} ({inr(
                unassigned.reduce((s, r) => s + r.paid, 0)
              )}) still need a receiver assigned below.
            </div>
          )}

          <section className="ldg-card ldg-tablecard">
            <div className="ldg-card-head">
              <h3>Patients &amp; payments</h3>
              <div className="ldg-card-head-right">
                <span className="ldg-muted">
                  Pick who received each payment — choose "Online" for UPI / bank payments, and add
                  the visit if one was included
                </span>
                <button className="ldg-ghostbtn" onClick={onReverse} title="Flip patient order (first ↔ last)">
                  <ArrowDownUp size={14} /> Flip order
                </button>
              </div>
            </div>
            <div className="ldg-table-wrap">
              <table className="ldg-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Doctor</th>
                    <th className="num">Net</th>
                    <th className="num">Paid</th>
                    <th className="num">Due</th>
                    <th>Received by</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const a = assignments[r.id] || {};
                    const rPaid = Number(r.paid) || 0;
                    const rDue = Number(r.due) || 0;
                    const isFullyDue = rPaid <= 0 && !r.manual;
                    return (
                      <tr key={r.id} className={`${isFullyDue ? "is-muted" : ""} ${r.manual ? "is-manual" : ""}`}>
                        <td>
                          {r.manual ? (
                            <div className="ldg-manual-name-cell">
                              <input
                                data-manual-name
                                placeholder="Patient name"
                                value={r.patient}
                                onChange={(e) => updateRow(r.id, "patient", e.target.value)}
                              />
                              <button
                                className="ldg-icontrash"
                                title="Remove this manual patient"
                                onClick={() => removeRow(r.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          ) : (
                            <>
                              <div className="ldg-patient-name">{r.patient}</div>
                              {r.tests && <div className="ldg-patient-tests">{r.tests}</div>}
                            </>
                          )}
                        </td>
                        <td data-label="Doctor">
                          {r.manual ? (
                            <input
                              placeholder="Doctor (optional)"
                              value={r.doctor}
                              onChange={(e) => updateRow(r.id, "doctor", e.target.value)}
                            />
                          ) : r.doctor ? (
                            <span className="ldg-doctor">
                              <Stethoscope size={12} /> {r.doctor}
                            </span>
                          ) : (
                            <span className="ldg-muted">—</span>
                          )}
                        </td>
                        <td className="num mono" data-label="Net">
                          {r.manual ? (
                            <input
                              type="number"
                              className="mono num-input"
                              placeholder="Net"
                              value={r.net}
                              onChange={(e) => updateRow(r.id, "net", e.target.value)}
                            />
                          ) : (
                            inr(r.net)
                          )}
                        </td>
                        <td className="num mono" data-label="Paid">
                          {r.manual ? (
                            <input
                              type="number"
                              className="mono num-input"
                              placeholder="Paid"
                              value={r.paid}
                              onChange={(e) => updateRow(r.id, "paid", e.target.value)}
                            />
                          ) : (
                            inr(r.paid)
                          )}
                        </td>
                        <td className={`num mono ${rDue > 0 ? "ldg-due-amt" : ""}`} data-label="Due">
                          {r.manual ? (
                            <input
                              type="number"
                              className="mono num-input"
                              placeholder="Due"
                              value={r.due}
                              onChange={(e) => updateRow(r.id, "due", e.target.value)}
                            />
                          ) : rDue > 0 ? (
                            inr(r.due)
                          ) : (
                            "—"
                          )}
                        </td>
                        <td data-label="Received by">
                          <div className="ldg-receive-cell">
                            {isFullyDue ? (
                              rDue > 0 ? (
                                <span className="ldg-due-pill">Due</span>
                              ) : (
                                <span className="ldg-muted">No payment</span>
                              )
                            ) : (
                              <>
                                <ReceiverSelect
                                  value={a.receiver}
                                  onChange={(v) => setAssignField(r.id, "receiver", v)}
                                  staffList={staffList}
                                  allowDue
                                />
                                {a.receiver === ONLINE && (
                                  <VisitFields
                                    visitPerson={a.visitPerson}
                                    visitAmount={a.visitAmount}
                                    staffList={staffList}
                                    onPerson={(v) => setAssignField(r.id, "visitPerson", v)}
                                    onAmount={(v) => setAssignField(r.id, "visitAmount", v)}
                                  />
                                )}
                                {a.receiver === DUE && (
                                  <span className="ldg-due-flag">
                                    not received — fix status in Flabs
                                  </span>
                                )}
                                {a.receiver &&
                                  a.receiver !== ONLINE &&
                                  a.receiver !== DUE && (
                                    <input
                                      type="number"
                                      className="mono num-input ldg-split-input"
                                      placeholder="₹ online part"
                                      title="Part of this payment that came online / UPI — the rest stays as this person's cash"
                                      value={a.splitOnline || ""}
                                      onChange={(e) =>
                                        setAssignField(r.id, "splitOnline", e.target.value)
                                      }
                                    />
                                  )}
                              </>
                            )}
                            {(rDue > 0 || a.receiver === DUE) &&
                              (inRegister(r) ? (
                                <span className="ldg-reg-tag">in due register</span>
                              ) : (
                                <button
                                  className="ldg-regbtn"
                                  title="Track this patient's due in the register (collect it any later day from Reconcile)"
                                  onClick={() =>
                                    onAddToRegister({
                                      patient: r.patient,
                                      doctor: r.doctor || "",
                                      amount: rDue + (a.receiver === DUE ? rPaid : 0),
                                      fromDateIso: billDateIso,
                                    })
                                  }
                                >
                                  + due register
                                </button>
                              ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="ldg-add-patient-row">
              <button className="ldg-ghostbtn" onClick={addManualPatient} title="Alt+P">
                <Plus size={14} /> Add patient (late arrival)
              </button>
              <span className="ldg-muted">
                Or re-import the updated export via "Replace file" — assignments are kept, only new
                patients get added
              </span>
            </div>
          </section>

          <div className="ldg-actions-row ldg-actions-row--end">
            <button className="ldg-primarybtn" onClick={onContinue}>
              Continue to reconcile <ChevronRight size={15} />
            </button>
          </div>
        </>
      )}
    </main>
  );
}

/* ---------------------------------------------------------------------- */
/*  Summary / reconcile screen                                            */
/* ---------------------------------------------------------------------- */

function SummaryScreen({
  billDateIso,
  totals,
  staffList,
  dueCollections,
  addDueCollection,
  updateDueCollection,
  removeDueCollection,
  expenses,
  addExpense,
  updateExpense,
  removeExpense,
  dueRegister,
  onCollectFromRegister,
  onRemoveFromRegister,
  onBack,
  onSave,
  onPrint,
  editingSavedDate,
  lastSavedAt,
}) {
  const pendingReg = dueRegister.filter((e) => !e.cleared);
  const savedClock = lastSavedAt
    ? new Date(lastSavedAt).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    : null;
  return (
    <main className="ldg-main">
      <section className="ldg-ledgerstrip">
        <LedgerFigure label="Net billed" value={totals.netBilled} />
        <LedgerFigure label="Collected on bills" value={totals.paidFromBills} accent="teal" />
        <LedgerFigure label="New due created" value={totals.dueOutstanding} accent="amber" />
        <LedgerFigure label="Old due collected" value={totals.dueCollectedTotal} accent="teal" />
        <LedgerFigure label="Online total" value={totals.onlineCollectedTotal} accent="blue" />
        <LedgerFigure label="Expenses" value={totals.expensesTotal} accent="rust" negative />
        <LedgerFigure label="Cash to deposit" value={totals.netCashToDeposit} accent="teal" strong />
      </section>

      {totals.unassignedPaidAmount > 0 && (
        <div className="ldg-banner ldg-banner--warn">
          <AlertTriangle size={15} />
          {inr(totals.unassignedPaidAmount)} from {totals.unassignedPaidCount} patient
          {totals.unassignedPaidCount > 1 ? "s" : ""} isn't assigned to anyone yet — go back to
          Import to assign it.
        </div>
      )}

      {totals.markedDueAmount > 0 && (
        <div className="ldg-banner ldg-banner--due">
          <AlertTriangle size={15} />
          {inr(totals.markedDueAmount)} from {totals.markedDueCount} patient
          {totals.markedDueCount > 1 ? "s" : ""} is marked DUE (sheet says paid, money not
          received) — excluded from all totals. Fix the payment status in Flabs.
        </div>
      )}

      <section className="ldg-card">
        <div className="ldg-card-head">
          <h3>Old due payments collected today</h3>
          <button className="ldg-ghostbtn" onClick={addDueCollection}>
            <Plus size={14} /> Add
          </button>
        </div>

        {pendingReg.length > 0 && (
          <DueSearch dueRegister={dueRegister} onCollect={onCollectFromRegister} />
        )}
        {dueCollections.length === 0 ? (
          <p className="ldg-empty">
            No old dues collected yet. Add one if a patient cleared a past balance today — these can
            also be received Online with a visit.
          </p>
        ) : (
          <div className="ldg-table-wrap">
            <table className="ldg-table ldg-table--form">
              <thead>
                <tr>
                  <th>Patient / note</th>
                  <th className="num">Amount</th>
                  <th>Received by</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {dueCollections.map((d, di) => (
                  <tr key={d.id}>
                    <td>
                      <input
                        data-due-note
                        placeholder="Optional note"
                        value={d.note}
                        onChange={(e) => updateDueCollection(d.id, "note", e.target.value)}
                      />
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        className="mono num-input"
                        placeholder="0"
                        value={d.amount}
                        onChange={(e) => updateDueCollection(d.id, "amount", e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && di === dueCollections.length - 1) addDueCollection();
                        }}
                      />
                    </td>
                    <td>
                      <div className="ldg-receive-cell">
                        <ReceiverSelect
                          value={d.receiver}
                          onChange={(v) => updateDueCollection(d.id, "receiver", v)}
                          staffList={staffList}
                        />
                        {d.receiver === ONLINE && (
                          <VisitFields
                            visitPerson={d.visitPerson}
                            visitAmount={d.visitAmount}
                            staffList={staffList}
                            onPerson={(v) => updateDueCollection(d.id, "visitPerson", v)}
                            onAmount={(v) => updateDueCollection(d.id, "visitAmount", v)}
                          />
                        )}
                      </div>
                    </td>
                    <td>
                      <button className="ldg-icontrash" onClick={() => removeDueCollection(d.id)}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="ldg-card">
        <div className="ldg-card-head">
          <h3>Money spent by the team</h3>
          <button className="ldg-ghostbtn" onClick={addExpense}>
            <Plus size={14} /> Add
          </button>
        </div>
        {expenses.length === 0 ? (
          <p className="ldg-empty">
            No spends recorded yet. Add one whenever someone pays for something out of collections.
          </p>
        ) : (
          <div className="ldg-table-wrap">
            <table className="ldg-table ldg-table--form">
              <thead>
                <tr>
                  <th>Purpose (optional)</th>
                  <th className="num">Amount</th>
                  <th>Spent by</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((ex, xi) => (
                  <tr key={ex.id}>
                    <td>
                      <input
                        data-exp-note
                        placeholder="Optional purpose"
                        value={ex.note}
                        onChange={(e) => updateExpense(ex.id, "note", e.target.value)}
                      />
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        className="mono num-input"
                        placeholder="0"
                        value={ex.amount}
                        onChange={(e) => updateExpense(ex.id, "amount", e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && xi === expenses.length - 1) addExpense();
                        }}
                      />
                    </td>
                    <td>
                      <select
                        value={ex.receiver}
                        onChange={(e) => updateExpense(ex.id, "receiver", e.target.value)}
                      >
                        <option value="">Choose…</option>
                        {staffList.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button className="ldg-icontrash" onClick={() => removeExpense(ex.id)}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="ldg-card">
        <div className="ldg-card-head">
          <h3>By receiver</h3>
          <span className="ldg-muted">
            Cash in hand = cash collected − spends − their visit payout
          </span>
        </div>
        <div className="ldg-receiver-grid">
          {totals.receiverRows.length === 0 && totals.onlineCollectedTotal === 0 && (
            <p className="ldg-empty">Assign payments to see per-person totals here.</p>
          )}

          {totals.receiverRows.map((r) => (
            <div
              className={`ldg-receiver-card ${r.name === "Unassigned" ? "is-unassigned" : ""}`}
              key={r.name}
            >
              <div
                className="ldg-receiver-name"
                style={r.name !== "Unassigned" ? { color: staffColor(r.name) } : undefined}
              >
                <span
                  className="ldg-color-dot"
                  style={
                    r.name !== "Unassigned" ? { background: staffColor(r.name) } : undefined
                  }
                />
                {r.name}
              </div>
              <dl>
                <div>
                  <dt>
                    <Banknote size={12} /> Cash on bills
                  </dt>
                  <dd className="mono">{inr(r.cashFromBills)}</dd>
                </div>
                <div>
                  <dt>
                    <Banknote size={12} /> Cash on dues
                  </dt>
                  <dd className="mono">{inr(r.cashFromDue)}</dd>
                </div>
                <div>
                  <dt>Spent</dt>
                  <dd className="mono ldg-neg">−{inr(r.expenses)}</dd>
                </div>
                <div>
                  <dt>
                    <Footprints size={12} /> Visit payout
                  </dt>
                  <dd className="mono ldg-neg">−{inr(r.visitPayout)}</dd>
                </div>
              </dl>
              <div className="ldg-receiver-net">
                <span>Cash in hand</span>
                <strong className="mono">{inr(r.netCashInHand)}</strong>
              </div>
            </div>
          ))}

          {totals.onlineCollectedTotal > 0 && (
            <div className="ldg-receiver-card is-online" key="__online">
              <div className="ldg-receiver-name" style={{ color: ONLINE_COLOR }}>
                <Smartphone size={13} /> Online
              </div>
              <dl>
                <div>
                  <dt>Lab payments — bills</dt>
                  <dd className="mono">{inr(totals.onlineFromBills)}</dd>
                </div>
                <div>
                  <dt>Lab payments — dues</dt>
                  <dd className="mono">{inr(totals.onlineFromDue)}</dd>
                </div>
                <div>
                  <dt>
                    <Footprints size={12} /> Visit charges (added)
                  </dt>
                  <dd className="mono">+{inr(totals.onlineVisitTotal)}</dd>
                </div>
              </dl>
              <div className="ldg-receiver-net">
                <span>In bank account</span>
                <strong className="mono">{inr(totals.onlineCollectedTotal)}</strong>
              </div>
              {totals.onlineVisits.length > 0 && (
                <div className="ldg-visit-list">
                  {totals.onlineVisits.map((v, i) => (
                    <span key={i}>
                      {v.person} · {inr(v.amount)} <em>({v.source})</em>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <NetAccounting totals={totals} />

      <div className="ldg-actions-row">
        <button className="ldg-ghostbtn" onClick={onBack}>
          <ChevronLeft size={15} /> Back to patients
        </button>
        <div className="ldg-actions-group">
          {savedClock && (
            <span className="ldg-autosaved" title="Auto-saves a few seconds after each change">
              <Check size={13} /> Auto-saved {savedClock}
            </span>
          )}
          <button className="ldg-ghostbtn" onClick={onPrint}>
            <Printer size={15} /> Save as PDF / print
          </button>
          <button className="ldg-primarybtn" onClick={onSave}>
            <Save size={15} />{" "}
            {editingSavedDate === billDateIso ? "Update saved day" : "Save this day's accounting"}
          </button>
        </div>
      </div>
    </main>
  );
}

function LedgerFigure({ label, value, accent, negative, strong }) {
  return (
    <div className={`ldg-figure ${accent ? `ldg-figure--${accent}` : ""} ${strong ? "is-strong" : ""}`}>
      <span className="ldg-figure-label">{label}</span>
      <span className="ldg-figure-value mono">
        {negative && value > 0 ? "−" : ""}
        {inr(value)}
      </span>
    </div>
  );
}

/* Net accounting block — the lab day-book format:
   collected + dues = total; − expenses = net; − online = cash in hand.
   Visits are standalone (not a lab expense); shown as their own line only if present. */
function NetAccounting({ totals }) {
  const labOnline = totals.onlineFromBills + totals.onlineFromDue;
  const grand = totals.paidFromBills + totals.dueCollectedTotal;
  const netAfterExp = grand - totals.expensesTotal;
  const finalCash = netAfterExp - labOnline - totals.visitPayoutTotal;
  return (
    <section className="ldg-card ldg-netacc-card">
      <div className="ldg-card-head">
        <h3>
          <Wallet size={16} /> Net accounting
        </h3>
        <span className="ldg-muted">Visits are standalone — never counted as lab expense</span>
      </div>
      <table className="ldg-netacc">
        <tbody>
          <tr>
            <td>Today's payment collected (bills)</td>
            <td className="mono num">{inr(totals.paidFromBills)}</td>
          </tr>
          <tr>
            <td>Due cleared today</td>
            <td className="mono num">+ {inr(totals.dueCollectedTotal)}</td>
          </tr>
          <tr className="hl">
            <td>Total</td>
            <td className="mono num">{inr(grand)}</td>
          </tr>
          <tr>
            <td>Total expense</td>
            <td className="mono num">− {inr(totals.expensesTotal)}</td>
          </tr>
          <tr className="hl">
            <td>Net amount</td>
            <td className="mono num">{inr(netAfterExp)}</td>
          </tr>
          <tr>
            <td>Online payment received</td>
            <td className="mono num">− {inr(labOnline)}</td>
          </tr>
          {totals.visitPayoutTotal > 0 && (
            <tr>
              <td>Visit payouts given from cash (standalone)</td>
              <td className="mono num">− {inr(totals.visitPayoutTotal)}</td>
            </tr>
          )}
          <tr className="hl-strong">
            <td>Final cash in hand</td>
            <td className="mono num">{inr(finalCash)}</td>
          </tr>
        </tbody>
      </table>
      {totals.markedDueAmount > 0 && (
        <p className="ldg-marked-due-note">
          {inr(totals.markedDueAmount)} marked DUE (shown paid in the sheet but not received) is
          excluded from every figure above.
        </p>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------- */
/*  Due register: search picker + Dues screen                             */
/* ---------------------------------------------------------------------- */

// Type-ahead over PENDING register entries; picking one collects it into
// today's due list (Enter picks the first match — keyboard-first).
function DueSearch({ dueRegister, onCollect, autoFocus = false }) {
  const [q, setQ] = useState("");
  const pending = dueRegister.filter((e) => !e.cleared);
  const needle = q.trim().toLowerCase();
  const matches = needle
    ? pending
        .filter((e) => `${e.patient} ${e.doctor || ""}`.toLowerCase().includes(needle))
        .slice(0, 8)
    : [];
  return (
    <div className="ldg-duesearch">
      <div className="ldg-duesearch-box">
        <Search size={13} />
        <input
          data-due-search
          autoFocus={autoFocus}
          placeholder={`Search due list to collect (${pending.length} pending)…`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && matches.length) {
              onCollect(matches[0]);
              setQ("");
            }
          }}
        />
      </div>
      {matches.length > 0 && (
        <div className="ldg-duesearch-results">
          {matches.map((m) => (
            <button
              key={m.id}
              className="ldg-duesearch-item"
              onClick={() => {
                onCollect(m);
                setQ("");
              }}
            >
              <span className="ldg-reg-patient">{m.patient}</span>
              <span className="ldg-muted">
                {m.doctor ? `${m.doctor} · ` : ""}
                {isoToDisplay(m.fromDateIso)}
              </span>
              <span className="mono ldg-reg-amt">{inr(m.amount)}</span>
            </button>
          ))}
        </div>
      )}
      {needle && !matches.length && (
        <p className="ldg-empty">No pending due matches "{q.trim()}".</p>
      )}
    </div>
  );
}

function DuesScreen({ dueRegister, onCollect, onRemove, onAddManual, billDateIso }) {
  const [q, setQ] = useState("");
  const [manPatient, setManPatient] = useState("");
  const [manDoctor, setManDoctor] = useState("");
  const [manAmount, setManAmount] = useState("");
  const needle = q.trim().toLowerCase();
  const pending = dueRegister
    .filter((e) => !e.cleared)
    .filter((e) => !needle || `${e.patient} ${e.doctor || ""}`.toLowerCase().includes(needle))
    .sort((a, b) => (a.fromDateIso < b.fromDateIso ? -1 : 1));
  const clearedRecent = dueRegister
    .filter((e) => e.cleared)
    .sort((a, b) => ((a.clearedAt || "") < (b.clearedAt || "") ? 1 : -1))
    .slice(0, 15);
  const pendingTotal = pending.reduce((s, e) => s + (Number(e.amount) || 0), 0);

  function addManual() {
    const name = manPatient.trim();
    const amt = Number(manAmount) || 0;
    if (!name || amt <= 0) return;
    onAddManual({
      patient: name,
      doctor: manDoctor.trim(),
      amount: amt,
      fromDateIso: billDateIso || localTodayIso(),
    });
    setManPatient("");
    setManDoctor("");
    setManAmount("");
  }

  return (
    <main className="ldg-main">
      <section className="ldg-card">
        <div className="ldg-card-head">
          <h3>
            <Banknote size={16} /> Pending dues
          </h3>
          <span className="ldg-muted">
            {pending.length} patient{pending.length === 1 ? "" : "s"} · {inr(pendingTotal)} —
            saving a day adds its due patients here automatically
          </span>
        </div>
        <div className="ldg-duesearch-box ldg-duesearch-box--wide">
          <Search size={13} />
          <input
            placeholder="Search by patient or doctor…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {pending.length === 0 ? (
          <p className="ldg-empty">
            {needle ? `No pending due matches "${q.trim()}".` : "No pending dues — all clear!"}
          </p>
        ) : (
          <div className="ldg-table-wrap">
            <table className="ldg-table">
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Doctor</th>
                  <th>Due from</th>
                  <th className="num">Amount</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pending.map((e) => (
                  <tr key={e.id}>
                    <td className="ldg-reg-patient">{e.patient}</td>
                    <td>{e.doctor || "—"}</td>
                    <td>{isoToDisplay(e.fromDateIso)}</td>
                    <td className="num mono ldg-due-amt">{inr(e.amount)}</td>
                    <td>
                      <div className="ldg-reg-actions">
                        <button
                          className="ldg-ghostbtn"
                          title="Record this due as collected today (amount stays editable)"
                          onClick={() => onCollect(e)}
                        >
                          Collect
                        </button>
                        <button
                          className="ldg-icontrash"
                          title="Remove from the due list (won't be tracked anymore)"
                          onClick={() => onRemove(e.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="ldg-reg-manual">
          <span className="ldg-muted">Add a due manually:</span>
          <input
            placeholder="Patient name"
            value={manPatient}
            onChange={(e) => setManPatient(e.target.value)}
          />
          <input
            placeholder="Doctor (optional)"
            value={manDoctor}
            onChange={(e) => setManDoctor(e.target.value)}
          />
          <input
            type="number"
            className="mono num-input"
            placeholder="₹"
            value={manAmount}
            onChange={(e) => setManAmount(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addManual();
            }}
          />
          <button className="ldg-ghostbtn" onClick={addManual}>
            <Plus size={14} /> Add
          </button>
        </div>
      </section>

      {clearedRecent.length > 0 && (
        <section className="ldg-card">
          <div className="ldg-card-head">
            <h3>Recently collected</h3>
            <span className="ldg-muted">last {clearedRecent.length}</span>
          </div>
          <div className="ldg-table-wrap">
            <table className="ldg-table">
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Due from</th>
                  <th>Collected on</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {clearedRecent.map((e) => (
                  <tr key={e.id} className="is-muted">
                    <td>{e.patient}</td>
                    <td>{isoToDisplay(e.fromDateIso)}</td>
                    <td>{e.clearedOn ? isoToDisplay(e.clearedOn) : "—"}</td>
                    <td className="num mono">{inr(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

/* ---------------------------------------------------------------------- */
/*  History screen                                                        */
/* ---------------------------------------------------------------------- */

function HistoryScreen({ savedIndex, onOpen, onDelete, onStartNew, onExport, onImport, importFileRef }) {
  return (
    <main className="ldg-main">
      <section className="ldg-card">
        <div className="ldg-card-head">
          <h3>
            <History size={16} /> Saved days
          </h3>
          <button className="ldg-ghostbtn" onClick={onStartNew}>
            <Plus size={14} /> New day
          </button>
        </div>
        {savedIndex.length === 0 ? (
          <p className="ldg-empty">
            Nothing saved yet. Once you reconcile a day and save it, it'll show up here.
          </p>
        ) : (
          <div className="ldg-history-list">
            {savedIndex.map((e) => (
              <div className="ldg-history-row" key={e.dateIso}>
                <div className="ldg-history-date">
                  <CalendarDays size={14} />
                  {isoToDisplay(e.dateIso)}
                </div>
                <div className="ldg-history-mid">
                  <span>{e.patientCount} patients</span>
                  <span className="mono">Cash: {inr(e.netCashToDeposit)}</span>
                  <span className="mono">Online: {inr(e.onlineCollectedTotal)}</span>
                </div>
                <div className="ldg-history-actions">
                  <button className="ldg-ghostbtn" onClick={() => onOpen(e.dateIso)}>
                    <FolderOpen size={14} /> Open
                  </button>
                  <button className="ldg-icontrash" onClick={() => onDelete(e.dateIso)}>
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="ldg-card">
        <div className="ldg-card-head">
          <h3>
            <Download size={16} /> Backup &amp; migrate
          </h3>
          <span className="ldg-muted">
            Everything — team list and all saved days — in one file you can keep in any folder
          </span>
        </div>
        <div className="ldg-backup-row">
          <button className="ldg-primarybtn" onClick={onExport}>
            <Download size={15} /> Export all data
          </button>
          <button className="ldg-ghostbtn" onClick={() => importFileRef.current?.click()}>
            <FileUp size={15} /> Import backup
          </button>
          <input
            ref={importFileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => onImport(e.target.files && e.target.files[0])}
          />
        </div>
        <p className="ldg-backup-note">
          Export regularly and keep the file somewhere safe (pen drive, cloud folder). To move to a
          new computer or a newer version of this app, just import the same file there — days with
          the same date are replaced by the backup, everything else is kept.
        </p>
      </section>
    </main>
  );
}

/* ---------------------------------------------------------------------- */
/*  Print report (only visible when printing / saving PDF)                */
/* ---------------------------------------------------------------------- */

function PrintReport({ billDateIso, rows, assignments, dueCollections, expenses, totals }) {
  const paidRows = rows.filter((r) => r.paid > 0 || r.due > 0);
  const dues = dueCollections.filter((d) => (Number(d.amount) || 0) > 0);
  const spends = expenses.filter((e) => (Number(e.amount) || 0) > 0);
  return (
    <div className="ldg-report">
      <div className="ldg-report-head">
        <div>
          <h1>Daily Accounting Report</h1>
          <p>Lab billing &amp; cash reconciliation</p>
        </div>
        <div className="ldg-report-date">
          <span>Date</span>
          <strong>{isoToDisplay(billDateIso)}</strong>
        </div>
      </div>

      <table className="ldg-report-summary">
        <tbody>
          <tr>
            <td>Net billed<br /><strong>{inr(totals.netBilled)}</strong></td>
            <td>Collected on bills<br /><strong>{inr(totals.paidFromBills)}</strong></td>
            <td>New due created<br /><strong>{inr(totals.dueOutstanding)}</strong></td>
            <td>Old due collected<br /><strong>{inr(totals.dueCollectedTotal)}</strong></td>
            <td>Online total<br /><strong>{inr(totals.onlineCollectedTotal)}</strong></td>
            <td>Expenses<br /><strong>{inr(totals.expensesTotal)}</strong></td>
            <td>Visit payouts<br /><strong>{inr(totals.visitPayoutTotal)}</strong></td>
            <td className="hl">Cash to deposit<br /><strong>{inr(totals.netCashToDeposit)}</strong></td>
          </tr>
        </tbody>
      </table>

      <h2>Net accounting</h2>
      <table className="ldg-report-netacc">
        <tbody>
          <tr>
            <td>Today's payment collected (bills)</td>
            <td className="num">{inr(totals.paidFromBills)}</td>
          </tr>
          <tr>
            <td>Due cleared today</td>
            <td className="num">+ {inr(totals.dueCollectedTotal)}</td>
          </tr>
          <tr className="hl">
            <td>Total</td>
            <td className="num">{inr(totals.paidFromBills + totals.dueCollectedTotal)}</td>
          </tr>
          <tr>
            <td>Total expense (visits not counted)</td>
            <td className="num">− {inr(totals.expensesTotal)}</td>
          </tr>
          <tr className="hl">
            <td>Net amount</td>
            <td className="num">
              {inr(totals.paidFromBills + totals.dueCollectedTotal - totals.expensesTotal)}
            </td>
          </tr>
          <tr>
            <td>Online payment received</td>
            <td className="num">− {inr(totals.onlineFromBills + totals.onlineFromDue)}</td>
          </tr>
          {totals.visitPayoutTotal > 0 && (
            <tr>
              <td>Visit payouts given from cash (standalone)</td>
              <td className="num">− {inr(totals.visitPayoutTotal)}</td>
            </tr>
          )}
          <tr className="hl-strong">
            <td>Final cash in hand</td>
            <td className="num">
              {inr(
                totals.paidFromBills +
                  totals.dueCollectedTotal -
                  totals.expensesTotal -
                  (totals.onlineFromBills + totals.onlineFromDue) -
                  totals.visitPayoutTotal
              )}
            </td>
          </tr>
        </tbody>
      </table>

      <h2>Patients &amp; payments</h2>
      <table className="ldg-report-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Patient</th>
            <th>Referral doctor</th>
            <th className="num">Net</th>
            <th className="num">Paid</th>
            <th className="num">Due</th>
            <th>Received by</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const a = assignments[r.id] || {};
            const split = Number(a.splitOnline) || 0;
            const rec =
              r.paid <= 0
                ? r.due > 0
                  ? "Fully due"
                  : "No payment (discounted)"
                : a.receiver === DUE
                ? "Marked DUE — not received"
                : a.receiver === ONLINE
                ? `Online${
                    a.visitPerson && Number(a.visitAmount) > 0
                      ? ` (+ visit ${a.visitPerson} ${inr(a.visitAmount)})`
                      : ""
                  }`
                : `${receiverLabel(a.receiver)}${
                    a.receiver && a.receiver !== ONLINE && split > 0
                      ? ` (${inr(split)} online)`
                      : ""
                  }`;
            return (
              <tr key={r.id}>
                <td>{i + 1}</td>
                <td>{r.patient}</td>
                <td>{r.doctor || "—"}</td>
                <td className="num">{inr(r.net)}</td>
                <td className="num">{inr(r.paid)}</td>
                <td className="num">{r.due > 0 ? inr(r.due) : "—"}</td>
                <td>{rec}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {dues.length > 0 && (
        <>
          <h2>Old due payments collected</h2>
          <table className="ldg-report-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Note</th>
                <th className="num">Amount</th>
                <th>Received by</th>
              </tr>
            </thead>
            <tbody>
              {dues.map((d, i) => (
                <tr key={d.id}>
                  <td>{i + 1}</td>
                  <td>{d.note || "—"}</td>
                  <td className="num">{inr(d.amount)}</td>
                  <td>
                    {d.receiver === ONLINE
                      ? `Online${
                          d.visitPerson && Number(d.visitAmount) > 0
                            ? ` (+ visit ${d.visitPerson} ${inr(d.visitAmount)})`
                            : ""
                        }`
                      : receiverLabel(d.receiver)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {spends.length > 0 && (
        <>
          <h2>Money spent by the team</h2>
          <table className="ldg-report-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Purpose</th>
                <th className="num">Amount</th>
                <th>Spent by</th>
              </tr>
            </thead>
            <tbody>
              {spends.map((e, i) => (
                <tr key={e.id}>
                  <td>{i + 1}</td>
                  <td>{e.note || "—"}</td>
                  <td className="num">{inr(e.amount)}</td>
                  <td>{receiverLabel(e.receiver)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2>Settlement by receiver</h2>
      <table className="ldg-report-table">
        <thead>
          <tr>
            <th>Receiver</th>
            <th className="num">Cash on bills</th>
            <th className="num">Cash on dues</th>
            <th className="num">Spent</th>
            <th className="num">Visit payout</th>
            <th className="num">Cash in hand</th>
            <th>Signature</th>
          </tr>
        </thead>
        <tbody>
          {totals.receiverRows.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td className="num">{inr(r.cashFromBills)}</td>
              <td className="num">{inr(r.cashFromDue)}</td>
              <td className="num">{inr(r.expenses)}</td>
              <td className="num">{inr(r.visitPayout)}</td>
              <td className="num"><strong>{inr(r.netCashInHand)}</strong></td>
              <td className="sig"></td>
            </tr>
          ))}
          {totals.onlineCollectedTotal > 0 && (
            <tr>
              <td>Online (bank account)</td>
              <td className="num">{inr(totals.onlineFromBills)}</td>
              <td className="num">{inr(totals.onlineFromDue)}</td>
              <td className="num">—</td>
              <td className="num">+{inr(totals.onlineVisitTotal)}</td>
              <td className="num"><strong>{inr(totals.onlineCollectedTotal)}</strong></td>
              <td className="sig"></td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="ldg-report-foot">
        <div>
          <span>Total cash to deposit</span>
          <strong>{inr(totals.netCashToDeposit)}</strong>
        </div>
        <div>
          <span>Verified by</span>
          <strong className="sig-line">&nbsp;</strong>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/*  Styles                                                                 */
/* ---------------------------------------------------------------------- */

function Style() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap');

      .ldg-root {
        --paper: #F7F4ED;
        --surface: #FFFFFF;
        --ink: #1E2A28;
        --ink-soft: #66716C;
        --teal: #0E6B57;
        --teal-deep: #0A4F41;
        --amber: #B4772A;
        --rust: #9C4130;
        --blue: #3C5A85;
        --hairline: #E1D9C7;
        --hairline-strong: #CDBFA0;
        font-family: 'Inter', sans-serif;
        color: var(--ink);
        background: var(--paper);
        min-height: 100%;
        border-radius: 14px;
        padding: 0 0 28px 0;
        box-sizing: border-box;
      }
      .ldg-root * { box-sizing: border-box; }
      .mono { font-family: 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; }

      .ldg-loading {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 12px; padding: 60px 20px; color: var(--ink-soft);
      }
      .ldg-spinner {
        width: 22px; height: 22px; border-radius: 50%;
        border: 3px solid var(--hairline-strong); border-top-color: var(--teal);
        animation: ldg-spin 0.8s linear infinite;
      }
      @keyframes ldg-spin { to { transform: rotate(360deg); } }

      .ldg-topbar {
        display: flex; align-items: center; gap: 18px; flex-wrap: wrap;
        padding: 16px 22px; border-bottom: 1px solid var(--hairline);
        background: var(--surface); border-radius: 14px 14px 0 0;
      }
      .ldg-brand { display: flex; align-items: center; gap: 10px; }
      .ldg-brand-mark {
        width: 34px; height: 34px; border-radius: 8px; background: var(--teal-deep);
        color: #F4EFE2; display: flex; align-items: center; justify-content: center;
        font-family: 'Fraunces', serif; font-weight: 700; font-size: 14px; letter-spacing: 0.02em;
      }
      .ldg-brand-text h1 { font-family: 'Fraunces', serif; font-size: 17px; margin: 0; font-weight: 600; }
      .ldg-brand-text p { margin: 0; font-size: 11.5px; color: var(--ink-soft); }

      .ldg-nav { display: flex; gap: 4px; background: var(--paper); padding: 4px; border-radius: 10px; border: 1px solid var(--hairline); }
      .ldg-navbtn {
        display: flex; align-items: center; gap: 6px; border: none; background: transparent;
        padding: 7px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 600; color: var(--ink-soft);
        cursor: pointer; font-family: 'Inter', sans-serif;
      }
      .ldg-navbtn:disabled { opacity: 0.4; cursor: not-allowed; }
      .ldg-navbtn.is-active { background: var(--surface); color: var(--teal-deep); box-shadow: 0 1px 2px rgba(0,0,0,0.08); }

      .ldg-topbar-right { display: flex; align-items: center; gap: 10px; margin-left: auto; }
      .ldg-date-chip {
        display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600;
        background: #EFE8D4; color: var(--teal-deep); padding: 6px 10px; border-radius: 20px;
      }
      .ldg-date-chip em { font-style: normal; background: var(--teal); color: white; font-size: 9.5px; padding: 1px 6px; border-radius: 10px; text-transform: uppercase; letter-spacing: 0.04em; }

      .ldg-main { padding: 20px 22px; display: flex; flex-direction: column; gap: 16px; }

      .ldg-dropzone {
        border: 1.5px dashed var(--hairline-strong); border-radius: 14px; background: var(--surface);
        padding: 56px 24px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 10px;
        color: var(--ink-soft); transition: border-color 0.15s, background 0.15s;
      }
      .ldg-dropzone.is-drag { border-color: var(--teal); background: #EEF6F2; }
      .ldg-dropzone svg { color: var(--teal); }
      .ldg-dropzone h2 { font-family: 'Fraunces', serif; font-size: 20px; margin: 4px 0 0; color: var(--ink); }
      .ldg-dropzone p { max-width: 420px; font-size: 13px; margin: 0; }

      .ldg-primarybtn {
        display: inline-flex; align-items: center; gap: 7px; background: var(--teal-deep); color: #F6F1E4;
        border: none; padding: 10px 18px; border-radius: 9px; font-weight: 600; font-size: 13px;
        cursor: pointer; font-family: 'Inter', sans-serif; margin-top: 6px;
      }
      .ldg-primarybtn:hover { background: #083D33; }

      .ldg-ghostbtn {
        display: inline-flex; align-items: center; gap: 6px; background: transparent; color: var(--teal-deep);
        border: 1px solid var(--hairline-strong); padding: 7px 12px; border-radius: 8px; font-size: 12.5px;
        font-weight: 600; cursor: pointer; font-family: 'Inter', sans-serif; white-space: nowrap;
      }
      .ldg-ghostbtn:hover { background: #EFE8D4; }

      .ldg-card {
        background: var(--surface); border: 1px solid var(--hairline); border-radius: 12px; padding: 16px 18px;
      }
      .ldg-card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
      .ldg-card-head h3 { display: flex; align-items: center; gap: 7px; font-family: 'Fraunces', serif; font-weight: 600; font-size: 15px; margin: 0; }
      .ldg-card-head-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .ldg-muted { color: var(--ink-soft); font-size: 12px; }
      .ldg-empty { color: var(--ink-soft); font-size: 13px; margin: 0; padding: 6px 0; }

      .ldg-toolbar-card { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 12px 18px; }
      .ldg-toolbar-left { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
      .ldg-pill { background: #EFE8D4; color: var(--teal-deep); font-size: 11px; padding: 2px 8px; border-radius: 20px; font-weight: 700; }
      .ldg-toolbar-right { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .ldg-datefield { display: flex; flex-direction: column; font-size: 10.5px; color: var(--ink-soft); font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; gap: 3px; }
      .ldg-datefield input { font-family: 'IBM Plex Mono', monospace; border: 1px solid var(--hairline-strong); border-radius: 7px; padding: 5px 8px; font-size: 12.5px; }

      .ldg-staff-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .ldg-staff-chip {
        display: flex; align-items: center; gap: 6px; background: var(--paper); border: 1px solid var(--hairline-strong);
        padding: 5px 6px 5px 12px; border-radius: 20px; font-size: 12.5px; font-weight: 600;
      }
      .ldg-staff-chip button { border: none; background: #E4DAC0; border-radius: 50%; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; cursor: pointer; color: var(--rust); }
      .ldg-staff-add { display: flex; gap: 6px; }
      .ldg-staff-add input { border: 1px solid var(--hairline-strong); border-radius: 20px; padding: 6px 12px; font-size: 12.5px; width: 180px; font-family: 'Inter', sans-serif; }
      .ldg-staff-add button { display: flex; align-items: center; gap: 4px; border: none; background: var(--teal); color: white; border-radius: 20px; padding: 6px 14px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
      .ldg-staff-add button:hover { background: var(--teal-deep); }
      .ldg-hint { display: flex; align-items: center; gap: 6px; color: var(--amber); font-size: 12px; margin: 10px 0 0; }

      .ldg-banner {
        display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 10px; font-size: 12.5px; font-weight: 600;
      }
      .ldg-banner--warn { background: #FBF0DC; color: #7A521B; border: 1px solid #EBD6A6; }
      .ldg-banner--due { background: #FAE4E4; color: #8A2222; border: 1px solid #EBB8B8; }
      .ldg-due-pill { display: inline-block; background: #C03434; color: #fff; font-weight: 700; font-size: 12px; padding: 3px 10px; border-radius: 999px; letter-spacing: 0.03em; }
      .ldg-due-flag { font-size: 11px; color: #C03434; font-weight: 600; background: #FAE4E4; border: 1px solid #EBB8B8; border-radius: 6px; padding: 2px 7px; }
      .ldg-split-input { max-width: 104px; }
      .ldg-regbtn { font-size: 11px; color: #8A2222; background: #FAF3F3; border: 1px dashed #D9A0A0; border-radius: 6px; padding: 2px 8px; cursor: pointer; }
      .ldg-regbtn:hover { background: #FAE4E4; }
      .ldg-reg-tag { font-size: 11px; color: #7A521B; background: #FBF0DC; border: 1px solid #EBD6A6; border-radius: 6px; padding: 2px 7px; }
      .ldg-reg-panel { margin: 0 0 14px; border: 1px solid #EBB8B8; background: #FBF5F5; border-radius: 10px; padding: 10px 12px; }
      .ldg-reg-panel-head { font-size: 12px; color: #8A2222; font-weight: 600; margin-bottom: 8px; }
      .ldg-reg-row { display: flex; align-items: center; gap: 10px; padding: 5px 0; border-top: 1px dashed #E4CACA; }
      .ldg-reg-row:first-of-type { border-top: none; }
      .ldg-reg-patient { font-weight: 600; }
      .ldg-reg-amt { margin-left: auto; }
      .ldg-color-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; flex: none; }
      .ldg-marked-due-note { margin: 10px 2px 0; font-size: 12px; color: #8A2222; }
      .ldg-table select.is-due { font-weight: 700; }
      .ldg-table select.is-staff { font-weight: 600; }

      /* ---- dues tab, search picker, nav badge, theme button ---- */
      .ldg-nav-badge { background: #DC2626; color: #fff; font-size: 10px; font-weight: 700; border-radius: 10px; padding: 0 6px; margin-left: 2px; }
      .ldg-theme-btn { padding: 7px 9px; }
      .ldg-duesearch { margin: 0 0 14px; position: relative; }
      .ldg-duesearch-box { display: flex; align-items: center; gap: 7px; border: 1px solid var(--hairline-strong); border-radius: 9px; padding: 7px 11px; background: var(--surface); color: var(--ink-soft); }
      .ldg-duesearch-box input { border: none; outline: none; background: transparent; flex: 1; font-size: 13px; font-family: 'Inter', sans-serif; color: var(--ink); }
      .ldg-duesearch-box--wide { margin-bottom: 12px; }
      .ldg-duesearch-results { border: 1px solid var(--hairline-strong); border-radius: 9px; margin-top: 5px; background: var(--surface); overflow: hidden; }
      .ldg-duesearch-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 8px 12px; background: transparent; border: none; border-top: 1px solid var(--hairline); cursor: pointer; font-size: 13px; color: var(--ink); }
      .ldg-duesearch-item:first-child { border-top: none; }
      .ldg-duesearch-item:hover, .ldg-duesearch-item:focus { background: #F1EDE2; }
      .ldg-reg-actions { display: flex; gap: 6px; align-items: center; }
      .ldg-reg-manual { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 14px; padding-top: 12px; border-top: 1px dashed var(--hairline-strong); }
      .ldg-reg-manual input { border: 1px solid var(--hairline-strong); border-radius: 7px; padding: 6px 10px; font-size: 12.5px; }
      .ldg-reg-manual input[type=number] { width: 90px; }

      /* ================= dark theme ================= */
      .ldg-root.is-dark {
        --paper: #171A19;
        --surface: #212624;
        --ink: #E9E7DF;
        --ink-soft: #A2ACA6;
        --teal: #35B393;
        --teal-deep: #1E8A6E;
        --amber: #E0A254;
        --rust: #E0806B;
        --blue: #82A8DE;
        --hairline: #353C39;
        --hairline-strong: #4A534E;
      }
      .is-dark input, .is-dark select, .is-dark textarea {
        background: #2A302D; color: var(--ink); border-color: var(--hairline-strong);
      }
      .is-dark input::placeholder { color: #7A847E; }
      .is-dark .ldg-primarybtn { background: var(--teal-deep); color: #F2FBF7; }
      .is-dark .ldg-ghostbtn { color: var(--teal); border-color: var(--hairline-strong); }
      .is-dark .ldg-navbtn.is-active { background: #2C332F; color: var(--teal); box-shadow: none; }
      .is-dark .ldg-pill, .is-dark .ldg-date-chip { background: #2C332F; color: #9ED4C2; }
      .is-dark .ldg-staff-chip { background: #262B29; }
      .is-dark .ldg-staff-chip button { background: #3A423E; }
      .is-dark .ldg-dropzone.is-drag { background: #21302B; }
      .is-dark .ldg-banner--warn { background: #3A3122; color: #E8C88A; border-color: #57492E; }
      .is-dark .ldg-banner--due { background: #3D2626; color: #F0A8A8; border-color: #5C3838; }
      .is-dark .ldg-due-flag { background: #3D2626; color: #F0A8A8; border-color: #5C3838; }
      .is-dark .ldg-regbtn { background: #2E2626; color: #F0A8A8; border-color: #6B4444; }
      .is-dark .ldg-regbtn:hover { background: #3D2626; }
      .is-dark .ldg-reg-tag { background: #3A3122; color: #E8C88A; border-color: #57492E; }
      .is-dark .ldg-reg-panel { background: #2A2424; border-color: #5C3838; }
      .is-dark .ldg-visit-fields { background: #232B33; border-color: #39485A; }
      .is-dark .ldg-receiver-card.is-online { background: #232B33; border-color: #39485A; }
      .is-dark .ldg-duesearch-item:hover, .is-dark .ldg-duesearch-item:focus { background: #2C332F; }
      .is-dark .ldg-toast { background: #2A302D; color: var(--ink); border-color: var(--hairline-strong); }
      .is-dark .ldg-marked-due-note { color: #F0A8A8; }
      .is-dark .ldg-figure-value { color: var(--ink); }
      .is-dark kbd { background: #2C332F; color: var(--ink-soft); border-color: var(--hairline-strong); }
      .is-dark .ldg-netacc tr.hl td { background: #3A3626; color: var(--ink); }
      .is-dark .ldg-netacc tr.hl-strong td { background: #4A4426; color: #F2E8B8; border-top-color: var(--ink-soft); }
      .is-dark .ldg-table tr.is-manual td { background: #232B26; }

      .ldg-tablecard { padding-bottom: 8px; }
      .ldg-table-wrap { overflow-x: auto; }
      .ldg-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .ldg-table th {
        text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em;
        color: var(--ink-soft); font-weight: 700; padding: 8px 10px; border-bottom: 1.5px solid var(--hairline-strong);
        white-space: nowrap;
      }
      .ldg-table td { padding: 9px 10px; border-bottom: 1px solid var(--hairline); vertical-align: middle; }
      .ldg-table tr.is-muted { opacity: 0.55; }
      .ldg-table th.num, .ldg-table td.num { text-align: right; }
      .ldg-patient-name { font-weight: 600; }
      .ldg-patient-tests { font-size: 11px; color: var(--ink-soft); max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ldg-doctor { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--ink-soft); }
      .ldg-due-amt { color: var(--amber); font-weight: 700; }

      .ldg-table select {
        border: 1px solid var(--hairline-strong); border-radius: 7px; padding: 5px 8px; font-size: 12px;
        font-family: 'Inter', sans-serif; background: var(--surface); min-width: 130px;
      }
      .ldg-table select.is-empty { border-color: var(--amber); color: var(--amber); }
      .ldg-table select.is-online { border-color: var(--blue); color: var(--blue); font-weight: 700; }
      .ldg-table input { border: 1px solid var(--hairline-strong); border-radius: 7px; padding: 5px 8px; font-size: 12px; font-family: 'Inter', sans-serif; width: 100%; }
      .ldg-table input.num-input { text-align: right; font-family: 'IBM Plex Mono', monospace; }

      .ldg-receive-cell { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
      .ldg-visit-fields { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; background: #EEF2F8; border: 1px solid #C8D4E6; border-radius: 8px; padding: 5px 8px; }
      .ldg-visit-label { display: flex; align-items: center; gap: 4px; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; color: var(--blue); white-space: nowrap; }
      .ldg-visit-fields select { min-width: 100px !important; }
      .ldg-visit-fields input { width: 84px !important; }
      .ldg-visit-fields input:disabled { opacity: 0.5; }
      .ldg-visit-over { color: var(--rust); display: flex; }

      .ldg-icontrash { border: none; background: transparent; color: var(--rust); cursor: pointer; padding: 4px; border-radius: 6px; }
      .ldg-icontrash:hover { background: #F5E4DE; }

      .ldg-actions-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .ldg-actions-row--end { justify-content: flex-end; }

      .ldg-ledgerstrip {
        display: grid; grid-template-columns: repeat(7, minmax(110px, 1fr)); gap: 0;
        background: var(--surface); border: 1px solid var(--hairline); border-radius: 12px; overflow: hidden;
      }
      .ldg-figure {
        padding: 14px 12px; display: flex; flex-direction: column; gap: 5px;
        border-right: 1px dashed var(--hairline-strong);
      }
      .ldg-figure:last-child { border-right: none; }
      .ldg-figure-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.03em; color: var(--ink-soft); font-weight: 700; }
      .ldg-figure-value { font-size: 15px; font-weight: 600; }
      .ldg-figure--teal .ldg-figure-value { color: var(--teal-deep); }
      .ldg-figure--amber .ldg-figure-value { color: var(--amber); }
      .ldg-figure--blue .ldg-figure-value { color: var(--blue); }
      .ldg-figure--rust .ldg-figure-value { color: var(--rust); }
      .ldg-figure.is-strong { background: #0E6B57; }
      .ldg-figure.is-strong .ldg-figure-label { color: #CFE8DE; }
      .ldg-figure.is-strong .ldg-figure-value { color: #FFFFFF; font-size: 17px; }

      .ldg-receiver-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
      .ldg-receiver-card { border: 1px solid var(--hairline); border-radius: 10px; padding: 14px; background: var(--paper); }
      .ldg-receiver-card.is-unassigned { border-style: dashed; border-color: var(--amber); background: #FBF0DC; }
      .ldg-receiver-card.is-online { background: #EEF2F8; border-color: #C8D4E6; }
      .ldg-receiver-name { font-family: 'Fraunces', serif; font-weight: 600; font-size: 14px; margin-bottom: 8px; display: flex; align-items: center; gap: 6px; }
      .ldg-receiver-card dl { margin: 0; display: flex; flex-direction: column; gap: 5px; }
      .ldg-receiver-card dl > div { display: flex; align-items: center; justify-content: space-between; font-size: 12px; }
      .ldg-receiver-card dt { display: flex; align-items: center; gap: 5px; color: var(--ink-soft); }
      .ldg-receiver-card dd { margin: 0; font-size: 12.5px; }
      .ldg-neg { color: var(--rust); }
      .ldg-receiver-net { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--hairline-strong); }
      .ldg-receiver-net span { font-size: 11.5px; color: var(--ink-soft); font-weight: 600; }
      .ldg-receiver-net strong { font-size: 15px; color: var(--teal-deep); }
      .ldg-receiver-card.is-online .ldg-receiver-net strong { color: var(--blue); }
      .ldg-visit-list { margin-top: 8px; display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--ink-soft); }
      .ldg-visit-list em { font-style: normal; opacity: 0.7; }

      .ldg-history-list { display: flex; flex-direction: column; gap: 8px; }
      .ldg-history-row { display: flex; align-items: center; gap: 14px; padding: 10px 12px; border: 1px solid var(--hairline); border-radius: 9px; flex-wrap: wrap; }
      .ldg-history-date { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13px; min-width: 110px; }
      .ldg-history-mid { display: flex; gap: 16px; font-size: 12px; color: var(--ink-soft); flex: 1; flex-wrap: wrap; }
      .ldg-history-actions { display: flex; gap: 6px; margin-left: auto; }

      .ldg-toast {
        position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
        display: flex; align-items: center; gap: 8px; background: var(--ink); color: #F5F1E6;
        padding: 10px 16px; border-radius: 10px; font-size: 13px; font-weight: 600; box-shadow: 0 8px 20px rgba(0,0,0,0.25);
        animation: ldg-toast-in 0.2s ease-out;
        z-index: 50;
      }
      .ldg-toast--warn { background: #7A521B; }
      @keyframes ldg-toast-in { from { opacity: 0; transform: translate(-50%, 8px); } to { opacity: 1; transform: translate(-50%, 0); } }

      .ldg-actions-group { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
      .ldg-autosaved {
        display: inline-flex; align-items: center; gap: 4px;
        font-size: 12px; color: var(--teal-deep, #0A5647); opacity: .85;
        font-family: "IBM Plex Mono", monospace; white-space: nowrap;
      }
      .is-dark .ldg-autosaved { color: #6FD9BE; }

      /* ---- net accounting day-book ---- */
      .ldg-add-patient-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 0 4px; }
      .ldg-manual-name-cell { display: flex; align-items: center; gap: 4px; }
      .ldg-manual-name-cell input { min-width: 140px; }
      .ldg-table tr.is-manual td { background: #F3F7F1; }
      .ldg-table tr.is-manual input.num-input { width: 80px; }

      .ldg-netacc { border-collapse: collapse; width: 100%; max-width: 460px; font-size: 13px; }
      .ldg-netacc td { border: 1px solid var(--hairline-strong); padding: 7px 12px; }
      .ldg-netacc td.num { text-align: right; white-space: nowrap; font-weight: 600; }
      .ldg-netacc tr.hl td { background: #FCF3C4; font-weight: 700; }
      .ldg-netacc tr.hl-strong td { background: #F6E27A; font-weight: 700; font-size: 14px; border-top: 2px solid var(--ink); }

      /* ---- keyboard-first ---- */
      .ldg-root select:focus, .ldg-root input:focus, .ldg-root button:focus-visible {
        outline: none;
        border-color: var(--teal) !important;
        box-shadow: 0 0 0 3px rgba(14, 107, 87, 0.28);
      }
      .ldg-root button:focus-visible { border-radius: 8px; }
      .ldg-keys {
        display: flex; flex-wrap: wrap; gap: 6px 14px; justify-content: center;
        padding: 12px 22px 0; font-size: 11px; color: var(--ink-soft);
      }
      .ldg-keys kbd {
        font-family: 'IBM Plex Mono', monospace; font-size: 10px; background: var(--surface);
        border: 1px solid var(--hairline-strong); border-bottom-width: 2px; border-radius: 4px;
        padding: 1px 5px; color: var(--ink);
      }

      .ldg-backup-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
      .ldg-backup-row .ldg-primarybtn { margin-top: 0; }
      .ldg-backup-note { font-size: 12px; color: var(--ink-soft); margin: 10px 0 0; max-width: 560px; }

      /* ---- print report ---- */
      .ldg-report { display: none; }
      @media print {
        .ldg-screens { display: none !important; }
        .ldg-root { background: #fff; padding: 0; border-radius: 0; }
        .ldg-report {
          display: block; background: #fff; color: #000;
          font-family: Georgia, 'Times New Roman', serif; font-size: 11pt; padding: 8mm 4mm;
        }
        .ldg-report h1 { font-size: 17pt; margin: 0; }
        .ldg-report-head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 10px; }
        .ldg-report-head p { margin: 2px 0 0; font-size: 9.5pt; color: #333; }
        .ldg-report-date { text-align: right; }
        .ldg-report-date span { display: block; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.05em; color: #444; }
        .ldg-report-date strong { font-size: 13pt; }
        .ldg-report h2 { font-size: 11.5pt; margin: 14px 0 5px; border-bottom: 1px solid #999; padding-bottom: 2px; }
        .ldg-report-summary { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
        .ldg-report-summary td { border: 1px solid #666; padding: 5px 6px; font-size: 8.5pt; text-align: center; color: #333; }
        .ldg-report-summary td strong { font-size: 10.5pt; color: #000; }
        .ldg-report-summary td.hl { background: #e8e8e8; }
        .ldg-report-netacc { border-collapse: collapse; width: 65%; font-size: 10pt; }
        .ldg-report-netacc td { border: 1px solid #666; padding: 4px 8px; }
        .ldg-report-netacc td.num { text-align: right; white-space: nowrap; }
        .ldg-report-netacc tr.hl td { background: #eee; font-weight: bold; }
        .ldg-report-netacc tr.hl-strong td { background: #ddd; font-weight: bold; border-top: 2px solid #000; }
        .ldg-report-table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
        .ldg-report-table th, .ldg-report-table td { border: 1px solid #888; padding: 4px 6px; text-align: left; vertical-align: top; }
        .ldg-report-table th { background: #efefef; font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.04em; }
        .ldg-report-table th.num, .ldg-report-table td.num { text-align: right; white-space: nowrap; }
        .ldg-report-table td.sig { min-width: 26mm; }
        .ldg-report-foot { display: flex; justify-content: space-between; margin-top: 16px; }
        .ldg-report-foot > div { display: flex; flex-direction: column; gap: 3px; }
        .ldg-report-foot span { font-size: 8.5pt; text-transform: uppercase; letter-spacing: 0.05em; color: #444; }
        .ldg-report-foot strong { font-size: 13pt; }
        .ldg-report-foot .sig-line { display: inline-block; min-width: 55mm; border-bottom: 1px solid #000; height: 16px; }
        tr { page-break-inside: avoid; }
      }

      @media (max-width: 720px) {
        .ldg-ledgerstrip { grid-template-columns: repeat(2, 1fr); }
        .ldg-figure { border-right: none; border-bottom: 1px dashed var(--hairline-strong); }
        .ldg-topbar { padding: 14px; }
        .ldg-main { padding: 14px; }

        /* ---- phone: turn the wide tables into one card per row ---- */
        .ldg-table-wrap { overflow-x: visible; }
        .ldg-table, .ldg-table tbody { display: block; width: 100%; }
        .ldg-table thead { display: none; }
        .ldg-table tr {
          display: block;
          border: 1px solid var(--hairline-strong);
          border-radius: 12px;
          padding: 8px 12px 10px;
          margin-bottom: 10px;
          background: #fff;
        }
        .is-dark .ldg-table tr { background: #1E241F; }
        .ldg-table td {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 7px 0;
          border-bottom: 1px dashed var(--hairline);
          text-align: right;
          font-size: 14px;
        }
        .ldg-table tr td:last-child { border-bottom: none; }
        .ldg-table td::before {
          content: attr(data-label);
          font-weight: 600;
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          color: #8a8f8b;
          text-align: left;
          flex: 0 0 auto;
        }
        /* first cell = patient name: full-width card title, no label */
        .ldg-table td:first-child {
          display: block;
          text-align: left;
          padding-top: 2px;
          border-bottom: 1px solid var(--hairline-strong);
          margin-bottom: 4px;
        }
        .ldg-table td:first-child::before { display: none; }
        .ldg-patient-name { font-size: 15px; font-weight: 600; }
        /* the receiver dropdown gets its own full-width row */
        .ldg-table td[data-label="Received by"] {
          flex-direction: column;
          align-items: stretch;
          text-align: left;
        }
        .ldg-table td[data-label="Received by"]::before { margin-bottom: 5px; }
        .ldg-receive-cell { width: 100%; align-items: stretch; }
        .ldg-table select { width: 100%; }
        .ldg-manual-name-cell { width: 100%; }
        .ldg-table tr.is-manual input.num-input { width: 100%; text-align: right; }
        .ldg-table input { font-size: 15px; padding: 8px 10px; }
        .ldg-table select { font-size: 15px; padding: 8px 10px; }

        /* nav tabs: split the width evenly so all four fit the screen */
        .ldg-nav { gap: 2px; padding: 3px; }
        .ldg-navbtn { flex: 1 1 0; min-width: 0; justify-content: center; padding: 8px 4px; font-size: 12px; gap: 4px; }
      }
    `}</style>
  );
}
