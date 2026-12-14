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

    def test_matched_pair_must_install_and_report_the_verified_version(self):
        msys, work = Path('msys'), Path('temp')
        binary, source = work / brotli.BINARY, work / brotli.SOURCE
        affected = f'{brotli.NAME} 1.2.1-2'
        expected = f'{brotli.NAME} {brotli.VERSION}'
        package = {'pkgname': [brotli.NAME], 'pkgver': [brotli.VERSION], 'arch': ['any']}
        build = {'pkgbuild_sha256sum': ['recipe']}
        for result in (expected, affected):
            with self.subTest(result=result), \
                    patch.object(brotli.subprocess, 'check_output', side_effect=[affected, result]), \
                    patch.object(brotli, 'signed_download', side_effect=[binary, source]), \
                    patch.object(brotli, 'digest', side_effect=[
                        'b1bda1ce6c6a50ae9367b9ad2acc71e1a9f0c7662da6ae70ca738b9741616f98',
                        '3dfc69b88a111ef4809928e81d4cb650ea9c7ba5da4ebd1bf28d6effdeeb6bd6']), \
                    patch.object(brotli, 'verify_binary', return_value=(package, build)), \
                    patch.object(brotli, 'verify_recipe') as recipe, \
                    patch.object(brotli.subprocess, 'run') as install:
                if result == expected:
                    brotli.prepare(msys, work)
                else:
                    with self.assertRaisesRegex(ValueError, 'after installation'):
                        brotli.prepare(msys, work)
                recipe.assert_called_once_with(source, 'recipe')
                install.assert_called_once_with(
                    [msys / 'usr/bin/pacman.exe', '-U', '--noconfirm', brotli.BINARY],
                    cwd=work, check=True)
