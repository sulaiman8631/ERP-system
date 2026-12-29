-- Distribution: the salespeople's tablets, their settings, routes and visits.
CREATE TABLE IF NOT EXISTS dist_devices (
  id TEXT PRIMARY KEY, key TEXT NOT NULL, name TEXT NOT NULL, platform TEXT NOT NULL DEFAULT '', code TEXT UNIQUE, profile TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1, paired_at INTEGER NOT NULL, seen_at INTEGER, address TEXT NOT NULL DEFAULT '', synced_at INTEGER, last_user TEXT NOT NULL DEFAULT '',
  -- chosen by the office
  label TEXT NOT NULL DEFAULT '', warehouse_id INTEGER REFERENCES warehouses(id), group_id INTEGER REFERENCES party_groups(id), agent_id INTEGER REFERENCES agents(id),
  users TEXT NOT NULL DEFAULT '[]', types TEXT, vouchers TEXT, -- users: empty means everyone; types: NULL means all, [] means none
  -- told by the tablet
  reported TEXT NOT NULL DEFAULT '{}', applied TEXT NOT NULL DEFAULT '{}') STRICT;
CREATE TABLE IF NOT EXISTS dist_tokens (
  token TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES dist_devices(id) ON DELETE CASCADE, user_id INTEGER REFERENCES users(id), expires INTEGER NOT NULL) STRICT;
CREATE TRIGGER IF NOT EXISTS users_leave_tablets AFTER UPDATE ON users WHEN NEW.password <> OLD.password OR NEW.active = 0
BEGIN DELETE FROM dist_tokens WHERE user_id = NEW.id; END;
-- Values sent to every tablet (device '') or to one. The newest stamp wins.
CREATE TABLE IF NOT EXISTS dist_settings (
  device_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, stamp INTEGER NOT NULL, PRIMARY KEY (device_id, key)) STRICT;

-- What a salesperson sees and visits, by user or by tablet
CREATE TABLE IF NOT EXISTS dist_plans (
  id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE REFERENCES users(id), device_id TEXT UNIQUE REFERENCES dist_devices(id) ON DELETE CASCADE,
  CHECK ((user_id IS NULL) <> (device_id IS NULL))) STRICT;
CREATE TABLE IF NOT EXISTS dist_links (
  plan_id INTEGER NOT NULL REFERENCES dist_plans(id) ON DELETE CASCADE, agent_id INTEGER REFERENCES agents(id), group_id INTEGER REFERENCES party_groups(id),
  account_id INTEGER REFERENCES parties(account_id) ON DELETE CASCADE, CHECK ((agent_id IS NOT NULL) + (group_id IS NOT NULL) + (account_id IS NOT NULL) = 1)) STRICT;
CREATE INDEX IF NOT EXISTS ix_dist_links ON dist_links(plan_id);
CREATE TABLE IF NOT EXISTS dist_route (
  plan_id INTEGER NOT NULL REFERENCES dist_plans(id) ON DELETE CASCADE, day INTEGER NOT NULL CHECK (day BETWEEN 0 AND 6), -- 0 is Sunday
  pos INTEGER NOT NULL, account_id INTEGER NOT NULL REFERENCES parties(account_id) ON DELETE CASCADE, PRIMARY KEY (plan_id, day, account_id)) STRICT;
CREATE TABLE IF NOT EXISTS dist_dated (
  id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES dist_plans(id) ON DELETE CASCADE, date TEXT NOT NULL,
  account_id INTEGER NOT NULL REFERENCES parties(account_id) ON DELETE CASCADE, note TEXT NOT NULL DEFAULT '', UNIQUE (plan_id, date, account_id)) STRICT;

CREATE TABLE IF NOT EXISTS dist_visits (
  uid TEXT PRIMARY KEY, account_id INTEGER, customer TEXT NOT NULL, user_id INTEGER, device_id TEXT NOT NULL, started INTEGER NOT NULL, received INTEGER NOT NULL,
  method TEXT NOT NULL, code_ok INTEGER NOT NULL, location TEXT NOT NULL, lat REAL, lng REAL, accuracy REAL, mocked INTEGER NOT NULL DEFAULT 0, skew INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_dist_visits ON dist_visits(started);
CREATE TABLE IF NOT EXISTS dist_places (
  account_id INTEGER PRIMARY KEY REFERENCES parties(account_id) ON DELETE CASCADE, lat REAL NOT NULL, lng REAL NOT NULL, accuracy REAL NOT NULL, visit TEXT NOT NULL, by_office INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;

-- Everything a tablet sent, saved or refused. The key makes sending twice safe.
CREATE TABLE IF NOT EXISTS dist_docs (
  client_key TEXT PRIMARY KEY, kind TEXT NOT NULL, ref INTEGER, status TEXT NOT NULL CHECK (status IN ('saved','refused')), note TEXT NOT NULL, title TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0, device_id TEXT NOT NULL, user_id INTEGER, at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 1, seen INTEGER NOT NULL DEFAULT 0, sent TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_dist_docs ON dist_docs(at);

-- Transfers and stock counts as numbered documents; the quantities themselves are in stock_moves.
CREATE TABLE IF NOT EXISTS stock_docs (
  id INTEGER PRIMARY KEY, client_key TEXT NOT NULL UNIQUE, type TEXT NOT NULL CHECK (type IN ('transfer','count')), number INTEGER NOT NULL, date TEXT NOT NULL,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), to_id INTEGER REFERENCES warehouses(id), memo TEXT NOT NULL, lines TEXT NOT NULL, user_id INTEGER,
  at INTEGER NOT NULL, void_date TEXT, UNIQUE (type, number)) STRICT;
CREATE TABLE IF NOT EXISTS item_max (item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, qty INTEGER NOT NULL CHECK (qty > 0)) STRICT;

-- The cost of an archived sale line when it is not the one Crystal saved; 0 is unknown. src: estimate or nothing.
CREATE TABLE IF NOT EXISTS old_costs (line_id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, cost INTEGER NOT NULL, src TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_old_costs ON old_costs(item_id);

-- Crystal's print designs, already read from its files. use: document, voucher or statement. Which type prints on which is the setting opt_designs.
CREATE TABLE IF NOT EXISTS print_designs (id TEXT PRIMARY KEY, name TEXT NOT NULL, use TEXT NOT NULL, saved TEXT NOT NULL, design TEXT NOT NULL) STRICT;

-- «بطاقة مادة»: what is written about an item (JSON), its picture, its extra barcodes, and what belongs to each unit. offer_id: the gift written on the card.
CREATE TABLE IF NOT EXISTS item_cards (item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, data TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS item_pictures (item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, data TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS item_barcodes (barcode TEXT PRIMARY KEY, unit_id INTEGER NOT NULL REFERENCES item_units(id) ON DELETE CASCADE) STRICT;
CREATE INDEX IF NOT EXISTS ix_item_barcodes ON item_barcodes(unit_id);
CREATE TABLE IF NOT EXISTS unit_cards (unit_id INTEGER PRIMARY KEY REFERENCES item_units(id) ON DELETE CASCADE, cost INTEGER NOT NULL DEFAULT 0, min_price INTEGER NOT NULL DEFAULT 0, offer_id INTEGER REFERENCES offers(id)) STRICT;

-- «الألوان والمقاسات»: what an item can come in (axes), the values of each, and ready groups of values. Each combination is an item of its own under its parent; the parent itself is not sold.
CREATE TABLE IF NOT EXISTS variant_axes (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('color','size','other'))) STRICT;
CREATE TABLE IF NOT EXISTS variant_values (id INTEGER PRIMARY KEY, axis_id INTEGER NOT NULL REFERENCES variant_axes(id), name TEXT NOT NULL, code TEXT NOT NULL, hex TEXT, sort INTEGER NOT NULL, UNIQUE (axis_id, name)) STRICT;
CREATE TABLE IF NOT EXISTS variant_sets (id INTEGER PRIMARY KEY, axis_id INTEGER NOT NULL REFERENCES variant_axes(id), name TEXT NOT NULL, data TEXT NOT NULL, UNIQUE (axis_id, name)) STRICT;
CREATE TABLE IF NOT EXISTS item_variants (item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, parent_id INTEGER NOT NULL REFERENCES items(id), UNIQUE (parent_id, item_id)) STRICT;
CREATE TABLE IF NOT EXISTS item_variant_values (item_id INTEGER NOT NULL REFERENCES item_variants(item_id) ON DELETE CASCADE, axis_id INTEGER NOT NULL REFERENCES variant_axes(id), value_id INTEGER NOT NULL REFERENCES variant_values(id), PRIMARY KEY (item_id, axis_id)) STRICT;
CREATE INDEX IF NOT EXISTS ix_item_variant_values ON item_variant_values(value_id);
CREATE TABLE IF NOT EXISTS variant_pictures (parent_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, value_id INTEGER NOT NULL REFERENCES variant_values(id), data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (parent_id, value_id)) STRICT;

-- «نقطة البيع»: the points and their options, the shifts (one open at a time on each), what was sold in them, and the vouchers written from the drawer.
CREATE TABLE IF NOT EXISTS pos_points (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, options TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS pos_shifts (
  id INTEGER PRIMARY KEY, client_key TEXT NOT NULL UNIQUE, point_id INTEGER NOT NULL REFERENCES pos_points(id), number INTEGER NOT NULL, user_id INTEGER REFERENCES users(id),
  opened INTEGER NOT NULL, date TEXT NOT NULL, float INTEGER NOT NULL, closed INTEGER, closed_by INTEGER REFERENCES users(id), counted INTEGER, expected INTEGER, handover INTEGER,
  note TEXT NOT NULL DEFAULT '', journal_id INTEGER REFERENCES journal(id), totals TEXT, UNIQUE (point_id, number)) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS ix_pos_open ON pos_shifts(point_id) WHERE closed IS NULL;
CREATE TABLE IF NOT EXISTS pos_sales (
  id INTEGER PRIMARY KEY, client_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL, shift_id INTEGER NOT NULL REFERENCES pos_shifts(id), sale_id INTEGER UNIQUE REFERENCES invoices(id), back_id INTEGER UNIQUE REFERENCES invoices(id),
  sale_card INTEGER NOT NULL, back_card INTEGER NOT NULL, given INTEGER NOT NULL, user_id INTEGER, at INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_pos_sales ON pos_sales(shift_id);
CREATE TABLE IF NOT EXISTS pos_returns (line_id INTEGER NOT NULL REFERENCES invoice_lines(id), invoice_id INTEGER NOT NULL REFERENCES invoices(id), qty INTEGER NOT NULL, serial TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_pos_returns ON pos_returns(line_id);
CREATE TABLE IF NOT EXISTS pos_moves (journal_id INTEGER PRIMARY KEY REFERENCES journal(id), shift_id INTEGER NOT NULL REFERENCES pos_shifts(id), kind TEXT NOT NULL CHECK (kind IN ('in','out')), amount INTEGER NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id), memo TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
