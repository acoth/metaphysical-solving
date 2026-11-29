# Puzzle sidebar chat skin for Zulip

Restyles the Zulip web app when it's shown in the puzzle page's sidebar
iframe: a compact Slack-style message list, a trimmed composer, quiet popups
and menus. Zulip used directly (not framed) is unchanged. Written against
Zulip Server 13.3; it styles Zulip's internal markup, so check the sidebar
chat after upgrading Zulip.

| File | What it is |
| --- | --- |
| `puzzle-embed.css` | The skin. Every rule is scoped to `:root.pz-embed`. |
| `puzzle-embed.js` | Turns the skin on when framed, plus behavior CSS can't do (overflow menu, upload cover, overlay scrollbar, …). |
| `puzzle-embed.nginx.conf.in` | nginx snippet that adds both files to Zulip's web app page. |
| `install.sh` | Installs or updates the skin on a Zulip server. |
| `embed.conf.example` | Lets the puzzle site frame Zulip. Install once per server, by hand. |

## Installing on a Zulip server

1. Allow framing from the puzzle site, once per server: copy
   `embed.conf.example` to `/etc/nginx/zulip-include/app.d/embed.conf`, edit
   the origins, then `nginx -t && systemctl reload nginx`.
2. Copy this folder to the server and run `sudo ./install.sh`. Run it again
   after changing the skin; the files get a new version hash, so browsers
   pick them up on the next page load.

Both live in places Zulip leaves alone during upgrades (`app.d` for local
nginx snippets, `/home/zulip/local-static` for local static files).

To remove: delete `/etc/nginx/zulip-include/app.d/puzzle-embed.conf` and
`/home/zulip/local-static/puzzle-embed/`, then `systemctl reload nginx`.

## Previewing changes without installing

In the browser console, switch the context to the Zulip iframe and load a
copy of the script from anywhere reachable, e.g.:

```js
window.pzEmbedForce = true;
const s = document.createElement("script");
s.src = "https://example.org/puzzle-embed.js?" + Date.now();
document.head.append(s);
```

The script loads the `.css` beside it. This only works where the skin isn't
installed: an installed copy has already run, and the script won't run twice.
There, re-run `install.sh` instead.
