import hashlib
import importlib.util
import io
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
spec = importlib.util.spec_from_file_location('install_ntfy', Path(__file__).parents[1] / 'install-ntfy.py')
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

PROGRAM = b'synthetic program'


def archive(program=PROGRAM):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as files:
        files.writestr('ntfy/ntfy.exe', program)
        files.writestr('../outside.txt', 'not wanted')
    return data.getvalue()


class InstallTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.exe = self.root / 'ntfy' / 'ntfy.exe'
        self.release = {
            'url': 'https://example.test/ntfy.zip',
            'archive_sha256': hashlib.sha256(archive()).hexdigest(),
            'executable': 'ntfy/ntfy.exe',
            'executable_sha256': hashlib.sha256(PROGRAM).hexdigest(),
        }

    def install(self, download):
        with patch.object(installer, 'urlopen', lambda url, timeout: io.BytesIO(download)):
            return installer.install(self.release, self.exe)

    def files(self):
        return [path.relative_to(self.root).as_posix() for path in self.root.rglob('*') if path.is_file()]

    def test_installs_the_program_once(self):
        self.assertIn('Installed', self.install(archive()))
        self.assertEqual(self.exe.read_bytes(), PROGRAM)
        self.assertEqual(self.files(), ['ntfy/ntfy.exe'])
        # Without a download.
        self.assertIn('already installed', self.install(b''))

    def test_installs_nothing_that_is_not_expected(self):
        with self.assertRaisesRegex(RuntimeError, '^The download does not'):
            self.install(archive(b'another program'))
        self.release['archive_sha256'] = hashlib.sha256(archive(b'another program')).hexdigest()
        with self.assertRaisesRegex(RuntimeError, 'program in the download'):
            self.install(archive(b'another program'))
        self.assertEqual(self.files(), [])

    def test_leaves_another_program_alone(self):
        self.exe.parent.mkdir()
        self.exe.write_bytes(b'chosen by the owner')
        with self.assertRaisesRegex(RuntimeError, 'left alone'):
            self.install(archive())
        self.assertEqual(self.exe.read_bytes(), b'chosen by the owner')


if __name__ == '__main__':
    unittest.main()
