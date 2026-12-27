import os
import sys
import subprocess
import json
import binascii
import zulip
import string
import secrets
import threading


from django.conf import settings
from datetime import datetime, timedelta, timezone
from django.utils import timezone as django_timezone
from django.core.cache import cache

def zulip_send(user, stream, subject, message):
    if not os.path.exists('configuration/zulip/b+logger.conf'):
        return

    print (user, stream, subject, message)

    client = zulip.Client(config_file="configuration/zulip/b+logger.conf")
    print (client.add_subscriptions(streams=[{"name":stream,},],) )

    client = zulip.Client(config_file="configuration/zulip/%s.conf" % (user,))
    print (client.send_message( { "type": "stream",
                                  "to": stream,
                                  "topic": subject,
                                  "content": message,
                                 } ) )

try:
    zulip_create_settings = json.load(open('configuration/zulip/create.json'))
except IOError:
    zulip_create_settings = None

def zulip_create_user(email, full_name, short_name):
    if zulip_create_settings is None:
        return
    client = zulip.Client(
        email = zulip_create_settings["email"],
        api_key = zulip_create_settings["api_key"],
        site = settings.ZULIP_SERVER_URL)
    random_password = ''.join(secrets.choice(string.ascii_letters) for _ in range(32))
    result = client.create_user(
        {"email":email,
         "full_name":full_name,
         "password": random_password})
        
    return result

# A user counts as active if Zulip saw them within ACTIVE_WINDOW. Their last-seen time is stored in
# UserZulipStatus.active_checked (and cached per process) and only re-fetched from Zulip once it's
# missing or older than the window, so active users cost no Zulip call at all.
ACTIVE_WINDOW = timedelta(days=5)
# After Zulip says a user isn't active, don't ask again for this long (each page view would otherwise
# make a Zulip API call); they see the "log in to Zulip" page meanwhile.
INACTIVE_RECHECK_SECONDS = 30

_presence_clients = threading.local()

def _presence_client():
    # zulip.Client() makes an HTTPS request (get_server_settings) when constructed, so build one per
    # thread and reuse it. One per thread, not per process, because it wraps a requests.Session.
    client = getattr(_presence_clients, 'client', None)
    if client is None:
        client = _presence_clients.client = zulip.Client(config_file="configuration/zulip/b+logger.conf")
    return client

def zulip_user_account_active(user):
    try:
        if settings.LIMBO_DISABLED:
            return True
    except AttributeError:
        print("assuming limbo is on!")
        pass

    # No Zulip account to check against (zulip_id is cached by get_user_zulip_id).
    try:
        zid = get_user_zulip_id(user)
    except UserZulipStatus.DoesNotExist:
        return True
    if zid == 0:
        return True

    now = django_timezone.now()
    active_key = f"zulip_last_active{user.pk}"
    last_active = cache.get(active_key)
    if last_active is None:
        last_active = (UserZulipStatus.objects.filter(user=user)
                       .values_list('active_checked', flat=True).first())
        if last_active is not None:
            cache.set(active_key, last_active, 3600)
    if last_active is not None and now - last_active < ACTIVE_WINDOW:
        return True

    # Missing or stale: ask Zulip, unless we asked very recently.
    recheck_key = f"zulip_inactive_checked{user.pk}"
    if cache.get(recheck_key):
        return False
    try:
        result = _presence_client().get_user_presence(zid)
    except Exception as e:
        # Zulip unreachable: let people in rather than lock everyone out.
        print("zulip presence check failed:", e)
        return True
    try:
        fetched = datetime.fromtimestamp(result["presence"]["active_timestamp"], timezone.utc)
    except (KeyError, TypeError):
        fetched = None
    if fetched is not None:
        UserZulipStatus.objects.filter(user=user).update(active_checked=fetched)
        cache.set(active_key, fetched, 3600)
        if now - fetched < ACTIVE_WINDOW:
            return True
    cache.set(recheck_key, True, INACTIVE_RECHECK_SECONDS)
    return False

from puzzles.models import UserZulipStatus

def get_user_zulip_id(user):
    #client = zulip.Client(config_file="configuration/zulip/b+logger.conf")
    #result = client.call_endpoint(url=f"/users/"+user.email,method="GET",)
    #return result["user"]["user_id"]
    return cache.get_or_set(f"user_zulip_id{user}",
                            lambda: UserZulipStatus.objects.get(user=user).zulip_id,
                            3600)

