# 记账本

一个纯静态的前端记账应用，使用 [Supabase](https://supabase.com/) 提供邮箱密码登录与数据持久化。无需后端，部署即可用。

线上地址：[https://bill.4480911.xyz/](https://bill.4480911.xyz/)

## 功能

- 邮箱 + 密码登录（账户由后台手动创建）
- 按月份浏览账单，支持上 / 下月切换
- 表头「分类」可下拉筛选，只看当前月份的某一个分类（或选「全部分类」恢复），合计金额随筛选结果变化
- 记录按日期、创建时间倒序显示（同一天最新添加的在前）
- 查看本月合计金额，点击金额可进入月度报表
- 月度报表按分类汇总金额、笔数与占比，只读取所选月份的数据（归档月份不请求数据库）；顶栏下拉框可切换归档月份及已浏览过的有记录月份，也支持直接打开 `#report/YYYY-MM`
- 新增、编辑、删除每一笔收支记录；三天前的数据自动锁定，不可修改或删除
- 预设分类在下拉框和账单表格中均带图标，当前顺序：超市/买菜/水果、充电、药品、门诊、餐饮、交通、学校餐费、日用品、零花、快递费、停车/洗车、文具、图书、电影、衣服鞋包、礼品（可在 `static/app.js` 的 `CATEGORIES` 调整）

## 技术栈

- 原生 HTML / CSS / JavaScript（无构建步骤）
- Supabase Auth（邮箱密码）
- Supabase Postgres 表 + 行级安全（RLS）

## 文件结构

| 文件 | 说明 |
| --- | --- |
| `index.html` | 页面结构（登录框 + 主应用 + 月度报表） |
| `static/` | 静态资源目录 |
| `static/styles.css` | 主页与月度报表样式 |
| `static/app.js` | 认证、月份导航、记录的增删改、月度报表汇总与路由 |
| `static/config.js` | Supabase 连接配置、归档月份配置与安全模型说明（需自行修改） |
| `data/YYYY-MM.json` | 已归档月份的静态账单数据（如 `data/2026-12.json`），页面只读，不再从数据库读取 |
| `scripts/export_month.py` | 从 Supabase 导出指定月份数据到 `data/` 的脚本 |
| `favorite.ico` | 站点图标（金色五角星） |
| `CNAME` | 自定义域名（GitHub Pages 部署用） |

## 本地运行

直接以静态文件方式打开即可，但建议用本地服务器避免浏览器限制：

```bash
python3 -m http.server 8000
# 然后访问 http://localhost:8000
```

或使用任意静态服务器（如 `npx serve`）。

## 月度报表

点击主页「本月合计」的金额即可进入报表。报表只加载当前所选月份的数据：归档月份读 `data/YYYY-MM.json`（不请求数据库），其他月份按日期范围查询数据库。顶栏下拉框列出归档月份及浏览过的有金额记录的月份，选择后按分类显示汇总金额、笔数和占比；也可直接访问 `#report/YYYY-MM`（如 `#report/2026-12`）。点击「返回账单」回到主页。

## 配置 Supabase

1. 新建 Supabase 项目。
2. 打开 **SQL Editor**，执行 `config.js` 注释中的建表与 RLS 脚本（幂等，可重复运行）：

   ```sql
   create table if not exists public.transactions (
     id uuid not null default gen_random_uuid(),
     amount numeric(12,2) not null,
     category character varying(10) not null,
     description text null,
     transaction_date date not null default CURRENT_DATE,
     created_at timestamptz null default now(),
     constraint transactions_pkey primary key (id)
   );
   alter table public.transactions enable row level security;
   drop policy if exists anon_all on public.transactions;
   drop policy if exists authenticated_all on public.transactions;
   create policy "authenticated_all" on public.transactions
     for all to authenticated
     using (auth.uid() is not null)
     with check (auth.uid() is not null);
   ```

3. 在 **Authentication → Users** 手动添加用户（应用内无注册页）。
   可在 **Providers → Email** 关闭 “Confirm email”，让手动创建的用户直接登录。
4. 修改 `config.js` 中的 `SUPABASE_URL` 与 `SUPABASE_ANON_KEY` 为你项目的实际值。

## 安全模型

- 匿名（anon key）读不到任何数据；
- 仅登录后的账户（authenticated 角色）可读写；
- 默认单本账：所有登录用户共享同一份数据。

如需「每人只看自己的账」，给表加 `user_id uuid default auth.uid()`，
并将策略改为 `USING (user_id = auth.uid())`（详见 `config.js` 注释）。

## 历史月份归档

已归档月份的数据存放在 `data/YYYY-MM.json`，账单页与月度报表均只从静态文件读取，不再查询数据库中该月份的记录；归档月份只读（隐藏新增表单，记录不可编辑/删除）。

导出命令（无需第三方依赖，仅 Python 3）：

```bash
python3 scripts/export_month.py --month 2026-12
```

脚本会提示输入登录邮箱和密码（也可通过 `SUPABASE_EMAIL`、`SUPABASE_PASSWORD` 环境变量传入），并将结果写入 `data/2026-12.json`。新增归档月份时，先在 `static/config.js` 的 `ARCHIVE_MONTHS` 中添加映射，再执行上述导出命令。

数据库里对应月份的记录可在确认导出文件无误后自行删除，页面不会受影响。

## 部署

本仓库包含一个 `CNAME`（指向 `bill.4480911.xyz`），可直接作为 GitHub Pages 的自定义域名部署。
将仓库内容推送到 GitHub 并在 Pages 设置中启用即可。
  