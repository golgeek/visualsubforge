"""Select matching CLANG64 Brotli inputs before the Windows media build."""
from pathlib import Path
import subprocess
import sys
import tempfile

from msys_sources import signed_download, verify_binary, verify_identity, verify_recipe
from native_evidence import digest

NAME = 'mingw-w64-clang-x86_64-brotli'
# MSYS2 built 1.2.1-2 at aff4bd28 but archived the recipe from 3bcbe0a6.
# Only this packaging revision needs the previous build of the same upstream code.
VERSION = '1.2.1-1'
BINARY = f'{NAME}-{VERSION}-any.pkg.tar.zst'
SOURCE = f'mingw-w64-brotli-{VERSION}.src.tar.zst'


def prepare(msys, directory):
    pacman = msys / 'usr/bin/pacman.exe'

    def installed():
        return subprocess.check_output([pacman, '-Q', NAME], text=True).strip()

    if installed() != f'{NAME} 1.2.1-2':
        return
    root = 'https://repo.msys2.org/mingw/'
    binary = signed_download(root + 'clang64/' + BINARY, directory, msys)
    source = signed_download(root + 'sources/' + SOURCE, directory, msys)
    if (digest(binary) != 'b1bda1ce6c6a50ae9367b9ad2acc71e1a9f0c7662da6ae70ca738b9741616f98'
            or digest(source) != '3dfc69b88a111ef4809928e81d4cb650ea9c7ba5da4ebd1bf28d6effdeeb6bd6'):
        raise ValueError('Unexpected CLANG64 Brotli archive')
    package, build = verify_binary(binary, {})
    verify_identity(package, NAME, VERSION, 'any')
    verify_recipe(source, build['pkgbuild_sha256sum'][0])
    subprocess.run([pacman, '-U', '--noconfirm', BINARY], cwd=directory, check=True)
    if installed() != f'{NAME} {VERSION}':
        raise ValueError('Expected the verified CLANG64 Brotli package after installation')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as work:
        prepare(Path(sys.argv[1]).resolve(strict=True), Path(work))
