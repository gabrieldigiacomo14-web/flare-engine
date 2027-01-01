export var CSS = `
.fl-root{position:absolute;inset:0;overflow:hidden;background:#000;color:#e9dcc0;
  font:16px/1.45 "Palatino Linotype",Palatino,"Book Antiqua","URW Palladio L",Georgia,serif}
.fl-root *{box-sizing:border-box}
.fl-stage{position:absolute;top:env(safe-area-inset-top,0px);right:env(safe-area-inset-right,0px);
  bottom:env(safe-area-inset-bottom,0px);left:env(safe-area-inset-left,0px)}
.fl-canvas{display:block;width:100%!important;height:100%!important;touch-action:none;outline:none}
.fl-root button,.fl-file{font:inherit;color:inherit;cursor:pointer} .fl-root button:focus-visible,.fl-file:focus-within{outline:2px solid #f0b95a;outline-offset:2px}
.fl-corner{position:absolute;left:71%;top:env(safe-area-inset-top,0px);width:44px;height:44px;margin-left:-22px;padding:10px;
  border:0;background:none;opacity:.35;transition:opacity .25s;animation:fl-settle 6s}
.fl-corner svg{display:block;width:24px;height:24px;filter:drop-shadow(0 1px 2px #000)} .fl-corner:hover,.fl-corner:focus-visible,.fl-corner:active{opacity:1}
@keyframes fl-settle{0%,75%{opacity:1}100%{opacity:.35}}
.fl-busy{position:absolute;left:50%;bottom:18%;transform:translateX(-50%);padding:4px 14px;background:rgba(12,9,7,.8);
  border:1px solid #4a3823;opacity:0;animation:fl-show .2s .5s forwards;pointer-events:none}
@keyframes fl-show{to{opacity:1}}
.fl-turn{display:none;position:absolute;left:24px;right:24px;top:calc(50% + 50vw + 12px);margin:0;text-align:center;color:#b5a383;pointer-events:none}
@media (max-aspect-ratio:3/4){.fl-turn{display:block}}
.fl-text{position:absolute;top:env(safe-area-inset-top,0px);left:0;right:0;display:flex;gap:8px;padding:8px;background:#17110c;border-bottom:1px solid #4a3823;
  opacity:.98 /* fully opaque, Chrome cuts the same height off the bottom of the game */}
.fl-text input{flex:1;min-width:0;height:44px;padding:0 12px;font:inherit;color:#e9dcc0;background:#0c0907;border:1px solid #6b5230;
  border-radius:0;-webkit-user-select:text;user-select:text}
.fl-text button{height:44px;padding:0 18px;background:#3a2815;border:1px solid #a47a38}
.fl-title{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9vh;padding:24px;
  text-align:center;background:radial-gradient(90% 60% at 50% 108%,#5a2410 0,#2a140b 38%,#0c0907 75%)}
.fl-title h1{margin:0;font-size:clamp(56px,15vmin,120px);line-height:1;font-weight:400;letter-spacing:.14em;text-indent:.14em;
  text-transform:uppercase;color:#e7b45c;text-shadow:0 0 42px rgba(226,99,43,.55),0 2px 0 #3a1a08}
.fl-title h1 small{display:block;margin-top:.7em;font-size:clamp(15px,3.2vmin,24px);letter-spacing:.2em;text-indent:.2em;color:#cdbb97;text-shadow:none}
.fl-title h2{margin:0;font-size:20px;font-weight:400;color:#e7b45c}
.fl-load{width:min(440px,100%);min-height:64px}
.fl-load p{display:flex;justify-content:space-between;gap:16px;margin:10px 0 0;color:#cdbb97;font-variant-numeric:tabular-nums}
.fl-load .fl-why{justify-content:center;margin-bottom:20px;overflow-wrap:anywhere}
.fl-bar{position:relative;height:12px;padding:2px;overflow:hidden;background:#0c0907;border:1px solid #6b5230}
.fl-bar i{display:block;height:100%;transform-origin:left;background:linear-gradient(#f0b95a,#c4501d);transition:transform .4s ease-out}
.fl-unknown::after{content:"";position:absolute;inset:2px;background:linear-gradient(90deg,transparent,#c4501d,transparent);animation:fl-seek 1.6s infinite linear}
@keyframes fl-seek{from{transform:translateX(-100%)}to{transform:translateX(100%)}}
.fl-go{min-height:48px;margin:0 6px 8px;padding:8px 30px;background:#3a2815;border:1px solid #a47a38;letter-spacing:.04em}
.fl-root .fl-go:hover{background:#54391c}
.fl-shade{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(0,0,0,.6)}
.fl-menu{display:flex;flex-direction:column;width:min(320px,100%);max-height:100%;overflow-y:auto;padding:8px;
  background:#17110c;border:1px solid #6b5230;box-shadow:0 12px 50px #000}
.fl-wide{width:min(660px,100%)}
.fl-menu>button,.fl-file{display:block;flex:none;width:100%;min-height:44px;padding:9px 14px;line-height:26px;text-align:left;background:none;border:0}
.fl-menu>button:hover,.fl-file:hover{background:#3a2815}
.fl-file input{position:absolute;width:1px;height:1px;opacity:0}
.fl-menu>p{margin:6px 14px 8px;padding-top:10px;border-top:1px solid #3a2c1b;font-size:14px;color:#b5a383}
.fl-menu>.fl-back{width:auto;align-self:flex-start;color:#e7b45c}
.fl-scroll{overflow:auto;min-height:0;padding:0 14px 14px;-webkit-user-select:text;user-select:text} .fl-scroll p{margin:0 0 12px}
.fl-scroll th{padding:6px 16px 6px 0;text-align:left;vertical-align:top;font-weight:400;color:#e7b45c} .fl-scroll td{padding:6px 0}
.fl-scroll pre{margin:12px 0 0;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;color:#cdbb97;white-space:pre-wrap;overflow-wrap:anywhere}
.fl-link{display:block;min-height:44px;padding:4px 0;text-align:left;background:none;border:0;overflow-wrap:anywhere;text-decoration:underline}
.fl-root .fl-link{color:#e7b45c}
@media (prefers-reduced-motion:reduce){.fl-root *{animation-duration:.01s!important;transition:none!important}.fl-unknown::after{animation:none;opacity:.5}}
`;