(function () {
// Licensed to the Apache Software Foundation (ASF) under one
// or more contributor license agreements.  See the NOTICE file
// distributed with this work for additional information
// regarding copyright ownership.  The ASF licenses this file
// to you under the Apache License, Version 2.0 (the
// "License"); you may not use this file except in compliance
// with the License.  You may obtain a copy of the License at
//
//   http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing,
// software distributed under the License is distributed on an
// "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
// KIND, either express or implied.  See the License for the
// specific language governing permissions and limitations
// under the License.

const MIN_SIDE = 12;

/** Normalise a drag into a viewport-clipped rectangle, or null if it is a stray click. */
function clampRegion({ x1, y1, x2, y2 }, viewport) {
  // Clamp both corners into the viewport before measuring, so an off-screen
  // drag yields a zero-size region rather than a negative one. Relying on the
  // minimum-size check to reject negatives works, but only by coincidence.
  const left = Math.min(Math.max(0, Math.min(x1, x2)), viewport.w);
  const top = Math.min(Math.max(0, Math.min(y1, y2)), viewport.h);
  const right = Math.min(Math.max(0, Math.max(x1, x2)), viewport.w);
  const bottom = Math.min(Math.max(0, Math.max(y1, y2)), viewport.h);

  const x = left;
  const y = top;
  const w = right - left;
  const h = bottom - top;

  if (w < MIN_SIDE || h < MIN_SIDE) return null;
  return { x, y, w, h };
}

/**
 * Burned into the image rather than written beside it: a caption survives being
 * dragged into a comment, quoted or downloaded, where a separate line would not.
 */
function captionFor({ url, source, region, sha }) {
  const where = source ?? "source not resolved";
  return `${url} — ${where} — ${region.w}×${region.h} at (${region.x},${region.y}) — built from ${sha}`;
}

/**
 * The Files tab anchored at the marked line when that line is part of the diff,
 * and the Conversation tab otherwise. It never guesses a line.
 */
function targetUrl({ repo, pr, source, anchors }) {
  const conversation = `https://github.com/${repo}/pull/${pr}`;
  if (!source || !anchors) return conversation;

  const match = /^(.*):(\d+)$/.exec(source);
  if (!match) return conversation;

  const [, file, lineText] = match;
  const line = Number(lineText);
  const entry = anchors[file];
  if (!entry?.anchor) return conversation;

  const inDiff = (entry.ranges ?? []).some(([from, to]) => line >= from && line <= to);
  if (!inDiff) return conversation;

  return `https://github.com/${repo}/pull/${pr}/files#${entry.anchor}R${line}`;
}

/**
 * The marked source line on the branch it was built from, or null when the
 * source is unresolved or lives in a generated tree whose files are not in
 * this repository (for example, pages synced from another repository).
 */
function sourceUrl({ repo, branch, source, generated = [] }) {
  const match = /^(.*):(\d+)$/.exec(String(source ?? ""));
  if (!match) return null;
  const [, file, line] = match;
  if (generated.some((prefix) => file.startsWith(prefix))) return null;
  // Segment by segment: a "#" or "?" in a file name would otherwise end the path.
  const path = (p) => String(p).split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${repo}/blob/${path(branch)}/${path(file)}#L${line}`;
}

/**
 * A new issue about the marked region, prefilled with where it is. The
 * screenshot is on the clipboard (or downloaded): GitHub cannot take it in a
 * URL, so the body asks for it to be pasted.
 */
function issueUrl({ repo, branch, pageUrl, source, generated = [], sha }) {
  const page = new URL(pageUrl);
  const link = sourceUrl({ repo, branch, source, generated });
  const body = [
    `**Page:** ${pageUrl}`,
    link ? `**Source:** ${link}` : null,
    sha ? `**Built from:** \`${sha}\`` : null,
    "",
    "<!-- The screenshot of the marked region is on your clipboard: paste it here. -->",
    "",
    "",
    "**What should change?**",
    "",
  ].filter((line) => line !== null).join("\n");
  const title = `Feedback on ${page.pathname}`;
  return `https://github.com/${repo}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

window.__ASF_PREVIEW__ = {"repo":"apache/ozone-site","pr":597,"sha":"73bb43d","anchors":{"docs/03-core-concepts/01-architecture/06-recon.md":{"anchor":"diff-949acb738c9b25008f00c9fc9893ddaec1b2800e4b00b5215169f588c8319a66","ranges":[[71,71],[84,87],[100,101],[104,104]]},"docs/05-administrator-guide/03-operations/04-disk-replacement/04-recon.md":{"anchor":"diff-958887d2d5321f7501ba8d99b9296130ae392d8fbc387ae37e2221d6d73ba861","ranges":[[31,31],[49,49]]},"docs/07-system-internals/08-design/upgrade-dev-primer.md":{"anchor":"diff-8ca73fccf2c9c9b134fac1889838b22989bfd2dbe88a5abe8310b42873bd9953","ranges":[[47,47]]}}};
// Licensed to the Apache Software Foundation (ASF) under one
// or more contributor license agreements.  See the NOTICE file
// distributed with this work for additional information
// regarding copyright ownership.  The ASF licenses this file
// to you under the Apache License, Version 2.0 (the
// "License"); you may not use this file except in compliance
// with the License.  You may obtain a copy of the License at
//
//   http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing,
// software distributed under the License is distributed on an
// "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
// KIND, either express or implied.  See the License for the
// specific language governing permissions and limitations
// under the License.

(function () {
  "use strict";
  var cfg = window.__ASF_PREVIEW__;
  if (!cfg || !cfg.repo) return;
  // Two modes. A pull request's preview links comments to the PR and carries a
  // banner saying it is not the published site. "main" runs on the published
  // site itself: no banner, and a comment becomes a new issue.
  var onMain = cfg.mode === "main";
  if (!onMain && !cfg.pr) return;

  var armed = false;
  var drag = null;
  var root, box, button, menu, toast, banner, mark, panel;
  // The page's own "Suggest a change" link. The overlay hides that button and
  // offers the same link from its menu, so there is one control, not two.
  var editUrl = null;
  var LABEL = "Comment / Suggest a change";

  function el(tag, style, text) {
    var n = document.createElement(tag);
    n.style.cssText = style;
    if (text) n.textContent = text;
    return n;
  }

  function say(message, ms) {
    toast.textContent = message;
    toast.style.display = "block";
    clearTimeout(say._t);
    say._t = setTimeout(function () { toast.style.display = "none"; }, ms || 6000);
  }

  // root holds the dimming and the marking box; button and toast are siblings
  // on document.body, so hiding root alone leaves them in the captured image.
  function hideChrome() {
    root.style.display = "none";
    button.style.display = "none";
    menu.style.display = "none";
    toast.style.display = "none";
    if (banner) banner.style.display = "none";
    hideResult();
  }

  function showChrome() {
    button.style.display = "";
    if (banner) banner.style.display = "";
  }

  function sourceUnder(x, y) {
    var node = document.elementFromPoint(x, y);
    while (node && node !== document.body) {
      if (node.getAttribute && node.getAttribute("data-preview-src")) {
        return node.getAttribute("data-preview-src");
      }
      node = node.parentElement;
    }
    return null;
  }

  function hideResult() {
    mark.style.display = "none";
    panel.style.display = "none";
    panel.textContent = "";
  }

  // The pull request opens from a link the reviewer clicks, not from
  // window.open: a popup fired after an awaited clipboard write has lost the
  // click's activation and is blocked, and jumping tabs unasked also hides the
  // region the reviewer just marked. Leaving the region outlined with the
  // result beside it lets them see what was captured before they go.
  function showResult(region, url, source, message) {
    mark.style.left = region.x + "px"; mark.style.top = region.y + "px";
    mark.style.width = region.w + "px"; mark.style.height = region.h + "px";
    mark.style.display = "block";

    panel.textContent = "";
    panel.appendChild(el("div", "margin-bottom:8px", message));
    if (source) {
      panel.appendChild(el("div", "margin-bottom:8px;color:#94a3b8;font:12px ui-monospace,monospace", source));
    }

    var go = document.createElement("a");
    go.href = url;
    go.target = "_blank";
    go.rel = "noopener";
    go.style.cssText =
      "display:inline-block;margin-right:8px;padding:6px 12px;border-radius:6px;" +
      "background:#e11d48;color:#fff;text-decoration:none;font:600 13px system-ui";
    go.textContent = onMain
      ? "Open an issue \u2197"
      : "Open PR #" + cfg.pr + (source ? " at this line" : "") + " \u2197";
    go.addEventListener("click", function () { setTimeout(hideResult, 0); });
    panel.appendChild(go);

    var done = el("button",
      "padding:6px 10px;border-radius:6px;border:1px solid #334155;background:transparent;" +
      "color:#e2e8f0;font:13px system-ui;cursor:pointer", "Dismiss");
    done.addEventListener("click", hideResult);
    panel.appendChild(done);

    // Beside the region where it fits: below, else above, else inside it.
    panel.style.visibility = "hidden";
    panel.style.display = "block";
    var ph = panel.offsetHeight, pw = panel.offsetWidth;
    var top = region.y + region.h + 8;
    if (top + ph > window.innerHeight - 8) top = region.y - ph - 8;
    if (top < 8) top = Math.max(8, Math.min(region.y + 8, window.innerHeight - ph - 8));
    var left = Math.max(8, Math.min(region.x, window.innerWidth - pw - 8));
    panel.style.top = top + "px";
    panel.style.left = left + "px";
    panel.style.visibility = "";
    go.focus();
  }

  function disarm() {
    armed = false;
    drag = null;
    root.style.display = "none";
    box.style.display = "none";
    button.textContent = LABEL;
  }

  function arm() {
    hideResult();
    menu.style.display = "none";
    armed = true;
    root.style.display = "block";
    button.textContent = "Cancel (Esc)";
  }

  async function submit(region) {
    // Hide the overlay BEFORE resolving the source. root is
    // position:fixed;inset:0 and must accept pointer events to receive the
    // drag, so with it displayed elementFromPoint returns root itself, the walk
    // ends at <body>, and the source is never resolved — which silently turns
    // every capture into a Conversation-tab fallback.
    hideChrome();

    var source = sourceUnder(region.x + region.w / 2, region.y + region.h / 2);
    var url = onMain
      ? issueUrl({
          repo: cfg.repo, branch: cfg.branch || "main", pageUrl: location.href,
          source: source, generated: cfg.generated || [], sha: cfg.sha,
        })
      : targetUrl({ repo: cfg.repo, pr: cfg.pr, source: source, anchors: cfg.anchors });
    var caption = captionFor({
      url: location.href,
      source: source,
      region: region,
      sha: cfg.sha,
    });

    // Built as a promise and handed straight to ClipboardItem, so
    // clipboard.write() is reached while the click's transient activation is
    // still valid. Awaiting the capture first loses it, and Safari then refuses
    // the write on every large page.
    var blobPromise = (async function () {
      // html2canvas-pro's UMD bundle exposes a module namespace, not a
      // callable: window.html2canvas is an object whose .default is the
      // function. The older html2canvas exposed the function directly, so
      // resolve both shapes rather than depending on one.
      var capture =
        (window.html2canvas && (window.html2canvas.default || window.html2canvas.html2canvas)) ||
        window.html2canvas;
      if (typeof capture !== "function") {
        throw new Error("the screenshot library did not load");
      }

      var shot = await capture(document.body, {
        x: window.scrollX, y: window.scrollY,
        width: window.innerWidth, height: window.innerHeight,
        scale: Math.min(window.devicePixelRatio || 1, 2),
        useCORS: true, logging: false,
        // The library preloads every image on the page into an LRU cache of
        // 100 by default, and an evicted image is not reloaded: on a gallery
        // the top of the page would capture blank. One slot per element covers
        // every <img> and background image, capped for very large pages.
        maxCacheSize: Math.min(10000, Math.max(100, document.getElementsByTagName("*").length + 50)),
      });

      var scale = shot.width / window.innerWidth;
      var out = document.createElement("canvas");
      out.width = shot.width;
      out.height = shot.height + 28 * scale;
      var ctx = out.getContext("2d");

      ctx.drawImage(shot, 0, 0);
      ctx.fillStyle = "rgba(15,23,42,0.55)";
      ctx.fillRect(0, 0, out.width, region.y * scale);
      ctx.fillRect(0, (region.y + region.h) * scale, out.width, shot.height);
      ctx.fillRect(0, region.y * scale, region.x * scale, region.h * scale);
      ctx.fillRect((region.x + region.w) * scale, region.y * scale, out.width, region.h * scale);
      ctx.strokeStyle = "#e11d48";
      ctx.lineWidth = 2 * scale;
      ctx.strokeRect(region.x * scale, region.y * scale, region.w * scale, region.h * scale);

      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, shot.height, out.width, 28 * scale);
      ctx.fillStyle = "#e2e8f0";
      ctx.font = (13 * scale) + "px ui-monospace, monospace";

      var text = caption;
      while (text.length > 12 && ctx.measureText(text).width > out.width - 16 * scale) {
        text = text.slice(0, -4) + "…";
      }
      ctx.fillText(text, 8 * scale, shot.height + 19 * scale);

      // toBlob throws SecurityError on a canvas tainted by a cross-origin
      // image. Inside this promise it surfaces as a rejection and is reported,
      // rather than escaping a callback and leaving the overlay stuck.
      return await new Promise(function (resolve, reject) {
        try {
          out.toBlob(function (blob) {
            if (blob) resolve(blob);
            else reject(new Error("the canvas produced no image"));
          }, "image/png");
        } catch (err) {
          reject(err);
        }
      });
    })();

    var copied = false;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blobPromise })]);
      copied = true;
    } catch (err) {
      copied = false;
    }

    showChrome();

    if (!copied) {
      // Either the clipboard refused, or the capture itself failed. Awaiting
      // the promise tells us which, and reports the real reason either way.
      var blob = null;
      try {
        blob = await blobPromise;
      } catch (err) {
        root.style.display = "block";
        say("Could not capture the page: " + err.message);
        return;
      }

      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = onMain ? "feedback.png" : "preview-pr" + cfg.pr + ".png";
      a.click();
      disarm();
      showResult(region, url, source,
        "Clipboard refused \u2014 the screenshot was downloaded; drag it into the " +
        (onMain ? "issue" : "comment box"));
    } else {
      disarm();
      showResult(region, url, source,
        "Screenshot copied \u2014 paste it into the " + (onMain ? "issue" : "comment box"));
    }
  }

  function build() {
    var pencils = document.querySelectorAll("a.suggest-change");
    for (var k = 0; k < pencils.length; k++) {
      if (!editUrl) editUrl = pencils[k].getAttribute("href");
      pencils[k].style.display = "none";
    }

    button = el("button",
      "position:fixed;right:16px;bottom:16px;z-index:2147483646;padding:8px 12px;" +
      "border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;" +
      "font:13px system-ui;cursor:pointer", LABEL);
    button.setAttribute("aria-haspopup", "menu");

    // Opens upwards from the button: "Comment" marks a region for a
    // screenshot, "Suggest a change" is the page's edit link, as before.
    menu = el("div",
      "position:fixed;right:16px;bottom:56px;z-index:2147483646;display:none;" +
      "min-width:220px;padding:6px;border-radius:8px;background:#0f172a;" +
      "border:1px solid #334155;box-shadow:0 4px 16px rgba(0,0,0,.35)");
    menu.setAttribute("role", "menu");
    var item = "display:block;width:100%;box-sizing:border-box;text-align:left;padding:8px 10px;" +
      "border:0;border-radius:6px;background:transparent;color:#e2e8f0;" +
      "font:13px system-ui;text-decoration:none;cursor:pointer";
    var comment = el("button", item, "Comment on a region of this page");
    comment.setAttribute("role", "menuitem");
    comment.addEventListener("click", arm);
    menu.appendChild(comment);
    if (editUrl) {
      var suggest = document.createElement("a");
      suggest.href = editUrl;
      suggest.target = "_blank";
      suggest.rel = "noopener noreferrer";
      suggest.style.cssText = item;
      suggest.textContent = "Suggest a change \u2197";
      suggest.setAttribute("role", "menuitem");
      suggest.addEventListener("click", function () { menu.style.display = "none"; });
      menu.appendChild(suggest);
    }

    button.addEventListener("click", function () {
      if (armed) { disarm(); return; }
      hideResult();
      menu.style.display = menu.style.display === "none" ? "block" : "none";
    });

    if (!onMain) {
      // Always on, and deliberately not dismissible: someone sent this URL to
      // someone else, and the reader needs to know it is a pull request's
      // preview and not the project's published site.
      banner = document.createElement("a");
      banner.href = "https://github.com/" + cfg.repo + "/pull/" + cfg.pr;
      banner.target = "_blank";
      banner.rel = "noopener";
      banner.style.cssText =
        "position:fixed;top:0;right:16px;z-index:2147483646;padding:4px 10px;" +
        "border-radius:0 0 6px 6px;background:#b45309;color:#fff;text-decoration:none;" +
        "font:12px/1.6 system-ui;box-shadow:0 1px 4px rgba(0,0,0,.3)";
      banner.textContent =
        "Preview of " + cfg.repo + " #" + cfg.pr + " \u00b7 " + cfg.sha + " \u00b7 not the published site";
    }

    root = el("div", "position:fixed;inset:0;z-index:2147483645;display:none;cursor:crosshair");
    box = el("div", "position:absolute;border:2px solid #e11d48;background:rgba(225,29,72,0.08);display:none");
    root.appendChild(box);

    // Outlines the captured region after submit; the spread shadow dims the
    // rest of the page. pointer-events:none keeps the page usable meanwhile.
    mark = el("div",
      "position:fixed;z-index:2147483645;display:none;pointer-events:none;" +
      "border:2px solid #e11d48;box-shadow:0 0 0 100vmax rgba(15,23,42,0.35)");

    panel = el("div",
      "position:fixed;z-index:2147483647;display:none;max-width:min(420px,calc(100vw - 16px));" +
      "padding:10px 12px;border-radius:8px;background:#0f172a;color:#e2e8f0;" +
      "font:13px system-ui;box-shadow:0 4px 16px rgba(0,0,0,.35)");

    toast = el("div",
      "position:fixed;left:16px;bottom:16px;z-index:2147483647;display:none;max-width:60vw;" +
      "padding:8px 12px;border-radius:8px;background:#0f172a;color:#e2e8f0;font:13px system-ui");

    root.addEventListener("mousedown", function (e) {
      drag = { x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY };
      box.style.display = "block";
    });
    root.addEventListener("mousemove", function (e) {
      if (!drag) return;
      drag.x2 = e.clientX; drag.y2 = e.clientY;
      var r = clampRegion(drag, { w: window.innerWidth, h: window.innerHeight }) ||
              { x: Math.min(drag.x1, drag.x2), y: Math.min(drag.y1, drag.y2), w: 0, h: 0 };
      box.style.left = r.x + "px"; box.style.top = r.y + "px";
      box.style.width = r.w + "px"; box.style.height = r.h + "px";
    });
    root.addEventListener("mouseup", function () {
      if (!drag) return;
      var region = clampRegion(drag, { w: window.innerWidth, h: window.innerHeight });
      drag = null;
      box.style.display = "none";
      if (!region) { say("That region is too small — drag a box around what you mean"); return; }
      submit(region);
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && armed) disarm();
      else if (e.key === "Escape" && menu.style.display !== "none") menu.style.display = "none";
      else if (e.key === "Escape" && panel.style.display !== "none") hideResult();
      if (
        e.key === "c" &&
        !armed &&
        !e.metaKey && !e.ctrlKey && !e.altKey &&
        e.target === document.body
      ) {
        arm();
      }
    });

    // A mouseup outside the window never reaches root, which would leave drag
    // set and make the next mousemove resize a box the user never started.
    window.addEventListener("mouseup", function () {
      if (!drag) return;
      drag = null;
      box.style.display = "none";
    });
    window.addEventListener("blur", function () {
      drag = null;
      box.style.display = "none";
    });

    if (banner) document.body.appendChild(banner);
    document.body.appendChild(root);
    document.body.appendChild(mark);
    document.body.appendChild(panel);
    document.body.appendChild(menu);
    document.body.appendChild(button);
    document.body.appendChild(toast);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", build);
  } else {
    build();
  }
})();

})();
