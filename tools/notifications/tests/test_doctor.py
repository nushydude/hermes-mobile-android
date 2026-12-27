import contextlib
import importlib.util
import io
import json
import socket
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
spec = importlib.util.spec_from_file_location('notify_doctor', Path(__file__).parents[1] / 'doctor.py')
doctor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(doctor)

SECRET = {'publish_url': 'http://127.0.0.1:9130', 'topic': 'private-topic', 'token': 'private-token'}


def levels(results):
    return [level for level, _ in results]


class DoctorTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.runtime = self.root / 'runtime'
        self.home = self.root / 'plugins' / 'phone-notify'
        self.runtime.mkdir()
        self.home.mkdir(parents=True)
        self.hook = doctor.load_hook()
        self.hook._DEFAULT_CONFIG = self.home / 'config.json'

    def write(self, path, value):
        path.write_text(json.dumps(value), encoding='utf-8')

    def serve(self, status, body):
        requests = []

        class Handler(BaseHTTPRequestHandler):
            def answer(self):
                self.rfile.read(int(self.headers.get('Content-Length') or 0))
                requests.append((self.command, self.path, self.headers.get('Authorization')))
                self.send_response(status)
                self.end_headers()
                self.wfile.write(body)
            do_GET = do_POST = answer
            def log_message(self, *args): pass

        server = HTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f'http://127.0.0.1:{server.server_port}', requests

    def answer_with(self, data):
        """A server that sends these bytes to its first connection, whatever was asked."""
        server = socket.create_server(('127.0.0.1', 0))

        def run():
            connection, _ = server.accept()
            with connection:
                connection.recv(4096)
                connection.sendall(data)

        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        self.addCleanup(server.close)
        self.addCleanup(thread.join, 5)
        return f'http://127.0.0.1:{server.getsockname()[1]}'

    def test_files(self):
        exe = self.root / 'ntfy.exe'
        self.assertEqual(levels(doctor.check_files(exe, self.runtime)), ['PROBLEM', 'PROBLEM'])
        for path in (exe, self.runtime / 'server.yml', self.runtime / 'plugin-config.json'):
            path.touch()
        self.assertEqual(levels(doctor.check_files(exe, self.runtime)), ['CHECK', 'OK'])
        self.assertEqual(levels(doctor.check_files(exe, self.runtime, doctor.sha256(exe))), ['OK', 'OK'])

    def test_server(self):
        for status, body, expected in ((200, b'{"healthy":true}', 'OK'), (200, b'{"healthy":false}', 'PROBLEM'), (200, b'hello', 'PROBLEM'), (200, b'[]', 'PROBLEM'), (404, b'', 'PROBLEM')):
            with self.subTest(status=status, body=body):
                self.assertEqual(levels(doctor.check_server(self.hook, self.serve(status, body)[0])), [expected])
        for answer in (b'SSH-2.0-other\r\n', b'', b'HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 0\r\n\r\n'):
            with self.subTest(answer=answer):
                [(level, text)] = doctor.check_server(self.hook, self.answer_with(answer))
                self.assertEqual((level, 'A program uses' in text), ('PROBLEM', True))
        closed = HTTPServer(('127.0.0.1', 0), BaseHTTPRequestHandler)
        closed.server_close()
        [(level, text)] = doctor.check_server(self.hook, f'http://127.0.0.1:{closed.server_port}')
        self.assertEqual((level, 'not running' in text), ('PROBLEM', True))

    def test_hook(self):
        check = lambda environ={}: levels(doctor.check_hook(self.hook, self.runtime, environ))
        self.assertEqual(check(), ['PROBLEM', 'CHECK'])
        installed = self.home / '__init__.py'
        # A copy with other line endings is the same hook.
        installed.write_bytes(doctor.SOURCE.read_bytes().replace(b'\r\n', b'\n').replace(b'\n', b'\r\n'))
        self.write(self.home / 'config.json', SECRET)
        self.write(self.runtime / 'plugin-config.json', SECRET)
        self.assertEqual(check(), ['OK', 'OK'])
        self.write(self.home / 'config.json', {**SECRET, 'include_session_title': True})
        self.assertEqual(check(), ['OK', 'OK'])
        self.write(self.home / 'config.json', {**SECRET, 'publish_url': 'https://pc.example.ts.net'})
        self.assertEqual(check(), ['OK', 'OK'])
        for changed in ({'token': 'old-token'}, {'topic': 'old-topic'}):
            self.write(self.home / 'config.json', {**SECRET, **changed})
            self.assertEqual(check(), ['OK', 'PROBLEM'])
        self.write(self.home / 'config.json', {})
        self.assertEqual(check(), ['OK', 'PROBLEM'])
        installed.write_text('# older')
        self.assertEqual(check({'HERMES_MOBILE_NOTIFY_CONFIG': str(self.root / 'none.json')}), ['PROBLEM', 'PROBLEM'])

    def test_autostart(self):
        ours = f'"powershell.exe" -File "{doctor.HERE / "start-ntfy.ps1"}"'
        self.assertEqual(levels(doctor.check_autostart(ours)), ['OK'])
        for entry in (None, r'"powershell.exe" -File "C:\other\tools\notifications\start-ntfy.ps1"'):
            self.assertEqual(levels(doctor.check_autostart(entry)), ['CHECK'])

    def test_send_test(self):
        self.assertEqual(levels(doctor.send_test(self.hook, {})), ['PROBLEM'])
        for status, expected in ((200, 'OK'), (403, 'PROBLEM'), (500, 'PROBLEM')):
            url, requests = self.serve(status, b'')
            self.write(self.home / 'config.json', {**SECRET, 'publish_url': url})
            self.assertEqual(levels(doctor.send_test(self.hook, {})), [expected])
            self.assertEqual(requests, [('POST', '/private-topic', 'Bearer private-token')])

    def test_report_is_private_and_fails_on_a_problem(self):
        (self.home / '__init__.py').write_bytes(doctor.SOURCE.read_bytes())
        self.write(self.home / 'config.json', SECRET)
        output = io.StringIO()
        with patch.object(doctor, 'load_hook', lambda: self.hook), \
             patch.object(doctor, 'check_files', lambda: [('OK', 'files')]), \
             patch.object(doctor, 'check_server', lambda hook: [('PROBLEM', 'server')]), \
             patch.object(doctor, 'autostart_entry', lambda: None), \
             patch.dict(doctor.os.environ, {'HERMES_MOBILE_NOTIFY_CONFIG': str(self.home / 'config.json')}), \
             contextlib.redirect_stdout(output):
            self.assertEqual(doctor.main([]), 1)
            self.assertEqual(doctor.main(['--unknown']), 2)
            with patch.object(doctor, 'check_server', lambda hook: [('OK', 'server')]):
                self.assertEqual(doctor.main([]), 0)
        self.assertNotIn('private-', output.getvalue())
        self.assertIn('PROBLEM  server', output.getvalue())


if __name__ == '__main__': unittest.main()
