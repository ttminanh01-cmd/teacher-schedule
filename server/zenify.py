"""Tra ZNS đã gửi cho PH trên Zenify (web.zenify.vn → Báo cáo ZNS) — chỉ ĐỌC.

Dùng để kiểm tra: GV tạo đơn nghỉ → hệ thống có gửi ZNS báo nghỉ cho PH (theo SĐT) trong NGÀY TẠO ĐƠN không.

Đăng nhập: POST https://apihub.zenify.vn/auth/login {domain, email, password, device_type, device_id} → token.
Báo cáo:   POST https://api.zenify.vn/v2/report/zns-detail {date_from, date_to, phone_number, page, page_size}
           GET  https://api.zenify.vn/v2/report/zns-detail/{id} → template_content + template_data (= nội dung PH nhận).
Tài khoản ở env ZENIFY_DOMAIN / ZENIFY_EMAIL / ZENIFY_PASS (không để trong code — repo public). Token chỉ giữ trong RAM.
"""
import calendar
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor

AUTH = "https://apihub.zenify.vn"
API = "https://api.zenify.vn"
UA = "Mozilla/5.0 (ctv-portal)"
DEVICE = "ctv-portal-" + uuid.uuid5(uuid.NAMESPACE_DNS, "cong-ctv").hex[:12]

_lock = threading.Lock()
_tok = {"value": "", "at": 0.0, "ttl": 900}


class ZenifyError(Exception):
    pass


def configured() -> bool:
    return all(os.environ.get(k) for k in ("ZENIFY_DOMAIN", "ZENIFY_EMAIL", "ZENIFY_PASS"))


def _http(method: str, url: str, body=None, auth: str = "", timeout: int = 20):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Accept", "application/json")
    req.add_header("User-Agent", UA)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if auth:
        req.add_header("Authorization", auth)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8", "replace") or "null")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8", "replace") or "null")
        except Exception:
            return e.code, None
    except (urllib.error.URLError, TimeoutError) as e:
        raise ZenifyError(f"Không kết nối được Zenify: {getattr(e, 'reason', e)}")


def _find(o, key):
    if isinstance(o, dict):
        if o.get(key):
            return o[key]
        for v in o.values():
            r = _find(v, key)
            if r:
                return r
    elif isinstance(o, list):
        for v in o:
            r = _find(v, key)
            if r:
                return r
    return None


def _login() -> str:
    if not configured():
        raise ZenifyError("Chưa cấu hình tài khoản Zenify (ZENIFY_DOMAIN / ZENIFY_EMAIL / ZENIFY_PASS).")
    st, j = _http("POST", AUTH + "/auth/login", {
        "domain": os.environ["ZENIFY_DOMAIN"], "email": os.environ["ZENIFY_EMAIL"], "password": os.environ["ZENIFY_PASS"],
        "device_type": "web", "device_id": DEVICE})
    tok = _find(j, "token") or _find(j, "access_token")
    if st != 200 or not tok:
        if _find(j, "mfa_token"):
            raise ZenifyError("Tài khoản Zenify đang bật xác thực 2 lớp (MFA) — server không tự đăng nhập được.")
        msg = (_find(j, "message") if j else None) or f"HTTP {st}"
        raise ZenifyError(f"Đăng nhập Zenify thất bại: {msg}")
    _tok.update(value=tok, at=time.time(), ttl=int(_find(j, "ttl") or 900))
    return tok


def _token(force=False) -> str:
    with _lock:
        if force or not _tok["value"] or time.time() - _tok["at"] > _tok["ttl"] - 60:
            return _login()
        return _tok["value"]


def _status(st, j):
    """Zenify hay trả HTTP 200 nhưng lỗi nằm trong body ({status|statusCode: 401, code: AUTH_TOKEN_INVALID})."""
    if isinstance(j, dict):
        b = j.get("statusCode") or j.get("status")
        if isinstance(b, int) and b >= 400:
            return b
    return st


def _call(method: str, path: str, body=None):
    # API v2 nhận token trần trong Authorization (không có "Bearer ")
    st, j = _http(method, API + path, body, _token())
    st = _status(st, j)
    if st in (401, 403):
        st, j = _http(method, API + path, body, _token(force=True))
        st = _status(st, j)
    if st != 200:
        raise ZenifyError(f"Zenify trả lỗi {st}: {(_find(j, 'message') if j else None) or path}")
    return j


def phone84(p: str) -> str:
    d = re.sub(r"\D", "", p or "")
    return "84" + d[-9:] if len(d) >= 9 else ""


def _render(content: str | None, data) -> str:
    if not content:
        return ""
    if not isinstance(data, dict):
        return content
    return re.sub(r"\{\{\s*([^{}\s]+)\s*\}\}|<\s*([^<>\s]+)\s*>",
                  lambda m: str(data.get(m.group(1) or m.group(2))) if data.get(m.group(1) or m.group(2)) not in (None, "") else m.group(0),
                  content)


STATUS = {1: "Đang gửi", 2: "Đã gửi", 3: "Gửi lỗi", 4: "Thành công", 5: "Thất bại"}
VN = 7 * 3600


def _vn(iso: str, sec: bool = False) -> str:
    """'2026-11-17T06:27:17.094Z' (UTC) → '2026-11-17 13:27' (giờ VN; sec=True → kèm giây)."""
    try:
        t = calendar.timegm(time.strptime(iso[:19], "%Y-%m-%dT%H:%M:%S")) + VN
        return time.strftime("%Y-%m-%d %H:%M:%S" if sec else "%Y-%m-%d %H:%M", time.gmtime(t))
    except (TypeError, ValueError):
        return iso or ""


def _shift(day: str, n: int) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(calendar.timegm(time.strptime(day, "%Y-%m-%d")) + n * 86400))


def is_leave(template_name: str) -> bool:
    """ZNS báo GV nghỉ: nhận theo TÊN MẪU (vd "THÔNG BÁO NGHỈ HỌC TRẺ EM") — không dò nội dung,
    vì mẫu nhắc lịch cũng có câu "bỏ qua nếu bạn đã xin nghỉ"."""
    n = (template_name or "").lower()
    return "nghỉ" in n or "nghi hoc" in n or "nghỉ học" in n


# mẫu ZNS báo GV nghỉ — luôn có mã HV (STID) trong dữ liệu tin → tìm được kể cả khi gửi tới SĐT người giám hộ
LEAVE_TEMPLATES = ("650576",)
_DETAIL: dict = {}          # id → chi tiết tin (không đổi sau khi gửi xong) — giữ trong RAM
_DETAIL_LOCK = threading.Lock()
_LEAVE_DAY: dict = {}      # (mẫu, ngày đã qua) → tin báo nghỉ trong ngày


def _item(r: dict, ph: str = "") -> dict:
    st = r.get("status")
    return {
        "id": r.get("id"), "oa": (r.get("from") or {}).get("oa_name") or "",
        "phone": (r.get("to") or {}).get("phone_number") or ph, "template_id": r.get("template_id"),
        "template_name": "", "status": st, "status_text": STATUS.get(st, str(st or "")),
        "ok": st in (2, 4), "note": r.get("note") or "", "error": r.get("reason") or "",
        "sent_at": _vn(r.get("created_at")), "content": "", "fields": {},
        # để hiện giống "Chi tiết tin nhắn" của Zenify
        "oa_id": (r.get("from") or {}).get("oa_id") or "", "source": r.get("source") or "", "price": r.get("price"),
        "sent_full": _vn(r.get("created_at"), True), "updated_full": "", "campaign": "", "type": "",
        "tracking_id": "", "template_content": "", "leave": False,
    }


def _detail(item: dict) -> dict:
    """Điền nội dung tin từ /zns-detail/{id} (có cache theo id khi tin đã ở trạng thái cuối)."""
    zid = item.get("id")
    if not zid:
        return item
    with _DETAIL_LOCK:
        d = _DETAIL.get(zid)
    if d is None:
        try:
            d = _call("GET", f"/v2/report/zns-detail/{zid}").get("data") or {}
        except ZenifyError:
            return item
        if d.get("status") in (3, 4, 5):
            with _DETAIL_LOCK:
                if len(_DETAIL) > 5000:
                    _DETAIL.clear()
                _DETAIL[zid] = d
    item["template_name"] = d.get("template_name") or ""
    item["fields"] = d.get("template_data") if isinstance(d.get("template_data"), dict) else {}
    item["content"] = _render(d.get("template_content"), item["fields"])
    item["template_content"] = d.get("template_content") or ""
    item["campaign"] = d.get("campaign_name") or ""
    item["type"] = d.get("type") or ""
    item["tracking_id"] = d.get("tracking_id") or ""
    item["updated_full"] = _vn(d.get("updated_at"), True) if d.get("updated_at") else ""
    item["leave"] = is_leave(item["template_name"])
    return item


def _list(body: dict, day: str, max_pages: int = 10) -> list:
    """Báo cáo ZNS (lấy rộng ±1 ngày vì không rõ Zenify lọc theo UTC hay giờ VN, rồi lọc theo ngày giờ VN)."""
    rows, page = [], 1
    while page <= max_pages:
        j = _call("POST", "/v2/report/zns-detail", {**body, "date_from": _shift(day, -1), "date_to": _shift(day, 1),
                                                    "page": page, "page_size": 100})
        d = j.get("data") or {}
        L = d.get("list") or []
        rows += L
        if len(L) < 100 or len(rows) >= (d.get("total") or 0):
            break
        page += 1
    return [r for r in rows if _vn(r.get("created_at"))[:10] == day]


def zns_sent(phone: str, day: str, details: int = 8) -> list:
    """ZNS gửi tới SĐT trong ngày `day` (YYYY-MM-DD theo giờ VN), kèm nội dung tin PH nhận."""
    ph = phone84(phone)
    if not ph:
        return []
    out = [_item(r, ph) for r in _list({"phone_number": ph}, day, max_pages=1)]
    with ThreadPoolExecutor(6) as ex:
        list(ex.map(_detail, out[:details]))
    out.sort(key=lambda x: (not x["leave"], x["sent_at"]))
    return out


def zns_leave_by_student(stid: str, day: str) -> list:
    """ZNS báo GV nghỉ trong ngày `day` có mã HV = stid — gửi tới BẤT KỲ SĐT nào (HV, người giám hộ…)."""
    code = (stid or "").strip().upper()
    if not code:
        return []
    past = day < time.strftime("%Y-%m-%d", time.gmtime(time.time() + VN))
    key = (LEAVE_TEMPLATES, day)
    with _DETAIL_LOCK:
        items = _LEAVE_DAY.get(key) if past else None
    if items is None:
        items = [_item(r) for t in LEAVE_TEMPLATES for r in _list({"template_id": t}, day)]
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(_detail, items))
        if past:                          # ngày đã qua: danh sách không đổi → giữ trong RAM
            with _DETAIL_LOCK:
                if len(_LEAVE_DAY) > 120:
                    _LEAVE_DAY.clear()
                _LEAVE_DAY[key] = items
    items = [dict(x) for x in items]
    def sid(f):
        for k, v in (f or {}).items():
            if k.lower().replace("_", "") in ("stid", "studentid", "mahv", "mahocvien"):
                return str(v or "").strip().upper()
        return ""
    return sorted((x for x in items if sid(x["fields"]) == code), key=lambda x: x["sent_at"])
