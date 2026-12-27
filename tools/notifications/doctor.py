"""Check the PC alert path and name the next step. Prints no topic, token or private address.

Usage: python tools/notifications/doctor.py [--send-test]
"""
import importlib.util
import json
import os
import sys
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener

from config import NTFY, NTFY_EXE, sha256

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RUNTIME = ROOT / '.artifacts' / 'notifications'
SERVER = 'http://127.0.0.1:9130'
SOURCE = HERE / 'plugin' / 'phone-notify' / '__init__.py'
RUN_KEY = r'Software\Microsoft\Windows\CurrentVersion\Run'

# OK works. CHECK cannot be decided here or may be intended. PROBLEM stops alerts.
OK, CHECK, PROBLEM = 'OK', 'CHECK', 'PROBLEM'


def load_hook():
    spec = importlib.util.spec_from_file_location('phone_notify', SOURCE)
    hook = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(hook)
    return hook


def check_files(exe=NTFY_EXE, runtime=RUNTIME, checksum=NTFY['executable_sha256']):
    if not exe.is_file():
        yield PROBLEM, 'The ntfy server is not installed. Run install-ntfy.py.'
    elif sha256(exe) != checksum:
        yield CHECK, 'The ntfy executable is not the one that this repository names. If you did not choose it yourself, stop the server, delete the file and run install-ntfy.py.'
    else:
        yield OK, 'The ntfy server is installed, and its checksum is right.'
    if all((runtime / name).is_file() for name in ('server.yml', 'plugin-config.json')):
        yield OK, 'The private runtime is prepared.'
    else:
        yield PROBLEM, 'The private runtime is not prepared. Run prepare-runtime.py.'


def check_server(hook, server=SERVER):
    try:
        with build_opener(ProxyHandler({}), hook._NoRedirect()).open(server + '/v1/health', timeout=3) as response:
            healthy = json.loads(response.read(1024)).get('healthy') is True
    except (HTTPError, HTTPException, ValueError, AttributeError):
        healthy = None
    except URLError:
        yield PROBLEM, 'The notification server is not running. Run start-ntfy.ps1. If it stopped by itself, read server-stderr.log in the runtime folder.'
        return
    except OSError:  # connected, but no usable answer
        healthy = None
    if healthy is None:
        yield PROBLEM, 'A program uses the notification port but does not answer like the notification server. Stop it, then run start-ntfy.ps1.'
    else:
        yield (OK, 'The notification server is running.') if healthy else (PROBLEM, 'The notification server reports that it is not healthy. Read server-stderr.log in the runtime folder.')


def read_config(hook, path):
    try:
        return hook._valid_config(json.loads(Path(path).read_text(encoding='utf-8-sig')))
    except (OSError, ValueError):
        return None


def topic_and_token(config):
    # The hook may use the PC's own address or the private HTTPS name of the same server.
    return config[0].rsplit('/', 1)[1], config[1]


def check_hook(hook, runtime=RUNTIME, environ=os.environ):
    default = hook._DEFAULT_CONFIG
    installed = default.with_name('__init__.py')
    if not installed.is_file():
        yield PROBLEM, 'The phone-notify hook is not installed in the Hermes home. See step 3 of the setup.'
    elif installed.read_bytes().split() != SOURCE.read_bytes().split():
        yield PROBLEM, 'The installed phone-notify hook differs from this checkout. Copy the plugin folder again, but keep its config.json. Then reload the plugin or restart the gateway.'
    else:
        yield OK, 'The installed phone-notify hook matches this checkout.'
    named = environ.get('HERMES_MOBILE_NOTIFY_CONFIG')
    path = Path(named) if named else default
    if not path.is_file():
        yield (PROBLEM, 'HERMES_MOBILE_NOTIFY_CONFIG names a missing file.') if named else (CHECK, 'The hook has no config.json. That is right only if the gateway process sets HERMES_MOBILE_NOTIFY_CONFIG.')
        return
    config = read_config(hook, path)
    prepared = read_config(hook, runtime / 'plugin-config.json')
    if not config:
        yield PROBLEM, 'The hook configuration is not valid, so the hook sends nothing. Copy plugin-config.json again.'
    elif prepared and topic_and_token(config) != topic_and_token(prepared):
        yield PROBLEM, 'The hook configuration does not match the prepared runtime. Copy plugin-config.json again.'
    else:
        yield OK, 'The hook configuration is valid.'


def autostart_entry():
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            return winreg.QueryValueEx(key, 'HermesMobileNtfy')[0]
    except OSError:
        return None


def check_autostart(entry):
    if not entry:
        yield CHECK, 'The server does not start at Windows logon. Run enable-autostart.ps1 if it should.'
    elif str(HERE / 'start-ntfy.ps1').lower() not in entry.lower():
        yield CHECK, 'The Windows logon entry starts another copy of this repository.'
    else:
        yield OK, 'The server starts at Windows logon.'


def send_test(hook, environ=os.environ):
    notifier = hook.Notifier(environ.get('HERMES_MOBILE_NOTIFY_CONFIG'), start=False)
    try:
        request = notifier._request(('publish', None, None, {'priority': 'high', 'tags': 'test_tube'}, 'Test alert from this PC'))
    except (OSError, ValueError):
        request = None
    if request is None:
        yield PROBLEM, 'No test alert was sent, because the hook has no valid configuration.'
        return
    try:
        notifier._open(request)
    except HTTPError as error:
        error.close()
        yield PROBLEM, f'The server refused the test alert (HTTP {error.code}).' + (' The hook configuration does not match the server.' if error.code in (401, 403) else '')
    except (OSError, HTTPException):
        yield PROBLEM, 'The test alert did not reach the server.'
    else:
        yield OK, 'The server took a test alert. If the phone does not show it, check the subscription, Tailscale and the background monitor on the phone.'


def main(arguments):
    if set(arguments) - {'--send-test'}:
        print(__doc__.strip())
        return 2
    hook = load_hook()
    results = [*check_files(), *check_server(hook), *check_hook(hook)]
    if sys.platform == 'win32':
        results += check_autostart(autostart_entry())
    if '--send-test' in arguments:
        results += send_test(hook)
    else:
        results.append((CHECK, 'Nothing was sent. Add --send-test to send one test alert to the phone.'))
    for level, text in results:
        print(f'{level:<8} {text}')
    return 1 if any(level == PROBLEM for level, _ in results) else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
