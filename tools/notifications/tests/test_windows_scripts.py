import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

TOOLS = Path(__file__).parents[1]
# Start-Process runs "<executable> serve --config <file>", so Python runs a file named "serve".
LISTEN = 'import socket, sys, time\ns = socket.create_server(("127.0.0.1", {port}))\ntime.sleep(60)\n'
# Another program takes the port after the script found it free.
RACE = '''import pathlib, subprocess, sys, time
code = "import socket, time; s = socket.create_server(('127.0.0.1', {port})); time.sleep(60)"
other = subprocess.Popen([sys.executable, "-c", code])
pathlib.Path("other").write_text(str(other.pid))
time.sleep(60)
'''


@unittest.skipUnless(sys.platform == 'win32', 'Windows scripts')
class WindowsScriptTests(unittest.TestCase):
    def run_script(self, name, *arguments, cwd=None):
        # The logon entry uses Windows PowerShell, so the scripts must run there.
        shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        # A server that the script starts keeps inherited pipes open, so write the output to a file.
        with tempfile.TemporaryFile() as output:
            code = subprocess.run([str(shell), '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(TOOLS / name), *map(str, arguments)], cwd=cwd, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT, timeout=60).returncode
            output.seek(0)
            return code, output.read().decode(errors='replace')

    def start(self, server, seconds=15, runtime=None, port=None):
        if runtime is None:
            folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
            self.addCleanup(folder.cleanup)
            runtime = Path(folder.name)
        if port is None:
            with socket.create_server(('127.0.0.1', 0)) as free:
                port = free.getsockname()[1]
        (runtime / 'server.yml').write_text('{}')
        (runtime / 'server.pid').write_text('1')  # left by an earlier server
        (runtime / 'serve').write_text(server.format(port=port))
        code, output = self.run_script('start-ntfy.ps1', '-Executable', getattr(sys, '_base_executable', sys.executable), '-Runtime', runtime, '-Port', port, '-ReadySeconds', seconds, cwd=runtime)
        return code, output, runtime / 'server.pid', port

    def assert_free(self, port):
        with socket.socket() as probe:
            self.assertNotEqual(probe.connect_ex(('127.0.0.1', port)), 0)

    def test_start_uses_the_server_of_ntfy_json(self):
        with tempfile.TemporaryDirectory() as folder:
            tools = Path(folder) / 'tools' / 'notifications'
            tools.mkdir(parents=True)
            shutil.copy(TOOLS / 'start-ntfy.ps1', tools)
            (tools / 'ntfy.json').write_text(json.dumps({'executable': 'chosen/ntfy.exe'}))
            shell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
            result = subprocess.run([str(shell), '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', str(tools / 'start-ntfy.ps1')], capture_output=True, text=True, timeout=60)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('not installed', result.stderr)
            self.assertRegex(''.join(result.stderr.split()), r'\.toolchain.ntfy.chosen.ntfy\.exe')

    def test_start_reports_success_only_when_listening(self):
        code, output, pid_file, port = self.start(LISTEN)
        pid = int(pid_file.read_text()) if pid_file.exists() else None
        if pid:
            self.addCleanup(subprocess.run, ['taskkill', '/F', '/PID', str(pid)], capture_output=True)
        self.assertEqual(code, 0, output)
        self.assertIn('is listening', output)
        with socket.create_connection(('127.0.0.1', port), 2):
            pass

    def test_start_fails_when_the_server_stops(self):
        code, output, pid_file, port = self.start('raise SystemExit("bad config")')
        self.assertNotEqual(code, 0)
        self.assertIn('stopped while starting', output)
        self.assertNotIn('is listening', output)
        self.assertFalse(pid_file.exists())

    def test_start_stops_a_server_that_never_listens(self):
        code, output, pid_file, port = self.start('import os, time, pathlib\npathlib.Path("child").write_text(str(os.getpid()))\ntime.sleep(60)', seconds=2)
        self.assertNotEqual(code, 0)
        self.assertIn('did not listen', output)
        self.assertFalse(pid_file.exists())
        child = pid_file.with_name('child').read_text()
        listing = subprocess.run(['tasklist', '/FI', f'PID eq {child}', '/NH'], capture_output=True, text=True).stdout
        self.assertNotIn(child, listing)

    def test_start_leaves_another_listener_alone(self):
        with socket.create_server(('127.0.0.1', 0)) as other:
            port = other.getsockname()[1]
            code, output, pid_file, _ = self.start(LISTEN, port=port)
            self.assertNotEqual(code, 0)
            self.assertIn('already occupied', output)
            self.assertEqual(pid_file.read_text(), '1')
            with socket.create_connection(('127.0.0.1', port), 2):
                pass

    def test_start_leaves_a_program_that_took_the_port_alone(self):
        code, output, pid_file, port = self.start(RACE)
        other = pid_file.with_name('other').read_text()
        self.addCleanup(subprocess.run, ['taskkill', '/F', '/PID', other], capture_output=True)
        self.assertNotEqual(code, 0)
        self.assertIn('Another program took port', output)
        self.assertFalse(pid_file.exists())
        with socket.create_connection(('127.0.0.1', port), 2):
            pass

    def test_autostart_changes_only_its_own_entry(self):
        import winreg
        path = f'Software\\HermesMobileTest-{uuid.uuid4()}'
        key = winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, path, access=winreg.KEY_ALL_ACCESS)
        self.addCleanup(winreg.DeleteKey, winreg.HKEY_CURRENT_USER, path)
        self.addCleanup(key.Close)
        winreg.SetValueEx(key, 'Other', 0, winreg.REG_SZ, 'other.exe')

        def values():
            return {name: value for name, value, _ in (winreg.EnumValue(key, i) for i in range(winreg.QueryInfoKey(key)[1]))}

        def run(name):
            return self.run_script(name, '-RunKey', 'HKCU:\\' + path)

        self.assertEqual(run('disable-autostart.ps1')[0], 0)
        self.assertEqual(run('enable-autostart.ps1')[0], 0)
        self.assertIn(str(TOOLS / 'start-ntfy.ps1'), values()['HermesMobileNtfy'])
        self.assertEqual(run('disable-autostart.ps1')[0], 0)
        self.assertEqual(values(), {'Other': 'other.exe'})
        # Another copy of the repository owns the entry.
        winreg.SetValueEx(key, 'HermesMobileNtfy', 0, winreg.REG_SZ, 'elsewhere')
        self.assertNotEqual(run('disable-autostart.ps1')[0], 0)
        self.assertNotEqual(run('enable-autostart.ps1')[0], 0)
        self.assertEqual(values(), {'Other': 'other.exe', 'HermesMobileNtfy': 'elsewhere'})


if __name__ == '__main__': unittest.main()
