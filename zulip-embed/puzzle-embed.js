/* Puzzle sidebar chat for the Zulip web app (written against Zulip Server 13.3).

   Turns on the styles in puzzle-embed.css when Zulip runs inside the puzzle
   page's iframe, and adds the behavior CSS can't:
   - a single "subscribe first" notice in place of the composer when you
     aren't subscribed to the channel;
   - formatting rows that fit on one line, with the buttons that don't fit
     moved into a "more" menu (which also holds "Open in Zulip");
   - a single quiet cover over the composer while files upload;
   - scrolling to your message after sending, instead of a banner;
   - short tab names and key symbols in the help window.

   Loading (see README.md):
   - Installed: install.sh sets up nginx on the Zulip server to add this
     script and the CSS to the web app page; it does nothing unless framed.
   - Preview: run the loader snippet in the iframe's console context; it sets
     window.pzEmbedForce so the skin also works in a plain tab. */

(function () {
    "use strict";

    if (window.__pzEmbedLoaded) {
        return;
    }
    window.__pzEmbedLoaded = true;

    var framed;
    try {
        framed = window.self !== window.top;
    } catch (e) {
        framed = true;
    }
    if (!framed && window.pzEmbedForce !== true) {
        return;
    }
    // The web app lives at "/"; leave login and other pages alone.
    if (location.pathname !== "/") {
        return;
    }

    var root = document.documentElement;
    root.classList.add("pz-embed");

    // Load the stylesheet next to this script, unless nginx already added it.
    var script = document.currentScript;
    if (script && !document.getElementById("pz-embed-css")) {
        var link = document.createElement("link");
        link.id = "pz-embed-css";
        link.rel = "stylesheet";
        link.href = script.src.replace(/puzzle-embed\.js(\?.*)?$/, "puzzle-embed.css$1");
        (document.head || root).appendChild(link);
    }

    var GATE_TEXT = "You can't send messages until you subscribe to this channel.";
    // The closed composer shows the same first part (puzzle-embed.css).
    var PLACEHOLDER = "Message this puzzle’s chat";
    var PLACEHOLDER_HINT = PLACEHOLDER + " · Shift+⏎ for new line";

    var ICON_MORE =
        '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">' +
        '<circle cx="3" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="13" cy="8" r="1.4"/></svg>';
    var ICON_EXTERNAL =
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M9 3h4v4M13 3 7.5 8.5M12 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5"/></svg>';

    // ---------- Link to full Zulip ----------

    function encodeHashPart(s) {
        return encodeURIComponent(s).replace(/\./g, "%2E").replace(/%/g, ".");
    }

    function fullZulipUrl() {
        // In Zulip's locked single-topic mode (/?stream=…&topic=…) there's no
        // hash; rebuild one so the link opens regular Zulip at the same topic.
        var hash = location.hash;
        if (!hash || hash === "#") {
            var params = new URLSearchParams(location.search);
            var stream = params.get("stream");
            var topic = params.get("topic");
            if (stream) {
                hash = "#narrow/channel/" + encodeHashPart(stream) + (topic ? "/topic/" + encodeHashPart(topic) : "");
            }
        }
        return location.origin + "/" + (hash || "");
    }

    // ---------- Subscription gate ----------

    function visible(el) {
        return !!(el && el.getClientRects().length);
    }

    // Zulip's own Subscribe buttons: in the feed's trailing banner, or in the
    // composer's warning banner.
    function zulipSubscribeButton() {
        var buttons = document.querySelectorAll(
            ".bookend .not-subscribed-banner .stream_sub_unsub_button, " +
                "#compose_banners .user_not_subscribed button"
        );
        for (var i = 0; i < buttons.length; i++) {
            if (buttons[i].closest(".message-list") === null || listIsShown(buttons[i].closest(".message-list"))) {
                return buttons[i];
            }
        }
        return null;
    }

    function listIsShown(list) {
        // Zulip keeps lists for other views in the DOM, hidden.
        return list && list.offsetParent !== null;
    }

    function isUnsubscribed() {
        var banners = document.querySelectorAll(".message-list .bookend .not-subscribed-banner");
        for (var i = 0; i < banners.length; i++) {
            if (listIsShown(banners[i].closest(".message-list"))) {
                return true;
            }
        }
        return document.querySelector("#compose_banners .user_not_subscribed") !== null;
    }

    var gate = null;

    function updateGate() {
        var host = document.getElementById("compose-content");
        if (!host) {
            return;
        }
        if (!gate || !host.contains(gate)) {
            gate = document.createElement("div");
            gate.id = "pz-gate";
            gate.setAttribute("role", "status");
            gate.innerHTML =
                '<span class="pz-gate-text"></span>' + '<button type="button" class="pz-gate-button">Subscribe</button>';
            gate.querySelector(".pz-gate-text").textContent = GATE_TEXT;
            gate.querySelector(".pz-gate-button").addEventListener("click", function () {
                var b = zulipSubscribeButton();
                if (b) {
                    b.click();
                }
            });
            host.appendChild(gate);
        }
        var unsubscribed = isUnsubscribed();
        if (root.classList.contains("pz-unsubscribed") !== unsubscribed) {
            root.classList.toggle("pz-unsubscribed", unsubscribed);
        }
        var button = gate.querySelector(".pz-gate-button");
        var canSubscribe = zulipSubscribeButton() !== null;
        if (button.hidden === canSubscribe) {
            button.hidden = !canSubscribe;
        }
    }

    // ---------- Formatting rows: overflow into a "more" menu ----------

    // Always keep these on the row (their popovers anchor to the button).
    var PINNED = ".markdown_preview, .undo_markdown_preview, .compose_upload_file, .emoji_map";

    function slotsOf(bar) {
        // A "slot" is what we hide: the button's wrapper if it has its own,
        // otherwise the button.
        var buttons = bar.querySelectorAll("a.compose_control_button");
        var slots = [];
        for (var i = 0; i < buttons.length; i++) {
            var a = buttons[i];
            var parent = a.parentElement;
            var slot = parent.classList.contains("compose_control_button_container") ? parent : a;
            slots.push({slot: slot, button: a});
        }
        return slots;
    }

    function isCompose(bar) {
        return bar.closest("#send_message_form") !== null;
    }

    function ensureMoreButton(bar) {
        var more = bar.querySelector(":scope > .pz-more");
        if (!more) {
            more = document.createElement("button");
            more.type = "button";
            more.className = "pz-more";
            more.setAttribute("aria-label", "More");
            more.setAttribute("aria-haspopup", "menu");
            more.setAttribute("aria-expanded", "false");
            more.innerHTML = ICON_MORE;
            // Keep focus (and the text selection) in the textarea.
            more.addEventListener("mousedown", function (e) {
                e.preventDefault();
            });
            more.addEventListener("click", function (e) {
                e.preventDefault();
                e.stopPropagation();
                toggleMenu(bar, more);
            });
            bar.appendChild(more);
        }
        return more;
    }

    function layoutBar(bar) {
        if (!visible(bar)) {
            return;
        }
        var more = ensureMoreButton(bar);
        var all = slotsOf(bar);
        var i;
        for (i = 0; i < all.length; i++) {
            all[i].slot.classList.remove("pz-ov");
        }
        // Candidates: visible, not pinned, in row order.
        var candidates = all.filter(function (s) {
            return visible(s.slot) && !s.button.matches(PINNED);
        });
        more.hidden = false;
        var overflowed = [];
        for (i = candidates.length - 1; i >= 0 && bar.scrollWidth > bar.clientWidth + 1; i--) {
            candidates[i].slot.classList.add("pz-ov");
            overflowed.unshift(candidates[i]);
        }
        bar.__pzOverflow = overflowed;
        // The composer's menu always has "Open in Zulip"; elsewhere, only show
        // the button when something overflowed.
        more.hidden = overflowed.length === 0 && !isCompose(bar);
    }

    function layoutBars() {
        var bars = document.querySelectorAll(".compose-scrollable-buttons");
        for (var i = 0; i < bars.length; i++) {
            layoutBar(bars[i]);
            if (window.ResizeObserver && !bars[i].__pzObserved) {
                bars[i].__pzObserved = true;
                barResizeObserver.observe(bars[i]);
            }
        }
    }

    var barResizeObserver = window.ResizeObserver
        ? new ResizeObserver(function (entries) {
              entries.forEach(function (entry) {
                  layoutBar(entry.target);
              });
          })
        : null;

    var menu = null;
    var menuButton = null;

    function closeMenu() {
        if (menu) {
            menu.remove();
            menu = null;
        }
        if (menuButton) {
            menuButton.setAttribute("aria-expanded", "false");
            menuButton = null;
        }
    }

    function menuItem(iconHtml, label) {
        var item = document.createElement("button");
        item.type = "button";
        item.className = "pz-menu-item";
        item.setAttribute("role", "menuitem");
        item.innerHTML = iconHtml + "<span></span>";
        item.querySelector("span").textContent = label;
        item.addEventListener("mousedown", function (e) {
            e.preventDefault();
        });
        return item;
    }

    function iconFor(button) {
        var m = button.className.match(/\bzulip-icon-[\w-]+/);
        return m ? '<i class="zulip-icon ' + m[0] + '" aria-hidden="true"></i>' : "";
    }

    function toggleMenu(bar, more) {
        if (menu && menuButton === more) {
            closeMenu();
            return;
        }
        closeMenu();
        layoutBar(bar);

        menu = document.createElement("div");
        menu.className = "pz-menu";
        menu.setAttribute("role", "menu");

        (bar.__pzOverflow || []).forEach(function (s) {
            var label = s.button.getAttribute("aria-label") || s.button.getAttribute("data-tippy-content") || "";
            var item = menuItem(iconFor(s.button), label);
            item.addEventListener("click", function () {
                closeMenu();
                // The original button is still in place (just hidden), so
                // Zulip's own handlers run exactly as if it were clicked.
                s.button.click();
            });
            menu.appendChild(item);
        });

        if (isCompose(bar)) {
            if (menu.childElementCount) {
                var sep = document.createElement("div");
                sep.className = "pz-menu-sep";
                menu.appendChild(sep);
            }
            var open = menuItem(ICON_EXTERNAL, "Open in Zulip");
            open.addEventListener("click", function () {
                closeMenu();
                window.open(fullZulipUrl(), "_blank", "noopener");
            });
            menu.appendChild(open);
        }

        document.body.appendChild(menu);
        menuButton = more;
        more.setAttribute("aria-expanded", "true");

        // Open upward from the button, kept inside the window.
        var r = more.getBoundingClientRect();
        var w = menu.offsetWidth;
        var h = menu.offsetHeight;
        var left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
        var top = r.top - h - 6;
        if (top < 8) {
            top = Math.min(r.bottom + 6, window.innerHeight - h - 8);
        }
        menu.style.left = left + "px";
        menu.style.top = Math.max(8, top) + "px";
    }

    document.addEventListener(
        "mousedown",
        function (e) {
            if (menu && !menu.contains(e.target) && e.target.closest(".pz-more") !== menuButton) {
                closeMenu();
            }
        },
        true
    );
    document.addEventListener(
        "keydown",
        function (e) {
            if (menu && e.key === "Escape") {
                e.stopPropagation();
                closeMenu();
            }
        },
        true
    );
    window.addEventListener("resize", closeMenu);

    // ---------- Composer placeholder ----------

    // Zulip rewrites the placeholder ("Message #channel > topic") whenever the
    // recipient changes, so watch the attribute and put ours back.
    var placeholderObserver = new MutationObserver(function () {
        setPlaceholder();
    });
    var watchedTextarea = null;

    function setPlaceholder() {
        var ta = document.getElementById("compose-textarea");
        if (!ta) {
            return;
        }
        if (ta !== watchedTextarea) {
            watchedTextarea = ta;
            placeholderObserver.disconnect();
            placeholderObserver.observe(ta, {attributes: true, attributeFilter: ["placeholder", "aria-label"]});
        }
        if (ta.getAttribute("placeholder") !== PLACEHOLDER_HINT) {
            ta.setAttribute("placeholder", PLACEHOLDER_HINT);
        }
        if (ta.getAttribute("aria-label") !== PLACEHOLDER) {
            ta.setAttribute("aria-label", PLACEHOLDER);
        }
    }

    // ---------- Succinct timestamp tooltips ----------

    // Zulip's message-time tooltip reads like
    //   "11/25/2026 at 3:53:12 PM EST (UTC-05:00)".
    // Shorten it to "Nov 25, 3:53 PM EST" (year only if not this year).
    // Anything that doesn't match that shape is left alone.
    var TIME_TOOLTIP_RE = /^(.+?) at (\d{1,2}:\d{2})(?::\d{2})?(\s*[AaPp]\.?\s?[Mm]\.?)?\s+(.+)$/;

    function shortTimeTooltip(text) {
        var m = TIME_TOOLTIP_RE.exec(text.trim());
        if (!m) {
            return null;
        }
        var datePart = m[1];
        var date = new Date(datePart);
        if (!isNaN(date.getTime())) {
            var opts = {month: "short", day: "numeric"};
            if (date.getFullYear() !== new Date().getFullYear()) {
                opts.year = "numeric";
            }
            datePart = date.toLocaleDateString(undefined, opts);
        }
        var time = m[2] + (m[3] ? " " + m[3].trim().toUpperCase().replace(/\./g, "") : "");
        // "EST (UTC-05:00)" -> "EST"; "(UTC+01:00)" -> "UTC+01:00".
        var tz = m[4].trim();
        var name = tz.replace(/\s*\(.*\)\s*$/, "");
        tz = name || tz.replace(/[()]/g, "");
        return datePart + ", " + time + " " + tz;
    }

    function maybeShortenTooltip(tippyRoot) {
        var hovered = document.querySelector(".message-list .message-time:hover");
        if (!hovered || !hovered._tippy || hovered._tippy.popper !== tippyRoot) {
            return;
        }
        var content = tippyRoot.querySelector(".tippy-content");
        if (!content || content.children.length) {
            return;
        }
        var short = shortTimeTooltip(content.textContent || "");
        if (short && content.textContent !== short) {
            content.textContent = short;
        }
    }

    // Tooltips are appended straight to <body>; catch them before they paint.
    function watchTooltips() {
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                r.addedNodes.forEach(function (n) {
                    if (n.nodeType === 1 && n.hasAttribute("data-tippy-root")) {
                        maybeShortenTooltip(n);
                    }
                });
            });
        }).observe(document.body, {childList: true});
    }

    // ---------- Short gutter times ----------

    // Follow-up messages show their time in the narrow avatar column; drop
    // the AM/PM there ("12:35 AM" -> "12:35"). The tooltip still has it all.
    var AMPM_RE = /(\d{1,2}:\d{2})\s*[AaPp]\.?\s?[Mm]\.?/;

    function shortenGutterTimes() {
        var times = document.querySelectorAll(
            ".message-list .message_row:not(.messagebox-includes-sender) .message-time:not([data-pz-short])"
        );
        for (var i = 0; i < times.length; i++) {
            var el = times[i];
            el.setAttribute("data-pz-short", "");
            for (var n = el.firstChild; n; n = n.nextSibling) {
                if (n.nodeType === 3 && AMPM_RE.test(n.nodeValue)) {
                    n.nodeValue = n.nodeValue.replace(AMPM_RE, "$1");
                }
            }
        }
    }

    // ---------- Overlay scrollbar ----------

    // The page (not an inner element) scrolls, so the native scrollbar spans
    // the full height, behind the composer. Draw our own over the feed only.
    var bar_el = null;
    var thumb = null;
    var drag = null;
    var activeTimer = null;

    function scroller() {
        return document.scrollingElement || document.documentElement;
    }

    function composeHeight() {
        var compose = document.getElementById("compose");
        return compose ? compose.getBoundingClientRect().height : 0;
    }

    function scrollMetrics() {
        var s = scroller();
        var trackH = Math.max(0, window.innerHeight - composeHeight() - 6);
        var viewH = window.innerHeight;
        var maxScroll = Math.max(0, s.scrollHeight - viewH);
        var thumbH = maxScroll > 0 ? Math.max(28, (trackH * viewH) / s.scrollHeight) : trackH;
        return {s: s, trackH: trackH, maxScroll: maxScroll, thumbH: thumbH};
    }

    function ensureScrollbar() {
        if (bar_el && document.body.contains(bar_el)) {
            return;
        }
        bar_el = document.createElement("div");
        bar_el.id = "pz-scrollbar";
        bar_el.setAttribute("aria-hidden", "true");
        thumb = document.createElement("div");
        thumb.className = "pz-thumb";
        bar_el.appendChild(thumb);
        document.body.appendChild(bar_el);

        thumb.addEventListener("pointerdown", function (e) {
            e.preventDefault();
            e.stopPropagation();
            thumb.setPointerCapture(e.pointerId);
            drag = {y: e.clientY, top: scroller().scrollTop};
            bar_el.classList.add("pz-dragging");
        });
        thumb.addEventListener("pointermove", function (e) {
            if (!drag) {
                return;
            }
            var m = scrollMetrics();
            var room = m.trackH - m.thumbH;
            if (room > 0) {
                m.s.scrollTop = drag.top + ((e.clientY - drag.y) * m.maxScroll) / room;
            }
        });
        function endDrag() {
            drag = null;
            bar_el.classList.remove("pz-dragging");
        }
        thumb.addEventListener("pointerup", endDrag);
        thumb.addEventListener("pointercancel", endDrag);

        // Clicking the track jumps a page toward the click.
        bar_el.addEventListener("pointerdown", function (e) {
            if (e.target !== bar_el) {
                return;
            }
            e.preventDefault();
            var thumbTop = thumb.getBoundingClientRect().top;
            var page = window.innerHeight - composeHeight() - 40;
            scroller().scrollTop += e.clientY < thumbTop ? -page : page;
        });
    }

    function updateScrollbar() {
        ensureScrollbar();
        var m = scrollMetrics();
        var hide = m.maxScroll <= 1 || m.trackH < 40;
        if (bar_el.hidden !== hide) {
            bar_el.hidden = hide;
        }
        if (hide) {
            return;
        }
        bar_el.style.height = m.trackH + "px";
        thumb.style.height = m.thumbH + "px";
        var top = ((m.trackH - m.thumbH) * m.s.scrollTop) / m.maxScroll;
        thumb.style.transform = "translateY(" + Math.max(0, Math.min(m.trackH - m.thumbH, top)) + "px)";
    }

    function onScroll() {
        updateScrollbar();
        // Show it briefly while scrolling, even without hovering.
        if (bar_el) {
            bar_el.classList.add("pz-active");
            clearTimeout(activeTimer);
            activeTimer = setTimeout(function () {
                bar_el.classList.remove("pz-active");
            }, 700);
        }
    }

    // ---------- Composer height ----------

    // The composer is fixed over the bottom of the feed; puzzle-embed.css
    // sizes #bottom_whitespace from this so the newest messages can always
    // be scrolled clear of it.
    var composeObserved = null;
    var composeResizeObserver = window.ResizeObserver
        ? new ResizeObserver(function () {
              updateComposeHeight();
          })
        : null;

    function updateComposeHeight() {
        var compose = document.getElementById("compose");
        if (!compose) {
            return;
        }
        if (composeResizeObserver && compose !== composeObserved) {
            composeObserved = compose;
            composeResizeObserver.observe(compose);
        }
        var h = Math.ceil(compose.getBoundingClientRect().height) + "px";
        if (root.style.getPropertyValue("--pz-compose-h") !== h) {
            root.style.setProperty("--pz-compose-h", h);
        }
        if (document.body) {
            updateScrollbar();
        }
    }

    // ---------- Uploads: one quiet cover over the composer ----------

    // Zulip shows a bulky banner per file (hidden in puzzle-embed.css). While
    // any are uploading, cover the composer with "Uploading files…", a slim
    // progress bar and Cancel. Error banners are left to Zulip.
    var upload = null;
    var uploadTimer = null;

    function uploadBanners() {
        return document.querySelectorAll("#compose_banners .upload_banner.info");
    }

    function ensureUploadCover() {
        var host = document.getElementById("compose-container");
        if (!host) {
            return null;
        }
        if (!upload || !host.contains(upload)) {
            upload = document.createElement("div");
            upload.id = "pz-upload";
            upload.hidden = true;
            upload.setAttribute("role", "status");
            upload.innerHTML =
                '<span class="pz-upload-text"></span>' +
                '<div class="pz-upload-track"><div class="pz-upload-fill"></div></div>' +
                '<button type="button" class="pz-upload-cancel">Cancel</button>';
            upload.querySelector(".pz-upload-cancel").addEventListener("click", function () {
                // Zulip's own Cancel buttons (still in the DOM, just hidden).
                var banners = uploadBanners();
                for (var i = 0; i < banners.length; i++) {
                    var b = banners[i].querySelector(".upload_banner_cancel_button");
                    if (b) {
                        b.click();
                    }
                }
                updateUpload();
            });
            host.appendChild(upload);
        }
        return upload;
    }

    function updateUpload() {
        var banners = uploadBanners();
        var cover = banners.length || upload ? ensureUploadCover() : null;
        if (!cover) {
            return;
        }
        if (!banners.length) {
            cover.hidden = true;
            cover.querySelector(".pz-upload-fill").style.width = "0";
            clearInterval(uploadTimer);
            uploadTimer = null;
            return;
        }
        var total = 0;
        for (var i = 0; i < banners.length; i++) {
            var bar = banners[i].querySelector(".moving_bar");
            total += (bar && parseFloat(bar.style.width)) || 0;
        }
        var text = banners.length > 1 ? "Uploading " + banners.length + " files…" : "Uploading file…";
        var label = cover.querySelector(".pz-upload-text");
        if (label.textContent !== text) {
            label.textContent = text;
        }
        cover.querySelector(".pz-upload-fill").style.width = Math.min(100, total / banners.length) + "%";
        cover.hidden = false;
        // Progress only changes an inline width, which the page observer
        // doesn't see; poll while uploads are running.
        if (!uploadTimer) {
            uploadTimer = setInterval(updateUpload, 150);
        }
    }

    // ---------- After sending: just scroll down ----------

    // When you send while scrolled up, Zulip shows "Sent! Scroll down to view
    // your message." (hidden in puzzle-embed.css). Press its button for you.
    function autoScrollAfterSend() {
        var button = document.querySelector("#compose_banners .sent_scroll_to_view .action-button");
        if (button && !button.__pzClicked) {
            button.__pzClicked = true;
            button.click();
        }
    }

    // ---------- Help window: short tab names, keys as symbols ----------

    var HELP_TAB_LABELS = {
        "keyboard-shortcuts": "Shortcuts",
        "message-formatting": "Formatting",
        "search-operators": "Search",
    };

    // Key names as symbols. Ctrl and Alt stay as words except on Macs, where
    // Zulip itself shows ⌘ and ⌥ (and "Return" and "Delete" for Enter and
    // Backspace, which map to the same symbols here).
    var KEY_SYMBOLS = {
        Shift: "⇧",
        Enter: "⏎",
        Return: "⏎",
        Tab: "⇥",
        Backspace: "⌫",
        Delete: "⌫",
    };

    function prettifyHelp() {
        var overlay = document.querySelector(".informational-overlays");
        if (!overlay) {
            return;
        }
        var tabs = overlay.querySelectorAll(".overlay-tabs .ind-tab[data-tab-key]");
        for (var i = 0; i < tabs.length; i++) {
            var label = HELP_TAB_LABELS[tabs[i].getAttribute("data-tab-key")];
            if (label && tabs[i].textContent !== label) {
                tabs[i].setAttribute("title", tabs[i].textContent);
                tabs[i].textContent = label;
            }
        }
        var keys = overlay.querySelectorAll("kbd:not([data-pz-key])");
        for (var k = 0; k < keys.length; k++) {
            var kbd = keys[k];
            kbd.setAttribute("data-pz-key", "");
            var name = kbd.textContent.trim();
            if (kbd.children.length === 0 && KEY_SYMBOLS[name] && KEY_SYMBOLS[name] !== name) {
                kbd.setAttribute("title", name);
                kbd.textContent = KEY_SYMBOLS[name];
            }
            // " + " between keys: a small gray plus.
            var next = kbd.nextSibling;
            if (next && next.nodeType === 3 && /^\s*\+\s*$/.test(next.nodeValue)) {
                var plus = document.createElement("span");
                plus.className = "pz-kplus";
                plus.textContent = "+";
                next.parentNode.replaceChild(plus, next);
            }
        }
    }

    // ---------- Wiring ----------

    var scheduled = false;
    function refresh() {
        if (scheduled) {
            return;
        }
        scheduled = true;
        requestAnimationFrame(function () {
            scheduled = false;
            setPlaceholder();
            updateGate();
            layoutBars();
            shortenGutterTimes();
            updateUpload();
            autoScrollAfterSend();
            prettifyHelp();
            updateComposeHeight();
            updateScrollbar();
        });
    }

    function start() {
        watchTooltips();
        new MutationObserver(refresh).observe(document.body, {childList: true, subtree: true});
        window.addEventListener("hashchange", refresh);
        window.addEventListener("scroll", onScroll, {passive: true});
        window.addEventListener("resize", updateScrollbar);
        // Preview mode swaps which buttons are visible.
        document.addEventListener("click", function (e) {
            if (e.target.closest && e.target.closest(".compose-scrollable-buttons")) {
                setTimeout(refresh, 0);
            }
        });
        refresh();
    }

    if (document.body) {
        start();
    } else {
        document.addEventListener("DOMContentLoaded", start);
    }
})();
