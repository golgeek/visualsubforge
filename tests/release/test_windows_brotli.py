from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import windows_brotli as brotli


class BrotliInputs(unittest.TestCase):
    def test_only_the_mismatched_packaging_revision_is_replaced(self):
        with patch.object(brotli.subprocess, 'check_output') as query, \
                patch.object(brotli, 'signed_download') as download:
            for version in ('1.2.1-1', '1.2.1-3', '1.3.0-1'):
                query.return_value = f'{brotli.NAME} {version}\n'
                brotli.prepare(Path('msys'), Path('temp'))
            download.assert_not_called()

    def test_pin_mismatch_prevents_installation(self):
        with patch.object(brotli.subprocess, 'check_output', return_value=f'{brotli.NAME} 1.2.1-2'), \
                patch.object(brotli, 'signed_download') as download, \
                patch.object(brotli, 'digest', return_value='different'), \
                patch.object(brotli.subprocess, 'run') as install:
            with self.assertRaisesRegex(ValueError, 'Unexpected CLANG64 Brotli archive'):
                brotli.prepare(Path('msys'), Path('temp'))
            self.assertEqual(download.call_count, 2)
            install.assert_not_called()
