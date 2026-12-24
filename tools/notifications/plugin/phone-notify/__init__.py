"""Best-effort, privacy-preserving Hermes notification observer."""
import hashlib
import json
import os
import queue
import re
import secrets
import threading
import time
from collections import OrderedDict
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

_DEFAULT_CONFIG = Path(os.environ.get("HERMES_HOME") or (Path(os.environ["LOCALAPPDATA"]) / "hermes" if os.environ.get("LOCALAPPDATA") else Path.home() / ".hermes")) / "plugins" / "phone-notify" / "config.json"
_LIMIT = 256
# Seconds before each further try of a high-priority alert that the server did not take.
_RETRY_DELAYS = (2, 10, 30)
_TOPIC = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _sanitize_title(value):
    if not isinstance(value, str):
        return None
    cleaned = re.sub(r"[^\x20-\x7e]+", " ", value)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return None
    return cleaned[:60].strip() or None


def _valid_config(raw):
    if not isinstance(raw, dict):
        return None
    base, topic, token = raw.get("publish_url"), raw.get("topic"), raw.get("token")
    if not isinstance(base, str) or not isinstance(topic, str) or not _TOPIC.fullmatch(topic):
        return None
    try:
        parts = urlsplit(base)
        # Accept the private PC listener or a Tailscale MagicDNS HTTPS host only.
        host = parts.hostname or ""
        good = (parts.scheme == "http" and host == "127.0.0.1") or (
            parts.scheme == "https" and host.endswith(".ts.net") and len(host) > len(".ts.net"))
        if not good or parts.username or parts.password or parts.query or parts.fragment or parts.path not in ("", "/"):
            return None
        _ = parts.port
        if token is not None and (not isinstance(token, str) or not token or "\n" in token or "\r" in token):
            return None
        include_title = raw.get("include_session_title") is True
        return base.rstrip("/") + "/" + topic, token, include_title
    except (ValueError, TypeError):
        return None


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Notifier:
    def __init__(self, config_path=None, *, capacity=64, sender=None, start=True):
        self.path = Path(config_path or os.environ.get("HERMES_MOBILE_NOTIFY_CONFIG") or _DEFAULT_CONFIG)
        self.queue = queue.Queue(maxsize=capacity)
        self.sender = sender or self._send
        self.lock = threading.Lock()
        self.seen = OrderedDict()
        self.pending = OrderedDict()
        self.answered = OrderedDict()
        self.retries = []  # (due, later delays, item); used by the worker thread only
        self.stopped = threading.Event()
        self.thread = None
        if start:
            self.thread = threading.Thread(target=self._run, name="phone-notify", daemon=True)
            self.thread.start()

    def _remember(self, store, key, value=True):
        store[key] = value
        store.move_to_end(key)
        while len(store) > _LIMIT:
            store.popitem(last=False)

    def _enqueue(self, item):
        if self.stopped.is_set():
            return False
        try:
            self.queue.put_nowait(item)
            return True
        except queue.Full:
            return False

    @staticmethod
    def _identity(value):
        return isinstance(value, str) and 0 < len(value) <= 512 and not any(ord(c) < 32 for c in value)

    @staticmethod
    def _correlation_digest(*parts):
        payload = "\0".join(parts).encode("utf-8")
        return hashlib.sha256(payload).hexdigest()[:32]

    @staticmethod
    def _request_sequence(sid, rid):
        return hashlib.sha256((sid + "\0" + rid).encode("utf-8")).hexdigest()[:32]

    def human_request(self, **kw):
        sid, rid, kind = kw.get("session_id"), kw.get("request_id"), kw.get("kind")
        if not self._identity(sid) or not self._identity(rid) or kind not in ("approval", "clarify", "sudo"):
            return
        seq = self._request_sequence(sid, rid)
        meta = {"priority": "high", "tags": f"rotating_light,hermes-event:req:{seq}"}
        title = _sanitize_title(kw.get("session_title"))
        if title:
            meta["title"] = title
        with self.lock:
            key = ("request", sid, rid)
            if key in self.seen:
                return
            if self._enqueue(("publish", sid, seq, meta, "Hermes needs your input")):
                self._remember(self.seen, key)
                self._remember(self.pending, (sid, rid), seq)

    def human_resolved(self, **kw):
        sid, rid = kw.get("session_id"), kw.get("request_id")
        if not self._identity(sid) or not self._identity(rid):
            return
        with self.lock:
            seq = self.pending.get((sid, rid))
            if seq:
                self._remember(self.answered, seq)
                if self._enqueue(("clear", sid, seq, "")):
                    self.pending.pop((sid, rid), None)

    def post_llm(self, **kw):
        sid, tid = kw.get("session_id"), kw.get("turn_id")
        if not self._identity(sid) or not self._identity(tid):
            return
        message = kw.get("user_message")
        # These explicit slash forms are the only origin signals present in this hook.
        auto = isinstance(message, str) and bool(re.match(r"^\s*/(?:loop|heartbeat)(?:\s|$)", message, re.I))
        with self.lock:
            self._remember(self.pending, ("turn", sid, tid), not auto)

    def session_end(self, **kw):
        sid, tid = kw.get("session_id"), kw.get("turn_id")
        if not self._identity(sid) or not self._identity(tid):
            return
        with self.lock:
            # None means post_llm_call was never fired (e.g. an interrupted turn).
            eligible = self.pending.pop(("turn", sid, tid), None)
            key = ("end", sid, tid)
            if eligible is False or key in self.seen:
                return
            if kw.get("failed") is True:
                body = "Hermes turn ended"
                priority, tags = "high", "warning"
            elif kw.get("interrupted") is True:
                body = "Hermes turn ended"
                priority, tags = "default", "white_check_mark"
            elif kw.get("completed") is True and eligible is True:
                body = "Hermes turn finished"
                priority, tags = "default", "white_check_mark"
            else:
                return
            turn_hash = self._correlation_digest(sid, "turn", tid)
            seq = f"turn-{turn_hash}"
            meta = {"priority": priority, "tags": f"{tags},hermes-event:turn:{turn_hash}"}
            title = _sanitize_title(kw.get("session_title"))
            if title:
                meta["title"] = title
            if self._enqueue(("publish", sid, seq, meta, body)):
                self._remember(self.seen, key)

    def cron_failed(self, **kw):
        raw_sid = kw.get("session_id")
        sid = raw_sid if self._identity(raw_sid) else None
        raw_jid = kw.get("run_id") or kw.get("job_id") or kw.get("id")
        jid = raw_jid if self._identity(raw_jid) else None
        seq = "cron-" + secrets.token_hex(16)  # without an ID, only the retries share it
        tags = "warning"
        if jid is not None:
            cron_hash = self._correlation_digest(sid or "", "cron", jid)
            seq = f"cron-{cron_hash}"
            tags = f"warning,hermes-event:cron:{cron_hash}"
        meta = {"priority": "high", "tags": tags}
        title = _sanitize_title(kw.get("session_title"))
        if title:
            meta["title"] = title
        with self.lock:
            if sid is not None or jid is not None:
                key = ("cron_failed", sid, jid)
                if key in self.seen:
                    return
                if self._enqueue(("publish", sid, seq, meta, "Hermes scheduled job failed")):
                    self._remember(self.seen, key)
            else:
                self._enqueue(("publish", None, seq, meta, "Hermes scheduled job failed"))

    def subagent_failed(self, **kw):
        raw_sid = kw.get("session_id")
        sid = raw_sid if self._identity(raw_sid) else None
        raw_tid = kw.get("task_id") or kw.get("subagent_id") or kw.get("id")
        tid = raw_tid if self._identity(raw_tid) else None
        seq = "subagent-" + secrets.token_hex(16)  # without an ID, only the retries share it
        tags = "warning"
        if tid is not None:
            sub_hash = self._correlation_digest(sid or "", "subagent", tid)
            seq = f"subagent-{sub_hash}"
            tags = f"warning,hermes-event:subagent:{sub_hash}"
        meta = {"priority": "high", "tags": tags}
        title = _sanitize_title(kw.get("session_title"))
        if title:
            meta["title"] = title
        with self.lock:
            if sid is not None or tid is not None:
                key = ("subagent_failed", sid, tid)
                if key in self.seen:
                    return
                if self._enqueue(("publish", sid, seq, meta, "Hermes background task failed")):
                    self._remember(self.seen, key)
            else:
                self._enqueue(("publish", None, seq, meta, "Hermes background task failed"))

    def _request(self, item):
        """The HTTP request for an item, or None without a valid configuration."""
        config = _valid_config(json.loads(self.path.read_text(encoding="utf-8-sig")))
        if not config:
            return None
        url, token, include_title = config
        if len(item) == 4:
            action, sid, seq, body = item
            meta = None
        else:
            action, sid, seq, meta, body = item
        title = "Hermes"
        if include_title and isinstance(meta, dict):
            safe_title = _sanitize_title(meta.get("title"))
            if safe_title:
                title = f"Hermes - {safe_title}"
        click = "hermesmobile://session/" + quote(sid, safe="") if sid else "hermesmobile://ops"
        headers = {"Title": title, "Click": click}
        if token:
            headers["Authorization"] = "Bearer " + token
        if action == "clear":
            return Request(url + "/" + seq + "/clear", method="PUT", headers=headers)
        if seq:
            headers["X-Sequence-ID"] = seq
        if isinstance(meta, dict):
            if meta.get("priority"):
                headers["Priority"] = meta["priority"]
            if meta.get("tags"):
                headers["Tags"] = meta["tags"]
        return Request(url, data=body.encode("utf-8"), method="POST", headers=headers)

    @staticmethod
    def _open(request):
        # Refuse redirects so an authentication header cannot leave the intended host.
        with build_opener(ProxyHandler({}), _NoRedirect()).open(request, timeout=3) as response:
            response.read(1024)

    def _send(self, item):
        """Try once. True means that the server did not take the item but may do so later."""
        # Configuration, network failures and hook payloads must never enter logs.
        try:
            request = self._request(item)
        except Exception:
            return False
        if request is None:
            return False
        try:
            self._open(request)
            return False
        except HTTPError as error:
            error.close()
            return error.code == 429 or error.code >= 500
        except Exception:
            return True

    def _attempt(self, item, delays):
        if item[0] == "publish":
            with self.lock:
                if item[2] in self.answered:
                    return  # answered while it waited, so it must not alert now
        try:
            again = self.sender(item)
        except Exception:
            return
        urgent = item[0] == "publish" and len(item) == 5 and item[3].get("priority") == "high"
        # The sequence ID stays the same, so an alert that did arrive is replaced, not repeated.
        if again is True and urgent and delays and len(self.retries) < _LIMIT:
            self.retries.append((time.monotonic() + delays[0], delays[1:], item))

    def _run(self):
        while not self.stopped.is_set():
            # One retry per round, so that a slow server cannot hold up new events.
            due = next((entry for entry in self.retries if entry[0] <= time.monotonic()), None)
            if due:
                self.retries.remove(due)
                self._attempt(due[2], due[1])
            try:
                item = self.queue.get(timeout=0.2)
            except queue.Empty:
                continue
            try:
                self._attempt(item, _RETRY_DELAYS)
            finally:
                self.queue.task_done()

    def close(self):
        self.stopped.set()  # best effort, never joins a blocked network operation


_notifier = None


def register(ctx):
    global _notifier
    _notifier = Notifier()
    ctx.register_hook("on_human_input_request", _notifier.human_request)
    ctx.register_hook("on_human_input_resolved", _notifier.human_resolved)
    ctx.register_hook("post_llm_call", _notifier.post_llm)
    ctx.register_hook("on_session_end", _notifier.session_end)
    for hook_name, handler in (
        ("on_cron_failed", _notifier.cron_failed),
        ("on_subagent_failed", _notifier.subagent_failed),
    ):
        try:
            ctx.register_hook(hook_name, handler)
        except Exception:
            pass
