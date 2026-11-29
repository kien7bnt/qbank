from __future__ import annotations
import re
from pathlib import Path
from fastapi import HTTPException

BLOCKED_EXECUTABLE_EXTENSIONS = {
    "exe", "msi", "dll", "com", "scr", "pif", "cpl", "msc",
    "vbs", "vbe", "jse", "wsf", "wsh", "hta", "reg",
}


def validate_safe_extension(filename: str, max_len: int = 50) -> tuple[str, str]:
    """
    Chuẩn hóa tên tệp an toàn và kiểm tra không thuộc nhóm tệp thực thi nguy hiểm.
    Trả về (safe_filename, normalized_ext).
    """
    clean_name = Path(filename or "file").name or "file"
    raw_ext = clean_name.rsplit(".", 1)[-1].lower() if "." in clean_name else ""
    ext = re.sub(r"[^a-z0-9]", "", raw_ext)[:max_len]
    if ext and ext in BLOCKED_EXECUTABLE_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Định dạng .{ext} không được phép tải lên vì lý do bảo mật.",
        )
    return clean_name, ext
