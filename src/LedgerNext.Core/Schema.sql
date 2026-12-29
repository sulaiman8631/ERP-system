CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  -- when set, these replace the company-wide accounts for the branch's documents
  sales_account_id INTEGER REFERENCES accounts(id), sale_return_account_id INTEGER REFERENCES accounts(id),
  cash_account_id INTEGER REFERENCES accounts(id)) STRICT;
CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, branch_id INTEGER REFERENCES branches(id)) STRICT;
CREATE TABLE IF NOT EXISTS currencies (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  rate INTEGER NOT NULL CHECK (rate > 0)) STRICT; -- currency 1 is the base currency

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES accounts(id),
  code TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('asset','liability','equity','income','expense')),
  active INTEGER NOT NULL DEFAULT 1, search TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_accounts_parent ON accounts(parent_id);
CREATE TABLE IF NOT EXISTS parties (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id),
  kind TEXT NOT NULL CHECK (kind IN ('customer','supplier')),
  phone TEXT NOT NULL, address TEXT NOT NULL, tax_number TEXT NOT NULL, notes TEXT NOT NULL,
  credit_limit INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit >= 0)) STRICT;

CREATE TABLE IF NOT EXISTS party_groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE IF NOT EXISTS agents (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT;
-- Balances agreed with a party on a date
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id), date TEXT NOT NULL, balance INTEGER NOT NULL,
  note TEXT NOT NULL, user_id INTEGER, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))) STRICT;
CREATE INDEX IF NOT EXISTS ix_matches ON matches(account_id, date);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL,
  admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, perms TEXT NOT NULL DEFAULT '[]',
  branch_id INTEGER REFERENCES branches(id), warehouse_id INTEGER REFERENCES warehouses(id),
  cash_account_id INTEGER REFERENCES accounts(id)) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  user_id INTEGER, username TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL) STRICT;

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  reorder_qty INTEGER NOT NULL DEFAULT 0, buy_price INTEGER NOT NULL DEFAULT 0,
  cost_qty INTEGER NOT NULL DEFAULT 0, cost_value INTEGER NOT NULL DEFAULT 0, -- average cost = value / qty
  search TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS item_units (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id), name TEXT NOT NULL,
  factor INTEGER NOT NULL CHECK (factor > 0), price INTEGER NOT NULL CHECK (price >= 0),
  barcode TEXT UNIQUE, main INTEGER NOT NULL DEFAULT 0, UNIQUE (item_id, name, factor)) STRICT;
CREATE TABLE IF NOT EXISTS stock (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), item_id INTEGER NOT NULL REFERENCES items(id),
  qty INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (warehouse_id, item_id)) STRICT;
CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  item_id INTEGER NOT NULL REFERENCES items(id), qty INTEGER NOT NULL, memo TEXT NOT NULL,
  invoice_id INTEGER REFERENCES invoices(id), user_id INTEGER) STRICT;
CREATE INDEX IF NOT EXISTS ix_moves_item ON stock_moves(item_id, date);
-- The balance follows the moves in the same transaction; there is no way to skip it.
CREATE TRIGGER IF NOT EXISTS moves_to_stock AFTER INSERT ON stock_moves BEGIN
  INSERT INTO stock VALUES (NEW.warehouse_id, NEW.item_id, NEW.qty)
  ON CONFLICT DO UPDATE SET qty = qty + NEW.qty; END;
CREATE TRIGGER IF NOT EXISTS moves_no_update BEFORE UPDATE ON stock_moves BEGIN SELECT RAISE(ABORT, 'stock moves are permanent'); END;
CREATE TRIGGER IF NOT EXISTS moves_no_delete BEFORE DELETE ON stock_moves BEGIN SELECT RAISE(ABORT, 'stock moves are permanent'); END;

CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, kind TEXT NOT NULL, number TEXT NOT NULL, memo TEXT NOT NULL,
  branch_id INTEGER REFERENCES branches(id), currency_id INTEGER NOT NULL REFERENCES currencies(id), rate INTEGER NOT NULL,
  user_id INTEGER, client_key TEXT UNIQUE, request_hash TEXT,
  reverses INTEGER UNIQUE REFERENCES journal(id), imported INTEGER NOT NULL DEFAULT 0,
  posted INTEGER NOT NULL DEFAULT 0 CHECK (posted IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))) STRICT;
CREATE INDEX IF NOT EXISTS ix_journal_date ON journal(date, id);
CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY, journal_id INTEGER NOT NULL REFERENCES journal(id),
  account_id INTEGER NOT NULL REFERENCES accounts(id), memo TEXT NOT NULL,
  debit INTEGER NOT NULL CHECK (debit >= 0), credit INTEGER NOT NULL CHECK (credit >= 0), -- base currency
  foreign_amount INTEGER NOT NULL, -- signed, in the entry's own currency
  CHECK ((debit = 0) <> (credit = 0))) STRICT;
CREATE INDEX IF NOT EXISTS ix_lines_journal ON journal_lines(journal_id);
CREATE INDEX IF NOT EXISTS ix_lines_account ON journal_lines(account_id);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY, client_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sale','sale_return','purchase','purchase_return')),
  number INTEGER NOT NULL, date TEXT NOT NULL, branch_id INTEGER REFERENCES branches(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), account_id INTEGER REFERENCES accounts(id),
  cash_account_id INTEGER REFERENCES accounts(id),
  currency_id INTEGER NOT NULL REFERENCES currencies(id), rate INTEGER NOT NULL,
  gross INTEGER NOT NULL, discount INTEGER NOT NULL, tax_bp INTEGER NOT NULL, tax INTEGER NOT NULL,
  total INTEGER NOT NULL, paid INTEGER NOT NULL,
  cost INTEGER NOT NULL, profit INTEGER NOT NULL, -- base currency
  memo TEXT NOT NULL, user_id INTEGER,
  journal_id INTEGER NOT NULL REFERENCES journal(id), void_journal_id INTEGER REFERENCES journal(id),
  UNIQUE (kind, number)) STRICT;
CREATE INDEX IF NOT EXISTS ix_invoices_date ON invoices(date);
CREATE TABLE IF NOT EXISTS invoice_lines (
  id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  item_id INTEGER NOT NULL REFERENCES items(id), unit_id INTEGER NOT NULL REFERENCES item_units(id),
  unit_name TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0), base_qty INTEGER NOT NULL CHECK (base_qty > 0),
  price INTEGER NOT NULL, discount INTEGER NOT NULL, amount INTEGER NOT NULL,
  cost INTEGER NOT NULL) STRICT; -- purchases: value added to the average cost
CREATE INDEX IF NOT EXISTS ix_invoice_lines ON invoice_lines(invoice_id);

-- Options are described in types.ts
CREATE TABLE IF NOT EXISTS invoice_types (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('sale','sale_return','purchase','purchase_return')),
  name TEXT NOT NULL UNIQUE, options TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1) STRICT;

-- Tax by rate, in the invoice's currency and in the base currency
CREATE TABLE IF NOT EXISTS invoice_taxes (
  invoice_id INTEGER NOT NULL REFERENCES invoices(id), bp INTEGER NOT NULL, net INTEGER NOT NULL, tax INTEGER NOT NULL,
  base_net INTEGER NOT NULL, base_tax INTEGER NOT NULL, PRIMARY KEY (invoice_id, bp)) STRICT;

CREATE TABLE IF NOT EXISTS price_levels (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT; -- level 1 is item_units.price
CREATE TABLE IF NOT EXISTS unit_prices (
  unit_id INTEGER NOT NULL REFERENCES item_units(id) ON DELETE CASCADE, level_id INTEGER NOT NULL REFERENCES price_levels(id),
  price INTEGER NOT NULL CHECK (price >= 0), PRIMARY KEY (unit_id, level_id)) STRICT;

-- Orders and quotations do not touch the ledger or the stock until they are invoiced.
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, client_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sale_order','quote','purchase_order')),
  number INTEGER NOT NULL, date TEXT NOT NULL, branch_id INTEGER REFERENCES branches(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), account_id INTEGER REFERENCES accounts(id),
  currency_id INTEGER NOT NULL REFERENCES currencies(id), rate INTEGER NOT NULL,
  discount INTEGER NOT NULL, tax_bp INTEGER NOT NULL, total INTEGER NOT NULL, memo TEXT NOT NULL, user_id INTEGER,
  closed INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, UNIQUE (kind, number)) STRICT;
CREATE TABLE IF NOT EXISTS order_lines (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  item_id INTEGER NOT NULL REFERENCES items(id), unit_id INTEGER NOT NULL REFERENCES item_units(id), unit_name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0), base_qty INTEGER NOT NULL CHECK (base_qty > 0),
  price INTEGER NOT NULL, discount INTEGER NOT NULL, amount INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_order_lines ON order_lines(order_id);

-- Offers are suggested while a line is typed. min_qty is in the offer's unit; value is a price, a gift quantity or basis points.
CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('percent','price','gift')),
  item_id INTEGER NOT NULL REFERENCES items(id), unit_id INTEGER NOT NULL REFERENCES item_units(id),
  min_qty INTEGER NOT NULL CHECK (min_qty > 0), value INTEGER NOT NULL CHECK (value > 0), level_id INTEGER REFERENCES price_levels(id),
  date_from TEXT NOT NULL, date_to TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1) STRICT;
CREATE INDEX IF NOT EXISTS ix_offers_item ON offers(item_id);

-- Stock by expiry date or serial number, for items that are tracked. Kept by the trigger, like stock.
CREATE TABLE IF NOT EXISTS lots (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), item_id INTEGER NOT NULL REFERENCES items(id),
  code TEXT NOT NULL, expiry TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty >= 0), PRIMARY KEY (item_id, warehouse_id, code, expiry)) STRICT;
CREATE INDEX IF NOT EXISTS ix_lots_code ON lots(code);
CREATE TABLE IF NOT EXISTS lot_moves (
  id INTEGER PRIMARY KEY, move_id INTEGER REFERENCES stock_moves(id), line_id INTEGER REFERENCES invoice_lines(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id), item_id INTEGER NOT NULL REFERENCES items(id),
  code TEXT NOT NULL, expiry TEXT NOT NULL, qty INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_lot_moves_line ON lot_moves(line_id);
CREATE INDEX IF NOT EXISTS ix_lot_moves_code ON lot_moves(code);
CREATE TRIGGER IF NOT EXISTS lot_moves_to_lots AFTER INSERT ON lot_moves BEGIN
  INSERT OR IGNORE INTO lots VALUES (NEW.warehouse_id, NEW.item_id, NEW.code, NEW.expiry, 0);
  UPDATE lots SET qty = qty + NEW.qty WHERE warehouse_id = NEW.warehouse_id AND item_id = NEW.item_id AND code = NEW.code AND expiry = NEW.expiry; END;
CREATE TRIGGER IF NOT EXISTS lot_moves_no_update BEFORE UPDATE ON lot_moves BEGIN SELECT RAISE(ABORT, 'stock moves are permanent'); END;
CREATE TRIGGER IF NOT EXISTS lot_moves_no_delete BEFORE DELETE ON lot_moves BEGIN SELECT RAISE(ABORT, 'stock moves are permanent'); END;

-- A cheque's account is where its amount sits now. Each event keeps what it was before, so it can be undone.
CREATE TABLE IF NOT EXISTS cheques (
  id INTEGER PRIMARY KEY, dir TEXT NOT NULL CHECK (dir IN ('in','out')), number TEXT NOT NULL, bank TEXT NOT NULL, owner TEXT NOT NULL, due TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0), currency_id INTEGER NOT NULL REFERENCES currencies(id), rate INTEGER NOT NULL,
  party_id INTEGER NOT NULL REFERENCES accounts(id), account_id INTEGER NOT NULL REFERENCES accounts(id),
  status TEXT NOT NULL CHECK (status IN ('held','deposited','collected','endorsed','returned','issued','paid','void')),
  branch_id INTEGER REFERENCES branches(id), journal_id INTEGER REFERENCES journal(id)) STRICT; -- no entry: brought over from Crystal
CREATE INDEX IF NOT EXISTS ix_cheques_due ON cheques(status, due);
CREATE INDEX IF NOT EXISTS ix_cheques_party ON cheques(party_id);
CREATE INDEX IF NOT EXISTS ix_cheques_journal ON cheques(journal_id);
CREATE TABLE IF NOT EXISTS cheque_events (
  id INTEGER PRIMARY KEY, cheque_id INTEGER NOT NULL REFERENCES cheques(id), step TEXT NOT NULL, date TEXT NOT NULL,
  from_status TEXT NOT NULL, from_account INTEGER NOT NULL REFERENCES accounts(id), journal_id INTEGER NOT NULL REFERENCES journal(id),
  user_id INTEGER, undone_by INTEGER REFERENCES journal(id)) STRICT;
CREATE INDEX IF NOT EXISTS ix_cheque_events ON cheque_events(cheque_id);

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY, client_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL, date TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id),
  invoice_id INTEGER REFERENCES invoices(id), branch_id INTEGER REFERENCES branches(id), total INTEGER NOT NULL, memo TEXT NOT NULL, user_id INTEGER, closed INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS plan_lines (id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES plans(id), due TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0)) STRICT;
CREATE INDEX IF NOT EXISTS ix_plan_lines ON plan_lines(plan_id);
CREATE TABLE IF NOT EXISTS plan_payments (journal_id INTEGER PRIMARY KEY REFERENCES journal(id), plan_id INTEGER NOT NULL REFERENCES plans(id), amount INTEGER NOT NULL CHECK (amount > 0)) STRICT;
CREATE INDEX IF NOT EXISTS ix_plan_payments ON plan_payments(plan_id);

CREATE TABLE IF NOT EXISTS closings (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, journal_id INTEGER NOT NULL REFERENCES journal(id), opening_stock INTEGER NOT NULL, stock INTEGER NOT NULL,
  profit INTEGER NOT NULL, previous_lock TEXT NOT NULL, reopened_by INTEGER REFERENCES journal(id)) STRICT;

-- Crystal's old documents, for reference only. Their effect is already in the imported entries and balances.
CREATE TABLE IF NOT EXISTS old_docs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, type_name TEXT NOT NULL, number TEXT NOT NULL, date TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id), warehouse TEXT NOT NULL, memo TEXT NOT NULL, total INTEGER NOT NULL,
  uninvoiced INTEGER NOT NULL, journal_id INTEGER REFERENCES journal(id)) STRICT;
CREATE INDEX IF NOT EXISTS ix_old_date ON old_docs(kind, date);
CREATE INDEX IF NOT EXISTS ix_old_account ON old_docs(account_id);
CREATE INDEX IF NOT EXISTS ix_old_journal ON old_docs(journal_id);
CREATE TABLE IF NOT EXISTS old_lines (
  id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES old_docs(id), item_id INTEGER REFERENCES items(id), unit_id INTEGER,
  item_name TEXT NOT NULL, unit_name TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL, amount INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS ix_old_lines ON old_lines(doc_id);
CREATE INDEX IF NOT EXISTS ix_old_item ON old_lines(item_id);

-- The database itself refuses unbalanced or edited entries, whatever the caller does.
CREATE TRIGGER IF NOT EXISTS journal_must_balance BEFORE UPDATE OF posted ON journal
WHEN NEW.posted = 1 AND (
  (SELECT COUNT(*) FROM journal_lines WHERE journal_id = NEW.id) < 2 OR
  (SELECT SUM(debit) - SUM(credit) FROM journal_lines WHERE journal_id = NEW.id) <> 0)
BEGIN SELECT RAISE(ABORT, 'journal entry does not balance'); END;
CREATE TRIGGER IF NOT EXISTS journal_starts_unposted BEFORE INSERT ON journal WHEN NEW.posted = 1
BEGIN SELECT RAISE(ABORT, 'insert the lines before posting'); END;
CREATE TRIGGER IF NOT EXISTS journal_no_update BEFORE UPDATE ON journal WHEN OLD.posted = 1
BEGIN SELECT RAISE(ABORT, 'posted entries cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS journal_no_delete BEFORE DELETE ON journal WHEN OLD.posted = 1
BEGIN SELECT RAISE(ABORT, 'posted entries cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_insert BEFORE INSERT ON journal_lines
WHEN (SELECT posted FROM journal WHERE id = NEW.journal_id) = 1
BEGIN SELECT RAISE(ABORT, 'posted entries cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_update BEFORE UPDATE ON journal_lines
BEGIN SELECT RAISE(ABORT, 'posted entries cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_delete BEFORE DELETE ON journal_lines
WHEN (SELECT posted FROM journal WHERE id = OLD.journal_id) = 1
BEGIN SELECT RAISE(ABORT, 'posted entries cannot be deleted'); END;
