"""Supplemental TV safety alert dispatcher; no alarm or siren control."""
import asyncio
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from urllib.parse import urlsplit
import aiohttp

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
LOG = logging.getLogger("dispatcher")
BASE = "http://supervisor/core/api"
WS = "ws://supervisor/core/websocket"
ACK = "sensor.nexus_tv_emergency_dispatcher"
EVENT = "nexus_tv_emergency_audio"
APP = "com.nexus.audiooverlay.test"
KINDS = {"smoke": "Smoke", "co": "Carbon monoxide", "water": "Water leak"}

class Dispatcher:
    def __init__(self, options):
        self.o = options
        self.alerts = {a["key"]: a for a in options["alerts"]}
        self.base_url = options["ha_url"].rstrip("/")
        p = urlsplit(self.base_url)
        if p.scheme not in ("http", "https") or not p.hostname or p.path or p.query or p.fragment or p.username:
            raise ValueError("ha_url must be an HTTP(S) origin")
        if not self.alerts or any(a["kind"] not in KINDS for a in self.alerts.values()):
            raise ValueError("Configure supported alerts")
        self.busy_until = 0
        self.lock = asyncio.Lock()
        self.tasks = set()

    async def api(self, method, path, data=None, timeout=5):
        async with self.session.request(method, BASE + path, json=data,
                                        timeout=aiohttp.ClientTimeout(total=timeout)) as r:
            r.raise_for_status()
            return await r.json()

    async def state(self, entity):
        return (await self.api("GET", "/states/" + entity, timeout=3))["state"]

    async def launch(self, params):
        await self.api("POST", "/services/webostv/command", {
            "entity_id": self.o["tv_entity"], "command": "system.launcher/launch",
            "payload": {"id": APP, "params": params}}, timeout=3)

    async def ack(self, state):
        await self.api("POST", "/states/" + ACK, {"state": state,
            "attributes": {"friendly_name":"NEXUS TV Emergency Dispatcher",
                           "real_enabled":self.o["enable_real"]}}, timeout=3)

    async def voice_url(self, message):
        async with self.session.ws_connect(WS, heartbeat=15) as ws:
            greeting = await ws.receive_json()
            if greeting.get("type") != "auth_required":
                raise RuntimeError("Unexpected websocket handshake")
            await ws.send_json({"type":"auth","access_token":os.environ["SUPERVISOR_TOKEN"]})
            if (await ws.receive_json()).get("type") != "auth_ok":
                raise RuntimeError("Websocket authentication failed")
            from urllib.parse import urlencode
            media_id = "media-source://tts/" + self.o["tts_entity"] + "?" + urlencode({"message":message,"cache":"false"})
            await ws.send_json({"id":1,"type":"media_source/resolve_media",
                                "media_content_id":media_id,"expires":120})
            result = await ws.receive_json()
            if not result.get("success"):
                raise RuntimeError("Voice resolution failed")
            path = result["result"]["url"]
            if not isinstance(path, str) or not path.startswith("/api/tts_proxy/"):
                raise RuntimeError("Unexpected voice path")
            return self.base_url + path

    async def handle(self, event):
        d = event.get("data", {})
        key, alert_id, simulation = d.get("alert_key"), d.get("alert_id"), d.get("simulation")
        if not isinstance(key,str) or key not in self.alerts or type(simulation) is not bool:
            return
        if not isinstance(alert_id,str) or not re.fullmatch(r"[a-zA-Z0-9_.-]{1,100}", alert_id):
            return
        if not simulation and not self.o["enable_real"]:
            return
        if self.lock.locked() or time.monotonic() < self.busy_until:
            LOG.info("Busy: existing visual fallback remains available")
            return
        async with self.lock:
            try:
                age = (datetime.now(timezone.utc) - datetime.fromisoformat(event["time_fired"].replace("Z","+00:00"))).total_seconds()
                if not 0 <= age <= 5:
                    return
                item = self.alerts[key]
                tv, *states = await asyncio.gather(self.state(self.o["tv_entity"]), *[self.state(a["entity"]) for a in self.alerts.values()])
                if tv not in ("on","playing","paused","idle","buffering"):
                    return
                current = dict(zip(self.alerts, states))
                if simulation:
                    if any(s != "off" for s in current.values()):
                        return
                elif current[key] != "on" or (item["kind"] == "water" and any(current[k] == "on" for k,a in self.alerts.items() if a["kind"] in ("smoke","co"))):
                    return
                if tv == "playing":
                    try:
                        await self.api("POST","/services/media_player/media_pause",{"entity_id":self.o["tv_entity"]},timeout=2)
                    except Exception:
                        LOG.warning("TV pause not confirmed")
                if (datetime.now(timezone.utc) - datetime.fromisoformat(event["time_fired"].replace("Z","+00:00"))).total_seconds() > 5:
                    return
                await self.launch({"alert_id":alert_id,"await_voice":True,"audio_url":self.base_url + "/local/nexus/audio/NEXUS_Critical_Alert_5sec.mp3",
                                   "kind":item["kind"],"location":item["location"],"simulation":simulation})
                self.busy_until = time.monotonic() + 48
                await self.ack(alert_id)
                LOG.info("TV alert launch accepted; simulation=%s kind=%s",simulation,item["kind"])
                message = ("This is a simulated NEXUS emergency alert. " if simulation else "NEXUS safety alert. ") + KINDS[item["kind"]] + " detected in " + item["location"] + "."
                if simulation:
                    message += " This is only a test."
                try:
                    url = await asyncio.wait_for(self.voice_url(message), timeout=17)
                    await self.launch({"phase":"voice","alert_id":alert_id,"voice_url":url})
                    LOG.info("Voice dispatch accepted")
                except Exception as exc:
                    LOG.warning("Voice unavailable: %s",type(exc).__name__)
                    try:
                        await self.launch({"phase":"voice","alert_id":alert_id,"voice_failed":True})
                    except Exception:
                        pass
            except Exception as exc:
                LOG.warning("Dispatch not confirmed: %s",type(exc).__name__)

    async def run(self):
        headers = {"Authorization":"Bearer " + os.environ["SUPERVISOR_TOKEN"]}
        async with aiohttp.ClientSession(headers=headers) as self.session:
            while True:
                try:
                    async with self.session.ws_connect(WS, heartbeat=20) as ws:
                        if (await ws.receive_json()).get("type") != "auth_required":
                            raise RuntimeError("Invalid handshake")
                        await ws.send_json({"type":"auth","access_token":os.environ["SUPERVISOR_TOKEN"]})
                        if (await ws.receive_json()).get("type") != "auth_ok":
                            raise RuntimeError("Auth rejected")
                        await ws.send_json({"id":1,"type":"subscribe_events","event_type":EVENT})
                        if not (await ws.receive_json()).get("success"):
                            raise RuntimeError("Subscription failed")
                        await self.ack("ready")
                        LOG.info("Subscribed; real routing enabled=%s", self.o["enable_real"])
                        async for msg in ws:
                            if msg.type == aiohttp.WSMsgType.TEXT:
                                packet = json.loads(msg.data)
                                if packet.get("type") == "event" and packet.get("id") == 1:
                                    task = asyncio.create_task(self.handle(packet["event"]))
                                    self.tasks.add(task)
                                    task.add_done_callback(self.tasks.discard)
                except Exception as exc:
                    LOG.warning("Connection lost: %s; retry in 5 seconds",type(exc).__name__)
                await asyncio.sleep(5)

if __name__ == "__main__":
    with open("/data/options.json", encoding="utf-8") as f:
        asyncio.run(Dispatcher(json.load(f)).run())
