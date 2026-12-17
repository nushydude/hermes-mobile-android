import importlib.util
import json
import pathlib
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

path = pathlib.Path(__file__).parents[1] / "plugin" / "phone-notify" / "__init__.py"
spec = importlib.util.spec_from_file_location("phone_notify", path)
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)


class Tests(unittest.TestCase):
    def test_registration(self):
        class Context:
            def __init__(self): self.hooks = {}
            def register_hook(self, name, callback): self.hooks[name] = callback
        ctx = Context()
        plugin.register(ctx)
        self.addCleanup(plugin._notifier.close)
        self.assertEqual(set(ctx.hooks), {"on_human_input_request", "on_human_input_resolved", "post_llm_call", "on_session_end", "on_cron_failed", "on_subagent_failed"})

    def test_registration_tolerates_older_registry(self):
        core = {"on_human_input_request", "on_human_input_resolved", "post_llm_call", "on_session_end"}
        class OlderContext:
            def __init__(self): self.hooks = {}
            def register_hook(self, name, callback):
                if name not in core:
                    raise ValueError(f"unknown hook: {name}")
                self.hooks[name] = callback
        ctx = OlderContext()
        plugin.register(ctx)
        self.addCleanup(plugin._notifier.close)
        self.assertEqual(set(ctx.hooks), core)

    def test_bounded_nonblocking_and_dedup(self):
        n = plugin.Notifier(capacity=1, start=False)
        started = time.monotonic()
        for _ in range(5000): n.human_request(session_id="s", request_id="r", kind="approval", prompt="secret")
        self.assertLess(time.monotonic() - started, 1)
        self.assertEqual(n.queue.qsize(), 1)
        self.assertNotIn("secret", repr(n.queue.get_nowait()))
        n.human_request(session_id="s", request_id="r", kind="approval")
        self.assertTrue(n.queue.empty())
        n.human_resolved(session_id="s", request_id="r")
        self.assertEqual(n.queue.get_nowait()[0], "clear")
        n.human_resolved(session_id="s", request_id="r")
        self.assertTrue(n.queue.empty())

    def test_final_turn_filter_and_dedup(self):
        n = plugin.Notifier(start=False)
        n.session_end(session_id="s", turn_id="t", completed=True)
        self.assertTrue(n.queue.empty())
        n.post_llm(session_id="s", turn_id="t", user_message="/loop hello", assistant_response="secret")
        n.session_end(session_id="s", turn_id="t", completed=True)
        self.assertTrue(n.queue.empty())
        n.post_llm(session_id="s", turn_id="x", user_message="hello", assistant_response="secret")
        n.session_end(session_id="s", turn_id="x", completed=True)
        n.post_llm(session_id="s", turn_id="x", user_message="hello")
        n.session_end(session_id="s", turn_id="x", completed=True)
        self.assertEqual(n.queue.qsize(), 1)
        self.assertNotIn("secret", repr(n.queue.get_nowait()))
        for i in range(600): n.post_llm(session_id="s", turn_id=str(i), user_message="hello")
        self.assertLessEqual(len(n.pending), plugin._LIMIT)
        self.assertLessEqual(len(n.seen), plugin._LIMIT)

    def test_validation_and_encoded_link(self):
        self.assertIsNone(plugin._valid_config({"publish_url":"http://evil.test", "topic":"a"}))
        self.assertIsNone(plugin._valid_config({"publish_url":"https://evil.test", "topic":"a"}))
        self.assertIsNone(plugin._valid_config({"publish_url":"http://127.0.0.1:9130/other", "topic":"a"}))
        self.assertIsNotNone(plugin._valid_config({"publish_url":"https://pc.tail.ts.net:9121", "topic":"a"}))
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d)/"config.json"
            p.write_text(json.dumps({"publish_url":"http://127.0.0.1:9130", "topic":"a", "token":"secret"}))
            n = plugin.Notifier(p, start=False)
            class Response:
                def __enter__(self): return self
                def __exit__(self, *a): pass
                def read(self, n): return b""
            class Opener:
                def open(self, req, timeout):
                    self.req = req
                    return Response()
            opener = Opener()
            with patch.object(plugin, "build_opener", return_value=opener):
                n._send(("publish", "a/b ?", "123", "Hermes needs your input"))
            self.assertEqual(opener.req.get_header("Click"), "hermesmobile://session/a%2Fb%20%3F")
            self.assertEqual(opener.req.get_header("X-sequence-id"), "123")
            self.assertEqual(opener.req.data, b"Hermes needs your input")

    def test_failed_or_interrupted_without_post_and_automatic_suppression(self):
        n = plugin.Notifier(start=False)
        n.session_end(session_id="s", turn_id="failed", failed=True, completed=False)
        n.session_end(session_id="s", turn_id="failed", failed=True, completed=False)
        n.session_end(session_id="s", turn_id="interrupted", interrupted=True, completed=False)
        n.session_end(session_id="s", turn_id="unknown", completed=False)
        n.post_llm(session_id="s", turn_id="auto", user_message="/heartbeat run")
        n.session_end(session_id="s", turn_id="auto", failed=True)
        self.assertEqual(n.queue.qsize(), 2)
        self.assertEqual(n.queue.get_nowait()[-1], "Hermes turn ended")
        self.assertEqual(n.queue.get_nowait()[-1], "Hermes turn ended")

    def test_failure_one_attempt_and_close_nonblocking(self):
        entered, release = threading.Event(), threading.Event()
        calls = []
        def sender(item):
            calls.append(item)
            entered.set()
            release.wait(2)
            raise OSError("secret")
        n = plugin.Notifier(sender=sender)
        n.human_request(session_id="s", request_id="r", kind="approval")
        self.assertTrue(entered.wait(1))
        before = time.monotonic()
        n.close()
        self.assertLess(time.monotonic() - before, .2)
        release.set()
        n.thread.join(1)
        self.assertEqual(len(calls), 1)
        self.assertFalse(n.thread.is_alive())

    def _capture_send(self, config_dict, items):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *a): pass
            def read(self, n): return b""
        reqs = []
        class Opener:
            def open(self, req, timeout):
                reqs.append(req)
                return Response()
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "config.json"
            p.write_text(json.dumps(config_dict))
            n = plugin.Notifier(p, start=False)
            with patch.object(plugin, "build_opener", return_value=Opener()):
                for item in items:
                    n._send(item)
        return reqs

    def test_priority_and_tags_headers(self):
        n = plugin.Notifier(start=False)
        n.human_request(session_id="s1", request_id="r1", kind="approval")
        n.human_request(session_id="s1", request_id="r2", kind="clarify")
        n.human_request(session_id="s1", request_id="r3", kind="sudo")
        n.session_end(session_id="s2", turn_id="t1", failed=True, completed=False)
        n.post_llm(session_id="s3", turn_id="t2", user_message="hello")
        n.session_end(session_id="s3", turn_id="t2", completed=True)
        n.session_end(session_id="s4", turn_id="t3", interrupted=True, completed=False)
        items = [n.queue.get_nowait() for _ in range(n.queue.qsize())]
        reqs = self._capture_send({"publish_url": "http://127.0.0.1:9130", "topic": "a"}, items)
        self.assertEqual(len(reqs), 6)
        for idx, req in enumerate(reqs[:3]):
            self.assertEqual(req.get_header("Priority"), "high")
            tags = (req.get_header("Tags") or "").split(",")
            self.assertEqual(tags[0], "rotating_light")
            expected_seq = plugin.Notifier._request_sequence("s1", f"r{idx + 1}")
            self.assertEqual(req.get_header("X-sequence-id"), expected_seq)
            self.assertIn(f"hermes-event:req:{expected_seq}", tags)
            self.assertEqual(req.data, b"Hermes needs your input")
        self.assertEqual(reqs[3].get_header("Priority"), "high")
        self.assertEqual(reqs[3].get_header("Tags").split(",")[0], "warning")
        self.assertIn(f"hermes-event:turn:{plugin.Notifier._correlation_digest('s2', 'turn', 't1')}", reqs[3].get_header("Tags").split(","))
        self.assertEqual(reqs[3].data, b"Hermes turn ended")
        self.assertEqual(reqs[4].get_header("Priority"), "default")
        self.assertEqual(reqs[4].get_header("Tags").split(",")[0], "white_check_mark")
        self.assertIn(f"hermes-event:turn:{plugin.Notifier._correlation_digest('s3', 'turn', 't2')}", reqs[4].get_header("Tags").split(","))
        self.assertEqual(reqs[4].data, b"Hermes turn finished")
        self.assertEqual(reqs[5].get_header("Priority"), "default")
        self.assertEqual(reqs[5].get_header("Tags").split(",")[0], "white_check_mark")
        self.assertIn(f"hermes-event:turn:{plugin.Notifier._correlation_digest('s4', 'turn', 't3')}", reqs[5].get_header("Tags").split(","))
        self.assertEqual(reqs[5].data, b"Hermes turn ended")

    def test_include_session_title_opt_in(self):
        n = plugin.Notifier(start=False)
        long_title = "Fix\r\nauth\tbug\x00 " + ("x" * 80)
        n.human_request(
            session_id="s1",
            request_id="r1",
            kind="approval",
            session_title=long_title,
            prompt="secret prompt",
            command="rm -rf /secret",
        )
        n.human_request(session_id="s2", request_id="r2", kind="approval", session_title="   \n\t  ")
        n.human_request(
            session_id="s3",
            request_id="r3",
            kind="approval",
            session_title="Deploy 🚀 — 日本語 fix",
        )
        n.human_request(
            session_id="s4",
            request_id="r4",
            kind="approval",
            session_title="🚀 — こんにちは",
        )
        items = [n.queue.get_nowait() for _ in range(n.queue.qsize())]
        # Default (flag omitted): Title stays "Hermes".
        reqs_off = self._capture_send({"publish_url": "http://127.0.0.1:9130", "topic": "a"}, items)
        for req in reqs_off:
            self.assertEqual(req.get_header("Title"), "Hermes")
        # Explicit False: Title stays "Hermes".
        reqs_false = self._capture_send(
            {"publish_url": "http://127.0.0.1:9130", "topic": "a", "include_session_title": False},
            items,
        )
        self.assertEqual(reqs_false[0].get_header("Title"), "Hermes")
        # Opt-in True: sanitized printable ASCII, capped to 60 chars, never leaks prompt/command.
        reqs_on = self._capture_send(
            {"publish_url": "http://127.0.0.1:9130", "topic": "a", "include_session_title": True},
            items,
        )
        title_header = reqs_on[0].get_header("Title")
        self.assertTrue(title_header.isascii())
        self.assertTrue(title_header.startswith("Hermes - "))
        safe_part = title_header[len("Hermes - "):]
        self.assertLessEqual(len(safe_part), 60)
        self.assertNotIn("\n", title_header)
        self.assertNotIn("\r", title_header)
        self.assertNotIn("\x00", title_header)
        self.assertNotIn("secret", title_header)
        self.assertNotIn(b"secret", reqs_on[0].data)
        self.assertEqual(reqs_on[1].get_header("Title"), "Hermes")
        mixed_title = reqs_on[2].get_header("Title")
        self.assertTrue(mixed_title.isascii())
        self.assertEqual(mixed_title, "Hermes - Deploy fix")
        non_ascii_only_title = reqs_on[3].get_header("Title")
        self.assertTrue(non_ascii_only_title.isascii())
        self.assertEqual(non_ascii_only_title, "Hermes")

    def test_cron_failed_and_subagent_failed(self):
        n = plugin.Notifier(start=False)
        n.cron_failed(job_id="nightly", run_id="run-1", session_title="Nightly backup")
        n.cron_failed(job_id="nightly", run_id="run-1", session_title="Nightly backup")
        n.subagent_failed(session_id="sess-9", task_id="sub-7", session_title="Refactor parser")
        n.subagent_failed(session_id="sess-9", task_id="sub-7", session_title="Refactor parser")
        self.assertEqual(n.queue.qsize(), 2)
        items = [n.queue.get_nowait() for _ in range(2)]
        reqs = self._capture_send(
            {"publish_url": "http://127.0.0.1:9130", "topic": "a", "include_session_title": True},
            items,
        )
        self.assertEqual(reqs[0].data, b"Hermes scheduled job failed")
        self.assertEqual(reqs[0].get_header("Priority"), "high")
        cron_tags = (reqs[0].get_header("Tags") or "").split(",")
        self.assertEqual(cron_tags[0], "warning")
        expected_cron = plugin.Notifier._correlation_digest("", "cron", "run-1")
        self.assertEqual(reqs[0].get_header("X-sequence-id"), f"cron-{expected_cron}")
        self.assertIn(f"hermes-event:cron:{expected_cron}", cron_tags)
        self.assertEqual(reqs[0].get_header("Title"), "Hermes - Nightly backup")
        self.assertTrue(reqs[0].get_header("Title").isascii())
        self.assertEqual(reqs[0].get_header("Click"), "hermesmobile://ops")

        self.assertEqual(reqs[1].data, b"Hermes background task failed")
        self.assertEqual(reqs[1].get_header("Priority"), "high")
        sub_tags = (reqs[1].get_header("Tags") or "").split(",")
        self.assertEqual(sub_tags[0], "warning")
        expected_sub = plugin.Notifier._correlation_digest("sess-9", "subagent", "sub-7")
        self.assertEqual(reqs[1].get_header("X-sequence-id"), f"subagent-{expected_sub}")
        self.assertIn(f"hermes-event:subagent:{expected_sub}", sub_tags)
        self.assertEqual(reqs[1].get_header("Title"), "Hermes - Refactor parser")
        self.assertTrue(reqs[1].get_header("Title").isascii())
        self.assertEqual(reqs[1].get_header("Click"), "hermesmobile://session/sess-9")

    def test_distinct_events_same_session_have_distinct_opaque_correlation_ids(self):
        n = plugin.Notifier(start=False)
        n.post_llm(session_id="sess-shared", turn_id="turn-secret-42", user_message="hello")
        n.session_end(session_id="sess-shared", turn_id="turn-secret-42", completed=True)
        n.human_request(session_id="sess-shared", request_id="req-secret-99", kind="approval", prompt="secret")
        n.cron_failed()
        items = [n.queue.get_nowait() for _ in range(n.queue.qsize())]
        reqs = self._capture_send({"publish_url": "http://127.0.0.1:9130", "topic": "a"}, items)
        self.assertEqual(len(reqs), 3)
        end_seq = reqs[0].get_header("X-sequence-id")
        req_seq = reqs[1].get_header("X-sequence-id")
        self.assertNotEqual(end_seq, req_seq)
        self.assertNotEqual(reqs[0].get_header("Tags"), reqs[1].get_header("Tags"))
        for req in reqs:
            raw_headers = " ".join(f"{k}:{v}" for k, v in req.header_items())
            self.assertNotIn("turn-secret-42", raw_headers)
            self.assertNotIn("req-secret-99", raw_headers)
            self.assertNotIn("secret", raw_headers)
        self.assertIsNone(reqs[2].get_header("X-sequence-id"))
        self.assertEqual(reqs[2].get_header("Tags"), "warning")

if __name__ == "__main__": unittest.main()
