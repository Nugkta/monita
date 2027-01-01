"""Packaging checks against a built app; never launch it or use the real install."""
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'task-island'


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='task-island-installer-test-')
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        self.destination = root / 'new-applications'
        # The installer writes backups and its report beside its own script.
        self.project = root / 'task-island'
        self.project.mkdir()
        self.backups = self.project / 'backups'
        self.report = self.project / 'install-result.json'
        for name in ('update-installed.py', 'Info.plist'):
            shutil.copyfile(APP / name, self.project / name)
        subprocess.run(['/usr/bin/ditto', APP / 'Monita.app', self.project / 'Monita.app'],
                       check=True, timeout=60)

    def install(self):
        return subprocess.run([
            sys.executable, str(self.project / 'update-installed.py'),
            '--install-dir', str(self.destination), '--no-launch',
        ], cwd=self.project, capture_output=True, text=True, timeout=60)

    def test_first_install_and_update_without_launch(self):
        self.assertFalse(self.destination.exists())
        first = self.install()
        self.assertEqual(first.returncode, 0, first.stderr)
        initial = json.loads(first.stdout)
        self.assertEqual(json.loads(self.report.read_text()), initial)
        self.assertEqual(initial['applicationPath'], str(self.destination / 'Monita.app'))
        self.assertIsNone(initial['previousVersion'])
        self.assertFalse(initial['launchRequested'])
        self.assertFalse(initial['backupCreated'])
        target = self.destination / 'Monita.app'
        info = plistlib.loads((target / 'Contents/Info.plist').read_bytes())
        self.assertEqual(info['CFBundleIdentifier'], 'local.taskisland.status')
        icon = (target / 'Contents/Resources' / info['CFBundleIconFile']).read_bytes()
        self.assertEqual(icon[:4], b'icns')
        self.assertEqual(int.from_bytes(icon[4:8], 'big'), len(icon))
        previous_inode = target.stat().st_ino
        second = self.install()
        self.assertEqual(second.returncode, 0, second.stderr)
        updated = json.loads(second.stdout)
        self.assertEqual(json.loads(self.report.read_text()), updated)
        self.assertEqual(updated['previousVersion'], initial['version'])
        self.assertTrue(updated['backupCreated'])
        self.assertFalse(updated['launchRequested'])
        self.assertFalse(updated['stateDirectoryTouchedByInstaller'])
        self.assertFalse(updated['replacedTaskIslandApp'])
        backups = list(self.backups.glob('Monita-*.app'))
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].stat().st_ino, previous_inode)
        self.assertEqual(plistlib.loads((backups[0] / 'Contents/Info.plist').read_bytes()), info)

    def fake_bundle(self, name, bundle_id, version='0.2.13'):
        contents = self.destination / name / 'Contents'
        (contents / 'MacOS').mkdir(parents=True)
        path = contents / 'Info.plist'
        path.write_bytes(plistlib.dumps({'CFBundleIdentifier': bundle_id, 'CFBundleShortVersionString': version,
                                         'CFBundleExecutable': 'TaskIsland'}))
        return path

    def test_installed_task_island_is_replaced_by_monita(self):
        original = self.fake_bundle('Task Island.app', 'local.taskisland.status').read_bytes()
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertTrue(report['replacedTaskIslandApp'])
        self.assertEqual(report['previousVersion'], '0.2.13')
        self.assertTrue(report['backupCreated'])
        self.assertFalse((self.destination / 'Task Island.app').exists(), 'The old name must not linger beside Monita')
        self.assertTrue((self.destination / 'Monita.app/Contents/Info.plist').exists())
        backups = list(self.backups.glob('Task Island-0.2.13-*.app'))
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / 'Contents/Info.plist').read_bytes(), original)

    def test_someone_elses_task_island_is_left_alone(self):
        path = self.fake_bundle('Task Island.app', 'org.example.unrelated', '1.0')
        original = path.read_bytes()
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(json.loads(result.stdout)['replacedTaskIslandApp'])
        self.assertEqual(path.read_bytes(), original)
        self.assertTrue((self.destination / 'Monita.app').exists())

    def test_unrelated_application_is_preserved(self):
        contents = self.destination / 'Monita.app/Contents'
        contents.mkdir(parents=True)
        original = plistlib.dumps({'CFBundleIdentifier': 'org.example.unrelated',
                                   'CFBundleShortVersionString': '1.0'})
        path = contents / 'Info.plist'
        path.write_bytes(original)
        result = self.install()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('unrelated application', result.stderr)
        self.assertEqual(path.read_bytes(), original)
        self.assertFalse(self.report.exists())
        self.assertFalse(self.backups.exists())


if __name__ == '__main__':
    unittest.main()
