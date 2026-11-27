import uuid
from typing import List, Optional, Dict, Any

from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.dependencies import get_db, get_current_user
from app.schemas.assignment import (
    AssignmentCreate, AssignmentUpdate, AssignmentOut, SaveResponseRequest,
    ExamTakingStateOut, AttemptResultOut
)
from app.services import assignment_service

router = APIRouter(tags=["assignments"])


# ─── Teacher / Admin Assignment Endpoints ─────────────────────────────────────

@router.post("/assignments", response_model=AssignmentOut, status_code=status.HTTP_201_CREATED)
async def create_assignment(
    data: AssignmentCreate,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    if not current_user.has_role("teacher", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ giáo viên được giao bài")
    return await assignment_service.create_assignment(db, data, current_user.id)


@router.get("/assignments")
async def list_assignments(
    class_id: Optional[uuid.UUID] = None,
    session_id: Optional[uuid.UUID] = None,
    role: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    is_admin = current_user.has_role("admin")
    is_teacher_request = False
    if role == "teacher":
        if not (is_admin or current_user.has_role("teacher")):
            raise HTTPException(status_code=403, detail="Bạn không có quyền giáo viên")
        is_teacher_request = True
    elif role == "student":
        is_teacher_request = False
    elif is_admin or current_user.has_role("teacher"):
        is_teacher_request = True

    if is_teacher_request:
        assignments = await assignment_service.list_assignments(
            db, class_id=class_id, user_id=current_user.id, is_admin=is_admin
        )
        if session_id:
            assignments = [a for a in assignments if a.session_id == session_id]
        res = []
        for a in assignments:
            scored_att = [att for att in (a.attempts or []) if att.score is not None]
            avg_score = round(sum(att.score for att in scored_att) / len(scored_att), 1) if scored_att else None
            cls_members = getattr(a.class_, "member_count", 0) if a.class_ else 0

            res.append({
                "id": a.id,
                "name": a.name,
                "assignment_type": "homework" if getattr(a, "assignment_type", None) in ["homework", "assignment"] else "exam",
                "exam_id": a.exam_id,
                "exam_name": a.exam.name if a.exam else "Đề thi",
                "class_id": a.class_id,
                "class_name": a.class_.name if a.class_ else "Lớp học",
                "class_member_count": cls_members,
                "average_score": avg_score,
                "session_id": a.session_id,
                "session_name": getattr(a.session, "name", getattr(a.session, "title", None)) if a.session else None,
                "duration_minutes": a.duration_minutes,
                "start_time": a.start_time,
                "end_time": a.end_time,
                "pass_score": a.pass_score,
                "status": a.status,
                "total_submissions": len(a.attempts or []),
                "created_at": a.created_at,
            })
        return res
    else:
        # Student view
        return await assignment_service.list_student_assignments(db, current_user.id, class_id=class_id)


@router.get("/assignments/{assignment_id}")
async def get_assignment(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    a = await assignment_service.get_assignment(db, assignment_id)
    if not a:
        raise HTTPException(status_code=404, detail="Không tìm thấy đợt kiểm tra")
    return {
        "id": a.id,
        "name": a.name,
        "assignment_type": "homework" if getattr(a, "assignment_type", None) in ["homework", "assignment"] else "exam",
        "exam_id": a.exam_id,
        "exam_name": a.exam.name if a.exam else "Đề thi",
        "class_id": a.class_id,
        "class_name": a.class_.name if a.class_ else "Lớp học",
        "session_id": a.session_id,
        "session_name": getattr(a.session, "name", getattr(a.session, "title", None)) if a.session else None,
        "duration_minutes": a.duration_minutes,
        "start_time": a.start_time,
        "end_time": a.end_time,
        "pass_score": a.pass_score,
        "status": a.status,
        "total_submissions": len(a.attempts or []),
        "created_at": a.created_at,
    }


@router.patch("/assignments/{assignment_id}", response_model=AssignmentOut)
async def update_assignment(
    assignment_id: uuid.UUID,
    data: AssignmentUpdate,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    if not current_user.has_role("teacher", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ giáo viên mới được chỉnh sửa bài kiểm tra")
    updated = await assignment_service.update_assignment(db, assignment_id, data)
    if not updated:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài kiểm tra")
    return updated


@router.delete("/assignments/{assignment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assignment(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    if not current_user.has_role("teacher", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ giáo viên hoặc admin mới được xóa bài kiểm tra")
    success = await assignment_service.delete_assignment(db, assignment_id)
    if not success:
        raise HTTPException(status_code=404, detail="Không tìm thấy bài kiểm tra")


@router.get("/assignments/{assignment_id}/submissions")
async def list_assignment_submissions(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    if not current_user.has_role("teacher", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ giáo viên xem được danh sách bài nộp")
    return await assignment_service.list_assignment_submissions(db, assignment_id)


# ─── Student Exam Taking Endpoints ───────────────────────────────────────────

@router.post("/assignments/{assignment_id}/start", response_model=ExamTakingStateOut)
async def start_exam_taking(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Học sinh bắt đầu hoặc tiếp tục làm bài thi / bài tập"""
    try:
        return await assignment_service.start_or_resume_attempt(db, assignment_id, current_user.id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/assignments/{assignment_id}/retry", response_model=ExamTakingStateOut)
async def retry_assignment_taking(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Học sinh làm lại bài tập (khởi tạo lượt làm bài mới)"""
    try:
        return await assignment_service.start_or_resume_attempt(db, assignment_id, current_user.id, force_new=True)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/attempts/{attempt_id}/state", response_model=ExamTakingStateOut)
async def get_attempt_state(
    attempt_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Lấy trạng thái phòng thi hiện tại của học sinh theo attempt_id"""
    try:
        return await assignment_service.get_attempt_state(db, attempt_id, current_user.id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/attempts/{attempt_id}/responses")
async def save_attempt_response(
    attempt_id: uuid.UUID,
    data: SaveResponseRequest,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Lưu câu trả lời tạm thời của học sinh (Drafting)"""
    success = await assignment_service.save_response(db, attempt_id, data, current_user.id)
    if not success:
        raise HTTPException(status_code=400, detail="Không thể lưu câu trả lời hoặc bài thi đã kết thúc")
    return {"status": "saved"}


BLOCKED_SUBMISSION_EXTENSIONS = {
    "exe", "msi", "dll", "com", "scr", "pif", "cpl", "msc",
    "vbs", "vbe", "jse", "wsf", "wsh", "hta", "reg",
}
MAX_SUBMISSION_FILE_SIZE = 50 * 1024 * 1024  # 50 MB / tệp


@router.post("/attempts/{attempt_id}/questions/{question_id}/upload")
async def upload_essay_attachment(
    attempt_id: uuid.UUID,
    question_id: uuid.UUID,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Tải lên tệp đính kèm bài làm tự luận / thực hành (hỗ trợ đa định dạng, nhiều tệp)"""
    import re
    from sqlalchemy import select
    from app.models.assignment import ExamAttempt

    att_res = await db.execute(select(ExamAttempt).where(ExamAttempt.id == attempt_id))
    attempt = att_res.scalar_one_or_none()
    if attempt:
        if attempt.user_id != current_user.id and not current_user.has_role("admin"):
            raise HTTPException(status_code=403, detail="Bạn không có quyền tải tệp cho lượt làm bài này.")
        if attempt.status != "in_progress":
            raise HTTPException(status_code=400, detail="Bài làm đã nộp, không thể thêm tệp đính kèm.")

    filename = Path(file.filename or "attachment").name or "attachment"
    raw_ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    ext = re.sub(r"[^a-z0-9]", "", raw_ext)
    if ext and ext in BLOCKED_SUBMISSION_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Định dạng .{ext} không được phép tải lên vì lý do bảo mật.",
        )

    content = await file.read()
    if len(content) > MAX_SUBMISSION_FILE_SIZE:
        raise HTTPException(status_code=400, detail="Dung lượng mỗi tệp không được vượt quá 50MB.")

    # Storage path: uploads/submissions/<attempt_id>/
    upload_dir = Path(__file__).parent.parent.parent.parent / "uploads" / "submissions" / str(attempt_id)
    upload_dir.mkdir(parents=True, exist_ok=True)

    suffix = f".{ext}" if ext else ""
    safe_name = f"{question_id}_{uuid.uuid4().hex[:8]}{suffix}"
    target_path = upload_dir / safe_name
    with open(target_path, "wb") as f:
        f.write(content)

    file_url = f"/api/v1/uploads/submissions/{attempt_id}/{safe_name}"

    return {
        "file_url": file_url,
        "file_name": filename,
        "file_size": len(content),
        "file_type": ext or "file",
    }


@router.delete("/attempts/{attempt_id}/attachments", status_code=status.HTTP_204_NO_CONTENT)
async def delete_essay_attachment(
    attempt_id: uuid.UUID,
    file_url: str,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Xóa tệp nháp đã tải lên khi học sinh gỡ bỏ tệp trước lúc nộp bài"""
    from sqlalchemy import select
    from app.models.assignment import ExamAttempt

    att_res = await db.execute(select(ExamAttempt).where(ExamAttempt.id == attempt_id))
    attempt = att_res.scalar_one_or_none()
    if attempt:
        if attempt.user_id != current_user.id and not current_user.has_role("admin"):
            raise HTTPException(status_code=403, detail="Không có quyền xóa tệp này.")
        if attempt.status != "in_progress":
            raise HTTPException(status_code=400, detail="Bài làm đã nộp, không thể xóa tệp.")

    safe_filename = Path(file_url.split("?")[0]).name
    if not safe_filename:
        return

    upload_dir = (Path(__file__).parent.parent.parent.parent / "uploads" / "submissions" / str(attempt_id)).resolve()
    target_path = (upload_dir / safe_filename).resolve()
    if str(target_path).startswith(str(upload_dir)) and target_path.is_file():
        try:
            target_path.unlink(missing_ok=True)
        except Exception:
            pass



@router.post("/attempts/{attempt_id}/submit", response_model=AttemptResultOut)
async def submit_exam_attempt(
    attempt_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Học sinh nộp bài và kích hoạt bộ chấm tự động (Auto-grading Engine)"""
    try:
        return await assignment_service.submit_and_grade_attempt(db, attempt_id, current_user.id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/attempts/{attempt_id}/result", response_model=AttemptResultOut)
async def get_attempt_result(
    attempt_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Xem kết quả và lời giải chi tiết của bài thi"""
    try:
        return await assignment_service.get_attempt_result(db, attempt_id, current_user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/student/history")
async def get_student_history(
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Lấy toàn bộ lịch sử các bài kiểm tra đã làm của học sinh"""
    from app.models.assignment import ExamAttempt, Assignment
    from app.models.exam import Exam
    from app.models.class_ import Class
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload

    stmt = (
        select(ExamAttempt)
        .join(Assignment, ExamAttempt.assignment_id == Assignment.id)
        .options(
            selectinload(ExamAttempt.assignment).selectinload(Assignment.exam),
            selectinload(ExamAttempt.assignment).selectinload(Assignment.class_),
        )
        .where(ExamAttempt.user_id == current_user.id)
        .order_by(ExamAttempt.start_time.desc())
    )
    res = await db.execute(stmt)
    attempts = res.scalars().all()

    return [
        {
            "id": str(att.id),
            "assignment_id": str(att.assignment_id),
            "assignment_name": att.assignment.name if att.assignment else "Bài kiểm tra",
            "exam_name": att.assignment.exam.name if att.assignment and att.assignment.exam else "Đề thi",
            "class_name": att.assignment.class_.name if att.assignment and att.assignment.class_ else "Lớp học",
            "start_time": att.start_time,
            "submitted_at": att.submitted_at,
            "status": att.status,
            "score": att.score,
            "max_score": att.max_score,
            "is_passed": att.is_passed,
        }
        for att in attempts
    ]


@router.get("/assignments/{assignment_id}/instances")
async def get_assignment_instances_endpoint(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Giáo viên xem danh sách các đề thi ngẫu nhiên đã cấp cho học sinh trong đợt kiểm tra"""
    if not current_user.has_role("teacher", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ giáo viên xem được danh sách đề học sinh")
    from app.services import random_exam_service
    return await random_exam_service.list_exam_instances(db, assignment_id=assignment_id)


@router.post("/assignments/{assignment_id}/pre-generate-instances")
async def pre_generate_assignment_instances(
    assignment_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user = Depends(get_current_user),
):
    """Giáo viên sinh trước đề thi độc lập cho toàn bộ học sinh trong lớp"""
    if not current_user.has_role("teacher", "admin"):
        raise HTTPException(status_code=403, detail="Chỉ giáo viên được thực hiện thao tác này")
    from app.models.assignment import Assignment
    from app.models.class_ import ClassMember
    from app.services import random_exam_service
    from sqlalchemy import select

    assignment = await db.get(Assignment, assignment_id)
    if not assignment:
        raise HTTPException(status_code=404, detail="Không tìm thấy đợt kiểm tra")

    # Get class members
    cm_stmt = select(ClassMember.user_id).where(ClassMember.class_id == assignment.class_id)
    cm_res = await db.execute(cm_stmt)
    student_ids = cm_res.scalars().all()

    if not student_ids:
        raise HTTPException(status_code=400, detail="Lớp học chưa có học sinh nào để sinh đề.")

    generated = []
    errors = []
    for sid in student_ids:
        try:
            inst = await random_exam_service.generate_student_exam_instance(
                db=db,
                exam_id=assignment.exam_id,
                user_id=sid,
                assignment_id=assignment.id,
                attempt_number=1,
            )
            generated.append(inst.instance_code)
        except Exception as e:
            errors.append(str(e))

    if errors and not generated:
        raise HTTPException(status_code=400, detail=errors[0])

    return {
        "message": f"Đã sinh thành công {len(generated)}/{len(student_ids)} đề thi cho học sinh.",
        "generated_count": len(generated),
        "total_students": len(student_ids),
        "errors": errors,
    }

