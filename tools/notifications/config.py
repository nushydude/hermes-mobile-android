"""Private tooling configuration; never include supplied URLs in errors."""
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
# To update the server, change ntfy.json. The checksums of a release are in its checksums.txt.
NTFY = json.loads((HERE / 'ntfy.json').read_text(encoding='utf-8'))
NTFY_EXE = HERE.parents[1] / '.toolchain' / 'ntfy' / NTFY['executable']


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as file:
        while part := file.read(1 << 20):
            digest.update(part)
    return digest.hexdigest()


def https_origin(name):
    value = os.environ.get(name, '')
    try:
        parts = urlsplit(value)
        if not re.fullmatch(r'https://[^\s/?#]+/?', value, re.IGNORECASE):
            raise ValueError()
        if parts.scheme.lower() != 'https' or not parts.hostname or '\\' in parts.netloc or '@' in parts.netloc or parts.username is not None or parts.password is not None:
            raise ValueError()
        _ = parts.port
        return 'https://' + parts.netloc
    except ValueError:
        raise ValueError(f'{name} must be an HTTPS origin') from None
