#!/usr/bin/env python3
"""从 Supabase 导出指定月份的交易记录到 data/YYYY-MM.json。

用法：
    python3 scripts/export_month.py                       # 默认导出 2026-12
    python3 scripts/export_month.py --month 2026-12       # 指定月份
    SUPABASE_EMAIL=xxx SUPABASE_PASSWORD=yyy python3 scripts/export_month.py
"""

import argparse
import calendar
import getpass
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGE_SIZE = 1000


def load_config():
    text = (ROOT / "static" / "config.js").read_text(encoding="utf-8")
    url = re.search(r'const\s+SUPABASE_URL\s*=\s*["\']([^"\']+)["\']', text)
    key = re.search(r'const\s+SUPABASE_ANON_KEY\s*=\s*["\']([^"\']+)["\']', text)
    if not url or not key:
        raise SystemExit("无法从 static/config.js 读取 SUPABASE_URL / SUPABASE_ANON_KEY")
    return url.group(1).rstrip("/"), key.group(1)


def http_json(url, method="GET", headers=None, body=None):
    req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"请求失败（HTTP {e.code}）：{e.read().decode('utf-8', 'replace')}")


def sign_in(base_url, anon_key, email, password):
    body = json.dumps({"email": email, "password": password}).encode("utf-8")
    data = http_json(
        f"{base_url}/auth/v1/token?grant_type=password",
        "POST",
        {"apikey": anon_key, "Content-Type": "application/json"},
        body,
    )
    token = data.get("access_token")
    if not token:
        raise SystemExit("登录失败：响应中没有 access_token，请检查邮箱和密码。")
    return token


def fetch_rows(base_url, anon_key, token, start, end):
    query = urllib.parse.urlencode([
        ("select", "id,amount,category,description,transaction_date,created_at"),
        ("transaction_date", f"gte.{start}"),
        ("transaction_date", f"lte.{end}"),
        ("order", "transaction_date.desc"),
        ("order", "created_at.desc"),
    ])
    url = f"{base_url}/rest/v1/transactions?{query}"
    rows = []
    offset = 0
    while True:
        headers = {
            "apikey": anon_key,
            "Authorization": f"Bearer {token}",
            "Range": f"{offset}-{offset + PAGE_SIZE - 1}",
        }
        batch = http_json(url, "GET", headers)
        rows.extend(batch)
        if len(batch) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
    return rows


def main():
    parser = argparse.ArgumentParser(description="导出指定月份的账单数据到 data 目录")
    parser.add_argument("--month", default="2026-12", help="月份，格式 YYYY-MM（默认 2026-12）")
    parser.add_argument("--output", help="输出文件路径（默认 data/<月份>.json）")
    parser.add_argument("--email", default=os.environ.get("SUPABASE_EMAIL"), help="登录邮箱")
    parser.add_argument("--password", default=os.environ.get("SUPABASE_PASSWORD"), help="登录密码")
    args = parser.parse_args()

    match = re.fullmatch(r"(\d{4})-(\d{2})", args.month)
    if not match or not 1 <= int(match.group(2)) <= 12:
        raise SystemExit("月份格式不正确，应为 YYYY-MM，例如 2026-12")
    year, month = map(int, match.groups())
    last_day = calendar.monthrange(year, month)[1]
    start, end = f"{args.month}-01", f"{args.month}-{last_day:02d}"

    email = args.email or input("邮箱: ").strip()
    password = args.password or getpass.getpass("密码: ")
    if not email or not password:
        raise SystemExit("邮箱和密码不能为空。")

    base_url, anon_key = load_config()
    token = sign_in(base_url, anon_key, email, password)
    rows = fetch_rows(base_url, anon_key, token, start, end)

    out = Path(args.output) if args.output else ROOT / "data" / f"{args.month}.json"
    if not out.is_absolute():
        out = ROOT / out
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    total = sum(float(r.get("amount") or 0) for r in rows)
    print(f"已导出 {len(rows)} 条记录（合计 {total:.2f}）到 {out}")


if __name__ == "__main__":
    main()
