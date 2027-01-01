/* What is drawn around the game: the loading screen and the menu behind the corner button. */
var mb = (bytes) => (bytes / 1048576).toFixed(1);

/* phase: "loading", "gate" (waiting for a click, so that sound may play), "error" or "ended" */
export function TitleScreen({ phase, bar, error, touch, onStart, onRetry }) {
  var known = bar.total > 1, part = known ? Math.min(1, bar.loaded / bar.total) : 0;
  return (
    <div className="fl-title" onClick={phase === "gate" ? onStart : undefined}>
      <h1>Unskied<small>No one returns from the surface</small></h1>
      {phase === "loading" && (
        <div className="fl-load">
          <div className={"fl-bar" + (known ? "" : " fl-unknown")} role="progressbar" aria-label={bar.label} aria-valuenow={known ? Math.round(part * 100) : undefined}>
            <i style={{ transform: "scaleX(" + part + ")" }} />
          </div>
          <p><span>{bar.label}</span>{bar.total > 100000 && <span>{mb(bar.loaded)} of {mb(bar.total)} MB</span>}</p>
        </div>
      )}
      {phase === "gate" && <button className="fl-go">{touch ? "Tap to start" : "Click to start"}</button>}
      {phase === "error" && <div className="fl-load" role="alert"><h2>Something went wrong</h2><p className="fl-why">{error}</p></div>}
      {phase === "error" && <button className="fl-go" onClick={onRetry}>Try again</button>}
      {phase === "ended" && <button className="fl-go" onClick={onRetry}>Play again</button>}
    </div>
  );
}

var KEYS = [
  ["Move", "W A S D or the arrow keys; or hold the left mouse button, if you chose that"], ["Main attack, talk, pick up", "Left mouse button"],
  ["Second attack", "Right mouse button"], ["Attack without moving", "Shift + left mouse button"],
  ["Action bar", "Q E R F and 1 to 6"], ["Edit the action bar", "B"], ["Use, confirm", "Space or Enter"],
  ["Character, inventory", "C, I"], ["Powers, quest log", "P, L"], ["Next or previous weapon set", "Tab or K, J"],
  ["Names of items on the ground", "Hold Alt; / changes when they show"], ["Map size", "M"], ["Close a window, pause", "Esc"],
];
var SOURCES = ["https://github.com/flareteam/flare-game", "https://github.com/flareteam/flare-engine"];

export function Menu({ page, go, close, actions, muted, note, licences, touch }) {
  var box = React.useRef(null);
  React.useEffect(() => { box.current.querySelector("button").focus(); }, [page]);
  return (
    <div className="fl-shade" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={box} className={"fl-menu" + (page === "menu" ? "" : " fl-wide")} role="dialog" aria-modal="true" aria-label="Game menu">
        {page === "menu" ? <>
          <button onClick={close}>Back to the game</button>
          <button onClick={actions.fullscreen}>Full screen on or off</button>
          <button onClick={actions.mute}>{muted ? "Turn sound on" : "Turn sound off"}</button>
          <button onClick={() => go("keys")}>Controls</button>
          <button onClick={actions.settings}>Yumina settings</button>
          <button onClick={actions.backup}>Save a backup file</button>
          <label className="fl-file">Load a backup file<input type="file" accept=".json,application/json" onChange={actions.restore} /></label>
          <button onClick={() => go("credits")}>Credits and licences</button>
          <button onClick={actions.leave}>Back to Yumina</button>
          {note && <p>{note}</p>}
        </> : <button className="fl-back" onClick={() => go("menu")}>Back</button>}
        {page === "keys" && (
          <div className="fl-scroll">
            {touch && <p>Touch the ground to go there, or keep your finger down and the hero follows it. Touch people, things and doors to use them. The round buttons attack the nearest enemy and drink potions. Keep one down to repeat.</p>}
            <table><tbody>{KEYS.map((row) => <tr key={row[0]}><th>{row[0]}</th><td>{row[1]}</td></tr>)}</tbody></table>
            <p>These are the defaults. Change them in the game under Configuration, Keybindings.</p>
          </div>
        )}
        {page === "credits" && (
          <div className="fl-scroll">
            <p>Unskied is another name for Flare: Empyrean Campaign by the Flare team, who made the game and did not make or
              approve this version. The engine is free software under the GNU GPL, version 3 or later; the art, sound and story are
              under CC-BY-SA 3.0. Changed here: the name, the logo, the touch controls and the menus on phones, and what the engine needs to run in a browser.</p>
            {SOURCES.map((url) => <button key={url} className="fl-link" onClick={() => actions.copy(url)}>{url}</button>)}
            <button className="fl-link" onClick={actions.patch}>Save the changes made to the engine (text file)</button>
            <pre>{licences}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
