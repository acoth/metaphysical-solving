#!/bin/sh
# Install (or update) the puzzle sidebar chat skin on a Zulip server.
# Run as root on the Zulip server, from a copy of this folder:
#
#     sudo ./install.sh
#
# What it changes:
#   /home/zulip/local-static/puzzle-embed/   the skin's .js and .css
#   /etc/nginx/zulip-include/app.d/puzzle-embed.conf
#                                            adds them to Zulip's web app page
# then tests the nginx config and reloads nginx. If the test fails, the
# previous config is put back and nothing is reloaded.
#
# To remove the skin: delete those two paths and run `systemctl reload nginx`.

set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
DEST=/home/zulip/local-static/puzzle-embed
CONF=/etc/nginx/zulip-include/app.d/puzzle-embed.conf

if [ "$(id -u)" != 0 ]; then
    echo "Run this as root (sudo $0)." >&2
    exit 1
fi
if [ ! -d /etc/nginx/zulip-include/app.d ]; then
    echo "No /etc/nginx/zulip-include/app.d: is this a Zulip server?" >&2
    exit 1
fi

VERSION=$(cat "$HERE/puzzle-embed.js" "$HERE/puzzle-embed.css" | sha256sum | cut -c1-12)

install -d -m 755 /home/zulip/local-static "$DEST"
install -m 644 "$HERE/puzzle-embed.js" "$HERE/puzzle-embed.css" "$DEST/"

BACKUP=""
if [ -f "$CONF" ]; then
    BACKUP="$CONF.bak"
    cp -p "$CONF" "$BACKUP"
fi
sed "s/@VERSION@/$VERSION/g" "$HERE/puzzle-embed.nginx.conf.in" > "$CONF"
chmod 644 "$CONF"

if ! nginx -t; then
    echo "nginx config test failed; restoring the previous config." >&2
    if [ -n "$BACKUP" ]; then
        mv "$BACKUP" "$CONF"
    else
        rm -f "$CONF"
    fi
    exit 1
fi
[ -n "$BACKUP" ] && rm -f "$BACKUP"

systemctl reload nginx
echo "Installed puzzle-embed version $VERSION."
