"""NEXUS local TV gateway, no raw HA tokens or arbitrary services exposed."""
import base64, html, ipaddress, json, math, os, re, secrets, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.parse import parse_qs
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

ALIASES = ("tv","voice","inside","weather","washerPower","dryerPower","washerStatus","dryerStatus","washerActive","dryerActive","frontCamera","backCamera","bmwFuel","bmwFuelTime","bmwCheck","bmwCheckTime","bmwMileage")
ORIGINAL_HOME = "input_boolean.nexus_tv_original_home"
SOURCES = frozenset(("Live TV","Peacock","Paramount+","Netflix","Prime Video","Pluto TV","Hulu","Chromecast"))
ATTRS = {"tv": ("source","source_list"), "inside": ("unit_of_measurement",), "weather": ("temperature","temperature_unit"), "bmwMileage": ("unit_of_measurement",)}
SALT = b"nexus-tv-gateway-v1"
AAD_REQ = b"nexus-v1-request"
AAD_RES = b"nexus-v1-response"
INGRESS_IP = "172.30.32.2"
MAX_BODY = 8192
def b64(data): return base64.urlsafe_b64encode(data).decode().rstrip("=")
def unb64(value):
    if not isinstance(value,str) or not re.fullmatch(r"[A-Za-z0-9_-]+",value): raise ValueError("invalid")
    return base64.urlsafe_b64decode(value + "="*((-len(value))%4))
def derive(key, purpose):
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=SALT, info=purpose).derive(key)
def encode(obj): return json.dumps(obj,separators=(",",":")).encode()
def is_entity(value): return isinstance(value,str) and re.fullmatch(r"[a-z_]+\.[a-z0-9_]+",value)
# Safety data is opt-in and configured locally; never expose entity IDs.
def parse_safety_config(raw):
    try:
        data = json.loads(raw)
        expected = {"smoke":4,"co":3,"leak":2}
        def names(items, length=None):
            return isinstance(items,list) and len(items)<=50 and (length is None or len(items)==length) and len(set(items))==len(items) and all(isinstance(n,str) and n.startswith("binary_sensor.") and is_entity(n) for n in items)
        if not isinstance(data,dict) or set(data)!={"primary","aux","mute","health"}: return None
        for key in expected:
            if not names(data["primary"][key],expected[key]) or not names(data["aux"][key]): return None
        if not names(data["mute"]): return None
        health=data["health"]
        if not isinstance(health,dict) or not names(list(health)) or any(v not in ("on","off") for v in health.values()): return None
        return data
    except (ValueError, TypeError, AttributeError, KeyError):
        return None

def safety_summary(states, config):
    if config is None:
        return {"state":"offline","attributes":{"detail":"Safety not configured"}}
    values = {x.get("entity_id"): x.get("state") for x in states if isinstance(x, dict)}
    rows = {}
    for key, names in config["primary"].items():
        if key not in ("smoke","co","leak"): continue
        readings = [values.get(n) for n in names]
        rows[key] = {"clear": readings.count("off"), "active": readings.count("on"),
                     "unknown": sum(v not in ("on","off") for v in readings),
                     "aux_alert": any(values.get(n)=="on" for n in config["aux"][key])}
    mute = sum(values.get(n)=="on" for n in config["mute"])
    unknown = sum(row["unknown"] for row in rows.values())
    health = dict(config["health"])
    health.update({n:"off" for n in config["mute"] if values.get(n)!="on"})
    health.update({n:"off" for key in rows for n in config["aux"][key] if values.get(n)!="on"})
    issues = sum(values.get(n)!=expected for n,expected in health.items())
    alert = any(row["active"] or row["aux_alert"] for row in rows.values())
    mode = "alert" if alert else "offline" if unknown==9 else "attention" if (unknown or mute or issues) else "clear"
    detail = []
    if unknown: detail.append(str(unknown)+" unavailable")
    if mute: detail.append(str(mute)+" mute flag"+("s" if mute!=1 else ""))
    if issues: detail.append(str(issues)+" health check"+("s" if issues!=1 else ""))
    if alert: detail.insert(0,"Alarm reported")
    rows["detail"] = " · ".join(detail) if detail else "No active alarms reported"
    return {"state":mode, "attributes":rows}

class Gateway:
    def __init__(self, options, key_path, api):
        self.options=options; self.key_path=Path(key_path); self.api=api
        self.safety_config=parse_safety_config(options.get('safety_config',''))
        self.lock=threading.RLock(); self.epoch=b64(secrets.token_bytes(16)); self.csrf=secrets.token_urlsafe(24)
        self.seen={}; self.last=0; self.last_launch=0
        self.key_path.parent.mkdir(parents=True,exist_ok=True)
        if self.key_path.exists():
            self.key=self.key_path.read_bytes()
            if len(self.key)!=16: raise ValueError("Invalid stored gateway key")
        else: self.rotate()
        self.mapping={k:options[k] for k in ALIASES if is_entity(options.get(k))}
        self.tv_ip=str(ipaddress.IPv4Address(options.get("tv_ip","0.0.0.0")))
        if self.tv_ip!="0.0.0.0" and not ipaddress.ip_address(self.tv_ip).is_private: raise ValueError("TV address must be private")
    def rotate(self):
        with self.lock:
            key=secrets.token_bytes(16)
            temp=self.key_path.with_suffix(".tmp")
            fd=os.open(temp,os.O_CREAT|os.O_TRUNC|os.O_WRONLY,0o600)
            with os.fdopen(fd,"wb") as f: f.write(key)
            os.replace(temp,self.key_path)
            self.key=key; self.epoch=b64(secrets.token_bytes(16)); self.seen={}; self.csrf=secrets.token_urlsafe(24)
    def snapshot(self):
        result={}
        states=self.api("/states")
        selected={item["entity_id"]:item for item in states if item.get("entity_id") in self.mapping.values()}
        for alias, entity in self.mapping.items():
            state=selected.get(entity,{})
            attrs=state.get("attributes",{})
            result[alias]={"state":str(state.get("state","unavailable")),"attributes":{k:attrs[k] for k in ATTRS.get(alias,()) if k in attrs}}
        result["safety"] = safety_summary(states, self.safety_config)
        return result
    def perform(self, req):
        if req.get("op")=="status": return {"ok":True,"states":self.snapshot()}
        op=req.get("op")
        if op not in ("launch","original_home") or (op=="launch" and req.get("source") not in SOURCES) or (op=="original_home" and "source" in req):
            return {"ok":False,"error":"Operation not allowed"}
        tv=self.mapping.get("tv","")
        if not tv.startswith("media_player."): return {"ok":False,"error":"TV not configured"}
        now=time.monotonic()
        if now-self.last_launch<2: return {"ok":False,"error":"Launch rate limited"}
        self.last_launch=now
        state=self.api("/states/"+tv)
        if state.get("state") not in ("on","idle","playing","paused","buffering"):
            return {"ok":False,"error":"TV unavailable"}
        if op=="original_home":
            if state.get("attributes",{}).get("app_id")!="com.nexus.commandcenter":
                return {"ok":False,"error":"NEXUS must be foreground"}
            # Set and confirm the persistent HA bypass BEFORE sending HOME.
            # If the bypass cannot be confirmed, never send HOME.
            self.api("/services/input_boolean/turn_on",{"entity_id":ORIGINAL_HOME})
            if self.api("/states/"+ORIGINAL_HOME).get("state")!="on":
                return {"ok":False,"error":"Original Home bypass not confirmed"}
            self.api("/services/webostv/button",{"entity_id":tv,"button":"HOME"})
            return {"ok":True}
        src=state.get("attributes",{}).get("source_list",[])
        if req["source"] not in src:
            return {"ok":False,"error":"TV or selected source unavailable"}
        self.api("/services/media_player/select_source",{"entity_id":tv,"source":req["source"]})
        return {"ok":True}
    def rpc(self, envelope):
        with self.lock:
            iv=unb64(envelope["iv"]); data=unb64(envelope["data"]); key=self.key
            if len(iv)!=12 or len(data)>MAX_BODY: raise ValueError("invalid")
            req=json.loads(AESGCM(derive(key,b"request")).decrypt(iv,data,AAD_REQ))
            now=time.time()
            if req.get("epoch")!=self.epoch or type(req.get("ts")) not in (int,float) or not math.isfinite(req["ts"]) or abs(now-req["ts"])>90: raise ValueError("expired")
            self.seen={k:v for k,v in self.seen.items() if now-v<180}
            if iv in self.seen or len(self.seen)>=512: raise ValueError("replay/limit")
            self.seen[iv]=now
            if time.monotonic()-self.last<0.7: result={"ok":False,"error":"Rate limited"}
            else:
                self.last=time.monotonic()
                try: result=self.perform(req)
                except Exception: result={"ok":False,"error":"Home Assistant action failed"}
            result["request"]=b64(iv)
            nonce=secrets.token_bytes(12)
            return {"iv":b64(nonce),"data":b64(AESGCM(derive(key,b"response")).encrypt(nonce,encode(result),AAD_RES))}
def supervisor_api(path, data=None):
    token=os.environ["SUPERVISOR_TOKEN"]
    req=Request("http://supervisor/core/api"+path,data=None if data is None else encode(data),headers={"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    with urlopen(req,timeout=3) as res: return json.load(res)
def handler(g, ingress=False):
    class Handler(BaseHTTPRequestHandler):
        protocol_version="HTTP/1.0"
        def log_message(self,*args): pass
        def respond(self,status,body,ctype="application/json"):
            self.send_response(status); self.send_header("Content-Type",ctype);self.send_header("Content-Length",str(len(body)));self.send_header("Cache-Control","no-store");self.send_header("X-Content-Type-Options","nosniff")
            if not ingress:
                self.send_header("Access-Control-Allow-Origin","null");self.send_header("Access-Control-Allow-Methods","GET, POST, OPTIONS");self.send_header("Access-Control-Allow-Headers","Content-Type");self.send_header("Access-Control-Allow-Private-Network","true")
            else:
                self.send_header("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'self'")
            self.end_headers();self.wfile.write(body)
        def authorized(self):
            ip=self.client_address[0]
            return ip==INGRESS_IP if ingress else g.tv_ip!="0.0.0.0" and ip==g.tv_ip and self.headers.get("Origin") in (None,"null")
        def body(self):
            n=int(self.headers.get("Content-Length","0"))
            if not 0<n<=MAX_BODY: raise ValueError("invalid size")
            return self.rfile.read(n)
        def do_OPTIONS(self):
            self.respond(204 if self.authorized() and not ingress else 403,b"")
        def do_GET(self):
            if not self.authorized(): return self.respond(403,b"{}")
            if not ingress and self.path=="/challenge": return self.respond(200,encode({"epoch":g.epoch}))
            if ingress and self.path in ("/",""):
                with g.lock:
                    page=f"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>NEXUS TV pairing</title><style>body{{font:18px system-ui;background:#081923;color:#c6f8ff;max-width:700px;margin:40px auto;padding:18px}}code{{display:block;padding:18px;background:#102f3c;font-size:24px;overflow-wrap:anywhere}}button{{padding:12px;background:#75dbe8}}</style><h1>NEXUS Local Gateway</h1><p>TV allowlist: {html.escape(g.tv_ip)} · port 8765</p><p>Enter the following pairing key directly on the TV. It controls only this gateway. Never send it in chat.</p><code>{b64(g.key)}</code><p>Configured entity mappings: {len(g.mapping)} / {len(ALIASES)}</p><form method=post action=rotate><input type=hidden name=csrf value="{g.csrf}"><button>Rotate pairing key (disconnects TV)</button></form>"""
                return self.respond(200,page.encode(),"text/html; charset=utf-8")
            self.respond(404,b"{}")
        def do_POST(self):
            if not self.authorized(): return self.respond(403,b"{}")
            try:
                if ingress and self.path=="/rotate":
                    fields=parse_qs(self.body().decode())
                    if not secrets.compare_digest(fields.get("csrf",[""])[0],g.csrf): raise ValueError("csrf")
                    g.rotate(); self.send_response(303);self.send_header("Location","./");self.send_header("Cache-Control","no-store");self.end_headers();return
                if not ingress and self.path=="/rpc": return self.respond(200,encode(g.rpc(json.loads(self.body()))))
                self.respond(404,b"{}")
            except Exception: self.respond(400,b'{"error":"Rejected"}')
        def setup(self):
            super().setup();self.connection.settimeout(10)
    return Handler
if __name__=="__main__":
    opts=json.loads(Path("/data/options.json").read_text())
    if not os.environ.get("SUPERVISOR_TOKEN"): raise RuntimeError("Supervisor API access unavailable")
    gateway=Gateway(opts,"/data/pairing.key",supervisor_api)
    ingress=ThreadingHTTPServer(("0.0.0.0",8099),handler(gateway,True)); ingress.daemon_threads=True
    threading.Thread(target=ingress.serve_forever,daemon=True).start()
    server=ThreadingHTTPServer(("0.0.0.0",8765),handler(gateway)); server.daemon_threads=True
    print("NEXUS gateway ready; TV IP allowlist and encrypted RPC enabled.",flush=True)
    server.serve_forever()
