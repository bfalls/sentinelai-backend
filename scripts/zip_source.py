"""Package deployable working-tree files without Git-ignored local data."""

from datetime import datetime
import os
from pathlib import Path
from subprocess import check_output
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]


def git_paths(*args: str) -> set[str]:
    output = check_output(["git", "ls-files", "-z", *args], cwd=ROOT)
    return {os.fsdecode(path) for path in output.split(b"\0") if path}


def main() -> None:
    files = git_paths("--cached", "--others", "--exclude-standard")
    ignored = git_paths("--cached", "--ignored", "--exclude-standard")
    timestamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    name = f"sentinel-backend-src-{timestamp}.zip"

    with ZipFile(ROOT / name, "x", compression=ZIP_DEFLATED) as archive:
        for filename in sorted(files - ignored - {".gitignore", ".gitattributes"}):
            path = ROOT / filename
            if path.name.startswith(".env.") and path.name != ".env.example":
                continue
            if path.is_file() and not path.is_symlink():
                archive.write(path, filename)

    print(f"./{name}")


if __name__ == "__main__":
    main()
