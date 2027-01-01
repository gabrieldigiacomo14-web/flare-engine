/* The sandbox side of the harness: what Yumina's packages/app/sandbox does for a card, cut down to what this
   card uses. Runs inside the iframe, before any card code. */
import React from "react";
import { createRoot } from "react-dom/client";

const post = (msg) => parent.postMessage({ harness: msg }, "*");
const waiting = new Map();
let counter = 0;

function call(method, args, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    const id = "async-" + ++counter;
    waiting.set(id, { resolve, reject });
    post({ id, method, args });
    setTimeout(() => { if (waiting.delete(id)) reject(new Error(`API call '${method}' timed out`)); }, timeout);
  });
}
const tell = (method, args) => post({ method, args });

function buildApi(state) {
  return {
    ...state,
    globalVariables: state.variables,
    currentUser: null, user: { name: "Player", avatar: null }, entries: [], isStreaming: false, streamingContent: "",
    fetchAsset: (ref) => call("fetchAsset", [ref], 30_000).catch((e) => ({ ok: false, error: String(e.message).slice(0, 120) })),
    storage: {
      get: (key) => call("storage.get", [key]),
      set: (key, value) => call("storage.set", [key, value]),
      remove: (key) => call("storage.remove", [key]),
    },
    setVariable: (id, value) => tell("setVariable", [id, value]),
    toggleImmersive: () => tell("toggleImmersive", []),
    exitFullscreen: () => tell("leaveImmersive", []),
    isFullscreen: () => call("isFullscreen", []),
    backToYumina: () => tell("backToYumina", []),
    openPlaySettings: () => { if (state.mode === "session") tell("openPlaySettings", []); },
    copyToClipboard: (text) => tell("copyToClipboard", [text]),
    showToast: (text, type) => tell("showToast", [text, type]),
    saveFile: (name, data) => call("saveFile", [name, data], 600_000),
  };
}

// Yumina's stand-ins for what a card cannot reach
window.fetch = (input) => Promise.reject(new Error(`Network requests to '${input}' are not available in the sandbox.`));
addEventListener("keydown", (e) => { if (e.key === "Escape" && e.repeat) e.stopImmediatePropagation(); }, true);
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && e.isTrusted) setTimeout(() => { if (!e.defaultPrevented) tell("leaveImmersive", []); }, 0);
});

const Api = React.createContext(null);
const useYumina = () => React.useContext(Api);
class Catch extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() { return this.state.error ? <pre style={{ color: "#f88", padding: 20 }}>{String(this.state.error.stack)}</pre> : this.props.children; }
}

let Card = null, error = null, strict = true, state = null;
const root = createRoot(document.getElementById("sandbox-root"));
function draw() {
  if (!state || (!Card && !error)) return; // Yumina also waits for the variables before the first render
  const tree = (
    <Api.Provider value={buildApi(state)}>
      <div data-yumina-world-root="true" style={{ width: "100%", height: "100%", position: "relative" }}>
        {error ? <pre style={{ color: "#f88", padding: 20 }}>{error}</pre> : <Catch><Card /></Catch>}
      </div>
    </Api.Provider>
  );
  root.render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
}
window.harnessFrame = { unmount: () => root.unmount() };

addEventListener("message", (e) => {
  if (e.source !== parent || !e.data?.harness) return;
  const msg = e.data.harness;
  if (msg.type === "state") { state = msg.state; draw(); }
  if (msg.type === "answer") {
    const call = waiting.get(msg.id);
    if (!call) return; // answered after its timeout
    waiting.delete(msg.id);
    if (msg.error !== undefined) call.reject(new Error(msg.error)); else call.resolve(msg.result);
  }
  if (msg.type === "install") {
    strict = msg.strict;
    error = msg.error;
    if (!error) {
      // the same arguments, in the same order, as Yumina's bundler gives a card; the ones this card does not use are empty
      const names = ["React", "useYumina", "useAssetFont", "Icons", "ChatCanvas", "Chat", "MessageList", "MessageInput", "ModelPickerModal", "ModelTrigger",
        "SessionMemoryModal", "LoreSlot", "LoreButton", "LorePanel", "LoreGroup", "LoreSwitch", "RigCharacter", "RoomParty", "loadThree", "loadWorld", "exports", "module"];
      const nothing = () => null;
      const exports = {}, module = { exports: {} };
      try { Card = new Function(...names, msg.code)(...names.map((n) => ({ React, useYumina, exports, module })[n] ?? nothing)); } catch (e) { error = String(e.stack); }
      if (!error && typeof Card !== "function") { Card = exports.default ?? module.exports.default ?? null; if (!Card) error = "index.tsx must export a default component"; }
    }
    draw();
  }
});
post({ method: "ready" });
