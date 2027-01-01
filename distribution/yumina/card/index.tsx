/* Unskied, which is Flare: Empyrean Campaign under a new name: the real engine (WebAssembly) and the real game data, inside a Yumina card.
   This file loads the packs, starts the engine on a canvas and connects it to Yumina. The engine's side of the
   connection is runtime.js, in the "engine" pack. */
import { CSS } from "./style";
import { Menu, TitleScreen } from "./screens";
import { openEngine, packLoader, saveKeeper, wait } from "./packs";

/* While the game has the keyboard, the browser must not act on these (focus, scrolling, full screen, reload, and
   bookmarks or find for Ctrl with a game key). Other shortcuts, F11 and F12 stay with the browser. */
var GAME_KEYS = /^(Tab|Escape|Arrow\w+|Page\w+|Home|End|Backspace|Alt|ContextMenu|F[5-8])$/;
var GAME_KEYS_WITH_CTRL = /^(Key[ABDEFGJKLMOPQSU]|Digit\d)$/;
var withCtrl = (e) => e.ctrlKey && !e.altKey;
var browserShortcut = (e) => /^F1[12]$/.test(e.key) || e.metaKey || (withCtrl(e) && /^Key/.test(e.code) && !GAME_KEYS_WITH_CTRL.test(e.code));

async function soundAllowed() {
  var probe = new (window.AudioContext || window.webkitAudioContext)();
  await Promise.race([probe.resume(), wait(400)]);
  var running = probe.state === "running";
  probe.close();
  return running;
}

export default function FlareCard() {
  var api = useYumina(), apiRef = React.useRef(api), now = () => apiRef.current;
  apiRef.current = api;
  var [attempt, setAttempt] = React.useState(0);      // a new number means a new canvas and a new engine
  var [phase, setPhase] = React.useState("loading");  // loading, gate, play, error, ended
  var [bar, setBar] = React.useState({ label: "", loaded: 0, total: 0 });
  var [page, setPage] = React.useState("");           // open menu page: "", menu, keys, credits
  var [busy, setBusy] = React.useState(false), [muted, setMuted] = React.useState(false);
  var [error, setError] = React.useState(""), [note, setNote] = React.useState("");
  var [windowed, setWindowed] = React.useState(false); // on phones: a window of the game fills the screen
  var [typing, setTyping] = React.useState(null);     // text field for touch keyboards: { value, max }
  var root = React.useRef(null), stage = React.useRef(null), canvas = React.useRef(null), kit = React.useRef(null);
  if (!kit.current) kit.current = {
    load: packLoader(now), saves: saveKeeper(now, setNote), run: {}, held: {}, opened: false, warnedAt: 0,
    touch: matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches,
  };
  var my = kit.current; // what must survive a re-render; my.run is the running engine
  Object.assign(my, { phase: phase, page: page, muted: muted });
  var progress = (label, loaded, total) => setBar({ label: label, loaded: loaded || 0, total: total || 0 });

  /* ---- starting and stopping the engine ---- */
  async function boot(run) {
    setPhase("loading"); setBusy(false); setTyping(null); setWindowed(false); progress("Downloading the engine");
    var base = my.load("base");
    base.catch(() => {}); // reported by "await base"
    var engine = my.engine = openEngine(await my.load("engine"));
    var total = engine.size + (engine.files.manifest.packs.find((pack) => pack.name === "base") || { size: 0 }).size;
    progress("Downloading the game", engine.size, total);
    await base;
    progress("Downloading the game", total, total);
    if (!my.opened && !(await soundAllowed()) && run.alive) {
      await new Promise((go) => { my.start = go; setPhase("gate"); });
      setPhase("loading");
    }
    if (!run.alive) return;
    my.opened = true;
    progress("Starting the engine");
    var live = (fn) => (...args) => { if (run.alive) return fn(...args); };
    run.control = await new Function("host", engine.text("runtime.js"))({
      canvas: canvas.current, engineFiles: engine.files, touch: my.touch, language: now().language || "en",
      loadPack: my.load,
      loadSaves: my.saves.load,
      storeSaves: async (text, small) => { if (!run.sealed) await my.saves.store(text, small); }, // small: without map shading
      onProgress: live((p) => progress(p.label || "Loading", p.loaded, p.total)),
      onReady: live(() => { setPhase("play"); canvas.current.focus(); }),
      onBusy: live(setBusy),
      onError: live(fail),
      onWindow: live(setWindowed),
      onTextInput: live((on, value, max) => setTyping(on ? { value: value || "", max: max } : null)),
      onExit: live((again) => { if (again) return reboot(); setPhase("ended"); leave(); }),
      onFullscreen: live(async (on) => { if (await now().isFullscreen() !== on) now().toggleImmersive(); }),
    });
    if (!run.alive) return stop(run);
    if (my.muted) run.control.setMuted(true);
    fit();
  }
  function stop(run) {
    run.alive = false;
    try { if (run.control) run.control.dispose(); } catch (e) { console.warn("Flare did not stop cleanly:", e); }
    run.control = null;
  }
  async function reboot() {
    setPage(""); setPhase("loading"); progress("Starting again");
    await flush(my.run);
    stop(my.run);
    setAttempt((n) => n + 1);
  }
  function fail(reason) {
    var message = String((reason && reason.message) || reason), missing = my.phase === "play" && /^Could not load/.test(message);
    console.error("Flare:", reason);
    if (!missing) { setError(message); setPhase("error"); }
    else if (Date.now() - my.warnedAt > 15000) { my.warnedAt = Date.now(); now().showToast("A file did not load. The game goes on.", "error"); }
  }

  /* ---- size, pause, saving ---- */
  function fit() {
    var box = stage.current;
    if (my.run.control && box && box.clientWidth) my.run.control.resize(box.clientWidth, box.clientHeight);
    rest();
  }
  function rest() { // the engine pauses while the page is hidden or the menu is open
    var run = my.run, idle = document.hidden || !!my.page || !stage.current || !stage.current.clientWidth;
    if (!run.control || !!run.idle === idle) return;
    run.idle = idle;
    if (idle) return run.control.pause();
    run.control.resume();
    if (my.muted) run.control.setMuted(true); // resuming also turns the sound back on
  }
  async function flush(run) {
    my.saves.flush();
    try { if (run.control) await Promise.race([run.control.flushSaves(), wait(4000)]); } catch (e) { console.warn("Flare could not save:", e); }
    my.saves.flush();
  }
  async function leave() {
    setNote("Saving…");
    await flush(my.run);
    await wait(1200); // Yumina writes the account copy about a second after it changes
    now().backToYumina();
  }
  function close() { setPage(""); canvas.current.focus(); }

  React.useEffect(() => {
    var run = my.run = { alive: true };
    boot(run).catch((e) => { if (run.alive) fail(e); });
    return () => { run.alive = false; flush(run).then(() => stop(run)); };
  }, [attempt]);
  React.useEffect(rest, [page]);
  React.useEffect(() => {
    var forGame = (e) => my.phase === "play" && !my.page && (e.target === canvas.current || e.target === document.body);
    function before(e) { // ahead of everything else
      if (forGame(e)) {
        if (e.type === "keyup") delete my.held[e.code]; else my.held[e.code] = true;
        if (e.type === "keypress" ? /^[ '/]$/.test(e.key) : GAME_KEYS.test(e.key) || (withCtrl(e) && GAME_KEYS_WITH_CTRL.test(e.code))) e.preventDefault();
      } else if (my.page && e.type === "keydown" && e.key === "Escape" && (e.target === document.body || root.current.contains(e.target))) {
        e.preventDefault(); e.stopImmediatePropagation(); close();
      }
    }
    function after(e) { // just ahead of the engine's own listener: it only hears its keys, and every key being let go
      if (forGame(e) && !browserShortcut(e)) return;
      if (e.type === "keyup" && my.held[e.code]) delete my.held[e.code]; else e.stopImmediatePropagation();
    }
    var ears = new AbortController(), signal = ears.signal, watch = new ResizeObserver(fit);
    for (var type of ["keydown", "keypress", "keyup"]) {
      window.addEventListener(type, before, { signal: signal, capture: true });
      window.addEventListener(type, after, { signal: signal });
    }
    document.addEventListener("visibilitychange", () => { if (document.hidden) flush(my.run); rest(); }, { signal: signal });
    window.addEventListener("pagehide", () => flush(my.run), { signal: signal });
    watch.observe(stage.current);
    return () => { ears.abort(); watch.disconnect(); };
  }, []);

  /* ---- the menu ---- */
  var saveFile = (name, text) => api.saveFile(name, text).catch((e) => // Yumina allows one file every few seconds
    api.showToast(/tap/.test(e.message) ? "Wait a few seconds, then press again." : "Not saved: " + e.message, "error"));
  var actions = {
    fullscreen: () => { api.toggleImmersive(); close(); },
    mute: () => setMuted(!muted), // heard when the menu closes and the game goes on
    settings: () => api.openPlaySettings(), leave: leave,
    copy: (url) => { api.copyToClipboard(url); api.showToast("Link copied"); },
    patch: () => saveFile("flare-yumina-engine.patch.txt", my.engine.text("engine.patch")),
    backup: async () => {
      await flush(my.run);
      if (my.saves.latest()) saveFile("unskied-saves.json", JSON.stringify(my.saves.latest()));
      else api.showToast("There is no saved game yet.");
    },
    restore: async (e) => {
      try {
        var copy = JSON.parse(await e.target.files[0].text());
        if (typeof copy.data !== "string") throw new Error();
        my.run.sealed = true; // the running game must not write over it
        await my.saves.store(copy.data);
        reboot();
      } catch (err) { api.showToast("That is not a backup file of this game.", "error"); }
    },
  };

  /* ---- the stage ---- */
  var type = (value) => { setTyping({ value: value, max: typing.max }); my.run.control.setText(value); };
  var endTyping = (e) => { e.preventDefault(); my.run.control.endText(); setTyping(null); canvas.current.focus(); };
  var noBrowser = (e) => { if (e.button === 1 || e.button > 2) e.preventDefault(); }; // scroll wheel click, back, forward
  function wake(e) { // the engine cancels mouse events, so the card takes the keyboard; some browsers start sound only now
    var control = my.run.control;
    if (e.type === "pointerdown") canvas.current.focus();
    if (control && !muted && control.audioState && control.audioState() === "suspended") control.startAudio();
  }
  return (
    <div ref={root} className="fl-root" onContextMenu={(e) => { if (!page) e.preventDefault(); }} onMouseDown={noBrowser} onMouseUp={noBrowser}>
      <style>{CSS}</style>
      <div ref={stage} className="fl-stage" onPointerDown={wake} onPointerUp={wake}><canvas key={attempt} ref={canvas} className="fl-canvas" tabIndex={-1} /></div>
      {phase === "play" && busy && <div className="fl-busy">Loading</div>}
      {phase === "play" && my.touch && <p className="fl-turn">Turn the screen sideways for a bigger picture.</p>}
      {phase === "play" && !page && !typing && !windowed && (
        <button className="fl-corner" aria-label="Game menu" title="Game menu" onClick={() => setPage("menu")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="#f3dfb5" strokeWidth="2.5"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
        </button>
      )}
      {typing && (
        <form className="fl-text" onSubmit={endTyping}>
          <input autoFocus value={typing.value} maxLength={typing.max > 0 ? typing.max : undefined} aria-label="Text" autoComplete="off"
            autoCorrect="off" spellCheck={false} enterKeyHint="done" onChange={(e) => type(e.target.value)} />
          <button type="submit">Done</button>
        </form>
      )}
      {phase !== "play" && <TitleScreen phase={phase} bar={bar} error={error} touch={my.touch} onRetry={reboot} onStart={() => my.start()} />}
      {page && <Menu page={page} go={setPage} close={close} actions={actions} muted={muted} note={note} touch={my.touch} licences={my.engine.text("LICENSES.txt")} />}
    </div>
  );
}
