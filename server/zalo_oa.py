"""Bot Zalo OA: tự gửi tin đầu tiên khi phụ huynh mở hội thoại mới (SLA tin đầu < 5 phút).

Luồng:
  1. Zalo gọi webhook /api/zalo/webhook cho mọi tin PH gửi (user_send_*) và mọi tin OA gửi (oa_send_*,
     gồm cả tin tư vấn viên trả lời trên CRM).
  2. Tin đầu của hội thoại mới (PH im lặng quá `gap_min` phút) → chờ `delay_s` giây (gom các tin PH gửi
     liền nhau). Nếu tư vấn viên chưa trả lời thì bot gửi:
       - tpl_ask  khi PH chưa gửi SĐT / email (xin họ tên HS, SĐT, vấn đề)
       - tpl_ack  khi PH đã có SĐT / email (chỉ xác nhận đã nhận)
       - tpl_off  ngoài giờ làm việc
  3. Ghi lại từng hội thoại: lúc PH nhắn, lúc bot gửi, lúc tư vấn viên trả lời lần đầu → trang Quản trị
     so sánh thời gian phản hồi. Chế độ "ab": bot chỉ trả lời 1/2 số PH (chia theo user id) để so sánh
     cùng thời điểm; chế độ "measure": bot không gửi, chỉ đo (lấy số liệu nền).

Cấu hình nằm trong bảng settings (repo public → KHÔNG ghi khoá vào code):
  zalo_oa_app_id, zalo_oa_app_secret, zalo_oa_webhook_secret (OA Secret Key ở mục Webhook của app),
  zalo_oa_verify (mã xác thực domain), token do bước "Kết nối OA" (OAuth v4) tự lưu.
Biến môi trường ZALO_APP_ID / ZALO_APP_SECRET / ZALO_OA_SECRET được ưu tiên nếu có.

Hội thoại giữ trong bộ nhớ; số liệu ghi xuống DB tối đa 10 phút/lần (để Neon còn được ngủ).
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

from . import db

PUBLIC_URL = os.environ.get("PUBLIC_URL", "https://cong-ctv.onrender.com").rstrip("/")
OAUTH = "https://oauth.zaloapp.com/v4/oa"
SEND_URL = "https://openapi.zalo.me/v3.0/oa/message/cs"
VN_TZ = timezone(timedelta(hours=7))   # giờ VN cố định (không dùng TZ của máy: Windows hiểu sai)

DEFAULT_CFG = {
    "mode": "off",          # off | all | ab | measure
    "delay_s": 20,          # chờ bao lâu sau tin đầu của PH rồi mới gửi
    "gap_min": 120,         # PH im lặng quá chừng này phút thì tin tiếp theo tính là hội thoại mới
    "hours": "08:30-22:00",
    "oa_on": [],            # OA id được bật bot (OA đã kết nối nhưng chưa bật thì bỏ qua)
    "test_only": True,      # chế độ thử: chỉ trả lời user trong test_users
    "test_users": [],       # [{"oa", "uid", "note"}] — user id Zalo theo từng OA
    "history_days": 3,      # tin đầu chưa có SĐT/mã HV → xem tin PH đã nhắn trong N ngày gần nhất (0 = tắt)
    "code_prefixes": "",
    "tag_on": True,         # tự gắn thẻ hội thoại theo từ khoá (chạy cả khi bot tắt / chế độ thử)
    "tag_default": "Khác",  # tin PH không khớp thẻ nào → thẻ này (để trống = không gắn)
    "tag_zalo": False,      # đồng thời gắn thẻ lên Zalo OA (Quản lý OA → Khách hàng; CRM có đọc được hay không cần thử)
    "kw_ask": True,         # chat nhanh + PH chưa có SĐT/mã HV → ghép thêm câu xin thông tin (cùng 1 tin)
    "tpl_kw_ask": "PH cho TT xin Mã học viên hoặc Số điện thoại đăng ký khóa học để TT kiểm tra nhanh nhất ạ.",    # mã học viên đứng một mình bắt đầu bằng (vd. "HV, SPW"), cách nhau dấu phẩy
    "tpl_ask": ("Dạ trung tâm đã nhận được tin nhắn của Phụ huynh ạ. Để tư vấn viên hỗ trợ nhanh nhất, "
                "PH vui lòng gửi giúp trung tâm:\n- Họ tên học sinh\n- Số điện thoại đăng ký học\n"
                "- Vấn đề PH cần hỗ trợ\nTư vấn viên sẽ phản hồi PH ngay trong ít phút ạ."),
    "tpl_ack": ("Dạ trung tâm đã nhận được thông tin của Phụ huynh ạ. Tư vấn viên đang kiểm tra và sẽ "
                "phản hồi PH ngay trong ít phút, PH vui lòng chờ giúp trung tâm nhé ạ."),
    "tpl_off": ("Dạ trung tâm đã nhận được tin nhắn của Phụ huynh ạ. Hiện đã ngoài giờ làm việc ({hours}), "
                "tư vấn viên sẽ phản hồi PH sớm nhất vào đầu giờ làm việc. PH vui lòng để lại họ tên học sinh, "
                "SĐT đăng ký và vấn đề cần hỗ trợ giúp trung tâm ạ."),
}

# SĐT VN hoặc nước ngoài: 9–15 chữ số, cho phép +, khoảng trắng, chấm, gạch, ngoặc xen giữa
# ("+1 (415) 555-1234", "0061 412 345 678", "09642914240"); số tiền 2.000.000 (7 số) / ngày 02.12.2026 (8 số) không tính
PHONE_RE = re.compile(r"(?<![\d+])\+?(?:\d[\s.\-()]{0,2}){8,14}\d(?!\d)")
BARE_NUM_RE = re.compile(r"[\s.\-]*\d(?:[\s.\-]*\d){4,14}[\s.\-]*")   # cả dòng chỉ là 1 dãy số
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
MAX_STATS = 5000

_lock = threading.RLock()
_tok_lock = threading.Lock()
_cfg: dict | None = None
_convs: dict[str, dict] = {}            # user_id → hội thoại đang mở
_stats: list[dict] | None = None        # hội thoại đã ghi (mới nhất cuối danh sách)
_dirty = False
_seen: OrderedDict = OrderedDict()      # msg_id đã xử lý (Zalo có thể gửi lại webhook)
_own: dict[str, list] = {}              # user_id → [(text, ts)] tin bot vừa gửi, để không tính là tư vấn viên
_events: list[dict] = []                # 50 sự kiện gần nhất (gỡ lỗi)
_known: dict[str, float] = {}           # oa:uid → lúc PH gửi SĐT / mã HV gần nhất (nhớ history_days ngày)
_inbox: list[dict] = []                 # INBOX_MAX tin gần nhất của 2 chiều (PH / bot / TVV) — trang "Hộp thư"
_inbox_v = 0                            # tăng mỗi khi hộp thư đổi → trang Quản trị chỉ tải lại khi có tin mới
_geo_until = 0.0                        # Zalo lỗi -501 (IP server ngoài VN) → ngừng gọi API thông tin cá nhân tới lúc này
GEO_MSG = "Zalo chỉ cho xem lịch sử chat và tên phụ huynh khi gọi từ IP Việt Nam (server đang ở nước ngoài)"


def _geo_check(res: dict):
    """Gặp lỗi -501 → nhớ 6 giờ để khỏi gọi lại vô ích."""
    global _geo_until
    if res.get("error") == -501:
        _geo_until = time.time() + 6 * 3600
        raise ZaloError(GEO_MSG)


def geo_blocked() -> bool:
    return time.time() < _geo_until
_profiles: dict[str, dict] = {}         # oa:uid → {name, avatar, at} lấy từ Zalo (user/detail)
INBOX_MAX = 1500
ATTACH = {"image": "[Ảnh]", "gif": "[GIF]", "sticker": "[Sticker]", "file": "[Tệp]", "audio": "[Ghi âm]",
          "voice": "[Ghi âm]", "video": "[Video]", "location": "[Vị trí]", "link": "[Liên kết]",
          "business_card": "[Danh thiếp]", "photo": "[Ảnh]", "list": "[Tin danh sách]", "reaction": "[Thả cảm xúc]",
          "nosupport": "[Loại tin Zalo không cho xem qua API]"}


class ZaloError(Exception):
    pass


# ---------------------------------------------------------------- cấu hình
def _secret(con, env: str, key: str) -> str:
    return os.environ.get(env, "").strip() or db.get_setting(con, key, "").strip()


def creds(con) -> dict:
    return {"app_id": _secret(con, "ZALO_APP_ID", "zalo_oa_app_id"),
            "app_secret": _secret(con, "ZALO_APP_SECRET", "zalo_oa_app_secret"),
            "webhook_secret": _secret(con, "ZALO_OA_SECRET", "zalo_oa_webhook_secret")}


def cfg() -> dict:
    global _cfg
    if _cfg is None:
        con = db.connect()
        try:
            saved = json.loads(db.get_setting(con, "zalo_oa_cfg", "") or "{}")
        except ValueError:
            saved = {}
        finally:
            con.close()
        _cfg = {**DEFAULT_CFG, **saved}
    return _cfg


def save_cfg(con, body: dict) -> dict:
    global _cfg
    c = {**cfg()}
    if body.get("mode") in ("off", "all", "ab", "measure"):
        c["mode"] = body["mode"]
    if "kw_ask" in body:
        c["kw_ask"] = bool(body["kw_ask"])
    if "tpl_kw_ask" in body:
        c["tpl_kw_ask"] = str(body["tpl_kw_ask"]).strip() or DEFAULT_CFG["tpl_kw_ask"]
    if "code_prefixes" in body:
        c["code_prefixes"] = ", ".join(x.strip() for x in str(body["code_prefixes"]).split(",") if x.strip())[:200]
    for k, lo, hi in (("delay_s", 0, 240), ("gap_min", 10, 7 * 24 * 60), ("history_days", 0, 7)):
        if k in body:
            c[k] = max(lo, min(hi, int(body[k] or 0)))
    if "hours" in body:
        h = str(body["hours"]).strip()
        if h and not re.fullmatch(r"\d{1,2}:\d{2}-\d{1,2}:\d{2}", h):
            raise ZaloError("Giờ làm việc dạng 08:30-22:00 (để trống = cả ngày)")
        c["hours"] = h
    if "test_only" in body:
        c["test_only"] = bool(body["test_only"])
    for k in ("tag_on", "tag_zalo"):
        if k in body:
            c[k] = bool(body[k])
    if "tag_default" in body:
        c["tag_default"] = str(body["tag_default"] or "").strip()[:40]
    if isinstance(body.get("test_users"), list):
        seen, tu = set(), []
        for x in body["test_users"]:
            oa, uid = str(x.get("oa") or "").strip(), str(x.get("uid") or "").strip()
            if uid and (oa, uid) not in seen:
                seen.add((oa, uid))
                tu.append({"oa": oa, "uid": uid, "note": str(x.get("note") or "")[:60]})
        c["test_users"] = tu[:50]
    if isinstance(body.get("oa_on"), list):
        c["oa_on"] = [str(x) for x in body["oa_on"]]
    for k in ("tpl_ask", "tpl_ack", "tpl_off"):
        if k in body and k != "tpl_kw_ask":
            c[k] = str(body[k]).strip() or DEFAULT_CFG[k]
    db.set_setting(con, "zalo_oa_cfg", db.dumps({k: c[k] for k in DEFAULT_CFG}))
    for k, key in (("app_id", "zalo_oa_app_id"), ("app_secret", "zalo_oa_app_secret"),
                   ("webhook_secret", "zalo_oa_webhook_secret"), ("verify", "zalo_oa_verify")):
        v = body.get(k)
        if v is not None and v != "********":
            db.set_setting(con, key, str(v).strip())
    _cfg = c
    return c


# ---------------------------------------------------------------- chat nhanh + từ khoá
MAX_AUTO = 3          # tối đa số tin bot tự gửi trong 1 hội thoại (trước khi TVV vào)
_quick: list | None = None


def fold(s: str) -> str:
    """Bỏ dấu, chữ thường, dấu câu → khoảng trắng (để 'Học phí?' khớp từ khoá 'hoc phi')."""
    s = unicodedata.normalize("NFD", s or "").replace("đ", "d").replace("Đ", "D")
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower()
    return " ".join(re.sub(r"[^\w]+", " ", s).split())


def quick_list() -> list:
    global _quick
    if _quick is None:
        con = db.connect()
        try:
            _quick = json.loads(db.get_setting(con, "zalo_oa_quick", "") or "[]")
        except ValueError:
            _quick = []
        finally:
            con.close()
    return _quick


def save_quick(con, items: list) -> list:
    global _quick
    out, ids = [], set()
    for it in items or []:
        title = str(it.get("title") or "").strip()
        text = str(it.get("text") or "").strip()
        if not title or not text:
            raise ZaloError("Mỗi chat nhanh cần có tên và nội dung")
        kws = it.get("keywords") or []
        if isinstance(kws, str):
            kws = kws.split(",")
        kws = list(dict.fromkeys(k.strip() for k in kws if fold(k)))
        qid = str(it.get("id") or "") or secrets.token_hex(4)
        while qid in ids:
            qid = secrets.token_hex(4)
        ids.add(qid)
        out.append({"id": qid, "title": title[:80], "text": text[:2000], "keywords": kws[:50],
                    "oa": [str(x) for x in (it.get("oa") or [])], "on": bool(it.get("on", True))})
    db.set_setting(con, "zalo_oa_quick", db.dumps(out))
    _quick = out
    return out


# chữ viết tắt hay gặp (đã bỏ dấu) → dạng chuẩn; áp dụng cho cả tin PH lẫn từ khoá
SLANG = {
    "k": "khong", "ko": "khong", "kh": "khong", "khg": "khong", "kg": "khong", "hong": "khong", "hok": "khong",
    "hk": "khong", "khum": "khong", "hem": "khong", "kp": "khong phai",
    "dc": "duoc", "dk": "duoc", "dx": "duoc", "duoc": "duoc",
    "gv": "giao vien", "hs": "hoc sinh", "hv": "hoc vien", "ph": "phu huynh", "tt": "trung tam",
    "j": "gi", "ji": "gi", "z": "vay", "ntn": "nhu the nao", "bn": "bao nhieu", "bnh": "bao nhieu",
    "vs": "voi", "r": "roi", "ns": "noi", "nt": "nhan tin", "ib": "nhan tin", "sdt": "so dien thoai",
    "cj": "chi", "a": "anh", "e": "em", "ad": "admin", "oke": "ok", "okie": "ok", "oki": "ok",
}
MAX_GAP = 3        # số chữ "lạ" tối đa xen giữa các chữ của từ khoá


def words(text: str) -> list[tuple[str, str]]:
    """[(dạng bỏ dấu, dạng gốc chữ thường)]; chữ viết tắt được mở rộng (dạng gốc = dạng chuẩn không dấu)."""
    out = []
    raw = unicodedata.normalize("NFC", text or "").lower()
    for w in re.sub(r"[^\w]+", " ", raw).split():
        f = fold(w)
        if f in SLANG:
            out += [(x, x) for x in SLANG[f].split()]
        else:
            out.append((f, w))
    return out


def _same(k: tuple[str, str], m: tuple[str, str]) -> bool:
    """Cùng chữ khi bỏ dấu; nếu cả hai đều gõ có dấu thì dấu phải giống ("có" ≠ "cô", "thấy" ≠ "thầy")."""
    if k[0] != m[0]:
        return False
    return k[1] == k[0] or m[1] == m[0] or k[1] == m[1]


def _near(msg: list[tuple[str, str]], kw: list[tuple[str, str]]) -> bool:
    """Mọi chữ của từ khoá đều có trong tin, nằm trong 1 đoạn dài tối đa len(kw)+MAX_GAP chữ (không cần đúng thứ tự)."""
    need = list(dict.fromkeys(kw))
    if not need:
        return False
    limit = len(kw) + MAX_GAP
    for i in range(len(msg)):
        if not any(_same(k, msg[i]) for k in need):
            continue
        left = list(need)
        for j in range(i, min(len(msg), i + limit)):
            left = [k for k in left if not _same(k, msg[j])]
            if not left:
                return True
    return False


def match_quick(text: str, oa: str = "", used=()) -> tuple[dict, str] | None:
    """Chat nhanh đầu tiên (theo thứ tự trong danh sách) có từ khoá khớp với text.
    Khớp linh hoạt: không dấu, hiểu viết tắt (k/ko/hong → không, dc → được…), chữ không cần liền nhau / đúng thứ tự."""
    msg = words(text)
    if not msg:
        return None
    for q in quick_list():
        if not q.get("on", True) or q["id"] in used or (q.get("oa") and oa and oa not in q["oa"]):
            continue
        for k in q.get("keywords") or []:
            if _near(msg, words(k)):
                return q, k
    return None


# ---------------------------------------------------------------- token (OAuth v4 + PKCE), mỗi OA 1 bộ token
def _tokens(con) -> dict:
    try:
        return json.loads(db.get_setting(con, "zalo_oa_tokens", "") or "{}")
    except ValueError:
        return {}


def _save_tokens(con, toks: dict):
    db.set_setting(con, "zalo_oa_tokens", db.dumps(toks))
    con.commit()


def connect_url(con) -> str:
    cr = creds(con)
    if not cr["app_id"] or not cr["app_secret"]:
        raise ZaloError("Nhập App ID và Secret Key của app Zalo trước")
    verifier = secrets.token_urlsafe(48)[:64]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(12)
    db.set_setting(con, "zalo_oa_pkce", db.dumps({"verifier": verifier, "state": state}))
    q = urllib.parse.urlencode({"app_id": cr["app_id"], "redirect_uri": PUBLIC_URL + "/api/zalo/oauth",
                                "code_challenge": challenge, "state": state})
    return f"{OAUTH}/permission?{q}"


def _token_call(con, params: dict) -> dict:
    cr = creds(con)
    req = urllib.request.Request(OAUTH + "/access_token", method="POST",
                                 data=urllib.parse.urlencode({"app_id": cr["app_id"], **params}).encode(),
                                 headers={"secret_key": cr["app_secret"],
                                          "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=20) as r:
        res = json.loads(r.read().decode())
    if not res.get("access_token"):
        raise ZaloError(f"Zalo từ chối cấp token: {res.get('error_description') or res.get('message') or res}")
    return res


def _store(con, oa_id: str, res: dict, name: str | None = None):
    toks = _tokens(con)
    t = toks.get(oa_id, {})
    t.update(access=res["access_token"], refresh=res.get("refresh_token", ""),
             exp=int(time.time()) + int(res.get("expires_in") or 3600))
    if name:
        t["name"] = name
    toks[oa_id] = t
    _save_tokens(con, toks)


def _api_headers(con, tok: str, json_body: bool = False) -> dict:
    """Header gọi Open API. appsecret_proof = HMAC-SHA256(access_token, khoá = Secret Key của app):
    bắt buộc khi app bật "Kiểm tra appsecret_proof" (thiếu → lỗi -242), gửi kèm khi tắt cũng không sao."""
    h = {"access_token": tok}
    sec = creds(con)["app_secret"]
    if sec:
        h["appsecret_proof"] = hmac.new(sec.encode(), tok.encode(), hashlib.sha256).hexdigest()
    if json_body:
        h["Content-Type"] = "application/json"
    return h


def _oa_name(con, tok: str) -> str:
    try:
        req = urllib.request.Request("https://openapi.zalo.me/v2.0/oa/getoa", headers=_api_headers(con, tok))
        with urllib.request.urlopen(req, timeout=15) as r:
            return (json.loads(r.read().decode()).get("data") or {}).get("name", "")
    except Exception:  # noqa: BLE001
        return ""


def oauth_callback(con, code: str, state: str, oa_id: str = "") -> str:
    try:
        pk = json.loads(db.get_setting(con, "zalo_oa_pkce", "") or "{}")
    except ValueError:
        pk = {}
    if not pk.get("state") or not secrets.compare_digest(state or "", pk["state"]):
        raise ZaloError("Phiên kết nối đã hết hạn, bấm Kết nối OA lại")
    if not oa_id:
        raise ZaloError("Zalo không trả về OA id")
    res = _token_call(con, {"code": code, "grant_type": "authorization_code", "code_verifier": pk["verifier"]})
    name = _oa_name(con, res["access_token"]) or oa_id
    _store(con, oa_id, res, name)
    db.set_setting(con, "zalo_oa_pkce", "")
    con.commit()
    return name


def disconnect(con, oa_id: str):
    toks = _tokens(con)
    toks.pop(oa_id, None)
    _save_tokens(con, toks)


def access_token(con, oa_id: str, force: bool = False) -> str:
    with _tok_lock:
        t = _tokens(con).get(oa_id) or {}
        if t.get("access") and not force and t.get("exp", 0) - time.time() > 300:
            return t["access"]
        if not t.get("refresh"):
            raise ZaloError("OA này chưa kết nối (bấm Kết nối OA trong trang Quản trị)")
        res = _token_call(con, {"refresh_token": t["refresh"], "grant_type": "refresh_token"})
        _store(con, oa_id, res)
        return res["access_token"]


def send_text(con, oa_id: str, user_id: str, text: str) -> dict:
    body = json.dumps({"recipient": {"user_id": user_id}, "message": {"text": text}}).encode()
    for attempt in (0, 1):
        tok = access_token(con, oa_id, force=attempt == 1)
        req = urllib.request.Request(SEND_URL, data=body, method="POST",
                                     headers=_api_headers(con, tok, json_body=True))
        with urllib.request.urlopen(req, timeout=20) as r:
            res = json.loads(r.read().decode())
        if res.get("error") in (-216, -124) and attempt == 0:   # token hết hạn / không hợp lệ → làm mới 1 lần
            continue
        if res.get("error"):
            raise ZaloError(f"Zalo lỗi {res.get('error')}: {res.get('message')}")
        return res
    raise ZaloError("Không gửi được tin")


# ---------------------------------------------------------------- webhook
def verify_signature(con, raw: bytes, body: dict, header: str) -> bool:
    cr = creds(con)
    if not cr["webhook_secret"]:
        return True       # chưa nhập OA Secret Key → không kiểm (trang Quản trị sẽ cảnh báo)
    mac = hashlib.sha256((str(body.get("app_id", "")) + raw.decode("utf-8") + str(body.get("timestamp", ""))
                          + cr["webhook_secret"]).encode()).hexdigest()
    got = (header or "").strip()
    got = got[4:] if got.startswith("mac=") else got
    return secrets.compare_digest(mac, got)


def _ab_group(uid: str) -> str:
    return "bot" if int(hashlib.md5(uid.encode()).hexdigest(), 16) % 2 == 0 else "control"


def _in_hours(c: dict, ts: float) -> bool:
    h = (c.get("hours") or "").strip()
    if not h:
        return True
    a, b = h.split("-")
    now = datetime.fromtimestamp(ts, VN_TZ)
    m = now.hour * 60 + now.minute
    ma, mb = (int(x.split(":")[0]) * 60 + int(x.split(":")[1]) for x in (a, b))
    return ma <= m < mb if ma <= mb else (m >= ma or m < mb)


def _log_event(kind: str, uid: str, note: str = ""):
    _events.append({"at": int(time.time()), "kind": kind, "user": _mask(uid), "note": note[:120]})
    del _events[:-50]


def _mask(uid: str) -> str:
    return "…" + str(uid)[-5:]


def handle(body: dict) -> None:
    """Xử lý 1 sự kiện webhook (đã kiểm chữ ký)."""
    ev = str(body.get("event_name", ""))
    msg = body.get("message") or {}
    ts = int(body.get("timestamp") or time.time() * 1000) / 1000
    mid = str(msg.get("msg_id") or "")
    if mid:
        with _lock:
            if mid in _seen:
                return
            _seen[mid] = 1
            while len(_seen) > 2000:
                _seen.popitem(last=False)
    sender = str((body.get("sender") or {}).get("id", ""))
    recip = str((body.get("recipient") or {}).get("id", ""))
    text = str(msg.get("text") or "")
    shown, img, media = _shown(ev, msg, text)
    if ev.startswith("user_send_"):
        _push(recip, sender, ts, "ph", shown, img, media)
        try:
            auto_tag(recip, sender, text)
        except Exception as e:  # noqa: BLE001
            print(f"[zalo_oa] Lỗi gắn thẻ: {e}")
        _on_user(recip, sender, ts, ev, text)
    elif ev.startswith("oa_send_"):
        by = _on_oa(sender, recip, ts, text)
        _push(sender, recip, ts, by, shown, img, media)


MEDIA_KIND = {"audio": "audio", "voice": "audio", "video": "video", "file": "file"}


def _media(kind: str, url, name="", thumb="", size=None) -> dict | None:
    """Ghi âm / video / tệp: {k, url, name?, thumb?, size?} để hộp thư phát / tải được (chỉ link https)."""
    k, url = MEDIA_KIND.get(kind), str(url or "")
    if not k or not url.startswith("https://"):
        return None
    m = {"k": k, "url": url[:1000]}
    if name:
        m["name"] = str(name)[:200]
    if thumb and str(thumb).startswith("https://"):
        m["thumb"] = str(thumb)[:1000]
    if size:
        m["size"] = str(size)[:20]
    return m


def _shown(ev: str, msg: dict, text: str) -> tuple[str, str, dict | None]:
    """(chữ hiện trong hộp thư, link ảnh nếu là ảnh / GIF / sticker, media nếu là ghi âm / video / tệp)."""
    kind = ev.split("_send_", 1)[-1]
    img, media = "", None
    for a in msg.get("attachments") or []:
        pl = a.get("payload") or {}
        kind = a.get("type") or kind
        if kind in ("image", "gif", "sticker", "photo"):
            img = str(pl.get("thumbnail") or pl.get("url") or "")
            if pl.get("url") and pl.get("url") != img:
                media = {"k": "image", "url": str(pl["url"])[:1000]}     # ảnh gốc (bấm để mở)
        else:
            media = _media(kind, pl.get("url"), pl.get("name") or pl.get("description") or "", pl.get("thumbnail"), pl.get("size"))
        break
    if text and kind != "link":
        return text[:2000], img, media
    label = ATTACH.get(kind, "[" + kind.replace("_", " ") + "]") if kind != "text" else ""
    if media and media.get("name") and media["k"] == "file":
        label = f"{label} {media['name']}"
    return ((label + " " + text).strip() or label)[:2000], img, media


def _push(oa: str, uid: str, ts: float, by: str, text: str, img: str = "", media: dict | None = None):
    """Ghi 1 tin vào hộp thư (by: ph / bot / tvv)."""
    global _inbox_v
    if not oa or not uid:
        return
    m = {"at": int(ts), "oa": oa, "uid": uid, "by": by, "text": text}
    if img:
        m["img"] = img
    if media:
        m["media"] = media
    with _lock:
        _inbox.append(m)
        del _inbox[:-INBOX_MAX]
        _inbox_v += 1
        need = by == "ph" and (oa + ":" + uid) not in _profiles
        if need:
            _profiles[oa + ":" + uid] = {"at": time.time()}     # đánh dấu đang lấy, tránh gọi trùng
    if need:
        threading.Thread(target=_fetch_profile, args=(oa, uid), daemon=True).start()


def _fetch_profile(oa: str, uid: str):
    """Tên + ảnh đại diện Zalo của PH (để hộp thư hiện tên thay vì user id)."""
    global _inbox_v
    if geo_blocked():
        with _lock:
            _profiles.pop(oa + ":" + uid, None)          # thử lại khi hết chặn
        return
    con = db.connect()
    try:
        q = urllib.parse.urlencode({"data": json.dumps({"user_id": uid})})
        req = urllib.request.Request(f"https://openapi.zalo.me/v3.0/oa/user/detail?{q}",
                                     headers=_api_headers(con, access_token(con, oa)))
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read().decode())
        _geo_check(res)
        data = res.get("data") or {}
        av = data.get("avatars") or {}
        p = {"name": str(data.get("display_name") or ""), "avatar": str(av.get("120") or data.get("avatar") or ""),
             "at": time.time()}
    except Exception as e:  # noqa: BLE001
        if geo_blocked():
            with _lock:
                _profiles.pop(oa + ":" + uid, None)
            return
        print(f"[zalo_oa] Không lấy được tên PH: {e}")
        p = {"at": time.time()}
    finally:
        con.close()
    with _lock:
        _profiles[oa + ":" + uid] = p
        _inbox_v += 1


def is_test_user(c: dict, oa: str, uid: str) -> bool:
    return any(t["uid"] == uid and (not t.get("oa") or t["oa"] == oa) for t in c.get("test_users") or [])


def _on_user(oa: str, uid: str, ts: float, ev: str, text: str):
    c = cfg()
    if not uid or c["mode"] == "off" or oa not in (c.get("oa_on") or []):
        return
    if c.get("test_only", True) and not is_test_user(c, oa, uid):
        return
    key = oa + ":" + uid
    with _lock:
        conv = _convs.get(key)
        new = conv is None or ts - conv["last"] > c["gap_min"] * 60
        if new:
            if conv:
                _close(conv)
            group = _ab_group(uid) if c["mode"] == "ab" else ("control" if c["mode"] == "measure" else "bot")
            conv = _convs[key] = {"oa": oa, "uid": uid, "start": ts, "last": ts, "texts": [], "group": group,
                                  "mode": c["mode"], "bot_at": None, "bot_kind": None, "agent_at": None,
                                  "status": "pending" if group == "bot" else "control",
                                  "id": secrets.token_hex(4), "kw": [], "kw_from": 0, "auto": 0}
            _log_event("PH mở hội thoại", uid, text or ev)
        conv["last"] = ts
        if text:
            conv["texts"].append(text[:500])
            if has_info(c, text):
                _known[key] = ts
        # tin tiếp theo khi TVV chưa vào: kiểm từ khoá (gom các tin trong delay_s, chỉ lần hẹn giờ cuối mới chạy)
        follow = (not new and text and conv["group"] == "bot" and conv["agent_at"] is None
                  and conv["status"] in ("bot_sent", "error") and conv["auto"] < MAX_AUTO)
        if follow:
            conv["kw_tok"] = tok = secrets.token_hex(4)
    wait = max(0, c["delay_s"] - max(0, time.time() - ts))
    if new and conv["group"] == "bot":
        t = threading.Timer(wait, _maybe_send, (key, conv["id"]))
    elif follow:
        t = threading.Timer(wait, _kw_followup, (key, conv["id"], tok))
    else:
        return
    t.daemon = True
    t.start()


def _on_oa(oa: str, uid: str, ts: float, text: str) -> str:
    """Tin OA gửi đi → 'bot' nếu là tin bot vừa gửi, còn lại 'tvv' (tư vấn viên trên CRM)."""
    key = oa + ":" + uid
    with _lock:
        if text and any(t == text and abs(ts - at) < 180 for t, at in _own.get(key) or []):
            return "bot"                         # chính tin bot vừa gửi
        conv = _convs.get(key)
        if not conv:
            return "tvv"
        if conv["agent_at"] is None and ts >= conv["start"]:
            conv["agent_at"] = ts
            if conv["status"] in ("pending", "checking", "sending"):
                conv["status"] = "agent_first"   # tư vấn viên trả lời trước khi bot kịp gửi
            _log_event("Tư vấn viên trả lời", uid, f"sau {int(ts - conv['start'])} giây")
        conv["last"] = max(conv["last"], ts)
    return "tvv"


# "mã HV 12345", "mã học viên: ABC123", "MHV: 123456" (đã bỏ dấu, chữ thường)
CODE_RE = re.compile(r"\b(?:ma\s*(?:so\s*)?(?:hoc\s*vien|hv)|mhv)\s*(?:la\s*)?[:#\-]?\s*([a-z]*\d{3,}[a-z0-9]*)\b")


def has_info(c: dict, text: str) -> str:
    """'' nếu chưa có; còn lại: loại thông tin thấy được (sdt / email / ma_hv)."""
    if PHONE_RE.search(text):
        return "sdt"
    if any(BARE_NUM_RE.fullmatch(line) for line in text.splitlines() if line.strip()):
        return "so"
    if EMAIL_RE.search(text):
        return "email"
    f = fold(text)
    if CODE_RE.search(f):
        return "ma_hv"
    for pre in (x.strip() for x in (c.get("code_prefixes") or "").split(",")):
        fp = fold(pre).replace(" ", "")
        if fp and re.search(rf"\b{re.escape(fp)}\s*\d{{3,}}\b", f):
            return "ma_hv"
    return ""


def asks_info(text: str) -> bool:
    f = f" {fold(text)} "
    return any(k in f for k in (" so dien thoai", " sdt ", " ma hoc vien", " ma hv", " email "))


def _kw_text(c: dict, q: dict, info: str) -> tuple[str, bool]:
    """Nội dung chat nhanh; PH chưa có SĐT/mã HV và mẫu chưa tự xin → câu xin thông tin ĐỨNG TRƯỚC, rồi câu hỗ trợ."""
    if c.get("kw_ask", True) and not info and not asks_info(q["text"]):
        return (c.get("tpl_kw_ask") or DEFAULT_CFG["tpl_kw_ask"]).rstrip() + "\n" + q["text"].strip(), True
    return q["text"], False


def history_texts(con, oa: str, uid: str, days: int, skip_after: float) -> tuple[list[str], float]:
    """(tin PH đã nhắn trong `days` ngày trước lúc mở hội thoại hiện tại, thời điểm tin gần nhất của 2 bên). Lỗi → ZaloError."""
    since = time.time() - days * 86400
    out, last = [], 0.0
    for offset in range(0, 50, 10):                 # tối đa 50 tin gần nhất (API trả 10 tin/lần)
        q = urllib.parse.urlencode({"data": json.dumps({"user_id": uid, "offset": offset, "count": 10})})
        req = urllib.request.Request(f"https://openapi.zalo.me/v2.0/oa/conversation?{q}",
                                     headers=_api_headers(con, access_token(con, oa)))
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read().decode())
        if res.get("error"):
            raise ZaloError(f"Zalo lỗi {res.get('error')}: {res.get('message')}")
        msgs = res.get("data") or []
        old = False
        for m in msgs:
            t = int(m.get("time") or 0) / 1000
            if t < since:
                old = True
                continue
            if t < skip_after:
                last = max(last, t)
            from_user = str(m.get("from_id") or "") == uid if m.get("from_id") else m.get("src") == 1
            if from_user and t < skip_after and isinstance(m.get("message"), str):
                out.append(m["message"])
        if old or len(msgs) < 10:
            break
    return out, last


def _maybe_send(key: str, conv_id: str):
    c = cfg()
    with _lock:
        conv = _convs.get(key)
        if not conv or conv["id"] != conv_id or conv["status"] != "pending" or conv["agent_at"] is not None:
            return
        joined = "\n".join(conv["texts"])
        m = match_quick(joined, conv["oa"])
        in_hours = _in_hours(c, time.time())
        info = has_info(c, joined)
        hd = int(c.get("history_days") or 0)
        if not info and hd and conv["start"] - _known.get(key, 0) < hd * 86400:
            info = "hist"                        # PH đã gửi SĐT / mã HV trong N ngày (bot tự nhớ)
        conv["status"] = "checking"
    # xem lịch sử (gọi API ngoài khoá): (a) vừa có tin qua lại trong gap_min → đang chat dở (vd. server vừa
    # khởi động lại nên quên hội thoại) → không gửi; (b) tin hiện tại chưa có SĐT / mã HV → tìm trong N ngày
    con = db.connect()
    try:
        days = max(int(c.get("history_days") or 0), 1)
        hist, last = history_texts(con, conv["oa"], conv["uid"], days, conv["start"] - 1)
        if last and conv["start"] - last < c["gap_min"] * 60:
            with _lock:
                if conv["status"] == "checking":
                    conv["status"] = "continued"
            _log_event("Đang chat dở → bot không gửi", conv["uid"],
                       f"tin trước lúc {datetime.fromtimestamp(last, VN_TZ).strftime('%H:%M')}")
            return
        if not info and c.get("history_days") and has_info(c, "\n".join(hist)):
            info = "hist"
    except Exception as e:  # noqa: BLE001 — không đọc được lịch sử thì vẫn gửi như bình thường
        _log_event("Không đọc được lịch sử", conv["uid"], str(e))
    finally:
        con.close()
    with _lock:
        if conv["status"] != "checking" or conv["agent_at"] is not None:
            if conv["status"] == "checking":
                conv["status"] = "agent_first"
            return
        if info:
            conv["info"] = info
        if m:                                    # khớp từ khoá → gửi chat nhanh thay câu chào chung
            kind = "kw"
            text, asked = _kw_text(c, m[0], info)
            conv["kw"].append(m[0]["title"])
            label = f"chat nhanh “{m[0]['title']}” (từ khoá: {m[1]})" + (" + xin thông tin" if asked else "")
        elif not in_hours:
            kind, text, label = "off", c["tpl_off"].replace("{hours}", c.get("hours") or ""), "ngoài giờ"
        elif info:
            kind, text = "ack", c["tpl_ack"]
            label = "xác nhận (" + {"hist": f"thấy thông tin HV trong tin {c['history_days']} ngày gần nhất",
                                    "sdt": "có SĐT", "email": "có email", "ma_hv": "có mã HV", "so": "có dãy số SĐT / mã HV"}[info] + ")"
        else:
            kind, text, label = "ask", c["tpl_ask"], "xin thông tin"
        if kind == "ask" or kind == "off" or (kind == "kw" and asked) or (kind == "kw" and asks_info(text)):
            conv["asked"] = True
        conv["status"] = "sending"
        conv["kw_from"] = len(conv["texts"])
        conv["auto"] += 1
        if m:
            conv.setdefault("kw_ids", []).append(m[0]["id"])
    ok = _send(key, conv, text, "Bot gửi tin đầu", label)
    with _lock:
        if ok:
            conv.update(bot_at=time.time(), bot_kind=kind)
            if conv["status"] == "sending":
                conv["status"] = "bot_sent"
        else:
            conv["status"] = "error"


def _kw_followup(key: str, conv_id: str, tok: str):
    """PH nhắn thêm khi TVV chưa vào: khớp từ khoá chat nhanh (chưa gửi trong hội thoại này) thì gửi."""
    with _lock:
        conv = _convs.get(key)
        if (not conv or conv["id"] != conv_id or conv.get("kw_tok") != tok or conv["agent_at"] is not None
                or conv["auto"] >= MAX_AUTO):
            return
        new_text = "\n".join(conv["texts"][conv["kw_from"]:])
        conv["kw_from"] = len(conv["texts"])
        m = match_quick(new_text, conv["oa"], used=conv.get("kw_ids") or [])
        if not m:
            return
        conv["auto"] += 1
        conv.setdefault("kw_ids", []).append(m[0]["id"])
        conv["kw"].append(m[0]["title"])
        c = cfg()
        info = conv.get("info") or has_info(c, "\n".join(conv["texts"]))
        # đã xin thông tin ở tin trước của bot (mẫu 1 hoặc chat nhanh có xin) thì không xin lại
        if conv.get("asked"):
            info = info or "asked"
        text, asked = _kw_text(c, m[0], info)
        if asked:
            conv["asked"] = True
    _send(key, conv, text, "Bot gửi chat nhanh", f"“{m[0]['title']}” (từ khoá: {m[1]})" + (" + xin thông tin" if asked else ""))


def _send(key: str, conv: dict, text: str, what: str, label: str) -> bool:
    with _lock:
        _own[key] = ((_own.get(key) or []) + [(text, time.time())])[-5:]
    con = db.connect()
    try:
        send_text(con, conv["oa"], conv["uid"], text)
        _log_event(what, conv["uid"], label)
        return True
    except Exception as e:  # noqa: BLE001 — lỗi gửi không được làm hỏng webhook
        with _lock:
            conv["error"] = str(e)[:200]
        _log_event("Lỗi gửi", conv["uid"], str(e))
        print(f"[zalo_oa] Lỗi gửi tin: {e}")
        return False
    finally:
        con.close()


# ---------------------------------------------------------------- số liệu
def _load_stats():
    global _stats
    if _stats is None:
        con = db.connect()
        try:
            _stats = json.loads(db.get_setting(con, "zalo_oa_stats", "") or "[]")
        except ValueError:
            _stats = []
        finally:
            con.close()
    return _stats


def _record(conv: dict) -> dict:
    s = conv["start"]
    return {"id": conv["id"], "oa": conv["oa"], "user": _mask(conv["uid"]), "start": int(s), "mode": conv["mode"],
            "group": conv["group"], "status": conv["status"], "bot_kind": conv["bot_kind"],
            "bot_s": round(conv["bot_at"] - s) if conv["bot_at"] else None,
            "agent_s": round(conv["agent_at"] - s) if conv["agent_at"] else None,
            "msg": (conv["texts"][0] if conv["texts"] else "")[:80], "kw": list(conv.get("kw") or []),
            "info": conv.get("info")}


def _close(conv: dict):
    global _dirty
    st = _load_stats()
    st.append(_record(conv))
    del st[:-MAX_STATS]
    _dirty = True


def flush(force: bool = False, close_all: bool = False):
    """Đóng các hội thoại đã im lặng quá gap_min (close_all: đóng hết, khi tắt server) và ghi số liệu xuống DB."""
    global _dirty, _tags_dirty
    c = cfg()
    now = time.time()
    with _lock:
        if close_all and _convs:
            _load_stats()
        for key, conv in list(_convs.items()):
            if close_all or now - conv["last"] > c["gap_min"] * 60:
                _close(conv)
                _convs.pop(key, None)
                _own.pop(key, None)
        tags = _tags_dump() if (_tags_dirty or force) else None
        _tags_dirty = False
        if not (_dirty or force) or _stats is None:
            data = None
        else:
            data = db.dumps(_stats)
            _dirty = False
    if data is None and tags is None:
        return
    con = db.connect()
    try:
        if data is not None:
            db.set_setting(con, "zalo_oa_stats", data)
        if tags is not None:
            db.set_setting(con, "zalo_oa_tagmap", tags)
        con.commit()
    finally:
        con.close()


def _flusher():
    while True:
        time.sleep(120)
        try:
            flush()
        except Exception as e:  # noqa: BLE001
            print(f"[zalo_oa] Lỗi ghi số liệu: {e}")


def save_live():
    """Khi server tắt (deploy / Render cho ngủ): lưu hội thoại đang mở + trí nhớ SĐT để bật lại không quên."""
    c = cfg()
    now = time.time()
    with _lock:
        keep = max(int(c.get("history_days") or 0), 1) * 86400
        data = {"at": now,
                "convs": {k: {**v, "status": v["status"] if v["status"] not in ("pending", "checking", "sending") else "error"}
                          for k, v in _convs.items() if now - v["last"] < c["gap_min"] * 60},
                "known": {k: t for k, t in _known.items() if now - t < keep},
                "inbox": _inbox[-INBOX_MAX:],
                "profiles": {k: p for k, p in _profiles.items() if p.get("name")}}
        tags = _tags_dump()
    con = db.connect()
    try:
        db.set_setting(con, "zalo_oa_tagmap", tags)
        db.set_setting(con, "zalo_oa_live", db.dumps(data))
        con.commit()
    finally:
        con.close()


def _load_live():
    con = db.connect()
    try:
        raw = db.get_setting(con, "zalo_oa_live", "")
    finally:
        con.close()
    if not raw:
        return
    try:
        data = json.loads(raw)
    except ValueError:
        return
    with _lock:
        for k, v in (data.get("convs") or {}).items():
            _convs.setdefault(k, v)
        for k, t in (data.get("known") or {}).items():
            _known[k] = max(_known.get(k, 0), float(t))
        old = data.get("inbox") or []
        if old:
            _inbox[:0] = old
            _inbox.sort(key=lambda m: m["at"])
            del _inbox[:-INBOX_MAX]
        for k, p in (data.get("profiles") or {}).items():
            _profiles.setdefault(k, p)
    print(f"[zalo_oa] Nạp lại {len(data.get('convs') or {})} hội thoại đang mở, {len(data.get('known') or {})} PH đã có SĐT")


def start():
    try:
        _load_live()
    except Exception as e:  # noqa: BLE001
        print(f"[zalo_oa] Lỗi nạp hội thoại: {e}")
    try:
        _load_tags()
    except Exception as e:  # noqa: BLE001
        print(f"[zalo_oa] Lỗi nạp thẻ: {e}")
    threading.Thread(target=_flusher, daemon=True).start()


def _median(xs):
    xs = sorted(xs)
    if not xs:
        return None
    n = len(xs)
    return xs[n // 2] if n % 2 else round((xs[n // 2 - 1] + xs[n // 2]) / 2)


def _summary(recs: list[dict], sla: int = 300) -> dict:
    n = len(recs)
    agent = [r["agent_s"] for r in recs if r["agent_s"] is not None]
    first = [min(x for x in (r["bot_s"], r["agent_s"]) if x is not None) for r in recs
             if r["bot_s"] is not None or r["agent_s"] is not None]
    return {"n": n, "bot_sent": sum(1 for r in recs if r["bot_s"] is not None),
            "agent_replied": len(agent),
            "agent_median_s": _median(agent),
            "agent_in_sla": sum(1 for x in agent if x <= sla),
            "first_median_s": _median(first),
            "first_in_sla": sum(1 for x in first if x <= sla)}


def status(con, days: int = 7, inbox_v: int = -1) -> dict:
    c = cfg()
    cr = creds(con)
    since = time.time() - days * 86400
    with _lock:
        recs = [r for r in _load_stats() if r["start"] >= since]
        open_ = [_record(v) for v in _convs.values()]
        events = list(reversed(_events))
        same = inbox_v == _inbox_v
        inbox = None if same else list(_inbox)
        profiles = None if same else {k: {"name": p.get("name", ""), "avatar": p.get("avatar", "")}
                                      for k, p in _profiles.items() if p.get("name")}
        iv = _inbox_v
    allr = [r for r in recs + open_ if r["status"] != "continued"
            and (r["status"] != "pending" or time.time() - r["start"] > 600)]
    toks = _tokens(con)
    for k, v in toks.items():          # OA chưa lấy được tên (vd. trước khi có appsecret_proof) → thử lấy lại
        if (v.get("name") or k) == k and not v.get("name_tried"):
            try:
                v["name"] = _oa_name(con, access_token(con, k)) or k
            except Exception:  # noqa: BLE001
                pass
            v["name_tried"] = True
            toks = {**_tokens(con), k: {**_tokens(con).get(k, {}), "name": v["name"], "name_tried": True}}
            _save_tokens(con, toks)
    oas = [{"id": k, "name": v.get("name") or k, "exp": v.get("exp", 0), "on": k in (c.get("oa_on") or [])}
           for k, v in toks.items()]
    hits: dict[str, int] = {}
    for r in recs + open_:
        for t in r.get("kw") or []:
            hits[t] = hits.get(t, 0) + 1
    return {
        "quick": quick_list(), "quick_hits": hits,
        "cfg": c, "app_id": cr["app_id"], "has_secret": bool(cr["app_secret"]),
        "has_webhook_secret": bool(cr["webhook_secret"]), "verify": db.get_setting(con, "zalo_oa_verify", ""),
        "oas": oas,
        "webhook_url": PUBLIC_URL + "/api/zalo/webhook", "callback_url": PUBLIC_URL + "/api/zalo/oauth",
        "summary": {"bot": _summary([r for r in allr if r["group"] == "bot"]),
                    "control": _summary([r for r in allr if r["group"] == "control"])},
        "recent": sorted(recs + open_, key=lambda r: -r["start"])[:100],
        "events": events, "inbox_v": iv, "geo_blocked": geo_blocked(),
        "tags": tag_list(), "tagmap": tag_map(),
        **({} if inbox is None else {"inbox": inbox, "profiles": profiles}),
    }


def thread(con, oa: str, uid: str) -> dict:
    """Lịch sử chat 1 PH lấy thẳng từ Zalo (tối đa 50 tin gần nhất, gồm cả tin trước lúc server khởi động)."""
    if geo_blocked():
        raise ZaloError(GEO_MSG)
    out, prof = [], {}
    for offset in range(0, 50, 10):
        q = urllib.parse.urlencode({"data": json.dumps({"user_id": uid, "offset": offset, "count": 10})})
        req = urllib.request.Request(f"https://openapi.zalo.me/v2.0/oa/conversation?{q}",
                                     headers=_api_headers(con, access_token(con, oa)))
        with urllib.request.urlopen(req, timeout=15) as r:
            res = json.loads(r.read().decode())
        _geo_check(res)
        if res.get("error"):
            raise ZaloError(f"Zalo lỗi {res.get('error')}: {res.get('message')}")
        msgs = res.get("data") or []
        for m in msgs:
            from_user = str(m.get("from_id") or "") == uid if m.get("from_id") else m.get("src") == 1
            if from_user and m.get("from_display_name"):
                prof = {"name": m["from_display_name"], "avatar": m.get("from_avatar") or ""}
            elif not from_user and m.get("to_display_name") and not prof:
                prof = {"name": m["to_display_name"], "avatar": m.get("to_avatar") or ""}
            kind = str(m.get("type") or "text")
            txt = m.get("message") if isinstance(m.get("message"), str) else ""
            img = str(m.get("thumb") or m.get("url") or "") if kind in ("photo", "image", "gif", "sticker") else ""
            media = _media(kind, m.get("url") or m.get("links"), m.get("description") or "", m.get("thumb")) if kind in MEDIA_KIND else (
                {"k": "image", "url": str(m["url"])[:1000]} if img and m.get("url") and m.get("url") != img else None)
            if kind != "text":
                label = ATTACH.get(kind, "[" + kind + "]")
                txt = txt if kind == "link" and txt else (txt if txt and not img else label)
            out.append({"at": int(int(m.get("time") or 0) / 1000), "by": "ph" if from_user else "oa",
                        "text": (txt or "")[:2000], **({"img": img} if img else {}), **({"media": media} if media else {})})
        if len(msgs) < 10:
            break
    out.sort(key=lambda m: m["at"])
    # tin OA: đánh dấu tin nào do bot gửi (khớp với hộp thư trong bộ nhớ)
    with _lock:
        mine = {(m["at"], m["text"]) for m in _inbox if m["oa"] == oa and m["uid"] == uid and m["by"] == "bot"}
        if prof.get("name"):
            _profiles[oa + ":" + uid] = {**prof, "at": time.time()}
    # tin bot gửi trước lúc server khởi động (không còn trong bộ nhớ): nhận theo mẫu tin / chat nhanh của bot
    c = cfg()
    heads = [(c.get(k) or "").replace("{hours}", c.get("hours") or "") for k in ("tpl_ask", "tpl_ack", "tpl_off", "tpl_kw_ask")]
    heads += [q.get("text") or "" for q in quick_list()]
    heads = {fold(h.strip())[:40] for h in heads if len(h.strip()) >= 20}
    for m in out:
        if m["by"] == "oa":
            bot = any(abs(m["at"] - a) <= 2 and t == m["text"] for a, t in mine) or fold(m["text"].strip())[:40] in heads
            m["by"] = "bot" if bot else "tvv"
    return {"messages": out, "profile": prof}


# ---------------------------------------------------------------- thẻ hội thoại theo từ khoá (HTKT, Học phí, … / Khác)
DEFAULT_TAGS = [
    {"name": "HTKT", "color": "#E03E3E", "keywords": ["lỗi", "không vào được", "không vào lớp", "không nghe", "không thấy hình",
     "mất tiếng", "mic", "camera", "zoom", "classin", "đăng nhập", "mật khẩu", "giật", "lag", "văng", "app", "link học"]},
    {"name": "Lịch học", "color": "#1D4ED8", "keywords": ["xin nghỉ", "nghỉ học", "đổi lịch", "lịch học", "học bù", "dời lịch", "giáo viên nghỉ"]},
    {"name": "Học phí", "color": "#15803D", "keywords": ["học phí", "đóng tiền", "chuyển khoản", "gia hạn", "bảo lưu", "hoàn tiền", "giá"]},
]
_tagdefs: list | None = None
_tagmap: dict[str, dict] = {}           # oa:uid → {"t": [tên thẻ], "at": lúc gắn gần nhất, "auto": [thẻ tự gắn]}
_tags_dirty = False
TAG_URL = "https://openapi.zalo.me/v2.0/oa/tag/tagfollower"
UNTAG_URL = "https://openapi.zalo.me/v2.0/oa/tag/rmfollowerfromtag"
TAGMAP_MAX = 5000


def tag_list() -> list:
    global _tagdefs
    if _tagdefs is None:
        con = db.connect()
        try:
            raw = db.get_setting(con, "zalo_oa_tags", "")
            _tagdefs = json.loads(raw) if raw else [{**t, "id": secrets.token_hex(4), "oa": [], "on": True} for t in DEFAULT_TAGS]
        except ValueError:
            _tagdefs = []
        finally:
            con.close()
    return _tagdefs


def save_tags(con, items: list) -> list:
    global _tagdefs
    out, names = [], set()
    for it in items or []:
        name = str(it.get("name") or "").strip()[:40]
        if not name:
            raise ZaloError("Mỗi thẻ cần có tên")
        if fold(name) in names:
            raise ZaloError(f"Trùng tên thẻ: {name}")
        names.add(fold(name))
        kws = it.get("keywords") or []
        if isinstance(kws, str):
            kws = kws.split(",")
        color = str(it.get("color") or "")
        out.append({"id": str(it.get("id") or "") or secrets.token_hex(4), "name": name,
                    "color": color if re.fullmatch(r"#[0-9a-fA-F]{6}", color) else "#64748B",
                    "keywords": list(dict.fromkeys(k.strip() for k in kws if fold(k)))[:80],
                    "oa": [str(x) for x in (it.get("oa") or [])], "on": bool(it.get("on", True))})
    db.set_setting(con, "zalo_oa_tags", db.dumps(out))
    _tagdefs = out
    return out


def match_tags(text: str, oa: str = "") -> list[tuple[str, str]]:
    """[(tên thẻ, từ khoá khớp)] — mọi thẻ đang bật có từ khoá khớp tin (khớp linh hoạt như chat nhanh)."""
    msg = words(text)
    out = []
    if not msg:
        return out
    for t in tag_list():
        if not t.get("on", True) or (t.get("oa") and oa and oa not in t["oa"]):
            continue
        for k in t.get("keywords") or []:
            if _near(msg, words(k)):
                out.append((t["name"], k))
                break
    return out


def tag_map() -> dict:
    with _lock:
        return {k: v["t"] for k, v in _tagmap.items() if v.get("t")}


def _tags_dump() -> str:
    with _lock:
        keep = sorted(_tagmap.items(), key=lambda kv: -kv[1].get("at", 0))[:TAGMAP_MAX]
    return db.dumps(dict(keep))


def _load_tags():
    con = db.connect()
    try:
        raw = db.get_setting(con, "zalo_oa_tagmap", "")
    finally:
        con.close()
    if raw:
        with _lock:
            for k, v in json.loads(raw).items():
                _tagmap.setdefault(k, v)


def _set(key: str, tags: list, auto: list):
    """Ghi thẻ của 1 hội thoại (đã giữ _lock); trả (thêm, bớt) để đẩy lên Zalo."""
    global _tags_dirty, _inbox_v
    old = (_tagmap.get(key) or {}).get("t") or []
    tags = list(dict.fromkeys(tags))[:10]
    if tags == old:
        return [], []
    _tagmap[key] = {"t": tags, "at": time.time(), "auto": [x for x in auto if x in tags]}
    _tags_dirty = True
    _inbox_v += 1
    return [x for x in tags if x not in old], [x for x in old if x not in tags]


def auto_tag(oa: str, uid: str, text: str):
    """Tin PH đến → gắn thêm thẻ khớp từ khoá. Chưa khớp thẻ nào → thẻ mặc định (Khác); khớp thẻ thật thì bỏ Khác tự gắn."""
    c = cfg()
    if not c.get("tag_on", True) or not oa or not uid:
        return
    key = oa + ":" + uid
    hit = [n for n, _ in match_tags(text, oa)] if text else []
    dflt = c.get("tag_default") or ""
    with _lock:
        cur = _tagmap.get(key) or {}
        tags, auto = list(cur.get("t") or []), list(cur.get("auto") or [])
        for n in hit:
            if n not in tags:
                tags.append(n)
                auto.append(n)
        if hit and dflt in tags and dflt in auto and dflt not in hit:
            tags.remove(dflt)
        if not tags and dflt:
            tags, auto = [dflt], auto + [dflt]
        add, rm = _set(key, tags, auto)
    if add or rm:
        _log_event("Gắn thẻ", uid, ", ".join(["+" + x for x in add] + ["−" + x for x in rm]))
        _push_zalo(oa, uid, add, rm)


def set_tags(oa: str, uid: str, tags: list) -> list:
    """Tư vấn viên / admin sửa thẻ tay trên Hộp thư."""
    tags = [str(x).strip()[:40] for x in tags or [] if str(x).strip()]
    key = oa + ":" + uid
    with _lock:
        add, rm = _set(key, tags, [x for x in (_tagmap.get(key) or {}).get("auto") or [] if x in tags])
    _push_zalo(oa, uid, add, rm)
    return tags


def _push_zalo(oa: str, uid: str, add: list, rm: list):
    if not cfg().get("tag_zalo") or not (add or rm):
        return

    def run():
        con = db.connect()
        try:
            tok = access_token(con, oa)
            for url, names in ((TAG_URL, add), (UNTAG_URL, rm)):
                for n in names:
                    req = urllib.request.Request(url, data=json.dumps({"user_id": uid, "tag_name": n}).encode(), method="POST",
                                                 headers=_api_headers(con, tok, json_body=True))
                    with urllib.request.urlopen(req, timeout=15) as r:
                        res = json.loads(r.read().decode())
                    if res.get("error"):
                        _log_event("Lỗi gắn thẻ Zalo", uid, f"{n}: {res.get('error')} {res.get('message')}")
            con.commit()
        except Exception as e:  # noqa: BLE001
            _log_event("Lỗi gắn thẻ Zalo", uid, str(e)[:200])
        finally:
            con.close()
    threading.Thread(target=run, daemon=True).start()
