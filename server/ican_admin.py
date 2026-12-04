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
