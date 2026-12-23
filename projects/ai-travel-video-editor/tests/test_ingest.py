from pathlib import Path

from travel_editor.ingest import sha256_file, _verified_copy


def test_verified_copy_preserves_bytes(tmp_path: Path) -> None:
    source = tmp_path / "source.mp4"
    destination = tmp_path / "archive" / "source.mp4"
    source.write_bytes(b"sample-video-bytes")
    digest = _verified_copy(source, destination)
    assert destination.read_bytes() == source.read_bytes()
    assert sha256_file(destination) == digest
    assert source.read_bytes() == b"sample-video-bytes"
