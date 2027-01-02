"""Download the ntfy server that ntfy.json names, and install it only if its checksums are right."""
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

from config import NTFY, NTFY_EXE, sha256


def install(release=NTFY, exe=NTFY_EXE):
    if exe.exists():
        if sha256(exe) == release['executable_sha256']:
            return 'The ntfy server is already installed, and its checksum is right.'
        raise RuntimeError(f'Another file is at {exe}. It was left alone. If you do not need it, stop the server, delete the file and run this again.')
    exe.parent.mkdir(parents=True, exist_ok=True)
    # On the same disk, so that the last step is a move and never leaves half a file.
    with tempfile.TemporaryDirectory(dir=exe.parent) as folder:
        archive, unpacked = Path(folder) / 'ntfy.zip', Path(folder) / 'ntfy.exe'
        with urlopen(release['url'], timeout=30) as response, archive.open('wb') as file:
            shutil.copyfileobj(response, file)
        if sha256(archive) != release['archive_sha256']:
            raise RuntimeError('The download does not have the expected checksum. Nothing was installed.')
        with zipfile.ZipFile(archive) as files, files.open(release['executable']) as source, unpacked.open('wb') as file:
            shutil.copyfileobj(source, file)
        if sha256(unpacked) != release['executable_sha256']:
            raise RuntimeError('The program in the download does not have the expected checksum. Nothing was installed.')
        unpacked.replace(exe)
    return 'Installed the ntfy server. Its checksums are right.'


if __name__ == '__main__':
    try:
        print(install())
    except (OSError, RuntimeError, KeyError, zipfile.BadZipFile) as error:
        sys.exit(str(error))
