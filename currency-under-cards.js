/* currency-under-cards.js
   Puts each country's currency field under its own card, and one wide dollar
   field under the whole row. It only moves the fields the page already built,
   so the page's own linked converter (window.__mtqFx) keeps doing the maths:
   edit any field and all the others follow. */
(function () {
  "use strict";
  if (window.__ccUnderCards) return;
  window.__ccUnderCards = true;

  var IDS = ["eg", "sa", "ae", "kw", "qa", "bh", "om"];

  var CSS = [
    ".ccWrap{display:flex;flex-direction:column;gap:6px;min-width:0}",
    ".ccWrap>.card{width:100%}",
    ".ccWrap .ccField{width:100%;padding:6px 7px;border-radius:11px;background:var(--card2);border:1px solid var(--line);gap:3px}",
    ".ccWrap .ccField input{font-family:inherit;font-size:14px;font-weight:800;text-align:center;font-variant-numeric:tabular-nums}",
    ".usdBar .usdField input{font-family:inherit;font-variant-numeric:tabular-nums}",
    ".ccWrap .ccField .fxSym,.usdBar .fxSym{font-family:inherit;white-space:nowrap}",
    ".ccWrap .ccField .fxSym{font-size:9px}",
    ".ccRate{margin:0;text-align:center;font-size:8.5px;line-height:1.35;color:var(--dim2);direction:ltr}",
    ".ccRate bdi{font-variant-numeric:tabular-nums}",
    ".usdBar{margin-top:10px;background:linear-gradient(170deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:var(--radius);padding:11px 13px;box-shadow:var(--shadow)}",
    ".usdTop{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}",
    ".usdTitle{font-size:12.5px;font-weight:800;color:var(--txt)}",
    ".usdBar .usdField{width:100%;margin-top:7px;padding:8px 10px}",
    ".usdBar .usdField input{font-size:16px;text-align:center}",
    ".usdBar .fxMeta{margin-top:7px}"
  ].join("\n");

  function build() {
    var grid = document.getElementById("grid");
    var fxRows = document.getElementById("fxRows");
    var fxSec = document.getElementById("fx");
    var meta = document.getElementById("fxMeta");
    var refresh = document.getElementById("fxRefresh");
    if (!grid || !fxRows || !fxSec || !window.__mtqFx) return false;
    if (grid.querySelector(".ccWrap")) return true;

    var st = document.createElement("style");
    st.id = "ccStyle";
    st.textContent = CSS;
    document.head.appendChild(st);

    IDS.forEach(function (id) {
      var card = grid.querySelector('.card[data-id="' + id + '"]');
      var row = fxRows.querySelector('.fxRow[data-id="' + id + '"]');
      if (!card || !card.parentNode) return;
      var wrap = document.createElement("div");
      wrap.className = "ccWrap";
      wrap.setAttribute("data-id", id);
      card.parentNode.insertBefore(wrap, card);
      wrap.appendChild(card);
      if (!row) return;
      var field = row.querySelector("label.fxIn");
      if (field) {
        field.classList.add("ccField");
        wrap.appendChild(field);
      }
      var rate = row.querySelector(".fxRate");
      if (rate) {
        rate.classList.add("ccRate");
        wrap.appendChild(rate);
      }
    });

    var usdRow = fxRows.querySelector('.fxRow[data-id="usd"]');
    var bar = document.createElement("section");
    bar.className = "usdBar";
    bar.id = "usdBar";
    bar.innerHTML = '<div class="usdTop"><span class="usdTitle">دولار أمريكي <span class="fxCode">USD</span></span></div>';
    var top = bar.querySelector(".usdTop");
    if (refresh && refresh.parentNode) {
      refresh.parentNode.removeChild(refresh);
      top.appendChild(refresh);
    }
    if (usdRow) {
      var uf = usdRow.querySelector("label.fxIn");
      if (uf) {
        uf.classList.add("usdField");
        bar.appendChild(uf);
      }
    }
    if (meta && meta.parentNode) {
      meta.parentNode.removeChild(meta);
      bar.appendChild(meta);
    }
    if (grid.parentNode) grid.parentNode.insertBefore(bar, grid.nextSibling);

    if (fxSec.parentNode) fxSec.parentNode.removeChild(fxSec);

    // Show full currency names beside each amount, retaining short symbols on the rate line.
    var names = {eg:"جنيه مصري",sa:"ريال سعودي",ae:"درهم إماراتي",kw:"دينار كويتي",qa:"ريال قطري",bh:"دينار بحريني",om:"ريال عماني",usd:"دولار أمريكي"};
    Object.keys(names).forEach(function (id) {
      var wrap = document.querySelector('.ccWrap[data-id="' + id + '"]');
      var unit = wrap && wrap.querySelector(".fxSym");
      if (id === "usd") unit = document.querySelector(".usdField .fxSym");
      if (unit) unit.textContent = names[id];
    });

    // Keep a cleared source blank everywhere; normalize redundant leading zeros
    // before the page's own input handler recalculates the linked amounts.
    if (!document.__ccBlankAndCleanInput) {
      document.__ccBlankAndCleanInput = true;
      document.addEventListener("input", function (event) {
        var input = event.target;
        if (!input || !input.classList || !input.classList.contains("fxAmount")) return;
        if (input.value.trim() === "") {
          document.querySelectorAll(".fxAmount").forEach(function (field) { field.value = ""; });
          return;
        }
        var before = input.value;
        var cleaned = before
          .replace(/^[0٠]+(?=[0-9٠-٩۰-۹])/u, "")
          .replace(/^[0٠]+(?=[.\u066B])/u, "");
        if (cleaned !== before) {
          var pos = input.selectionStart;
          input.value = cleaned;
          if (typeof pos === "number" && input.setSelectionRange) {
            var nextPos = Math.max(0, pos - (before.length - cleaned.length));
            input.setSelectionRange(nextPos, nextPos);
          }
        }
      }, true);
    }
    return true;
  }

  if (!build()) {
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (build() || tries > 60) clearInterval(iv);
    }, 100);
  }
})();
