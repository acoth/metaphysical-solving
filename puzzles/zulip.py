import os
import sys
import subprocess
import json
import binascii
import zulip
import string
import secrets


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

def zulip_user_account_active(user):
    try:
        if settings.LIMBO_DISABLED:
            return True
    except AttributeError:
        print("assuming limbo is on!")
        pass

    recent_enough = timedelta(days=5)
    last_active = cache.get_or_set(f"zulip_last_active{user}",
                                   lambda: UserZulipStatus.objects.get(user=user).active_checked,
                                   3600)
    if last_active is None:
        client = zulip.Client(config_file="configuration/zulip/b+logger.conf")
        zid = get_user_zulip_id(user)
        if zid==0:
            return True
        result = client.get_user_presence(zid)
        try:
            last_active = datetime.fromtimestamp(result["presence"]["active_timestamp"], timezone.utc)
        except KeyError:
            return False
        uzs = UserZulipStatus.objects.get(user=user)
        uzs.active_checked = last_active
        uzs.save()
        cache.set(f"zulip_last_active{user}", last_active, 3600)
    return (django_timezone.now() - last_active) < recent_enough

from puzzles.models import UserZulipStatus

def get_user_zulip_id(user):
    #client = zulip.Client(config_file="configuration/zulip/b+logger.conf")
    #result = client.call_endpoint(url=f"/users/"+user.email,method="GET",)
    #return result["user"]["user_id"]
    return cache.get_or_set(f"user_zulip_id{user}",
                            lambda: UserZulipStatus.objects.get(user=user).zulip_id,
                            3600)

