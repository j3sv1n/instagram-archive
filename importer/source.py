import hashlib
import posixpath
import stat
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import unquote


def digest(*values):
    return hashlib.sha256(repr(values).encode()).hexdigest()


class Source:
    def __init__(self, path):
        self.root = Path(path)
        self.zip = zipfile.ZipFile(path) if self.root.is_file() else None
        if self.zip and len(self.zip.filelist) > 500000:
            raise ValueError("Too many entries")
        self.files = set()
        total = 0
        for item in self.zip.infolist() if self.zip else self.root.rglob("*"):
            if self.zip:
                name, size = item.filename, item.file_size
                mode = stat.S_IFMT(item.external_attr >> 16)
                if (
                    mode not in (0, stat.S_IFREG, stat.S_IFDIR)
                    or item.flag_bits & 1
                    or size > 1000 * max(item.compress_size, 1)
                ):
                    raise ValueError("Unsafe archive member")
                if (
                    item.is_dir()
                    and ":" not in name
                    and "\\" not in name
                    and len(name) <= 1024
                    and ".." not in name
                    and not name.startswith(("/", "\\"))
                ):
                    continue
            else:
                if item.is_symlink():
                    raise ValueError("Symlink rejected")
                if not item.is_file():
                    continue
                name, size = item.relative_to(self.root).as_posix(), item.stat().st_size
            total += size
            if (
                name in self.files
                or "\\" in name
                or ":" in name
                or str(PurePosixPath(name)) != name
                or name.startswith("/")
                or ".." in name.split("/")
                or len(name) > 1024
                or size > 1024**3
                or total > 50 * 1024**3
                or len(self.files) >= 500000
            ):
                raise ValueError("Unsafe path or archive limit exceeded")
            self.files.add(name)

    def open(self, name):
        if name not in self.files:
            raise ValueError("Unknown member")
        return self.zip.open(name) if self.zip else (self.root / name).open("rb")

    def resolve(self, page, uri):
        if not uri or uri.startswith(("http:", "https:", "data:", "//")):
            return
        path = unquote(uri.split("?")[0]).lstrip("/")
        parent = PurePosixPath(page).parent
        for folder in (parent, *parent.parents):
            candidate = posixpath.normpath(str(folder / path))
            if candidate in self.files:
                return candidate
