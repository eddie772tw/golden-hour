"""Install the RPK model from the verified local v71369 source archive."""
import argparse
from contextlib import suppress
import hashlib
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile, ZipFile


ARCHIVE_HASH = "f8cb3c71e52cef11a048687d81bb8b9d339fc4cf1a9480e84349e5ee873b1560"
MODEL_HASH = "adf172562f9e6f3b59ab1c74673ea603f258c21430093c76fa536479839a3075"
RESOURCE = "game/assets/models/rpk.glb"
DESTINATION = Path("game/assets/upstream-weapons/v71369/rpk.glb")


def install(archive, root):
    with archive.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != ARCHIVE_HASH:
            raise ValueError("Archive SHA-256 differs from the v71369 source lock")
        source.seek(0)
        with ZipFile(source) as package:
            model = package.read(RESOURCE)
    if hashlib.sha256(model).hexdigest() != MODEL_HASH:
        raise ValueError("RPK model SHA-256 differs from the v71369 source lock")

    target = root / DESTINATION
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with NamedTemporaryFile(dir=target.parent, delete=False) as staged:
            temp = Path(staged.name)
            staged.write(model)
        temp.replace(target)
    finally:
        if temp is not None:
            with suppress(FileNotFoundError):
                temp.unlink()
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1],
                        help="Path to the checkout or extracted Windows player package")
    args = parser.parse_args()
    try:
        path = install(args.archive, args.root)
    except (OSError, ValueError, KeyError, BadZipFile) as error:
        parser.exit(1, f"{error}\n")
    print(f"{path}  {MODEL_HASH}")
