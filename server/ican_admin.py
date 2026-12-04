"""Tra cứu học viên / lớp học trên Admin ICL (admin.icanwork.vn) — chỉ ĐỌC.

Đăng nhập: POST https://auth.icanwork.vn/api/v1/admin/login {username, password}
  → data.access_token + data.expires_in (giây). Không có refresh token → hết hạn thì đăng nhập lại.
Dữ liệu: https://api.icanwork.vn/admin/v1/... với header Authorization: Bearer <token>.

Tài khoản lấy từ env ICAN_ADMIN_USER / ICAN_ADMIN_PASS (không bao giờ để trong code — repo public).
Token chỉ giữ trong bộ nhớ.

Chạy thử từ máy (in ra CẤU TRÚC dữ liệu, không in giá trị):
    python -m server.ican_admin shape <từ khoá>
"""
import calendar
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

AUTH = "https://auth.icanwork.vn"
API = "https://api.icanwork.vn/admin/v1"
CORE = "https://api.icanwork.vn/api/v1"  # một số API admin (đơn nghỉ GV…) nằm ở base này
LANG = 2  # tiếng Việt
UA = "Mozilla/5.0 (ctv-portal)"

_lock = threading.Lock()
_tok = {"value": "", "exp": 0.0}


class IcanError(Exception):
    pass


def configured() -> bool:
    return bool(os.environ.get("ICAN_ADMIN_USER") and os.environ.get("ICAN_ADMIN_PASS"))


def _http(method: str, url: str, body=None, token: str = "", timeout: int = 20):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Accept", "application/json")
    req.add_header("User-Agent", UA)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8", "replace") or "null")
    except urllib.error.HTTPError as e:
        try:
            j = json.loads(e.read().decode("utf-8", "replace") or "null")
        except Exception:
            j = None
        return e.code, j
    except (urllib.error.URLError, TimeoutError) as e:
        raise IcanError(f"Không kết nối được Admin ICL: {getattr(e, 'reason', e)}")


def _login() -> str:
    user, pw = os.environ.get("ICAN_ADMIN_USER", ""), os.environ.get("ICAN_ADMIN_PASS", "")
    if not (user and pw):
        raise IcanError("Chưa cấu hình tài khoản Admin ICL (ICAN_ADMIN_USER / ICAN_ADMIN_PASS).")
    st, j = _http("POST", AUTH + "/api/v1/admin/login", {"username": user, "password": pw})
    d = (j or {}).get("data") or {}
    if st != 200 or not d.get("access_token"):
        msg = (j or {}).get("message") or f"HTTP {st}"
        raise IcanError(f"Đăng nhập Admin ICL thất bại: {msg}")
    _tok["value"] = d["access_token"]
    # trừ hao 5 phút để không dùng token sát giờ hết hạn
    _tok["exp"] = time.time() + max(60, int(d.get("expires_in") or 3600) - 300)
    return _tok["value"]


def _token(force: bool = False) -> str:
    with _lock:
        if force or not _tok["value"] or time.time() >= _tok["exp"]:
            return _login()
        return _tok["value"]


def get(path: str, params: dict | None = None, base: str = API):
    """GET API admin; tự đăng nhập lại 1 lần nếu token bị từ chối. Trả về phần `data`."""
    q = {k: v for k, v in (params or {}).items() if v not in (None, "")}
    q["lang_id"] = LANG
    url = base + path + "?" + urllib.parse.urlencode(q)
    st, j = _http("GET", url, token=_token())
    if st in (401, 403):
        st, j = _http("GET", url, token=_token(force=True))
    if st != 200:
        msg = (j or {}).get("message") if isinstance(j, dict) else None
        raise IcanError(f"Admin ICL trả lỗi {st}: {msg or path}")
    return j.get("data") if isinstance(j, dict) and "data" in j else j


# ---- các hàm tra cứu ---------------------------------------------------------

def search_users(keyword: str, page: int = 1, per_page: int = 20):
    return get("/admin/users/search", {"keyword": keyword, "page": page, "per_page": per_page})


def student_detail(user_id: int):
    return get("/admin/student-data/detail", {"user_id": user_id})


def lessons(params: dict):
    return get("/admin/lessons/search", params)


def group_classes(params: dict):
    return get("/admin/group-classes/search", {"type": 2, "include_joined_students": "true", **params})


def group_class_detail(class_id: int):
    return get("/admin/group-classes/detail", {"id": class_id})


def diaries(user_id: int):
    return get(f"/admin/student-diaries/student/{user_id}")


# ---- gom dữ liệu cho trang "Tra cứu HV" ------------------------------------
# Giờ trong API là UTC → đổi sang giờ VN. Trạng thái: buổi 1-1 và lớp 1-N dùng 2 bộ mã khác nhau.
LESSON_STATUS = {1: "Chưa lên lịch", 2: "Đã lên lịch", 3: "Hoàn thành", 4: "Đã huỷ"}
GROUP_STATUS = {-1: "Chưa lên lịch", 0: "Chờ giáo viên", 1: "Đã lên lịch", 2: "Hoàn thành", 3: "Đã huỷ"}
VN = 7 * 3600
_cache: dict = {}
CACHE_TTL = 60


def normalize_query(q: str) -> str:
    """SĐT: Admin ICL chỉ tìm được theo 9 số cuối (bỏ 0 / +84 / 84 đầu, bỏ dấu cách, chấm)."""
    q = (q or "").strip()
    d = "".join(c for c in q if c.isdigit())
    if d and not any(c.isalpha() or c == "@" for c in q) and len(d) >= 9 and (
            q.lstrip().startswith(("0", "+84", "84")) or len(d) in (9, 10)):
        return d[-9:]
    return q


def vn_time(s: str | None) -> str:
    """'2026-02-24 12:45:00' hoặc '2026-02-24T12:45:00Z' (UTC) → '2026-02-24 19:45' giờ VN."""
    if not s:
        return ""
    try:
        t = time.strptime(s.replace("T", " ")[:19], "%Y-%m-%d %H:%M:%S")
        return time.strftime("%Y-%m-%d %H:%M", time.gmtime(calendar.timegm(t) + VN))
    except ValueError:
        return s


def _now_vn() -> str:
    return time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN))


def _utc(vn: str) -> str:
    """'2026-12-04 19:45' giờ VN → '2026-12-04 12:45:00' UTC (tham số cho API)."""
    t = time.strptime(vn[:16], "%Y-%m-%d %H:%M")
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(calendar.timegm(t) - VN))


def _name(u: dict) -> str:
    return " ".join(x for x in (u.get("user_last_name"), u.get("user_first_name")) if x).strip()


def lookup(q: str) -> list:
    q = normalize_query(q)
    if len(q) < 3:
        raise IcanError("Nhập ít nhất 3 ký tự (mã HV, email, ID hoặc SĐT).")
    if q.isdigit() and len(q) == 9:
        # SĐT: ICL lưu lẫn 2 kiểu (9 số cuối / có số 0 đầu) → tìm cả 2 rồi gộp, bỏ trùng
        users, seen = [], set()
        for kw in (q, "0" + q):
            for u in (search_users(kw, per_page=20) or {}).get("users") or []:
                if u.get("user_id") not in seen:
                    seen.add(u.get("user_id"))
                    users.append(u)
    else:
        users = (search_users(q, per_page=20) or {}).get("users") or []
    return [{
        "user_id": u.get("user_id"), "username": u.get("user_username") or "", "name": _name(u),
        "email": u.get("user_email") or "", "source": u.get("user_source") or "",
        "active": bool(u.get("user_active")), "is_teacher": bool(u.get("user_is_teacher")),
        "is_parent": bool(u.get("user_is_parent")), "created": vn_time(u.get("user_created")),
        "lastseen": vn_time(u.get("user_lastseen")),
    } for u in users]


LEAVE_STATUS = {1: "GV xin nghỉ – chờ duyệt", 2: "GV nghỉ – đã duyệt (tự động)", 3: "GV nghỉ – đã duyệt", 4: "Đơn nghỉ bị từ chối"}
DOW = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"]


def _group_classes_of(uid: int) -> tuple[list, list]:
    """Các lớp 1-N của HV + danh sách buổi (chỉ buổi HV có tên)."""
    found = (group_classes({"student_id": uid, "page": 1, "per_page": 20}) or {}).get("groupClasses") or []
    classes, sessions = [], []
    for g in found:
        try:
            det = (group_class_detail(g["grpcls_id"]) or {}).get("groupClass") or g
        except IcanError:
            det = g
        subject = ((det.get("subject") or {}).get("tlang_identifier")) or ""
        n = 0
        for c in det.get("children") or []:
            if not any(s.get("user_id") == uid for s in c.get("joined_students") or []):
                continue
            n += 1
            st = c.get("grpcls_status")
            sessions.append({
                "kind": "1-N", "id": c.get("grpcls_id"), "class_id": det.get("grpcls_id"),
                "title": det.get("grpcls_title") or "", "sub": c.get("grpcls_title") or "", "subject": subject,
                "start": vn_time(c.get("grpcls_start_datetime")), "end": vn_time(c.get("grpcls_end_datetime")),
                "status": st, "status_text": GROUP_STATUS.get(st, str(st)), "trial": False,
                "teacher": c.get("teacher_name") or det.get("teacher_name") or "",
                "teacher_id": c.get("grpcls_teacher_id") or det.get("grpcls_teacher_id"),
            })
        _recover_unscheduled(det.get("grpcls_id"), [x for x in sessions if x["class_id"] == det.get("grpcls_id")])
        classes.append({
            "id": det.get("grpcls_id"), "title": det.get("grpcls_title") or "", "subject": subject,
            "start": vn_time(det.get("grpcls_start_datetime")), "end": vn_time(det.get("grpcls_end_datetime")),
            "status_text": GROUP_STATUS.get(det.get("grpcls_status"), str(det.get("grpcls_status"))),
            "teacher": det.get("teacher_name") or "", "students": det.get("joined_students_count") or 0,
            "my_sessions": n,
        })
    return classes, sessions


def _recover_unscheduled(class_id, sessions: list):
    """Buổi 1-N bị gỡ lịch (VD vì GV nghỉ) mất ngày giờ → lấy ngày giờ + GV cuối cùng từ lịch sử thao tác của lớp."""
    lost = {x["id"]: x for x in sessions if not x["start"]}
    if not lost or not class_id:
        return
    try:
        logs = get("/admin/group-classes/audit-logs", {"package_id": class_id, "page": 1, "per_page": 100})
    except IcanError:
        return
    logs = logs if isinstance(logs, list) else []
    for lg in sorted(logs, key=lambda x: x.get("action_at") or ""):
        for r in (lg.get("after_snapshot") or {}).get("rows") or []:
            x = lost.get(r.get("session_id"))
            if x and r.get("new_start_datetime"):
                x["start"], x["end"] = vn_time(r["new_start_datetime"]), vn_time(r.get("new_end_datetime"))
                if r.get("new_teacher_id"):
                    x["teacher_id"] = r["new_teacher_id"]
                x["moved"] = True


TERM_STATUS = {0: "Nháp", 1: "Chờ duyệt", 2: "Đang xem xét", 3: "Đã xem xét", 4: "Đã duyệt", 5: "Đã huỷ", 6: "Từ chối", 7: "Hoàn tất"}


def _ts(days: float) -> str:
    return time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN + days * 86400))


ACTIVE = ("Đã lên lịch", "Chưa lên lịch", "Chờ giáo viên")


def _wd(day: str) -> int:
    return time.strptime(day, "%Y-%m-%d").tm_wday


def _add_days(day: str, n: int) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(calendar.timegm(time.strptime(day, "%Y-%m-%d")) + n * 86400))


def _patterns(sessions: list) -> list:
    """Lịch cố định: (thứ, giờ, loại, lớp/môn) lặp lại ≥ 2 lần. Mỗi mẫu nhớ ngày đầu/cuối + GV theo từng buổi."""
    pats = {}
    for x in sessions:
        if not x["start"] or x["status_text"] == "Đã huỷ":
            continue
        day = x["start"][:10]
        key = (_wd(day), x["start"][11:16], x["kind"], x["title"] if x["kind"] == "1-N" else x["subject"])
        p = pats.setdefault(key, {"wd": key[0], "start": key[1], "end": (x["end"] or "")[11:16], "kind": key[2],
                                  "title": key[3], "days": {}})
        p["days"][day] = x
    return [p for p in pats.values() if len(p["days"]) >= 2]


def _gaps(sessions: list, pats: list, lo: str, hi: str) -> list:
    """Ngày đáng lẽ có buổi theo lịch cố định nhưng không có buổi nào của lớp/môn đó (bị gỡ lịch, GV nghỉ…)."""
    have = {(x["start"][:10], x["kind"], x["title"] if x["kind"] == "1-N" else x["subject"])
            for x in sessions if x["start"] and x["status_text"] != "Đã huỷ"}
    out = []
    for p in pats:
        days = sorted(p["days"])
        first, last = days[0], days[-1]
        d = first
        while d <= last:
            if lo[:10] <= d <= hi[:10] and (d, p["kind"], p["title"]) not in have:
                near = min(days, key=lambda k: abs(calendar.timegm(time.strptime(k, "%Y-%m-%d")) - calendar.timegm(time.strptime(d, "%Y-%m-%d"))))
                ref = p["days"][near]
                out.append({"kind": p["kind"], "id": f"gap-{d}-{p['start']}", "gap": True, "title": ref["title"], "sub": "",
                            "subject": ref["subject"], "start": f"{d} {p['start']}", "end": f"{d} {p['end']}",
                            "status": None, "status_text": "Không có buổi", "trial": False,
                            "teacher": ref["teacher"], "teacher_id": ref.get("teacher_id"), "order_id": ref.get("order_id")})
            d = _add_days(d, 7)
    return out


def _leaves_and_terms(sessions: list, gaps: list) -> tuple[dict, list]:
    """Đơn nghỉ GV: KHÔNG dựa vào danh sách "buổi bị ảnh hưởng" của ICL (có lúc thiếu) — lấy đơn nghỉ của từng GV
    rồi đối chiếu khoảng ngày nghỉ với mọi buổi (và ngày trống theo lịch cố định) của chính GV đó.
    Kèm đơn dừng hợp tác của các GV đó. Trả về ({(kind, id): info}, terminations)."""
    lo, hi = _ts(-14), _ts(45)
    items = [x for x in sessions + gaps if x["start"] and lo <= x["start"] <= hi and (x["status_text"] in ACTIVE or x.get("moved") or x.get("gap"))]
    tids = []
    for x in sorted(items, key=lambda x: x["start"]):
        if x.get("teacher_id") and x["teacher_id"] not in tids:
            tids.append(x["teacher_id"])
    tids = tids[:15]
    if not tids:
        return {}, []

    def requests(tid):
        try:
            d = get("/admin/teacher-leave-requests", {"teacher_id": tid, "page": 1, "per_page": 30}, base=CORE)
            return [x for x in ((d or {}).get("data") or []) if x.get("teacher_id") == tid] if isinstance(d, dict) else []
        except IcanError:
            return []

    def terms(tid):
        try:
            d = get("/teacher-terminations", {"keyword": tid, "page": 1, "per_page": 20})
            return [x for x in (d or []) if isinstance(x, dict) and x.get("teacher_id") == tid]
        except IcanError:
            return []

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=8) as ex:
        rres = list(ex.map(requests, tids))
        tres = list(ex.map(terms, tids))
    lv = {}
    for tid, rows in zip(tids, rres):
        for r in rows:
            if r.get("status") == 4:      # đơn bị từ chối → GV vẫn dạy
                continue
            d1, d2 = vn_time(r.get("start_date"))[:10], vn_time(r.get("end_date"))[:10]
            if not d1:
                continue
            for x in items:
                if x.get("teacher_id") == tid and d1 <= x["start"][:10] <= (d2 or d1):
                    lv[(x["kind"], x["id"])] = {
                        "status": r.get("status"), "label": LEAVE_STATUS.get(r.get("status"), "GV xin nghỉ"),
                        "teacher": ((r.get("teacher") or {}).get("name")) or x.get("teacher") or "",
                        "from": d1, "to": d2 or d1, "days": r.get("total_days"), "reason": (r.get("reason") or "")[:200],
                        "request_id": r.get("id"), "created": vn_time(r.get("created_at")),
                    }
    tm = []
    cutoff = _ts(-30)[:10]
    for rows in tres:
        for x in rows:
            if x.get("status") in (5, 6):
                continue
            day = vn_time(x.get("termination_date"))[:10]
            if day and day < cutoff:
                continue
            tm.append({
                "teacher_id": x.get("teacher_id"),
                "teacher": " ".join(v for v in (x.get("teacher_first_name"), x.get("teacher_last_name")) if v).strip(),
                "date": day, "status": x.get("status"), "status_text": TERM_STATUS.get(x.get("status"), str(x.get("status"))),
                "products": ", ".join(x.get("product") or []), "reason": x.get("reason") or "",
            })
    return lv, tm


def _weekly(sessions: list) -> list:
    """Lịch cố định theo tuần: gom các buổi (đã lên lịch, 4 tuần tới; nếu không có thì 4 tuần gần nhất) theo thứ + giờ."""
    now = _now_vn()
    hi = time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN + 28 * 86400))
    lo = time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN - 28 * 86400))
    pick = [s for s in sessions if s["status_text"] == "Đã lên lịch" and now <= s["start"] <= hi]
    based = "4 tuần tới"
    if not pick:
        pick = [s for s in sessions if s["status_text"] in ("Hoàn thành", "Đã lên lịch") and lo <= s["start"] <= now]
        based = "4 tuần gần nhất"
    slots = {}
    for s in pick:
        wd = time.strptime(s["start"][:10], "%Y-%m-%d").tm_wday
        key = (wd, s["start"][11:16], s["end"][11:16], s["kind"], s["title"] if s["kind"] == "1-N" else s["subject"])
        e = slots.setdefault(key, {"dow": DOW[wd], "wd": wd, "start": key[1], "end": key[2], "kind": s["kind"],
                                   "title": key[4], "teachers": set(), "count": 0})
        e["count"] += 1
        if s["teacher"]:
            e["teachers"].add(s["teacher"])
    res = sorted(slots.values(), key=lambda e: (e["wd"], e["start"]))
    for e in res:
        e["teachers"] = ", ".join(sorted(e["teachers"]))
        e["based"] = based
    return res


def _uname(u: dict) -> str:
    return " ".join(v for v in (u.get("user_last_name"), u.get("user_first_name")) if v).strip() or u.get("user_username") or ""


def class_search(q: str) -> list:
    """Tìm lớp 1-N theo mã lớp (gõ một phần cũng được, VD FD9-1138 hoặc 000096)."""
    q = (q or "").strip()
    if not q:
        return []
    d = group_classes({"keyword": q, "page": 1, "per_page": 30}) or {}
    return [{
        "id": g.get("grpcls_id"), "title": g.get("grpcls_title") or "",
        "subject": ((g.get("subject") or {}).get("tlang_identifier")) or "",
        "status_text": GROUP_STATUS.get(g.get("grpcls_status"), str(g.get("grpcls_status"))),
        "start": vn_time(g.get("grpcls_start_datetime")), "end": vn_time(g.get("grpcls_end_datetime")),
        "students": g.get("joined_students_count") or 0, "seats": g.get("grpcls_total_seats") or 0,
        "sessions": g.get("children_count") or 0,
    } for g in d.get("groupClasses") or []]


_ccache: dict = {}


def class_info(cid: int) -> dict:
    """Thông tin lớp 1-N: lịch cố định, từng buổi (GV, trạng thái, sĩ số), HV trong lớp, GV dạy + đơn nghỉ / dừng hợp tác."""
    hit = _ccache.get(cid)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]
    det = (group_class_detail(cid) or {}).get("groupClass")
    if not det:
        raise IcanError("Không tìm thấy lớp")
    subject = ((det.get("subject") or {}).get("tlang_identifier")) or ""
    tname = {}
    sessions, joined = [], {}
    for c in det.get("children") or []:
        if c.get("grpcls_teacher_id") and c.get("teacher_name"):
            tname[c["grpcls_teacher_id"]] = c["teacher_name"]
        st = c.get("grpcls_status")
        js = c.get("joined_students") or []
        x = {
            "kind": "1-N", "id": c.get("grpcls_id"), "class_id": cid, "title": det.get("grpcls_title") or "",
            "sub": c.get("grpcls_title") or "", "subject": subject,
            "start": vn_time(c.get("grpcls_start_datetime")), "end": vn_time(c.get("grpcls_end_datetime")),
            "status": st, "status_text": GROUP_STATUS.get(st, str(st)), "trial": False,
            "teacher": c.get("teacher_name") or "", "teacher_id": c.get("grpcls_teacher_id"),
            "joined": len(js), "deleted": bool(c.get("grpcls_deleted_at")),
            "delete_reason": c.get("grpcls_delete_reason_note") or c.get("grpcls_delete_reason_code") or "",
        }
        sessions.append(x)
        for u in js:
            j = joined.setdefault(u.get("user_id"), {"total": 0, "done": 0, "upcoming": 0})
            j["total"] += 1
            j["done"] += st == 2
            j["upcoming"] += st in (0, 1)
    _recover_unscheduled(cid, sessions)
    for x in sessions:
        if not x["teacher"] and x.get("teacher_id"):
            x["teacher"] = tname.get(x["teacher_id"], "")
    leaves, terms = _leaves_and_terms(sessions, [])
    term_of = {}
    for t in terms:
        if t["date"] and (t["teacher_id"] not in term_of or t["date"] < term_of[t["teacher_id"]]["date"]):
            term_of[t["teacher_id"]] = t
    for x in sessions:
        x["leave"] = leaves.get((x["kind"], x["id"]))
        t = term_of.get(x.get("teacher_id"))
        x["term"] = t if t and x["start"] and x["start"][:10] >= t["date"] and x["status_text"] in ACTIVE else None
    # HV xin nghỉ buổi nào (đơn nghỉ HV tự tạo trên ICL) — ICL vẫn giữ HV trong danh sách buổi nên phải tra riêng
    names = {u.get("user_id"): _uname(u) for u in det.get("joined_students") or []}
    by_id = {x["id"]: x for x in sessions}
    off_count = {}
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=6) as ex:
        res = list(ex.map(_learner_leaves, list(names)[:30]))
    for uid, reqs in zip(list(names)[:30], res):
        for r in reqs:
            for ss in r["sessions"]:
                x = by_id.get(ss["id"]) if ss["kind"] == "1-N" else None
                if x is not None and ss["ok"]:
                    x.setdefault("hv_off", []).append({"user_id": uid, "name": names.get(uid, ""), "comment": r["comment"][:120],
                                                       "created": r["created"]})
                    off_count[uid] = off_count.get(uid, 0) + 1
    sessions.sort(key=lambda r: r["start"] or "9999")
    now = _now_vn()
    students = []
    for u in det.get("joined_students") or []:
        j = joined.get(u.get("user_id"), {"total": 0, "done": 0, "upcoming": 0})
        students.append({"user_id": u.get("user_id"), "username": u.get("user_username") or "", "name": _uname(u),
                         "email": u.get("user_email") or "", "off": off_count.get(u.get("user_id"), 0), **j})
    unpaid = [{"user_id": u.get("user_id"), "username": u.get("user_username") or "", "name": _uname(u)}
              for u in det.get("unpaid_students") or [] if isinstance(u, dict)]
    weekly = [{
        "dow": DOW[(int(w.get("day_of_week_local") or w.get("day_of_week") or 1) - 1) % 7],
        "wd": (int(w.get("day_of_week_local") or w.get("day_of_week") or 1) - 1) % 7,
        "start": w.get("start_time_local") or w.get("start_time") or "", "end": w.get("end_time_local") or w.get("end_time") or "",
        "teacher_id": w.get("teacher_id"), "teacher": tname.get(w.get("teacher_id"), ""),
    } for w in det.get("schedules") or []]
    if not weekly:
        # lớp chưa gán GV thường chưa có "schedules" → suy ra lịch tuần từ các buổi (giống mục "Lịch trong tuần" trên Admin ICL)
        slots = {}
        for x in sessions:
            if not x["start"] or x["status_text"] == "Đã huỷ" or x["deleted"]:
                continue
            wd = time.strptime(x["start"][:10], "%Y-%m-%d").tm_wday
            k = (wd, x["start"][11:16], (x["end"] or "")[11:16])
            e = slots.setdefault(k, {"dow": DOW[wd], "wd": wd, "start": k[1], "end": k[2], "teacher_id": None, "teachers": set(), "n": 0})
            e["n"] += 1
            if x["teacher"]:
                e["teachers"].add(x["teacher"])
        need = 2 if len(sessions) >= 6 else 1
        for e in slots.values():
            if e["n"] >= need:
                weekly.append({"dow": e["dow"], "wd": e["wd"], "start": e["start"], "end": e["end"], "teacher_id": None,
                               "teacher": ", ".join(sorted(e["teachers"])), "derived": True})
    weekly.sort(key=lambda w: (w["wd"], w["start"]))
    teachers = {}
    for x in sessions:
        if not x.get("teacher_id"):
            continue
        t = teachers.setdefault(x["teacher_id"], {"teacher_id": x["teacher_id"], "name": x["teacher"], "total": 0, "done": 0,
                                                 "upcoming": 0, "first": "", "last": "", "next": ""})
        t["total"] += 1
        t["done"] += x["status"] == 2
        if x["status_text"] in ACTIVE and x["start"] and x["start"] >= now:
            t["upcoming"] += 1
            t["next"] = t["next"] or x["start"]
        if x["start"]:
            t["first"] = t["first"] or x["start"]
            t["last"] = x["start"]
    for t in teachers.values():
        t["term"] = term_of.get(t["teacher_id"])
        t["in_schedule"] = any(w["teacher_id"] == t["teacher_id"] for w in weekly)
    out = {
        "info": {
            "id": cid, "title": det.get("grpcls_title") or "", "subject": subject,
            "status_text": GROUP_STATUS.get(det.get("grpcls_status"), str(det.get("grpcls_status"))),
            "start": vn_time(det.get("grpcls_start_datetime")), "end": vn_time(det.get("grpcls_end_datetime")),
            "seats": det.get("grpcls_total_seats") or 0, "booked": det.get("grpcls_booked_seats") or 0,
            "students": det.get("joined_students_count") or len(students), "duration": det.get("grpcls_duration"),
            "sessions": len(sessions), "done": sum(1 for x in sessions if x["status"] == 2),
            "needs_cover": (det.get("assign_summary") or {}).get("needs_cover_count") or 0,
            "upcoming": sum(1 for x in sessions if x["status_text"] in ("Đã lên lịch", "Chờ giáo viên") and x["start"] and x["start"] >= now),
            "unscheduled": sum(1 for x in sessions if x["status_text"] == "Chưa lên lịch"),
            "waiting": sum(1 for x in sessions if x["status_text"] == "Chờ giáo viên"),
            "cancelled": sum(1 for x in sessions if x["status_text"] == "Đã huỷ"),
            "next": next((x["start"] for x in sessions if x["status_text"] in ("Đã lên lịch", "Chờ giáo viên") and x["start"] and x["start"] >= now), ""),
        },
        "weekly": weekly, "sessions": sessions, "students": students, "unpaid": unpaid,
        "teachers": sorted(teachers.values(), key=lambda t: (-(t["upcoming"] > 0), t["last"]), reverse=False),
        "terminations": terms, "now": now,
        "fetched_at": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN)),
    }
    _ccache[cid] = (time.time(), out)
    return out


LL_STATUS = {1: "Chờ xử lý", 2: "Đã xử lý", 3: "Từ chối", 4: "Đã huỷ"}


def _learner_leaves(uid: int) -> list:
    """Đơn xin nghỉ HV tự tạo trên ICL (Admin ICL → Đơn nghỉ phép học viên), kèm các buổi bị gỡ do đơn.
    Chỉ lấy chi tiết các đơn tạo trong ~90 ngày gần đây (tối đa 20 đơn)."""
    try:
        rows = get("/admin/learner-leave-requests", {"learner_id": uid, "page": 1, "per_page": 100}, base=CORE) or []
    except IcanError:
        return []
    rows = [r for r in rows if isinstance(r, dict) and r.get("learner_id") == uid]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    cutoff = _utc(_ts(-90))[:10]
    recent = [r for r in rows if (r.get("created_at") or "")[:10] >= cutoff][:20]

    def det(r):
        try:
            return get(f"/admin/learner-leave-requests/{r['leave_request_id']}", {}, base=CORE) or {}
        except IcanError:
            return {}

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=6) as ex:
        dets = list(ex.map(det, recent))
    out = []
    for r, d in zip(recent, dets):
        ss = []
        for x in d.get("sessions") or []:
            snap = x.get("snapshot") or {}
            ss.append({
                "kind": "1-N" if x.get("session_type") == "groupclass" else "1-1", "id": x.get("session_id"),
                "title": x.get("session_title") or x.get("subject_name") or "", "subject": x.get("subject_name") or "",
                "start": vn_time(x.get("session_start_at")), "action": x.get("action") or "",
                "ok": bool(x.get("is_valid")) and not x.get("error_message"), "error": x.get("error_message") or "",
                "teacher_id": snap.get("teacher_id"), "order_id": snap.get("order_id"),
            })
        out.append({
            "id": r.get("leave_request_id"), "created": vn_time(r.get("created_at")), "comment": r.get("comment") or "",
            "status": r.get("status"), "status_text": LL_STATUS.get(r.get("status"), str(r.get("status") or "")),
            "total": r.get("total_sessions") or len(ss), "sessions": ss,
        })
    return out


def student(uid: int) -> dict:
    hit = _cache.get(uid)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]
    det = student_detail(uid) or {}
    orders, teacher_name, subj_of = [], {}, {}
    for o in det.get("orders") or []:
        for t in o.get("teachers") or []:
            if t.get("id"):
                teacher_name[t["id"]] = t.get("name") or ""
        subj_of[o.get("orderID")] = ", ".join(s.get("name") for s in o.get("subjects") or [] if s.get("name"))
        orders.append({
            "id": o.get("orderID"), "created": vn_time(o.get("orderCreatedAt")), "subjects": subj_of[o.get("orderID")],
            "teachers": ", ".join(t.get("name") for t in o.get("teachers") or [] if t.get("name")),
            "unscheduled": o.get("unscheduledLessonsCount") or 0, "scheduled": o.get("scheduledLessonsCount") or 0,
            "completed": o.get("completedLessonsCount") or 0, "cancelled": o.get("cancelledLessonsCount") or 0,
            "first_lesson": vn_time(o.get("firstCompletedLessonStartTime")),
        })
    ls = lessons({"student_id": uid, "page": 1, "per_page": 300}) or {}
    sessions = []
    for x in ls.get("lessons") or []:
        st = x.get("ordles_status")
        sessions.append({
            "kind": "1-1", "id": x.get("ordles_id"), "order_id": x.get("ordles_order_id"),
            "title": subj_of.get(x.get("ordles_order_id")) or "Buổi 1-1", "sub": "", "subject": subj_of.get(x.get("ordles_order_id")) or "",
            "start": vn_time(x.get("ordles_lesson_starttime")), "end": vn_time(x.get("ordles_lesson_endtime")),
            "status": st, "status_text": LESSON_STATUS.get(st, str(st)), "trial": x.get("ordles_type") == 1,
            "teacher": teacher_name.get(x.get("ordles_teacher_id"), ""), "teacher_id": x.get("ordles_teacher_id"),
        })
    classes, gsessions = _group_classes_of(uid)
    sessions += gsessions
    # buổi HV tự xin nghỉ: 1-1 → buổi chuyển "Chưa lên lịch" mất giờ → điền lại giờ gốc; 1-N → HV bị gỡ khỏi buổi → thêm lại buổi đó
    lleaves = _learner_leaves(uid)
    by_key = {(x["kind"], x["id"]): x for x in sessions}
    for r in lleaves:
        info = {"request_id": r["id"], "created": r["created"], "comment": r["comment"][:200], "status_text": r["status_text"]}
        for ss in r["sessions"]:
            if not ss["ok"]:
                continue
            x = by_key.get((ss["kind"], ss["id"]))
            if x is not None and not x["start"]:
                x["start"] = ss["start"]          # 1-1 bị gỡ lịch, chưa xếp lại → hiện ở giờ gốc
            if x is not None and x["start"][:16] == ss["start"][:16]:
                x["hv_leave"] = info
                continue
            # buổi không còn trong lịch của HV (1-N đã gỡ HV) hoặc 1-1 đã được xếp lại sang giờ khác → thêm mục ở giờ gốc
            moved_to = x["start"] if x is not None else ""
            sessions.append({
                "kind": ss["kind"], "id": f"hvl-{r['id']}-{ss['id']}", "order_id": ss.get("order_id"), "title": ss["title"], "sub": "",
                "subject": ss["subject"], "start": ss["start"], "end": "", "status": None, "status_text": "HV xin nghỉ",
                "trial": False, "teacher": teacher_name.get(ss.get("teacher_id"), "") or (x or {}).get("teacher", ""),
                "teacher_id": ss.get("teacher_id"), "synthetic": True, "hv_leave": {**info, "moved_to": moved_to},
            })
    pats = _patterns(sessions)
    gaps = _gaps(sessions, pats, _ts(-14), _ts(45))
    leaves, terms = _leaves_and_terms(sessions, gaps)
    term_of = {}
    for t in terms:
        if t["date"] and (t["teacher_id"] not in term_of or t["date"] < term_of[t["teacher_id"]]["date"]):
            term_of[t["teacher_id"]] = t
    for x in sessions + gaps:
        x["leave"] = leaves.get((x["kind"], x["id"]))
        t = term_of.get(x.get("teacher_id"))
        x["term"] = t if t and x["start"] and x["start"][:10] >= t["date"] and (x["status_text"] in ACTIVE or x.get("gap")) else None
    # ngày trống chỉ giữ lại khi có lý do rõ ràng (GV nghỉ / dừng hợp tác) hoặc nằm trong 14 ngày gần đây → 28 ngày tới
    gaps = [g for g in gaps if g["leave"] or g["term"] or g["start"] <= _ts(28)]
    for x in sessions + gaps:
        x.setdefault("hv_leave", None)
    sessions.sort(key=lambda r: r["start"] or "9999")
    out = {
        "profile": {
            "user_id": det.get("userID") or uid, "username": det.get("username") or "", "name": det.get("userFullName") or "",
            "email": det.get("userEmail") or "", "phone": det.get("userPhone") or "", "source": det.get("userSource") or "",
            "sale_code": det.get("userSaleCode") or "",
        },
        "orders": orders, "classes": classes, "sessions": sessions, "gaps": gaps, "weekly": _weekly(sessions), "terminations": terms,
        "learner_leaves": lleaves,
        "now": _now_vn(), "fetched_at": time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(time.time() + VN)),
    }
    _cache[uid] = (time.time(), out)
    if len(_cache) > 300:
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:100]:
            _cache.pop(k, None)
    return out


# ---- công cụ dev: in cấu trúc (không in dữ liệu cá nhân) ---------------------

LEAVE_TYPE = {1: "Nghỉ ngắn (≤6 ngày)", 2: "Nghỉ dài"}
LEAVE_REASON = {1: "Cá nhân", 2: "Bất khả kháng"}
TERM_REASON = {1: "GV xin nghỉ", 2: "Chấm dứt hợp đồng", 3: "GV mới Onboard xin nghỉ", 4: "Teacher No-show"}
TEACHER_STATUS = {"WORKING": "Đang làm việc", "PENDING": "Chờ duyệt", "OFF": "Đã nghỉ (Off)", "BLACKLIST": "Blacklist"}


def _teacher_row(x: dict) -> dict:
    return {
        "teacher_id": x.get("teacher_id"), "username": x.get("teacher_username") or "", "name": x.get("teacher_name") or "",
        "email": x.get("teacher_email") or "", "status": x.get("status") or "",
        "status_text": TEACHER_STATUS.get(x.get("status"), x.get("status") or ""),
        "products": ", ".join(p.get("name", "") for p in (x.get("products") or [])),
        "supplier": (x.get("supplier") or {}).get("name") or "", "nationality": x.get("nationality_group") or "",
        "onboard": x.get("onboard_date") or "", "off_date": x.get("off_date") or "",
        "class_count": x.get("class_count"), "registered_weekly": x.get("registered_slots_weekly"),
        "scheduled_weekly": x.get("scheduled_slots_weekly"), "fill_rate": x.get("fill_rate"),
        "trial_passed": x.get("is_trial_passed"),
    }


def teacher_search(q: str) -> list:
    """Tìm GV theo tên (có/không dấu, gõ một phần), mã TC…, ID hoặc email — dùng tìm kiếm của trang Tổng quan GV."""
    q = (q or "").strip()
    if not q:
        return []
    d = get("/admin/teacher-overview/teachers", {"search": q, "page": 1, "per_page": 50}, base=CORE)
    return [_teacher_row(x) for x in (d if isinstance(d, list) else [])]


_tcache: dict = {}


def teacher(tid: int) -> dict:
    """Hồ sơ GV + toàn bộ đơn nghỉ + đơn dừng hợp tác (mới nhất trước)."""
    hit = _tcache.get(tid)
    if hit and time.time() - hit[0] < 60:
        return hit[1]

    def prof():
        rows = get("/admin/teacher-overview/teachers", {"search": str(tid), "page": 1, "per_page": 20}, base=CORE)
        return next((_teacher_row(x) for x in (rows or []) if x.get("teacher_id") == tid), None)

    def leaves():
        out, page = [], 1
        while page <= 5:
            d = get("/admin/teacher-leave-requests", {"teacher_id": tid, "page": page, "per_page": 100}, base=CORE)
            rows = [x for x in ((d or {}).get("data") or []) if x.get("teacher_id") == tid]
            out += rows
            if page >= (((d or {}).get("pagination") or {}).get("last_page") or 1):
                break
            page += 1
        return out

    def terms():
        d = get("/teacher-terminations", {"keyword": tid, "page": 1, "per_page": 50})
        return [x for x in (d or []) if isinstance(x, dict) and x.get("teacher_id") == tid]

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=3) as ex:
        fp, fl, ft = ex.submit(prof), ex.submit(leaves), ex.submit(terms)
        p, L, T = fp.result(), fl.result(), ft.result()
    if not p:
        name = ((L[0].get("teacher") or {}).get("name")) if L else ""
        p = {"teacher_id": tid, "name": name or f"GV #{tid}", "username": ((L[0].get("teacher") or {}).get("username")) if L else "",
             "status": "", "status_text": "", "products": "", "supplier": "", "onboard": "", "off_date": ""}
    today = _now_vn()[:10]
    lv = []
    for r in L:
        d1, d2 = vn_time(r.get("start_date"))[:10], vn_time(r.get("end_date"))[:10]
        pen = (r.get("penalty_calculation") or {}).get("penalties") or []
        lv.append({
            "id": r.get("id"), "from": d1, "to": d2 or d1, "days": r.get("total_days"),
            "status": r.get("status"), "status_text": LEAVE_STATUS.get(r.get("status"), r.get("status_label") or ""),
            "type": LEAVE_TYPE.get(r.get("leave_type"), r.get("leave_type_label") or ""),
            "reason_type": LEAVE_REASON.get(r.get("reason_type"), r.get("reason_type_label") or ""),
            "reason": r.get("reason") or "", "created": vn_time(r.get("created_at")),
            "notice_days": r.get("advance_notice_days"), "sessions": r.get("sessions_count"),
            "valid": r.get("is_valid"), "violations": [x.get("description") for x in pen if x.get("description")],
            "when": "now" if d1 <= today <= (d2 or d1) else ("future" if d1 > today else "past"),
        })
    lv.sort(key=lambda x: x["from"], reverse=True)
    tm = [{
        # khớp trang "Dừng hợp tác giáo viên": termination_date = Ngày áp dụng, total_sessions = Số lượng lớp ảnh hưởng,
        # resolve_student_impact/total_student_impact = Trạng thái xử lý lớp. Giờ API là UTC.
        "id": x.get("id"), "date": vn_time(x.get("termination_date"))[:10], "status": x.get("status"),
        "reason_type": TERM_REASON.get(x.get("reason_type"), ""), "resolved": x.get("resolve_student_impact"),
        "status_text": TERM_STATUS.get(x.get("status"), str(x.get("status"))), "active": x.get("status") not in (5, 6),
        "products": ", ".join(x.get("product") or []), "reason": x.get("reason") or "",
        "created": vn_time(x.get("created_at")), "blacklist": bool(x.get("is_blacklist")),
        "students": x.get("total_student_impact"), "sessions": x.get("total_sessions"),
        "violations": [v.get("description") for v in (x.get("validation_result") or []) if isinstance(v, dict) and v.get("description")],
    } for x in T]
    tm.sort(key=lambda x: x["created"] or x["date"], reverse=True)
    res = {"profile": p, "leaves": lv, "terminations": tm, "now": _now_vn(),
           "fetched_at": time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN))}
    _tcache[tid] = (time.time(), res)
    return res


def _join(x: dict, who: str) -> str:
    """Giờ GV/HV vào lớp buổi 1-1 (Admin ICL ghi lại từ lớp học online), giờ VN 'YYYY-MM-DD HH:MM:SS'.
    Bản ghi cũ đôi khi là ngày khác → chỉ nhận nếu nằm trong khoảng [bắt đầu − 60', kết thúc]."""
    raw = x.get(f"ordles_{who}_starttime")
    if not raw:
        return ""
    try:
        t = calendar.timegm(time.strptime(raw.replace("T", " ")[:19], "%Y-%m-%d %H:%M:%S"))
        a = calendar.timegm(time.strptime(x["ordles_lesson_starttime"][:19], "%Y-%m-%d %H:%M:%S"))
        b = calendar.timegm(time.strptime(x["ordles_lesson_endtime"][:19], "%Y-%m-%d %H:%M:%S"))
    except (ValueError, KeyError, TypeError):
        return ""
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(t + VN)) if a - 3600 <= t <= b else ""


_schcache: dict = {}


def teacher_schedule(tid: int, days: int = 7, off: int = 0) -> dict:
    """Ca dạy của GV từ hôm nay → +days ngày: buổi 1-1 (kèm tên HV, môn) + buổi lớp 1-N (kèm HV trong buổi).
    Dùng để đối chiếu với trang Giám sát lớp học trên ClassIn."""
    hit = _schcache.get((tid, days, off))
    if hit and time.time() - hit[0] < 60:
        return hit[1]
    now = _now_vn()
    lo = _add_days(now[:10], off)
    hi = _add_days(lo, days)
    inwin = lambda t: t and lo <= t[:10] <= hi

    def one_one():
        rows = []
        for page in range(1, 5):
            d = lessons({"teacher_id": tid, "status": 2, "page": page, "per_page": 100}) or {}
            rows += d.get("lessons") or []
            if page * 100 >= (d.get("total") or 0):
                break
        # buổi đã kết thúc trong hôm nay chuyển "Hoàn thành" → lấy trang cuối của danh sách hoàn thành
        d = lessons({"teacher_id": tid, "status": 3, "page": 1, "per_page": 1}) or {}
        tot = d.get("total") or 0
        if tot:
            last = max(1, -(-tot // 50))
            for pg in {last, max(1, last - 1)}:
                rows += (lessons({"teacher_id": tid, "status": 3, "page": pg, "per_page": 50}) or {}).get("lessons") or []
        seen, out = set(), []
        for x in rows:
            st = vn_time(x.get("ordles_lesson_starttime"))
            if x.get("ordles_id") in seen or not inwin(st):
                continue
            seen.add(x.get("ordles_id"))
            out.append(x)
        return out

    def one_n():
        d = group_classes({"teacher_id": tid, "page": 1, "per_page": 50}) or {}
        out = []
        for g in d.get("groupClasses") or []:
            if g.get("grpcls_status") not in (0, 1):
                continue
            for c in g.get("children") or []:
                st = vn_time(c.get("grpcls_start_datetime"))
                if inwin(st) and c.get("grpcls_status") in (0, 1, 2):
                    out.append((g, c))
        return out

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=2) as ex:
        f1, f2 = ex.submit(one_one), ex.submit(one_n)
        L, G = f1.result(), f2.result()

    uids = sorted({x.get("order_user_id") for x in L if x.get("order_user_id")})

    def stu(uid):
        try:
            return uid, student_detail(uid) or {}
        except IcanError:
            return uid, {}
    with ThreadPoolExecutor(max_workers=6) as ex:
        info = dict(ex.map(stu, uids))
    sess = []
    for x in L:
        u = info.get(x.get("order_user_id")) or {}
        subj = next((", ".join(s.get("name") for s in o.get("subjects") or [] if s.get("name"))
                     for o in u.get("orders") or [] if o.get("orderID") == x.get("ordles_order_id")), "")
        st = x.get("ordles_status")
        sess.append({
            "kind": "1-1", "id": x.get("ordles_id"), "title": subj or "Buổi 1-1", "sub": "",
            "start": vn_time(x.get("ordles_lesson_starttime")), "end": vn_time(x.get("ordles_lesson_endtime")),
            "status_text": LESSON_STATUS.get(st, str(st)), "trial": x.get("ordles_type") == 1,
            "t_in": _join(x, "teacher"), "s_in": _join(x, "student"),
            "students": [{"user_id": x.get("order_user_id"), "name": u.get("userFullName") or "", "username": u.get("username") or ""}],
        })
    for g, c in G:
        st = c.get("grpcls_status")
        sess.append({
            "kind": "1-N", "id": c.get("grpcls_id"), "class_id": g.get("grpcls_id"), "title": g.get("grpcls_title") or "",
            "sub": c.get("grpcls_title") or "", "start": vn_time(c.get("grpcls_start_datetime")), "end": vn_time(c.get("grpcls_end_datetime")),
            "status_text": GROUP_STATUS.get(st, str(st)), "trial": False,
            "students": [{"user_id": s.get("user_id"), "name": _uname(s), "username": s.get("user_username") or ""} for s in c.get("joined_students") or []],
        })
    sess.sort(key=lambda x: x["start"])
    res = {"sessions": sess, "now": now, "from": lo, "to": hi}
    _schcache[(tid, days, off)] = (time.time(), res)
    return res


# ---- "Check monitor": danh sách ca học trong ngày giống trang Zoom monitor của Admin ICL (Zoom + ClassIn) -----------
# Nguồn: notification.icanwork.vn/api/v1/meetings (meet_metool_id 11 = Zoom, 14 = ClassIn; record_type 1 = buổi 1-1, 2 = buổi lớp 1-N).
# Zoom có giờ GV/HV vào – ra và trạng thái online. ClassIn không có → buổi 1-1 lấy giờ vào lớp từ bản ghi buổi học (ordles_*_starttime).
# Tên lớp trên ClassIn = "1-<meet_record_id>" → dán vào ô "Tên lớp" ở trang Giám sát lớp học ClassIn là ra đúng buổi.
MEET_API = "https://notification.icanwork.vn/api/v1/meetings"
TOOL = {11: "Zoom", 14: "ClassIn"}
_mcache: dict = {}
_lcache: dict = {}


def _fold(t: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFD", (t or "").lower().replace("đ", "d"))
    return " ".join("".join(c for c in t if unicodedata.category(c) != "Mn").split())


def _vn_sec(s: str | None) -> str:
    if not s:
        return ""
    try:
        t = time.strptime(s.replace("T", " ").replace("Z", "")[:19], "%Y-%m-%d %H:%M:%S")
        return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(calendar.timegm(t) + VN))
    except ValueError:
        return ""


def _meet_get(url: str):
    st, j = _http("GET", url, token=_token())
    if st in (401, 403):
        st, j = _http("GET", url, token=_token(force=True))
    if st != 200 or not isinstance(j, dict):
        raise IcanError(f"Không lấy được danh sách ca học (lỗi {st})")
    return j


def meetings_day(day: str) -> list:
    """Hôm nay: Live Meetings (Zoom + ClassIn). Ngày đã qua: Past Meetings (chỉ có Zoom). Ngày tới: không có → []."""
    today = _now_vn()[:10]
    if day > today:
        return []
    hit = _mcache.get(day)
    if hit and time.time() - hit[0] < (45 if day == today else 600):
        return hit[1]
    if day == today:
        a = _utc(day + " 00:00")
        b = _utc(_add_days(day, 1) + " 00:00")
        j = _meet_get(MEET_API + "?" + urllib.parse.urlencode({"from_date": a, "to_date": b, "is_page": 0}))
    else:
        j = _meet_get(MEET_API + "/histories?" + urllib.parse.urlencode({"date": day, "is_page": 0}))
    rows = []
    for m in j.get("data") or []:
        h = m.get("host") or {}
        start = vn_time(m.get("meet_started_at"))
        if start[:10] != day:
            continue
        tool = TOOL.get(m.get("meet_metool_id"), str(m.get("meet_metool_id")))
        stu = [{
            "user_id": x.get("zeusUserID"), "username": x.get("user_username") or "",
            "name": " ".join(v for v in (x.get("user_last_name"), x.get("user_first_name")) if v).strip(),
            "join": _vn_sec(x.get("joinAt")), "left": _vn_sec(x.get("leftAt")), "online": x.get("status") == "online",
        } for x in m.get("students") or []]
        rows.append({
            "id": m.get("meet_id"), "tool": tool, "kind": "1-1" if m.get("meet_record_type") == 1 else "1-N",
            "record_id": m.get("meet_record_id"), "title": m.get("meet_title") or "",
            "start": start, "end": vn_time(m.get("meet_expired_at")), "status": m.get("meet_status") or "",
            "classin_code": f"1-{m.get('meet_record_id')}" if tool == "ClassIn" else "",
            "host": {"user_id": h.get("userId") or m.get("meet_user_id"), "name": (h.get("userName") or "").strip(),
                     "join": _vn_sec(h.get("joinAt")), "left": _vn_sec(h.get("leftAt")), "online": h.get("status") == "online"},
            "students": stu,
            "_f": [_fold(f) for f in [m.get("meet_title") or "", h.get("userName") or "", f"1-{m.get('meet_record_id')}"]
                   + [f"{x['name']} {x['username']}" for x in stu]],
        })
    for r in rows:
        r["_s"] = " | ".join(r["_f"])
    rows.sort(key=lambda x: (x["start"], x["title"]))
    _mcache[day] = (time.time(), rows)
    return rows


def _lesson_join(lid: int) -> tuple[str, str, str]:
    """(giờ GV vào, giờ HV vào, trạng thái buổi) của buổi 1-1."""
    hit = _lcache.get(lid)
    if hit and time.time() - hit[0] < (3600 if hit[1][0] and hit[1][1] else 45):
        return hit[1]
    try:
        x = ((lessons({"id": lid, "page": 1, "per_page": 1}) or {}).get("lessons") or [None])[0]
    except IcanError:
        x = None
    res = ((_join(x, "teacher"), _join(x, "student"), LESSON_STATUS.get(x.get("ordles_status"), ""))
           if x and x.get("ordles_id") == lid else ("", "", ""))
    _lcache[lid] = (time.time(), res)
    return res


_tname_cache: dict = {}


def _tname(tid) -> str:
    if not tid:
        return ""
    if tid not in _tname_cache:
        try:
            rows = get("/admin/teacher-overview/teachers", {"search": str(tid), "page": 1, "per_page": 20}, base=CORE) or []
            _tname_cache[tid] = next((_teacher_row(x)["name"] for x in rows if x.get("teacher_id") == tid), "")
        except IcanError:
            return ""
    return _tname_cache[tid]


def student_name_search(q: str, limit: int = 8) -> list:
    """Tìm HV theo họ tên / mã / email. ICL chỉ khớp riêng họ hoặc riêng tên → thử nhiều cụm rồi lọc lại theo họ tên (không dấu)."""
    q = (q or "").strip()
    w = q.split()
    if not w:
        return []
    fq = _fold(q)
    cands = [normalize_query(q)] + ([" ".join(w[:-1]), " ".join(w[-2:]), " ".join(w[1:]), w[-1]] if len(w) > 1 else [])
    seen, out = set(), []
    for kw in dict.fromkeys(c for c in cands if c):
        for u in (search_users(kw, 1, 50) or {}).get("users") or []:
            if u.get("user_id") in seen or u.get("user_is_teacher"):
                continue
            seen.add(u.get("user_id"))
            if kw == normalize_query(q) and (fq in _fold(_name(u)) or fq in _fold(u.get("user_username") or "")
                                             or fq in _fold(u.get("user_email") or "") or not any(c.isalpha() for c in kw)):
                out.append(u)
            elif fq in _fold(_name(u)):
                out.append(u)
        if len(out) >= limit:
            break
    return out[:limit]


_llist: dict = {}


def _lessons_all(key: str, val: int, status: int) -> list:
    """Toàn bộ buổi 1-1 theo GV/HV và trạng thái (API không lọc theo ngày) — tải song song các trang, lưu 2 phút."""
    ck = (key, val, status)
    hit = _llist.get(ck)
    if hit and time.time() - hit[0] < 120:
        return hit[1]
    first = lessons({key: val, "status": status, "page": 1, "per_page": 100}) or {}
    rows = list(first.get("lessons") or [])
    pages = min(-(-(first.get("total") or 0) // 100), 15)
    if pages > 1:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=6) as ex:
            for d in ex.map(lambda pg: lessons({key: val, "status": status, "page": pg, "per_page": 100}) or {}, range(2, pages + 1)):
                rows += d.get("lessons") or []
    _llist[ck] = (time.time(), rows)
    return rows


def _icl_day(key: str, val: int, day: str, me: dict | None = None) -> list:
    """Ca của 1 GV (key=teacher_id) hoặc 1 HV (key=student_id) trong ngày, dựng từ dữ liệu buổi học ICL, cùng dạng với Live Meetings."""
    out = []
    names = {}
    for st in (2, 3, 4):
        for x in _lessons_all(key, val, st):
            t0 = vn_time(x.get("ordles_lesson_starttime"))
            if t0[:10] != day:
                continue
            uid = x.get("order_user_id")
            if uid not in names:
                try:
                    dd = student_detail(uid) or {}
                except IcanError:
                    dd = {}
                names[uid] = dd
            u = names[uid]
            subj = next((", ".join(s.get("name") for s in o.get("subjects") or [] if s.get("name"))
                         for o in u.get("orders") or [] if o.get("orderID") == x.get("ordles_order_id")), "")
            tid = x.get("ordles_teacher_id")
            tn = next((t.get("name") for o in u.get("orders") or [] for t in o.get("teachers") or [] if t.get("id") == tid), "") or _tname(tid)
            out.append({
                "id": f"l{x.get('ordles_id')}", "tool": "ClassIn", "kind": "1-1", "record_id": x.get("ordles_id"),
                "title": subj or "Buổi 1-1", "start": t0, "end": vn_time(x.get("ordles_lesson_endtime")), "status": "",
                "lesson_status": LESSON_STATUS.get(x.get("ordles_status"), "") if x.get("ordles_status") in (1, 4) else "",
                "classin_code": f"1-{x.get('ordles_id')}",
                "host": {"user_id": tid, "name": tn, "join": _join(x, "teacher"), "left": "", "online": False},
                "students": [{"user_id": uid, "username": u.get("username") or "", "name": u.get("userFullName") or "",
                              "join": _join(x, "student"), "left": "", "online": False}],
            })
    for g in (group_classes({key: val, "page": 1, "per_page": 50}) or {}).get("groupClasses") or []:
        if g.get("grpcls_status") not in (0, 1, 2):
            continue
        tool = TOOL.get(g.get("grpcls_metool_id"), "ClassIn" if g.get("grpcls_metool_id") in (None, 0) else str(g.get("grpcls_metool_id")))
        for c in g.get("children") or []:
            t0 = vn_time(c.get("grpcls_start_datetime"))
            if t0[:10] != day or c.get("grpcls_status") not in (0, 1, 2):
                continue
            if key == "student_id" and not any(s.get("user_id") == val for s in c.get("joined_students") or []):
                continue
            tid = g.get("grpcls_teacher_id")
            out.append({
                "id": f"g{c.get('grpcls_id')}", "tool": tool, "kind": "1-N", "record_id": c.get("grpcls_id"),
                "title": c.get("grpcls_title") or g.get("grpcls_title") or "", "start": t0, "end": vn_time(c.get("grpcls_end_datetime")),
                "status": "", "lesson_status": "Chờ GV" if c.get("grpcls_status") == 0 else "",
                "classin_code": f"1-{c.get('grpcls_id')}" if tool == "ClassIn" else "",
                "host": {"user_id": tid, "name": (me or {}).get("name") if key == "teacher_id" else _tname(tid), "join": "", "left": "", "online": False},
                "students": [{"user_id": s.get("user_id"), "username": s.get("user_username") or "", "name": _uname(s),
                              "join": "", "left": "", "online": False} for s in c.get("joined_students") or []],
            })
    return out


def _mstate(r: dict, now: str) -> str:
    if r.get("lesson_status") in ("Đã huỷ", "Chưa lên lịch"):
        return "off"
    return "up" if now < r["start"] else "live" if now < (r["end"] or r["start"]) else "end"


def _tracked(r: dict) -> bool:
    return r["tool"] == "Zoom" or r["kind"] == "1-1"


def _enrich(rows: list, now: str, cap: int = 60):
    """Buổi ClassIn 1-1 đã bắt đầu: lấy giờ GV/HV vào lớp + trạng thái buổi từ bản ghi buổi học."""
    need = [r for r in rows if r["tool"] == "ClassIn" and r["kind"] == "1-1" and r["start"] <= now
            and not r["host"]["join"] and not r.get("_done")][:cap]
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=8) as ex:
        for r, (t_in, s_in, st) in zip(need, ex.map(lambda r: _lesson_join(r["record_id"]), need)):
            r["_done"] = True
            r["host"] = {**r["host"], "join": t_in}
            r["lesson_status"] = st if st in ("Đã huỷ", "Chưa lên lịch") else r.get("lesson_status", "")
            if r["students"]:
                r["students"] = [{**r["students"][0], "join": s_in}] + r["students"][1:]


def monitor(q: str, day: str = "", stat: str = "now", tool: str = "all", limit: int = 150) -> dict:
    """Ca học theo ngày (Zoom + ClassIn). Hôm nay: Live Meetings, lọc theo chữ (mã lớp, tên buổi, GV, HV, mã lớp ClassIn 1-…).
    Ngày khác: Zoom ngày đã qua lấy từ Past Meetings; ClassIn (và mọi ca ngày tới) dựng từ lịch GV / HV trên ICL → cần gõ tên."""
    now = _now_vn()
    today = now[:10]
    day = day or today
    q = (q or "").strip()
    rows = meetings_day(day)
    fq = _fold(q)
    if q:
        # khớp nguyên cụm; không có thì khớp đủ các chữ trong CÙNG một ô (tên buổi / GV / 1 HV) để tránh ghép lung tung
        hits = [r for r in rows if fq in r["_s"]] or [r for r in rows if any(all(w in f for w in fq.split()) for f in r["_f"])]
    elif day == today:
        hits = [dict(r) for r in rows]
    else:
        raise IcanError("Xem ngày khác hôm nay: gõ tên GV, mã TC, tên hoặc mã HV để tìm.")
    note = ""
    if q and len(q) >= 2 and (day != today or not hits):
        # ngày khác hôm nay (ClassIn / ngày tới) hoặc tìm theo mã TC, email… → lấy lịch của GV / HV khớp trên ICL
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=2) as ex:
            ft, fs = ex.submit(teacher_search, q), ex.submit(student_name_search, q)
            T, S = ft.result()[:4], fs.result()[:6]
        jobs = [("teacher_id", t["teacher_id"], {"name": t["name"]}) for t in T] + [("student_id", u.get("user_id"), None) for u in S]
        with ThreadPoolExecutor(max_workers=6) as ex:
            extra = [r for lst in ex.map(lambda jb: _icl_day(jb[0], jb[1], day, jb[2]), jobs) for r in lst]
        have = {(r["kind"], r["record_id"]) for r in hits}
        for r in extra:
            if day < today and r["tool"] == "Zoom":
                continue                      # Zoom ngày đã qua đã có trong Past Meetings (kèm giờ vào/ra)
            if (r["kind"], r["record_id"]) in have:
                continue
            have.add((r["kind"], r["record_id"]))
            hits.append(r)
        if not T and not S and not hits:
            note = "Không tìm thấy GV / HV nào khớp."
        hits.sort(key=lambda r: (r["start"], r["title"]))
    hits = [dict(r) for r in hits]
    if tool in ("Zoom", "ClassIn"):
        hits = [r for r in hits if r["tool"] == tool]
    counts = {}
    if stat == "now":                       # mặc định: đang diễn ra + sắp bắt đầu trong 30'
        soon = time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + VN + 1800))
        hits = [r for r in hits if r["start"] <= soon and now < (r["end"] or r["start"])] if day == today else hits
    elif stat == "nogv":
        cand = [r for r in hits if _tracked(r) and r["start"] <= now and not r["host"]["join"]]
        cand.sort(key=lambda r: r["start"], reverse=True)            # ca gần nhất trước
        _enrich(cand, now, cap=150)
        hits = [r for r in cand if not r["host"]["join"] and _mstate(r, now) in ("live", "end")]
        hits.sort(key=lambda r: (r["start"], r["title"]))
    elif stat in ("live", "up", "end"):
        hits = [r for r in hits if _mstate(r, now) == stat]
    total = len(hits)
    limit = max(30, min(int(limit or 150), 600))
    page = hits[:limit]
    if day == today:
        _enrich(page, now)
    page = [{k: v for k, v in r.items() if k not in ("_s", "_f", "_done")} for r in page]
    return {"sessions": page, "total": total, "all": len(rows), "day": day, "now": now, "q": q, "note": note,
            "live_list": day == today, "stat": stat}


def shape(o, d=0):
    if isinstance(o, list):
        return [shape(o[0], d + 1)] if o else []
    if isinstance(o, dict):
        return {k: ("…" if d > 4 else shape(v, d + 1)) for k, v in o.items()}
    return type(o).__name__


if __name__ == "__main__":
    import sys

    try:
        from dotenv import load_dotenv  # type: ignore

        load_dotenv()
    except Exception:
        pass
    if len(sys.argv) < 3 or sys.argv[1] != "shape":
        print(__doc__)
        sys.exit(1)
    kw = sys.argv[2]
    users = search_users(kw, per_page=1)
    print("users/search:", json.dumps(shape(users), ensure_ascii=False, indent=1))
    lst = (users or {}).get("users") or []
    if lst:
        uid = lst[0]["user_id"]
        for name, fn in [
            ("student-data/detail", lambda: student_detail(uid)),
            ("lessons/search(learner_id)", lambda: lessons({"learner_id": uid, "page": 1, "per_page": 2})),
            ("lessons/search(student_id)", lambda: lessons({"student_id": uid, "page": 1, "per_page": 2})),
            ("group-classes/search(keyword)", lambda: group_classes({"keyword": kw, "page": 1, "per_page": 2})),
            ("student-diaries/student", lambda: diaries(uid)),
        ]:
            try:
                print(name + ":", json.dumps(shape(fn()), ensure_ascii=False, indent=1))
            except IcanError as e:
                print(name + ": LỖI", e)
