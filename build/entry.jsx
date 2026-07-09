import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";

const LS_PREFIX = "daily-ledger::";
window.storage = {
  async get(key) {
    const v = localStorage.getItem(LS_PREFIX + key);
    if (v === null) throw new Error("Key not found: " + key);
    return { key, value: v, shared: false };
  },
  async set(key, value) {
    localStorage.setItem(LS_PREFIX + key, value);
    return { key, value, shared: false };
  },
  async delete(key) {
    localStorage.removeItem(LS_PREFIX + key);
    return { key, deleted: true, shared: false };
  },
  async list(prefix = "") {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LS_PREFIX + prefix)) keys.push(k.slice(LS_PREFIX.length));
    }
    return { keys, prefix, shared: false };
  },
};

createRoot(document.getElementById("root")).render(React.createElement(App));
